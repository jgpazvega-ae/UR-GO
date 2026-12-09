/** UR forward kinematics (standard DH) to make simulated TCP data consistent with simulated joints. SIMULATION USE ONLY. */
export const DH = {
  UR5e: { d: [0.1625, 0, 0, 0.1333, 0.0997, 0.0996], a: [0, -0.425, -0.3922, 0, 0, 0], alpha: [Math.PI / 2, 0, 0, Math.PI / 2, -Math.PI / 2, 0] },
} as const;

type M = number[][];
const mul = (A: M, B: M): M => A.map((_, i) => B[0].map((__, j) => A[i].reduce((s, _k, k) => s + A[i][k] * B[k][j], 0)));

export function fk(q: number[], p: { d: readonly number[]; a: readonly number[]; alpha: readonly number[] } = DH.UR5e): number[] {
  let T: M = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 6; i++) {
    const ct = Math.cos(q[i]), st = Math.sin(q[i]), ca = Math.cos(p.alpha[i]), sa = Math.sin(p.alpha[i]);
    T = mul(T, [[ct, -st * ca, st * sa, p.a[i] * ct], [st, ct * ca, -ct * sa, p.a[i] * st], [0, sa, ca, p.d[i]], [0, 0, 0, 1]]);
  }
  const R = [T[0].slice(0, 3), T[1].slice(0, 3), T[2].slice(0, 3)];
  const tr = R[0][0] + R[1][1] + R[2][2];
  const angle = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
  let rv = [0, 0, 0];
  if (angle > 1e-9) {
    const s = 2 * Math.sin(angle);
    rv = [(R[2][1] - R[1][2]) / s * angle, (R[0][2] - R[2][0]) / s * angle, (R[1][0] - R[0][1]) / s * angle];
  }
  return [T[0][3], T[1][3], T[2][3], rv[0], rv[1], rv[2]];
}
