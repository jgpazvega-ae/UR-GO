import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { Recommendation, THRESHOLDS } from './optimizer';
import { parseURScript, MotionStmt } from '../../robot/program/urscript';
import type { Check, CorrectionFileKind, CorrectionKind } from '../correction/validate';

export type ProposalStatus = 'proposed' | 'approved' | 'rejected' | 'exported';
export interface Proposal {
  id: string; createdAt: string; status: ProposalStatus; programName: string;
  recommendationIds: string[]; originalSha256: string; proposedSha256: string;
  originalText: string; proposedText: string; diff: string; changedLines: number;
  rollback: string;
  approvals: Array<{ by: string; at: string; note?: string }>;
  exportedTo?: string;
  // ---- correction proposals (contract 2): a NEW file derived from a file in a verified backup. Absent on optimizer proposals. ----
  kind?: CorrectionKind; backupId?: string; sourcePath?: string; targetName?: string; fileKind?: CorrectionFileKind;
  origin?: 'ai' | 'manual'; goal?: string; model?: string; rationale?: string; checks?: Check[]; warnings?: string[];
  gzipped?: boolean; proposedBytes?: number;
}

export interface CorrectionInput {
  kind: CorrectionKind; backupId: string; sourcePath: string; targetName: string; fileKind: CorrectionFileKind; origin: 'ai' | 'manual';
  goal: string; model?: string; rationale: string; checks: Check[]; warnings: string[];
  originalSha256: string; originalText: string; proposedText: string; proposedBytes: Buffer; gzipped: boolean; diff: string; changedLines: number;
}
const isCorrection = (p: Proposal) => typeof p.backupId === 'string';
/** Typed confirmation for a correction proposal: `APPLY <first 8 hex chars of the sha256 of the bytes that would be written>`. */
export const applyPhrase = (p: Pick<Proposal, 'proposedSha256'>) => `APPLY ${p.proposedSha256.slice(0, 8)}`;

function splitTopLevel(a: string): string[] { const out: string[] = []; let d = 0, cur = ''; for (const ch of a) { if ('[('.includes(ch)) d++; if ('])'.includes(ch)) d--; if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; }

export const sha256 = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/** Mechanical, text-level patch generator for the two safe transformations. Returns the new text and the lines changed. */
export function applyPatches(text: string, recs: Recommendation[]): { text: string; changed: number[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const changed: number[] = [];
  const removals = new Set<number>();
  for (const r of recs) {
    if (r.autoPatch === 'add_blend') {
      for (const ln of r.lines) {
        const raw = lines[ln - 1]; if (raw === undefined) continue;
        const m = /^(\s*)(movel|movej)\((.*?)\)(\s*(?:#.*)?)$/.exec(raw);
        if (!m || /(^|[ ,(])r\s*=/.test(m[3])) continue;
        // positional radius already present (5th argument) or nested parentheses: do not touch, a wrong patch is worse than none
        if (splitTopLevel(m[3]).length >= 5 || /[()]/.test(m[3].replace(/p?\[[^\]]*\]/g, ''))) continue;
        lines[ln - 1] = `${m[1]}${m[2]}(${m[3]}, r=${THRESHOLDS.defaultBlend})${m[4]}`; changed.push(ln);
      }
    } else if (r.autoPatch === 'remove_duplicate') for (const ln of r.lines) removals.add(ln);
  }
  const out: string[] = [];
  lines.forEach((l, i) => { if (removals.has(i + 1)) { changed.push(i + 1); out.push(`${l.match(/^\s*/)?.[0] ?? ''}# UR GO (proposal): removed duplicate -> ${l.trim()}`); } else out.push(l); });
  return { text: out.join('\n'), changed: [...new Set(changed)].sort((a, b) => a - b) };
}

export function unifiedDiff(a: string, b: string, nameA = 'original', nameB = 'proposed'): string {
  const A = a.split('\n'), B = b.split('\n');
  // LCS DP; programs are small enough (cap to protect memory).
  if (A.length * B.length > 4_000_000) return '(diff omitted: program too large)';
  const dp: number[][] = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = [`--- ${nameA}`, `+++ ${nameB}`]; let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) { i++; j++; }
    else if (j < B.length && (i === A.length || dp[i][j + 1] >= dp[i + 1][j])) { out.push(`@@ proposed line ${j + 1}`, `+${B[j]}`); j++; }
    else { out.push(`@@ original line ${i + 1}`, `-${A[i]}`); i++; }
  }
  return out.join('\n');
}

export class ProposalStore {
  private items = new Map<string, Proposal>();
  private bytes = new Map<string, Buffer>();
  private workDir: string | null;
  constructor(private dir: string | null, opts: { workDir?: string } = {}) { this.workDir = opts.workDir ?? null; if (dir) { fs.mkdirSync(dir, { recursive: true }); this.load(); } }
  private load() { try { for (const f of fs.readdirSync(this.dir as string)) { const p = path.join(this.dir as string, f, 'proposal.json'); if (fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')) as Proposal; this.items.set(j.id, j); } } } catch { /* ignore */ } }
  private persist(p: Proposal) {
    if (!this.dir) return; const d = path.join(this.dir, p.id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'proposal.json'), JSON.stringify(p, null, 2));
    // correction proposals: the original stays in the immutable backup; the exact bytes to deliver are kept next to the proposal
    if (!isCorrection(p)) fs.writeFileSync(path.join(d, 'ORIGINAL_BACKUP.script'), p.originalText);
    else if (this.bytes.has(p.id) && !fs.existsSync(path.join(d, 'PROPOSED.bin'))) fs.writeFileSync(path.join(d, 'PROPOSED.bin'), this.bytes.get(p.id) as Buffer, { mode: 0o444 });
  }

  /** Stores a correction proposal that already PASSED every validator (rejected proposals are never stored). */
  createCorrection(c: CorrectionInput): Proposal {
    const id = 'p_' + crypto.randomBytes(5).toString('hex');
    const sha = crypto.createHash('sha256').update(c.proposedBytes).digest('hex');
    const rollback = [`# Rollback for ${id}`, '', `Source: ${c.sourcePath} in backup ${c.backupId}`, `Original SHA-256: ${c.originalSha256}`, `New file: ${c.targetName} (SHA-256 ${sha})`, '',
      '1. UR GO never overwrites, renames, moves or deletes a file on the controller. The original file is untouched.',
      `2. A verified copy of the original is in the immutable backup ${c.backupId}.`,
      '3. To roll back: keep using (or reload from the pendant) the original program/installation. The new file can be deleted by you from the pendant file manager.',
      '4. Before running the new file: review the diff, test in simulation (URSim) and then at reduced speed with a person ready at the emergency stop.'].join('\n');
    const p: Proposal = { id, createdAt: new Date().toISOString(), status: 'proposed', programName: c.sourcePath.replace(/^robot-files\//, ''), recommendationIds: [],
      originalSha256: c.originalSha256, proposedSha256: sha, originalText: c.originalText, proposedText: c.proposedText, diff: c.diff, changedLines: c.changedLines, rollback, approvals: [],
      kind: c.kind, backupId: c.backupId, sourcePath: c.sourcePath, targetName: c.targetName, fileKind: c.fileKind, origin: c.origin, goal: c.goal, model: c.model,
      rationale: c.rationale, checks: c.checks, warnings: c.warnings, gzipped: c.gzipped, proposedBytes: c.proposedBytes.length };
    this.items.set(id, p); this.bytes.set(id, Buffer.from(c.proposedBytes)); this.persist(p); return p;
  }

  /** Exact bytes of a correction proposal, re-checked against its sha256 (null if missing or altered). */
  proposedBytes(id: string): Buffer | null {
    const p = this.items.get(id); if (!p || !isCorrection(p)) return null;
    let b = this.bytes.get(id) ?? null;
    if (!b && this.dir) { try { b = fs.readFileSync(path.join(this.dir, id, 'PROPOSED.bin')); } catch { b = null; } }
    if (!b || crypto.createHash('sha256').update(b).digest('hex') !== p.proposedSha256) return null;
    return b;
  }

  create(programName: string, originalText: string, recs: Recommendation[]): Proposal {
    const patched = applyPatches(originalText, recs);
    const id = 'prop-' + crypto.randomBytes(4).toString('hex');
    const rollback = [`# Rollback for ${id}`, '', `Program: ${programName}`, `Original SHA-256: ${sha256(originalText)}`, '',
      '1. UR GO NEVER changed anything on the controller. The original program is untouched unless YOU load a modified one.',
      '2. A byte-exact backup of the original text is stored as ORIGINAL_BACKUP.script next to this proposal.',
      '3. To roll back: reload the original program (or ORIGINAL_BACKUP.script) in PolyScope and verify its SHA-256 matches the value above.',
      '4. After any change, re-validate in simulation / at reduced speed with a person ready at the emergency stop.'].join('\n');
    const p: Proposal = { id, createdAt: new Date().toISOString(), status: 'proposed', programName, recommendationIds: recs.map((r) => r.id), originalSha256: sha256(originalText), proposedSha256: sha256(patched.text), originalText, proposedText: patched.text, diff: unifiedDiff(originalText, patched.text), changedLines: patched.changed.length, rollback, approvals: [] };
    this.items.set(id, p); this.persist(p); return p;
  }
  list(): Proposal[] { return [...this.items.values()]; }
  get(id: string): Proposal | undefined { return this.items.get(id); }

  /** Approval requires the exact confirmation phrase typed by a human: "APPROVE <id>". */
  approve(id: string, by: string, confirmation: string, note?: string): { ok: true; proposal: Proposal } | { ok: false; error: string } {
    const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' };
    if (p.status !== 'proposed') return { ok: false, error: `proposal is ${p.status}` };
    if (!by || by.trim().length < 2) return { ok: false, error: 'approver name required' };
    if (isCorrection(p)) { if (confirmation !== applyPhrase(p)) return { ok: false, error: `confirmation must be exactly "${applyPhrase(p)}"` }; }
    else if (confirmation !== `APPROVE ${id}`) return { ok: false, error: `confirmation must be exactly "APPROVE ${id}"` };
    if (p.changedLines === 0) return { ok: false, error: 'proposal contains no changes' };
    p.status = 'approved'; p.approvals.push({ by: by.trim().slice(0, 80), at: new Date().toISOString(), note: note?.slice(0, 300) }); this.persist(p); return { ok: true, proposal: p };
  }
  reject(id: string, by: string): { ok: boolean; error?: string } { const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' }; if (p.status === 'exported') return { ok: false, error: 'already exported' }; p.status = 'rejected'; p.approvals.push({ by, at: new Date().toISOString(), note: 'rejected' }); this.persist(p); return { ok: true }; }

  /** Writes the approved proposed script + rollback doc to disk. It NEVER transfers anything to the controller. */
  export(id: string): { ok: true; dir: string; files: string[] } | { ok: false; error: string } {
    const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' };
    if (p.status !== 'approved' && p.status !== 'exported') return { ok: false, error: 'only approved proposals can be exported' };
    if (!this.dir) return { ok: false, error: 'no data directory configured' };
    if (isCorrection(p)) return this.exportCorrection(p);
    const d = path.join(this.dir, id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'PROPOSED.script'), p.proposedText); fs.writeFileSync(path.join(d, 'CHANGES.diff'), p.diff); fs.writeFileSync(path.join(d, 'ROLLBACK.md'), p.rollback);
    p.status = 'exported'; p.exportedTo = d; this.persist(p);
    return { ok: true, dir: d, files: ['PROPOSED.script', 'CHANGES.diff', 'ROLLBACK.md', 'ORIGINAL_BACKUP.script'] };
  }

  /** Correction export: the NEW file goes into a fresh folder of the Core work area (create-only), docs next to the proposal. Never touches the robot. */
  private exportCorrection(p: Proposal): { ok: true; dir: string; files: string[] } | { ok: false; error: string } {
    const b = this.proposedBytes(p.id); if (!b) return { ok: false, error: 'proposal bytes are missing or do not match their sha256' };
    const pd = path.join(this.dir as string, p.id); fs.mkdirSync(pd, { recursive: true });
    fs.writeFileSync(path.join(pd, 'CHANGES.diff'), p.diff); fs.writeFileSync(path.join(pd, 'ROLLBACK.md'), p.rollback); fs.writeFileSync(path.join(pd, 'RATIONALE.txt'), `${(p.warnings ?? []).join('\n')}\n\n${p.rationale ?? ''}\n`);
    const base = this.workDir ?? pd; let dir = '';
    for (let i = 0; i < 8 && !dir; i++) { const w = 'w_' + crypto.randomBytes(4).toString('hex'); const c = path.join(base, w); try { fs.mkdirSync(c, { recursive: false, mode: 0o755 }); dir = c; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; } }
    if (!dir) return { ok: false, error: 'could not allocate a work folder' };
    fs.writeFileSync(path.join(dir, p.targetName as string), b, { flag: 'wx' });
    fs.writeFileSync(path.join(dir, 'work.json'), JSON.stringify({ workId: path.basename(dir), name: p.targetName, fromBackup: p.backupId, sourcePath: p.sourcePath, sourceSha256: p.originalSha256, createdAt: new Date().toISOString(), editable: false }, null, 2), { flag: 'wx' });
    p.status = 'exported'; p.exportedTo = dir; this.persist(p);
    return { ok: true, dir, files: [p.targetName as string, 'CHANGES.diff', 'ROLLBACK.md', 'RATIONALE.txt'] };
  }
}

export function sanityCheckPatched(original: string, proposed: string): string[] {
  const a = parseURScript(original), b = parseURScript(proposed); const w: string[] = [];
  if (a.balanced && !b.balanced) w.push('Proposed text has unbalanced blocks');
  const ma = a.statements.filter((s) => s.type === 'motion').length, mb = b.statements.filter((s) => (s as MotionStmt).type === 'motion').length;
  if (mb > ma) w.push('Proposed text has more motions than the original');
  return w;
}
