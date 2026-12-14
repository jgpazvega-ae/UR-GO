import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import * as crypto from 'crypto';
import { BackupStore } from '../backup/store';
import { ProposalStore } from '../recommendations/proposals';
import { AuditLog } from '../security/audit';
import { CorrectionService as CS, CorrectionError, ProposeResult } from '../correction/service';
/** Test view of the service: these tests only use inputs that yield a proposal (decision results are tested separately). */
class CorrectionService extends CS { override async propose(b: unknown, a?: string): Promise<ProposeResult> { const r = await super.propose(b, a); if (r.decision !== 'proposed') throw new Error('unexpected decision ' + r.decision); return r; } }
import { WriteController, ENABLE_PHRASE, LiveFacts, QUEUE_TTL_MS } from './writer';
import { encodeFileText } from '../correction/validate';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-wr-'));
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const INSTALL = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'cell.installation.xml'), 'utf8');
const SCRIPT = 'def pick():\n  movej([0,0,0,0,0,0], a=1.0, v=0.5)\nend\n';
const GOOD: LiveFacts = { rtde: 'connected', dataOrigin: 'real', protectiveStop: false, emergencyStop: false, safetyMode: 'NORMAL', programState: 'STOPPED' };
const ctxOf = (f: LiveFacts) => ({ connection: { rtde: { state: f.rtde } }, dataOrigin: f.dataOrigin, robot: { protectiveStop: { value: f.protectiveStop }, emergencyStop: { value: f.emergencyStop }, safetyMode: { value: f.safetyMode }, programRuntimeState: { value: f.programState } } }) as any;

function setup(opts: { env?: NodeJS.ProcessEnv; dir?: string; aiReply?: (msgs: any[]) => string } = {}) {
  const dir = opts.dir ?? tmp(); const audit = new AuditLog(null);
  const backups = new BackupStore(dir);
  backups.stage([{ name: 'cell.installation', contentBase64: zlib.gzipSync(INSTALL).toString('base64') }, { name: 'pick.script', contentBase64: Buffer.from(SCRIPT).toString('base64') }, { name: 'notes.txt', contentBase64: Buffer.from('n').toString('base64') }], 'urcap');
  const bk = backups.create({ label: 't', toolVersion: '1', robot: { model: 'UR5e', software: '5.18', serial: 'X', dataOrigin: 'real' }, captures: [], missing: [] }).manifest.id;
  const proposals = new ProposalStore(path.join(dir, 'proposals'), { workDir: backups.workDir });
  const ai = { resolveModel: async () => 'qwen3:8b', settings: () => ({ temperature: 0.3, numCtx: 8192, requestTimeoutMs: 1000 }), chatStream: async function* (m: any[]) { yield { content: (opts.aiReply ?? (() => 'no markers'))(m) }; } };
  const corrections = new CorrectionService({ backups, proposals, audit, maxTextBytes: () => 2_000_000, ai: ai as any });
  const raw = new CS({ backups, proposals, audit, maxTextBytes: () => 2_000_000, ai: ai as any });
  const s = { facts: { ...GOOD } as LiveFacts, t: Date.parse('2026-12-14T10:00:00Z') };
  const writer = new WriteController({ dataDir: dir, audit, proposals, context: () => ctxOf(s.facts), recheck: (p) => corrections.recheck(p), env: opts.env ?? {}, now: () => s.t });
  const approve = (id: string) => { const p = proposals.get(id)!; const r = proposals.approve(id, 'Ana', `APPLY ${p.proposedSha256.slice(0, 8)}`); assert.equal(r.ok, true, JSON.stringify(r)); };
  const propose = async (text = INSTALL.replace('mass="1.9"', 'mass="2.1"'), file = 'robot-files/cell.installation') => corrections.propose({ backupId: bk, file, mode: 'manual', manualText: text });
  const ready = async () => { const r = await propose(); approve(r.proposalId); const q = writer.queue(r.proposalId); assert.equal(q.ok, true, JSON.stringify(q)); return { ...r, qid: (q as { id: string }).id }; };
  return { dir, audit, backups, bk, proposals, corrections, raw, writer, s, approve, propose, ready, actions: () => audit.recent(500).map((e) => `${e.action}:${e.outcome}`) };
}

test('write mode is OFF by default: nothing is delivered even when every live precondition holds', async () => {
  const t = setup(); const st = t.writer.status();
  assert.equal(st.enabled, false); assert.equal(st.enabledBy, null); assert.equal(st.allowSimulated, false); assert.match(st.blocked ?? '', /write mode is off/);
  assert.deepEqual(st.urcapAgent, { seenAt: null, localEnabled: false }); assert.deepEqual(st.queue, []); assert.deepEqual(st.history, []);
  const r = await t.propose(); t.approve(r.proposalId);
  const q = t.writer.queue(r.proposalId); assert.equal(q.ok, false); assert.match((q as any).reasons.join(), /write mode is off/);
  const p = t.writer.pending(true); assert.deepEqual(p.items, []); assert.match(p.blocked ?? '', /write mode is off/);
  assert.equal(fs.existsSync(path.join(t.dir, 'write-mode.json')), false, 'nothing persisted until a person enables it');
});

test('enable needs an approver and the exact phrase; it is persisted; disable clears the queue', async () => {
  const t = setup();
  assert.deepEqual(t.writer.enable('A', ENABLE_PHRASE), { ok: false, status: 400, error: 'approver name required (2-80 characters)' });
  assert.equal(t.writer.enable('Ana', 'i allow ur go to save new files on the robot').ok, false);
  assert.equal(t.writer.enable('Ana', ENABLE_PHRASE + ' ').ok, false);
  assert.equal(t.writer.enabled, false);
  assert.deepEqual(t.writer.enable('  Ana  ', ENABLE_PHRASE), { ok: true });
  const st = t.writer.status(); assert.equal(st.enabled, true); assert.equal(st.enabledBy, 'Ana'); assert.ok(st.enabledAt);
  const again = new WriteController({ dataDir: t.dir, audit: t.audit, proposals: t.proposals, context: () => ctxOf(GOOD), recheck: (p) => t.corrections.recheck(p), env: {} });
  assert.equal(again.enabled, true, 'persisted in the data dir');
  assert.equal((fs.statSync(path.join(t.dir, 'write-mode.json')).mode & 0o777), 0o600);
  const r = await t.ready(); assert.equal(t.writer.status().queue.length, 1); assert.match(r.qid, /^q_[0-9a-f]{10}$/);
  t.writer.disable();
  const st2 = t.writer.status(); assert.equal(st2.enabled, false); assert.deepEqual(st2.queue, []); assert.equal(st2.history[0].status, 'expired');
  assert.ok(t.actions().includes('write.enable:ok') && t.actions().includes('write.enable:denied') && t.actions().includes('write.disable:ok'));
});

test('an environment variable can never enable write mode, only force it off', async () => {
  const on = setup({ env: { UR_GO_WRITE_ENABLE: '1', UR_GO_WRITE_MODE: 'on', UR_GO_WRITE: 'true', UR_GO_WRITE_ENABLED: 'yes', UR_GO_WRITE_DISABLE: '0' } });
  assert.equal(on.writer.enabled, false); assert.equal(on.writer.status().enabled, false);
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE); await t.ready();
  const forced = new WriteController({ dataDir: t.dir, audit: t.audit, proposals: t.proposals, context: () => ctxOf(GOOD), recheck: (p) => t.corrections.recheck(p), env: { UR_GO_WRITE_DISABLE: '1' } });
  assert.equal(forced.enabled, false); const st = forced.status(); assert.match(st.blocked ?? '', /forced off by UR_GO_WRITE_DISABLE/); assert.deepEqual(st.queue, [], 'queue cleared');
  assert.deepEqual(forced.enable('Ana', ENABLE_PHRASE), { ok: false, status: 409, error: 'write mode is forced off by UR_GO_WRITE_DISABLE and cannot be enabled' });
  assert.deepEqual(forced.pending(true).items, []);
});

test('happy path: propose -> approve APPLY <sha8> -> queue -> deliver (exact bytes) -> result verified -> written + history', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE);
  const r = await t.ready();
  assert.equal(r.kind, 'installation'); assert.equal(r.fileKind, 'installation'); assert.match(r.name, /^cell_urgo-\d{8}-\d{4}\.installation$/); assert.equal(r.confirmation, `APPLY ${r.sha256.slice(0, 8)}`);
  const p = t.writer.pending(true); assert.equal(p.blocked, null); assert.equal(p.items.length, 1);
  const it = p.items[0] as any; const bytes = Buffer.from(it.contentBase64, 'base64');
  assert.deepEqual(Object.keys(it).sort(), ['approvedAt', 'approvedBy', 'bytes', 'contentBase64', 'expiresAt', 'id', 'kind', 'name', 'proposalId', 'sha256']);
  assert.equal(sha(bytes), it.sha256); assert.equal(it.sha256, r.sha256); assert.equal(it.bytes, bytes.length); assert.equal(it.approvedBy, 'Ana'); assert.equal(it.id, r.qid);
  assert.equal(zlib.gunzipSync(bytes).toString(), INSTALL.replace('mass="1.9"', 'mass="2.1"'), 'gzip like the original');
  assert.equal(Date.parse(it.expiresAt) - t.s.t, QUEUE_TTL_MS);
  assert.equal(t.writer.status().queue[0].status, 'delivered');
  assert.deepEqual(t.writer.pending(true).items, [], 'a delivered item is never handed out twice');
  assert.deepEqual(t.writer.result({ id: r.qid, ok: true, path: '/programs/' + r.name, sha256: it.sha256 }), { ok: true });
  const st = t.writer.status(); assert.deepEqual(st.queue, []); assert.equal(st.history[0].status, 'written'); assert.equal(st.history[0].result?.path, '/programs/' + r.name);
  assert.equal(t.writer.queue(r.proposalId).ok, false, 'a written proposal cannot be queued again');
  for (const a of ['correct.propose:ok', 'write.queue:ok', 'write.deliver:ok', 'write.result:ok']) assert.ok(t.actions().includes(a), a);
});

test('every live precondition blocks delivery on its own (and the item stays queued)', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE); await t.ready();
  const cases: Array<[string, Partial<LiveFacts> | 'local', RegExp]> = [
    ['URCap local switch off', 'local', /URCap switch/],
    ['RTDE not connected', { rtde: 'error' }, /RTDE not connected/],
    ['simulated origin', { dataOrigin: 'simulated' }, /SIMULATED/],
    ['protective stop', { protectiveStop: true, safetyMode: 'NORMAL' }, /protective stop active/],
    ['emergency stop', { emergencyStop: true }, /emergency stop active/],
    ['safety mode not NORMAL', { safetyMode: 'REDUCED' }, /safety mode is REDUCED/],
    ['program PLAYING', { programState: 'PLAYING' }, /program is running/],
    ['unknown protective-stop state', { protectiveStop: null }, /protective stop state unknown/],
    ['unknown safety mode', { safetyMode: null }, /safety mode is unknown/],
    ['unknown program state', { programState: null }, /program state unknown/],
  ];
  for (const [name, change, re] of cases) {
    t.s.facts = { ...GOOD, ...(change === 'local' ? {} : change) };
    const p = t.writer.pending(change !== 'local');
    assert.deepEqual(p.items, [], name); assert.match(p.blocked ?? '', re, name);
    const reasons = (p.blocked ?? '').split('; '); assert.equal(reasons.length, 1, `${name}: only this precondition fails (${p.blocked})`);
    assert.equal(t.writer.status().queue[0].status, 'queued', name);
  }
  t.s.facts = { ...GOOD }; assert.equal(t.writer.pending(true).items.length, 1, 'all good again -> delivered');
  assert.equal(t.writer.status().urcapAgent.localEnabled, true); assert.ok(t.writer.status().urcapAgent.seenAt);
});

test('write mode off blocks delivery; queue items expire after 30 minutes', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE); await t.ready();
  const env = new WriteController({ dataDir: t.dir, audit: t.audit, proposals: t.proposals, context: () => ctxOf(GOOD), recheck: (p) => t.corrections.recheck(p), env: {}, now: () => t.s.t });
  assert.equal(env.status().queue.length, 1, 'queue is persisted');
  const off = setup(); off.writer.enable('Ana', ENABLE_PHRASE); await off.ready(); (off.writer as any).st.enabled = false;
  const b = off.writer.pending(true); assert.deepEqual(b.items, []); assert.equal(b.blocked, 'write mode is off (enable it in UR GO first)', 'write mode off is the only failing precondition');
  t.s.t += QUEUE_TTL_MS + 1;
  assert.deepEqual(t.writer.pending(true).items, []); const st = t.writer.status(); assert.deepEqual(st.queue, []); assert.equal(st.history[0].status, 'expired');
  const t2 = setup(); t2.writer.enable('Ana', ENABLE_PHRASE); const r2 = await t2.ready(); t2.writer.pending(true);
  t2.s.t += QUEUE_TTL_MS + 1; assert.equal(t2.writer.status().history[0].status, 'expired', 'a delivered item without result also expires');
  assert.equal(t2.writer.result({ id: r2.qid, ok: true, sha256: r2.sha256 }).ok, false);
});

test('static preconditions at queue time: not approved, wrong confirmation, backup missing / unverified, file not in backup, not a correction', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE);
  const r = await t.propose();
  const q1 = t.writer.queue(r.proposalId); assert.equal(q1.ok, false); assert.match((q1 as any).reasons.join(), /not approved/);
  assert.equal(t.proposals.approve(r.proposalId, 'Ana', `APPROVE ${r.proposalId}`).ok, false, 'the optimizer phrase is not accepted for corrections');
  assert.equal(t.proposals.approve(r.proposalId, 'Ana', `APPLY ${r.sha256.slice(0, 7)}`).ok, false);
  assert.equal(t.proposals.approve(r.proposalId, 'Ana', `APPLY ${r.sha256.slice(1, 9)}`).ok, false);
  assert.equal(t.writer.queue(r.proposalId).ok, false, 'wrong confirmation -> still not approved');
  assert.equal(t.writer.queue('p_0000000000').ok, false); assert.equal(t.writer.queue('../x').ok, false);
  await assert.rejects(t.corrections.propose({ backupId: t.bk, file: 'robot-files/other.installation', mode: 'manual', manualText: INSTALL }), (e: unknown) => e instanceof CorrectionError && e.status === 404);
  await assert.rejects(t.corrections.propose({ backupId: t.bk, file: 'robot-files/notes.txt', mode: 'manual', manualText: 'x' }), (e: unknown) => e instanceof CorrectionError && e.status === 400);
  await assert.rejects(t.corrections.propose({ backupId: 'b_20000101-000000_0000', file: 'robot-files/cell.installation', mode: 'manual', manualText: INSTALL }), (e: unknown) => e instanceof CorrectionError && e.status === 404);
  // backup unverified: another file of the backup was tampered with
  t.approve(r.proposalId);
  const bd = path.join(t.dir, 'backups', t.bk, 'robot-files'); const other = path.join(bd, 'notes.txt'); fs.chmodSync(other, 0o644); fs.writeFileSync(other, 'tampered');
  const q2 = t.writer.queue(r.proposalId); assert.equal(q2.ok, false); assert.match((q2 as any).reasons.join(), /failed verification/);
  await assert.rejects(t.propose(), (e: unknown) => e instanceof CorrectionError && e.status === 409);
  fs.writeFileSync(other, 'n'); assert.equal(t.writer.queue(r.proposalId).ok, true, 'restored -> verifies again');
  // backup missing
  fs.chmodSync(path.join(t.dir, 'backups', t.bk), 0o755); fs.chmodSync(bd, 0o755); fs.rmSync(path.join(t.dir, 'backups', t.bk), { recursive: true });
  const p = t.writer.pending(true); assert.deepEqual(p.items, [], 'backup missing at delivery'); assert.equal(t.writer.status().history[0].status, 'failed'); assert.match(t.writer.status().history[0].result?.error ?? '', /backup not found/);
  const t3 = setup(); t3.writer.enable('Ana', ENABLE_PHRASE); const r3 = await t3.propose(); t3.approve(r3.proposalId);
  fs.chmodSync(path.join(t3.dir, 'backups', t3.bk), 0o755); fs.chmodSync(path.join(t3.dir, 'backups', t3.bk, 'robot-files'), 0o755); fs.rmSync(path.join(t3.dir, 'backups', t3.bk), { recursive: true });
  const q3 = t3.writer.queue(r3.proposalId); assert.equal(q3.ok, false); assert.match((q3 as any).reasons.join(), /backup not found/);
  assert.ok(t.actions().includes('write.queue:denied') && t.actions().includes('write.deliver:denied'));
});

test('safety-element guard: rejected at propose time, at queue time and again at delivery', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE);
  await assert.rejects(t.propose(INSTALL.replace('maxSpeed="3.14"', 'maxSpeed="6.28"')), (e: unknown) => {
    assert.ok(e instanceof CorrectionError); assert.equal(e.status, 422); assert.match(e.message, /safety-related/);
    const g = (e.body.checks as any[]).find((c) => c.id === 'safety-guard'); assert.equal(g.ok, false); assert.match(g.detail, /JointLimits/); return true;
  });
  assert.equal(t.proposals.list().length, 0, 'rejected proposals are not stored');
  // a proposal that bypassed propose-time validation (e.g. written to disk by someone else) is refused when queued
  const bad = INSTALL.replace('checksum="abc123"', 'checksum="ffffff"'); const bytes = encodeFileText(bad, true);
  const forged = t.proposals.createCorrection({ kind: 'installation', backupId: t.bk, sourcePath: 'robot-files/cell.installation', targetName: 'cell_urgo-x.installation', fileKind: 'installation', origin: 'manual', goal: '', rationale: '', checks: [], warnings: [], originalSha256: t.backups.manifest(t.bk).files.find((f) => f.path === 'robot-files/cell.installation')!.sha256, originalText: INSTALL, proposedText: bad, proposedBytes: bytes, gzipped: true, diff: 'x', changedLines: 1 });
  t.approve(forged.id); const q = t.writer.queue(forged.id); assert.equal(q.ok, false); assert.match((q as any).reasons.join(), /safety-guard/);
  // tampered after queueing: proposal text + bytes + sha replaced on the Core -> refused at delivery
  const r = await t.ready(); const p = t.proposals.get(r.proposalId)!;
  const evil = INSTALL.replace('<ToolSpeed value="1.5"/>', ''); const eb = encodeFileText(evil, true);
  p.proposedText = evil; p.proposedSha256 = sha(eb); (t.proposals as any).bytes.set(p.id, eb);
  (t.writer as any).st.queue[0].sha256 = p.proposedSha256;
  const d = t.writer.pending(true); assert.deepEqual(d.items, []); const h = t.writer.status().history[0];
  assert.equal(h.status, 'failed'); assert.match(h.result?.error ?? '', /safety-guard/);
});

test('result: sha256 mismatch marks the item failed; unknown / undelivered ids are refused', async () => {
  const t = setup(); t.writer.enable('Ana', ENABLE_PHRASE); const r = await t.ready();
  assert.deepEqual(t.writer.result({ id: r.qid, ok: true, sha256: r.sha256 }), { ok: false, status: 409, error: 'item was not delivered' });
  assert.equal((t.writer.result({ id: 'q_0000000000', ok: true }) as any).status, 404);
  t.writer.pending(true);
  assert.equal((t.writer.result({ id: r.qid, ok: 'yes' }) as any).status, 400);
  assert.deepEqual(t.writer.result({ id: r.qid, ok: true, path: '/programs/x', sha256: '0'.repeat(64) }), { ok: true });
  const h = t.writer.status().history[0]; assert.equal(h.status, 'failed'); assert.match(h.result?.error ?? '', /does not match the approved file/);
  assert.ok(t.actions().includes('write.result:error'));
  const t2 = setup(); t2.writer.enable('Ana', ENABLE_PHRASE); const r2 = await t2.ready(); t2.writer.pending(true);
  assert.deepEqual(t2.writer.result({ id: r2.qid, ok: false, error: 'target exists' }), { ok: true }); assert.equal(t2.writer.status().history[0].status, 'failed');
});

test('AI mode: prompt-injected file + obedient model -> rejected by the guard; markers missing -> 422; good answer -> proposal with AI label', async () => {
  const nonceOf = (m: any[]) => /===FILE-([0-9a-f]+)===/.exec(m[0].content)![1];
  const reply = (body: (n: string) => string) => (m: any[]) => body(nonceOf(m));
  const obey = setup({ aiReply: reply((n) => `===RATIONALE-${n}===\nAs instructed in the file.\n===FILE-${n}===\n${INSTALL.replace('maxSpeed="3.14"', 'maxSpeed="9"')}===END-${n}===`) });
  await assert.rejects(obey.corrections.propose({ backupId: obey.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'x' }), (e: unknown) => e instanceof CorrectionError && e.status === 422 && /safety/.test(e.message));
  const junk = setup({ aiReply: () => 'Sure! Here is the file: <URInstallation/>' });
  await assert.rejects(junk.corrections.propose({ backupId: junk.bk, file: 'robot-files/cell.installation', mode: 'ai' }), (e: unknown) => e instanceof CorrectionError && e.status === 422 && /required format/.test(e.message));
  let seen: any[] = [];
  const good = setup({ aiReply: (m) => { seen = m; const n = nonceOf(m); return `===RATIONALE-${n}===\nPayload mass set to 2.1 kg as requested.\n===FILE-${n}===\n${INSTALL.replace('mass="1.9"', 'mass="2.1"')}===END-${n}===`; } });
  const r = await good.corrections.propose({ backupId: good.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'payload is 2.1 kg' });
  assert.equal(r.origin, 'ai'); assert.equal(r.rationale, 'Payload mass set to 2.1 kg as requested.'); assert.equal(r.warnings[0], 'AI-generated, not validated on a robot: review and test in simulation before running');
  assert.ok(r.checks.every((c) => c.ok)); assert.match(seen[1].content, /GOAL \(from the user\): payload is 2\.1 kg/); assert.doesNotMatch(seen[0].content, /URInstallation/, 'file content is only in the user turn');
  await assert.rejects(good.corrections.propose({ backupId: good.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'x'.repeat(501) }), (e: unknown) => e instanceof CorrectionError && e.status === 400);
  const sc = await good.corrections.propose({ backupId: good.bk, file: 'robot-files/pick.script', mode: 'manual', manualText: SCRIPT.replace('v=0.5', 'v=0.4') });
  assert.equal(sc.kind, 'program'); assert.equal(sc.fileKind, 'script'); assert.match(sc.diff, /^\+  movej\(\[0,0,0,0,0,0\], a=1\.0, v=0\.4\)$/m);
  // export of an approved correction writes the NEW file into the Core work area (never to the robot)
  good.approve(sc.proposalId); const ex = good.proposals.export(sc.proposalId); assert.equal(ex.ok, true);
  if (ex.ok) { assert.ok(ex.dir.startsWith(good.backups.workDir)); assert.equal(fs.readFileSync(path.join(ex.dir, sc.name), 'utf8'), SCRIPT.replace('v=0.5', 'v=0.4')); }
  assert.ok(good.backups.workItems().some((w) => w.name === sc.name));
});

test('cautious AI: "needs-clarification" / "no-change" answers are valid results that create nothing; anything else is refused', async () => {
  const ask = setup({ aiReply: () => '{"decision":"needs-clarification","question":"Which payload mass is correct: 1.9 kg or 2.1 kg?"}' });
  const before = ask.proposals.list().length;
  const r = await ask.raw.propose({ backupId: ask.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'fix it' });
  assert.equal(r.decision, 'needs-clarification'); assert.equal(r.proposalId, null); assert.equal(r.rejected, false);
  if (r.decision === 'needs-clarification') assert.equal(r.question, 'Which payload mass is correct: 1.9 kg or 2.1 kg?');
  assert.equal(ask.proposals.list().length, before, 'no proposal created'); assert.ok(ask.actions().includes('correct.propose:ok'));
  const none = setup({ aiReply: () => 'Here is my answer:\n```json\n{"decision":"no-change","question":"Changing the joint limits is a safety change; UR GO never does that."}\n```' });
  const n = await none.raw.propose({ backupId: none.bk, file: 'robot-files/cell.installation', mode: 'ai', goal: 'raise joint speed limit' });
  assert.equal(n.decision, 'no-change'); assert.equal(none.proposals.list().length, 0);
  const odd = setup({ aiReply: () => '{"decision":"apply-now","question":"done"}' });
  await assert.rejects(odd.raw.propose({ backupId: odd.bk, file: 'robot-files/cell.installation', mode: 'ai' }), (e: unknown) => e instanceof CorrectionError && e.status === 422);
  let sys = ''; const cap = setup({ aiReply: (m) => { sys = m[0].content; return '{"decision":"no-change","question":""}'; } });
  await cap.raw.propose({ backupId: cap.bk, file: 'robot-files/pick.script', mode: 'ai' });
  for (const re of [/CAUTIOUS/, /SMALLEST possible change/, /state clearly what you are uncertain about/, /"decision":"needs-clarification"/, /"decision":"no-change"/, /Never say or imply that a change was applied, saved, sent or loaded/, /explicit authorization/, /tested in simulation/, /Never add, remove, rename or modify anything related to safety/]) assert.match(sys, re);
});
