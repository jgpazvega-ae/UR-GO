import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import { MockController } from '../mock-controller/mock';
import { MockOllama } from '../mock-ollama/server';
import { ConfigStore, DEFAULT_CONFIG } from '../../shared/configuration/config';
import { UrGoCore } from '../../core/conversation/core';
import { createHttpServer } from '../../server/http';
import { DASHBOARD_READ_ONLY_COMMANDS } from '../../robot/dashboard/client';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(25); } }
const fixture = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'pick_place.script'), 'utf8');
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

async function stack(opts: { robot?: boolean; token?: string } = {}) {
  const mock = new MockController({ rtdePort: 0, dashboardPort: 0 }); if (opts.robot !== false) await mock.start();
  const mo = new MockOllama({ models: ['qwen3:8b'], reply: () => 'ANSWER' }); await mo.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-bkapi-'));
  const cfg = structuredClone(DEFAULT_CONFIG); cfg.dataDir = dir; cfg.ai.endpoint = mo.url; cfg.ai.requestTimeoutMs = 3000; cfg.ai.maxRetries = 0;
  cfg.robot = { ...cfg.robot, rtdePort: opts.robot === false ? 9 : mock.rtdePort, dashboardPort: opts.robot === false ? 9 : mock.dashboardPort, primaryPort: opts.robot === false ? 0 : mock.primaryPort, rtdeFrequencyHz: 25, dashboardPollMs: 150, connectTimeoutMs: 300, reconnectMinMs: 100, reconnectMaxMs: 300 }; cfg.server.authToken = opts.token ?? '';
  const core = new UrGoCore({ config: new ConfigStore(path.join(dir, 'config.json'), cfg) }); core.start();
  const srv = createHttpServer(core); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  if (opts.robot !== false) await until(() => core.connector.status().rtde.state === 'connected' && core.connector.dashboard() !== null && core.connector.latest() !== null);
  const H: Record<string, string> = { 'content-type': 'application/json', ...(opts.token ? { authorization: 'Bearer ' + opts.token } : {}) };
  const call = async (method: string, p: string, body?: unknown) => { const r = await fetch(base + p, { method, headers: p.endsWith('/approve') ? { ...H, 'x-ur-go-action': 'user' } : H, body: body === undefined ? undefined : JSON.stringify(body) }); const buf = Buffer.from(await r.arrayBuffer()); let j: any = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* binary */ } return { status: r.status, json: j, buf, headers: r.headers }; };
  return { mock, core, srv, base, dir, call, close: async () => { core.stop(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); await mo.stop(); await mock.stop(); } };
}

test('diagnose -> stage files -> backup -> verify -> download -> work copy -> proposal exports a NEW file; robot only ever queried read-only', async () => {
  const s = await stack(); try {
    assert.deepEqual((await s.call('GET', '/api/diagnostic/last')).json, { diagnostic: null });
    const d = (await s.call('POST', '/api/diagnostic/run', {})).json;
    assert.match(d.id, /^d_[0-9a-f]{8}$/); assert.ok(['ok', 'partial', 'unavailable'].includes(d.overall));
    assert.deepEqual(d.steps.map((x: any) => x.id), ['robot', 'safety', 'program', 'installation', 'messages', 'protective-stops', 'files']);
    for (const st of d.steps) { assert.ok(['ok', 'partial', 'unavailable'].includes(st.status)); assert.equal(typeof st.label, 'string'); assert.equal(typeof st.detail, 'string'); }
    assert.equal(d.summary.robotModel, 'UR5e'); assert.equal(d.summary.dataOrigin, 'simulated'); assert.equal(d.summary.programContext, 'name'); assert.equal(d.summary.robotMode, 'RUNNING');
    assert.equal(typeof d.summary.controllerMessages, 'number'); assert.equal(typeof d.summary.protectiveStops, 'number');
    assert.equal(d.steps.find((x: any) => x.id === 'files').status, 'unavailable'); assert.ok(d.missing.some((m: string) => /Program files/.test(m)));
    assert.equal((await s.call('GET', '/api/diagnostic/last')).json.id, d.id);

    const st = await s.call('POST', '/api/backup/files', { source: 'urcap', files: [
      { name: 'pick.script', kind: 'script', contentBase64: b64(fixture), mtime: '2026-12-01T08:00:00Z' },
      { name: 'pick.urp', kind: 'program', contentBase64: b64('<URProgram name="pick"/>') },
      { name: 'job(2).urp', kind: 'program', contentBase64: b64('<URProgram name="job"/>') },
      { name: '../../etc/passwd.urp', kind: 'program', contentBase64: b64('x') },
      { name: 'programs/x.urp', kind: 'program', contentBase64: b64('x') },
      { name: 'evil.sh', kind: 'other', contentBase64: b64('x') },
    ] });
    assert.equal(st.status, 200); assert.equal(st.json.staged, 3); assert.equal(st.json.total, 3); assert.equal(st.json.bytes, Buffer.byteLength(fixture) + 24 + 23);
    assert.deepEqual(st.json.rejected.map((r: any) => r.name), ['../../etc/passwd.urp', 'programs/x.urp', 'evil.sh']);
    assert.equal((await s.call('POST', '/api/backup/files', { files: [], source: 'robot' })).status, 400);
    assert.equal((await s.call('POST', '/api/backup/files', { files: 'x' })).status, 400);
    assert.equal((await s.call('POST', '/api/backup/create', { label: 'x'.repeat(81) })).status, 400);

    const c = await s.call('POST', '/api/backup/create', { label: 'Before cycle-time work' });
    assert.equal(c.status, 200); const b = c.json;
    assert.match(b.id, /^b_\d{8}-\d{6}_[0-9a-f]{4}$/); assert.equal(b.label, 'Before cycle-time work'); assert.equal(b.verified, true); assert.match(b.diagnosticId, /^d_/);
    assert.equal(b.fileCount, 7, 'diagnostic, context, controller-messages, installation-review + 3 robot files'); assert.ok(b.bytes > 0); assert.ok(Array.isArray(b.missing));
    assert.equal((await s.call('POST', '/api/backup/files', { files: [] })).json.total, 0, 'staging cleared after the backup');

    const list = (await s.call('GET', '/api/backups')).json; assert.deepEqual(Object.keys(list), ['backups']);
    assert.deepEqual(Object.keys(list.backups[0]).sort(), ['bytes', 'createdAt', 'fileCount', 'id', 'label', 'robotModel', 'software']); assert.equal(list.backups[0].robotModel, 'UR5e');
    const man = (await s.call('GET', `/api/backups/${b.id}`)).json;
    assert.equal(man.format, 1); assert.equal(man.tool.name, 'UR GO'); assert.equal(man.robot.dataOrigin, 'simulated');
    assert.deepEqual(man.files.map((f: any) => f.path).sort(), ['context.json', 'controller-messages.json', 'diagnostic.json', 'installation-review.json', 'robot-files/job(2).urp', 'robot-files/pick.script', 'robot-files/pick.urp']);
    assert.equal(man.files.find((f: any) => f.path === 'robot-files/pick.script').sha256, sha(fixture));
    assert.deepEqual((await s.call('POST', `/api/backups/${b.id}/verify`)).json, { ok: true, checked: 7, problems: [] });

    const dl = await s.call('GET', `/api/backups/${b.id}/download`);
    assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'application/gzip'); assert.equal(dl.headers.get('content-disposition'), `attachment; filename="ur-go-backup-${b.id}.tar.gz"`);
    const tgz = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-dl-')), 'b.tar.gz'); fs.writeFileSync(tgz, dl.buf);
    const names = execFileSync('tar', ['tzf', tgz], { encoding: 'utf8' }); assert.match(names, new RegExp(`${b.id}/robot-files/pick\\.script`)); assert.match(names, new RegExp(`${b.id}/manifest\\.json`));

    // .urp: copy only, not editable
    const wu = await s.call('POST', `/api/backups/${b.id}/work-copy`, { file: 'robot-files/pick.urp' });
    assert.equal(wu.status, 200); assert.equal(wu.json.editable, false); assert.equal(wu.json.name, 'pick_urgo-copy.urp'); assert.equal(wu.json.note, 'UR GO cannot modify this format yet; a change plan can be exported as text');
    // .script: copy + imported as program text -> existing proposal flow -> NEW exported file
    const ws = await s.call('POST', `/api/backups/${b.id}/work-copy`, { file: 'robot-files/pick.script' });
    assert.equal(ws.status, 200); assert.match(ws.json.workId, /^w_[0-9a-f]{8}$/); assert.equal(ws.json.editable, true); assert.equal(ws.json.name, 'pick_urgo-copy.script');
    assert.equal(ws.json.path, path.join(s.dir, 'work', ws.json.workId, 'pick_urgo-copy.script')); assert.equal(fs.readFileSync(ws.json.path, 'utf8'), fixture);
    assert.equal(s.core.stores.program?.name, 'pick_urgo-copy.script'); assert.equal(s.core.context().program.level, 'full');
    const work = (await s.call('GET', '/api/work')).json; assert.deepEqual(Object.keys(work), ['items']); assert.equal(work.items.length, 2);
    assert.deepEqual(Object.keys(work.items[0]).sort(), ['createdAt', 'editable', 'fromBackup', 'name', 'workId']); assert.equal(work.items[0].fromBackup, b.id);

    const pr = await s.call('POST', '/api/proposals', {}); assert.equal(pr.status, 201);
    assert.equal((await s.call('POST', `/api/proposals/${pr.json.id}/approve`, { by: 'Ana', confirmation: `APPROVE ${pr.json.id}` })).status, 200);
    const ex = await s.call('POST', `/api/proposals/${pr.json.id}/export`); assert.equal(ex.status, 200);
    const exported = fs.readFileSync(path.join(ex.json.dir, 'PROPOSED.script'), 'utf8'); assert.notEqual(exported, fixture, 'a NEW file with the change');
    assert.equal(fs.readFileSync(ws.json.path, 'utf8'), fixture, 'work copy untouched by the export');
    assert.equal(fs.readFileSync(path.join(s.dir, 'backups', b.id, 'robot-files', 'pick.script'), 'utf8'), fixture, 'backup original untouched');
    assert.deepEqual((await s.call('POST', `/api/backups/${b.id}/verify`)).json, { ok: true, checked: 7, problems: [] });

    // bad ids / files
    for (const bad of ['..%2f..%2fetc', 'b_1', 'B_20261214-101112_abcd', 'b_20261214-101112_abcd%00']) assert.equal((await s.call('GET', `/api/backups/${bad}`)).status, 400, bad);
    assert.equal((await s.call('POST', '/api/backups/b_20000101-000000_0000/verify')).status, 404);
    assert.equal((await s.call('POST', `/api/backups/${b.id}/work-copy`, { file: 'robot-files/../manifest.json' })).status, 400);
    assert.equal((await s.call('POST', `/api/backups/${b.id}/work-copy`, { file: 'robot-files/nope.urp' })).status, 404);

    // tampering after chmod is detected over the API too
    const f = path.join(s.dir, 'backups', b.id, 'robot-files', 'pick.urp'); fs.chmodSync(f, 0o644); fs.writeFileSync(f, 'changed');
    assert.deepEqual((await s.call('POST', `/api/backups/${b.id}/verify`)).json, { ok: false, checked: 7, problems: [{ path: 'robot-files/pick.urp', problem: 'modified' }] });

    const audit = (await s.call('GET', '/api/audit?n=500')).json.entries.map((e: any) => e.action);
    for (const a of ['diagnostic.run', 'backup.stage', 'backup.create', 'backup.verify', 'backup.download', 'work.copy']) assert.ok(audit.includes(a), a);
    const allowed: readonly string[] = DASHBOARD_READ_ONLY_COMMANDS; for (const cmd of s.mock.commandsReceived) assert.ok(allowed.includes(cmd), 'only read-only queries reached the controller: ' + cmd);
    assert.equal(s.mock.primaryBytesReceived, 0);
  } finally { await s.close(); }
});

test('no robot, nothing uploaded: backup is still created (core capture only) and says what is missing; auth is required', async () => {
  const s = await stack({ robot: false, token: 'tok' }); try {
    await sleep(300);
    assert.equal((await fetch(s.base + '/api/backups')).status, 401);
    assert.equal((await fetch(s.base + '/api/diagnostic/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const d = (await s.call('POST', '/api/diagnostic/run', {})).json; assert.notEqual(d.overall, 'ok'); assert.equal(d.summary.robotModel, null); assert.equal(d.summary.programContext, 'none');
    assert.equal(d.steps.find((x: any) => x.id === 'robot').status, 'unavailable');
    const b = (await s.call('POST', '/api/backup/create', {})).json; assert.equal(b.verified, true); assert.equal(b.label, '');
    assert.match(b.missing[0], /No program files were provided/); assert.ok(b.missing.some((m: string) => /Robot connection/.test(m)));
    const man = (await s.call('GET', `/api/backups/${b.id}`)).json; assert.ok(man.files.every((f: any) => f.source === 'core-capture'));
  } finally { await s.close(); }
});

test('upload route accepts a 20 MB file in one request (~27 MB base64) and refuses 20 MB + 1 per file; other routes keep small limits', async () => {
  const s = await stack({ robot: false }); try {
    const big = Buffer.alloc(20 * 1024 * 1024, 0x41);
    const ok = await s.call('POST', '/api/backup/files', { source: 'urcap', files: [{ name: 'big.urp', kind: 'program', contentBase64: big.toString('base64') }] });
    assert.equal(ok.status, 200); assert.equal(ok.json.staged, 1); assert.equal(ok.json.bytes, big.length);
    const over = await s.call('POST', '/api/backup/files', { source: 'urcap', files: [{ name: 'big2.urp', kind: 'program', contentBase64: Buffer.alloc(big.length + 1, 0x41).toString('base64') }] });
    assert.equal(over.status, 200); assert.equal(over.json.staged, 0); assert.match(over.json.rejected[0].reason, /larger than/);
    assert.equal((await s.call('POST', '/api/backup/create', { label: 'x'.repeat(10000) })).status, 413);
  } finally { await s.close(); }
});
