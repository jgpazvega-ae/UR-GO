import { Fact, fact, ProgramContextLevel, PROGRAM_CONTEXT_LABEL, DataOrigin } from '../../shared/models/provenance';
import { ROBOT_MODE, SAFETY_MODE, RUNTIME_STATE, ConnectionStatus, RtdeSample } from '../../shared/models/robot';
import { RobotConnector } from '../../shared/interfaces/robot';
import { inferModel, parsePolyscopeVersion } from '../../robot/status/identity';
import { CANDIDATE_OUTPUTS } from '../../robot/rtde/variables';
import { ProgramModel, parseURScript, classifyProgramContext } from '../../robot/program/urscript';
import { InstallationInfo } from '../../robot/installation/installation';
import { MonitoringEngine } from '../../robot/monitoring/monitor';

export interface ImportedProgram { name: string; text: string; model: ProgramModel; userMarkedComplete: boolean; importedAt: number; sha256: string }

/** Holder for user-provided program and installation material (read-only inputs to analysis). */
export class ContextStores {
  program: ImportedProgram | null = null;
  installation: { info: InstallationInfo; importedAt: number } | null = null;
}

export interface RobotContext {
  generatedAt: string;
  dataOrigin: DataOrigin;
  originNote: string;
  connection: ConnectionStatus;
  robot: Record<string, Fact<unknown>>;
  motion: Record<string, Fact<unknown>>;
  application: Record<string, Fact<unknown>>;
  program: {
    level: ProgramContextLevel;
    levelLabel: string;
    loadedProgramName: string | null;
    importedProgram: null | { name: string; lines: number; motionStatements: number; functions: number; waypoints: number; userMarkedComplete: boolean; importedAt: string; sha256: string; parseWarnings: string[] };
    caveat: string;
  };
  installation: { available: boolean; info: InstallationInfo | null; note: string };
  /** Messages published by the controller itself on the read-only primary interface (most recent last). */
  controllerMessages: { stream: string; items: Array<{ at: string; source: string; kind: string; level?: string; code?: number; argument?: number; title?: string; text?: string; safetyMode?: string; scriptLine?: number }> };
  system: { unsupportedRtdeVariables: string[]; unsupportedDashboardQueries: string[]; recentEvents: Array<{ id: string; type: string; at: string; summary: string }> };
  /** Everything the assistant must treat as unknown. */
  missing: string[];
}

const r = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const rv = (v: unknown, d = 4): number[] | null => (Array.isArray(v) ? (v as number[]).map((x) => r(x, d)) : null);
const deg = (v: unknown): number[] | null => (Array.isArray(v) ? (v as number[]).map((x) => r((x * 180) / Math.PI, 2)) : null);

export function buildRobotContext(connector: RobotConnector, stores: ContextStores, monitor: MonitoringEngine): RobotContext {
  const st = connector.status();
  const dash = connector.dashboard();
  const s: RtdeSample | null = connector.latest();
  const v = s?.values ?? {};
  const liveRtde = st.rtde.state === 'connected' && s !== null;
  const age = s ? Date.now() - s.receivedAt : null;
  const stale = age !== null && age > 5000;
  const src = (name: string) => `RTDE:${name}`;
  const rtde = <T,>(label: string, name: string, f: (x: any) => T | null) => fact<T>(label, liveRtde && !stale && name in v ? f(v[name]) : null, 'verified_robot', src(name), liveRtde ? (name in v ? (stale ? 'Last sample is stale' : undefined) : `Variable "${name}" is not provided by this controller`) : 'No live RTDE connection');

  const model = inferModel(dash);
  const ps = parsePolyscopeVersion(dash?.polyscopeVersion);
  // Safety-relevant facts are only reported from a LIVE, FRESH sample; a cached sample after a disconnect must never look current.
  const fresh = liveRtde && !stale;
  const safetyNum = fresh && typeof v.safety_mode === 'number' ? v.safety_mode : undefined;
  const robotNum = fresh && typeof v.robot_mode === 'number' ? v.robot_mode : undefined;
  const runtimeNum = fresh && typeof v.runtime_state === 'number' ? v.runtime_state : undefined;

  const dFact = <T,>(label: string, val: T | null | undefined, name: string) => fact<T>(label, st.dashboard.state === 'connected' ? val ?? null : null, 'verified_robot', `Dashboard:${name}`, st.dashboard.state !== 'connected' ? 'No Dashboard connection' : val == null ? 'Command not supported or returned nothing' : undefined);

  const robot: RobotContext['robot'] = {
    robotModel: fact('Robot model', model && model.model !== 'unknown' ? model.model : null, 'verified_robot', 'Dashboard:get robot model', model ? model.basis : 'Dashboard model query unavailable'),
    controllerSoftware: dFact('PolyScope / controller software', dash?.polyscopeVersion, 'PolyscopeVersion'),
    polyscopeVersion: fact('PolyScope version', ps.version ?? null, 'verified_robot', 'Dashboard:PolyscopeVersion'),
    rtdeControllerVersion: fact('RTDE controller version', st.rtde.controllerVersion ?? null, 'verified_robot', 'RTDE:GET_URCONTROL_VERSION'),
    serialNumber: dFact('Serial number', dash?.serialNumber, 'get serial number'),
    robotMode: rtde('Robot mode', 'robot_mode', (x) => ROBOT_MODE[x] ?? `UNKNOWN(${x})`),
    safetyMode: rtde('Safety mode', 'safety_mode', (x) => SAFETY_MODE[x] ?? `UNKNOWN(${x})`),
    programRuntimeState: rtde('Program runtime state', 'runtime_state', (x) => RUNTIME_STATE[x] ?? `UNKNOWN(${x})`),
    powerState: fact('Power state', robotNum === undefined ? null : robotNum <= 3 ? 'powered off / booting' : robotNum === 4 ? 'power on (brakes engaged)' : 'powered on', 'verified_robot', 'derived from RTDE:robot_mode'),
    protectiveStop: fact('Protective stop active', safetyNum === undefined ? null : safetyNum === 3, 'verified_robot', 'derived from RTDE:safety_mode'),
    emergencyStop: fact('Emergency stop active', safetyNum === undefined ? null : safetyNum === 6 || safetyNum === 7, 'verified_robot', 'derived from RTDE:safety_mode'),
    remoteControl: dFact('Remote control enabled', dash?.remoteControl, 'is in remote control'),
    activeErrorsAndWarnings: fact('Active errors / warnings', null, 'verified_robot', 'Primary interface', 'Not summarised as a single value; see "Controller messages" (verbatim log from the read-only primary interface, when connected)'),
  };

  const motion: RobotContext['motion'] = {
    actualJointPositionsRad: rtde('Actual joint positions (rad)', 'actual_q', (x) => rv(x)),
    actualJointPositionsDeg: rtde('Actual joint positions (deg)', 'actual_q', (x) => deg(x)),
    targetJointPositionsRad: rtde('Target joint positions (rad)', 'target_q', (x) => rv(x)),
    actualJointVelocitiesRadS: rtde('Actual joint velocities (rad/s)', 'actual_qd', (x) => rv(x)),
    actualTcpPose: rtde('Actual TCP pose [x,y,z (m), rx,ry,rz (rad)] in base frame', 'actual_TCP_pose', (x) => rv(x)),
    targetTcpPose: rtde('Target TCP pose', 'target_TCP_pose', (x) => rv(x)),
    tcpSpeed: rtde('TCP speed [m/s..., rad/s...]', 'actual_TCP_speed', (x) => rv(x)),
    tcpForce: rtde('Generalized TCP force [N..., Nm...]', 'actual_TCP_force', (x) => rv(x, 2)),
    jointCurrentsA: rtde('Joint currents (A)', 'actual_current', (x) => rv(x, 3)),
    jointTemperaturesC: rtde('Joint temperatures (C)', 'joint_temperatures', (x) => rv(x, 1)),
    toolInformation: fact('Tool information', fresh && typeof v.tool_mode === 'number' ? { toolMode: v.tool_mode } : null, 'verified_robot', 'RTDE:tool_mode'),
  };

  const application: RobotContext['application'] = {
    loadedProgram: dFact('Loaded program (Dashboard)', dash?.loadedProgram ?? null, 'get loaded program'),
    programStateDashboard: dFact('Program state (Dashboard)', dash?.programState, 'programState'),
    speedScaling: rtde('Speed scaling', 'speed_scaling', (x) => r(x, 3)),
    payloadMassKg: rtde('Active payload mass (kg)', 'payload', (x) => r(x, 3)),
    payloadCogM: rtde('Active payload center of gravity (m)', 'payload_cog', (x) => rv(x)),
    activeTcp: fact('Active TCP offset', null, 'unavailable', undefined, 'RTDE does not expose the TCP offset; provide the installation (JSON import) to compare'),
    features: fact('Feature definitions', stores.installation?.info.features ?? null, 'installation', 'imported installation', 'Not exposed live; only from an imported installation'),
  };

  const imp = stores.program;
  const level = classifyProgramContext({ loadedName: dash?.loadedProgramName ?? null, imported: imp ? { model: imp.model, userMarkedComplete: imp.userMarkedComplete } : null });
  const prog: RobotContext['program'] = {
    level, levelLabel: PROGRAM_CONTEXT_LABEL[level], loadedProgramName: dash?.loadedProgramName ?? null,
    importedProgram: imp ? {
      name: imp.name, lines: imp.model.totalLines, motionStatements: imp.model.statements.filter((x) => x.type === 'motion').length,
      functions: imp.model.functions.length, waypoints: imp.model.waypoints.length, userMarkedComplete: imp.userMarkedComplete,
      importedAt: new Date(imp.importedAt).toISOString(), sha256: imp.sha256, parseWarnings: imp.model.parseWarnings,
    } : null,
    caveat: level === 'full' ? 'Program text was provided by the user. UR GO cannot verify that it is identical to what is loaded on the controller.'
      : level === 'partial' ? 'Only a fragment/incomplete program text is available. Do NOT claim to have inspected the complete program.'
      : level === 'name_only' ? 'Only the program name is known (Dashboard). The program content is not accessible through RTDE/Dashboard; import an exported URScript to analyse it.'
      : 'No program information is available.',
  };

  const events = monitor.getEvents().slice(-8).map((e) => ({ id: e.id, type: e.type, at: new Date(e.detectedAt).toISOString(), summary: e.summary }));

  const pstate = st.primary?.state ?? 'disabled';
  const cmsgs = connector.messages().filter((m) => m.kind !== 'version').slice(-10).map((m) => ({ at: new Date(m.receivedAt).toISOString(), source: m.sourceName ?? String(m.source), kind: m.kind, level: m.level, code: m.code, argument: m.argument, title: m.title, text: (m.text ?? m.detail)?.slice(0, 300), safetyMode: m.safetyModeName, scriptLine: m.scriptLine }));
  const controllerMessages = { stream: pstate === 'connected' ? 'connected (read-only primary interface)' : pstate === 'disabled' ? 'not used (disabled or unsupported on this platform)' : `not connected (${pstate}${st.primary?.lastError ? ': ' + st.primary.lastError : ''})`, items: cmsgs };

  const ctx: RobotContext = {
    generatedAt: new Date().toISOString(),
    dataOrigin: st.origin,
    originNote: st.origin === 'simulated' ? 'ALL robot values come from a SIMULATOR / mock controller, not from a physical robot.' : st.origin === 'real' ? 'Values were read from a controller declared as real.' : 'Origin (real robot vs simulator) is not declared.',
    connection: st,
    robot, motion, application, program: prog,
    installation: { available: !!stores.installation, info: stores.installation?.info ?? null, note: stores.installation ? 'Installation data was provided by the user via import (not read from the controller).' : 'No installation data available. The installation file is not exposed through RTDE/Dashboard.' },
    controllerMessages,
    system: { unsupportedRtdeVariables: st.rtde.unsupportedVariables, unsupportedDashboardQueries: dash?.unsupported ?? [], recentEvents: events },
    missing: [],
  };
  const miss = new Set<string>();
  for (const group of [ctx.robot, ctx.motion, ctx.application]) for (const f of Object.values(group)) if (f.provenance === 'unavailable' || f.value === null) miss.add(`${f.label}${f.note ? ' - ' + f.note : ''}`);
  if (pstate !== 'connected') miss.add('Controller error/warning messages (primary interface ' + (pstate === 'disabled' ? 'not used' : 'not connected') + ')');
  if (!ctx.installation.available) miss.add('Installation information (TCP, payload set, features, safety configuration)');
  if (level !== 'full') miss.add(`Program content (${prog.levelLabel})`);
  miss.add('Safety configuration parameters (limits, planes) - not exposed through read-only interfaces; UR GO never reads or changes them');
  ctx.missing = [...miss];
  return ctx;
}

export const RTDE_VARIABLE_COUNT = CANDIDATE_OUTPUTS.length;

export function importProgram(name: string, text: string, userMarkedComplete: boolean, sha256: string): ImportedProgram {
  return { name, text, model: parseURScript(text), userMarkedComplete, importedAt: Date.now(), sha256 };
}
