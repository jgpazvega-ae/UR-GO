import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as net from 'net';
import * as http from 'http';
import { RtdeClient } from '../robot/rtde/client';
import { analyzeProgram } from './recommendations/optimizer';
import { applyPatches } from './recommendations/proposals';
import { parseURScript } from '../robot/program/urscript';
import { loadConfigStore } from '../shared/configuration/config';
import { buildRobotContext, ContextStores } from './context/state';

test('RTDE: a socket reset during the handshake is a rejected promise, not an uncaught exception', async () => {
  const srv = net.createServer((s) => { s.on('data', () => s.resetAndDestroy()); s.on('error', () => {}); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const port = (srv.address() as net.AddressInfo).port;
  let uncaught: unknown = null; const h = (e: unknown) => { uncaught = e; }; process.on('uncaughtException', h);
  try {
    const c = new RtdeClient('127.0.0.1', port, 800); await c.connect();
    await assert.rejects(() => c.setupAndStart(['timestamp'], 10));
    await new Promise((r) => setTimeout(r, 100)); assert.equal(uncaught, null);
  } finally { process.off('uncaughtException', h); srv.close(); }
});

test('optimizer: moves separated by assignment or IO are not "duplicates"; blend patch never corrupts a call', () => {
  const a = parseURScript('def p():\n  movel(t, a=1.0, v=0.2)\n  t = pose_add(t, [0,0,0.1,0,0,0])\n  movel(t, a=1.0, v=0.2)\n  movel(p1, a=1.0, v=0.2)\n  set_digital_out(1, True)\n  movel(p1, a=1.0, v=0.2)\nend');
  assert.ok(!analyzeProgram(a, 'full').recommendations.some((r) => r.autoPatch === 'remove_duplicate'));
  const b = parseURScript('def p():\n  movel(p0, a=1.0, v=0.2)\n  movel(p1, a=1.2, v=0.25) # go (fast)\n  movel(p3, 1.2, 0.25, 0, 0)\n  movel(p4, a=1.0, v=0.2)\nend');
  const rep = analyzeProgram(b, 'full'); const blend = rep.recommendations.find((r) => r.autoPatch === 'add_blend');
  if (blend) {
    const out = applyPatches('def p():\n  movel(p0, a=1.0, v=0.2)\n  movel(p1, a=1.2, v=0.25) # go (fast)\n  movel(p3, 1.2, 0.25, 0, 0)\n  movel(p4, a=1.0, v=0.2)\nend', [blend]).text;
    assert.ok(!/# go \(fast, r=/.test(out), 'argument must not be moved into the comment');
    assert.ok(!/movel\(p3, 1\.2, 0\.25, 0, 0, r=/.test(out), 'no duplicate radius');
  }
});

test('env overrides (token, host) are runtime-only and never written to config.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-')); const file = path.join(dir, 'config.json');
  const st = loadConfigStore(file, { UR_GO_TOKEN: 'secret', UR_GO_ROBOT_HOST: '10.9.9.9' } as any);
  assert.equal(st.get().server.authToken, 'secret'); assert.equal(st.get().robot.host, '10.9.9.9');
  assert.deepEqual(st.update({ ai: { temperature: 0.5 } }), []);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.server.authToken, ''); assert.equal(disk.robot.host, '127.0.0.1'); assert.equal(disk.ai.temperature, 0.5);
  assert.equal(st.get().server.authToken, 'secret');
});

test('safety facts are not reported from a cached sample when RTDE is disconnected', () => {
  const sample = { receivedAt: Date.now(), values: { safety_mode: 3, robot_mode: 7, runtime_state: 2 } };
  const conn: any = { status: () => ({ rtde: { state: 'error' }, dashboard: { state: 'error' }, origin: 'real' }), dashboard: () => null, latest: () => sample, events: () => [], messages: () => [] };
  const mon: any = { getEvents: () => [] };
  const ctx = buildRobotContext(conn, new ContextStores(), mon);
  assert.equal(ctx.robot.protectiveStop.value, null); assert.equal(ctx.robot.emergencyStop.value, null); assert.equal(ctx.robot.safetyMode.value, null);
});

test('HTTP: JSON bodies are required, foreign Origin and rebinding Host are refused', async () => {
  const { createHttpServer } = await import('../server/http');
  const { UrGoCore } = await import('./conversation/core');
  const { ConfigStore, DEFAULT_CONFIG } = await import('../shared/configuration/config');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-')); const c0 = structuredClone(DEFAULT_CONFIG); c0.dataDir = dir; c0.robot = { ...c0.robot, rtdePort: 9, dashboardPort: 9, primaryPort: 0, connectTimeoutMs: 200 };
  const core = new UrGoCore({ config: new ConfigStore(path.join(dir, 'c.json'), c0) }); core.start(); const srv = createHttpServer(core); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const port = (srv.address() as net.AddressInfo).port;
  const req = (headers: Record<string, string>, body?: string) => new Promise<number>((res, rej) => { const r = http.request({ host: '127.0.0.1', port, path: '/api/program/import', method: 'POST', headers }, (m) => { m.resume(); res(m.statusCode!); }); r.on('error', rej); if (body) r.write(body); r.end(); });
  try {
    const b = JSON.stringify({ name: 'x.script', text: 'movej([0,0,0,0,0,0])' });
    assert.equal(await req({ 'content-type': 'text/plain', 'content-length': String(b.length) }, b), 415);
    assert.equal(await req({ 'content-type': 'application/json', origin: 'http://evil.example', 'content-length': String(b.length) }, b), 403);
    assert.equal(await req({ 'content-type': 'application/json', host: 'rebind.evil.example', 'content-length': String(b.length) }, b), 403);
    assert.equal(await req({ 'content-type': 'application/json', 'content-length': String(b.length) }, b), 200);
  } finally { core.stop(); srv.closeAllConnections?.(); srv.close(); }
});
