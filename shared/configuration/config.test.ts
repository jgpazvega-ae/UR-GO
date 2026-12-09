import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConfigStore, DEFAULT_CONFIG, mergeConfig, validateConfig, loadConfigStore } from './config';
import { detectLanguage } from '../../ai/prompts/system';
import { sanitizeUserText, assertOperationAllowed, safeId } from '../../core/security/policy';

test('defaults are valid and read-only', () => { assert.deepEqual(validateConfig(DEFAULT_CONFIG), []); assert.equal(DEFAULT_CONFIG.security.mode, 'read-only'); assert.equal(DEFAULT_CONFIG.server.host, '127.0.0.1'); });

test('model can be changed through persisted config without code changes; invalid patches are rejected', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-cfg-')), 'config.json'); const s = new ConfigStore(f);
  assert.deepEqual(s.update({ ai: { model: 'qwen3:14b', endpoint: 'http://192.168.1.50:11434' } }), []);
  assert.equal(new ConfigStore(f).get().ai.model, 'qwen3:14b', 'persisted');
  assert.ok(s.update({ ai: { endpoint: 'ftp://x' } }).length > 0); assert.ok(s.update({ robot: { rtdeFrequencyHz: 9999 } }).length > 0); assert.ok(s.update({ robot: { host: 'a b;rm -rf /' } }).length > 0);
  assert.equal(s.get().ai.endpoint, 'http://192.168.1.50:11434', 'invalid patch left config untouched');
  assert.equal((fs.statSync(f).mode & 0o777), 0o600, 'config file is protected (0600)');
});

test('security.mode cannot be changed; unknown keys are ignored', () => {
  const s = new ConfigStore(path.join(os.tmpdir(), 'urgo-x', 'c.json'), structuredClone(DEFAULT_CONFIG));
  assert.deepEqual(mergeConfig({ a: 1 } as any, { a: 2, evil: 1 }), { a: 2 });
  s.update({ security: { mode: 'read-write' } }); assert.equal(s.get().security.mode, 'read-only');
});

test('secrets are redacted in API output; env overrides apply without persisting', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-env-')); const s = loadConfigStore(path.join(dir, 'c.json'), { UR_GO_TOKEN: 'secret', UR_GO_OLLAMA_URL: 'http://10.0.0.5:11434', UR_GO_ROBOT_HOST: '10.0.0.9' } as any);
  assert.equal(s.get().ai.endpoint, 'http://10.0.0.5:11434'); assert.equal(s.redacted().server.authToken, '***'); assert.equal(fs.existsSync(path.join(dir, 'c.json')), false);
});

test('language detection (Spanish / English)', () => {
  assert.equal(detectLanguage('UR GO, analiza mi robot y dime todo lo que puedes identificar'), 'es');
  assert.equal(detectLanguage('Analyze my robot and tell me everything you can identify'), 'en');
  assert.equal(detectLanguage('¿Cuál es el estado del programa?'), 'es');
});

test('input validation and operation allowlist', () => {
  assert.equal(sanitizeUserText('', 10).ok, false); assert.equal(sanitizeUserText('x'.repeat(11), 10).ok, false); assert.equal(sanitizeUserText(5, 10).ok, false);
  assert.equal((sanitizeUserText('hi\u0000 there', 20) as any).text, 'hi there');
  assert.doesNotThrow(() => assertOperationAllowed('robot.context'));
  for (const op of ['robot.power_on', 'robot.play', 'robot.run_urscript', 'safety.set_limits', 'shell.exec', 'protective_stop.unlock', 'robot.brake_release']) assert.throws(() => assertOperationAllowed(op), /not allowlisted/, op);
  assert.equal(safeId('../etc/passwd'), null); assert.equal(safeId('c-abc123'), 'c-abc123');
});
