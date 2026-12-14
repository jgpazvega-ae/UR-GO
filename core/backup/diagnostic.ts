import * as crypto from 'crypto';
import { RobotContext } from '../context/state';
import { InstallationReview } from '../diagnostics/installation';
import { OptimizationReport } from '../recommendations/optimizer';
import { RobotEvent } from '../../robot/monitoring/monitor';

/**
 * "Diagnose" step of the Diagnose + Backup flow (see docs/backup.md).
 * Pure function over data the Core ALREADY reads read-only (context, installation review, program analysis,
 * controller messages, monitored events). It never talks to the controller itself and never writes anything.
 */
export type StepStatus = 'ok' | 'partial' | 'unavailable';
export type StepId = 'robot' | 'safety' | 'program' | 'installation' | 'messages' | 'protective-stops' | 'files';
export interface DiagnosticStep { id: StepId; label: string; status: StepStatus; detail: string }
export interface DiagnosticFinding { severity: 'info' | 'verify' | 'warning'; title: string; detail: string }
export interface Diagnostic {
  id: string; at: string; overall: StepStatus;
  steps: DiagnosticStep[];
  summary: {
    robotModel: string | null; software: string | null; serial: string | null; robotMode: string; safetyMode: string;
    programName: string | null; programContext: 'none' | 'name' | 'partial' | 'full';
    controllerMessages: number; protectiveStops: number; dataOrigin: 'live' | 'simulated';
  };
  findings: DiagnosticFinding[];
  missing: string[];
}

export interface DiagnosticInput {
  context: RobotContext;
  installation: InstallationReview | null;
  program: OptimizationReport | null;
  events: RobotEvent[];
  /** Program files currently staged for the next backup (uploaded by the URCap or the web UI). */
  stagedFiles: Array<{ name: string; kind: string }>;
}

const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const PROGRAM_CONTEXT = { full: 'full', partial: 'partial', name_only: 'name', unavailable: 'none' } as const;

export function buildDiagnostic(inp: DiagnosticInput): Diagnostic {
  const ctx = inp.context; const R = ctx.robot;
  const rtde = ctx.connection.rtde.state === 'connected'; const dash = ctx.connection.dashboard.state === 'connected';
  const steps: DiagnosticStep[] = []; const findings: DiagnosticFinding[] = []; const missing: string[] = [];

  // 1. robot identity + connection
  const model = str(R.robotModel.value), software = str(R.controllerSoftware.value), serial = str(R.serialNumber.value);
  const idKnown = [model, software, serial].filter(Boolean).length;
  steps.push({ id: 'robot', label: 'Robot identity and connection', status: rtde && dash && idKnown === 3 ? 'ok' : rtde || dash ? 'partial' : 'unavailable',
    detail: `RTDE ${ctx.connection.rtde.state}, Dashboard ${ctx.connection.dashboard.state}; model ${model ?? 'unknown'}, software ${software ?? 'unknown'}, serial ${serial ?? 'unknown'}` });
  if (!rtde && !dash) missing.push('Robot connection (RTDE and Dashboard not connected)');

  // 2. robot / safety mode (read only; UR GO never changes them)
  const robotMode = str(R.robotMode.value), safetyMode = str(R.safetyMode.value);
  steps.push({ id: 'safety', label: 'Robot and safety mode', status: robotMode && safetyMode ? 'ok' : robotMode || safetyMode ? 'partial' : 'unavailable',
    detail: robotMode || safetyMode ? `Robot mode ${robotMode ?? 'unknown'}, safety mode ${safetyMode ?? 'unknown'}` : 'No live RTDE sample: robot and safety mode cannot be read' });
  if (R.protectiveStop.value === true) findings.push({ severity: 'warning', title: 'A protective stop is active', detail: 'Find and remove the cause before resuming. UR GO never clears or bypasses a protective stop.' });
  if (R.emergencyStop.value === true) findings.push({ severity: 'warning', title: 'An emergency stop is active', detail: 'UR GO never releases or bypasses an emergency stop.' });
  if (safetyMode && !['NORMAL', 'REDUCED'].includes(safetyMode) && R.protectiveStop.value !== true && R.emergencyStop.value !== true) findings.push({ severity: 'verify', title: `Safety mode is ${safetyMode}`, detail: 'Check the pendant for the reason.' });

  // 3. program
  const level = ctx.program.level; const programContext = PROGRAM_CONTEXT[level];
  const programName = ctx.program.loadedProgramName ?? ctx.program.importedProgram?.name ?? null;
  steps.push({ id: 'program', label: 'Program', status: level === 'full' ? 'ok' : level === 'unavailable' ? 'unavailable' : 'partial', detail: `${ctx.program.levelLabel}${programName ? ': ' + programName : ''}. ${ctx.program.caveat}` });
  if (inp.program) for (const r of inp.program.recommendations.filter((x) => x.severity === 'review').slice(0, 5)) findings.push({ severity: 'verify', title: r.title, detail: r.currentCondition });

  // 4. installation
  const inst = inp.installation;
  steps.push({ id: 'installation', label: 'Installation (payload / TCP)', status: ctx.installation.available ? 'ok' : inst && inst.availableInputs.length ? 'partial' : 'unavailable',
    detail: ctx.installation.available ? 'Installation data imported by the user' : inst && inst.availableInputs.length ? `Only live values available: ${inst.availableInputs.join(', ')}` : 'No installation data and no live payload values' });
  if (inst) for (const f of inst.findings.filter((x) => x.id !== 'none')) findings.push({ severity: f.severity, title: f.title, detail: f.detail });

  // 5. controller messages (read-only primary interface)
  const pstate = ctx.connection.primary?.state ?? 'disabled'; const msgs = ctx.controllerMessages.items;
  steps.push({ id: 'messages', label: 'Controller messages', status: pstate === 'connected' ? 'ok' : msgs.length ? 'partial' : 'unavailable', detail: `${msgs.length} recent message(s); stream ${ctx.controllerMessages.stream}` });
  const errs = msgs.filter((m) => m.level === 'error' || m.level === 'fault' || m.level === 'violation');
  if (errs.length) findings.push({ severity: 'warning', title: `${errs.length} controller error message(s) in the recent log`, detail: errs.slice(-3).map((m) => `${m.code !== undefined ? 'C' + m.code + (m.argument !== undefined ? 'A' + m.argument : '') + ' ' : ''}${m.title ?? m.text ?? m.kind}`).join(' | ') });

  // 6. protective stops recorded since monitoring started
  const stops = inp.events.filter((e) => e.type === 'protective_stop');
  steps.push({ id: 'protective-stops', label: 'Protective stops', status: rtde ? 'ok' : stops.length ? 'partial' : 'unavailable', detail: rtde ? `${stops.length} protective stop(s) recorded since UR GO started monitoring` : `Not monitoring (no RTDE); ${stops.length} recorded earlier` });
  if (stops.length) findings.push({ severity: 'verify', title: `${stops.length} protective stop(s) recorded`, detail: 'See the protective-stop report for confirmed facts and unverified hypotheses.' });

  // 7. program files from the controller's disk (read by the URCap or picked by the user; UR GO never reads the controller disk itself)
  const files = inp.stagedFiles; const programFiles = files.filter((f) => f.kind === 'program' || f.kind === 'script');
  steps.push({ id: 'files', label: 'Program files', status: programFiles.length ? 'ok' : files.length ? 'partial' : 'unavailable', detail: files.length ? `${files.length} file(s) ready for backup: ${files.slice(0, 6).map((f) => f.name).join(', ')}${files.length > 6 ? ', …' : ''}` : 'No program files provided yet (the URCap or the user can add .urp/.script/.installation files)' });
  if (!files.length) missing.push('Program files (.urp/.script/.installation) - none provided');

  for (const m of ctx.missing) missing.push(m);
  const sts = steps.map((s) => s.status);
  const overall: StepStatus = sts.every((s) => s === 'ok') ? 'ok' : sts.every((s) => s === 'unavailable') ? 'unavailable' : 'partial';
  return {
    id: 'd_' + crypto.randomBytes(4).toString('hex'), at: new Date().toISOString(), overall, steps,
    summary: { robotModel: model, software, serial, robotMode: robotMode ?? 'unavailable', safetyMode: safetyMode ?? 'unavailable', programName, programContext,
      controllerMessages: msgs.length, protectiveStops: stops.length, dataOrigin: ctx.dataOrigin === 'simulated' ? 'simulated' : 'live' },
    findings, missing: [...new Set(missing)],
  };
}
