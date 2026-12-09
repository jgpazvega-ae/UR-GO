/**
 * Provenance model. Every datum UR GO shows to the user or to the LLM is tagged with where it came from,
 * so that the assistant can distinguish verified robot data from hypotheses and from missing information.
 */
export type Provenance =
  | 'verified_robot' // read live from the controller through a supported interface
  | 'program' // derived from program content provided to UR GO (import / export)
  | 'installation' // derived from installation information provided to UR GO
  | 'historical' // recorded earlier by UR GO (event history)
  | 'hypothesis' // AI/rule generated, NOT verified
  | 'unavailable'; // not exposed by the robot / interface / not provided

/** Whether the data comes from a real controller or from the built-in simulator (mock). */
export type DataOrigin = 'real' | 'simulated' | 'unknown';

export interface Fact<T> {
  /** Human-readable label, e.g. "Robot mode". */
  label: string;
  value: T | null;
  provenance: Provenance;
  /** Interface/variable the value came from, e.g. "RTDE:robot_mode". */
  source?: string;
  /** Free text, e.g. why unavailable. */
  note?: string;
}

export function fact<T>(label: string, value: T | null | undefined, provenance: Provenance, source?: string, note?: string): Fact<T> {
  if (value === null || value === undefined) {
    return { label, value: null, provenance: 'unavailable', source, note: note ?? 'Not exposed by the connected interface' };
  }
  return { label, value, provenance, source, note };
}

export type ProgramContextLevel = 'full' | 'partial' | 'name_only' | 'unavailable';

export const PROGRAM_CONTEXT_LABEL: Record<ProgramContextLevel, string> = {
  full: 'Full program available',
  partial: 'Partial program available',
  name_only: 'Program name only',
  unavailable: 'Program unavailable',
};
