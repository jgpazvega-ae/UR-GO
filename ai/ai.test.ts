import test from 'node:test';
import assert from 'node:assert/strict';
import { OllamaProvider, OllamaError } from './providers/ollama/client';
import { ModelManager, recommendQwenForHardware } from './model-manager/manager';
import { MockOllama } from '../simulator/mock-ollama/server';
import { DEFAULT_CONFIG } from '../shared/configuration/config';

const prov = (url: string, over: Partial<{ connectTimeoutMs: number; requestTimeoutMs: number; maxRetries: number }> = {}) => new OllamaProvider(() => ({ endpoint: url, connectTimeoutMs: 400, requestTimeoutMs: 800, maxRetries: 1, ...over }));
async function collect(g: AsyncGenerator<any>) { let t = ''; let done: any; for await (const c of g) { if (c.content) t += c.content; if (c.done) done = c; } return { text: t, done }; }

test('health, model listing and streaming chat against the Ollama API contract', async () => {
  const mo = new MockOllama({ models: ['qwen3:8b', 'nomic-embed-text:latest'], reply: () => 'Hello from the robot assistant' }); await mo.start();
  try {
    const p = prov(mo.url); const h = await p.health(); assert.equal(h.reachable, true); assert.equal(h.version, '0.0.0-mock');
    assert.deepEqual((await p.listModels()).map((m) => m.name), ['qwen3:8b', 'nomic-embed-text:latest']);
    const r = await collect(p.chatStream([{ role: 'user', content: 'hi' }], { model: 'qwen3:8b', think: false, temperature: 0.1, numCtx: 4096 }));
    assert.equal(r.text, 'Hello from the robot assistant'); assert.equal(r.done.stats.evalTokens > 0, true);
    const body = mo.requests.find((x) => x.path === '/api/chat')!.body; assert.equal(body.think, false); assert.equal(body.stream, true); assert.equal(body.options.num_ctx, 4096);
  } finally { await mo.stop(); }
});

test('unreachable server: clear error, reconnect attempts bounded', async () => {
  const p = prov('http://127.0.0.1:9', { maxRetries: 1 }); const h = await p.health(); assert.equal(h.reachable, false); assert.equal(h.errorKind, 'unreachable'); assert.match(h.error!, /Cannot reach Ollama/);
  await assert.rejects(() => collect(p.chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:8b' })), (e: OllamaError) => e.kind === 'unreachable');
});

test('timeout when the server accepts but never answers', async () => {
  const mo = new MockOllama({ mode: 'hang' }); await mo.start();
  try { const t0 = Date.now(); await assert.rejects(() => collect(prov(mo.url, { requestTimeoutMs: 300, maxRetries: 1 }).chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:8b' })), (e: OllamaError) => e.kind === 'timeout');
    assert.ok(Date.now() - t0 < 3000, 'did not hang'); assert.equal(mo.requests.filter((r) => r.path === '/api/chat').length, 2, 'one retry'); } finally { await mo.stop(); }
});

test('model not installed -> actionable message with the pull command, no retry', async () => {
  const mo = new MockOllama({ models: ['qwen3:8b'] }); await mo.start();
  try { await assert.rejects(() => collect(prov(mo.url).chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:32b' })), /ollama pull qwen3:32b/); assert.equal(mo.requests.filter((r) => r.path === '/api/chat').length, 1); } finally { await mo.stop(); }
});

test('server errors, malformed stream and mid-stream disconnect are reported, not swallowed', async () => {
  for (const mode of ['http500', 'bad-json', 'drop-mid-stream'] as const) {
    const mo = new MockOllama({ mode, reply: () => 'abcdefghijklmnopqrstuvwxyz0123456789' }); await mo.start();
    try { await assert.rejects(() => collect(prov(mo.url, { maxRetries: 0 }).chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:8b' })), (e: Error) => e instanceof Error, mode); } finally { await mo.stop(); }
  }
});

test('cancellation aborts the stream', async () => {
  const mo = new MockOllama({ mode: 'hang' }); await mo.start(); const ac = new AbortController();
  try { setTimeout(() => ac.abort(), 100); await assert.rejects(() => collect(prov(mo.url, { requestTimeoutMs: 5000 }).chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:8b', signal: ac.signal }))); } finally { await mo.stop(); }
});

function mgr(models: string[], cfgPatch: Partial<typeof DEFAULT_CONFIG.ai> = {}) {
  const fake: any = { listModels: async () => models.map((name) => ({ name })) }; const cfg = structuredClone(DEFAULT_CONFIG); cfg.ai = { ...cfg.ai, ...cfgPatch }; return new ModelManager(fake, () => cfg);
}
test('model manager verifies availability before selecting and prefers Qwen3', async () => {
  assert.equal((await mgr(['llama3:8b', 'qwen3:4b', 'qwen3:8b']).resolve()).selected, 'qwen3:8b', 'preference order, not list order');
  assert.equal((await mgr(['qwen3:4b'], { model: 'qwen3:32b' }).resolve()).selected, 'qwen3:4b'); assert.ok((await mgr(['qwen3:4b'], { model: 'qwen3:32b' }).resolve()).warnings[0].includes('not installed'));
  assert.equal((await mgr(['qwen3:8b'], { model: 'qwen3:8b' }).resolve()).reason, 'configured model');
  assert.equal((await mgr(['qwen2.5-coder:7b']).resolve()).selected, 'qwen2.5-coder:7b', 'other Qwen releases are accepted');
  const nq = await mgr(['llama3:8b']).resolve(); assert.equal(nq.selected, 'llama3:8b'); assert.equal(nq.isQwen, false); assert.match(nq.warnings.join(' '), /No Qwen model installed/);
  const none = await mgr(['nomic-embed-text:latest']).resolve(); assert.equal(none.selected, null, 'embedding models are never chat models'); assert.match(none.warnings.join(' '), /ollama pull qwen3/);
  assert.equal((await mgr(['qwen3:8b']).resolve()).installed[0].isQwen, true);
});

test('hardware recommendation stays inside the documented Qwen3 sizes', () => {
  assert.equal(recommendQwenForHardware({ vramGb: 24 }).chat, 'qwen3:30b'); assert.equal(recommendQwenForHardware({ vramGb: 12 }).chat, 'qwen3:14b'); assert.equal(recommendQwenForHardware({ vramGb: 8 }).chat, 'qwen3:8b');
  assert.equal(recommendQwenForHardware({ ramGb: 16 }).chat, 'qwen3:8b'); assert.equal(recommendQwenForHardware({ ramGb: 4 }).chat, 'qwen3:1.7b');
});

test('cancelling mid-stream (after headers) stops generation: the Ollama request is aborted', async () => {
  const mo = new MockOllama({ mode: 'slow' }); await mo.start(); const ac = new AbortController();
  try {
    let got = 0; const t0 = Date.now();
    await assert.rejects(async () => { for await (const c of prov(mo.url, { requestTimeoutMs: 5000 }).chatStream([{ role: 'user', content: 'x' }], { model: 'qwen3:8b', signal: ac.signal })) { if (c.content && ++got === 3) ac.abort(); } }, /Cancelled/);
    assert.ok(Date.now() - t0 < 2000);
    await new Promise((r) => setTimeout(r, 150)); assert.equal(mo.slowClosed, true, 'server saw the client disconnect');
  } finally { await mo.stop(); }
});

import { ModelInstaller, MODEL_CATALOG } from './model-manager/installer';
const until = async (f: () => boolean, ms = 3000) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 15)); };

test('installer pulls an allowlisted model with progress and reports success', async () => {
  const mo = new MockOllama({ models: [] }); await mo.start();
  try {
    let installed = 0; const ins = new ModelInstaller(() => mo.url, () => installed++);
    assert.equal(ins.start('qwen3:4b'), null);
    assert.match(ins.start('qwen3:8b') ?? '', /already in progress/);
    await until(() => ins.status().state !== 'pulling');
    const st = ins.status(); assert.equal(st.state, 'done'); assert.equal(st.percent, 100); assert.equal(installed, 1);
    assert.equal(mo.requests.find((r) => r.path === '/api/pull')!.body.model, 'qwen3:4b');
    assert.deepEqual((await prov(mo.url).listModels()).map((m) => m.name), ['qwen3:4b']);
  } finally { await mo.stop(); }
});

test('installer refuses names outside the catalog and never calls Ollama for them', async () => {
  const mo = new MockOllama({}); await mo.start();
  try {
    const ins = new ModelInstaller(() => mo.url);
    for (const bad of ['llama3', 'qwen3:4b; rm -rf /', '../x', '', 'hf.co/evil/model']) assert.match(ins.start(bad) ?? '', /not in the allowed list/);
    assert.equal(mo.requests.some((r) => r.path === '/api/pull'), false);
    assert.ok(MODEL_CATALOG.every((m) => /^[a-z0-9.:\-]+$/.test(m.name)));
  } finally { await mo.stop(); }
});

test('installer reports Ollama errors, unreachable server and supports cancel', async () => {
  const bad = new MockOllama({ pullFails: true }); await bad.start();
  try { const ins = new ModelInstaller(() => bad.url); ins.start('qwen3:4b'); await until(() => ins.status().state !== 'pulling'); assert.equal(ins.status().state, 'error'); assert.match(ins.status().error!, /does not exist/); } finally { await bad.stop(); }
  const off = new ModelInstaller(() => 'http://127.0.0.1:9'); off.start('qwen3:4b'); await until(() => off.status().state !== 'pulling'); assert.match(off.status().error!, /Cannot reach Ollama/);
  const slow = new MockOllama({ models: [], pullIntervalMs: 500 }); await slow.start();
  try { const ins = new ModelInstaller(() => slow.url); ins.start('qwen3:4b'); await new Promise((r) => setTimeout(r, 100)); assert.equal(ins.cancel(), true); await until(() => ins.status().state !== 'pulling'); assert.equal(ins.status().state, 'cancelled'); assert.equal(ins.cancel(), false); } finally { await slow.stop(); }
});

import { buildSystemPrompt, customRulesBlock } from './prompts/system';
test('system prompt carries the brand-conduct and programming-expert rules, keeps safety first, and custom rules cannot outrank it', () => {
  const ctx = { generatedAt: '', dataOrigin: 'simulated', originNote: '', connection: { host: 'h', rtde: { state: 'connected' }, dashboard: { state: 'connected' } }, robot: {}, motion: {}, application: {}, program: { levelLabel: 'Name only', loadedProgramName: null, importedProgram: null, caveat: '' }, installation: { available: false, note: '', info: null }, system: { unsupportedRtdeVariables: [], unsupportedDashboardQueries: [], recentEvents: [] }, controllerMessages: { stream: 'x', items: [] }, missing: [] } as any;
  const p = buildSystemPrompt({ lang: 'en', context: ctx, attachments: [], knowledge: [], customRules: 'Always sign answers with "UR GO team".\u0007' });
  assert.match(p, /BRAND AND CONDUCT POLICY/); assert.match(p, /Universal Robots, MiR.*Teradyne Robotics/s); assert.match(p, /Do not disparage competitors/);
  assert.match(p, /EXPERT ROLE: PROGRAMMING/); assert.match(p, /URScript/);
  assert.ok(p.indexOf('IDENTITY AND LIMITS') < p.indexOf('ORGANISATION RULES'), 'safety rules come before custom rules');
  assert.match(p, /NEVER override the IDENTITY AND LIMITS/); assert.match(p, /UR GO team/); assert.equal(p.includes('\u0007'), false);
  assert.equal(customRulesBlock('   '), ''); assert.ok(customRulesBlock('x'.repeat(9000)).length < 4400);
});
