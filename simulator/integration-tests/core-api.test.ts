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
  cfg.robot = { ...cfg.robot, rtdePort: opts.robot === false ? 9 : mock.rtdePort, dashboardPort: opts.robot === false ? 9 : mock.dashboardPort, rtdeFrequencyHz: 25, dashboardPollMs: 150, connectTimeoutMs: 300, reconnectMinMs: 100, reconnectMaxMs: 300 }; cfg.server.authToken = opts.token ?? '';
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
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/approve`, { method: 'POST', body: JSON.stringify({ by: 'Ana', confirmation: 'ok' }) })).status, 400);
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/approve`, { method: 'POST', body: JSON.stringify({ by: 'Ana', confirmation: `APPROVE ${p.id}` }) })).status, 200);
    const ex = await (await fetch(s.base + `/api/proposals/${p.id}/export`, { method: 'POST' })).json(); assert.ok(ex.ok);
    const allowed: readonly string[] = DASHBOARD_READ_ONLY_COMMANDS; for (const c of s.mock.commandsReceived) assert.ok(allowed.includes(c), 'only read-only queries reached the controller: ' + c);
  } finally { await s.close(); }
});

test('the UI is served and references only relative API paths', async () => {
  const s = await stack(); try { const html = await (await fetch(s.base + '/')).text(); assert.match(html, /UR GO/); const js = await (await fetch(s.base + '/app.js')).text(); assert.doesNotMatch(js, /fetch\('\/api/); assert.match(js, /'api\/'/); } finally { await s.close(); }
});

// ---------- routines (templates), taught points, program errors ----------
const post = (base: string, p: string, body: unknown) => fetch(base + p, { method: 'POST', body: JSON.stringify(body) });
const rbase = { payloadKg: 1, payloadCogM: [0, 0, 0.05], gripperOutput: 0 };

test('routines over HTTP: teach (read-only) -> compile -> propose -> human approval -> export; nothing reaches the controller', async () => {
  const s = await stack(); try {
    const t = await (await fetch(s.base + '/api/routines/templates')).json(); assert.equal(t.templates.length, 3);
    const a = await post(s.base, '/api/taught', { name: 'pickA' }); assert.equal(a.status, 201); const ja = await a.json(); assert.equal(ja.point.origin, 'simulated'); assert.equal(ja.point.pose.length, 6);
    assert.equal((await post(s.base, '/api/taught', { name: '../x' })).status, 409);
    await post(s.base, '/api/taught', { name: 'placeB' });
    const bad = await post(s.base, '/api/routines/compile', { templateId: 'pick_place', params: { ...rbase, pickPose: '@pickA' } }); assert.equal(bad.status, 422); assert.ok((await bad.json()).errors.some((e: string) => /placePose/.test(e)));
    const ok = await post(s.base, '/api/routines/compile', { templateId: 'pick_place', params: { ...rbase, pickPose: '@pickA', placePose: '@placeB' } }); assert.equal(ok.status, 200);
    const j = await ok.json(); assert.ok(j.warnings.some((w: string) => /SIMULATED/.test(w)), 'simulated taught points are flagged'); assert.match(j.script, /ADVISORY ONLY/);
    const pr = await post(s.base, '/api/routines/propose', { templateId: 'pick_place', params: { ...rbase, pickPose: '@pickA', placePose: '@placeB' } }); assert.equal(pr.status, 201); const p = (await pr.json()).proposal; assert.equal(p.kind, 'routine');
    assert.equal((await fetch(s.base + `/api/proposals/${p.id}/export`, { method: 'POST' })).status, 400, 'cannot export before approval');
    assert.equal((await post(s.base, `/api/proposals/${p.id}/approve`, { by: 'Ana', confirmation: `APPROVE ${p.id}` })).status, 200);
    const ex = await post(s.base, `/api/proposals/${p.id}/export`, {}); assert.equal(ex.status, 200); const exj = await ex.json(); assert.ok(fs.readFileSync(path.join(exj.dir, 'PROPOSED.script'), 'utf8').includes('def ur_go_pick_place'));
    assert.ok(s.mock.commandsReceived.every((c) => (DASHBOARD_READ_ONLY_COMMANDS as readonly string[]).includes(c)), 'controller only ever saw read-only queries');
  } finally { await s.close(); }
});

test('taught points need live RTDE (never guessed); program errors are found and mechanically fixed only after approval', async () => {
  const off = await stack({ robot: false }); try { assert.equal((await post(off.base, '/api/taught', { name: 'p1' })).status, 409); } finally { await off.close(); }
  const s = await stack(); try {
    assert.equal((await (await fetch(s.base + '/api/program/errors')).json()).available, false);
    const prog = 'def p():\n  movej([0,0,0,0,0,0], a=1.0, v=0.5)\n  while True:\n    x = 1\n  end\nend';
    await post(s.base, '/api/program/import', { name: 'busy.script', text: prog, complete: true });
    const e = await (await fetch(s.base + '/api/program/errors')).json(); assert.ok(e.findings.some((f: any) => f.code === 'busy_loop' && f.autoFixable));
    const fx = await post(s.base, '/api/program/fix', {}); assert.equal(fx.status, 201); const p = (await fx.json()).proposal; assert.equal(p.kind, 'fix'); assert.match(p.proposedText, /sync\(\)/); assert.equal(p.originalText, prog.replace(/\r/g, ''));
    assert.equal((await post(s.base, `/api/proposals/${p.id}/approve`, { by: 'Ana', confirmation: 'yes' })).status, 400);
  } finally { await s.close(); }
});

test('natural language -> routine parameters: the model cannot invent poses or values; result is validated by the deterministic compiler', async () => {
  const reply = () => JSON.stringify({ template: 'pick_place', params: { pickPose: '@pickA', placePose: [9, 9, 9, 0, 0, 0], payloadKg: 1, payloadCogM: [0, 0, 0.05], gripperOutput: 3, cycles: 7, speedMs: 0.9 }, notes: 'ok' });
  const s = await stack({ ollama: { reply } }); try {
    await post(s.base, '/api/taught', { name: 'pickA' });
    const r = await post(s.base, '/api/routines/from-text', { text: 'Pick at pickA and place; payload 1 kg with cog 0, 0, 0.05; gripper output 3; 7 cycles' }); assert.equal(r.status, 200); const j = await r.json();
    assert.equal(j.template, 'pick_place'); assert.equal(j.params.pickPose, '@pickA'); assert.equal(j.params.cycles, 7); assert.equal(j.params.gripperOutput, 3);
    assert.equal(j.params.placePose, undefined, 'invented pose dropped'); assert.equal(j.params.speedMs, undefined, 'unstated value dropped'); assert.ok(j.missing.includes('placePose')); assert.ok(j.dropped.length >= 2);
    assert.equal(j.compile.ok, false, 'incomplete -> not compiled, missing info is reported');
  } finally { await s.close(); }
  const bad = await stack({ ollama: { reply: () => 'not json' } }); try { assert.equal((await post(bad.base, '/api/routines/from-text', { text: 'palletize' })).status, 422); } finally { await bad.close(); }
});
