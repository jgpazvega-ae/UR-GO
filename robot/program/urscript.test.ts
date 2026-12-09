import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parseURScript, classifyProgramContext, splitArgs, MotionStmt } from './urscript';

const fixture = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'simulator', 'fixtures', 'pick_place.script'), 'utf8');

test('splitArgs respects nesting', () => { assert.deepEqual(splitArgs('p[1,2,3], a=1.2, f(x, y), [1,2]'), ['p[1,2,3]', 'a=1.2', 'f(x, y)', '[1,2]']); });

test('parses the fixture structure', () => {
  const m = parseURScript(fixture);
  assert.equal(m.hasMainFunction, true); assert.equal(m.balanced, true);
  assert.equal(m.functions[0].name, 'pick_place_demo');
  const motions = m.statements.filter((s): s is MotionStmt => s.type === 'motion');
  assert.equal(motions.length, 12);
  assert.equal(motions[0].fn, 'movej'); assert.equal(motions[0].a, 3.2); assert.equal(motions[0].v, 3.0);
  assert.equal(motions[0].target.kind, 'variable'); assert.equal(motions[0].target.ref, 'Waypoint_Home_p');
  assert.ok(motions.slice(1).every((x) => x.loopDepth === 1));
  assert.equal(m.statements.filter((s) => s.type === 'sleep').length, 2);
  assert.equal(m.statements.filter((s) => s.type === 'loop').length, 1);
  assert.equal(m.waypoints.length, 8);
  assert.equal(m.statements.filter((s) => s.type === 'set_payload').length, 3);
});

test('parses blend/time params and literal poses/joints', () => {
  const m = parseURScript('def f():\n  movel(p[0.1,0.2,0.3,0,0,0], a=1.0, v=0.5, r=0.05)\n  movej([0,-1.57,1.57,-1.57,-1.57,0], 1.4, 1.05, 0, 0.02)\n  movec(p[0,0,0,0,0,0], p[1,1,1,0,0,0], a=1, v=1, r=0.01)\nend');
  const mv = m.statements.filter((s): s is MotionStmt => s.type === 'motion');
  assert.equal(mv[0].r, 0.05); assert.equal(mv[0].target.kind, 'pose');
  assert.equal(mv[1].target.kind, 'joint'); assert.equal(mv[1].a, 1.4); assert.equal(mv[1].v, 1.05); assert.equal(mv[1].r, 0.02);
  assert.equal(mv[2].fn, 'movec'); assert.equal(mv[2].via?.kind, 'pose');
});

test('comments are ignored and truncated programs are flagged', () => {
  const m = parseURScript('def f():\n  # movel(p[0,0,0,0,0,0])\n  while True:\n    movej([0,0,0,0,0,0])\n');
  assert.equal(m.statements.filter((s) => s.type === 'motion').length, 1);
  assert.equal(m.balanced, false); assert.ok(m.parseWarnings.length > 0);
});

test('program context classification never over-claims', () => {
  const full = parseURScript(fixture); const frag = parseURScript('movej([0,0,0,0,0,0])');
  assert.equal(classifyProgramContext({}), 'unavailable');
  assert.equal(classifyProgramContext({ loadedName: 'x.urp' }), 'name_only');
  assert.equal(classifyProgramContext({ loadedName: 'x.urp', imported: { model: full, userMarkedComplete: true } }), 'full');
  assert.equal(classifyProgramContext({ imported: { model: full, userMarkedComplete: false } }), 'partial', 'not marked complete -> partial');
  assert.equal(classifyProgramContext({ imported: { model: frag, userMarkedComplete: true } }), 'partial', 'fragment without def is never full');
  assert.equal(classifyProgramContext({ imported: { model: parseURScript('def f():\n movej([0,0,0,0,0,0])\n'), userMarkedComplete: true } }), 'partial', 'unbalanced is never full');
});
