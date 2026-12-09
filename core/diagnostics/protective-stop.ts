import { RobotEvent } from '../../robot/monitoring/monitor';
import { RtdeSample, ROBOT_MODE } from '../../shared/models/robot';
import { ProgramModel, MotionStmt } from '../../robot/program/urscript';
import { InstallationInfo } from '../../robot/installation/installation';
import { median, norm, max, r2 } from './stats';

export type Confidence = 'low' | 'moderate';
export interface PotentialCause { rank: number; title: string; basis: 'measured' | 'configuration' | 'history' | 'program'; evidence: string[] }
export interface ControllerMessageView { at: string; offsetSeconds: number; source: string; kind: string; level?: string; code?: number; argument?: number; title?: string; text?: string; safetyMode?: string; scriptLine?: number }
export interface ProtectiveStopReport {
  eventId: string;
  detectedAt: string;
  origin: string;
  /** Things that are directly observed/recorded. */
  confirmedFacts: string[];
  /** Causes that are supported by at least one piece of measured/recorded evidence, but NOT proven. */
  potentialCauses: PotentialCause[];
  /** Ideas that cannot be supported or excluded from the available data. */
  unverifiedHypotheses: Array<{ title: string; howToCheck: string }>;
  confidence: { level: Confidence; rationale: string };
  /** Messages the controller itself published around the stop (primary interface), verbatim. UR GO does not interpret codes. Empty = none captured. */
  controllerMessages: ControllerMessageView[];
  recommendedActions: string[];
  historicalComparison: string[];
  candidateMovementsToReview: Array<{ line: number; text: string; reason: string }>;
  dataQuality: { preEventSamples: number; postEventSamples: number; windowSeconds: number; missingVariables: string[] };
  limitations: string[];
  safetyNotice: string;
}

export const SAFETY_NOTICE = 'UR GO is advisory and read-only. It never clears, bypasses or restarts after a protective stop and never changes safety settings. Resolve the root cause physically and follow the robot manual and your risk assessment before resuming operation.';

const series = (samples: RtdeSample[], name: string): number[][] => samples.map((s) => s.values[name]).filter((v): v is number[] => Array.isArray(v));
const scal = (samples: RtdeSample[], name: string): number[] => samples.map((s) => s.values[name]).filter((v): v is number => typeof v === 'number');

export interface DiagInput {
  event: RobotEvent;
  previousStops: RobotEvent[];
  program?: ProgramModel | null;
  installation?: InstallationInfo | null;
}

export function analyzeProtectiveStop(inp: DiagInput): ProtectiveStopReport {
  const { event } = inp;
  const pre = event.evidence; const post = event.after;
  const causes: Omit<PotentialCause, 'rank'>[] = [];
  const facts: string[] = [];
  const missing: string[] = [];
  const limits: string[] = [
    'Cause analysis is inferred from telemetry only; controller messages (when present) are quoted verbatim and are not interpreted by UR GO.',
    'Telemetry is down-sampled; very short transients before the stop may not be visible.',
  ];

  facts.push(`Safety mode transition detected: ${event.from ?? '?'} -> ${event.to ?? '?'} at ${new Date(event.detectedAt).toISOString()}.`);
  if (event.controllerTime !== undefined) facts.push(`Controller timestamp: ${r2(event.controllerTime)} s.`);
  if (event.origin === 'simulated') facts.push('DATA ORIGIN: SIMULATED controller (not a physical robot).');
  if (event.programName) facts.push(`Program loaded on the controller (Dashboard): ${event.programName}.`);
  else missing.push('loaded program name');
  const last = pre.length ? pre[pre.length - 1] : null;
  if (last && typeof last.values.robot_mode === 'number') facts.push(`Robot mode at detection: ${ROBOT_MODE[last.values.robot_mode as number] ?? last.values.robot_mode}.`);

  const cm = (event.messages ?? []).filter((m) => m.kind !== 'version').sort((a, b) => a.receivedAt - b.receivedAt).slice(-12);
  const controllerMessages: ControllerMessageView[] = cm.map((m) => ({ at: new Date(m.receivedAt).toISOString(), offsetSeconds: r2((m.receivedAt - event.detectedAt) / 1000), source: m.sourceName ?? String(m.source), kind: m.kind, level: m.level, code: m.code, argument: m.argument, title: m.title, text: m.text ?? m.detail, safetyMode: m.safetyModeName, scriptLine: m.scriptLine }));
  if (controllerMessages.length) facts.push(`The controller published ${controllerMessages.length} message(s) around this event (quoted verbatim in CONTROLLER MESSAGES).`);
  else limits.push('No controller messages were captured around this event (primary interface unavailable or disabled, or the controller published none). The reason shown on the teach pendant is the authoritative source.');
  const windowSeconds = pre.length > 1 ? r2((pre[pre.length - 1].receivedAt - pre[0].receivedAt) / 1000) : 0;
  if (pre.length < 5) limits.push('Very little pre-event history was available (monitoring had just started or the sample rate is low).');

  // --- Force / current spike -------------------------------------------------
  const forces = series(pre, 'actual_TCP_force');
  if (forces.length >= 6) {
    const mags = forces.map((f) => norm(f.slice(0, 3)));
    const cut = Math.max(3, Math.floor(mags.length * 0.7));
    const baseline = median(mags.slice(0, cut)); const tail = mags.slice(cut); const peak = max(tail);
    facts.push(`TCP force magnitude: baseline ${r2(baseline)} N, peak ${r2(peak)} N in the last ${tail.length} pre-event samples.`);
    if (peak > Math.max(15, baseline * 3 + 8)) causes.push({ basis: 'measured', title: 'Unexpected external force / contact or mechanical resistance on the tool or arm', evidence: [`TCP force rose from ~${r2(baseline)} N to ${r2(peak)} N just before the stop.`] });
    if (baseline > 10) causes.push({ basis: 'measured', title: 'Payload / center-of-gravity / TCP configuration requires verification', evidence: [`Even before the event, the TCP force estimate averaged ${r2(baseline)} N, which can indicate that the configured payload or COG does not match the physical tool.`] });
  } else missing.push('actual_TCP_force');

  const currents = series(pre, 'actual_current');
  if (currents.length >= 6) {
    const cut = Math.max(3, Math.floor(currents.length * 0.7));
    const perJointPeakRatio = [0, 1, 2, 3, 4, 5].map((j) => { const base = median(currents.slice(0, cut).map((c) => c[j])); const pk = max(currents.slice(cut).map((c) => c[j])); return { j, base, pk, ratio: base > 0 ? pk / base : 0 }; });
    const worst = perJointPeakRatio.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    facts.push(`Largest joint current increase: joint ${worst.j + 1} from ~${r2(worst.base)} A to ${r2(worst.pk)} A (x${r2(worst.ratio)}).`);
    if (worst.ratio > 2.5) {
      const ex = causes.find((c) => c.title.startsWith('Unexpected external force'));
      const line = `Joint ${worst.j + 1} current increased x${r2(worst.ratio)} before the stop (higher torque demand).`;
      if (ex) ex.evidence.push(line); else causes.push({ basis: 'measured', title: 'High torque demand on one or more joints (collision, resistance, or aggressive motion)', evidence: [line] });
    }
  } else missing.push('actual_current');

  // --- Speed / acceleration --------------------------------------------------
  const tcpSpeeds = series(pre, 'actual_TCP_speed').map((v) => norm(v.slice(0, 3)));
  if (tcpSpeeds.length >= 3) {
    const pk = max(tcpSpeeds.slice(-Math.max(3, Math.floor(tcpSpeeds.length / 3))));
    facts.push(`Peak TCP linear speed in the final third of the pre-event window: ${r2(pk)} m/s.`);
    if (pk > 1.0) causes.push({ basis: 'measured', title: 'High TCP velocity during the last movement should be reviewed', evidence: [`TCP speed reached ${r2(pk)} m/s shortly before the stop.`] });
    // crude acceleration estimate from consecutive stored samples
    const accs: number[] = []; for (let i = 1; i < pre.length; i++) { const a = pre[i - 1].values.actual_TCP_speed, b = pre[i].values.actual_TCP_speed; if (Array.isArray(a) && Array.isArray(b)) { const dt = (pre[i].receivedAt - pre[i - 1].receivedAt) / 1000; if (dt > 0.05) accs.push(Math.abs(norm((b as number[]).slice(0, 3)) - norm((a as number[]).slice(0, 3))) / dt); } }
    if (accs.length) { const pa = max(accs.slice(-Math.max(3, Math.floor(accs.length / 3)))); facts.push(`Peak estimated TCP acceleration (from down-sampled data): ${r2(pa)} m/s^2.`); if (pa > 4) causes.push({ basis: 'measured', title: 'High acceleration during the last movement should be reviewed', evidence: [`Estimated TCP acceleration ${r2(pa)} m/s^2 (coarse estimate from down-sampled telemetry).`] }); }
  } else missing.push('actual_TCP_speed');

  // --- Payload ----------------------------------------------------------------
  const payload = scal(pre, 'payload'); const lastPayload = payload.length ? payload[payload.length - 1] : undefined;
  if (lastPayload !== undefined) {
    facts.push(`Active payload mass reported by the controller: ${r2(lastPayload)} kg.`);
    if (lastPayload === 0) causes.push({ basis: 'configuration', title: 'Payload configuration requires verification (active payload mass is 0 kg)', evidence: ['The controller reports 0 kg active payload. If a tool or workpiece is mounted, the configured payload may be incomplete.'] });
    const instPayload = inp.installation?.payloads?.find((p) => p.active)?.massKg;
    if (instPayload !== undefined && Math.abs(instPayload - lastPayload) > 0.2) causes.push({ basis: 'configuration', title: 'Active payload differs from the imported installation', evidence: [`Controller active payload ${r2(lastPayload)} kg vs imported installation active payload ${r2(instPayload)} kg.`] });
  } else missing.push('payload');

  // --- Singularity proximity (very coarse) -----------------------------------
  const lastQ = last && Array.isArray(last.values.actual_q) ? (last.values.actual_q as number[]) : null;
  const lastTcp = last && Array.isArray(last.values.actual_TCP_pose) ? (last.values.actual_TCP_pose as number[]) : null;
  if (lastQ) {
    const near: string[] = [];
    if (Math.abs(Math.sin(lastQ[4])) < 0.08) near.push(`wrist (joint 5 = ${r2((lastQ[4] * 180) / Math.PI)} deg)`);
    if (Math.abs(Math.sin(lastQ[2])) < 0.08) near.push(`elbow (joint 3 = ${r2((lastQ[2] * 180) / Math.PI)} deg)`);
    if (lastTcp && Math.hypot(lastTcp[0], lastTcp[1]) < 0.06) near.push('shoulder (TCP close to the base axis)');
    if (near.length) causes.push({ basis: 'measured', title: 'Possible singularity proximity', evidence: [`Last known configuration is close to a ${near.join(' and ')} singularity.`] });
  } else missing.push('actual_q');

  // --- Temperature -------------------------------------------------------------
  const temps = series(pre, 'joint_temperatures'); if (temps.length) { const t = temps[temps.length - 1]; facts.push(`Joint temperatures at detection (C): ${t.map(r2).join(', ')}.`); }

  // --- After-event behaviour ---------------------------------------------------
  const postSpeeds = series(post, 'actual_TCP_speed').map((v) => norm(v.slice(0, 3)));
  if (postSpeeds.length) facts.push(`After the stop (${post.length} samples) peak TCP speed was ${r2(max(postSpeeds))} m/s${max(postSpeeds) < 0.01 ? ' (arm at rest)' : ''}.`);

  // --- History ------------------------------------------------------------------
  const hist: string[] = [];
  if (inp.previousStops.length) {
    hist.push(`${inp.previousStops.length} earlier protective stop(s) recorded by UR GO in this session/history.`);
    const here = lastTcp;
    for (const p of inp.previousStops.slice(-5)) {
      const pl = p.evidence[p.evidence.length - 1]; const pt = pl && Array.isArray(pl.values.actual_TCP_pose) ? (pl.values.actual_TCP_pose as number[]) : null;
      if (here && pt) { const d = Math.hypot(here[0] - pt[0], here[1] - pt[1], here[2] - pt[2]); hist.push(`Event ${p.id} (${new Date(p.detectedAt).toISOString()}): TCP was ${r2(d * 1000)} mm from the current event position${d < 0.05 ? ' - SAME AREA' : ''}.`); if (d < 0.05) causes.push({ basis: 'history', title: 'Recurring stop at a similar TCP position (possible physical interference or waypoint issue at that location)', evidence: [`Earlier event ${p.id} occurred ${r2(d * 1000)} mm away.`] }); }
      if (p.programName && event.programName && p.programName === event.programName) hist.push(`Event ${p.id} occurred with the same program (${p.programName}).`);
    }
  } else hist.push('No earlier protective stop recorded: no historical comparison possible.');

  // --- Program context ------------------------------------------------------------
  const review: ProtectiveStopReport['candidateMovementsToReview'] = [];
  if (inp.program) {
    const motions = inp.program.statements.filter((s): s is MotionStmt => s.type === 'motion');
    const scored = motions.map((m) => ({ m, score: (m.fn === 'movej' ? (m.a ?? 1.4) / 1.4 + (m.v ?? 1.05) / 1.05 : (m.a ?? 1.2) / 1.2 + (m.v ?? 0.25) / 0.25) })).sort((a, b) => b.score - a.score).slice(0, 3);
    for (const { m } of scored) review.push({ line: m.line, text: m.raw, reason: 'Among the most aggressive motion parameters in the provided program. UR GO cannot tell which line was executing at the time of the stop.' });
    limits.push('UR GO does not know which program line was executing at the stop; "candidate movements" are ranked only by motion parameters.');
  } else limits.push('No program text was provided, so no movement-level review is possible.');

  // --- Hypotheses --------------------------------------------------------------------
  const hyp: ProtectiveStopReport['unverifiedHypotheses'] = [];
  hyp.push({ title: 'Mechanical wear or increased joint friction', howToCheck: 'Compare joint currents with earlier healthy runs; review joint temperatures; follow the maintenance guidance in the manual.' });
  hyp.push({ title: 'Interference from external equipment or the work environment', howToCheck: 'Inspect cables, fixtures, parts, conveyors or people-safe zones along the trajectory without bypassing any safety function.' });
  hyp.push({ title: 'Application interference (part pickup/placement geometry, tolerance or fixture shift)', howToCheck: 'Inspect the physical workpiece position and review waypoints near the stop location.' });
  if (!causes.length) hyp.unshift({ title: 'Cause not visible in the available telemetry', howToCheck: 'Read the protective stop message/log on the teach pendant (the controller states the reason) and compare it with this report.' });

  // --- Rank / confidence ------------------------------------------------------------
  const weight = (c: Omit<PotentialCause, 'rank'>) => (c.basis === 'measured' ? 3 : c.basis === 'history' ? 2 : 1) + c.evidence.length;
  const ranked = causes.sort((a, b) => weight(b) - weight(a)).map((c, i) => ({ ...c, rank: i + 1 }));
  const measuredCount = ranked.filter((c) => c.basis === 'measured').length;
  const strongest = ranked[0];
  const level: Confidence = strongest && (strongest.evidence.length >= 2 || measuredCount >= 2) && pre.length >= 10 ? 'moderate' : 'low';
  const rationale = !ranked.length ? 'No cause is supported by the available data.' : level === 'moderate'
    ? 'More than one independent telemetry indication supports the leading factor(s). Confidence is capped at "moderate": a physical inspection is always required to confirm the cause.'
    : 'Evidence is limited (few indications or short history). Treat the listed factors as leads to check, not as conclusions.';

  const actions = [
    'Read the protective stop reason on the teach pendant and compare it with the factors above.',
    'Verify the physical payload (tool + workpiece) and center of gravity against the configured values.',
    'Inspect the robot application and trajectory for physical interference (fixtures, cables, parts, external equipment).',
    'Review the movement executing at the time of the stop and its acceleration/velocity settings.',
    'Compare with historical events (same program, same location, same payload).',
    'Do not bypass, mute or reset safety functions to continue; remove the underlying cause first.',
  ];

  return {
    eventId: event.id, detectedAt: new Date(event.detectedAt).toISOString(), origin: event.origin,
    confirmedFacts: facts, potentialCauses: ranked, unverifiedHypotheses: hyp, confidence: { level, rationale }, controllerMessages, recommendedActions: actions,
    historicalComparison: hist, candidateMovementsToReview: review,
    dataQuality: { preEventSamples: pre.length, postEventSamples: post.length, windowSeconds, missingVariables: missing }, limitations: limits, safetyNotice: SAFETY_NOTICE,
  };
}

export function reportToText(r: ProtectiveStopReport): string {
  const L: string[] = [];
  L.push('PROTECTIVE STOP DETECTED' + (r.origin === 'simulated' ? '  [SIMULATED DATA]' : ''));
  L.push(`Event ${r.eventId} at ${r.detectedAt}`, '', 'CONFIRMED FACTS (recorded):', ...r.confirmedFacts.map((f) => ' - ' + f));
  if (r.controllerMessages.length) {
    L.push('', 'CONTROLLER MESSAGES (verbatim from the robot via the primary interface; UR GO does not interpret codes):');
    for (const m of r.controllerMessages) L.push(` - [${m.offsetSeconds >= 0 ? '+' : ''}${m.offsetSeconds}s] ${m.source} ${m.kind}${m.level ? ' ' + m.level : ''}${m.code !== undefined ? ` code ${m.code}${m.argument !== undefined ? '/' + m.argument : ''}` : ''}${m.safetyMode ? ' -> ' + m.safetyMode : ''}${m.scriptLine !== undefined ? ' line ' + m.scriptLine : ''}${m.title ? ' "' + m.title + '"' : ''}${m.text ? ': ' + m.text : ''}`);
  }
  L.push('', 'POTENTIAL CAUSES (supported by data, not proven):');
  if (!r.potentialCauses.length) L.push(' - none supported by the available data');
  r.potentialCauses.forEach((c) => { L.push(` ${c.rank}. ${c.title}  [${c.basis}]`); c.evidence.forEach((e) => L.push('      evidence: ' + e)); });
  L.push('', 'UNVERIFIED HYPOTHESES:', ...r.unverifiedHypotheses.map((h) => ` - ${h.title} -> ${h.howToCheck}`));
  L.push('', `CONFIDENCE: ${r.confidence.level.toUpperCase()} - ${r.confidence.rationale}`, '', 'RECOMMENDED ACTIONS:', ...r.recommendedActions.map((a) => ' * ' + a));
  L.push('', 'HISTORY:', ...r.historicalComparison.map((h) => ' - ' + h));
  if (r.candidateMovementsToReview.length) L.push('', 'MOVEMENTS TO REVIEW:', ...r.candidateMovementsToReview.map((m) => ` - line ${m.line}: ${m.text}`));
  L.push('', 'LIMITATIONS:', ...r.limitations.map((x) => ' - ' + x), '', r.safetyNotice);
  return L.join('\n');
}
