import * as crypto from 'crypto';
import { BackupStore, BackupError, BACKUP_ID_RE, fileNameProblem } from '../backup/store';
import { ProposalStore, Proposal, applyPhrase } from '../recommendations/proposals';
import { AuditLog } from '../security/audit';
import { ChatMessage, ChatOptions, ChatChunk } from '../../shared/interfaces/ai';
import { fileKindOf, kindOf, decodeFileBytes, encodeFileText, validateCorrection, correctedName, AI_LABEL, MANUAL_LABEL, Check, CorrectionFileKind } from './validate';
import { buildCorrectionPrompt, parseCorrectionOutput } from './ai';

/**
 * AI / manual correction of a file taken from a VERIFIED backup (contract 2). Produces a proposal for a NEW file; it never talks to the
 * robot. Delivery to the controller is a separate, opt-in, human-approved step (core/writer).
 */
export const MAX_GOAL = 500;
export const MAX_AI_CHARS = 120_000;

export class CorrectionError extends Error { constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); } }

export interface CorrectionDeps {
  backups: BackupStore; proposals: ProposalStore; audit: AuditLog;
  maxTextBytes: () => number;
  ai: { resolveModel: () => Promise<string | null>; chatStream: (m: ChatMessage[], o: ChatOptions) => AsyncGenerator<ChatChunk>; settings: () => { temperature: number; numCtx: number; requestTimeoutMs: number } };
  now?: () => Date;
}

/** The AI declined to change the file or asked a question: a valid result, nothing is stored. */
export interface DecisionResult { decision: 'no-change' | 'needs-clarification'; question: string; proposalId: null; rejected: false; checks: Check[]; warnings: string[] }

export interface ProposeResult {
  decision: 'proposed'; proposalId: string; name: string; kind: 'program' | 'installation'; fileKind: CorrectionFileKind; origin: 'ai' | 'manual';
  diff: string; sha256: string; bytes: number; checks: Check[]; warnings: string[]; rationale: string; rejected: false; confirmation: string;
}

export class CorrectionService {
  constructor(private d: CorrectionDeps) {}

  /** Loads + re-verifies the original from the backup (whole backup verify, then the file's own sha256). */
  loadOriginal(backupId: string, file: string): { data: Buffer; sha256: string; text: string; gzipped: boolean; fileKind: CorrectionFileKind } {
    if (!BACKUP_ID_RE.test(backupId)) throw new CorrectionError(400, 'invalid backup id');
    if (!file.startsWith('robot-files/') || fileNameProblem(file.slice(12)) !== null) throw new CorrectionError(400, 'file must be "robot-files/<name>" with a valid name');
    const fk = fileKindOf(file); if (!fk) throw new CorrectionError(400, 'only .urp, .urpx, .installation, .script and .urscript files can be corrected');
    let v; try { v = this.d.backups.verify(backupId); } catch (e) { if (e instanceof BackupError) throw new CorrectionError(e.status, e.message); throw e; }
    if (!v.ok) throw new CorrectionError(409, 'the backup failed verification; nothing can be proposed from it', { problems: v.problems });
    let r; try { r = this.d.backups.readVerified(backupId, file); } catch (e) { if (e instanceof BackupError) throw new CorrectionError(e.status, e.message); throw e; }
    const dec = decodeFileBytes(r.data); if (!dec) throw new CorrectionError(422, 'the file is not UTF-8 text (or gzip-compressed text) and cannot be corrected');
    return { data: r.data, sha256: r.entry.sha256, text: dec.text, gzipped: dec.gzipped, fileKind: fk };
  }

  async propose(body: unknown, actor = 'api'): Promise<ProposeResult | DecisionResult> {
    const b = (body ?? {}) as Record<string, unknown>;
    const deny = (status: number, error: string, extra: Record<string, unknown> = {}) => { this.d.audit.write(actor, 'correct.propose', 'denied', { reason: error.slice(0, 200), backupId: String(b.backupId ?? '').slice(0, 40), file: String(b.file ?? '').slice(0, 140) }); return new CorrectionError(status, error, extra); };
    if (typeof b.backupId !== 'string' || typeof b.file !== 'string') throw deny(400, 'backupId and file are required');
    const mode = b.mode === undefined ? 'ai' : b.mode; if (mode !== 'ai' && mode !== 'manual') throw deny(400, 'mode must be "ai" or "manual"');
    if (b.goal !== undefined && typeof b.goal !== 'string') throw deny(400, 'goal must be a string');
    const goal = String(b.goal ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
    if (goal.length > MAX_GOAL) throw deny(400, `goal longer than ${MAX_GOAL} characters`);
    if (mode === 'manual' && typeof b.manualText !== 'string') throw deny(400, 'manualText is required for mode "manual"');
    if (mode === 'manual' && Buffer.byteLength(b.manualText as string) > this.d.maxTextBytes()) throw deny(413, `manualText larger than ${this.d.maxTextBytes()} bytes`);
    let orig; try { orig = this.loadOriginal(b.backupId, b.file); } catch (e) { if (e instanceof CorrectionError) throw deny(e.status, e.message, e.body); throw e; }

    let proposed: string; let rationale = ''; let model: string | undefined;
    if (mode === 'manual') proposed = b.manualText as string;
    else {
      if (orig.text.length > MAX_AI_CHARS) throw deny(413, `file too large for AI correction (${orig.text.length} > ${MAX_AI_CHARS} characters); use mode "manual"`);
      const m = await this.d.ai.resolveModel().catch((e: Error) => { throw deny(503, 'local AI unavailable: ' + e.message.slice(0, 200)); });
      if (!m) throw deny(503, 'no local AI model available');
      model = m;
      const pr = buildCorrectionPrompt(orig.fileKind, b.file.slice(12), orig.text, goal);
      const st = this.d.ai.settings();
      const numCtx = Math.min(65536, Math.max(st.numCtx, Math.ceil((pr.messages[0].content.length + orig.text.length * 2.2) / 3) + 1024));
      let out = '';
      try { for await (const ch of this.d.ai.chatStream(pr.messages, { model: m, temperature: Math.min(st.temperature, 0.2), numCtx, think: false })) if (ch.content) out += ch.content; }
      catch (e) { throw deny(502, 'local AI request failed: ' + (e as Error).message.slice(0, 200)); }
      const parsed = parseCorrectionOutput(out, pr.nonce, orig.text);
      if (!parsed) throw deny(422, 'the AI answer is not in the required format (no complete file between the markers); nothing was proposed', { checks: [{ id: 'format', ok: false, detail: 'AI output markers missing' }] });
      if (parsed.kind === 'decision') {
        this.d.audit.write(actor, 'correct.propose', 'ok', { decision: parsed.decision, backupId: b.backupId, file: b.file, model });
        return { decision: parsed.decision, question: parsed.question, proposalId: null, rejected: false, checks: [], warnings: [parsed.decision === 'needs-clarification' ? 'The AI needs more information before proposing a change. Nothing was created.' : 'The AI proposes no change. Nothing was created.'] };
      }
      proposed = parsed.text; rationale = parsed.rationale;
    }

    const name = correctedName(b.file.slice(12), (this.d.now ?? (() => new Date()))());
    const v = validateCorrection(orig.fileKind, orig.text, proposed, { a: b.file.slice(12), b: name });
    if (!v.ok) {
      this.d.audit.write(actor, 'correct.propose', 'denied', { reason: 'validators', mode, backupId: b.backupId, file: b.file, failed: v.checks.filter((c) => !c.ok).map((c) => c.id), guardTouched: v.guard.touched.length });
      throw new CorrectionError(422, v.checks.some((c) => c.id === 'safety-guard' && !c.ok) ? 'rejected: the change touches safety-related settings, which UR GO never modifies' : 'rejected by the validators', { checks: v.checks, rejected: true, rationale });
    }
    const bytes = encodeFileText(proposed, orig.gzipped);
    const warnings = [mode === 'ai' ? AI_LABEL : MANUAL_LABEL,
      'Only a NEW file is created; the original stays unchanged on the robot and in the backup. Load the new file manually from the pendant.'];
    if (orig.gzipped) warnings.push('The new file is gzip-compressed like the original.');
    if (rationale) warnings.push('The rationale was written by the AI and may be wrong: check every line of the diff.');
    const p = this.d.proposals.createCorrection({ kind: kindOf(orig.fileKind), backupId: b.backupId, sourcePath: b.file, targetName: name, fileKind: orig.fileKind, origin: mode, goal, model, rationale,
      checks: v.checks, warnings, originalSha256: orig.sha256, originalText: orig.text, proposedText: proposed, proposedBytes: bytes, gzipped: orig.gzipped, diff: v.diff as string, changedLines: v.changed });
    this.d.audit.write(actor, 'correct.propose', 'ok', { id: p.id, mode, backupId: b.backupId, file: b.file, name, sha256: p.proposedSha256, bytes: bytes.length, changedLines: v.changed, model });
    return { decision: 'proposed', proposalId: p.id, name, kind: p.kind!, fileKind: orig.fileKind, origin: mode, diff: p.diff, sha256: p.proposedSha256, bytes: bytes.length, checks: v.checks, warnings, rationale, rejected: false, confirmation: applyPhrase(p) };
  }

  /**
   * Full re-check of a stored correction proposal against its backup (used when queueing and again at delivery):
   * backup verifies, file still there with the same sha256, stored bytes match the proposal sha256 and decode to the reviewed text,
   * and every validator + the safety-element guard pass again. Returns the reasons it fails (empty = ok) and the bytes.
   */
  recheck(p: Proposal): { reasons: string[]; bytes: Buffer | null } {
    const reasons: string[] = [];
    if (!p.backupId || !p.sourcePath || !p.fileKind) return { reasons: ['not a correction proposal'], bytes: null };
    let orig;
    try { orig = this.loadOriginal(p.backupId, p.sourcePath); } catch (e) { return { reasons: [`backup: ${(e as Error).message}`], bytes: null }; }
    if (orig.sha256 !== p.originalSha256) reasons.push('the file in the backup is not the one the proposal was made from');
    const bytes = this.d.proposals.proposedBytes(p.id);
    if (!bytes) reasons.push('proposed bytes are missing or do not match the approved sha256');
    else { const dec = decodeFileBytes(bytes); if (!dec || dec.text !== p.proposedText) reasons.push('proposed bytes do not match the reviewed text'); }
    const v = validateCorrection(orig.fileKind, orig.text, p.proposedText);
    for (const c of v.checks) if (!c.ok) reasons.push(`${c.id}: ${c.detail}`);
    return { reasons, bytes: reasons.length ? null : bytes };
  }
}

export const sha256Hex = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
