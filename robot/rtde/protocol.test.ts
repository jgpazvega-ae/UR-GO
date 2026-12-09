import test from 'node:test';
import assert from 'node:assert/strict';
import { PacketReader, encodePacket, encodeDataPackage, decodeDataPackage, RTDE, Recipe, fieldSize } from './protocol';

test('RTDE packet header is big-endian size(incl. header) + type', () => {
  const p = encodePacket(RTDE.REQUEST_PROTOCOL_VERSION, Buffer.from([0, 2]));
  assert.deepEqual([...p], [0, 5, 86, 0, 2]);
});

test('PacketReader reassembles fragmented and coalesced packets', () => {
  const a = encodePacket(RTDE.TEXT_MESSAGE, Buffer.from('hello')); const b = encodePacket(RTDE.CONTROL_PACKAGE_START, Buffer.from([1]));
  const all = Buffer.concat([a, b]); const r = new PacketReader(); const got: number[] = [];
  for (let i = 0; i < all.length; i += 3) for (const p of r.push(all.subarray(i, i + 3))) got.push(p.type);
  assert.deepEqual(got, [RTDE.TEXT_MESSAGE, RTDE.CONTROL_PACKAGE_START]);
});

test('PacketReader rejects an invalid packet size', () => {
  assert.throws(() => new PacketReader().push(Buffer.from([0, 1, 85])), /invalid packet size/);
});

test('data package round-trips every field type', () => {
  const recipe: Recipe = { id: 7, names: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], types: ['DOUBLE', 'VECTOR6D', 'VECTOR3D', 'INT32', 'UINT32', 'UINT64', 'BOOL', 'VECTOR6INT32'] };
  const vals = { a: 1.5, b: [1, 2, 3, 4, 5, 6], c: [0.1, 0.2, 0.3], d: -5, e: 4000000000, f: 123456789012, g: true, h: [1, -2, 3, -4, 5, -6] };
  const pkt = encodeDataPackage(recipe, vals);
  const payload = pkt.subarray(3);
  assert.equal(pkt.readUInt16BE(0), pkt.length);
  assert.deepEqual(decodeDataPackage(payload, recipe), vals);
  assert.equal(fieldSize('VECTOR6D'), 48);
});

test('short data package is detected', () => {
  const recipe: Recipe = { id: 1, names: ['x'], types: ['VECTOR6D'] };
  assert.throws(() => decodeDataPackage(Buffer.from([1, 0, 0]), recipe), /shorter/);
});
