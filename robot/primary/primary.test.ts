import test from 'node:test';
import assert from 'node:assert/strict';
import { PacketFramer, PrimaryProtocolError, parseRobotMessage, encode, MAX_PACKET_BYTES } from './protocol';
import { validateConfig, DEFAULT_CONFIG } from '../../shared/configuration/config';
import * as net from 'node:net';
import { PrimaryClient } from './client';

const parse = (buf: Buffer) => { const pk = new PacketFramer().push(buf); assert.equal(pk.length, 1); return parseRobotMessage(pk[0]); };

test('byte-exact decoding of messages written by hand from the UR document (independent of our encoder)', () => {
  // Text message: size=17 | type=20 | timestamp=1 (uint64) | source=7 | robotMessageType=0 | "Hi"
  const text = Buffer.from('00000011' + '14' + '0000000000000001' + '07' + '00' + '4869', 'hex');
  assert.deepEqual(parse(text), { controllerTimestamp: 1, source: 7, sourceName: 'CONTROLLER', robotMessageType: 0, kind: 'text', text: 'Hi' });
  // Key message: code=1, argument=2, titleSize=3, title "ABC", text "xy"; source=-4 (0xfc) = simulated robot
  const key = Buffer.from('0000001d' + '14' + '0000000000000009' + 'fc' + '07' + '00000001' + '00000002' + '03' + '414243' + '7879', 'hex');
  const k = parse(key)!; assert.equal(k.kind, 'key'); assert.equal(k.source, -4); assert.equal(k.sourceName, 'SIMULATED_ROBOT'); assert.equal(k.code, 1); assert.equal(k.argument, 2); assert.equal(k.title, 'ABC'); assert.equal(k.text, 'xy');
  // Safety mode message: code, argument, safetyModeType=3, reportDataType, reportData
  const sm = Buffer.from('00000020' + '14' + '0000000000000000' + '07' + '05' + '00000000' + '00000000' + '03' + '00000000' + '00000000', 'hex');
  const m = parse(sm)!; assert.equal(m.kind, 'safety_mode'); assert.equal(m.safetyModeType, 3); assert.equal(m.safetyModeName, 'PROTECTIVE_STOP');
});

test('every documented message type round-trips with its fields', () => {
  assert.equal(parse(encode.text(7, 'hello'))!.text, 'hello');
  const v = parse(encode.version(7, 'URControl', 5, 12, 3, 1234, '2024-01-01'))!; assert.equal(v.kind, 'version'); assert.equal(v.version, 'URControl 5.12.3-1234'); assert.match(v.text!, /2024-01-01/);
  const e = parse(encode.errorCode(111, 42, -7, 4, 'joint fault'))!; assert.equal(e.kind, 'error_code'); assert.equal(e.code, 42); assert.equal(e.argument, -7); assert.equal(e.level, 'fault'); assert.equal(e.text, 'joint fault'); assert.equal(e.sourceName, 'JOINT_1_A');
  assert.equal(parse(encode.errorCode(7, 1, 0, 2, 'w'))!.level, 'warning'); assert.equal(parse(encode.errorCode(7, 1, 0, 1, 'i'))!.level, 'info'); assert.equal(parse(encode.errorCode(7, 1, 0, 3, 'v'))!.level, 'violation'); assert.equal(parse(encode.errorCode(7, 1, 0, 0, 'debug'))!.level, 'unknown');
  const r = parse(encode.runtimeException(7, 12, 5, 'Variable not found'))!; assert.equal(r.kind, 'runtime_exception'); assert.equal(r.scriptLine, 12); assert.equal(r.scriptColumn, 5); assert.equal(r.text, 'Variable not found');
  const p = parse(encode.popup(7, 'Title', 'Body', { error: true, blocking: true }))!; assert.equal(p.kind, 'popup'); assert.equal(p.title, 'Title'); assert.equal(p.text, 'Body'); assert.equal(p.error, true); assert.equal(p.warning, false); assert.equal(p.blocking, true);
  const k = parse(encode.key(7, 9, 8, 'Tít', 'ñandú'))!; assert.equal(k.text, 'ñandú');
  assert.equal(parse(encode.safetyMode(7, 1, 2, 7))!.safetyModeName, 'ROBOT_EMERGENCY_STOP');
});

test('framer handles split chunks, many packages per chunk, and skips non-message packages', () => {
  const a = encode.text(7, 'one'), b = encode.raw(16, Buffer.alloc(50)), c = encode.text(7, 'two'); const all = Buffer.concat([a, b, c]);
  const f = new PacketFramer(); const out = [];
  for (let i = 0; i < all.length; i += 3) out.push(...f.push(all.subarray(i, i + 3)));
  assert.equal(out.length, 3); assert.deepEqual(out.map((x) => x.type), [20, 16, 20]);
  assert.equal(parseRobotMessage(out[1]), null, 'robot state packages are not messages');
  assert.deepEqual(new PacketFramer().push(all).map((x) => x.type), [20, 16, 20]);
});

test('implausible sizes fail loudly (corrupt stream or wrong byte order) instead of buffering forever', () => {
  for (const hex of ['7fffffff', 'ffffffff', '00000000', '00000004']) assert.throws(() => new PacketFramer().push(Buffer.from(hex + '1400', 'hex')), PrimaryProtocolError, hex);
  assert.ok(MAX_PACKET_BYTES >= 65536);
  const le = Buffer.from(encode.text(7, 'x')); le.writeInt32LE(le.readInt32BE(0), 0); // same package, little-endian size
  assert.throws(() => new PacketFramer().push(le), /byte order/);
});

test('malformed and truncated messages never throw; control characters are stripped', () => {
  const full = encode.key(7, 1, 2, 'Title', 'text');
  for (let n = 5; n < full.length; n++) { const cut = Buffer.from(full.subarray(0, n)); cut.writeInt32BE(n, 0); const pk = new PacketFramer().push(cut); assert.equal(pk.length, 1); const m = parseRobotMessage(pk[0]); assert.ok(m === null || typeof m.kind === 'string'); }
  const trunc = Buffer.from(encode.key(7, 1, 2, 'Title', 'text').subarray(0, 5 + 10 + 9 + 2)); trunc.writeInt32BE(trunc.length, 0);
  assert.equal(parse(trunc)!.kind, 'malformed');
  const shortSafety = Buffer.from(encode.safetyMode(7, 0, 0, 3).subarray(0, 20)); shortSafety.writeInt32BE(20, 0); assert.equal(parse(shortSafety)!.kind, 'malformed');
  const t = parse(encode.text(7, 'a\u0000b\u0007c\td\ne\u001b[31mred\u0000'))!; assert.equal(t.text, 'abc\td\ne[31mred');
  assert.equal(parse(encode.raw(20, Buffer.alloc(3)))!.kind, 'malformed');
  const unk = Buffer.from(encode.text(7, '')); unk.writeInt8(99, 14); assert.equal(parse(unk)!.kind, 'other');
});

test('config: the primary port must be a read-only port (30001/2/3 accept URScript) or 0 to disable', () => {
  const c = (p: number) => { const x = structuredClone(DEFAULT_CONFIG); x.robot.primaryPort = p; return validateConfig(x); };
  assert.deepEqual(c(30011), []); assert.deepEqual(c(0), []); assert.deepEqual(c(30012), []);
  for (const p of [30001, 30002, 30003]) assert.match(c(p).join(' '), /accepts URScript/);
  assert.ok(c(70000).length > 0);
  assert.equal(DEFAULT_CONFIG.robot.primaryPort, 30011);
});

test('connection refused rejects connect() and never throws an unhandled error event', async () => {
  const srv = net.createServer(); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as net.AddressInfo).port; await new Promise<void>((r) => srv.close(() => r()));
  const c = new PrimaryClient('127.0.0.1', port, 500);
  await assert.rejects(c.connect());
  await new Promise((r) => setTimeout(r, 50));
});
