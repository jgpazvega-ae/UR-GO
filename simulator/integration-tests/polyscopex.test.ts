import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../../robot/primary/protocol';
import { MockController } from '../mock-controller/mock';
import { UrRobotConnector } from '../../robot/communication/connector';
import { assertRobotApiPath, ROBOT_API_READ_ONLY_PATHS, RobotApiClient } from '../../robot/dashboard/robot-api';
import { DEFAULT_CONFIG } from '../../shared/configuration/config';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 6000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout waiting for condition'); await sleep(25); } }

test('Robot API client refuses anything outside the GET allowlist', async () => {
  assert.throws(() => assertRobotApiPath('/program/v1/state/play'), /not allowlisted/);
  assert.throws(() => assertRobotApiPath('/robotstate/v1/robotmode/power-on'), /not allowlisted/);
  for (const p of ROBOT_API_READ_ONLY_PATHS) assert.doesNotThrow(() => assertRobotApiPath(p));
  await assert.rejects(new RobotApiClient('http://127.0.0.1:1').get('/shutdown' as any), /not allowlisted/);
});

test('PolyScope X platform: connector reads RTDE + Robot API (GET only) from the SIMULATED controller', async () => {
  const m = new MockController({ rtdePort: 0, dashboardPort: 0, robotApiPort: 0 }); await m.start();
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.robot = { ...cfg.robot, platform: 'polyscopex', robotApiUrl: `http://127.0.0.1:${m.robotApiPort}/universal-robots/robot-api`, host: '127.0.0.1', primaryHost: '127.0.0.1', primaryPort: m.primaryPort, rtdePort: m.rtdePort, rtdeFrequencyHz: 25, dashboardPollMs: 150, reconnectMinMs: 100, reconnectMaxMs: 400, connectTimeoutMs: 800 };
  const c = new UrRobotConnector(() => cfg); c.start();
  try {
    await until(() => c.status().rtde.state === 'connected' && c.dashboard() !== null);
    const d = c.dashboard()!;
    assert.equal(d.robotModel, 'UR10e'); assert.equal(d.robotMode, 'RUNNING'); assert.equal(d.safetyStatus, 'NORMAL');
    assert.match(d.polyscopeVersion ?? '', /^PolyScopeX 10\.15\.0/);
    assert.equal(d.loadedProgram, 'pick_place_demo');
    assert.equal(c.status().origin, 'simulated');
    assert.equal(m.commandsReceived.length, 0, 'Dashboard port must not be used on PolyScope X');
    await until(() => c.status().primary?.state === 'connected');
    m.sendPrimary(encode.key(-4, 0, 0, 'SIMULATED', 'psx primary read-only message')); await until(() => c.messages().some((x) => x.kind === 'key'));
    assert.equal(m.primaryBytesReceived, 0, 'nothing is ever sent on the primary interface');
    assert.ok(m.apiRequests.length > 0);
    assert.ok(m.apiRequests.every((r) => r.startsWith('GET ')), 'only GET requests: ' + m.apiRequests.join(','));
  } finally { c.stop(); await m.stop(); }
});
