import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { analyzeProgram } from './optimizer';
import { ProposalStore, applyPatches, sanityCheckPatched, sha256 } from './proposals';
import { parseURScript } from '../../robot/program/urscript';

const fixture = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'pick_place.script'), 'utf8');

test('optimizer finds the issues seeded in the fixture, each with all six required fields', () => {
  const rep = analyzeProgram(parseURScript(fixture), 'full');
  const titles = rep.recommendations.map((r) => r.title).join(' | ');
  assert.match(titles, /High motion parameters in movej \(line 12\)/); assert.match(titles, /High motion parameters in movel/);
  assert.match(titles, /without blend radius/); assert.match(titles, /fixed wait/); assert.match(titles, /consecutive identical move/); assert.match(titles, /Repeated motion sequence/);
  for (const r of rep.recommendations) for (const k of ['currentCondition', 'proposedImprovement', 'technicalExplanation', 'expectedBenefit', 'risks', 'requiredValidation'] as const) assert.ok(r[k] && r[k].length > 10, `${r.id}.${k}`);
  assert.equal(rep.summary.sleepSeconds, 1.8); assert.equal(rep.completenessWarning, null); assert.match(rep.advisoryNotice, /never modifies or runs programs/);
});

test('partial / unavailable program context is stated and never presented as complete', () => {
  assert.match(analyzeProgram(parseURScript('movej([0,0,0,0,0,0])'), 'partial').completenessWarning!, /PARTIAL/);
  const none = analyzeProgram(parseURScript(''), 'name_only'); assert.match(none.completenessWarning!, /Program name only/); assert.equal(none.recommendations.length, 0);
});

test('a clean program yields no motion-parameter findings', () => {
  const rep = analyzeProgram(parseURScript('def p():\n movej([0,0,0,0,0,0], a=1.0, v=1.0)\n movel(p[0.1,0,0,0,0,0], a=0.5, v=0.2)\nend'), 'full');
  assert.equal(rep.recommendations.filter((r) => r.category === 'reliability').length, 0);
});

test('patch generator adds blends only to the flagged lines and marks removed duplicates', () => {
  const rep = analyzeProgram(parseURScript(fixture), 'full');
  const out = applyPatches(fixture, rep.recommendations);
  const lines = out.text.split('\n');
  for (const ln of rep.recommendations.find((r) => r.autoPatch === 'add_blend')!.lines) assert.match(lines[ln - 1], /r=0\.02\)/, 'line ' + ln);
  assert.ok(!/r=0\.02/.test(lines[11]), 'movej at line 12 untouched');
  assert.ok(lines.some((l) => /# UR GO \(proposal\): removed duplicate/.test(l)));
  assert.deepEqual(sanityCheckPatched(fixture, out.text), []);
  assert.ok(parseURScript(out.text).balanced);
});

test('proposal workflow: backup, diff, exact-phrase approval, export only after approval, rollback doc', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-prop-'));
  const store = new ProposalStore(dir); const rep = analyzeProgram(parseURScript(fixture), 'full');
  const p = store.create('pick_place.script', fixture, rep.recommendations);
  assert.equal(p.status, 'proposed'); assert.equal(p.originalSha256, sha256(fixture)); assert.notEqual(p.proposedSha256, p.originalSha256);
  assert.match(p.diff, /\+ +movel\(Waypoint_Above_p, a=1.2, v=0.25, r=0.02\)/); assert.match(p.rollback, /UR GO NEVER changed anything on the controller/);
  assert.ok(fs.existsSync(path.join(dir, p.id, 'ORIGINAL_BACKUP.script'))); assert.equal(fs.readFileSync(path.join(dir, p.id, 'ORIGINAL_BACKUP.script'), 'utf8'), fixture);
  assert.equal(store.export(p.id).ok, false, 'cannot export before approval');
  assert.equal(store.approve(p.id, 'Ana', 'yes').ok, false); assert.equal(store.approve(p.id, '', `APPROVE ${p.id}`).ok, false); assert.equal(store.approve(p.id, 'Ana', 'APPROVE prop-other').ok, false);
  assert.equal(store.approve(p.id, 'Ana', `APPROVE ${p.id}`).ok, true); assert.equal(store.approve(p.id, 'Ana', `APPROVE ${p.id}`).ok, false, 'no double approval');
  const ex = store.export(p.id); assert.ok(ex.ok);
  for (const f of ['PROPOSED.script', 'CHANGES.diff', 'ROLLBACK.md', 'ORIGINAL_BACKUP.script']) assert.ok(fs.existsSync(path.join(dir, p.id, f)), f);
  assert.equal(new ProposalStore(dir).get(p.id)!.status, 'exported', 'persisted across restarts');
  fs.rmSync(dir, { recursive: true });
});

test('a proposal with nothing to change cannot be approved', () => {
  const store = new ProposalStore(null); const p = store.create('x', 'def f():\n movej([0,0,0,0,0,0])\nend', []);
  assert.equal(store.approve(p.id, 'Ana', `APPROVE ${p.id}`).ok, false);
});
