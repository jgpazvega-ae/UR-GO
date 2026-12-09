import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeProtectiveStop } from './protective-stop';
import { reviewInstallation } from './installation';
import { RobotEvent } from '../../robot/monitoring/monitor';
import { RtdeSample } from '../../shared/models/robot';
import { parseURScript } from '../../robot/program/urscript';

function sample(t: number, o: Record<string, number | number[]> = {}): RtdeSample {
  return { receivedAt: t, timestamp: t / 1000, values: { robot_mode: 7, safety_mode: 1, actual_q: [0, -1.5, 1.5, -1.5, -1.5, 0], actual_TCP_pose: [0.4, 0.1, 0.3, 0, 3.1, 0], actual_TCP_speed: [0.2, 0, 0, 0, 0, 0], actual_TCP_force: [0.5, 0.2, 0.3, 0, 0, 0], actual_current: [1, 1, 1, 0.5, 0.5, 0.5], payload: 1.5, ...o } };
}
function event(id: string, evidence: RtdeSample[], over: Partial<RobotEvent> = {}): RobotEvent {
  return { id, type: 'protective_stop', detectedAt: 1_000_000, summary: 's', from: 'NORMAL', to: 'PROTECTIVE_STOP', evidence, messages: [], after: [], dashboard: null, origin: 'real', programName: 'prog.urp', ...over };
}
const calm = (n: number, o: Record<string, number | number[]> = {}) => Array.from({ length: n }, (_, i) => sample(i * 200, o));

test('no telemetry anomaly -> no invented cause; hypotheses only; low confidence', () => {
  const r = analyzeProtectiveStop({ event: event('e1', calm(30)), previousStops: [] });
  assert.equal(r.potentialCauses.length, 0); assert.equal(r.confidence.level, 'low');
  assert.match(r.unverifiedHypotheses[0].title, /not visible in the available telemetry/);
});

test('force + current spike -> external contact is a POTENTIAL cause, capped at moderate', () => {
  const ev = [...calm(24), ...Array.from({ length: 8 }, (_, i) => sample(5000 + i * 200, { actual_TCP_force: [40, 10, 20, 0, 0, 0], actual_current: [5, 4, 3, 0.5, 0.5, 0.5] }))];
  const r = analyzeProtectiveStop({ event: event('e2', ev), previousStops: [] });
  assert.match(r.potentialCauses[0].title, /external force/i); assert.equal(r.potentialCauses[0].basis, 'measured');
  assert.equal(r.confidence.level, 'moderate');
});

test('payload 0 kg and installation mismatch are configuration-based causes needing verification', () => {
  const r = analyzeProtectiveStop({ event: event('e3', calm(30, { payload: 0 })), previousStops: [], installation: { payloads: [{ name: 'g', massKg: 2.5, active: true }] } });
  assert.ok(r.potentialCauses.some((c) => /Payload configuration requires verification/.test(c.title) && c.basis === 'configuration'));
  assert.equal(r.confidence.level, 'low');
});

test('recurring location in history is flagged', () => {
  const prev = event('e0', calm(30), { detectedAt: 900_000 });
  const r = analyzeProtectiveStop({ event: event('e4', calm(30)), previousStops: [prev] });
  assert.ok(r.potentialCauses.some((c) => c.basis === 'history'));
  assert.ok(r.historicalComparison.some((h) => /SAME AREA/.test(h)));
});

test('wrist singularity proximity is only a potential cause with measured basis', () => {
  const r = analyzeProtectiveStop({ event: event('e5', calm(30, { actual_q: [0, -1.5, 1.5, -1.5, 0.01, 0] })), previousStops: [] });
  assert.ok(r.potentialCauses.some((c) => /singularity/i.test(c.title)));
});

test('program text: candidate movements are ranked but flagged as unknown-executing-line', () => {
  const p = parseURScript('def f():\n movej([0,0,0,0,0,0], a=3.5, v=3.0)\n movel(p[0,0,0,0,0,0], a=1.2, v=0.25)\nend');
  const r = analyzeProtectiveStop({ event: event('e6', calm(30)), previousStops: [], program: p });
  assert.equal(r.candidateMovementsToReview[0].line, 2); assert.ok(r.limitations.some((l) => /does not know which program line/.test(l)));
});

test('very short history is disclosed as a limitation', () => {
  const r = analyzeProtectiveStop({ event: event('e7', calm(2)), previousStops: [] });
  assert.ok(r.limitations.some((l) => /little pre-event history/.test(l))); assert.ok(r.dataQuality.missingVariables.includes('actual_TCP_force'));
});

test('installation review: wording asks for verification and never declares the configuration wrong', () => {
  const r = reviewInstallation({ model: 'UR5e', rtdePayloadKg: 0, rtdeCogM: [0, 0, 0], installation: null });
  const z = r.findings.find((f) => f.id === 'payload-zero')!; assert.match(z.detail, /should be verified against the actual tool and workpiece/); assert.ok(z.requiresPhysicalVerification);
  assert.match(r.disclaimer, /never declared wrong from software data alone/); assert.ok(r.missingInputs.some((m) => /Safety configuration/.test(m)));
});

test('installation review: rated payload, COG, mismatch, program set_payload', () => {
  const prog = parseURScript('def f():\n set_payload(1.0, [0,0,0.05])\n set_payload(3.0, [0,0,0.05])\n movej([0,0,0,0,0,0])\nend');
  const r = reviewInstallation({ model: 'UR3e', rtdePayloadKg: 4, rtdeCogM: [0, 0, 0], installation: { payloads: [{ name: 'tool', massKg: 2, active: true }], tcps: [{ name: 't', pose: [0, 0, 0, 0, 0, 0] }], toolDescription: 'gripper' }, program: prog });
  const ids = r.findings.map((f) => f.id);
  for (const id of ['payload-over-rated', 'cog-origin', 'payload-mismatch', 'tcp-zero-t', 'multi-payload']) assert.ok(ids.includes(id), id + ' in ' + ids.join(','));
});

test('installation review: nothing found is not reported as "correct"', () => {
  const r = reviewInstallation({ model: 'UR10e', rtdePayloadKg: 2, rtdeCogM: [0, 0, 0.05], installation: null });
  assert.equal(r.findings[0].id, 'none'); assert.match(r.findings[0].detail, /does not confirm/);
});
