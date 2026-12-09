import { EventEmitter } from 'events';
import { RobotConnector } from '../../shared/interfaces/robot';
import { ConnectionStatus, ControllerMessage, DashboardInfo, RtdeSample } from '../../shared/models/robot';
import { UrGoConfig } from '../../shared/configuration/config';
import { RtdeClient } from '../rtde/client';
import { CANDIDATE_OUTPUTS } from '../rtde/variables';
import { DashboardClient, collectDashboardInfo } from '../dashboard/client';
import { RobotApiClient, collectRobotApiInfo } from '../dashboard/robot-api';
import { resolveOrigin } from '../status/identity';
import { PrimaryClient } from '../primary/client';
import { ParsedMessage } from '../primary/protocol';

const MAX_MESSAGES = 200;

/**
 * RTDE (stream) + Dashboard (slow queries) connector with automatic reconnection (exponential backoff).
 * Config is read through a getter so that endpoint/rates can change at runtime; call `restart()` after a change.
 */
export class UrRobotConnector implements RobotConnector {
  private ev = new EventEmitter();
  private st: ConnectionStatus;
  private last: RtdeSample | null = null;
  private dash: DashboardInfo | null = null;
  private running = false;
  private rtde: RtdeClient | null = null;
  private dashClient: DashboardClient | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private rtdeBackoff = 0;
  private dashBackoff = 0;
  private gen = 0;
  private msgs: ControllerMessage[] = [];
  private msgSeq = 0;
  private primaryClient: PrimaryClient | null = null;
  private primaryBackoff = 0;

  constructor(private getCfg: () => UrGoConfig) {
    this.st = this.blankStatus();
  }

  private blankStatus(): ConnectionStatus {
    const c = this.getCfg().robot;
    return { host: c.host, rtde: { state: 'disconnected', unsupportedVariables: [] }, dashboard: { state: 'disconnected' }, primary: this.primaryEnabled() ? { state: 'disconnected', port: c.primaryPort } : { state: 'disabled' }, origin: resolveOrigin(c.declaredOrigin, null) };
  }

  start(): void {
    if (this.running) return;
    this.running = true; this.gen++;
    this.st = this.blankStatus(); this.emitStatus();
    this.rtdeLoop(this.gen); this.dashLoop(this.gen);
    if (this.primaryEnabled()) this.primaryLoop(this.gen);
  }

  stop(): void {
    this.running = false; this.gen++;
    this.rtde?.close(); this.rtde = null; this.dashClient?.close(); this.dashClient = null; this.primaryClient?.close(); this.primaryClient = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.st.rtde.state = 'disconnected'; this.st.dashboard.state = 'disconnected'; if (this.st.primary && this.st.primary.state !== 'disabled') this.st.primary.state = 'disconnected'; this.emitStatus();
  }

  restart(): void { this.stop(); this.last = null; this.dash = null; this.msgs = []; this.start(); }

  status(): ConnectionStatus { return this.st; }
  latest(): RtdeSample | null { return this.last; }
  dashboard(): DashboardInfo | null { return this.dash; }
  onSample(cb: (s: RtdeSample) => void) { this.ev.on('sample', cb); return () => this.ev.off('sample', cb); }
  onStatus(cb: (s: ConnectionStatus) => void) { this.ev.on('status', cb); return () => this.ev.off('status', cb); }
  messages(sinceMs?: number): ControllerMessage[] { return sinceMs === undefined ? this.msgs.slice() : this.msgs.filter((m) => m.receivedAt >= sinceMs); }
  onMessage(cb: (m: ControllerMessage) => void) { this.ev.on('message', cb); return () => this.ev.off('message', cb); }
  private primaryEnabled(): boolean { return this.getCfg().robot.primaryPort > 0; }
  private emitStatus() { this.st.origin = resolveOrigin(this.getCfg().robot.declaredOrigin, this.dash); this.ev.emit('status', this.st); }

  private sleep(ms: number, gen: number): Promise<boolean> {
    return new Promise((res) => { const t = setTimeout(() => { this.timers.delete(t); res(this.running && gen === this.gen); }, ms); this.timers.add(t); });
  }
  private nextBackoff(cur: number): number { const c = this.getCfg().robot; return Math.min(c.reconnectMaxMs, cur ? cur * 2 : c.reconnectMinMs); }

  private async rtdeLoop(gen: number): Promise<void> {
    while (this.running && gen === this.gen) {
      const cfg = this.getCfg().robot;
      this.st.rtde.state = 'connecting'; this.emitStatus();
      const client = new RtdeClient(cfg.host, cfg.rtdePort, cfg.connectTimeoutMs);
      this.rtde = client;
      try {
        await client.connect();
        const setup = await client.setupAndStart(CANDIDATE_OUTPUTS.map((v) => v.name), cfg.rtdeFrequencyHz);
        this.rtdeBackoff = 0;
        this.st.rtde = { state: 'connected', protocol: setup.protocol, frequencyHz: cfg.rtdeFrequencyHz, unsupportedVariables: setup.unsupported, controllerVersion: setup.controllerVersion };
        this.emitStatus();
        await new Promise<void>((resolve) => {
          client.on('data', (values) => {
            const ts = typeof values.timestamp === 'number' ? values.timestamp : undefined;
            this.last = { timestamp: ts, receivedAt: Date.now(), values: values as RtdeSample['values'] };
            this.ev.emit('sample', this.last);
          });
          client.on('close', () => resolve());
          client.on('error', () => resolve());
        });
        if (this.running && gen === this.gen) { this.st.rtde = { state: 'error', lastError: 'RTDE connection lost', unsupportedVariables: this.st.rtde.unsupportedVariables }; this.emitStatus(); }
      } catch (e) {
        this.st.rtde = { state: 'error', lastError: e instanceof Error ? e.message : String(e), unsupportedVariables: this.st.rtde.unsupportedVariables };
        this.emitStatus();
      } finally { client.close(); }
      this.rtdeBackoff = this.nextBackoff(this.rtdeBackoff);
      if (!(await this.sleep(this.rtdeBackoff, gen))) return;
    }
  }

  /** Controller messages (errors/warnings/popups/exceptions) from the READ-ONLY primary port. Failure here never affects RTDE/Dashboard. */
  private async primaryLoop(gen: number): Promise<void> {
    while (this.running && gen === this.gen) {
      const cfg = this.getCfg().robot;
      this.st.primary = { state: 'connecting', port: cfg.primaryPort }; this.emitStatus();
      const client = new PrimaryClient(cfg.primaryHost || cfg.host, cfg.primaryPort, cfg.connectTimeoutMs); this.primaryClient = client;
      try {
        await client.connect(); this.primaryBackoff = 0;
        this.st.primary = { state: 'connected', port: cfg.primaryPort }; this.emitStatus();
        let failure: string | undefined;
        await new Promise<void>((resolve) => {
          client.on('message', (m: ParsedMessage, at: number) => {
            const msg: ControllerMessage = { ...m, id: `msg-${at.toString(36)}-${(++this.msgSeq).toString(36)}`, receivedAt: at };
            this.msgs.push(msg); if (this.msgs.length > MAX_MESSAGES) this.msgs.shift();
            this.ev.emit('message', msg);
          });
          client.on('close', () => resolve());
          client.on('error', (e: Error) => { failure = e.message; resolve(); });
        });
        if (this.running && gen === this.gen) { this.st.primary = { state: 'error', lastError: failure ?? 'Primary interface connection lost', port: cfg.primaryPort }; this.emitStatus(); }
      } catch (e) {
        this.st.primary = { state: 'error', lastError: e instanceof Error ? e.message : String(e), port: cfg.primaryPort }; this.emitStatus();
      } finally { client.close(); }
      this.primaryBackoff = this.nextBackoff(this.primaryBackoff);
      if (!(await this.sleep(this.primaryBackoff, gen))) return;
    }
  }

  /** Slow "identity/program" source: Dashboard Server (PolyScope 5) or REST Robot API (PolyScope X). Both are read-only. */
  private async dashLoop(gen: number): Promise<void> {
    while (this.running && gen === this.gen) {
      const cfg = this.getCfg().robot;
      this.st.dashboard = { state: 'connecting' }; this.emitStatus();
      let close = () => {};
      try {
        let collect: () => Promise<DashboardInfo>;
        if (cfg.platform === 'polyscopex') {
          const base = cfg.robotApiUrl || `http://${cfg.host}/universal-robots/robot-api`;
          const api = new RobotApiClient(base, cfg.connectTimeoutMs);
          collect = () => collectRobotApiInfo(api);
        } else {
          const c = new DashboardClient(cfg.host, cfg.dashboardPort, cfg.connectTimeoutMs);
          this.dashClient = c; close = () => c.close();
          await c.connect();
          collect = () => collectDashboardInfo(c);
        }
        this.dash = await collect();
        this.dashBackoff = 0;
        this.st.dashboard = { state: 'connected' }; this.emitStatus();
        while (this.running && gen === this.gen) {
          if (!(await this.sleep(this.getCfg().robot.dashboardPollMs, gen))) break;
          this.dash = await collect(); this.emitStatus();
        }
      } catch (e) {
        this.st.dashboard = { state: 'error', lastError: e instanceof Error ? e.message : String(e) }; this.emitStatus();
      } finally { close(); }
      this.dashBackoff = this.nextBackoff(this.dashBackoff);
      if (!(await this.sleep(this.dashBackoff, gen))) return;
    }
  }
}
