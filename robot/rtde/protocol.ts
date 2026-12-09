/**
 * RTDE (Real-Time Data Exchange) wire protocol, protocol version 2. Port 30004.
 * Reference: Universal Robots "Real-Time Data Exchange (RTDE) Guide". All values are big-endian.
 * Packet: uint16 total size (including 3-byte header) | uint8 type | payload.
 */
export const RTDE = {
  REQUEST_PROTOCOL_VERSION: 86, // 'V'
  GET_URCONTROL_VERSION: 118, // 'v'
  TEXT_MESSAGE: 77, // 'M'
  DATA_PACKAGE: 85, // 'U'
  CONTROL_PACKAGE_SETUP_OUTPUTS: 79, // 'O'
  CONTROL_PACKAGE_START: 83, // 'S'
  CONTROL_PACKAGE_PAUSE: 80, // 'P'
} as const;

export type RtdeFieldType = 'DOUBLE' | 'VECTOR6D' | 'VECTOR3D' | 'INT32' | 'UINT32' | 'UINT64' | 'VECTOR6INT32' | 'VECTOR6UINT32' | 'BOOL' | 'UINT8';

export function encodePacket(type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const b = Buffer.alloc(3 + payload.length);
  b.writeUInt16BE(3 + payload.length, 0);
  b.writeUInt8(type, 2);
  payload.copy(b, 3);
  return b;
}

/** Incremental packet splitter for a TCP byte stream. */
export class PacketReader {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): Array<{ type: number; payload: Buffer }> {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: Array<{ type: number; payload: Buffer }> = [];
    for (;;) {
      if (this.buf.length < 3) break;
      const size = this.buf.readUInt16BE(0);
      if (size < 3) throw new Error('RTDE protocol error: invalid packet size ' + size);
      if (this.buf.length < size) break;
      out.push({ type: this.buf.readUInt8(2), payload: Buffer.from(this.buf.subarray(3, size)) });
      this.buf = this.buf.subarray(size);
    }
    return out;
  }
}

export function fieldSize(t: RtdeFieldType): number {
  switch (t) {
    case 'DOUBLE': case 'UINT64': return 8;
    case 'VECTOR6D': return 48;
    case 'VECTOR3D': return 24;
    case 'INT32': case 'UINT32': return 4;
    case 'VECTOR6INT32': case 'VECTOR6UINT32': return 24;
    case 'BOOL': case 'UINT8': return 1;
  }
}

export function isFieldType(s: string): s is RtdeFieldType {
  return ['DOUBLE', 'VECTOR6D', 'VECTOR3D', 'INT32', 'UINT32', 'UINT64', 'VECTOR6INT32', 'VECTOR6UINT32', 'BOOL', 'UINT8'].includes(s);
}

export type RtdeValue = number | boolean | number[];

export function readField(buf: Buffer, off: number, t: RtdeFieldType): RtdeValue {
  const vec = (n: number, f: (o: number) => number, sz: number) => Array.from({ length: n }, (_, i) => f(off + i * sz));
  switch (t) {
    case 'DOUBLE': return buf.readDoubleBE(off);
    case 'VECTOR6D': return vec(6, (o) => buf.readDoubleBE(o), 8);
    case 'VECTOR3D': return vec(3, (o) => buf.readDoubleBE(o), 8);
    case 'INT32': return buf.readInt32BE(off);
    case 'UINT32': return buf.readUInt32BE(off);
    case 'UINT64': return Number(buf.readBigUInt64BE(off));
    case 'VECTOR6INT32': return vec(6, (o) => buf.readInt32BE(o), 4);
    case 'VECTOR6UINT32': return vec(6, (o) => buf.readUInt32BE(o), 4);
    case 'BOOL': return buf.readUInt8(off) !== 0;
    case 'UINT8': return buf.readUInt8(off);
  }
}

export function writeField(buf: Buffer, off: number, t: RtdeFieldType, v: RtdeValue): void {
  const arr = (f: (x: number, o: number) => void, sz: number) => (v as number[]).forEach((x, i) => f(x, off + i * sz));
  switch (t) {
    case 'DOUBLE': buf.writeDoubleBE(v as number, off); break;
    case 'VECTOR6D': case 'VECTOR3D': arr((x, o) => buf.writeDoubleBE(x, o), 8); break;
    case 'INT32': buf.writeInt32BE(v as number, off); break;
    case 'UINT32': buf.writeUInt32BE(v as number, off); break;
    case 'UINT64': buf.writeBigUInt64BE(BigInt(Math.trunc(v as number)), off); break;
    case 'VECTOR6INT32': arr((x, o) => buf.writeInt32BE(x, o), 4); break;
    case 'VECTOR6UINT32': arr((x, o) => buf.writeUInt32BE(x, o), 4); break;
    case 'BOOL': buf.writeUInt8(v ? 1 : 0, off); break;
    case 'UINT8': buf.writeUInt8(v as number, off); break;
  }
}

export interface Recipe { id: number; names: string[]; types: RtdeFieldType[] }

export function decodeDataPackage(payload: Buffer, recipe: Recipe): Record<string, RtdeValue> {
  let off = 1; // first byte = recipe id
  const out: Record<string, RtdeValue> = {};
  for (let i = 0; i < recipe.names.length; i++) {
    const t = recipe.types[i];
    if (off + fieldSize(t) > payload.length) throw new Error('RTDE data package shorter than recipe');
    out[recipe.names[i]] = readField(payload, off, t);
    off += fieldSize(t);
  }
  return out;
}

export function encodeDataPackage(recipe: Recipe, values: Record<string, RtdeValue>): Buffer {
  const total = 1 + recipe.types.reduce((a, t) => a + fieldSize(t), 0);
  const payload = Buffer.alloc(total);
  payload.writeUInt8(recipe.id, 0);
  let off = 1;
  recipe.names.forEach((n, i) => { writeField(payload, off, recipe.types[i], values[n] ?? 0); off += fieldSize(recipe.types[i]); });
  return encodePacket(RTDE.DATA_PACKAGE, payload);
}
