import * as net from 'net';
import { DashboardInfo } from '../../shared/models/robot';

/**
 * READ-ONLY Dashboard Server client (port 29999).
 *
 * The Dashboard Server can power on the arm, release brakes, play programs, unlock protective stops and shut the
 * controller down. UR GO must never do any of that, so ONLY the queries below can be sent. Any other command is
 * rejected locally before touching the socket (see `assertAllowed`).
 */
export const DASHBOARD_READ_ONLY_COMMANDS = [
  'robotmode',
  'safetystatus',
  'programState',
  'running',
  'get loaded program',
  'PolyscopeVersion',
  'get serial number',
  'get robot model',
  'is in remote control',
] as const;

export type DashboardQuery = (typeof DASHBOARD_READ_ONLY_COMMANDS)[number];

export function assertAllowed(cmd: string): asserts cmd is DashboardQuery {
  if (!(DASHBOARD_READ_ONLY_COMMANDS as readonly string[]).includes(cmd)) {
    throw new Error(`Dashboard command not allowlisted (UR GO is read-only): "${cmd.slice(0, 40)}"`);
  }
}

export class DashboardClient {
  private sock: net.Socket | null = null;
  private buf = '';
  private waiter: ((line: string) => void) | null = null;
  private lines: string[] = [];

  constructor(private host: string, private port: number, private timeoutMs = 3000) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      const timer = setTimeout(() => { s.destroy(); reject(new Error(`Dashboard connect timeout (${this.host}:${this.port})`)); }, this.timeoutMs);
      s.setEncoding('utf8');
      s.on('data', (d: string) => {
        this.buf += d;
        let i;
        while ((i = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, i).replace(/\r$/, ''); this.buf = this.buf.slice(i + 1);
          if (this.waiter) { const w = this.waiter; this.waiter = null; w(line); } else this.lines.push(line);
        }
      });
      s.once('error', (e) => { clearTimeout(timer); reject(new Error('Dashboard connect failed: ' + e.message)); });
      s.on('close', () => { this.sock = null; if (this.waiter) { const w = this.waiter; this.waiter = null; w('\u0000closed'); } });
      s.once('connect', () => {
        this.sock = s;
        // The server greets with "Connected: Universal Robots Dashboard Server".
        this.readLine().then((l) => { clearTimeout(timer); if (/^Connected/i.test(l)) resolve(); else reject(new Error('Unexpected Dashboard greeting: ' + l.slice(0, 80))); }, reject);
      });
    });
  }

  private readLine(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.lines.length) return resolve(this.lines.shift() as string);
      const t = setTimeout(() => { this.waiter = null; reject(new Error('Dashboard reply timeout')); }, this.timeoutMs);
      this.waiter = (l) => { clearTimeout(t); if (l === '\u0000closed') reject(new Error('Dashboard connection closed')); else resolve(l); };
    });
  }

  async query(cmd: DashboardQuery): Promise<string> {
    assertAllowed(cmd);
    if (!this.sock) throw new Error('Dashboard not connected');
    this.lines = [];
    this.sock.write(cmd + '\n');
    return this.readLine();
  }

  close() { this.sock?.destroy(); this.sock = null; }
  get connected() { return !!this.sock; }
}

const UNSUPPORTED_RE = /could not understand|not supported|unknown command|error/i;

/** Collects everything the Dashboard can tell us, tolerating commands the software version does not know. */
export async function collectDashboardInfo(c: DashboardClient): Promise<DashboardInfo> {
  const info: DashboardInfo = { unsupported: [] };
  const ask = async (cmd: DashboardQuery): Promise<string | null> => {
    try { const r = await c.query(cmd); if (UNSUPPORTED_RE.test(r) && !/^Program running|^Loaded|^Robotmode|^Safetystatus|^Safetymode/i.test(r)) { info.unsupported.push(cmd); return null; } return r; }
    catch (e) { if (!c.connected) throw e; info.unsupported.push(cmd); return null; }
  };
  const strip = (r: string | null, prefix: RegExp) => (r === null ? undefined : r.replace(prefix, '').trim());
  info.robotMode = strip(await ask('robotmode'), /^Robotmode:\s*/i);
  info.safetyStatus = strip(await ask('safetystatus'), /^Safetystatus:\s*/i);
  const ps = await ask('programState'); if (ps) info.programState = ps;
  const run = await ask('running'); if (run) info.isRunning = /true/i.test(run);
  const lp = await ask('get loaded program');
  if (lp && !/no program loaded/i.test(lp)) {
    info.loadedProgram = lp.replace(/^Loaded program:\s*/i, '').trim();
    info.loadedProgramName = info.loadedProgram.split('/').pop();
  }
  info.polyscopeVersion = strip(await ask('PolyscopeVersion'), /^$/);
  info.serialNumber = strip(await ask('get serial number'), /^$/);
  info.robotModel = strip(await ask('get robot model'), /^$/);
  const rc = await ask('is in remote control'); if (rc) info.remoteControl = /true/i.test(rc);
  return info;
}
