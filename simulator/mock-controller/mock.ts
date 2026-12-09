import * as net from 'net';
import * as http from 'http';
import { RTDE, PacketReader, encodePacket, encodeDataPackage, Recipe, RtdeFieldType, RtdeValue } from '../../robot/rtde/protocol';
import { fk } from './kinematics';
import { encode } from '../../robot/primary/protocol';

/** Message source used by the mock for every controller message: UR's own 'simulated robot' source code. */
const SIM_SOURCE = -4;

/**
 * UR GO MOCK CONTROLLER - SIMULATED DATA ONLY.
 * Implements the server side of RTDE (v2) and a Dashboard Server subset so UR GO can be developed and tested without a
 * robot. It announces itself as simulated via PolyscopeVersion ("... UR GO MOCK ...").
 */
export const VAR_TYPES: Record<string, RtdeFieldType> = {
  timestamp: 'DOUBLE', robot_mode: 'INT32', safety_mode: 'INT32', safety_status: 'INT32', runtime_state: 'UINT32',
  robot_status_bits: 'UINT32', safety_status_bits: 'UINT32',
  actual_q: 'VECTOR6D', target_q: 'VECTOR6D', actual_qd: 'VECTOR6D', actual_TCP_pose: 'VECTOR6D', target_TCP_pose: 'VECTOR6D',
  actual_TCP_speed: 'VECTOR6D', actual_TCP_force: 'VECTOR6D', actual_current: 'VECTOR6D', joint_temperatures: 'VECTOR6D',
  joint_mode: 'VECTOR6INT32', speed_scaling: 'DOUBLE', target_speed_fraction: 'DOUBLE', payload: 'DOUBLE', payload_cog: 'VECTOR3D',
  actual_main_voltage: 'DOUBLE', actual_robot_voltage: 'DOUBLE', actual_robot_current: 'DOUBLE',
  actual_digital_input_bits: 'UINT64', actual_digital_output_bits: 'UINT64', tool_mode: 'UINT32',
};

export interface MockOptions {
  rtdePort: number; dashboardPort: number; host?: string;
  /** Primary-interface (read-only message stream) port. 0/undefined = ephemeral. (Note: in UR GO's config, 0 means DISABLED; here it means 'pick a free port'.) */
  primaryPort?: number;
  /** If set (0 = ephemeral), also serves a SIMULATED PolyScope X Robot API (REST) on this port. */
  robotApiPort?: number;
  /** Variables the simulated software version does NOT provide (RTDE replies NOT_FOUND) - tests variable detection. */
  unsupportedVars?: string[];
  /** Dashboard commands the simulated software version does not know. */
  unsupportedDashboard?: string[];
  program?: string | null; // e.g. "/programs/pick_place.urp"
  payloadKg?: number;
  maxHz?: number;
  /** Constant Z force offset (N) to simulate a payload that does not match the configuration. */
  forceBiasN?: number;
}

export class MockController {
  readonly commandsReceived: string[] = [];
  /** Every Robot API request as `METHOD path` - tests assert only allowlisted GETs arrive. */
  readonly apiRequests: string[] = [];
  private apiServer: http.Server | null = null;
  state = { robotMode: 7, safetyMode: 1, runtimeState: 2, speedScaling: 1, forceSpike: 0, payload: 0, t0: Date.now(), halted: false };
  private rtdeServer: net.Server | null = null;
  private dashServer: net.Server | null = null;
  private primaryServer: net.Server | null = null;
  private primaryClients = new Set<net.Socket>();
  /** Bytes received from clients on the primary port. UR GO must never send anything there, so tests assert this stays 0. */
  primaryBytesReceived = 0;
  private conns = new Set<net.Socket>();
  private lastQ = [0, 0, 0, 0, 0, 0]; private lastT = 0; private lastTcp: number[] = [0, 0, 0, 0, 0, 0];

  constructor(public opts: MockOptions) { this.state.payload = opts.payloadKg ?? 2.0; }

  async start(): Promise<void> {
    const host = this.opts.host ?? '127.0.0.1';
    this.rtdeServer = net.createServer((s) => this.onRtde(s));
    this.dashServer = net.createServer((s) => this.onDash(s));
    this.primaryServer = net.createServer((s) => this.onPrimary(s));
    await Promise.all([
      new Promise<void>((r) => this.rtdeServer!.listen(this.opts.rtdePort, host, r)),
      new Promise<void>((r) => this.dashServer!.listen(this.opts.dashboardPort, host, r)),
      new Promise<void>((r) => this.primaryServer!.listen(this.opts.primaryPort ?? 0, host, r)),
    ]);
    if (this.opts.robotApiPort !== undefined) {
      this.apiServer = http.createServer((req, res) => this.onApi(req, res));
      await new Promise<void>((r) => this.apiServer!.listen(this.opts.robotApiPort, host, r));
    }
  }
  async stop(): Promise<void> {
    for (const c of this.conns) c.destroy();
    await Promise.all([this.rtdeServer, this.dashServer, this.primaryServer, this.apiServer].map((s) => new Promise<void>((r) => (s ? s.close(() => r()) : r()))));
  }
  get rtdePort(): number { return (this.rtdeServer!.address() as net.AddressInfo).port; }
  get robotApiPort(): number { return (this.apiServer!.address() as net.AddressInfo).port; }
  private onApi(req: http.IncomingMessage, res: http.ServerResponse) {
    this.apiRequests.push(`${req.method} ${req.url}`);
    const prog = this.opts.program === undefined ? 'pick_place_demo' : this.opts.program;
    const modes: Record<number, string> = { 7: 'RUNNING', 5: 'IDLE', 3: 'POWER_OFF' };
    const safety: Record<number, string> = { 1: 'NORMAL', 3: 'PROTECTIVE_STOP', 6: 'SYSTEM_EMERGENCY_STOP', 7: 'ROBOT_EMERGENCY_STOP' };
    const routes: Record<string, unknown> = {
      '/universal-robots/robot-api/system/v1/information': { serialNumber: 'MOCK-X-0000', robotType: 'UR10e' },
      '/universal-robots/robot-api/versions/v1/': { marketingVersion: '10.15.0', baselineVersion: 'UR GO MOCK - SIMULATED' },
      '/universal-robots/robot-api/robotstate/v1/robotmode': { mode: modes[this.state.robotMode] ?? 'UNKNOWN' },
      '/universal-robots/robot-api/robotstate/v1/safetymode': { mode: safety[this.state.safetyMode] ?? 'NORMAL' },
      '/universal-robots/robot-api/program/v1/loaded': prog ? { name: prog } : {},
      '/universal-robots/robot-api/program/v1/state': { state: this.state.runtimeState === 2 ? 'RUNNING' : 'STOPPED' },
    };
    const body = req.method === 'GET' ? routes[req.url ?? ''] : undefined;
    if (body === undefined) { res.writeHead(req.method === 'GET' ? 404 : 405); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
  }
  get primaryPort(): number { return (this.primaryServer!.address() as net.AddressInfo).port; }
  private onPrimary(s: net.Socket) {
    this.conns.add(s); this.primaryClients.add(s);
    s.on('data', (d) => { this.primaryBytesReceived += d.length; });
    s.on('close', () => { this.conns.delete(s); this.primaryClients.delete(s); }); s.on('error', () => {});
    // UR sends the Version message first, then robot-state packages (type 16) which UR GO must skip.
    s.write(encode.version(SIM_SOURCE, 'URControl', 5, 12, 0, 0, 'UR GO MOCK - SIMULATED'));
    s.write(encode.raw(16, Buffer.alloc(24, 1)));
  }
  /** Sends raw bytes to every primary-interface client (tests/scripted events). */
  sendPrimary(buf: Buffer): void { for (const c of this.primaryClients) c.write(buf); }
  get dashboardPort(): number { return (this.dashServer!.address() as net.AddressInfo).port; }
  /** Drops all client connections (simulates a network failure) without stopping the listeners. */
  dropConnections() { for (const c of this.conns) c.destroy(); }

  /** Scripted event: force/current rises for `spikeMs`, then the controller enters PROTECTIVE_STOP. */
  triggerProtectiveStop(spikeMs = 600): void {
    this.state.forceSpike = 1;
    setTimeout(() => {
      this.state.safetyMode = 3; this.state.runtimeState = 4; this.state.halted = true; this.state.forceSpike = 0;
      // Codes are 0 and the text says SIMULATED on purpose: these are NOT real UR message codes.
      this.sendPrimary(encode.safetyMode(SIM_SOURCE, 0, 0, 3)); this.sendPrimary(encode.key(SIM_SOURCE, 0, 0, 'Protective Stop', 'SIMULATED (UR GO mock): a protective stop was triggered by the simulator.'));
    }, spikeMs);
  }
  clearProtectiveStop(): void { this.state.safetyMode = 1; this.state.runtimeState = 2; this.state.halted = false; }

  /** Smooth simulated pick-and-place-like motion. */
  private joints(tSec: number): { q: number[]; qd: number[] } {
    if (this.state.halted) return { q: this.lastQ, qd: [0, 0, 0, 0, 0, 0] };
    const base = [0.0, -1.57, 1.57, -1.57, -1.57, 0.0];
    const amp = [0.5, 0.25, 0.3, 0.2, 0.15, 0.4];
    const w = 0.8;
    const q = base.map((b, i) => b + amp[i] * Math.sin(w * tSec + i * 0.6));
    const qd = base.map((_, i) => amp[i] * w * Math.cos(w * tSec + i * 0.6));
    return { q, qd };
  }

  private snapshot(): Record<string, RtdeValue> {
    const tSec = (Date.now() - this.state.t0) / 1000;
    const { q, qd } = this.joints(tSec);
    const tcp = fk(q);
    const dt = Math.max(1e-3, tSec - this.lastT);
    const speed = this.lastT === 0 ? [0, 0, 0, 0, 0, 0] : tcp.map((v, i) => (v - this.lastTcp[i]) / dt).map((v) => (this.state.halted ? 0 : v));
    this.lastQ = q; this.lastT = tSec; this.lastTcp = tcp;
    const spike = this.state.forceSpike;
    const noise = () => (Math.random() - 0.5) * 0.4;
    const force = [noise() + spike * 38, noise() + spike * 12, noise() + (this.opts.forceBiasN ?? 0) + spike * 25, noise() * 0.1, noise() * 0.1, noise() * 0.1];
    const current = qd.map((v, i) => 0.4 + Math.abs(v) * 0.9 + (i < 3 ? 0.6 : 0.1) + spike * (i < 3 ? 6 : 1.5));
    return {
      timestamp: tSec, robot_mode: this.state.robotMode, safety_mode: this.state.safetyMode, safety_status: this.state.safetyMode === 1 ? 1 : 0,
      runtime_state: this.state.runtimeState, robot_status_bits: 0b1111, safety_status_bits: this.state.safetyMode === 3 ? 0b100 : 0b1,
      actual_q: q, target_q: q.map((v, i) => v + qd[i] * 0.002), actual_qd: qd,
      actual_TCP_pose: tcp, target_TCP_pose: tcp, actual_TCP_speed: speed, actual_TCP_force: force, actual_current: current,
      joint_temperatures: [32.5, 33.1, 31.8, 30.2, 29.9, 29.5], joint_mode: [253, 253, 253, 253, 253, 253],
      speed_scaling: this.state.halted ? 0 : this.state.speedScaling, target_speed_fraction: 1.0,
      payload: this.state.payload, payload_cog: [0, 0, 0.05],
      actual_main_voltage: 48.1, actual_robot_voltage: 48.0, actual_robot_current: 1.8 + spike * 6,
      actual_digital_input_bits: 0, actual_digital_output_bits: 1, tool_mode: 253,
    };
  }

  private onRtde(s: net.Socket) {
    this.conns.add(s); s.on('close', () => this.conns.delete(s)); s.on('error', () => undefined);
    const reader = new PacketReader();
    let recipe: Recipe | null = null; let freq = 10; let timer: NodeJS.Timeout | null = null;
    s.on('close', () => timer && clearInterval(timer));
    s.on('data', (d) => {
      let pkts; try { pkts = reader.push(d); } catch { s.destroy(); return; }
      for (const p of pkts) {
        switch (p.type) {
          case RTDE.REQUEST_PROTOCOL_VERSION: s.write(encodePacket(p.type, Buffer.from([p.payload.readUInt16BE(0) === 2 ? 1 : 0]))); break;
          case RTDE.GET_URCONTROL_VERSION: { const b = Buffer.alloc(16); b.writeUInt32BE(5, 0); b.writeUInt32BE(18, 4); b.writeUInt32BE(1, 8); b.writeUInt32BE(1234567, 12); s.write(encodePacket(p.type, b)); break; }
          case RTDE.CONTROL_PACKAGE_SETUP_OUTPUTS: {
            freq = Math.min(p.payload.readDoubleBE(0), this.opts.maxHz ?? 125);
            const names = p.payload.toString('ascii', 8).split(',');
            const unsup = new Set(this.opts.unsupportedVars ?? []);
            const types = names.map((n) => (unsup.has(n) || !VAR_TYPES[n] ? 'NOT_FOUND' : VAR_TYPES[n]));
            if (types.every((t) => t !== 'NOT_FOUND')) recipe = { id: 1, names, types: types as RtdeFieldType[] };
            s.write(encodePacket(p.type, Buffer.concat([Buffer.from([recipe ? 1 : 0]), Buffer.from(types.join(','), 'ascii')])));
            break;
          }
          case RTDE.CONTROL_PACKAGE_START:
            s.write(encodePacket(p.type, Buffer.from([recipe ? 1 : 0])));
            if (recipe) { const r = recipe; timer = setInterval(() => { if (!s.destroyed) s.write(encodeDataPackage(r, this.snapshot())); }, 1000 / freq); }
            break;
          case RTDE.CONTROL_PACKAGE_PAUSE: if (timer) clearInterval(timer); s.write(encodePacket(p.type, Buffer.from([1]))); break;
          default: break;
        }
      }
    });
  }

  private onDash(s: net.Socket) {
    this.conns.add(s); s.on('close', () => this.conns.delete(s)); s.on('error', () => undefined);
    s.write('Connected: Universal Robots Dashboard Server\n');
    let buf = '';
    s.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const cmd = buf.slice(0, i).trim(); buf = buf.slice(i + 1); s.write(this.dashReply(cmd) + '\n'); }
    });
  }

  private dashReply(cmd: string): string {
    this.commandsReceived.push(cmd);
    if ((this.opts.unsupportedDashboard ?? []).includes(cmd)) return `could not understand: '${cmd}'`;
    const prog = this.opts.program === undefined ? '/programs/pick_place_demo.urp' : this.opts.program;
    const modes: Record<number, string> = { 7: 'RUNNING', 5: 'IDLE', 3: 'POWER_OFF' };
    const safety: Record<number, string> = { 1: 'NORMAL', 3: 'PROTECTIVE_STOP', 6: 'SYSTEM_EMERGENCY_STOP', 7: 'ROBOT_EMERGENCY_STOP' };
    switch (cmd) {
      case 'robotmode': return 'Robotmode: ' + (modes[this.state.robotMode] ?? 'UNKNOWN');
      case 'safetystatus': return 'Safetystatus: ' + (safety[this.state.safetyMode] ?? 'NORMAL');
      case 'programState': return prog ? `${this.state.runtimeState === 2 ? 'PLAYING' : 'PAUSED'} ${prog.split('/').pop()}` : 'STOPPED <unnamed>';
      case 'running': return 'Program running: ' + (this.state.runtimeState === 2);
      case 'get loaded program': return prog ? 'Loaded program: ' + prog : 'No program loaded';
      case 'PolyscopeVersion': return 'URSoftware 5.18.1.1234567 (Jan 01 2025) [UR GO MOCK - SIMULATED]';
      case 'get serial number': return 'MOCK-0000000';
      case 'get robot model': return 'UR5';
      case 'is in remote control': return 'false';
      default: return `could not understand: '${cmd}'`;
    }
  }
}
