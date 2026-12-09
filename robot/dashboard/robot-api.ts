import { DashboardInfo } from '../../shared/models/robot';

/**
 * PolyScope X "Robot API" (REST) - READ-ONLY source, the PolyScope X counterpart of the PolyScope 5 Dashboard queries.
 * Base: http://<host>/universal-robots/robot-api  (OpenAPI "PolyScope X - Robot API", SDK documentation v0.22).
 *
 * The Robot API also contains write operations (set robot state, set program state, load program, shutdown, popups...).
 * UR GO never calls them: only the GET paths below can be requested, enforced by `assertRobotApiPath`.
 */
export const ROBOT_API_READ_ONLY_PATHS = [
  '/system/v1/information',
  '/versions/v1/',
  '/robotstate/v1/robotmode',
  '/robotstate/v1/safetymode',
  '/program/v1/loaded',
  '/program/v1/state',
  '/programs/v1/',
] as const;
export type RobotApiPath = (typeof ROBOT_API_READ_ONLY_PATHS)[number];

export function assertRobotApiPath(p: string): asserts p is RobotApiPath {
  if (!(ROBOT_API_READ_ONLY_PATHS as readonly string[]).includes(p)) throw new Error(`Robot API path not allowlisted (UR GO is read-only): "${p.slice(0, 60)}"`);
}

export class RobotApiClient {
  constructor(private baseUrl: string, private timeoutMs = 3000) {}

  /** GET only. */
  async get(p: RobotApiPath): Promise<any> {
    assertRobotApiPath(p);
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const r = await fetch(this.baseUrl.replace(/\/+$/, '') + p, { method: 'GET', signal: ac.signal, headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`Robot API ${p} -> HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (ac.signal.aborted) throw new Error(`Robot API ${p} timed out (${this.baseUrl})`);
      throw e instanceof Error ? e : new Error(String(e));
    } finally { clearTimeout(t); }
  }
}

/** Maps the Robot API answers onto the same DashboardInfo structure the rest of UR GO uses. Unsupported endpoints are listed, never guessed. */
export async function collectRobotApiInfo(c: RobotApiClient): Promise<DashboardInfo> {
  const info: DashboardInfo = { unsupported: [] };
  let anyOk = false; let lastErr: Error | null = null;
  const ask = async (p: RobotApiPath): Promise<any | null> => { try { const r = await c.get(p); anyOk = true; return r; } catch (e) { lastErr = e as Error; info.unsupported.push(p); return null; } };
  const info1 = await ask('/system/v1/information');
  if (info1) { info.serialNumber = info1.serialNumber; info.robotModel = info1.robotType; }
  const v = await ask('/versions/v1/');
  if (v) info.polyscopeVersion = `PolyScopeX ${v.marketingVersion} (baseline ${v.baselineVersion})`;
  const rm = await ask('/robotstate/v1/robotmode'); if (rm) info.robotMode = rm.mode;
  const sm = await ask('/robotstate/v1/safetymode'); if (sm) info.safetyStatus = sm.mode;
  const lp = await ask('/program/v1/loaded'); if (lp && lp.name) { info.loadedProgram = lp.name; info.loadedProgramName = lp.name; }
  const st = await ask('/program/v1/state'); if (st) { info.programState = st.state; info.isRunning = /running|playing/i.test(st.state); }
  if (!anyOk) throw lastErr ?? new Error('Robot API not reachable');
  return info;
}
