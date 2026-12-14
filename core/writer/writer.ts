import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { RobotContext } from '../context/state';
import { AuditLog } from '../security/audit';
import { ProposalStore, Proposal } from '../recommendations/proposals';

/**
 * Guarded "save a NEW file on the controller" mode (contract 2). DEFAULT OFF.
 *
 * The Core never writes to the robot itself: it only hands approved bytes to the URCap, which creates a NEW file (never overwrites,
 * renames, moves or deletes) and reports back. Nothing here talks to the robot connector except READING the live context.
 * Hard limits (not configurable): two independent consents (this write mode + the URCap's local switch), a verified backup, a validated
 * and approved proposal, live preconditions at delivery, 30-minute queue expiry, safety-element guard re-run at delivery, audit.
 */
export const ENABLE_PHRASE = 'I ALLOW UR GO TO SAVE NEW FILES ON THE ROBOT';
export const QUEUE_TTL_MS = 30 * 60 * 1000;
export const HISTORY_MAX = 50;
/** The ONLY environment variable the writer reads. It can force write mode OFF; nothing can turn it on from the environment. */
export const ENV_DISABLE = 'UR_GO_WRITE_DISABLE';

export type QueueStatus = 'queued' | 'delivered' | 'written' | 'failed' | 'expired';
export interface QueueItem {
  id: string; proposalId: string; name: string; kind: string; fileKind: string; sha256: string; bytes: number;
  backupId: string; sourcePath: string; approvedBy: string; approvedAt: string;
  status: QueueStatus; createdAt: string; expiresAt: string; deliveredAt?: string; finishedAt?: string;
  result?: { ok: boolean; path?: string; sha256?: string; error?: string };
}
interface PersistedState { enabled: boolean; enabledBy: string | null; enabledAt: string | null; queue: QueueItem[]; history: QueueItem[] }

export interface LiveFacts { rtde: string; dataOrigin: string; protectiveStop: boolean | null; emergencyStop: boolean | null; safetyMode: string | null; programState: string | null }
export function liveFacts(ctx: RobotContext): LiveFacts {
  const v = (k: string) => ctx.robot[k]?.value;
  return { rtde: ctx.connection.rtde.state, dataOrigin: ctx.dataOrigin, protectiveStop: v('protectiveStop') as boolean | null, emergencyStop: v('emergencyStop') as boolean | null, safetyMode: (v('safetyMode') as string | null) ?? null, programState: (v('programRuntimeState') as string | null) ?? null };
}

/** Live preconditions, each checked independently. Unknown values block (null is never treated as "fine"). */
export function liveReasons(f: LiveFacts, allowSimulated: boolean): string[] {
  const r: string[] = [];
  if (f.rtde !== 'connected') r.push(`robot RTDE not connected (${f.rtde})`);
  if (f.dataOrigin === 'simulated' && !allowSimulated) r.push('data origin is SIMULATED, not a live robot');
  if (f.protectiveStop !== false) r.push(f.protectiveStop === true ? 'protective stop active' : 'protective stop state unknown');
  if (f.emergencyStop !== false) r.push(f.emergencyStop === true ? 'emergency stop active' : 'emergency stop state unknown');
  if (f.safetyMode !== 'NORMAL') r.push(`safety mode is ${f.safetyMode ?? 'unknown'} (must be NORMAL)`);
  if (f.programState === null) r.push('program state unknown');
  else if (f.programState === 'PLAYING' || f.programState === 'RESUMING') r.push(`a program is running (${f.programState})`);
  return r;
}

export interface WriterDeps {
  dataDir: string; audit: AuditLog; proposals: ProposalStore;
  context: () => RobotContext;
  /** Full re-check of a correction proposal (backup verify + validators + safety guard). */
  recheck: (p: Proposal) => { reasons: string[]; bytes: Buffer | null };
  /** Test-only: lets the mock controller (dataOrigin "simulated") count as live. Not reachable through the API, config or environment. */
  allowSimulated?: boolean;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export class WriteController {
  private st: PersistedState;
  private file: string;
  private agent: { seenAt: string | null; localEnabled: boolean } = { seenAt: null, localEnabled: false };
  private now: () => number;
  readonly allowSimulated: boolean;

  constructor(private d: WriterDeps) {
    this.file = path.join(path.resolve(d.dataDir), 'write-mode.json'); this.now = d.now ?? Date.now; this.allowSimulated = d.allowSimulated === true;
    this.st = this.load();
    if (this.envDisabled() && (this.st.enabled || this.st.queue.length)) { this.st.enabled = false; this.clearQueue('write mode disabled by ' + ENV_DISABLE); this.save(); d.audit.write('system', 'write.disable', 'ok', { by: ENV_DISABLE }); }
  }

  private envDisabled(): boolean { const v = (this.d.env ?? process.env)[ENV_DISABLE]; return v !== undefined && v !== '' && !/^(0|false|no|off)$/i.test(v); }
  private load(): PersistedState {
    const empty: PersistedState = { enabled: false, enabledBy: null, enabledAt: null, queue: [], history: [] };
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!j || typeof j !== 'object') return empty;
      const okItem = (x: any): x is QueueItem => x && typeof x.id === 'string' && /^q_[0-9a-f]{10}$/.test(x.id) && typeof x.proposalId === 'string' && typeof x.sha256 === 'string' && typeof x.status === 'string';
      const enabled = j.enabled === true && typeof j.enabledBy === 'string' && j.enabledBy.trim().length >= 2 && typeof j.enabledAt === 'string';
      return { enabled, enabledBy: enabled ? j.enabledBy : null, enabledAt: enabled ? j.enabledAt : null, queue: Array.isArray(j.queue) ? j.queue.filter(okItem) : [], history: Array.isArray(j.history) ? j.history.filter(okItem).slice(-HISTORY_MAX) : [] };
    } catch { return empty; }
  }
  private save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp-' + crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(tmp, JSON.stringify(this.st, null, 2), { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  private iso(t = this.now()) { return new Date(t).toISOString(); }
  private finish(it: QueueItem, status: QueueStatus, error?: string) {
    it.status = status; it.finishedAt = this.iso(); if (error && !it.result) it.result = { ok: false, error };
    this.st.queue = this.st.queue.filter((x) => x !== it); this.st.history.push(it); if (this.st.history.length > HISTORY_MAX) this.st.history = this.st.history.slice(-HISTORY_MAX);
  }
  private clearQueue(reason: string) { for (const it of [...this.st.queue]) this.finish(it, 'expired', reason); }
  private sweep() {
    let changed = false;
    for (const it of [...this.st.queue]) if (Date.parse(it.expiresAt) <= this.now()) { this.finish(it, 'expired', 'expired (30 min) before it was written'); this.d.audit.write('system', 'write.expire', 'ok', { id: it.id, proposalId: it.proposalId }); changed = true; }
    if (changed) this.save();
  }

  get enabled(): boolean { return this.st.enabled && !this.envDisabled(); }

  /** Static (non-live) reason, or null. */
  private staticBlock(): string | null {
    if (this.envDisabled()) return `write mode is forced off by ${ENV_DISABLE}`;
    if (!this.st.enabled) return 'write mode is off (enable it in UR GO first)';
    return null;
  }
  /** All live preconditions for delivery, including the URCap's local switch. */
  blockReasons(localEnabled: boolean): string[] {
    const s = this.staticBlock(); const r: string[] = s ? [s] : [];
    if (!localEnabled) r.push('the URCap switch "Allow UR GO to save NEW files on this controller" is off');
    let facts: LiveFacts;
    try { facts = liveFacts(this.d.context()); } catch { r.push('robot state unavailable'); return r; }
    r.push(...liveReasons(facts, this.allowSimulated));
    return r;
  }

  status() {
    this.sweep();
    const reasons = this.blockReasons(this.agent.localEnabled);
    const view = (x: QueueItem) => ({ id: x.id, name: x.name, kind: x.kind, status: x.status, proposalId: x.proposalId, createdAt: x.createdAt, expiresAt: x.expiresAt, sha256: x.sha256, bytes: x.bytes, ...(x.deliveredAt ? { deliveredAt: x.deliveredAt } : {}), ...(x.finishedAt ? { finishedAt: x.finishedAt } : {}), ...(x.result ? { result: x.result } : {}) });
    return {
      enabled: this.enabled, enabledBy: this.enabled ? this.st.enabledBy : null, enabledAt: this.enabled ? this.st.enabledAt : null,
      blocked: reasons.length ? reasons.join('; ') : null, allowSimulated: this.allowSimulated,
      urcapAgent: { seenAt: this.agent.seenAt, localEnabled: this.agent.localEnabled },
      queue: this.st.queue.map(view), history: this.st.history.slice(-HISTORY_MAX).reverse().map(view),
    };
  }

  enable(approver: unknown, confirmation: unknown, actor = 'api'): { ok: true } | { ok: false; status: number; error: string } {
    const by = typeof approver === 'string' ? approver.replace(/[\u0000-\u001F\u007F]/g, ' ').trim() : '';
    const deny = (status: number, error: string) => { this.d.audit.write(by || actor, 'write.enable', 'denied', { reason: error }); return { ok: false as const, status, error }; };
    if (this.envDisabled()) return deny(409, `write mode is forced off by ${ENV_DISABLE} and cannot be enabled`);
    if (by.length < 2 || by.length > 80) return deny(400, 'approver name required (2-80 characters)');
    if (confirmation !== ENABLE_PHRASE) return deny(400, `confirmation must be exactly "${ENABLE_PHRASE}"`);
    this.st.enabled = true; this.st.enabledBy = by; this.st.enabledAt = this.iso(); this.save();
    this.d.audit.write(by, 'write.enable', 'ok', {});
    return { ok: true };
  }

  disable(actor = 'api') {
    const n = this.st.queue.length;
    this.st.enabled = false; this.st.enabledBy = null; this.st.enabledAt = null; this.clearQueue('write mode disabled'); this.save();
    this.d.audit.write(actor, 'write.disable', 'ok', { clearedQueue: n });
  }

  /** Static preconditions only (live ones are checked at delivery). */
  queue(proposalId: unknown, actor = 'api'): { ok: true; id: string } | { ok: false; error: string; reasons: string[] } {
    this.sweep();
    const reasons: string[] = []; const pid = typeof proposalId === 'string' ? proposalId : '';
    const s = this.staticBlock(); if (s) reasons.push(s);
    const p = /^p_[0-9a-f]{10}$/.test(pid) ? this.d.proposals.get(pid) : undefined;
    if (!p) reasons.push('correction proposal not found');
    else {
      if (!p.backupId) reasons.push('not a correction proposal');
      if (p.status !== 'approved' && p.status !== 'exported') reasons.push(`proposal is ${p.status}, not approved`);
      const appr = p.approvals.filter((a) => a.note !== 'rejected');
      if (!appr.length) reasons.push('proposal has no approval');
      if (this.st.queue.some((q) => q.proposalId === pid)) reasons.push('this proposal is already queued');
      if (this.st.history.some((q) => q.proposalId === pid && q.status === 'written')) reasons.push('this proposal was already written to the robot');
      if (p.backupId) reasons.push(...this.d.recheck(p).reasons);
    }
    if (reasons.length) { this.d.audit.write(actor, 'write.queue', 'denied', { proposalId: pid.slice(0, 40), reasons }); return { ok: false, error: 'cannot queue this proposal', reasons }; }
    const pp = p as Proposal; const a = pp.approvals.filter((x) => x.note !== 'rejected').pop()!;
    const t = this.now();
    const it: QueueItem = { id: 'q_' + crypto.randomBytes(5).toString('hex'), proposalId: pp.id, name: pp.targetName as string, kind: pp.kind as string, fileKind: pp.fileKind as string, sha256: pp.proposedSha256, bytes: pp.proposedBytes ?? 0,
      backupId: pp.backupId as string, sourcePath: pp.sourcePath as string, approvedBy: a.by, approvedAt: a.at, status: 'queued', createdAt: this.iso(t), expiresAt: this.iso(t + QUEUE_TTL_MS) };
    this.st.queue.push(it); this.save();
    this.d.audit.write(actor, 'write.queue', 'ok', { id: it.id, proposalId: it.proposalId, name: it.name, sha256: it.sha256 });
    return { ok: true, id: it.id };
  }

  /** Polled by the URCap. Records its presence + local switch; returns items only when EVERY live precondition holds. */
  pending(localEnabled: boolean, actor = 'urcap') {
    this.agent = { seenAt: this.iso(), localEnabled };
    this.sweep();
    const reasons = this.blockReasons(localEnabled);
    if (reasons.length) return { items: [], blocked: reasons.join('; ') };
    const items: Array<Record<string, unknown>> = []; let changed = false;
    for (const it of [...this.st.queue]) {
      if (it.status !== 'queued') continue;
      const p = this.d.proposals.get(it.proposalId);
      const r = p ? this.d.recheck(p) : { reasons: ['proposal not found'], bytes: null };
      if (p && p.proposedSha256 !== it.sha256) r.reasons.push('proposal sha256 changed after queueing');
      if (p && p.status !== 'approved' && p.status !== 'exported') r.reasons.push(`proposal is ${p.status}`);
      if (r.reasons.length || !r.bytes) {
        this.finish(it, 'failed', 'refused at delivery: ' + r.reasons.join('; ').slice(0, 400)); changed = true;
        this.d.audit.write('system', 'write.deliver', 'denied', { id: it.id, proposalId: it.proposalId, reasons: r.reasons });
        continue;
      }
      it.status = 'delivered'; it.deliveredAt = this.iso(); changed = true;
      items.push({ id: it.id, kind: it.kind, name: it.name, sha256: it.sha256, bytes: r.bytes.length, contentBase64: r.bytes.toString('base64'), proposalId: it.proposalId, approvedBy: it.approvedBy, approvedAt: it.approvedAt, expiresAt: it.expiresAt });
      this.d.audit.write(actor, 'write.deliver', 'ok', { id: it.id, proposalId: it.proposalId, name: it.name, sha256: it.sha256 });
    }
    if (changed) this.save();
    return { items, blocked: null };
  }

  result(body: unknown, actor = 'urcap'): { ok: true } | { ok: false; status: number; error: string } {
    const b = (body ?? {}) as Record<string, unknown>;
    const id = typeof b.id === 'string' ? b.id : '';
    const it = this.st.queue.find((x) => x.id === id);
    if (!it) { this.d.audit.write(actor, 'write.result', 'denied', { id: id.slice(0, 40), reason: 'unknown or finished item' }); return { ok: false, status: 404, error: 'queue item not found (unknown, expired or already finished)' }; }
    if (it.status !== 'delivered') { this.d.audit.write(actor, 'write.result', 'denied', { id, reason: 'not delivered' }); return { ok: false, status: 409, error: 'item was not delivered' }; }
    if (typeof b.ok !== 'boolean') return { ok: false, status: 400, error: 'ok must be a boolean' };
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, n) : undefined);
    const reported = { ok: b.ok, path: str(b.path, 300), sha256: str(b.sha256, 64), error: str(b.error, 400) };
    if (b.ok && reported.sha256 !== it.sha256) {
      it.result = { ...reported, ok: false, error: `sha256 reported by the URCap (${reported.sha256 ?? 'none'}) does not match the approved file (${it.sha256})` };
      this.finish(it, 'failed'); this.save();
      this.d.audit.write(actor, 'write.result', 'error', { id, proposalId: it.proposalId, reason: 'sha256 mismatch', reported: reported.sha256, expected: it.sha256, path: reported.path });
      return { ok: true };
    }
    it.result = reported; this.finish(it, b.ok ? 'written' : 'failed'); this.save();
    this.d.audit.write(actor, 'write.result', b.ok ? 'ok' : 'error', { id, proposalId: it.proposalId, name: it.name, path: reported.path, sha256: reported.sha256, error: reported.error });
    return { ok: true };
  }
}
