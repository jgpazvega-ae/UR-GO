import { ModelFamily } from '../../shared/models/robot';

/** Conservative caps applied to every GENERATED motion. They are review defaults, not robot limits: the controller's safety system always has the last word. */
export interface MotionLimits {
  maxLinSpeedMs: number; maxLinAccelMs2: number; maxJointSpeedRads: number; maxJointAccelRads2: number;
  maxPayloadKg: number;
  /** Optional box (base frame, metres) every taught/target position must lie inside. */
  workspace?: { min: [number, number, number]; max: [number, number, number] };
}
export const DEFAULT_LIMITS: MotionLimits = { maxLinSpeedMs: 0.25, maxLinAccelMs2: 0.6, maxJointSpeedRads: 1.05, maxJointAccelRads2: 1.4, maxPayloadKg: 5 };

/** Official maximum reach in metres (UR e-Series / UR20 / UR30 datasheets). A target farther than this from the base origin can never be reached. */
export const REACH_M: Partial<Record<ModelFamily, number>> = { UR3e: 0.5, UR5e: 0.85, UR10e: 1.3, UR16e: 0.9, UR20: 1.75, UR30: 1.3 };

export type ParamType = 'number' | 'integer' | 'boolean' | 'pose' | 'poselist' | 'vec3' | 'joints' | 'enum' | 'string';
export interface ParamDef {
  key: string; label: string; type: ParamType; required?: boolean; default?: unknown;
  min?: number; max?: number; unit?: string; options?: string[]; help?: string;
}
export interface BuildCtx {
  p: Record<string, any>;
  limits: MotionLimits;
  clamps: string[]; warnings: string[];
  /** Emit a linear move with clamped speed/accel. */
  movel(pose: number[], v: number, a: number, comment?: string): string;
  movej(joints: number[], comment?: string): string;
  /** Clamped speed / acceleration values for hand-written motion lines (records any clamp). */
  cv(v: number): number; ca(a: number): number;
  pose(p: number[]): string;
  above(p: number[], h: number): number[];
}
export interface RoutineTemplate {
  id: string; name: string; category: string; description: string;
  params: ParamDef[];
  /** Returns the body lines of `def ...()` (already indented by 2 spaces). */
  build(c: BuildCtx): string[];
}
export interface TaughtPoint { name: string; pose: number[]; joints?: number[]; capturedAt: string; origin: 'real' | 'simulated' | 'unknown' }
export type CompileResult =
  | { ok: true; templateId: string; script: string; params: Record<string, unknown>; warnings: string[]; clamps: string[]; summary: { motions: number; lines: number } }
  | { ok: false; errors: string[] };
