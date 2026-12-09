import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAllowed, DASHBOARD_READ_ONLY_COMMANDS, DashboardClient } from './client';
import { MockController } from '../../simulator/mock-controller/mock';
import { FORBIDDEN_CONTROLLER_COMMANDS } from '../../core/security/policy';

test('no allowlisted dashboard command matches a forbidden control command', () => {
  for (const c of DASHBOARD_READ_ONLY_COMMANDS) for (const re of FORBIDDEN_CONTROLLER_COMMANDS) assert.ok(!re.test(c), `${c} matches ${re}`);
});

test('control/write dashboard commands are rejected locally', () => {
  for (const bad of ['power on', 'brake release', 'play', 'pause', 'stop', 'unlock protective stop', 'restart safety', 'shutdown', 'load /programs/x.urp', 'popup hi', 'close safety popup', 'robotmode\npower on', 'ROBOTMODE'])
    assert.throws(() => assertAllowed(bad), /not allowlisted/, bad);
});

test('dashboard client never puts a rejected command on the wire', async () => {
  const mock = new MockController({ rtdePort: 0, dashboardPort: 0 }); await mock.start();
  const c = new DashboardClient('127.0.0.1', mock.dashboardPort, 1000); await c.connect();
  await assert.rejects(() => c.query('power on' as never), /not allowlisted/);
  await assert.rejects(() => c.query('play' as never), /not allowlisted/);
  assert.match(await c.query('robotmode'), /Robotmode: RUNNING/);
  assert.deepEqual(mock.commandsReceived, ['robotmode']);
  c.close(); await mock.stop();
});
