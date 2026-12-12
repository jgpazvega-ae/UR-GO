import test from 'node:test';
import assert from 'node:assert/strict';
import { compileRoutine, listTemplates } from './compiler';
import { checkProgramErrors, applySafeFixes } from '../diagnostics/program-errors';
import { parseURScript } from '../../robot/program/urscript';

const pick = [0.4, 0.1, 0.2, 0, 3.14, 0], place = [0.3, -0.2, 0.2, 0, 3.14, 0];
const base = { payloadKg: 1.5, payloadCogM: [0, 0, 0.05], gripperOutput: 0 };

test('three templates are available with parameter definitions', () => {
  const ids = listTemplates().map((t) => t.id); assert.deepEqual(ids.sort(), ['palletizing', 'pick_place', 'screwdriving']);
  for (const t of listTemplates()) assert.ok(t.params.length > 5 && t.description.length > 20);
});

test('pick_place compiles to well-formed, advisory URScript with clamped speeds', () => {
  const r = compileRoutine('pick_place', { ...base, pickPose: pick, placePose: place, cycles: 3, speedMs: 0.9, accelMs2: 2 }, { model: 'UR5e', now: new Date('2026-01-01T00:00:00Z') });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('; ')); if (!r.ok) return;
  assert.match(r.script, /ADVISORY ONLY/); assert.match(r.script, /def ur_go_pick_place\(\):/); assert.match(r.script, /set_payload\(1\.5, \[0,0,0\.05\]\)/);
  const m = parseURScript(r.script); assert.ok(m.balanced && m.hasMainFunction);
  const speeds = r.script.match(/v=([\d.]+)/g)!.map((x) => Number(x.slice(2))); assert.ok(Math.max(...speeds) <= 0.25, 'all speeds capped at 0.25 m/s');
  assert.ok(r.clamps.some((c) => /speed/.test(c))); assert.ok(r.warnings.some((w) => /base Z/.test(w)));
  assert.ok(!/power|safety|shutdown|rtde|dashboard/i.test(r.script.replace(/^#.*$/gm, '')), 'no controller/safety commands');
  assert.equal(checkProgramErrors(m, r.script).filter((f) => f.severity === 'error').length, 0);
});

test('palletizing generates nested loops with pose_add and validates the grid', () => {
  const r = compileRoutine('palletizing', { ...base, pickPose: pick, palletOriginPose: place, columns: 3, rows: 2, layers: 2, columnSpacingM: 0.1, rowSpacingM: 0.1, layerHeightM: 0.08 }, { model: 'UR10e' });
  assert.ok(r.ok); if (!r.ok) return; assert.match(r.script, /pose_add\(origin, p\[col \* 0\.1, row \* 0\.1, layer \* 0\.08/); assert.equal((r.script.match(/^\s*while /gm) ?? []).length, 3);
  const bad = compileRoutine('palletizing', { ...base, pickPose: pick, palletOriginPose: place, columns: 99, rows: 2, columnSpacingM: 0.1, rowSpacingM: 0.1 }); assert.ok(!bad.ok && bad.errors.some((e) => /columns/.test(e)));
});

test('screwdriving: timeout path stops the driver and asks for a person; fixed-time variant works', () => {
  const r = compileRoutine('screwdriving', { ...base, screwPoses: [pick, place], driverOutput: 1, doneInput: 2 }); assert.ok(r.ok); if (!r.ok) return;
  assert.match(r.script, /popup\(.*blocking=True\)/); assert.match(r.script, /halt/); assert.match(r.script, /get_standard_digital_in\(2\)/);
  const r2 = compileRoutine('screwdriving', { ...base, screwPoses: [pick], driverOutput: 1, screwTimeS: 2 }); assert.ok(r2.ok && /sleep\(2\)/.test((r2 as any).script));
});

test('invalid or unsafe parameters are rejected with clear errors (never guessed)', () => {
  const miss = compileRoutine('pick_place', { pickPose: pick }); assert.ok(!miss.ok); if (!miss.ok) { assert.ok(miss.errors.some((e) => /placePose/.test(e)) && miss.errors.some((e) => /payloadKg/.test(e))); }
  const heavy = compileRoutine('pick_place', { ...base, payloadKg: 9, pickPose: pick, placePose: place }, { model: 'UR5e' }); assert.ok(!heavy.ok && heavy.errors.some((e) => /exceeds/.test(e)));
  const far = compileRoutine('pick_place', { ...base, pickPose: [1.2, 0, 0.2, 0, 3.14, 0], placePose: place }, { model: 'UR5e' }); assert.ok(!far.ok && far.errors.some((e) => /reach/.test(e)));
  const ws = compileRoutine('pick_place', { ...base, pickPose: pick, placePose: place }, { limits: { workspace: { min: [0, -1, 0], max: [0.35, 1, 1] } } }); assert.ok(!ws.ok && ws.errors.some((e) => /workspace/.test(e)));
  assert.ok(!compileRoutine('nope', {}).ok); assert.ok(!compileRoutine('pick_place', { ...base, pickPose: 'x', placePose: place }).ok);
});

test('taught points are resolved; simulated points are flagged', () => {
  const taught = { A: { name: 'A', pose: pick, capturedAt: 'x', origin: 'simulated' as const }, B: { name: 'B', pose: place, capturedAt: 'x', origin: 'real' as const } };
  const r = compileRoutine('pick_place', { ...base, pickPose: '@A', placePose: '@B' }, { taught }); assert.ok(r.ok && r.warnings.some((w) => /SIMULATED/.test(w)));
  assert.ok(!compileRoutine('pick_place', { ...base, pickPose: '@Z', placePose: '@B' }, { taught }).ok);
});

test('program error checker: finds real mistakes and offers only the mechanical fix', () => {
  const prog = ['def p():', '  global Home = p[0.3,0,0.3,0,3.14,0]', '  movej(Home, a=1.0, v=0.5)', '  movel(Nowhere, a=1.0, v=0.2)', '  movel(Home, a=0, v=0.2)', '  while True:', '    x = 1', '  end', 'end'].join('\n');
  const m = parseURScript(prog); const f = checkProgramErrors(m, prog); const codes = f.map((x) => x.code);
  assert.ok(codes.includes('busy_loop') && codes.includes('undefined_target') && codes.includes('zero_motion_param') && codes.includes('no_payload'), codes.join());
  assert.equal(f.filter((x) => x.autoFixable).length, 1);
  const fixed = applySafeFixes(prog, f); assert.equal(fixed.applied.length, 1); assert.match(fixed.text, /while True:\n    sync\(\)  # UR GO fix/);
  assert.ok(!checkProgramErrors(parseURScript(fixed.text), fixed.text).some((x) => x.code === 'busy_loop'));
  const ok = 'def q():\n  while True:\n    sleep(0.1)\n  end\nend'; assert.ok(!checkProgramErrors(parseURScript(ok), ok).some((x) => x.code === 'busy_loop'));
});
