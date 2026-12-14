import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import { MockController } from '../mock-controller/mock';
import { MockOllama } from '../mock-ollama/server';
import { ConfigStore, DEFAULT_CONFIG } from '../../shared/configuration/config';
import { UrGoCore } from '../../core/conversation/core';
import { createHttpServer } from '../../server/http';
import { DASHBOARD_READ_ONLY_COMMANDS } from '../../robot/dashboard/client';
import { encode } from '../../robot/primary/protocol';
import { UrRobotConnector } from '../../robot/communication/connector';

// The API requires Content-Type: application/json on POST/PUT (CSRF defence); real clients send it, so default it here like they do.
const realFetch = globalThis.fetch;
globalThis.fetch = ((u: any, init: any = {}) => realFetch(u, init?.body !== undefined && !(init.headers && Object.keys(init.headers).some((k) => k.toLowerCase() === 'content-type')) ? { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } } : init)) as typeof fetch;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(25); } }
const fixture = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'pick_place.script'), 'utf8');

async function stack(opts: { robot?: boolean; token?: string; ollama?: ConstructorParameters<typeof MockOllama>[0] } = {}) {
  const mock = new MockController({ rtdePort: 0, dashboardPort: 0 }); if (opts.robot !== false) await mock.start();
  const mo = new MockOllama({ models: ['qwen3:8b'], reply: () => 'ANSWER', ...opts.ollama }); await mo.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-core-'));
  const cfg = structuredClone(DEFAULT_CONFIG); cfg.dataDir = dir; cfg.ai.endpoint = mo.url; cfg.ai.requestTimeoutMs = 3000; cfg.ai.maxRetries = 0;
  cfg.robot = { ...cfg.robot, rtdePort: opts.robot === false ? 9 : mock.rtdePort, dashboardPort: opts.robot === false ? 9 : mock.dashboardPort, primaryPort: opts.robot === false ? 0 : mock.primaryPort, rtdeFrequencyHz: 25, dashboardPollMs: 150, connectTimeoutMs: 300, reconnectMinMs: 100, reconnectMaxMs: 300 }; cfg.server.authToken = opts.token ?? '';
  const core = new UrGoCore({ config: new ConfigStore(path.join(dir, 'config.json'), cfg) }); core.start();
  const srv = createHttpServer(core); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  if (opts.robot !== false) await until(() => core.connector.status().rtde.state === 'connected' && core.connector.dashboard() !== null && core.connector.latest() !== null);
  return { mock, mo, core, srv, base, dir, close: async () => { core.stop(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); await mo.stop(); await mock.stop(); } };
}
async function chat(base: string, message: string, headers: Record<string, string> = {}) {
  const r = await fetch(base + '/api/chat', { method: 'POST', body: JSON.stringify({ conversationId: 'c-test', message }), headers });
  const events = (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)); return { status: r.status, events, text: events.filter((e) => e.type === 'token').map((e) => e.text).join('') };
}
const systemPrompt = (mo: MockOllama) => mo.requests.filter((r) => r.path === '/api/chat').pop()!.body.messages[0].content as string;

test('MVP flow: the model receives ONLY real collected context, provenance tags, missing info and simulated-origin notice', async () => {
  const s = await stack(); try {
    const out = await chat(s.base, 'UR GO, analyze my robot and tell me everything you can identify about its current state.');
    assert.equal(out.text, 'ANSWER'); const meta = out.events.find((e) => e.type === 'meta'); assert.equal(meta.model, 'qwen3:8b'); assert.equal(meta.modelIsQwen, true); assert.equal(meta.language, 'en'); assert.equal(meta.dataOrigin, 'simulated');
    const sp = systemPrompt(s.mo);
    assert.match(sp, /"robotModel":\{"value":"UR5e"/); assert.match(sp, /"value":"RUNNING"/); assert.match(sp, /"value":"NORMAL"/); assert.match(sp, /5\.18\.1\.1234567/);
    assert.match(sp, /"dataOrigin":"simulated"/); assert.match(sp, /SIMULATOR/); assert.match(sp, /Program name only/); assert.match(sp, /pick_place_demo\.urp/);
    assert.match(sp, /missingInformation/); assert.match(sp, /Installation information/); assert.match(sp, /Active TCP offset/); assert.match(sp, /NOT a safety controller/); assert.match(sp, /Never suggest bypassing/);
    const done = out.events.find((e) => e.type === 'done'); assert.match(done.footer, /SIMULATED/); assert.match(done.footer, /Program name only/);
    const body = s.mo.requests.filter((r) => r.path === '/api/chat').pop()!.body; assert.equal(body.messages.at(-1).content.startsWith('UR GO, analyze'), true); assert.equal(body.think, false);
  } finally { await s.close(); }
});

test('Spanish question -> Spanish instruction + Spanish footer', async () => {
  const s = await stack(); try { const out = await chat(s.base, 'Analiza mi robot y dime todo lo que puedes identificar del estado actual.'); assert.equal(out.events[0].language, 'es'); assert.match(systemPrompt(s.mo), /escribe en español/); assert.match(out.events.find((e) => e.type === 'done').footer, /SIMULADO/); } finally { await s.close(); }
});

test('robot not connected: assistant is given "unavailable", and the UI/footer says there is no RTDE connection', async () => {
  const s = await stack({ robot: false }); try { await sleep(400); const out = await chat(s.base, 'analyze my robot'); const sp = systemPrompt(s.mo);
    assert.doesNotMatch(sp, /"robotMode":\{"value"/); assert.match(sp, /No live RTDE connection|Robot mode/); assert.match(sp, /Program content \(Program unavailable\)/);
    assert.match(out.events.find((e) => e.type === 'done').footer, /NO RTDE connection`?|NO RTDE/); } finally { await s.close(); }
});

test('intent routing attaches program analysis (with completeness wording) and installation review', async () => {
  const s = await stack(); try {
    const imp = await fetch(s.base + '/api/program/import', { method: 'POST', body: JSON.stringify({ name: 'pick.script', text: fixture, complete: false }) }); assert.equal(imp.status, 200);
    const out = await chat(s.base, 'Find potential cycle-time improvements in the program.'); assert.deepEqual(out.events[0].attachments, ['PROGRAM ANALYSIS / OPTIMIZATION REPORT']); const sp = systemPrompt(s.mo);
    assert.match(sp, /Partial program available/); assert.match(sp, /without blend radius/);
    const out2 = await chat(s.base, 'Review the installation and payload.'); assert.ok(out2.events[0].attachments.includes('INSTALLATION REVIEW'));
  } finally { await s.close(); }
});

test('protective stop question: no event -> model is told not to invent one; after an event -> report is attached', async () => {
  const s = await stack(); try {
    await chat(s.base, 'Analyze the last protective stop.'); assert.match(systemPrompt(s.mo), /No protective stop has been recorded[^]*do not invent/);
    await sleep(1500); s.mock.triggerProtectiveStop(300); await until(() => s.core.events().some((e) => e.type === 'protective_stop')); await sleep(300);
    await chat(s.base, 'Analiza el último paro protector'); const sp = systemPrompt(s.mo); assert.match(sp, /PROTECTIVE STOP DETECTED/); assert.match(sp, /CONFIRMED FACTS/); assert.match(sp, /UNVERIFIED HYPOTHESES/);
    const rep = await (await fetch(s.base + '/api/protective-stop/report')).json(); assert.ok(rep.report.potentialCauses.length >= 1);
  } finally { await s.close(); }
});

test('PDF documents can be imported through the API (base64), are cited, and bad PDFs are refused with a clear error', async () => {
  const s = await stack(); try {
    const pdf = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'knowledge', 'fixtures', 'ur-guide.pdf'));
    const add = await fetch(s.base + '/api/knowledge', { method: 'POST', body: JSON.stringify({ source: 'ur-guide.pdf', pdfBase64: pdf.toString('base64') }) }); assert.equal(add.status, 201);
    const hits = await (await fetch(s.base + '/api/knowledge/search', { method: 'POST', body: JSON.stringify({ query: 'which port does RTDE use' }) })).json() as any;
    assert.equal(hits.hits[0].citation.source, 'ur-guide.pdf'); assert.match(hits.hits[0].text, /30004/);
    const bad = await fetch(s.base + '/api/knowledge', { method: 'POST', body: JSON.stringify({ source: 'x.pdf', pdfBase64: Buffer.from('not a pdf at all').toString('base64') }) });
    assert.equal(bad.status, 422); assert.match(((await bad.json()) as any).error, /Not a PDF/);
    const none = await fetch(s.base + '/api/knowledge', { method: 'POST', body: JSON.stringify({ source: 'x' }) }); assert.equal(none.status, 400);
  } finally { await s.close(); }
});

test('knowledge base answers carry source citations', async () => {
  const s = await stack(); try {
    const add = await fetch(s.base + '/api/knowledge', { method: 'POST', body: JSON.stringify({ source: 'ur-guide.md', text: '# Network\n\n## RTDE\nRTDE listens on port 30004 and streams robot state.' }) }); assert.equal(add.status, 201);
    const out = await chat(s.base, 'Which port does RTDE use?'); const src = out.events.find((e) => e.type === 'sources'); assert.equal(src.citations[0].source, 'ur-guide.md'); assert.equal(src.citations[0].tag, 'S1'); assert.match(systemPrompt(s.mo), /\[S1\] source: ur-guide\.md \| section: Network > RTDE/);
  } finally { await s.close(); }
});

test('Ollama failures surface as error events (offline / no model) and history keeps working', async () => {
  const s = await stack({ ollama: { models: [] } }); try { const out = await chat(s.base, 'hello'); assert.equal(out.events.at(-1).type, 'error'); assert.equal(out.events.at(-1).kind, 'no_model'); assert.match(out.events.at(-1).message, /ollama pull qwen3/); } finally { await s.close(); }
  const s2 = await stack({ ollama: { mode: 'http500' } }); try { const out = await chat(s2.base, 'hello'); assert.equal(out.events.at(-1).type, 'error'); assert.match(out.events.at(-1).message, /500/); } finally { await s2.close(); }
});

test('history persists, can be cleared', async () => {
  const s = await stack(); try { await chat(s.base, 'first question'); const h = await (await fetch(s.base + '/api/chat/history?conversationId=c-test')).json(); assert.equal(h.messages.length, 2); assert.equal(h.messages[1].role, 'assistant'); assert.ok(h.messages[1].model);
    await chat(s.base, 'second'); const body = s.mo.requests.filter((r) => r.path === '/api/chat').pop()!.body.messages; assert.ok(body.some((m: any) => m.content === 'first question'), 'earlier turns are sent'); assert.ok(!body.slice(1).some((m: any) => m.role === 'system'));
    await fetch(s.base + '/api/chat/history?conversationId=c-test', { method: 'DELETE' }); assert.equal((await (await fetch(s.base + '/api/chat/history?conversationId=c-test')).json()).messages.length, 0); } finally { await s.close(); }
});

test('HTTP hardening: auth token, validation, size limits, traversal, unknown routes, no write endpoints', async () => {
  const s = await stack({ token: 's3cret' }); try {
    assert.equal((await fetch(s.base + '/health')).status, 200); assert.equal((await fetch(s.base + '/api/status')).status, 401); assert.equal((await fetch(s.base + '/api/status', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const H = { authorization: 'Bearer s3cret' }; assert.equal((await fetch(s.base + '/api/status', { headers: H })).status, 200);
    assert.equal((await fetch(s.base + '/api/config', { headers: H }).then((r) => r.json())).server.authToken, '***');
    assert.equal((await fetch(s.base + '/api/chat', { method: 'POST', headers: H, body: '{bad' })).status, 400);
    const empty = await chat(s.base, '   ', H); assert.equal(empty.events[0].kind, 'validation'); const long = await chat(s.base, 'x'.repeat(9000), H); assert.equal(long.events[0].kind, 'validation');
    assert.equal((await fetch(s.base + '/api/program/import', { method: 'POST', headers: H, body: JSON.stringify({ name: 'x', text: 'a'.repeat(3_000_000) }) })).status, 413);
    assert.equal((await fetch(s.base + '/api/config', { method: 'PUT', headers: H, body: JSON.stringify({ robot: { rtdeFrequencyHz: 100000 } }) })).status, 400);
    assert.ok([403, 404].includes((await fetch(s.base + '/..%2f..%2fpackage.json')).status), 'path traversal blocked');
    for (const bad of ['/api/robot/power_on', '/api/robot/play', '/api/urscript/run', '/api/safety', '/api/shell']) for (const method of ['POST', 'PUT', 'GET']) assert.equal((await fetch(s.base + bad, { method, headers: H, body: method === 'GET' ? undefined : '{}' })).status, 404, method + ' ' + bad);
    const audit = await (await fetch(s.base + '/api/audit', { headers: H })).json(); assert.ok(audit.entries.some((e: any) => e.action === 'api.auth' && e.outcome === 'denied'));
    assert.ok(!JSON.stringify(audit).includes('s3cret'), 'token never logged');
  } finally { await s.close(); }
});

test('config change at runtime switches the Qwen model without restart and the robot endpoint reconnects', async () => {
  const s = await stack({ ollama: { models: ['qwen3:8b', 'qwen3:14b'] } }); try {
    assert.equal((await fetch(s.base + '/api/ai/status').then((r) => r.json())).selectedModel, 'qwen3:14b', 'preference list picks the larger installed Qwen3');
    assert.equal((await fetch(s.base + '/api/config', { method: 'PUT', body: JSON.stringify({ ai: { model: 'qwen3:8b' } }) })).status, 200);
    const out = await chat(s.base, 'hi'); assert.equal(out.events[0].model, 'qwen3:8b'); assert.equal(s.mo.requests.filter((r) => r.path === '/api/chat').pop()!.body.model, 'qwen3:8b');
    s.mock.dropConnections(); await until(() => s.core.connector.status().rtde.state === 'connected' && s.core.connector.latest() !== null, 8000);
  } finally { await s.close(); }
});

test('proposal flow over HTTP: needs imported program, human phrase to approve, export writes files only', async () => {
  const s = await stack(); try {
    assert.equal((await fetch(s.base + '/api/proposals', { method: 'POST', body: '{}' })).status, 400);
    await fetch(s.base + '/api/program/import', { method: 'POST', body: JSON.stringify({ name: 'pick.script', text: fixture, complete: true }) });
    const created = await fetch(s.base + '/api/proposals', { method: 'POST', body: '{}' }); assert.equal(created.status, 201); const p = await created.json(); assert.ok(p.changedLines > 0);
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/export`, { method: 'POST' })).status, 400);
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ur-go-action': 'user' }, body: JSON.stringify({ by: 'Ana', confirmation: 'ok' }) })).status, 400);
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/approve`, { method: 'POST', body: JSON.stringify({ by: 'Ana', confirmation: `APPROVE ${p.id}` }) })).status, 403, 'approve needs the explicit user-action header');
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ur-go-action': 'user' }, body: JSON.stringify({ by: 'Ana', confirmation: `APPROVE ${p.id}` }) })).status, 200);
    const ex = await (await fetch(s.base + `/api/proposals/${p.id}/export`, { method: 'POST' })).json(); assert.ok(ex.ok);
    const allowed: readonly string[] = DASHBOARD_READ_ONLY_COMMANDS; for (const c of s.mock.commandsReceived) assert.ok(allowed.includes(c), 'only read-only queries reached the controller: ' + c);
  } finally { await s.close(); }
});

test('the UI is served and references only relative API paths', async () => {
  const s = await stack(); try { const html = await (await fetch(s.base + '/')).text(); assert.match(html, /UR GO/); const js = await (await fetch(s.base + '/app.js')).text(); assert.doesNotMatch(js, /fetch\('\/api/); assert.match(js, /'api\/'/); } finally { await s.close(); }
});

test('controller messages: read-only primary stream feeds API, context, model prompt, events and the protective-stop report; UR GO sends zero bytes', async () => {
  const s = await stack(); try {
    await until(() => s.core.connector.status().primary?.state === 'connected');
    s.mock.sendPrimary(encode.errorCode(-4, 7, 0, 2, 'SIMULATED warning <img src=x onerror=alert(1)> text'));
    await until(() => s.core.connector.messages().some((m) => m.kind === 'error_code'));
    const api = await (await fetch(s.base + '/api/robot/messages')).json() as any;
    assert.equal(api.stream.state, 'connected'); assert.ok(api.messages.every((m: any) => m.kind !== 'version'), 'the one-off version package is not listed as an event');
    assert.match(api.messages.find((m: any) => m.kind === 'error_code').text, /<img src=x onerror=alert\(1\)> text/, 'verbatim: the server never rewrites controller text (the UI renders it as text)');
    assert.ok(s.core.events().some((e) => e.type === 'controller_message' && /warning/.test(e.summary)), 'a controller warning becomes a monitored event');
    assert.equal(s.core.context().controllerMessages.items.at(-1)!.level, 'warning');
    await chat(s.base, 'Analyze my robot.'); const sp = systemPrompt(s.mo); assert.match(sp, /"controllerMessages"/); assert.match(sp, /SIMULATED warning/); assert.match(sp, /Never invent or rephrase an error code/);

    await sleep(1200); s.mock.triggerProtectiveStop(300);
    await until(() => s.core.events().some((e) => e.type === 'protective_stop')); await sleep(400);
    const ev = s.core.events().filter((e) => e.type === 'protective_stop').pop()!;
    assert.ok(ev.messages.some((m) => m.kind === 'safety_mode' && m.safetyModeName === 'PROTECTIVE_STOP'), 'safety-mode message attached to the stop');
    assert.ok(ev.messages.some((m) => m.kind === 'key' && /SIMULATED \(UR GO mock\)/.test(m.text ?? '')), 'key message attached to the stop');
    const rep = await (await fetch(s.base + '/api/protective-stop/report')).json() as any;
    assert.ok(rep.report.controllerMessages.length >= 2); assert.match(rep.text, /CONTROLLER MESSAGES \(verbatim from the robot/); assert.match(rep.text, /Protective Stop/);
    assert.ok(rep.report.confirmedFacts.some((f: string) => /controller published \d+ message/.test(f)));
    assert.equal(s.mock.primaryBytesReceived, 0, 'UR GO must never transmit anything on the primary interface');
  } finally { await s.close(); }
});

test('a corrupt primary stream is reported explicitly, drops only that connection, and recovers; RTDE keeps working', async () => {
  const s = await stack(); try {
    await until(() => s.core.connector.status().primary?.state === 'connected');
    s.mock.sendPrimary(Buffer.from('7fffffff14000000', 'hex'));
    await until(() => s.core.connector.status().primary?.state === 'error'); assert.match(s.core.connector.status().primary!.lastError!, /Implausible primary-interface package size/);
    assert.equal(s.core.connector.status().rtde.state, 'connected');
    await until(() => s.core.connector.status().primary?.state === 'connected', 10000);
    assert.equal(s.mock.primaryBytesReceived, 0);
  } finally { await s.close(); }
});

test('primary stream is used on both platforms, disabled with port 0 (never touches the network then)', () => {
  const mk = (platform: 'polyscope5' | 'polyscopex', port: number) => { const c = structuredClone(DEFAULT_CONFIG); c.robot.platform = platform; c.robot.primaryPort = port; return new UrRobotConnector(() => c).status().primary; };
  assert.equal(mk('polyscopex', 30011)!.state, 'disconnected'); assert.deepEqual(mk('polyscope5', 0), { state: 'disabled' }); assert.equal(mk('polyscope5', 30011)!.state, 'disconnected');
});

import { Pairing } from '../../server/pairing';
import { startDiscovery, DISCOVERY_QUERY } from '../../server/discovery';
import * as dgram from 'dgram';

test('pairing: code is one-time, brute force is limited, token only given for the right code', () => {
  let t = 1000; const p = new Pairing(() => 'TOKEN', () => t);
  assert.equal(p.redeem('123456').ok, false);                                  // nothing started
  const { code } = p.start(); assert.match(code, /^\d{6}$/);
  const wrong = code === '000000' ? '111111' : '000000';
  assert.deepEqual(p.redeem(wrong), { ok: false, error: 'wrong code (4 attempts left)' });
  assert.deepEqual(p.redeem(code), { ok: true, token: 'TOKEN' });
  assert.equal(p.redeem(code).ok, false);                                       // single use
  const c2 = p.start().code; for (let i = 0; i < 5; i++) p.redeem(c2 === '000000' ? '111111' : '000000');
  const locked = p.redeem(c2); assert.equal(locked.ok, false); assert.ok((locked as any).retryAfterMs > 0);   // cancelled after 5 failures + cool-down
  t += 31_000; const c3 = p.start().code; assert.equal(p.redeem(c3).ok, true);
  const c4 = p.start(1000).code; t += 2000; assert.equal(p.redeem(c4).ok, false);   // expired
});

test('pairing over HTTP: /api/hello is open, /api/pair/start needs the token, /api/pair hands out the token for the right code only', async () => {
  const s = await stack({ robot: false }); s.core.cfg.get().server.authToken = 'S3CRET';
  try {
    assert.equal((await (await fetch(s.base + '/api/hello')).json()).authRequired, true);
    assert.equal((await fetch(s.base + '/api/pair/start', { method: 'POST' })).status, 401);
    const start = await (await fetch(s.base + '/api/pair/start', { method: 'POST', headers: { authorization: 'Bearer S3CRET' } })).json();
    const bad = await fetch(s.base + '/api/pair', { method: 'POST', body: JSON.stringify({ code: start.code === '000000' ? '111111' : '000000' }) }); assert.equal(bad.status, 403);
    const ok = await fetch(s.base + '/api/pair', { method: 'POST', body: JSON.stringify({ code: start.code }) }); assert.equal(ok.status, 200); assert.equal((await ok.json()).token, 'S3CRET');
    assert.equal((await fetch(s.base + '/api/pair', { method: 'POST', body: JSON.stringify({ code: start.code }) })).status, 403);   // used
    assert.equal((await fetch(s.base + '/api/status')).status, 401);                                                                   // everything else still needs the token
  } finally { await s.close(); }
});

test('LAN discovery answers the query with product/port only and ignores anything else', async () => {
  const srv = await startDiscovery({ port: 0, httpPort: 8765, version: '9.9.9', address: '127.0.0.1' });
  const port = (srv.address() as any).port; const cli = dgram.createSocket('udp4');
  try {
    const got = new Promise<any>((res) => cli.once('message', (m) => res(JSON.parse(m.toString())))); cli.send(DISCOVERY_QUERY, port, '127.0.0.1');
    const r = await got; assert.equal(r.product, 'UR GO'); assert.equal(r.port, 8765); assert.equal(r.version, '9.9.9'); assert.equal(Object.keys(r).sort().join(), 'name,port,product,version');
    let extra = false; cli.once('message', () => { extra = true; }); cli.send('hello', port, '127.0.0.1'); cli.send('x'.repeat(200), port, '127.0.0.1'); await sleep(200); assert.equal(extra, false);
  } finally { cli.close(); srv.close(); }
});
