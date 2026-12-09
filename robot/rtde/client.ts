import * as net from 'net';
import { EventEmitter } from 'events';
import { RTDE, PacketReader, encodePacket, decodeDataPackage, isFieldType, Recipe, RtdeValue } from './protocol';

export interface RtdeSetupResult { recipe: Recipe; unsupported: string[]; controllerVersion?: string; protocol: number }

/**
 * Read-only RTDE client: only OUTPUT recipes are configured; no RTDE inputs are ever set up, so UR GO cannot write
 * registers, IO or speed sliders through this class.
 */
export class RtdeClient extends EventEmitter {
  private sock: net.Socket | null = null;
  private reader = new PacketReader();
  private pending: { type: number; resolve: (p: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
  private recipe: Recipe | null = null;
  closed = true;

  constructor(private host: string, private port: number, private timeoutMs = 3000) { super(); this.on('error', () => { /* failures surface via promise rejection / 'close'; never an uncaught exception */ }); }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      const timer = setTimeout(() => { s.destroy(); reject(new Error(`RTDE connect timeout (${this.host}:${this.port})`)); }, this.timeoutMs);
      s.once('connect', () => { clearTimeout(timer); s.setNoDelay(true); this.sock = s; this.closed = false; this.attach(s); resolve(); });
      s.once('error', (e) => { clearTimeout(timer); reject(new Error(`RTDE connect failed: ${e.message}`)); });
    });
  }

  private attach(s: net.Socket) {
    s.on('data', (d) => {
      try {
        for (const p of this.reader.push(d)) this.dispatch(p.type, p.payload);
      } catch (e) { this.emit('error', e instanceof Error ? e : new Error(String(e))); s.destroy(); }
    });
    s.on('close', () => { this.closed = true; this.failPending(new Error('RTDE connection closed')); this.emit('close'); });
    s.on('error', (e) => { this.failPending(e); this.emit('error', e); });
  }

  private failPending(e: Error) { if (this.pending) { clearTimeout(this.pending.timer); const p = this.pending; this.pending = null; p.reject(e); } }

  private dispatch(type: number, payload: Buffer) {
    if (type === RTDE.DATA_PACKAGE) {
      if (!this.recipe || payload.length < 1 || payload[0] !== this.recipe.id) return;
      this.emit('data', decodeDataPackage(payload, this.recipe));
    } else if (type === RTDE.TEXT_MESSAGE) {
      const n = payload.readUInt8(0); const msg = payload.toString('utf8', 1, 1 + n);
      this.emit('text', msg);
    } else if (this.pending && this.pending.type === type) {
      clearTimeout(this.pending.timer); const p = this.pending; this.pending = null; p.resolve(payload);
    }
  }

  private request(type: number, payload: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.closed) return reject(new Error('RTDE not connected'));
      if (this.pending) return reject(new Error('RTDE request already pending'));
      const timer = setTimeout(() => { this.pending = null; reject(new Error(`RTDE request ${type} timed out`)); }, this.timeoutMs);
      this.pending = { type, resolve, reject, timer };
      this.sock.write(encodePacket(type, payload));
    });
  }

  /** Negotiates protocol v2, reads controller version, configures outputs (dropping unsupported variables) and starts streaming. */
  async setupAndStart(candidates: string[], frequencyHz: number): Promise<RtdeSetupResult> {
    const ver = await this.request(RTDE.REQUEST_PROTOCOL_VERSION, Buffer.from([0, 2]));
    if (ver.readUInt8(0) !== 1) throw new Error('RTDE protocol version 2 not accepted by controller');
    let controllerVersion: string | undefined;
    try {
      const v = await this.request(RTDE.GET_URCONTROL_VERSION, Buffer.alloc(0));
      if (v.length >= 16) controllerVersion = `${v.readUInt32BE(0)}.${v.readUInt32BE(4)}.${v.readUInt32BE(8)}.${v.readUInt32BE(12)}`;
    } catch { /* optional */ }

    let names = candidates.slice();
    const unsupported: string[] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!names.length) throw new Error('No RTDE output variable is supported by this controller');
      const p = Buffer.alloc(8 + Buffer.byteLength(names.join(',')));
      p.writeDoubleBE(frequencyHz, 0);
      p.write(names.join(','), 8, 'ascii');
      const r = await this.request(RTDE.CONTROL_PACKAGE_SETUP_OUTPUTS, p);
      const id = r.readUInt8(0);
      const types = r.toString('ascii', 1).split(',');
      if (types.length !== names.length) throw new Error('RTDE setup reply does not match request');
      const bad = names.filter((_, i) => !isFieldType(types[i]));
      if (bad.length === 0) {
        this.recipe = { id, names, types: types as Recipe['types'] };
        const s = await this.request(RTDE.CONTROL_PACKAGE_START, Buffer.alloc(0));
        if (s.readUInt8(0) !== 1) throw new Error('RTDE start was not accepted');
        return { recipe: this.recipe, unsupported, controllerVersion, protocol: 2 };
      }
      unsupported.push(...bad);
      names = names.filter((n) => !bad.includes(n));
    }
    throw new Error('RTDE setup failed after retries');
  }

  close(): void { this.closed = true; this.failPending(new Error('closed')); this.sock?.destroy(); this.sock = null; }
}

export type RtdeData = Record<string, RtdeValue>;
