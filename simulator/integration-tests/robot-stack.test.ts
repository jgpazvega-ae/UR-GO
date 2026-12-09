import test from 'node:test';
import assert from 'node:assert/strict';
import { MockController } from '../mock-controller/mock';
import { UrRobotConnector } from '../../robot/communication/connector';
import { MonitoringEngine } from '../../robot/monitoring/monitor';
import { DEFAULT_CONFIG, UrGoConfig } from '../../shared/configuration/config';
import { ContextStores, buildRobotContext } from '../../core/context/state';
import { analyzeProtectiveStop } from '../../core/diagnostics/protective-stop';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 6000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout waiting for condition'); await sleep(25); } }
function cfgFor(m: MockController, over: Partial<UrGoConfig['robot']> = {}): UrGoConfig {
  const c = structuredClone(DEFAULT_CONFIG); c.robot = { ...c.robot, host: '127.0.0.1', rtdePort: m.rtdePort, dashboardPort: m.dashboardPort, primaryPort: m.primaryPort, rtdeFrequencyHz: 25, historySampleHz: 10, dashboardPollMs: 150, reconnectMinMs: 100, reconnectMaxMs: 400, connectTimeoutMs: 800, ...over }; return c;
}

test('connector reads RTDE + Dashboard from the SIMULATED controller and labels origin', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0 }); await m.start();
  const cfg = cfgFor(m); const c = new UrRobotConnector(() => cfg); c.start();
  try {
    await until(() => c.status().rtde.state === 'connected' && c.dashboard() !== null && c.latest() !== null);
    assert.equal(c.status().rtde.controllerVersion, '5.18.1.1234567');
    assert.equal(c.status().origin, 'simulated', 'mock announces itself as simulated');
    assert.equal(c.dashboard()!.robotModel, 'UR5');
    assert.equal(typeof c.latest()!.values.robot_mode, 'number');
    const mon = new MonitoringEngine(c, () => cfg);
    const ctx = buildRobotContext(c, new ContextStores(), mon);
    assert.equal(ctx.robot.robotModel.value, 'UR5e');
    assert.equal(ctx.robot.robotMode.value, 'RUNNING'); assert.equal(ctx.robot.safetyMode.value, 'NORMAL');
    assert.equal(ctx.robot.robotMode.provenance, 'verified_robot');
    assert.equal(ctx.program.level, 'name_only'); assert.equal(ctx.program.loadedProgramName, 'pick_place_demo.urp');
    assert.equal(ctx.application.activeTcp.value, null, 'TCP offset is not exposed by RTDE and must not be invented');
    assert.ok(ctx.missing.some((x) => /Installation/.test(x)));
    assert.ok(Array.isArray(ctx.motion.actualJointPositionsRad.value));
  } finally { c.stop(); await m.stop(); }
});

test('variables the controller does not provide are detected and reported as unavailable (never invented)', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0, unsupportedVars: ['payload_cog', 'joint_temperatures', 'tool_mode'], unsupportedDashboard: ['get robot model', 'is in remote control'] }); await m.start();
  const cfg = cfgFor(m); const c = new UrRobotConnector(() => cfg); c.start();
  try {
    await until(() => c.status().rtde.state === 'connected' && c.dashboard() !== null && c.latest() !== null);
    assert.deepEqual(c.status().rtde.unsupportedVariables.sort(), ['joint_temperatures', 'payload_cog', 'tool_mode']);
    assert.ok(!('payload_cog' in c.latest()!.values));
    assert.deepEqual(c.dashboard()!.unsupported.sort(), ['get robot model', 'is in remote control']);
    const ctx = buildRobotContext(c, new ContextStores(), new MonitoringEngine(c, () => cfg));
    assert.equal(ctx.application.payloadCogM.value, null); assert.equal(ctx.application.payloadCogM.provenance, 'unavailable');
    assert.equal(ctx.robot.robotModel.value, null, 'model must not be guessed when the dashboard cannot say');
    assert.ok(ctx.system.unsupportedRtdeVariables.includes('payload_cog'));
  } finally { c.stop(); await m.stop(); }
});

test('connector reconnects automatically after a network drop', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0 }); await m.start();
  const cfg = cfgFor(m); const c = new UrRobotConnector(() => cfg); c.start();
  try {
    await until(() => c.status().rtde.state === 'connected' && c.dashboard() !== null && c.latest() !== null);
    const before = c.latest()!.receivedAt; m.dropConnections();
    await until(() => c.status().rtde.state !== 'connected', 3000);
    await until(() => c.status().rtde.state === 'connected' && c.latest()!.receivedAt > before + 1, 8000);
    await until(() => c.status().dashboard.state === 'connected', 8000);
  } finally { c.stop(); await m.stop(); }
});

test('connection failure to an unreachable controller yields a clear error state, no crash', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0 }); await m.start(); const rp = m.rtdePort, dp = m.dashboardPort; await m.stop();
  const cfg = structuredClone(DEFAULT_CONFIG); cfg.robot = { ...cfg.robot, rtdePort: rp, dashboardPort: dp, primaryPort: 0, connectTimeoutMs: 300, reconnectMinMs: 100, reconnectMaxMs: 200 };
  const c = new UrRobotConnector(() => cfg); c.start();
  try { await until(() => c.status().rtde.state === 'error' && c.status().dashboard.state === 'error'); assert.match(c.status().rtde.lastError!, /RTDE connect/);
    const ctx = buildRobotContext(c, new ContextStores(), new MonitoringEngine(c, () => cfg));
    assert.equal(ctx.robot.robotMode.value, null); assert.match(ctx.robot.robotMode.note!, /No live RTDE/);
  } finally { c.stop(); }
});

test('monitoring detects a protective stop, keeps pre-event evidence and produces an honest report', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0 }); await m.start();
  const cfg = cfgFor(m); const c = new UrRobotConnector(() => cfg); const mon = new MonitoringEngine(c, () => cfg); mon.start(); c.start();
  try {
    await until(() => c.latest() !== null && c.dashboard() !== null);
    await sleep(2500); // build a pre-event baseline
    m.triggerProtectiveStop(500);
    await until(() => mon.lastEventOfType('protective_stop') !== undefined);
    await sleep(2300); // post-event collection window
    const ev = mon.lastEventOfType('protective_stop')!;
    assert.equal(ev.from, 'NORMAL'); assert.equal(ev.to, 'PROTECTIVE_STOP'); assert.equal(ev.origin, 'simulated');
    assert.ok(ev.evidence.length >= 10, 'pre-event evidence: ' + ev.evidence.length); assert.ok(ev.after.length >= 5);
    const rep = analyzeProtectiveStop({ event: ev, previousStops: [] });
    assert.ok(rep.confirmedFacts.some((f) => /SIMULATED/.test(f)));
    assert.ok(rep.potentialCauses.some((p) => /external force/i.test(p.title)), JSON.stringify(rep.potentialCauses.map((p) => p.title)));
    assert.notEqual((rep.confidence.level as string), 'high', 'confidence is capped below high');
    assert.ok(rep.unverifiedHypotheses.length >= 3); assert.match(rep.safetyNotice, /never clears, bypasses/);
    assert.ok(rep.recommendedActions.some((a) => /Do not bypass/i.test(a)));
    // after the stop the arm is at rest
    assert.ok(rep.confirmedFacts.some((f) => /arm at rest/.test(f)));
    // clearing the stop on the simulator creates a safety_mode_change event, not a new protective stop
    m.clearProtectiveStop(); await until(() => mon.getEvents().some((e) => e.type === 'safety_mode_change'));
    assert.equal(mon.getEvents().filter((e) => e.type === 'protective_stop').length, 1);
  } finally { mon.stop(); c.stop(); await m.stop(); }
});

test('UR GO sent only allowlisted read-only dashboard commands to the controller', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0 }); await m.start();
  const cfg = cfgFor(m); const c = new UrRobotConnector(() => cfg); c.start();
  try { await until(() => c.dashboard() !== null); await sleep(500);
    const allowed = new Set(['robotmode', 'safetystatus', 'programState', 'running', 'get loaded program', 'PolyscopeVersion', 'get serial number', 'get robot model', 'is in remote control']);
    assert.ok(m.commandsReceived.length > 0); for (const cmd of m.commandsReceived) assert.ok(allowed.has(cmd), 'unexpected command: ' + cmd);
  } finally { c.stop(); await m.stop(); }
});
