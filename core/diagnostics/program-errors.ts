import { ProgramModel } from '../../robot/program/urscript';

/**
 * Static checks for URScript problems that are DEFINITE (or very likely) mistakes. Purely textual/advisory: UR GO does not run the program
 * and cannot know everything the controller knows. Only mechanical, behaviour-neutral fixes are marked autoFixable; everything else is for a person.
 */
export type ErrSeverity = 'error' | 'warning' | 'info';
export interface ProgramFinding {
  id: string; code: string; severity: ErrSeverity; line: number; message: string; why: string; suggestion: string;
  autoFixable: boolean;
  /** Mechanical fix (only when autoFixable): insert `text` before `line` (1-based). */
  fix?: { kind: 'insert_before'; line: number; text: string };
}
const MOTION_RE = /^\s*(movej|movel|movep|movec|servoj|speedj|speedl|stopj|stopl|force_mode|teach_mode)\s*\(/;
const indentOf = (s: string) => /^\s*/.exec(s)![0].replace(/\t/g, '    ').length;

export function checkProgramErrors(model: ProgramModel, text: string): ProgramFinding[] {
  const out: ProgramFinding[] = []; let n = 0; const add = (f: Omit<ProgramFinding, 'id'>) => out.push({ id: `err-${++n}`, ...f });
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  if (!model.balanced) add({ code: 'unbalanced_blocks', severity: 'error', line: 1, autoFixable: false, message: 'Blocks are not balanced (a def/if/while/for/thread has no matching end, or an extra end exists).', why: 'The controller rejects the program or behaves differently from what was intended.', suggestion: 'Check the indentation and `end` of the blocks reported in the parse warnings: ' + model.parseWarnings.slice(0, 3).join(' | ') });
  if (model.statements.length && !model.hasMainFunction) add({ code: 'no_main_def', severity: 'info', line: 1, autoFixable: false, message: 'No top-level def ... end found.', why: 'Scripts exported from PolyScope normally start with a def; a fragment may be fine if it is meant to be pasted into a Script node.', suggestion: 'Confirm the text is a complete program or a deliberate fragment.' });

  // 1. loops that never yield (while True without motion / sleep / sync)
  lines.forEach((l, i) => {
    const m = /^(\s*)while\s+(True|1\s*==\s*1)\s*:/.exec(l); if (!m) return;
    const ind = indentOf(l); const body: number[] = [];
    for (let j = i + 1; j < lines.length; j++) { const t = lines[j]; if (!t.trim()) continue; if (indentOf(t) <= ind) break; body.push(j); }
    if (!body.length) return;
    const yields = body.some((j) => MOTION_RE.test(lines[j]) || /\b(sleep|sync|halt|popup)\b/.test(lines[j]));
    if (!yields) add({ code: 'busy_loop', severity: 'error', line: i + 1, autoFixable: true, message: 'Infinite loop without motion, sleep() or sync().', why: 'A loop that never yields can monopolise the controller thread (the program stops responding). URScript loops without motion should call sync() or sleep().', suggestion: 'Insert sync() as the first statement of the loop body (behaviour-neutral).', fix: { kind: 'insert_before', line: body[0] + 1, text: ' '.repeat(indentOf(lines[body[0]])) + 'sync()  # UR GO fix: yield to the controller' } });
  });

  // 2. motion targets that are never defined
  const defined = new Set<string>(); for (const v of model.variables) defined.add(v.name); for (const f of model.functions) f.params.forEach((p) => defined.add(p));
  lines.forEach((l) => { let m = /^\s*for\s+([A-Za-z_]\w*)\s+in\b/.exec(l); if (m) defined.add(m[1]); m = /^\s*(?:global\s+)?([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*[+\-*/]?=/.exec(l); if (m) defined.add(m[1]); });
  for (const s of model.statements) {
    if (s.type !== 'motion') continue;
    if (s.target.kind === 'variable' && s.target.ref && /^[A-Za-z_]\w*$/.test(s.target.ref) && !defined.has(s.target.ref)) add({ code: 'undefined_target', severity: 'error', line: s.line, autoFixable: false, message: `${s.fn} to "${s.target.ref}", which is never defined in this text.`, why: 'Using an undefined variable stops the program with a runtime error. If the waypoint is defined in the installation or another script, this text is incomplete.', suggestion: 'Define the pose/joint variable, fix the name (typo?) or import the complete program.' });
    if ((s.a !== undefined && s.a <= 0) || (s.v !== undefined && s.v <= 0)) add({ code: 'zero_motion_param', severity: 'error', line: s.line, autoFixable: false, message: `${s.fn} with acceleration or speed <= 0.`, why: 'A non-positive acceleration or speed is invalid.', suggestion: 'Set a positive value.' });
    if (s.r !== undefined && s.r < 0) add({ code: 'negative_blend', severity: 'error', line: s.line, autoFixable: false, message: 'Negative blend radius.', why: 'The radius must be >= 0.', suggestion: 'Use r=0 (no blend) or a positive radius.' });
  }

  // 3. motion before payload is known
  const firstMotion = model.statements.find((s) => s.type === 'motion'); const hasPayload = model.statements.some((s) => s.type === 'set_payload');
  if (firstMotion && !hasPayload) add({ code: 'no_payload', severity: 'info', line: firstMotion.line, autoFixable: false, message: 'The program moves the robot but never calls set_payload().', why: 'It then relies on the payload configured in the installation/previous program. A wrong payload causes protective stops and inaccurate force readings.', suggestion: 'Confirm the active payload, or set it explicitly at the start of the program.' });

  // 4. very long fixed waits
  for (const s of model.statements) if (s.type === 'sleep' && (s.value ?? 0) > 60) add({ code: 'long_sleep', severity: 'warning', line: s.line, autoFixable: false, message: `sleep(${s.value}) waits more than 60 s.`, why: 'Possibly a unit mistake (seconds vs milliseconds).', suggestion: 'Confirm the value is in seconds.' });
  return out.sort((a, b) => a.line - b.line);
}

/** Applies only the mechanical, behaviour-neutral fixes. Returns the new text and the findings that were applied. */
export function applySafeFixes(text: string, findings: ProgramFinding[]): { text: string; applied: ProgramFinding[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'); const applied: ProgramFinding[] = [];
  for (const f of [...findings].filter((x) => x.autoFixable && x.fix).sort((a, b) => b.fix!.line - a.fix!.line)) { lines.splice(f.fix!.line - 1, 0, f.fix!.text); applied.push(f); }
  return { text: lines.join('\n'), applied: applied.reverse() };
}
