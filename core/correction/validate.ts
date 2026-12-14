import * as path from 'path';
import * as zlib from 'zlib';
import { parseXml } from './xml';
import { safetyGuard, GuardFormat, GuardResult } from './guard';
import { sanityCheckPatched } from '../recommendations/proposals';

/** Validators for AI / human corrections. AI output is UNTRUSTED: everything here runs on every proposal, at queue time and at delivery. */
export const CORRECTION_EXTENSIONS = ['.urp', '.urpx', '.installation', '.script', '.urscript'] as const;
export type CorrectionFileKind = 'urp' | 'urpx' | 'installation' | 'script';
export type CorrectionKind = 'program' | 'installation';
export const AI_LABEL = 'AI-generated, not validated on a robot: review and test in simulation before running';
export const MANUAL_LABEL = 'Manually written change, not validated on a robot: review and test in simulation before running';
export const SIZE_RATIO = 3;
const MAX_DECODED = 20 * 1024 * 1024;

export interface Check { id: string; ok: boolean; detail: string }

export function fileKindOf(name: string): CorrectionFileKind | null {
  const e = path.extname(name).toLowerCase();
  return e === '.urp' ? 'urp' : e === '.urpx' ? 'urpx' : e === '.installation' ? 'installation' : e === '.script' || e === '.urscript' ? 'script' : null;
}
export const kindOf = (fk: CorrectionFileKind): CorrectionKind => (fk === 'installation' ? 'installation' : 'program');
export const formatOf = (fk: CorrectionFileKind): GuardFormat => (fk === 'urpx' ? 'json' : fk === 'script' ? 'script' : 'xml');

/** UR stores .urp / .installation as gzip-compressed XML; plain text is accepted too. Returns null if the bytes are not UTF-8 text. */
export function decodeFileBytes(buf: Buffer): { text: string; gzipped: boolean } | null {
  let data = buf; let gzipped = false;
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try { data = zlib.gunzipSync(buf, { maxOutputLength: MAX_DECODED }); gzipped = true; } catch { return null; }
  }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), gzipped }; } catch { return null; }
}
export function encodeFileText(text: string, gzipped: boolean): Buffer {
  const b = Buffer.from(text, 'utf8');
  return gzipped ? zlib.gzipSync(b, { level: 9 }) : b;
}

/** Unified diff with 3 lines of context. Common prefix/suffix are trimmed before the LCS, so small changes in big files stay cheap. Returns null if too large to compute. */
export function contextDiff(a: string, b: string, nameA: string, nameB: string, maxCells = 4_000_000): { diff: string; changed: number } | null {
  const A = a.replace(/\r\n?/g, '\n').split('\n'), B = b.replace(/\r\n?/g, '\n').split('\n');
  let pre = 0; while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0; while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf), b2 = B.slice(pre, B.length - suf);
  if (a2.length * b2.length > maxCells) return null;
  const dp: Uint32Array[] = Array.from({ length: a2.length + 1 }, () => new Uint32Array(b2.length + 1));
  for (let i = a2.length - 1; i >= 0; i--) for (let j = b2.length - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  // ops over the full files: ' ' keep, '-' remove, '+' add
  const ops: Array<{ t: ' ' | '-' | '+'; s: string; ai: number; bi: number }> = [];
  for (let k = 0; k < pre; k++) ops.push({ t: ' ', s: A[k], ai: k, bi: k });
  let i = 0, j = 0;
  while (i < a2.length || j < b2.length) {
    if (i < a2.length && j < b2.length && a2[i] === b2[j]) { ops.push({ t: ' ', s: a2[i], ai: pre + i, bi: pre + j }); i++; j++; }
    else if (j < b2.length && (i === a2.length || dp[i][j + 1] >= dp[i + 1][j])) { ops.push({ t: '+', s: b2[j], ai: pre + i, bi: pre + j }); j++; }
    else { ops.push({ t: '-', s: a2[i], ai: pre + i, bi: pre + j }); i++; }
  }
  for (let k = 0; k < suf; k++) ops.push({ t: ' ', s: A[A.length - suf + k], ai: A.length - suf + k, bi: B.length - suf + k });
  const changed = ops.filter((o) => o.t !== ' ').length;
  const out = [`--- ${nameA}`, `+++ ${nameB}`];
  const C = 3; const idx: number[] = []; ops.forEach((o, n) => { if (o.t !== ' ') idx.push(n); });
  let g = 0;
  while (g < idx.length) {
    let last = g; while (last + 1 < idx.length && idx[last + 1] - idx[last] <= 2 * C + 1) last++;
    const h = ops.slice(Math.max(0, idx[g] - C), Math.min(ops.length, idx[last] + C + 1));
    const aLen = h.filter((o) => o.t !== '+').length, bLen = h.filter((o) => o.t !== '-').length;
    out.push(`@@ -${h[0].ai + (aLen ? 1 : 0)},${aLen} +${h[0].bi + (bLen ? 1 : 0)},${bLen} @@`);
    for (const o of h) out.push(o.t + o.s);
    g = last + 1;
  }
  return { diff: out.join('\n'), changed };
}

export interface ValidationResult { ok: boolean; checks: Check[]; guard: GuardResult; diff: string | null; changed: number }

/** All validators. `ok` is true only if EVERY check passes. */
export function validateCorrection(fk: CorrectionFileKind, original: string, proposed: string, names: { a: string; b: string } = { a: 'original', b: 'proposed' }): ValidationResult {
  const checks: Check[] = [];
  const ctrl = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(proposed);
  checks.push({ id: 'text', ok: !ctrl && proposed.trim().length > 0, detail: ctrl ? 'proposed text contains control characters' : proposed.trim() ? 'plain UTF-8 text' : 'proposed text is empty' });
  checks.push({ id: 'changed', ok: proposed !== original, detail: proposed !== original ? 'the proposal differs from the original' : 'no change proposed' });
  const ol = Buffer.byteLength(original), pl = Buffer.byteLength(proposed);
  const ratioOk = pl <= ol * SIZE_RATIO && pl * SIZE_RATIO >= ol;
  checks.push({ id: 'size', ok: ratioOk, detail: `${pl} bytes vs ${ol} bytes original (allowed: within ${SIZE_RATIO}x)` });
  if (fk === 'urp' || fk === 'installation') {
    const pa = parseXml(original), pb = parseXml(proposed);
    checks.push({ id: 'well-formed', ok: pb.ok, detail: pb.ok ? 'well-formed XML' : `not well-formed XML: ${pb.error} (line ${pb.line})` });
    checks.push({ id: 'same-root', ok: pa.ok && pb.ok && pa.root.name === pb.root.name, detail: pa.ok && pb.ok ? (pa.root.name === pb.root.name ? `root <${pb.root.name}> unchanged` : `root changed from <${pa.root.name}> to <${pb.root.name}>`) : !pa.ok ? `original is not well-formed XML: ${pa.error}` : 'proposed is not well-formed' });
    checks.push({ id: 'no-new-dtd', ok: pa.ok && pb.ok && (pa.doctype ?? '') === (pb.doctype ?? ''), detail: pa.ok && pb.ok && (pa.doctype ?? '') === (pb.doctype ?? '') ? 'no DOCTYPE/entity declarations added' : 'DOCTYPE added or changed (entity declarations are not allowed)' });
  } else if (fk === 'urpx') {
    let ja: unknown, jb: unknown; let okA = true, okB = true; let errB = '';
    try { ja = JSON.parse(original); } catch { okA = false; }
    try { jb = JSON.parse(proposed); } catch (e) { okB = false; errB = (e as Error).message.slice(0, 120); }
    const t = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
    checks.push({ id: 'well-formed', ok: okB, detail: okB ? 'well-formed JSON' : `not valid JSON: ${errB}` });
    checks.push({ id: 'same-root', ok: okA && okB && t(ja) === t(jb) && (t(jb) === 'object' || t(jb) === 'array'), detail: okA && okB ? `root ${t(ja)} -> ${t(jb)}` : !okA ? 'original is not valid JSON' : 'proposed is not valid JSON' });
  } else {
    const w = sanityCheckPatched(original, proposed);
    checks.push({ id: 'script-sanity', ok: w.length === 0, detail: w.length ? w.join('; ') : 'blocks balanced, no extra motions' });
  }
  const guard = safetyGuard(formatOf(fk), original, proposed);
  checks.push({ id: 'safety-guard', ok: guard.ok, detail: guard.ok ? guard.detail : `${guard.detail}${guard.touched.length ? ': ' + guard.touched.slice(0, 5).join(' | ') : ''}` });
  const d = contextDiff(original, proposed, names.a, names.b);
  checks.push({ id: 'diff', ok: d !== null && d.changed > 0, detail: d === null ? 'diff too large to show; a change must be reviewable' : `${d.changed} changed line(s)` });
  return { ok: checks.every((c) => c.ok), checks, guard, diff: d?.diff ?? null, changed: d?.changed ?? 0 };
}

/** `<stem>_urgo-<yyyymmdd-hhmm>.<ext>` (UTC). Characters outside [A-Za-z0-9._-] in the stem become "_" so the name passes the URCap's allowlist. */
export function correctedName(original: string, at: Date): string {
  const ext = path.extname(original); const stem = original.slice(0, original.length - ext.length).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[._]+/, '').slice(0, 80) || 'file';
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${stem}_urgo-${p(at.getUTCFullYear(), 4)}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}-${p(at.getUTCHours())}${p(at.getUTCMinutes())}${ext.toLowerCase()}`;
}
