import { ProgramModel, MotionStmt, Stmt } from '../../robot/program/urscript';
import { ProgramContextLevel, PROGRAM_CONTEXT_LABEL } from '../../shared/models/provenance';

export type RecCategory = 'cycle_time' | 'motion' | 'organization' | 'reliability' | 'maintainability';
export interface Recommendation {
  id: string;
  category: RecCategory;
  severity: 'info' | 'suggestion' | 'review';
  title: string;
  currentCondition: string;
  proposedImprovement: string;
  technicalExplanation: string;
  expectedBenefit: string;
  risks: string;
  requiredValidation: string;
  lines: number[];
  /** Whether UR GO can generate a mechanical text change for this recommendation (still advisory). */
  autoPatch?: 'add_blend' | 'remove_duplicate';
}
export interface OptimizationReport {
  contextLevel: ProgramContextLevel;
  contextLabel: string;
  completenessWarning: string | null;
  summary: { motionStatements: number; waypoints: number; functions: number; loops: number; conditionals: number; sleepSeconds: number; blendedMoves: number; unblendedMoves: number };
  recommendations: Recommendation[];
  advisoryNotice: string;
}

/** Conservative REVIEW thresholds (not robot limits). Values above them are flagged for engineer review only. */
export const THRESHOLDS = { movejAccel: 2.5, movejSpeed: 2.5, movelAccel: 2.0, movelSpeed: 1.0, sleepSeconds: 0.5, defaultBlend: 0.02 };

const isMotion = (s: Stmt): s is MotionStmt => s.type === 'motion';
const targetKey = (m: MotionStmt) => m.fn + ':' + (m.target.ref ?? (m.target.value ? m.target.value.map((x) => x.toFixed(4)).join(',') : '?'));

export function analyzeProgram(model: ProgramModel, level: ProgramContextLevel): OptimizationReport {
  const recs: Recommendation[] = []; let n = 0; const id = () => `rec-${++n}`;
  const motions = model.statements.filter(isMotion);
  const discrete = motions.filter((m) => m.fn === 'movej' || m.fn === 'movel' || m.fn === 'movep' || m.fn === 'movec');
  const sleeps = model.statements.filter((s) => s.type === 'sleep') as Array<Stmt & { value?: number }>;
  const loops = model.statements.filter((s) => s.type === 'loop').length;
  const ifs = model.statements.filter((s) => s.type === 'if').length;
  const sleepSeconds = sleeps.reduce((a, s) => a + (s.value ?? 0), 0);
  const blended = discrete.filter((m) => (m.r ?? 0) > 0).length;

  // 1. excessive acceleration/speed
  for (const m of discrete) {
    const j = m.fn === 'movej'; const aT = j ? THRESHOLDS.movejAccel : THRESHOLDS.movelAccel; const vT = j ? THRESHOLDS.movejSpeed : THRESHOLDS.movelSpeed;
    const hi: string[] = [];
    if (m.a !== undefined && m.a > aT) hi.push(`acceleration a=${m.a} (review threshold ${aT} ${j ? 'rad/s^2' : 'm/s^2'})`);
    if (m.v !== undefined && m.v > vT) hi.push(`speed v=${m.v} (review threshold ${vT} ${j ? 'rad/s' : 'm/s'})`);
    if (hi.length) recs.push({ id: id(), category: 'reliability', severity: 'review', title: `High motion parameters in ${m.fn} (line ${m.line})`, currentCondition: `${m.raw} -> ${hi.join(', ')}.`, proposedImprovement: 'Review whether this speed/acceleration is required by the cycle time target; consider lowering it or confirming it with a payload/COG check.', technicalExplanation: 'High acceleration and speed increase joint torque and the probability of protective stops, especially with an inaccurate payload or COG configuration. These thresholds are conservative review markers, not robot limits.', expectedBenefit: 'Fewer protective stops and lower mechanical stress; cycle time impact depends on how much of the cycle this move represents.', risks: 'Lowering speed can lengthen the cycle time.', requiredValidation: 'Test at reduced speed, verify the payload/COG, and measure the cycle time before and after.', lines: [m.line] });
  }

  // 2. unblended consecutive moves
  const stmts = model.statements.filter((s) => s.type !== 'var' && s.type !== 'if' && s.type !== 'loop' && s.type !== 'other');
  const blendCandidates: MotionStmt[] = [];
  for (let i = 1; i < stmts.length - 1; i++) {
    const s = stmts[i]; const prev = stmts[i - 1]; const next = stmts[i + 1];
    if (isMotion(s) && (s.fn === 'movel' || s.fn === 'movej') && (s.r === undefined || s.r === 0) && isMotion(prev) && isMotion(next) && prev.inFunction === s.inFunction) blendCandidates.push(s);
  }
  if (blendCandidates.length) {
    recs.push({ id: id(), category: 'cycle_time', severity: 'suggestion', autoPatch: 'add_blend', title: `${blendCandidates.length} intermediate waypoint(s) without blend radius`, currentCondition: `Intermediate moves without blending (lines ${blendCandidates.map((m) => m.line).join(', ')}) make the robot decelerate to a stop at each waypoint.`, proposedImprovement: `Add a small blend radius (e.g. r=${THRESHOLDS.defaultBlend} m) to intermediate waypoints that are pass-through points, not process points.`, technicalExplanation: 'With a blend radius the controller rounds the corner and keeps the tool moving instead of stopping at each waypoint, saving the deceleration/acceleration time and reducing jerk.', expectedBenefit: 'Shorter cycle time and smoother motion (amount depends on the geometry and speeds; measure it).', risks: 'The path no longer passes exactly through the waypoint; blend radii larger than half the distance to neighbouring waypoints are not honoured; possible clearance reduction near obstacles.', requiredValidation: 'Check the new path for collisions/clearance at reduced speed; keep r=0 on points where the robot must stop (pick, place, process).', lines: blendCandidates.map((m) => m.line) });
  }

  // 3. waits
  const longSleeps = sleeps.filter((s) => (s.value ?? 0) >= THRESHOLDS.sleepSeconds);
  if (longSleeps.length) {
    const inLoop = longSleeps.filter((s) => s.loopDepth > 0);
    recs.push({ id: id(), category: 'cycle_time', severity: 'suggestion', title: `${longSleeps.length} fixed wait(s) of >= ${THRESHOLDS.sleepSeconds} s (total ${longSleeps.reduce((a, s) => a + (s.value ?? 0), 0).toFixed(2)} s${inLoop.length ? `, ${inLoop.length} inside loops` : ''})`, currentCondition: `Fixed sleep() calls at lines ${longSleeps.map((s) => s.line).join(', ')}.`, proposedImprovement: 'Where the wait is for a physical condition (gripper closed, part present), wait on a sensor/IO state with a timeout instead of a fixed time.', technicalExplanation: 'A fixed sleep must cover the worst case every cycle; waiting for a feedback signal continues as soon as the condition is met and also detects failures.', expectedBenefit: 'Potential cycle-time reduction up to the difference between the fixed time and the real settle time; better fault detection.', risks: 'Removing a wait without a reliable feedback signal can cause the next motion to start too early.', requiredValidation: 'Confirm a reliable feedback signal exists; verify with the real gripper/process and a timeout path.', lines: longSleeps.map((s) => s.line) });
  }

  // 4. redundant instructions
  const dups: MotionStmt[] = [];
  for (let i = 1; i < discrete.length; i++) { const a = discrete[i - 1], b = discrete[i]; if (targetKey(a) === targetKey(b) && a.a === b.a && a.v === b.v && a.r === b.r && a.inFunction === b.inFunction && !model.statements.some((s) => s.line > a.line && s.line < b.line) && a.target.kind !== 'expression') dups.push(b); }
  if (dups.length) recs.push({ id: id(), category: 'motion', severity: 'suggestion', autoPatch: 'remove_duplicate', title: `${dups.length} consecutive identical move(s)`, currentCondition: `Lines ${dups.map((d) => d.line).join(', ')} repeat the previous move to the same target with identical parameters.`, proposedImprovement: 'Remove the duplicate instruction if no I/O action or wait between them depends on it.', technicalExplanation: 'A repeated move to the position the robot already reached adds a command-processing step with no motion.', expectedBenefit: 'Slightly shorter cycle and cleaner program.', risks: 'If the duplicate exists to re-assert a position (e.g., after a force mode or external disturbance), removing it changes behaviour.', requiredValidation: 'Review the surrounding logic and run in simulation or at reduced speed.', lines: dups.map((d) => d.line) });
  const sp = model.statements.filter((s) => s.type === 'set_payload') as Array<Stmt & { value?: number }>;
  const spLoop = sp.filter((s) => s.loopDepth > 0);
  if (spLoop.length > 1 && new Set(spLoop.map((s) => s.value)).size === 1) recs.push({ id: id(), category: 'maintainability', severity: 'info', title: 'Same payload set repeatedly inside a loop', currentCondition: `set_payload with identical mass at lines ${spLoop.map((s) => s.line).join(', ')}.`, proposedImprovement: 'Set the payload once (or only where the load actually changes).', technicalExplanation: 'Repeated identical payload assignments are redundant; payload should change only when the physical load changes.', expectedBenefit: 'Less clutter, lower risk of inconsistent values.', risks: 'Verify the payload really never changes between those lines.', requiredValidation: 'Review pick/release sequence.', lines: spLoop.map((s) => s.line) });

  // 5. repeated motion sequences
  const keys = discrete.map(targetKey);
  let found: { len: number; start: number; again: number } | null = null;
  for (let len = 6; len >= 3 && !found; len--) for (let i = 0; i + len <= keys.length && !found; i++) for (let j = i + len; j + len <= keys.length && !found; j++) if (keys.slice(i, i + len).join('|') === keys.slice(j, j + len).join('|')) found = { len, start: i, again: j };
  if (found) recs.push({ id: id(), category: 'organization', severity: 'suggestion', title: `Repeated motion sequence of ${found.len} moves`, currentCondition: `The sequence starting at line ${discrete[found.start].line} is repeated at line ${discrete[found.again].line}.`, proposedImprovement: 'Move the repeated sequence into a subprogram (function) and call it, passing differing parameters as arguments.', technicalExplanation: 'Duplicated sequences must be kept in sync by hand; a single subprogram reduces errors and program size.', expectedBenefit: 'Better maintainability and consistency; no direct cycle-time change.', risks: 'Refactoring can alter variable scope/ordering; do it in the PolyScope program tree or with a reviewed script change.', requiredValidation: 'Compare behaviour in simulation before replacing the sequence.', lines: [discrete[found.start].line, discrete[found.again].line] });

  // 6. readability / organization
  if (model.statements.length > 80 && model.functions.length <= 1) recs.push({ id: id(), category: 'organization', severity: 'info', title: 'Large program without subprograms', currentCondition: `${model.statements.length} statements and ${Math.max(0, model.functions.length - 1)} helper function(s).`, proposedImprovement: 'Split the program into named subprograms (pick, place, home, ...).', technicalExplanation: 'Named subprograms improve readability and make cycle-time work targeted.', expectedBenefit: 'Maintainability.', risks: 'None functionally if done carefully.', requiredValidation: 'Re-run the program in simulation after refactoring.', lines: [] });
  const called = new Set(model.statements.filter((s) => s.type === 'call').map((s) => (s as { name?: string }).name));
  const unused = model.functions.filter((f, i) => i > 0 && !called.has(f.name));
  if (unused.length) recs.push({ id: id(), category: 'maintainability', severity: 'info', title: `${unused.length} function(s) defined but never called`, currentCondition: unused.map((f) => `${f.name} (line ${f.line})`).join(', '), proposedImprovement: 'Remove unused functions or document why they exist (e.g. called from a thread or another script).', technicalExplanation: 'Dead code obscures the real program flow. UR GO only sees this program text, so calls from other scripts are not visible.', expectedBenefit: 'Readability.', risks: 'The function may be invoked from elsewhere (threads, other programs).', requiredValidation: 'Search the complete installation for calls.', lines: unused.map((f) => f.line) });

  // 7. movel -> movej hint (low-confidence)
  const manyMovel = discrete.filter((m) => m.fn === 'movel' && (m.r ?? 0) === 0).length;
  if (manyMovel >= 4) recs.push({ id: id(), category: 'cycle_time', severity: 'info', title: `${manyMovel} movel moves - confirm straight-line motion is required`, currentCondition: `${manyMovel} linear moves without blending.`, proposedImprovement: 'For moves in free space where a straight tool path is not required, movej is usually faster; keep movel for approach/depart and process paths.', technicalExplanation: 'Joint moves follow the axis-optimal path while linear moves force a Cartesian line, which often limits speed near singular regions.', expectedBenefit: 'Possible cycle-time reduction on free-space moves (unverified).', risks: 'Joint moves sweep a different path; clearance must be re-checked.', requiredValidation: 'Verify the new path is collision-free at reduced speed.', lines: discrete.filter((m) => m.fn === 'movel').map((m) => m.line) });

  const completeness = level === 'full' ? null : level === 'partial' ? 'Only a PARTIAL program was analysed. Findings may be incomplete and the program must not be described as fully inspected.' : `No program content was analysed (${PROGRAM_CONTEXT_LABEL[level]}).`;
  return {
    contextLevel: level, contextLabel: PROGRAM_CONTEXT_LABEL[level], completenessWarning: completeness,
    summary: { motionStatements: motions.length, waypoints: model.waypoints.length, functions: model.functions.length, loops, conditionals: ifs, sleepSeconds: Math.round(sleepSeconds * 100) / 100, blendedMoves: blended, unblendedMoves: discrete.length - blended },
    recommendations: recs,
    advisoryNotice: 'Recommendations are advisory. UR GO never modifies or runs programs on the controller. Every change needs your validation and approval.',
  };
}
