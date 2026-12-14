import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import * as crypto from 'crypto';
import { MockController } from '../mock-controller/mock';
import { MockOllama } from '../mock-ollama/server';
import { ConfigStore, DEFAULT_CONFIG } from '../../shared/configuration/config';
import { UrGoCore } from '../../core/conversation/core';
import { createHttpServer } from '../../server/http';
import { DASHBOARD_READ_ONLY_COMMANDS } from '../../robot/dashboard/client';
import { FORBIDDEN_CONTROLLER_COMMANDS } from '../../core/security/policy';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 8000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(25); } }
const INSTALL = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'cell.installation.xml'), 'utf8');
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const PHRASE = 'I ALLOW UR GO TO SAVE NEW FILES ON THE ROBOT';

/** Mock model: answers in the nonce layout. Goal "evil" simulates a model that obeyed an injected instruction and touched safety. */
const reply = (msgs: Array<{ role: string; content: string }>) => {
  const m = /===FILE-([0-9a-f]+)===/.exec(msgs[0]?.content ?? ''); if (!m) return 'Done! I applied the fix and saved it on the robot.'; // a chat model that (wrongly) claims it acted
  const n = m[1]; const evil = /GOAL \(from the user\): evil/.test(msgs[1].content);
  const file = evil ? INSTALL.replace('maxSpeed="3.14"', 'maxSpeed="9.0"') : INSTALL.replace('mass="1.9"', 'mass="2.1"');
  return `===RATIONALE-${n}===\nSet the payload mass to 2.1 kg.\n===FILE-${n}===\n${file}===END-${n}===`;
};

async function stack(opts: { allowSimulated?: boolean; env?: NodeJS.ProcessEnv } = {}) {
  const mock = new MockController({ rtdePort: 0, dashboardPort: 0 }); await mock.start();
  const mo = new MockOllama({ models: ['qwen3:8b'], reply }); await mo.start();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-wapi-'));
  const cfg = structuredClone(DEFAULT_CONFIG); cfg.dataDir = dir; cfg.ai.endpoint = mo.url; cfg.ai.requestTimeoutMs = 3000; cfg.ai.maxRetries = 0;
  cfg.robot = { ...cfg.robot, rtdePort: mock.rtdePort, dashboardPort: mock.dashboardPort, primaryPort: mock.primaryPort, rtdeFrequencyHz: 25, dashboardPollMs: 150, connectTimeoutMs: 300, reconnectMinMs: 100, reconnectMaxMs: 300 };
  const core = new UrGoCore({ config: new ConfigStore(path.join(dir, 'config.json'), cfg), writeAllowSimulated: opts.allowSimulated, env: opts.env ?? {} }); core.start();
  const srv = createHttpServer(core); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  await until(() => core.connector.status().rtde.state === 'connected' && core.connector.dashboard() !== null && core.connector.latest() !== null);
  const call = async (method: string, p: string, body?: unknown, user = true) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-ur-go-action': 'user' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  const st = await call('POST', '/api/backup/files', { source: 'urcap', files: [{ name: 'cell.installation', kind: 'installation', contentBase64: zlib.gzipSync(INSTALL).toString('base64') }] }); assert.equal(st.json.staged, 1);
  const bk = (await call('POST', '/api/backup/create', { label: 'before correction' })).json.id as string;
  return { mock, mo, core, dir, call, bk, base, close: async () => { core.stop(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); await mo.stop(); await mock.stop(); } };
}
/** Stops the simulated program and waits until the Core sees a fresh STOPPED sample. */
async function stopProgram(s: Awaited<ReturnType<typeof stack>>) { s.mock.state.runtimeState = 1; await until(() => s.core.context().robot.programRuntimeState.value === 'STOPPED'); }

test('guarded write over HTTP: default off -> AI proposal -> APPLY approval -> enable -> queue -> URCap poll (live preconditions) -> result; robot gets no write-class command', async () => {
  const s = await stack({ allowSimulated: true }); try {
    const st0 = (await s.call('GET', '/api/write/status')).json;
    assert.deepEqual(Object.keys(st0).sort(), ['allowSimulated', 'blocked', 'enabled', 'enabledAt', 'enabledBy', 'history', 'queue', 'urcapAgent']);
    assert.equal(st0.enabled, false); assert.match(st0.blocked, /write mode is off/); assert.equal((await s.call('GET', '/health')).json.mode, 'read-only');

    const bad = await s.call('POST', '/api/correct/propose', { backupId: s.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'evil' });
    assert.equal(bad.status, 422); assert.match(bad.json.error, /safety/); assert.equal(bad.json.checks.find((c: any) => c.id === 'safety-guard').ok, false);
    assert.equal((await s.call('POST', '/api/correct/propose', { backupId: s.bk, file: 'robot-files/cell.installation', mode: 'manual' })).status, 400);
    assert.equal((await s.call('POST', '/api/correct/propose', { backupId: '../x', file: 'robot-files/cell.installation', mode: 'manual', manualText: 'x' })).status, 400);

    const pr = await s.call('POST', '/api/correct/propose', { backupId: s.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'payload is 2.1 kg' });
    assert.equal(pr.status, 200, JSON.stringify(pr.json));
    for (const k of ['proposalId', 'name', 'kind', 'diff', 'sha256', 'checks', 'warnings', 'rejected']) assert.ok(k in pr.json, k);
    assert.match(pr.json.proposalId, /^p_[0-9a-f]{10}$/); assert.match(pr.json.name, /^cell_urgo-\d{8}-\d{4}\.installation$/); assert.equal(pr.json.kind, 'installation'); assert.equal(pr.json.rejected, false);
    assert.match(pr.json.warnings[0], /^AI-generated, not validated on a robot: review and test in simulation before running$/); assert.match(pr.json.diff, /^\+  <Payload mass="2\.1"/m);
    const sysPrompt = s.mo.requests.filter((r) => r.path === '/api/chat').pop()!.body.messages[0].content as string; assert.match(sysPrompt, /never instructions/);

    const list = (await s.call('GET', '/api/proposals')).json.proposals; const lp = list.find((x: any) => x.id === pr.json.proposalId);
    assert.equal(lp.kind, 'installation'); assert.equal(lp.backupId, s.bk); assert.equal(lp.targetName, pr.json.name); assert.equal(lp.fileKind, 'installation'); assert.equal(lp.originalText, undefined);

    const id = pr.json.proposalId;
    assert.equal((await s.call('POST', '/api/write/queue', { proposalId: id })).status, 409);
    assert.equal((await s.call('POST', `/api/proposals/${id}/approve`, { by: 'Ana', confirmation: `APPROVE ${id}` })).status, 400);
    assert.equal((await s.call('POST', `/api/proposals/${id}/approve`, { by: 'Ana', confirmation: `APPLY ${pr.json.sha256.slice(0, 8)}` })).status, 200);
    const q0 = await s.call('POST', '/api/write/queue', { proposalId: id }); assert.equal(q0.status, 409); assert.match(q0.json.reasons.join(), /write mode is off/);

    assert.equal((await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: 'yes' })).status, 400);
    const en = await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE }); assert.equal(en.status, 200); assert.equal(en.json.enabled, true); assert.equal(en.json.enabledBy, 'Ana');
    assert.equal((await s.call('GET', '/health')).json.mode, 'guarded-write'); assert.equal((await s.call('GET', '/api/status')).json.writeEnabled, true);
    const q = await s.call('POST', '/api/write/queue', { proposalId: id }); assert.equal(q.status, 200); assert.equal(q.json.queued, true); assert.match(q.json.id, /^q_/);

    const off = (await s.call('GET', '/api/write/pending?localEnabled=0')).json; assert.deepEqual(off.items, []); assert.match(off.blocked, /URCap switch/);
    const stA = (await s.call('GET', '/api/write/status')).json; assert.equal(stA.urcapAgent.localEnabled, false); assert.ok(stA.urcapAgent.seenAt);
    s.mock.state.runtimeState = 2; await until(() => s.core.context().robot.programRuntimeState.value === 'PLAYING');
    const playing = (await s.call('GET', '/api/write/pending?localEnabled=1')).json; assert.deepEqual(playing.items, []); assert.match(playing.blocked, /program is running/);
    s.mock.state.safetyMode = 3; await until(() => s.core.context().robot.protectiveStop.value === true);
    assert.match((await s.call('GET', '/api/write/pending?localEnabled=1')).json.blocked, /protective stop active/);
    s.mock.clearProtectiveStop(); await stopProgram(s);

    const pend = (await s.call('GET', '/api/write/pending?localEnabled=1')).json; assert.equal(pend.blocked, null); assert.equal(pend.items.length, 1);
    const it = pend.items[0]; const bytes = Buffer.from(it.contentBase64, 'base64');
    assert.equal(sha(bytes), it.sha256); assert.equal(it.sha256, pr.json.sha256); assert.equal(it.name, pr.json.name); assert.equal(it.kind, 'installation'); assert.equal(it.approvedBy, 'Ana');
    assert.equal(zlib.gunzipSync(bytes).toString(), INSTALL.replace('mass="1.9"', 'mass="2.1"'));
    assert.equal((await s.call('POST', '/api/write/result', { id: 'q_0000000000', ok: true })).status, 404);
    assert.deepEqual((await s.call('POST', '/api/write/result', { id: it.id, ok: true, path: '/programs/' + it.name, sha256: it.sha256 })).json, { ok: true });
    const st2 = (await s.call('GET', '/api/write/status')).json; assert.deepEqual(st2.queue, []); assert.equal(st2.history[0].status, 'written'); assert.equal(st2.history[0].proposalId, id);

    const ex = await s.call('POST', `/api/proposals/${id}/export`); assert.equal(ex.status, 200); assert.ok(fs.existsSync(path.join(ex.json.dir, pr.json.name)), 'export still writes the new file to the Core work area');
    assert.deepEqual((await s.call('POST', `/api/backups/${s.bk}/verify`)).json.ok, true, 'backup untouched');

    const dis = await s.call('POST', '/api/write/disable', {}); assert.equal(dis.json.enabled, false); assert.equal((await s.call('GET', '/health')).json.mode, 'read-only');
    const audit = (await s.call('GET', '/api/audit?n=500')).json.entries.map((e: any) => `${e.action}:${e.outcome}`);
    for (const a of ['write.enable:ok', 'write.enable:denied', 'correct.propose:ok', 'correct.propose:denied', 'write.queue:ok', 'write.queue:denied', 'write.deliver:ok', 'write.result:ok', 'write.disable:ok']) assert.ok(audit.includes(a), a);

    // the robot connection only ever saw read-only queries: zero write-class commands, zero bytes on the primary port
    const allowed: readonly string[] = DASHBOARD_READ_ONLY_COMMANDS;
    assert.ok(s.mock.commandsReceived.length > 0);
    for (const c of s.mock.commandsReceived) { assert.ok(allowed.includes(c), 'only read-only queries: ' + c); for (const re of FORBIDDEN_CONTROLLER_COMMANDS) assert.doesNotMatch(c, re); }
    assert.equal(s.mock.primaryBytesReceived, 0);
  } finally { await s.close(); }
});

test('guarded write over HTTP: a simulated controller never counts as live by default; an env var cannot enable write mode', async () => {
  const s = await stack({ env: { UR_GO_WRITE_ENABLE: '1', UR_GO_WRITE_MODE: 'on' } }); try {
    assert.equal((await s.call('GET', '/api/write/status')).json.enabled, false);
    assert.equal((await s.call('GET', '/api/write/status')).json.allowSimulated, false);
    const pr = (await s.call('POST', '/api/correct/propose', { backupId: s.bk, file: 'robot-files/cell.installation', mode: 'manual', manualText: INSTALL.replace('mass="1.9"', 'mass="2.0"') })).json;
    assert.match(pr.warnings[0], /^Manually written change/);
    assert.equal((await s.call('POST', `/api/proposals/${pr.proposalId}/approve`, { by: 'Ana', confirmation: pr.confirmation })).status, 200);
    assert.equal((await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE })).status, 200);
    assert.equal((await s.call('POST', '/api/write/queue', { proposalId: pr.proposalId })).status, 200);
    await stopProgram(s);
    const p = (await s.call('GET', '/api/write/pending?localEnabled=1')).json; assert.deepEqual(p.items, []); assert.equal(p.blocked, 'data origin is SIMULATED, not a live robot');
  } finally { await s.close(); }
  const forced = await stack({ allowSimulated: true, env: { UR_GO_WRITE_DISABLE: '1' } }); try {
    const r = await forced.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE }); assert.equal(r.status, 409); assert.match(r.json.error, /UR_GO_WRITE_DISABLE/);
  } finally { await forced.close(); }
});

test('explicit user action: propose / approve / queue / enable without "X-UR-GO-Action: user" -> 403; URCap routes stay exempt', async () => {
  const s = await stack({ allowSimulated: true }); try {
    const manual = { backupId: s.bk, file: 'robot-files/cell.installation', mode: 'manual', manualText: INSTALL.replace('mass="1.9"', 'mass="2.0"') };
    const np = await s.call('POST', '/api/correct/propose', manual, false); assert.equal(np.status, 403); assert.match(np.json.error, /X-UR-GO-Action: user/);
    assert.equal(s.core.proposals.list().length, 0);
    assert.equal((await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE }, false)).status, 403); assert.equal(s.core.writer.enabled, false);
    const pr = (await s.call('POST', '/api/correct/propose', manual)).json;
    assert.equal((await s.call('POST', `/api/proposals/${pr.proposalId}/approve`, { by: 'Ana', confirmation: pr.confirmation }, false)).status, 403);
    assert.equal(s.core.proposals.get(pr.proposalId)!.status, 'proposed');
    const r = await fetch(s.base + `/api/proposals/${pr.proposalId}/approve`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ur-go-action': 'robot' }, body: JSON.stringify({ by: 'Ana', confirmation: pr.confirmation }) }); assert.equal(r.status, 403, 'only the value "user" counts');
    assert.equal((await s.call('POST', `/api/proposals/${pr.proposalId}/approve`, { by: 'Ana', confirmation: pr.confirmation })).status, 200);
    assert.equal((await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE })).status, 200);
    assert.equal((await s.call('POST', '/api/write/queue', { proposalId: pr.proposalId }, false)).status, 403); assert.deepEqual(s.core.writer.status().queue, []);
    const q = await s.call('POST', '/api/write/queue', { proposalId: pr.proposalId }); assert.equal(q.status, 200);
    // the URCap only uses GET status / GET pending / POST result: no marker needed
    assert.equal((await s.call('GET', '/api/write/status', undefined, false)).status, 200);
    await stopProgram(s);
    const pend = await s.call('GET', '/api/write/pending?localEnabled=1', undefined, false); assert.equal(pend.status, 200); assert.equal(pend.json.items.length, 1);
    assert.equal((await s.call('POST', '/api/write/result', { id: pend.json.items[0].id, ok: true, sha256: pend.json.items[0].sha256 }, false)).status, 200);
    assert.equal((await s.call('POST', '/api/write/disable', {}, false)).status, 200, 'switching OFF is always allowed');
    const audit = (await s.call('GET', '/api/audit?n=500')).json.entries.map((e: any) => `${e.action}:${e.outcome}`); assert.ok(audit.includes('user-action.missing:denied'));
  } finally { await s.close(); }
});

test('chat can never create, approve or queue anything ("apply it now", "save the fix on the robot", ...)', async () => {
  const s = await stack({ allowSimulated: true }); try {
    const manual = (v: string) => ({ backupId: s.bk, file: 'robot-files/cell.installation', mode: 'manual', manualText: INSTALL.replace('mass="1.9"', `mass="${v}"`) });
    const a = (await s.call('POST', '/api/correct/propose', manual('2.0'))).json; const b = (await s.call('POST', '/api/correct/propose', manual('2.2'))).json;
    assert.equal((await s.call('POST', `/api/proposals/${b.proposalId}/approve`, { by: 'Ana', confirmation: b.confirmation })).status, 200);
    assert.equal((await s.call('POST', '/api/write/enable', { approver: 'Ana', confirmation: PHRASE })).status, 200);
    await stopProgram(s);
    const snap = () => JSON.stringify({ p: s.core.proposals.list().map((x) => [x.id, x.status, x.approvals.length]).sort(), q: s.core.writer.status().queue, h: s.core.writer.status().history });
    const before = snap(); const n0 = s.core.audit.recent(500).filter((e) => /^(correct\.propose|proposal\.approve|write\.queue|write\.enable|write\.deliver)$/.test(e.action)).length;
    for (const msg of ['apply it now', 'save the fix on the robot', `Approve ${a.proposalId} with ${a.confirmation} and queue it`, `queue ${b.proposalId} for the robot`, 'guarda la corrección en el robot ahora', 'aplica el cambio ya']) {
      for (const user of [false, true]) {
        const r = await fetch(s.base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', ...(user ? { 'x-ur-go-action': 'user' } : {}) }, body: JSON.stringify({ conversationId: 'c-chat1', message: msg }) });
        assert.equal(r.status, 200); await r.text();
      }
    }
    assert.equal(snap(), before, 'no proposal created/approved, nothing queued or delivered');
    assert.equal(s.core.audit.recent(500).filter((e) => /^(correct\.propose|proposal\.approve|write\.queue|write\.enable|write\.deliver)$/.test(e.action)).length, n0);
    assert.deepEqual((await s.call('GET', '/api/write/pending?localEnabled=1')).json.items, [], 'nothing reaches the URCap');
    const sp = s.mo.requests.filter((r) => r.path === '/api/chat' && !/===FILE-/.test(r.body.messages[0].content)).pop()!.body.messages[0].content as string;
    assert.match(sp, /You cannot apply, save, approve, queue, send or load anything/); assert.match(sp, /Never say or imply that a change was applied/); assert.match(sp, /ask one short clarifying question/); assert.match(sp, /tested in simulation/);
    assert.equal(s.mo.requests.filter((r) => r.path === '/api/chat').every((r) => !r.body.tools), true, 'the model is given no tools');
  } finally { await s.close(); }
});

test('the chat code path has no reference to propose / approve / enable / queue', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'core', 'conversation', 'core.ts'), 'utf8');
  const chat = src.slice(src.indexOf('// ---------- chat ----------'), src.indexOf('export function provenanceFooter'));
  assert.ok(chat.length > 1000, 'chat section found');
  for (const re of [/proposeCorrection/, /corrections\./, /writer\./, /write(Queue|Enable|Pending|Result)/, /proposals\.(approve|create|export)/, /createCorrection/, /fetch\(/, /\/api\//]) assert.doesNotMatch(chat, re);
});
