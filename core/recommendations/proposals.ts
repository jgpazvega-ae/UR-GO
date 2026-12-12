import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { Recommendation, THRESHOLDS } from './optimizer';
import { parseURScript, MotionStmt } from '../../robot/program/urscript';

export type ProposalStatus = 'proposed' | 'approved' | 'rejected' | 'exported';
export interface Proposal {
  id: string; createdAt: string; status: ProposalStatus; programName: string;
  recommendationIds: string[]; originalSha256: string; proposedSha256: string;
  originalText: string; proposedText: string; diff: string; changedLines: number;
  rollback: string;
  approvals: Array<{ by: string; at: string; note?: string }>;
  exportedTo?: string;
  /** optimization (default) | routine (newly generated program) | fix (mechanical error fixes) */
  kind?: 'optimization' | 'routine' | 'fix';
  notes?: string[];
}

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
  constructor(private dir: string | null) { if (dir) { fs.mkdirSync(dir, { recursive: true }); this.load(); } }
  private load() { try { for (const f of fs.readdirSync(this.dir as string)) { const p = path.join(this.dir as string, f, 'proposal.json'); if (fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')) as Proposal; this.items.set(j.id, j); } } } catch { /* ignore */ } }
  private persist(p: Proposal) { if (!this.dir) return; const d = path.join(this.dir, p.id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'proposal.json'), JSON.stringify(p, null, 2)); fs.writeFileSync(path.join(d, 'ORIGINAL_BACKUP.script'), p.originalText); }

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
  /** A proposal whose proposed text was produced by a deterministic generator (routine template or mechanical fixer). Same approval + export-only flow. */
  createFromTexts(kind: 'routine' | 'fix', programName: string, originalText: string, proposedText: string, notes: string[]): Proposal {
    const id = 'prop-' + crypto.randomBytes(4).toString('hex');
    const diff = unifiedDiff(originalText, proposedText); const changed = diff.split('\n').filter((l) => l.startsWith('+') || l.startsWith('-')).filter((l) => !l.startsWith('+++') && !l.startsWith('---')).length;
    const rollback = [`# Rollback for ${id}`, '', `Kind: ${kind}`, `Program: ${programName}`, `Original SHA-256: ${sha256(originalText)}`, '',
      '1. UR GO NEVER changed anything on the controller. Nothing was sent to the robot.',
      originalText ? '2. A byte-exact backup of the original text is stored as ORIGINAL_BACKUP.script next to this proposal.' : '2. This is a NEW program: there is no original to restore.',
      '3. To roll back: do not load PROPOSED.script, or reload the previous program in PolyScope.',
      '4. Before any use: simulate (URSim), then run at reduced speed with a person at the emergency stop.'].join('\n');
    const p: Proposal = { id, createdAt: new Date().toISOString(), status: 'proposed', kind, notes, programName, recommendationIds: [], originalSha256: sha256(originalText), proposedSha256: sha256(proposedText), originalText, proposedText, diff, changedLines: changed, rollback, approvals: [] };
    this.items.set(id, p); this.persist(p); return p;
  }
  list(): Proposal[] { return [...this.items.values()]; }
  get(id: string): Proposal | undefined { return this.items.get(id); }

  /** Approval requires the exact confirmation phrase typed by a human: "APPROVE <id>". */
  approve(id: string, by: string, confirmation: string, note?: string): { ok: true; proposal: Proposal } | { ok: false; error: string } {
    const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' };
    if (p.status !== 'proposed') return { ok: false, error: `proposal is ${p.status}` };
    if (!by || by.trim().length < 2) return { ok: false, error: 'approver name required' };
    if (confirmation !== `APPROVE ${id}`) return { ok: false, error: `confirmation must be exactly "APPROVE ${id}"` };
    if (p.changedLines === 0) return { ok: false, error: 'proposal contains no changes' };
    p.status = 'approved'; p.approvals.push({ by: by.trim().slice(0, 80), at: new Date().toISOString(), note: note?.slice(0, 300) }); this.persist(p); return { ok: true, proposal: p };
  }
  reject(id: string, by: string): { ok: boolean; error?: string } { const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' }; if (p.status === 'exported') return { ok: false, error: 'already exported' }; p.status = 'rejected'; p.approvals.push({ by, at: new Date().toISOString(), note: 'rejected' }); this.persist(p); return { ok: true }; }

  /** Writes the approved proposed script + rollback doc to disk. It NEVER transfers anything to the controller. */
  export(id: string): { ok: true; dir: string; files: string[] } | { ok: false; error: string } {
    const p = this.items.get(id); if (!p) return { ok: false, error: 'proposal not found' };
    if (p.status !== 'approved' && p.status !== 'exported') return { ok: false, error: 'only approved proposals can be exported' };
    if (!this.dir) return { ok: false, error: 'no data directory configured' };
    const d = path.join(this.dir, id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'PROPOSED.script'), p.proposedText); fs.writeFileSync(path.join(d, 'CHANGES.diff'), p.diff); fs.writeFileSync(path.join(d, 'ROLLBACK.md'), p.rollback);
    p.status = 'exported'; p.exportedTo = d; this.persist(p);
    return { ok: true, dir: d, files: ['PROPOSED.script', 'CHANGES.diff', 'ROLLBACK.md', 'ORIGINAL_BACKUP.script'] };
  }
}

export function sanityCheckPatched(original: string, proposed: string): string[] {
  const a = parseURScript(original), b = parseURScript(proposed); const w: string[] = [];
  if (a.balanced && !b.balanced) w.push('Proposed text has unbalanced blocks');
  const ma = a.statements.filter((s) => s.type === 'motion').length, mb = b.statements.filter((s) => (s as MotionStmt).type === 'motion').length;
  if (mb > ma) w.push('Proposed text has more motions than the original');
  return w;
}
