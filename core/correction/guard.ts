import { XmlElement, parseXml, canonical, normText } from './xml';

/**
 * SAFETY-ELEMENT GUARD (contract 2, not configurable).
 *
 * Compares ORIGINAL vs PROPOSED and rejects the proposal if anything safety-related differs. "Safety-related" means a NAME
 * (XML element name, attribute name, JSON key, or a `name`/`type`/`id`/`key` value that names a thing) or a VALUE/TEXT that
 * contains one of the words below. We do not try to understand the semantics: every safety-related item of each file is reduced to a
 * canonical string (with its ancestor path), and the two multisets must be identical. Consequences:
 *  - renaming a safety element/attribute, removing it, adding one, moving it to another parent, hiding it in a comment,
 *    or changing any value inside it => rejected;
 *  - attribute re-ordering, quote style, entity vs literal vs CDATA spelling, indentation => harmless (canonical form is equal).
 * Over-rejection is intended: a false "touches safety" only costs the user a manual edit; a false "safe" is not acceptable.
 */
export const SAFETY_NAME_RE = /safety|checksum|limit|plane|password|joint[\s_-]*limits?|(?:tool|elbow)[\s_-]*(?:force|speed)|stop|reduced/i;
export const isSafetyName = (s: string) => SAFETY_NAME_RE.test(s);
/** Attributes / keys whose VALUE is the name of the element (e.g. `<Feature name="SafetyPlane1">`). */
const NAMING_KEYS = new Set(['name', 'type', 'id', 'key', 'class', 'kind', 'label']);

export interface GuardResult { ok: boolean; detail: string; touched: string[] }

function xmlItems(root: XmlElement): string[] {
  const items: string[] = [];
  const walk = (el: XmlElement, parent: string) => {
    const p = `${parent}/${el.name}`;
    const named = isSafetyName(el.name) || el.attrs.some(([k, v]) => NAMING_KEYS.has(k.toLowerCase()) && isSafetyName(v));
    if (named) { items.push(`${p} := ${canonical(el)}`); return; } // the whole subtree is protected
    for (const [k, v] of el.attrs) if (isSafetyName(k) || isSafetyName(v)) items.push(`${p}/@${k} = ${JSON.stringify(v)}`);
    let txt = ''; for (const c of el.children) if (c.type === 'text') txt += c.value;
    const t = normText(txt); if (t && isSafetyName(t)) items.push(`${p}/#text = ${JSON.stringify(t)}`);
    for (const c of el.children) if (c.type === 'el') walk(c, p);
  };
  walk(root, '');
  return items;
}

const canonJson = (v: unknown): string => {
  if (Array.isArray(v)) return '[' + v.map(canonJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + canonJson((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v);
};
function jsonItems(root: unknown): string[] {
  const items: string[] = [];
  const walk = (v: unknown, p: string) => {
    if (Array.isArray(v)) { for (const x of v) walk(x, p + '[]'); return; }
    if (typeof v === 'string') { if (isSafetyName(v)) items.push(`${p} = ${JSON.stringify(v)}`); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (Object.entries(o).some(([k, x]) => NAMING_KEYS.has(k.toLowerCase()) && typeof x === 'string' && isSafetyName(x))) { items.push(`${p} := ${canonJson(o)}`); return; }
    for (const [k, x] of Object.entries(o)) {
      if (isSafetyName(k)) items.push(`${p}.${k} := ${canonJson(x)}`);
      else walk(x, `${p}.${k}`);
    }
  };
  walk(root, '$');
  return items;
}

/** Code part of a URScript line (comment after an unquoted "#" removed), whitespace-normalised. */
function scriptCode(line: string): string {
  let q = ''; let out = '';
  for (const c of line) { if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '#') break; out += c; }
  return normText(out);
}
function scriptItems(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map(scriptCode).filter((l) => l && isSafetyName(l));
}

function diffMultisets(a: string[], b: string[]): string[] {
  const cnt = new Map<string, number>();
  for (const x of a) cnt.set(x, (cnt.get(x) ?? 0) + 1);
  for (const x of b) cnt.set(x, (cnt.get(x) ?? 0) - 1);
  const out: string[] = [];
  for (const [k, n] of cnt) { if (n > 0) out.push(`removed or changed: ${k.slice(0, 160)}`); else if (n < 0) out.push(`added or changed: ${k.slice(0, 160)}`); }
  return out;
}

export type GuardFormat = 'xml' | 'json' | 'script';

/** Runs the guard. A file that cannot be parsed is rejected (the guard cannot prove it is safe). */
export function safetyGuard(format: GuardFormat, original: string, proposed: string): GuardResult {
  let a: string[], b: string[];
  if (format === 'xml') {
    const pa = parseXml(original), pb = parseXml(proposed);
    if (!pa.ok || !pb.ok) return { ok: false, detail: 'cannot be checked: ' + (!pa.ok ? 'original' : 'proposed') + ' is not well-formed XML', touched: [] };
    a = xmlItems(pa.root); b = xmlItems(pb.root);
    if ((pa.doctype ?? '') !== (pb.doctype ?? '')) b.push('DOCTYPE changed');
  } else if (format === 'json') {
    let ja: unknown, jb: unknown;
    try { ja = JSON.parse(original); jb = JSON.parse(proposed); } catch { return { ok: false, detail: 'cannot be checked: not valid JSON', touched: [] }; }
    a = jsonItems(ja); b = jsonItems(jb);
  } else { a = scriptItems(original); b = scriptItems(proposed); }
  const touched = diffMultisets(a, b);
  return touched.length
    ? { ok: false, detail: `the change touches ${touched.length} safety-related item(s); safety settings are never modified by UR GO`, touched: touched.slice(0, 20) }
    : { ok: true, detail: `${a.length} safety-related item(s) found, all unchanged`, touched: [] };
}
