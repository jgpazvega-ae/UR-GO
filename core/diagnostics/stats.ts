export const median = (a: number[]): number => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const norm = (v: number[]): number => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
export const max = (a: number[]): number => (a.length ? Math.max(...a) : NaN);
export const r2 = (x: number): number => Math.round(x * 100) / 100;
