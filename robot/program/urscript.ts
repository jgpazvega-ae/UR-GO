import { ProgramContextLevel } from '../../shared/models/provenance';

/**
 * Tolerant, line-oriented URScript parser. It extracts the structure UR GO needs for ADVISORY analysis; it does not
 * execute or validate URScript, and it never sends anything to a controller.
 */
export type MotionKind = 'movej' | 'movel' | 'movep' | 'movec' | 'servoj' | 'speedj' | 'speedl';
export interface Target { kind: 'pose' | 'joint' | 'variable' | 'expression'; ref?: string; value?: number[] }
export interface MotionStmt {
  type: 'motion'; line: number; fn: MotionKind; target: Target; via?: Target; a?: number; v?: number; t?: number; r?: number;
  /** Nesting depth of loops enclosing this statement. */
  loopDepth: number; raw: string; inFunction: string | null;
}
export interface OtherStmt { type: 'sleep' | 'loop' | 'if' | 'set_tcp' | 'set_payload' | 'io' | 'call' | 'popup' | 'var' | 'sync' | 'thread' | 'other'; line: number; raw: string; value?: number; name?: string; loopDepth: number; loopHeader?: string; inFunction: string | null }
export type Stmt = MotionStmt | OtherStmt;

export interface FunctionDef { name: string; line: number; endLine?: number; params: string[] }
export interface ProgramModel {
  statements: Stmt[];
  functions: FunctionDef[];
  variables: Array<{ name: string; line: number; global: boolean; value?: string }>;
  waypoints: Array<{ name: string; line: number; kind: 'pose' | 'joint'; value: number[] }>;
  totalLines: number;
  parseWarnings: string[];
  hasMainFunction: boolean;
  balanced: boolean;
}

const MOTION_FNS = ['movej', 'movel', 'movep', 'movec', 'servoj', 'speedj', 'speedl'];

export function splitArgs(s: string): string[] {
  const out: string[] = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function stripComment(l: string): string {
  let inStr: string | null = null;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (inStr) { if (c === inStr && l[i - 1] !== '\\') inStr = null; }
    else if (c === '"' || c === "'") inStr = c;
    else if (c === '#') return l.slice(0, i);
  }
  return l;
}

function num(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const n = Number(s.trim()); return Number.isFinite(n) ? n : undefined;
}

function parseVec(s: string): number[] | undefined {
  const m = /^p?\[(.*)\]$/.exec(s.trim());
  if (!m) return undefined;
  const nums = m[1].split(',').map((x) => Number(x.trim()));
  return nums.every(Number.isFinite) ? nums : undefined;
}

function parseTarget(arg: string): Target {
  const a = arg.trim();
  const v = parseVec(a);
  if (v) return { kind: a.startsWith('p') ? 'pose' : 'joint', value: v };
  // PolyScope exports: get_inverse_kin(Waypoint_1_p, qnear=Waypoint_1_q)
  const ik = /^get_inverse_kin\(\s*([A-Za-z_]\w*)/.exec(a);
  if (ik) return { kind: 'variable', ref: ik[1] };
  if (/^[A-Za-z_]\w*$/.test(a)) return { kind: 'variable', ref: a };
  return { kind: 'expression', ref: a };
}

export function parseURScript(text: string): ProgramModel {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const model: ProgramModel = { statements: [], functions: [], variables: [], waypoints: [], totalLines: lines.length, parseWarnings: [], hasMainFunction: false, balanced: true };
  // Block stack: tracks def/while/for/if/thread nesting to compute loop depth and function scope and balance.
  const stack: Array<{ kind: 'def' | 'loop' | 'if' | 'thread' | 'other'; fnIndex?: number }> = [];
  const loopDepth = () => stack.filter((s) => s.kind === 'loop').length;
  const curFn = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === 'def') return model.functions[stack[i].fnIndex as number].name; return null; };

  lines.forEach((rawLine, idx) => {
    const ln = idx + 1;
    const line = stripComment(rawLine).trim();
    if (!line) return;

    let m: RegExpExecArray | null;
    if ((m = /^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:$/.exec(line))) {
      model.functions.push({ name: m[1], line: ln, params: m[2].split(',').map((x) => x.trim()).filter(Boolean) });
      stack.push({ kind: 'def', fnIndex: model.functions.length - 1 });
      if (stack.length === 1) model.hasMainFunction = true;
      return;
    }
    if (/^(while|for)\b.*:$/.test(line)) {
      model.statements.push({ type: 'loop', line: ln, raw: line, loopHeader: line, loopDepth: loopDepth(), inFunction: curFn() });
      stack.push({ kind: 'loop' }); return;
    }
    if (/^if\b.*:$/.test(line)) { model.statements.push({ type: 'if', line: ln, raw: line, loopDepth: loopDepth(), inFunction: curFn() }); stack.push({ kind: 'if' }); return; }
    if (/^(elif\b.*|else\s*):$/.test(line)) { model.statements.push({ type: 'if', line: ln, raw: line, loopDepth: loopDepth(), inFunction: curFn() }); return; }
    if (/^thread\s+\w+\s*\(\s*\)\s*:$/.test(line)) { stack.push({ kind: 'thread' }); model.statements.push({ type: 'thread', line: ln, raw: line, loopDepth: loopDepth(), inFunction: curFn() }); return; }
    if (line === 'end') {
      const b = stack.pop();
      if (!b) { model.balanced = false; model.parseWarnings.push(`Line ${ln}: "end" without matching block`); }
      else if (b.kind === 'def') model.functions[b.fnIndex as number].endLine = ln;
      return;
    }

    const base = { line: ln, raw: line, loopDepth: loopDepth(), inFunction: curFn() };

    if ((m = /^(global\s+)?([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(line)) && !/^\w+\s*==/.test(line)) {
      const name = m[2]; const val = m[3].trim();
      model.variables.push({ name, line: ln, global: !!m[1], value: val.length > 120 ? val.slice(0, 117) + '...' : val });
      const v = parseVec(val);
      if (v && (v.length === 6)) model.waypoints.push({ name, line: ln, kind: val.startsWith('p') ? 'pose' : 'joint', value: v });
      model.statements.push({ type: 'var', ...base, name });
      return;
    }

    if ((m = /^([A-Za-z_]\w*)\s*\((.*)\)\s*$/.exec(line))) {
      const fn = m[1]; const args = splitArgs(m[2]);
      if (MOTION_FNS.includes(fn)) {
        const kw: Record<string, string> = {}; const pos: string[] = [];
        for (const a of args) { const k = /^([a-z_]+)\s*=\s*(.+)$/.exec(a); if (k && /^(a|v|t|r|mode|qnear|q|pose_via|pose_to|lookahead_time|gain)$/.test(k[1]) && !/^p?\[/.test(a)) kw[k[1]] = k[2]; else pos.push(a); }
        const mv: MotionStmt = { type: 'motion', fn: fn as MotionKind, target: { kind: 'expression' }, ...base };
        if (fn === 'movec') { mv.via = parseTarget(kw.pose_via ?? pos[0] ?? ''); mv.target = parseTarget(kw.pose_to ?? pos[1] ?? ''); const rest = pos.slice(2); mv.a = num(kw.a ?? rest[0]); mv.v = num(kw.v ?? rest[1]); mv.r = num(kw.r ?? rest[2]); }
        else if (fn === 'speedj' || fn === 'speedl') { mv.target = { kind: 'expression', ref: pos[0] }; mv.a = num(kw.a ?? pos[1]); mv.t = num(kw.t ?? pos[2]); }
        else if (fn === 'servoj') { mv.target = parseTarget(pos[0] ?? ''); mv.t = num(kw.t ?? pos[3]); }
        else { mv.target = parseTarget(pos[0] ?? ''); mv.a = num(kw.a ?? pos[1]); mv.v = num(kw.v ?? pos[2]); mv.t = num(kw.t ?? pos[3]); mv.r = num(kw.r ?? pos[4]); }
        model.statements.push(mv); return;
      }
      if (fn === 'sleep') { model.statements.push({ type: 'sleep', value: num(args[0]), ...base }); return; }
      if (fn === 'sync') { model.statements.push({ type: 'sync', ...base }); return; }
      if (fn === 'set_tcp') { model.statements.push({ type: 'set_tcp', ...base }); return; }
      if (fn === 'set_payload' || fn === 'set_payload_mass' || fn === 'set_target_payload') { model.statements.push({ type: 'set_payload', value: num(args[0]), name: fn, ...base }); return; }
      if (/^set_(standard_|tool_|configurable_)?(digital|analog)_out$|^set_(digital|analog)_out$/.test(fn)) { model.statements.push({ type: 'io', name: fn, ...base }); return; }
      if (fn === 'popup') { model.statements.push({ type: 'popup', ...base }); return; }
      model.statements.push({ type: 'call', name: fn, ...base }); return;
    }
    model.statements.push({ type: 'other', ...base });
  });

  if (stack.length) { model.balanced = false; model.parseWarnings.push(`${stack.length} block(s) are not closed with "end" - the program text may be truncated`); }
  return model;
}

/** Decides how much of the program UR GO really has. */
export function classifyProgramContext(opts: { loadedName?: string | null; imported?: { model: ProgramModel; userMarkedComplete: boolean } | null }): ProgramContextLevel {
  const imp = opts.imported;
  if (imp) {
    const m = imp.model;
    const hasMotionOrLogic = m.statements.length > 0;
    if (hasMotionOrLogic && m.balanced && m.hasMainFunction && imp.userMarkedComplete) return 'full';
    if (hasMotionOrLogic) return 'partial';
  }
  if (opts.loadedName) return 'name_only';
  return 'unavailable';
}
