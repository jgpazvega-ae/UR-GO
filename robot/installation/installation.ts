import { Vec3, Vec6 } from '../../shared/models/robot';

/** Installation data provided TO UR GO (JSON import). The live controller does not expose the installation file through RTDE/Dashboard. */
export interface InstallationInfo {
  name?: string;
  tcps?: Array<{ name: string; pose: Vec6; active?: boolean }>;
  payloads?: Array<{ name: string; massKg: number; cog?: Vec3; active?: boolean }>;
  features?: Array<{ name: string; type: 'base' | 'plane' | 'point' | 'line' | 'other'; pose?: Vec6 }>;
  mounting?: { description?: string; tiltDeg?: number };
  toolDescription?: string;
  workpieceDescription?: string;
  /** Free text, e.g. "gripper 1.1 kg + part 0.8 kg". Used only to ask the engineer to verify the payload. */
  notes?: string;
}

export function validateInstallation(x: unknown): { ok: true; value: InstallationInfo } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return { ok: false, errors: ['installation must be a JSON object'] };
  const o = x as Record<string, unknown>;
  const isNums = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every((e) => typeof e === 'number' && Number.isFinite(e));
  const out: InstallationInfo = {};
  if (typeof o.name === 'string') out.name = o.name.slice(0, 120);
  if (o.tcps !== undefined) {
    if (!Array.isArray(o.tcps)) errors.push('tcps must be an array');
    else out.tcps = o.tcps.flatMap((t: any, i) => (typeof t?.name === 'string' && isNums(t.pose, 6) ? [{ name: t.name.slice(0, 80), pose: t.pose as Vec6, active: !!t.active }] : (errors.push(`tcps[${i}] invalid (needs name and 6-number pose)`), [])));
  }
  if (o.payloads !== undefined) {
    if (!Array.isArray(o.payloads)) errors.push('payloads must be an array');
    else out.payloads = o.payloads.flatMap((p: any, i) => (typeof p?.name === 'string' && typeof p.massKg === 'number' && p.massKg >= 0 && p.massKg < 1000 && (p.cog === undefined || isNums(p.cog, 3)) ? [{ name: p.name.slice(0, 80), massKg: p.massKg, cog: p.cog as Vec3 | undefined, active: !!p.active }] : (errors.push(`payloads[${i}] invalid`), [])));
  }
  if (o.features !== undefined) {
    if (!Array.isArray(o.features)) errors.push('features must be an array');
    else out.features = o.features.flatMap((f: any) => (typeof f?.name === 'string' ? [{ name: f.name.slice(0, 80), type: ['base', 'plane', 'point', 'line'].includes(f.type) ? f.type : 'other', pose: isNums(f.pose, 6) ? (f.pose as Vec6) : undefined }] : []));
  }
  for (const k of ['toolDescription', 'workpieceDescription', 'notes'] as const) if (typeof o[k] === 'string') out[k] = (o[k] as string).slice(0, 500);
  if (o.mounting && typeof o.mounting === 'object') out.mounting = { description: String((o.mounting as any).description ?? '').slice(0, 200) || undefined, tiltDeg: typeof (o.mounting as any).tiltDeg === 'number' ? (o.mounting as any).tiltDeg : undefined };
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}
