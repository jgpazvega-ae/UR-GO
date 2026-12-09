import { DataOrigin } from './provenance';

/** Robot mode (RTDE `robot_mode`). Source: UR "Real-Time Data Exchange (RTDE) Guide". */
export const ROBOT_MODE: Record<number, string> = {
  [-1]: 'NO_CONTROLLER', 0: 'DISCONNECTED', 1: 'CONFIRM_SAFETY', 2: 'BOOTING', 3: 'POWER_OFF', 4: 'POWER_ON',
  5: 'IDLE', 6: 'BACKDRIVE', 7: 'RUNNING', 8: 'UPDATING_FIRMWARE',
};
/** Safety mode (RTDE `safety_mode`). */
export const SAFETY_MODE: Record<number, string> = {
  1: 'NORMAL', 2: 'REDUCED', 3: 'PROTECTIVE_STOP', 4: 'RECOVERY', 5: 'SAFEGUARD_STOP', 6: 'SYSTEM_EMERGENCY_STOP',
  7: 'ROBOT_EMERGENCY_STOP', 8: 'VIOLATION', 9: 'FAULT', 10: 'VALIDATE_JOINT_ID', 11: 'UNDEFINED_SAFETY_MODE',
  12: 'AUTOMATIC_MODE_SAFEGUARD_STOP', 13: 'SYSTEM_THREE_POSITION_ENABLING_STOP',
};
/** Runtime state (RTDE `runtime_state`). */
export const RUNTIME_STATE: Record<number, string> = {
  0: 'STOPPING', 1: 'STOPPED', 2: 'PLAYING', 3: 'PAUSING', 4: 'PAUSED', 5: 'RESUMING',
};

export const SAFETY_MODE_PROTECTIVE_STOP = 3;
export const SAFETY_MODES_EMERGENCY = [6, 7];

export type Vec3 = [number, number, number];
export type Vec6 = [number, number, number, number, number, number];

/** Raw numeric RTDE sample (only variables the controller actually supports are present). */
export interface RtdeSample {
  /** Controller timestamp in seconds (RTDE `timestamp`), when available. */
  timestamp?: number;
  /** Wall-clock time (ms epoch) when UR GO received the sample. */
  receivedAt: number;
  values: Record<string, number | number[] | boolean>;
}

export interface DashboardInfo {
  robotMode?: string;
  safetyStatus?: string;
  programState?: string; // e.g. "STOPPED /programs/x.urp"
  loadedProgram?: string; // e.g. "/programs/pick_place.urp"
  loadedProgramName?: string;
  polyscopeVersion?: string; // e.g. "URSoftware 5.12.0.1101574 (...)"
  serialNumber?: string;
  robotModel?: string; // e.g. "UR5"
  isRunning?: boolean;
  remoteControl?: boolean;
  /** Which dashboard queries failed or are unsupported on this software version. */
  unsupported: string[];
}

export interface ConnectionStatus {
  host: string;
  rtde: { state: 'disconnected' | 'connecting' | 'connected' | 'error'; lastError?: string; protocol?: number; frequencyHz?: number; unsupportedVariables: string[]; controllerVersion?: string };
  dashboard: { state: 'disconnected' | 'connecting' | 'connected' | 'error'; lastError?: string };
  /** Primary-interface message stream (read-only port). 'disabled' = not used on this platform / by configuration. */
  primary?: { state: 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error'; lastError?: string; port?: number };
  origin: DataOrigin;
}

export type ControllerMessageKind = 'version' | 'text' | 'safety_mode' | 'error_code' | 'key' | 'runtime_exception' | 'popup' | 'other' | 'malformed';
/** A message the CONTROLLER itself published on the primary interface (UR Primary/Secondary Client Interface, Robot Message packages). */
export interface ControllerMessage {
  id: string;
  /** Wall-clock ms when UR GO received it. Use this for ordering/windows: the unit of the controller timestamp is not specified by UR. */
  receivedAt: number;
  /** Raw uint64 timestamp from the package (unit unspecified in UR's document). */
  controllerTimestamp?: number;
  source: number;
  sourceName?: string;
  robotMessageType: number;
  kind: ControllerMessageKind;
  /** Report level of error_code messages (UR 'Report Levels'). */
  level?: 'info' | 'warning' | 'violation' | 'fault' | 'unknown';
  code?: number;
  argument?: number;
  title?: string;
  /** Text exactly as sent by the controller (control characters removed). UR GO never rewrites or explains it. */
  text?: string;
  safetyModeType?: number;
  safetyModeName?: string;
  reportDataType?: number;
  reportData?: number;
  scriptLine?: number;
  scriptColumn?: number;
  warning?: boolean;
  error?: boolean;
  blocking?: boolean;
  version?: string;
  /** Why a package could not be decoded (kind = 'malformed'). */
  detail?: string;
}

export type ModelFamily = 'UR3e' | 'UR5e' | 'UR10e' | 'UR16e' | 'UR20' | 'UR30' | 'UR3' | 'UR5' | 'UR10' | 'unknown';
