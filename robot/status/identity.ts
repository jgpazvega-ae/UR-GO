import { DashboardInfo, ModelFamily } from '../../shared/models/robot';
import { DataOrigin } from '../../shared/models/provenance';

export interface ModelInference { model: ModelFamily; basis: string }

/** Derives the robot family from Dashboard `get robot model` + software major version. Never invents a value. */
export function inferModel(d: DashboardInfo | null): ModelInference | null {
  if (!d || !d.robotModel) return null;
  const m = /^(?:UR)?\s*(3|5|10|16|20|30)\s*(e)?$/i.exec(d.robotModel.trim());
  if (!m) return { model: 'unknown', basis: `Dashboard reported "${d.robotModel}" (unrecognised)` };
  const n = m[1];
  const major = d.polyscopeVersion ? Number(/(\d+)\.\d+\.\d+/.exec(d.polyscopeVersion)?.[1]) : NaN;
  if (n === '20' || n === '30') return { model: (`UR${n}`) as ModelFamily, basis: `Dashboard "get robot model" = ${d.robotModel}` };
  const eSeries = !!m[2] || (Number.isFinite(major) && major >= 5);
  if (eSeries) return { model: (`UR${n}e`) as ModelFamily, basis: `Dashboard "get robot model" = ${d.robotModel}; PolyScope major ${Number.isFinite(major) ? major : '?'} implies e-Series` };
  return { model: (`UR${n}`) as ModelFamily, basis: `Dashboard "get robot model" = ${d.robotModel}; PolyScope major ${Number.isFinite(major) ? major : '?'}` };
}

export function parsePolyscopeVersion(v?: string): { product?: string; version?: string; major?: number } {
  if (!v) return {};
  const m = /^(\S+)\s+(\d+\.\d+\.\d+(?:\.\d+)?)/.exec(v.trim());
  return m ? { product: m[1], version: m[2], major: Number(m[2].split('.')[0]) } : {};
}

export function resolveOrigin(declared: 'real' | 'simulated' | 'auto', d: DashboardInfo | null): DataOrigin {
  if (declared === 'real') return 'real';
  if (declared === 'simulated') return 'simulated';
  if (d?.polyscopeVersion && /UR GO MOCK|SIMULATED/i.test(d.polyscopeVersion)) return 'simulated';
  return 'unknown';
}
