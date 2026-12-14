import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import { BackupStore, BackupError, fileNameProblem, BACKUP_ID_RE, tarHeader } from './store';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-bk-'));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const mode = (p: string) => fs.statSync(p).mode & 0o777;
const robot = { model: 'UR5e', software: '5.18', serial: 'X1', dataOrigin: 'simulated' };
const mk = (store: BackupStore, label = 'test') => store.create({ label, toolVersion: '9.9.9', robot, captures: [{ path: 'diagnostic.json', data: { a: 1 } }, { path: 'context.json', data: { b: 2 } }], missing: ['x'] });
const rej = (fn: () => unknown, status: number) => assert.throws(fn, (e: unknown) => e instanceof BackupError && e.status === status);
async function streamToBuffer(s: NodeJS.ReadableStream) { const c: Buffer[] = []; for await (const x of s) c.push(x as Buffer); return Buffer.concat(c); }

test('file names: traversal, separators, hidden, bad chars, long names and foreign extensions are refused (never repaired)', () => {
  for (const ok of ['pick.urp', 'Pick Place (v2).script', 'a-b_c.installation', 'x.URP', 'cell.urpx', 'prog.urscript', 'notes.txt', 'v.variables', 'n.nodes', 'p.json', 'p.xml', 'job(2).urp', 'sub_file.urp']) assert.equal(fileNameProblem(ok), null, ok);
  for (const bad of ['../pick.urp', '..\\pick.urp', 'a/b.urp', '/etc/passwd', 'C:\\x.urp', 'x..urp', '..', '.', '.hidden.urp', 'pick.urp ', 'pick.urp.', 'pick\0.urp', 'pick$.urp', 'pïck.urp', 'pick.exe', 'pick', 'pick.urp/..', 'x'.repeat(117) + '.urp', '', 123, null]) assert.notEqual(fileNameProblem(bad), null, String(bad));
});

test('staging: caps per file / total / count, base64 validation, duplicates, kind, expiry', async () => {
  const s = new BackupStore(tmp(), { limits: { maxFiles: 3, maxFileBytes: 10, maxTotalBytes: 25 } });
  const r = s.stage([
    { name: 'a.urp', contentBase64: b64('0123456789') },
    { name: 'b.urp', contentBase64: b64('0123456789A') },             // 11 > 10
    { name: '../c.urp', contentBase64: b64('x') },
    { name: 'a.urp', contentBase64: b64('dup') },                     // duplicate in the same request
    { name: 'd.script', contentBase64: '***not base64***' },
    { name: 'e.script', kind: 'weird', contentBase64: b64('x') },
    { name: 'f.script' },
    { name: 'g.installation', contentBase64: b64('0123456789') },
    { name: 'h.txt', contentBase64: b64('0123456789') },             // total 30 > 25
  ], 'urcap');
  assert.equal(r.staged, 2); assert.equal(r.total, 2); assert.equal(r.bytes, 20);
  assert.deepEqual(r.rejected.map((x) => x.name), ['b.urp', '../c.urp', 'a.urp', 'd.script', 'e.script', 'f.script', 'h.txt']);
  assert.match(r.rejected[0].reason, /larger than 10/); assert.match(r.rejected[6].reason, /total/);
  assert.deepEqual(s.stagedList().map((f) => [f.name, f.kind]), [['a.urp', 'program'], ['g.installation', 'installation']]);
  // re-uploading the same name replaces the staged copy (backups themselves are never overwritten)
  const r2 = s.stage([{ name: 'a.urp', contentBase64: b64('new') }, { name: 'i.txt', contentBase64: b64('1') }, { name: 'j.txt', contentBase64: b64('1') }], 'web');
  assert.equal(r2.total, 3); assert.equal(r2.bytes, 14); assert.match(r2.rejected[0].reason, /more than 3 files/);
  rej(() => s.stage('nope', 'web'), 400);
  const s2 = new BackupStore(tmp(), { limits: { stageTtlMs: 1 } }); s2.stage([{ name: 'a.urp', contentBase64: b64('x') }], 'web');
  await new Promise((r) => setTimeout(r, 10)); assert.equal(s2.stagedList().length, 0, 'staged files expire');
});

test('create: atomic, immutable (0444/0555), manifest + sha256 verified, staged cleared, never overwrites (duplicate ids)', () => {
  const dir = tmp(); const ids = ['abcd', 'abcd', 'beef'];
  const s = new BackupStore(dir, { now: () => new Date('2026-12-14T10:11:12Z'), rand: () => ids.shift() ?? 'abcd' });
  s.stage([{ name: 'pick.urp', contentBase64: b64('<URProgram/>'), mtime: '2026-01-02T03:04:05Z' }, { name: 'pick.script', contentBase64: b64('def p():\nend') }], 'urcap');
  const a = mk(s, 'first');
  assert.equal(a.manifest.id, 'b_20261214-101112_abcd'); assert.match(a.manifest.id, BACKUP_ID_RE); assert.equal(a.verified, true);
  const bd = path.join(dir, 'backups', a.manifest.id);
  assert.deepEqual(fs.readdirSync(bd).sort(), ['context.json', 'diagnostic.json', 'manifest.json', 'robot-files']);
  assert.equal(mode(bd), 0o555); assert.equal(mode(path.join(bd, 'robot-files')), 0o555);
  for (const f of ['manifest.json', 'context.json', 'robot-files/pick.urp']) assert.equal(mode(path.join(bd, f)), 0o444, f);
  const man = JSON.parse(fs.readFileSync(path.join(bd, 'manifest.json'), 'utf8'));
  assert.equal(man.format, 1); assert.equal(man.tool.name, 'UR GO'); assert.equal(man.tool.version, '9.9.9'); assert.deepEqual(man.robot, robot); assert.deepEqual(man.missing, ['x']);
  const urp = man.files.find((f: any) => f.path === 'robot-files/pick.urp'); assert.equal(urp.sha256, sha('<URProgram/>')); assert.equal(urp.source, 'robot-file'); assert.equal(urp.mtime, '2026-01-02T03:04:05.000Z');
  assert.equal(man.files.find((f: any) => f.path === 'diagnostic.json').source, 'core-capture');
  assert.equal(s.stagedList().length, 0, 'staged files cleared on success');
  const before = fs.readFileSync(path.join(bd, 'manifest.json'));
  const b = mk(s, 'second'); assert.equal(b.manifest.id, 'b_20261214-101112_beef', 'a colliding id is skipped, never reused');
  assert.deepEqual(fs.readFileSync(path.join(bd, 'manifest.json')), before, 'first backup untouched');
  assert.equal(b.manifest.files.some((f) => f.source === 'robot-file'), false, 'core-capture only when nothing was staged');
  const stuck = new BackupStore(dir, { now: () => new Date('2026-12-14T10:11:12Z'), rand: () => 'abcd' });
  rej(() => mk(stuck), 409);
  assert.deepEqual(fs.readFileSync(path.join(bd, 'manifest.json')), before, 'existing backup never overwritten');
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('.tmp-')).length, 0, 'no temp dirs left');
  rej(() => s.create({ label: 'x'.repeat(81), toolVersion: '1', robot, captures: [], missing: [] }), 400);
  assert.equal(s.list().length, 2); assert.equal(s.list()[0].id, b.manifest.id, 'newest first');
});

test('verify detects tampering after chmod (modified, missing, symlink swap); invalid / unknown ids', () => {
  const dir = tmp(); const s = new BackupStore(dir);
  s.stage([{ name: 'pick.script', contentBase64: b64('def p():\n  movej([0,0,0,0,0,0])\nend') }, { name: 'cell.installation', contentBase64: b64('INSTALL') }], 'web');
  const { manifest } = mk(s); const bd = path.join(dir, 'backups', manifest.id); const f = path.join(bd, 'robot-files', 'pick.script');
  assert.deepEqual(s.verify(manifest.id), { ok: true, checked: 4, problems: [] });
  fs.chmodSync(f, 0o644); fs.appendFileSync(f, '\n# tampered'); fs.chmodSync(f, 0o444);
  assert.deepEqual(s.verify(manifest.id).problems, [{ path: 'robot-files/pick.script', problem: 'modified' }]);
  fs.chmodSync(path.join(bd, 'robot-files'), 0o755); fs.rmSync(path.join(bd, 'robot-files', 'cell.installation'));
  const outside = path.join(tmp(), 'evil.installation'); fs.writeFileSync(outside, 'INSTALL');
  fs.rmSync(f); fs.symlinkSync(outside, f);
  const v = s.verify(manifest.id); assert.equal(v.ok, false);
  assert.deepEqual(v.problems.sort((a, b) => a.path.localeCompare(b.path)), [{ path: 'robot-files/cell.installation', problem: 'missing' }, { path: 'robot-files/pick.script', problem: 'modified' }]);
  for (const bad of ['../x', 'b_1', 'b_20261214-101112_ABCD', '']) rej(() => s.verify(bad), 400);
  rej(() => s.verify('b_20000101-000000_0000'), 404);
  // a symlinked backup directory is not a backup
  fs.symlinkSync(bd, path.join(dir, 'backups', 'b_20000101-000000_aaaa')); rej(() => s.verify('b_20000101-000000_aaaa'), 404);
});

test('download: gzip ustar readable by `tar tzf`, contents byte-identical; long names (pax) supported', async () => {
  const dir = tmp(); const s = new BackupStore(dir); const long = 'L'.repeat(114) + '.urp'; assert.equal(fileNameProblem(long), null);
  s.stage([{ name: 'pick.urp', contentBase64: b64('<URProgram name="pick"/>') }, { name: long, contentBase64: b64(Buffer.alloc(1500, 7)) }, { name: 'empty.txt', contentBase64: '' }], 'urcap');
  const { manifest } = mk(s); const out = tmp(); const tgz = path.join(out, 'b.tar.gz');
  fs.writeFileSync(tgz, await streamToBuffer(s.tarGz(manifest.id)));
  const list = execFileSync('tar', ['tzf', tgz], { encoding: 'utf8' }).trim().split('\n');
  for (const p of ['manifest.json', 'context.json', 'diagnostic.json', 'robot-files/pick.urp', 'robot-files/' + long, 'robot-files/empty.txt']) assert.ok(list.includes(`${manifest.id}/${p}`), p + ' in ' + list.join(','));
  const x = path.join(out, 'x'); fs.mkdirSync(x); execFileSync('tar', ['xzf', tgz, '-C', x]);
  for (const f of manifest.files) assert.equal(sha(fs.readFileSync(path.join(x, manifest.id, f.path))), f.sha256, f.path);
  // header-level: very long path (no ustar split possible) uses a pax record
  const h = tarHeader('a'.repeat(300), 0, 0o644, 0, '0'); assert.equal(h.length, 4); assert.equal(String.fromCharCode(h[0][156]), 'x');
});

test('work copy: copied (never moved), backup untouched, .urp not editable, manifest/traversal/tamper checks', () => {
  const dir = tmp(); const s = new BackupStore(dir);
  s.stage([{ name: 'pick.urp', contentBase64: b64('<URProgram/>') }, { name: 'pick.script', contentBase64: b64('def p():\nend') }, { name: 'notes.json', contentBase64: b64('{}') }], 'urcap');
  const { manifest } = mk(s); const bd = path.join(dir, 'backups', manifest.id); const src = path.join(bd, 'robot-files', 'pick.script');
  const st0 = fs.statSync(src); const v0 = s.verify(manifest.id);
  const w = s.workCopy(manifest.id, 'robot-files/pick.script');
  assert.match(w.item.workId, /^w_[0-9a-f]{8}$/); assert.equal(w.item.name, 'pick_urgo-copy.script'); assert.equal(w.item.editable, true); assert.equal(w.text, 'def p():\nend');
  assert.equal(w.path, path.join(dir, 'work', w.item.workId, 'pick_urgo-copy.script'));
  fs.appendFileSync(w.path, '\n# edited copy');                                    // the copy is writable…
  assert.equal(fs.readFileSync(src, 'utf8'), 'def p():\nend');                   // …and the backup is not affected
  const st1 = fs.statSync(src); assert.equal(st1.mtimeMs, st0.mtimeMs); assert.equal(st1.ino, st0.ino); assert.equal(mode(src), 0o444);
  assert.deepEqual(s.verify(manifest.id), v0);
  const u = s.workCopy(manifest.id, 'robot-files/pick.urp'); assert.equal(u.item.editable, false); assert.equal(u.note, 'UR GO cannot modify this format yet; a change plan can be exported as text'); assert.equal(u.text, null);
  assert.equal(s.workCopy(manifest.id, 'robot-files/notes.json').item.editable, false);
  for (const bad of ['robot-files/../manifest.json', '../../etc/passwd', 'manifest.json', 'robot-files/', 'robot-files/x/y.urp', 42]) rej(() => s.workCopy(manifest.id, bad), 400);
  rej(() => s.workCopy(manifest.id, 'robot-files/other.urp'), 404);
  fs.chmodSync(src, 0o644); fs.writeFileSync(src, 'tampered'); rej(() => s.workCopy(manifest.id, 'robot-files/pick.script'), 409);
  assert.deepEqual(s.workItems().map((i) => i.name).sort(), ['notes_urgo-copy.json', 'pick_urgo-copy.script', 'pick_urgo-copy.urp']);
});
