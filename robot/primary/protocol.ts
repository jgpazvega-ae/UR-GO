import { ControllerMessage } from '../../shared/models/robot';

/**
 * UR Primary/Secondary Client Interface - Robot Message packages (type 20), READ side only.
 * Layouts follow Universal Robots' "Primary/Secondary Client Interface" document (software 5.9 and 5.10 sections, which are
 * identical for these messages): https://www.universal-robots.com/articles/ur/interface-communication/remote-control-via-tcpip/
 *   package:  int32 messageSize (whole package incl. this field) | uint8 messageType | ...
 *   robot message (type 20): uint64 timestamp | int8 source | int8 robotMessageType | type-specific body
 * ASSUMPTION (not stated in UR's document): multi-byte integers are big-endian, like RTDE. Every size is bounds-checked and the
 * connection is dropped with an explicit error on an implausible size, so a wrong assumption fails loudly instead of misparsing.
 * This module never builds client-to-controller traffic; encoders below exist only for the simulator and tests.
 */
export const MESSAGE_TYPE_ROBOT_STATE = 16;
export const MESSAGE_TYPE_ROBOT_MESSAGE = 20;
export const MAX_PACKET_BYTES = 1 << 20; // robot state packages are a few hundred bytes; 1 MiB is far beyond any legitimate package

export const RMT = { TEXT: 0, POPUP: 2, VERSION: 3, SAFETY_MODE: 5, ERROR_CODE: 6, KEY: 7, REQUEST_VALUE: 9, RUNTIME_EXCEPTION: 10, PROGRAM_LABEL_THREADS: 14 } as const;

/** UR 'Message Sources' table. */
export const MESSAGE_SOURCES: Record<number, string> = {
  100: 'JOINT_0_FPGA', 110: 'JOINT_0_A', 120: 'JOINT_0_B', 101: 'JOINT_1_FPGA', 111: 'JOINT_1_A', 121: 'JOINT_1_B', 102: 'JOINT_2_FPGA', 112: 'JOINT_2_A', 122: 'JOINT_2_B',
  103: 'JOINT_3_FPGA', 113: 'JOINT_3_A', 123: 'JOINT_3_B', 104: 'JOINT_4_FPGA', 114: 'JOINT_4_A', 124: 'JOINT_4_B', 105: 'JOINT_5_FPGA', 115: 'JOINT_5_A', 125: 'JOINT_5_B',
  106: 'TOOL_FPGA', 116: 'TOOL_A', 126: 'TOOL_B', 107: 'EUROMAP_FPGA', 117: 'EUROMAP_A', 127: 'EUROMAP_B', 108: 'TEACH_PENDANT_A', 118: 'TEACH_PENDANT_B',
  40: 'SCB_FPGA', 20: 'SAFETY_PROCESSOR_UA', 30: 'SAFETY_PROCESSOR_UB', [-2]: 'ROBOTINTERFACE', [-3]: 'RTMACHINE', [-4]: 'SIMULATED_ROBOT', [-5]: 'GUI', 7: 'CONTROLLER', 8: 'RTDE',
};
/** UR 'Safety Mode Types' table. */
export const SAFETY_MODE_TYPES: Record<number, string> = { 1: 'NORMAL', 2: 'REDUCED', 3: 'PROTECTIVE_STOP', 4: 'RECOVERY', 5: 'SAFEGUARD_STOP', 6: 'SYSTEM_EMERGENCY_STOP', 7: 'ROBOT_EMERGENCY_STOP', 8: 'VIOLATION', 9: 'FAULT', 10: 'VALIDATE_JOINT_ID', 11: 'UNDEFINED_SAFETY_MODE' };
/** UR 'Report Levels' table (DEBUG/DEVL levels are internal and reported as 'unknown'). */
export function reportLevel(n: number): NonNullable<ControllerMessage['level']> { return n === 1 || n === 129 ? 'info' : n === 2 || n === 130 ? 'warning' : n === 3 || n === 131 ? 'violation' : n === 4 || n === 132 ? 'fault' : 'unknown'; }

export class PrimaryProtocolError extends Error {}
export interface RawPacket { type: number; body: Buffer }

/** Stream framer. Throws PrimaryProtocolError on an implausible package size (corrupt stream or wrong byte-order assumption). */
export class PacketFramer {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): RawPacket[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: RawPacket[] = [];
    while (this.buf.length >= 5) {
      const size = this.buf.readInt32BE(0);
      if (size < 5 || size > MAX_PACKET_BYTES) throw new PrimaryProtocolError(`Implausible primary-interface package size ${size}. The stream is corrupt, or this controller uses a different byte order than assumed (big-endian).`);
      if (this.buf.length < size) break;
      out.push({ type: this.buf.readUInt8(4), body: this.buf.subarray(5, size) });
      this.buf = this.buf.subarray(size);
    }
    return out;
  }
}

const clean = (b: Buffer): string => b.toString('utf8').replace(/\u0000+$/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

export type ParsedMessage = Omit<ControllerMessage, 'id' | 'receivedAt'>;

/** Decodes a type-20 package body. Never throws: undecodable packages become kind 'malformed' with a reason. Non-message packages return null. */
export function parseRobotMessage(p: RawPacket): ParsedMessage | null {
  if (p.type !== MESSAGE_TYPE_ROBOT_MESSAGE) return null;
  const b = p.body;
  if (b.length < 10) return { source: 0, robotMessageType: -1, kind: 'malformed', detail: `robot message shorter than its header (${b.length} bytes)` };
  const controllerTimestamp = Number(b.readBigUInt64BE(0)); const source = b.readInt8(8); const rmt = b.readInt8(9);
  const base = { controllerTimestamp, source, sourceName: MESSAGE_SOURCES[source], robotMessageType: rmt };
  const bad = (detail: string): ParsedMessage => ({ ...base, kind: 'malformed', detail });
  const d = b.subarray(10);
  try {
    switch (rmt) {
      case RMT.TEXT: return { ...base, kind: 'text', text: clean(d) };
      case RMT.VERSION: {
        if (d.length < 1) return bad('version message too short');
        const n = d.readUInt8(0); if (d.length < 1 + n + 2 + 8) return bad('version message too short');
        const project = clean(d.subarray(1, 1 + n)); let o = 1 + n;
        const major = d.readUInt8(o++), minor = d.readUInt8(o++); const bugfix = d.readInt32BE(o); o += 4; const build = d.readInt32BE(o); o += 4;
        return { ...base, kind: 'version', version: `${project} ${major}.${minor}.${bugfix}-${build}`.trim(), text: `${project} ${major}.${minor}.${bugfix}-${build} (${clean(d.subarray(o))})`.trim() };
      }
      case RMT.SAFETY_MODE: {
        if (d.length < 17) return bad('safety mode message too short');
        const t = d.readUInt8(8);
        return { ...base, kind: 'safety_mode', code: d.readInt32BE(0), argument: d.readInt32BE(4), safetyModeType: t, safetyModeName: SAFETY_MODE_TYPES[t], reportDataType: d.readUInt32BE(9), reportData: d.readUInt32BE(13) };
      }
      case RMT.ERROR_CODE: {
        if (d.length < 20) return bad('error code message too short');
        return { ...base, kind: 'error_code', code: d.readInt32BE(0), argument: d.readInt32BE(4), level: reportLevel(d.readInt32BE(8)), reportDataType: d.readUInt32BE(12), reportData: d.readUInt32BE(16), text: clean(d.subarray(20)) };
      }
      case RMT.KEY: {
        if (d.length < 9) return bad('key message too short');
        const n = d.readUInt8(8); if (d.length < 9 + n) return bad('key message title overruns the package');
        return { ...base, kind: 'key', code: d.readInt32BE(0), argument: d.readInt32BE(4), title: clean(d.subarray(9, 9 + n)), text: clean(d.subarray(9 + n)) };
      }
      case RMT.RUNTIME_EXCEPTION: {
        if (d.length < 8) return bad('runtime exception message too short');
        return { ...base, kind: 'runtime_exception', scriptLine: d.readInt32BE(0), scriptColumn: d.readInt32BE(4), text: clean(d.subarray(8)) };
      }
      case RMT.POPUP: {
        if (d.length < 12) return bad('popup message too short');
        const n = d.readUInt8(11); if (d.length < 12 + n) return bad('popup title overruns the package');
        return { ...base, kind: 'popup', warning: d[8] !== 0, error: d[9] !== 0, blocking: d[10] !== 0, title: clean(d.subarray(12, 12 + n)), text: clean(d.subarray(12 + n)) };
      }
      default: return { ...base, kind: 'other' };
    }
  } catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
}

// ---------- encoders (simulator + tests only) ----------
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const str = (s: string) => Buffer.from(s, 'utf8');
export function buildRobotMessage(robotMessageType: number, source: number, body: Buffer, timestamp = 0): Buffer {
  const h = Buffer.alloc(5 + 8 + 2); h.writeInt32BE(h.length + body.length, 0); h.writeUInt8(MESSAGE_TYPE_ROBOT_MESSAGE, 4); h.writeBigUInt64BE(BigInt(timestamp), 5); h.writeInt8(source, 13); h.writeInt8(robotMessageType, 14);
  return Buffer.concat([h, body]);
}
export const encode = {
  text: (source: number, text: string, ts = 0) => buildRobotMessage(RMT.TEXT, source, str(text), ts),
  version: (source: number, project: string, major: number, minor: number, bugfix: number, build: number, date: string, ts = 0) =>
    buildRobotMessage(RMT.VERSION, source, Buffer.concat([Buffer.from([project.length]), str(project), Buffer.from([major, minor]), i32(bugfix), i32(build), str(date)]), ts),
  safetyMode: (source: number, code: number, arg: number, type: number, reportDataType = 0, reportData = 0, ts = 0) =>
    buildRobotMessage(RMT.SAFETY_MODE, source, Buffer.concat([i32(code), i32(arg), Buffer.from([type]), u32(reportDataType), u32(reportData)]), ts),
  errorCode: (source: number, code: number, arg: number, level: number, text: string, ts = 0) =>
    buildRobotMessage(RMT.ERROR_CODE, source, Buffer.concat([i32(code), i32(arg), i32(level), u32(0), u32(0), str(text)]), ts),
  key: (source: number, code: number, arg: number, title: string, text: string, ts = 0) =>
    buildRobotMessage(RMT.KEY, source, Buffer.concat([i32(code), i32(arg), Buffer.from([str(title).length]), str(title), str(text)]), ts),
  runtimeException: (source: number, line: number, column: number, text: string, ts = 0) =>
    buildRobotMessage(RMT.RUNTIME_EXCEPTION, source, Buffer.concat([i32(line), i32(column), str(text)]), ts),
  popup: (source: number, title: string, text: string, flags: { warning?: boolean; error?: boolean; blocking?: boolean } = {}, ts = 0) =>
    buildRobotMessage(RMT.POPUP, source, Buffer.concat([u32(1), u32(8), Buffer.from([flags.warning ? 1 : 0, flags.error ? 1 : 0, flags.blocking ? 1 : 0, str(title).length]), str(title), str(text)]), ts),
  /** A package of another type (e.g. robot state, type 16) with an arbitrary body - used to prove unrelated packages are skipped. */
  raw: (type: number, body: Buffer) => { const h = Buffer.alloc(5); h.writeInt32BE(5 + body.length, 0); h.writeUInt8(type, 4); return Buffer.concat([h, body]); },
};
