import { ModelFamily } from '../../shared/models/robot';
import { parseURScript } from '../../robot/program/urscript';
import { RATED_PAYLOAD_KG } from '../diagnostics/installation';
import { checkProgramErrors } from '../diagnostics/program-errors';
import { BuildCtx, CompileResult, DEFAULT_LIMITS, MotionLimits, ParamDef, REACH_M, RoutineTemplate, TaughtPoint } from './types';
import { TEMPLATES } from './templates';

export const listTemplates = () => TEMPLATES.map(({ build, ...t }) => t);
export const getTemplate = (id: string): RoutineTemplate | undefined => TEMPLATES.find((t) => t.id === id);

const f5 = (x: number) => String(Math.round(x * 1e5) / 1e5);
const isNums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((e) => typeof e === 'number' && Number.isFinite(e));

export interface CompileOptions { limits?: Partial<MotionLimits>; taught?: Record<string, TaughtPoint>; model?: ModelFamily | null; now?: Date }

/**
 * Deterministic routine compiler. The LLM (or a person) only supplies PARAMETERS; this code produces the URScript, so the model never writes
 * code that runs. Output is advisory text: nothing is sent to a controller. Every value is validated and every motion is clamped to `limits`.
 */
export function compileRoutine(templateId: string, raw: Record<string, unknown>, opt: CompileOptions = {}): CompileResult {
  const t = getTemplate(templateId); if (!t) return { ok: false, errors: [`unknown template "${templateId}"`] };
  const limits: MotionLimits = { ...DEFAULT_LIMITS, ...(opt.limits ?? {}) };
  const rated = opt.model ? RATED_PAYLOAD_KG[opt.model] : undefined; if (rated !== undefined) limits.maxPayloadKg = Math.min(limits.maxPayloadKg, rated);
  const errors: string[] = []; const warnings: string[] = []; const clamps: string[] = []; const p: Record<string, any> = {};
  const resolvePose = (v: unknown, key: string): number[] | undefined => {
    if (typeof v === 'string' && v.startsWith('@')) { const tp = opt.taught?.[v.slice(1)]; if (!tp) { errors.push(`${key}: taught point "${v.slice(1)}" does not exist`); return; } if (tp.origin !== 'real') warnings.push(`${key}: point "${tp.name}" was captured from ${tp.origin.toUpperCase()} data - do not use on a real robot`); return tp.pose; }
    if (isNums(v, 6)) return v; errors.push(`${key}: must be a pose [x,y,z,rx,ry,rz] (metres, radians) or a taught point "@name"`); return;
  };
  for (const d of t.params as ParamDef[]) {
    let v = raw[d.key]; if (v === undefined || v === null || v === '') { if (d.default !== undefined) v = d.default; else if (d.required) { errors.push(`${d.key} (${d.label}) is required`); continue; } else continue; }
    switch (d.type) {
      case 'number': case 'integer': {
        const n = typeof v === 'string' ? Number(v) : v; if (typeof n !== 'number' || !Number.isFinite(n)) { errors.push(`${d.key}: must be a number`); break; }
        if (d.type === 'integer' && !Number.isInteger(n)) { errors.push(`${d.key}: must be an integer`); break; }
        if (d.min !== undefined && n < d.min) { errors.push(`${d.key}: ${n} is below the minimum ${d.min}`); break; } if (d.max !== undefined && n > d.max) { errors.push(`${d.key}: ${n} is above the maximum ${d.max}`); break; }
        p[d.key] = n; break; }
      case 'boolean': if (typeof v !== 'boolean') errors.push(`${d.key}: must be true or false`); else p[d.key] = v; break;
      case 'pose': { const r = resolvePose(v, d.key); if (r) p[d.key] = r; break; }
      case 'poselist': { if (!Array.isArray(v) || v.length < 1 || v.length > (d.max ?? 50)) { errors.push(`${d.key}: needs 1..${d.max ?? 50} poses`); break; } const arr = v.map((x, i) => resolvePose(x, `${d.key}[${i}]`)); if (arr.every(Boolean)) p[d.key] = arr; break; }
      case 'vec3': if (!isNums(v, 3)) errors.push(`${d.key}: must be [x,y,z] in metres`); else p[d.key] = v; break;
      case 'joints': if (!isNums(v, 6)) errors.push(`${d.key}: must be 6 joint angles in radians`); else p[d.key] = v; break;
      case 'enum': if (typeof v !== 'string' || !(d.options ?? []).includes(v)) errors.push(`${d.key}: must be one of ${(d.options ?? []).join(', ')}`); else p[d.key] = v; break;
      case 'string': p[d.key] = String(v).slice(0, 200); break;
    }
  }
  if (typeof p.payloadKg === 'number' && p.payloadKg > limits.maxPayloadKg) errors.push(`payloadKg ${p.payloadKg} exceeds the allowed maximum ${limits.maxPayloadKg} kg${rated !== undefined ? ` (rated payload of ${opt.model})` : ''}`);
  // geometric sanity of every pose-like parameter
  const reach = opt.model ? REACH_M[opt.model] : undefined; const ws = limits.workspace;
  const checkPos = (pose: number[], label: string) => {
    const [x, y, z] = pose; if (reach !== undefined && Math.hypot(x, y, z) > reach) errors.push(`${label}: ${f5(Math.hypot(x, y, z))} m from the base is outside the ${opt.model} reach (${reach} m)`);
    if (ws && (x < ws.min[0] || y < ws.min[1] || z < ws.min[2] || x > ws.max[0] || y > ws.max[1] || z > ws.max[2])) errors.push(`${label}: position is outside the configured workspace box`);
  };
  for (const d of t.params) { const v = p[d.key]; if (d.type === 'pose' && v) checkPos(v, d.key); if (d.type === 'poselist' && v) (v as number[][]).forEach((q, i) => checkPos(q, `${d.key}[${i}]`)); }
  if (errors.length) return { ok: false, errors };

  let motions = 0;
  const ctx: BuildCtx = {
    p, limits, clamps, warnings,
    cv: (v) => { const x = Math.min(v, limits.maxLinSpeedMs); if (x < v) clamps.push(`linear speed ${v} m/s limited to ${x} m/s`); return x; },
    ca: (a) => { const x = Math.min(a, limits.maxLinAccelMs2); if (x < a) clamps.push(`linear acceleration ${a} m/s^2 limited to ${x} m/s^2`); return x; },
    pose: (q) => `p[${q.map(f5).join(',')}]`,
    above: (q, h) => [q[0], q[1], q[2] + h, q[3], q[4], q[5]],
    movel(pose, v, a, comment) {
      const cv = Math.min(v, limits.maxLinSpeedMs), ca = Math.min(a, limits.maxLinAccelMs2);
      if (cv < v) clamps.push(`linear speed ${v} m/s limited to ${cv} m/s`); if (ca < a) clamps.push(`linear acceleration ${a} m/s^2 limited to ${ca} m/s^2`);
      motions++; return `movel(${ctx.pose(pose)}, a=${f5(ca)}, v=${f5(cv)})${comment ? '  # ' + comment : ''}`;
    },
    movej(j, comment) {
      const v = Math.min(0.6, limits.maxJointSpeedRads), a = Math.min(0.8, limits.maxJointAccelRads2); motions++;
      return `movej([${j.map(f5).join(',')}], a=${f5(a)}, v=${f5(v)})${comment ? '  # ' + comment : ''}`;
    },
  };
  const body = t.build(ctx);
  const name = 'ur_go_' + t.id;
  const script = [
    `# Generated by UR GO - template: ${t.name} - ${(opt.now ?? new Date()).toISOString()}`,
    '# ADVISORY ONLY. UR GO has NOT run this program and never sends programs to the controller.',
    '# Review it, simulate it (URSim) and test at reduced speed with the emergency stop within reach before any production use.',
    `# Parameters: ${JSON.stringify(p)}`,
    `def ${name}():`, ...body.map((l) => (l ? '  ' + l : l)), 'end', '',
  ].join('\n');
  // self-check: the generated text must parse cleanly and have no static errors
  const model = parseURScript(script);
  if (!model.balanced || !model.hasMainFunction) return { ok: false, errors: ['internal error: generated script is not well-formed (please report)'] };
  const own = checkProgramErrors(model, script).filter((x) => x.severity === 'error');
  if (own.length) return { ok: false, errors: own.map((x) => `internal error: generated script failed static check: ${x.message}`) };
  return { ok: true, templateId: t.id, script, params: p, warnings: [...new Set(warnings)], clamps: [...new Set(clamps)], summary: { motions, lines: script.split('\n').length } };
}
