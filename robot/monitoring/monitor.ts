import { EventEmitter } from 'events';
import { RobotConnector } from '../../shared/interfaces/robot';
import { ControllerMessage, RtdeSample, ROBOT_MODE, SAFETY_MODE, RUNTIME_STATE, SAFETY_MODE_PROTECTIVE_STOP, SAFETY_MODES_EMERGENCY, DashboardInfo } from '../../shared/models/robot';
import { UrGoConfig } from '../../shared/configuration/config';

export type RobotEventType = 'protective_stop' | 'emergency_stop' | 'safety_mode_change' | 'robot_mode_change' | 'program_state_change' | 'connection_lost' | 'connection_restored' | 'controller_message';
export interface RobotEvent {
  id: string;
  type: RobotEventType;
  /** Wall-clock ms when UR GO detected the event. */
  detectedAt: number;
  /** Controller timestamp (s) of the triggering sample, if exposed. */
  controllerTime?: number;
  summary: string;
  from?: string; to?: string;
  /** Copy of the monitoring history window leading up to the event (oldest first). */
  evidence: RtdeSample[];
  /** Messages the controller itself published (primary interface) shortly before/after the event. Verbatim controller text, never interpreted by UR GO. */
  messages: ControllerMessage[];
  /** Samples captured shortly AFTER the event (filled asynchronously for protective/emergency stops). */
  after: RtdeSample[];
  dashboard: DashboardInfo | null;
  /** Free-form context captured at detection time (e.g. program name). */
  programName?: string;
  origin: string;
}

/**
 * Monitoring engine: down-samples the RTDE stream into a bounded ring buffer (configurable rate/duration), detects
 * state transitions and records events together with pre-event evidence. Pure observation: no commands are sent.
 */
export class MonitoringEngine extends EventEmitter {
  private buffer: RtdeSample[] = [];
  private lastStored = 0;
  private events: RobotEvent[] = [];
  private prev: { safety?: number; robot?: number; runtime?: number; conn?: boolean } = {};
  private wasLost = false;
  private seq = 0;
  private unsub: Array<() => void> = [];
  private collecting: Array<{ ev: RobotEvent; until: number }> = [];
  private collectingMsgs: Array<{ ev: RobotEvent; until: number }> = [];
  private maxEvents = 200;

  constructor(private connector: RobotConnector, private getCfg: () => UrGoConfig, private now: () => number = Date.now) { super(); }

  start() {
    this.unsub.push(this.connector.onMessage((m) => this.onMessage(m)));
    this.unsub.push(this.connector.onSample((s) => this.onSample(s)));
    this.unsub.push(this.connector.onStatus((st) => {
      const connected = st.rtde.state === 'connected';
      if (this.prev.conn === undefined) { this.prev.conn = connected; return; }
      if (this.prev.conn && !connected) { this.wasLost = true; this.record('connection_lost', 'RTDE connection to the controller was lost'); }
      if (!this.prev.conn && connected && this.wasLost) { this.wasLost = false; this.record('connection_restored', 'RTDE connection restored'); }
      this.prev.conn = connected;
    }));
  }
  stop() { this.unsub.forEach((u) => u()); this.unsub = []; }

  history(seconds?: number): RtdeSample[] {
    if (!seconds) return this.buffer.slice();
    const cut = this.now() - seconds * 1000;
    return this.buffer.filter((s) => s.receivedAt >= cut);
  }
  getEvents(): RobotEvent[] { return this.events.slice(); }
  getEvent(id: string): RobotEvent | undefined { return this.events.find((e) => e.id === id); }
  lastEventOfType(t: RobotEventType): RobotEvent | undefined { for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].type === t) return this.events[i]; return undefined; }

  /** Seconds of controller messages kept with an event (before) and collected after a stop. */
  private static readonly MSG_BEFORE_MS = 15000;
  private static readonly MSG_AFTER_MS = 3000;

  private onMessage(m: ControllerMessage) {
    for (const c of this.collectingMsgs) if (m.receivedAt <= c.until) c.ev.messages.push(m);
    this.collectingMsgs = this.collectingMsgs.filter((c) => m.receivedAt <= c.until);
    const text = (m.text ?? m.title ?? '').slice(0, 200);
    const where = m.sourceName ? ` [${m.sourceName}]` : '';
    if (m.kind === 'runtime_exception') this.record('controller_message', `Controller reported a script runtime exception${m.scriptLine !== undefined ? ` (line ${m.scriptLine})` : ''}: ${text}`, undefined, undefined, undefined, m);
    else if (m.kind === 'error_code' && (m.level === 'warning' || m.level === 'violation' || m.level === 'fault')) this.record('controller_message', `Controller reported ${m.level}${where}: ${text}`, undefined, undefined, undefined, m);
    else if (m.kind === 'popup' && (m.error || m.warning)) this.record('controller_message', `Controller popup ${m.error ? 'error' : 'warning'}: ${(m.title ? m.title + ' - ' : '') + text}`, undefined, undefined, undefined, m);
  }

  private onSample(s: RtdeSample) {
    const cfg = this.getCfg().robot;
    const period = 1000 / cfg.historySampleHz;
    if (s.receivedAt - this.lastStored >= period) {
      this.lastStored = s.receivedAt; this.buffer.push(s);
      const cut = s.receivedAt - cfg.historySeconds * 1000;
      while (this.buffer.length && this.buffer[0].receivedAt < cut) this.buffer.shift();
    }
    for (const c of this.collecting) if (s.receivedAt <= c.until) c.ev.after.push(s);
    this.collecting = this.collecting.filter((c) => s.receivedAt <= c.until);

    const v = s.values;
    const safety = typeof v.safety_mode === 'number' ? v.safety_mode : undefined;
    const robot = typeof v.robot_mode === 'number' ? v.robot_mode : undefined;
    const runtime = typeof v.runtime_state === 'number' ? v.runtime_state : undefined;

    if (safety !== undefined && this.prev.safety !== undefined && safety !== this.prev.safety) {
      const from = SAFETY_MODE[this.prev.safety] ?? String(this.prev.safety); const to = SAFETY_MODE[safety] ?? String(safety);
      if (safety === SAFETY_MODE_PROTECTIVE_STOP) this.record('protective_stop', `Protective stop detected (safety mode ${from} -> ${to})`, from, to, s);
      else if (SAFETY_MODES_EMERGENCY.includes(safety)) this.record('emergency_stop', `Emergency stop state detected (${to})`, from, to, s);
      else this.record('safety_mode_change', `Safety mode changed ${from} -> ${to}`, from, to, s);
    }
    if (robot !== undefined && this.prev.robot !== undefined && robot !== this.prev.robot)
      this.record('robot_mode_change', `Robot mode changed ${ROBOT_MODE[this.prev.robot] ?? this.prev.robot} -> ${ROBOT_MODE[robot] ?? robot}`, ROBOT_MODE[this.prev.robot], ROBOT_MODE[robot], s);
    if (runtime !== undefined && this.prev.runtime !== undefined && runtime !== this.prev.runtime)
      this.record('program_state_change', `Program state changed ${RUNTIME_STATE[this.prev.runtime] ?? this.prev.runtime} -> ${RUNTIME_STATE[runtime] ?? runtime}`, RUNTIME_STATE[this.prev.runtime], RUNTIME_STATE[runtime], s);
    if (safety !== undefined) this.prev.safety = safety;
    if (robot !== undefined) this.prev.robot = robot;
    if (runtime !== undefined) this.prev.runtime = runtime;
  }

  private record(type: RobotEventType, summary: string, from?: string, to?: string, s?: RtdeSample, trigger?: ControllerMessage) {
    const dash = this.connector.dashboard();
    const ev: RobotEvent = {
      id: `evt-${this.now().toString(36)}-${(++this.seq).toString(36)}`, type, detectedAt: this.now(), controllerTime: s?.timestamp, summary, from, to,
      evidence: this.buffer.slice(), after: [], messages: this.connector.messages(this.now() - MonitoringEngine.MSG_BEFORE_MS).filter((m) => m.kind !== 'version'), dashboard: dash ? structuredClone(dash) : null, programName: dash?.loadedProgramName,
      origin: this.connector.status().origin,
    };
    // Include the triggering sample itself if it is not stored yet.
    if (s && (!ev.evidence.length || ev.evidence[ev.evidence.length - 1] !== s)) ev.evidence.push(s);
    this.events.push(ev); if (this.events.length > this.maxEvents) this.events.shift();
    if (trigger && !ev.messages.some((m) => m.id === trigger.id)) ev.messages.push(trigger);
    if (type === 'protective_stop' || type === 'emergency_stop') { this.collecting.push({ ev, until: this.now() + 2000 }); this.collectingMsgs.push({ ev, until: this.now() + MonitoringEngine.MSG_AFTER_MS }); }
    this.emit('event', ev);
  }
}
