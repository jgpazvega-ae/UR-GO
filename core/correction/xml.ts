/**
 * Minimal, dependency-free XML well-formedness checker + tree builder (enough for UR `.urp` / `.installation` XML).
 *
 * It is deliberately small and strict where it matters for safety:
 * - exactly one root element, matching start/end tags, unique attribute names, quoted attribute values without "<";
 * - only the five predefined entities and numeric character references; any other entity is an error
 *   (no DTD entity expansion: a DOCTYPE is recorded verbatim so callers can refuse a new one);
 * - comments and processing instructions are dropped from the tree, CDATA becomes text (so a value moved into CDATA
 *   compares equal to the same value written with entities).
 * "Tolerant" only means: any whitespace layout, attribute order, either quote style, BOM, and an XML declaration are accepted.
 */
export interface XmlElement { type: 'el'; name: string; attrs: Array<[string, string]>; children: XmlNode[]; line: number }
export interface XmlText { type: 'text'; value: string }
export type XmlNode = XmlElement | XmlText;
export type XmlParse = { ok: true; root: XmlElement; doctype: string | null } | { ok: false; error: string; line: number };

const NAME_RE = /^[\p{L}_:][\p{L}\p{N}._:\-·]*$/u;
const NAME_CHAR = /[\p{L}\p{N}._:\-·]/u;
const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string | null {
  let bad = false;
  const out = s.replace(/&([^;&\s]{0,32});|&/g, (m, ent: string | undefined) => {
    if (ent === undefined) { bad = true; return m; }
    if (ent in PREDEFINED) return PREDEFINED[ent];
    const n = /^#x([0-9a-fA-F]{1,6})$/.exec(ent) ? parseInt(ent.slice(2), 16) : /^#([0-9]{1,7})$/.exec(ent) ? parseInt(ent.slice(1), 10) : NaN;
    if (Number.isNaN(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) { bad = true; return m; }
    return String.fromCodePoint(n);
  });
  return bad ? null : out;
}

export function parseXml(src: string, limits: { maxDepth?: number; maxNodes?: number } = {}): XmlParse {
  const maxDepth = limits.maxDepth ?? 256, maxNodes = limits.maxNodes ?? 500_000;
  let s = src; if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  let i = 0; let line = 1; let nodes = 0;
  const fail = (error: string): XmlParse => ({ ok: false, error, line });
  const advance = (to: number) => { for (let k = i; k < to; k++) if (s.charCodeAt(k) === 10) line++; i = to; };
  const stack: XmlElement[] = []; let root: XmlElement | null = null; let doctype: string | null = null; let seenRootEnd = false;

  if (s.startsWith('<?xml') && /^<\?xml[\s?]/.test(s)) {
    const e = s.indexOf('?>'); if (e < 0) return fail('unterminated XML declaration'); advance(e + 2);
  }
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    const textEnd = lt < 0 ? s.length : lt;
    if (textEnd > i) {
      const raw = s.slice(i, textEnd);
      if (!stack.length) { if (raw.trim()) return fail(root ? 'text after the root element' : 'text before the root element'); }
      else { const v = decodeEntities(raw); if (v === null) return fail('invalid or undefined entity reference in text'); stack[stack.length - 1].children.push({ type: 'text', value: v }); }
      advance(textEnd);
    }
    if (i >= s.length) break;
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) return fail('unterminated comment'); advance(e + 3); continue; }
    if (s.startsWith('<![CDATA[', i)) {
      if (!stack.length) return fail('CDATA outside the root element');
      const e = s.indexOf(']]>', i + 9); if (e < 0) return fail('unterminated CDATA section');
      stack[stack.length - 1].children.push({ type: 'text', value: s.slice(i + 9, e) }); advance(e + 3); continue;
    }
    if (s.startsWith('<?', i)) {
      const e = s.indexOf('?>', i + 2); if (e < 0) return fail('unterminated processing instruction');
      const target = /^<\?([^\s?]+)/.exec(s.slice(i, e))?.[1] ?? '';
      if (target.toLowerCase() === 'xml') return fail('XML declaration is only allowed at the very start');
      advance(e + 2); continue;
    }
    if (s.startsWith('<!DOCTYPE', i)) {
      if (root || doctype !== null) return fail('DOCTYPE in an invalid position');
      let k = i + 9; let depth = 0; let q = '';
      for (; k < s.length; k++) { const c = s[k]; if (q) { if (c === q) q = ''; continue; } if (c === '"' || c === "'") q = c; else if (c === '[') depth++; else if (c === ']') depth--; else if (c === '>' && depth <= 0) break; }
      if (k >= s.length) return fail('unterminated DOCTYPE');
      doctype = s.slice(i, k + 1); advance(k + 1); continue;
    }
    if (s.startsWith('<!', i)) return fail('unsupported markup declaration');
    if (s[i + 1] === '/') {
      let k = i + 2; while (k < s.length && NAME_CHAR.test(s[k])) k++;
      const name = s.slice(i + 2, k); let j = k; while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] !== '>') return fail(`malformed end tag </${name}`);
      const top = stack.pop(); if (!top) return fail(`unexpected end tag </${name}>`);
      if (top.name !== name) return fail(`end tag </${name}> does not match <${top.name}> (line ${top.line})`);
      advance(j + 1); if (!stack.length) seenRootEnd = true; continue;
    }
    // start tag
    let k = i + 1; while (k < s.length && NAME_CHAR.test(s[k])) k++;
    const name = s.slice(i + 1, k);
    if (!NAME_RE.test(name)) return fail('invalid element name');
    if (seenRootEnd || (root && !stack.length)) return fail('more than one root element');
    if (++nodes > maxNodes) return fail('too many elements');
    const el: XmlElement = { type: 'el', name, attrs: [], children: [], line };
    const seen = new Set<string>();
    let j = k; let selfClose = false;
    for (;;) {
      const ws = j; while (j < s.length && /\s/.test(s[j])) j++;
      if (j >= s.length) return fail(`unterminated start tag <${name}`);
      if (s[j] === '>') { j++; break; }
      if (s[j] === '/' && s[j + 1] === '>') { j += 2; selfClose = true; break; }
      if (j === ws) return fail(`missing whitespace between attributes in <${name}>`);
      let a = j; while (a < s.length && NAME_CHAR.test(s[a])) a++;
      const an = s.slice(j, a); if (!NAME_RE.test(an)) return fail(`invalid attribute name in <${name}>`);
      j = a; while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] !== '=') return fail(`attribute ${an} in <${name}> has no value`);
      j++; while (j < s.length && /\s/.test(s[j])) j++;
      const qc = s[j]; if (qc !== '"' && qc !== "'") return fail(`attribute ${an} in <${name}> is not quoted`);
      const e = s.indexOf(qc, j + 1); if (e < 0) return fail(`unterminated attribute value ${an}`);
      const rawV = s.slice(j + 1, e); if (rawV.includes('<')) return fail(`"<" in attribute value ${an}`);
      const v = decodeEntities(rawV); if (v === null) return fail(`invalid or undefined entity reference in attribute ${an}`);
      if (seen.has(an)) return fail(`duplicate attribute ${an} in <${name}>`);
      seen.add(an); el.attrs.push([an, v]); j = e + 1;
    }
    if (stack.length) stack[stack.length - 1].children.push(el); else root = el;
    advance(j);
    if (!selfClose) { stack.push(el); if (stack.length > maxDepth) return fail('nesting too deep'); } else if (!stack.length) seenRootEnd = true;
  }
  if (stack.length) return fail(`unclosed element <${stack[stack.length - 1].name}> (line ${stack[stack.length - 1].line})`);
  if (!root) return fail('no root element');
  return { ok: true, root, doctype };
}

/** Whitespace-normalised text (layout changes inside a value are not a semantic change for this comparison). */
export const normText = (t: string) => t.replace(/\s+/g, ' ').trim();

/** Canonical form of a subtree: attributes sorted (order is not significant in XML), whitespace-only text dropped, comments gone. */
export function canonical(el: XmlElement): string {
  const attrs = [...el.attrs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join('');
  let inner = ''; let txt = '';
  const flush = () => { const t = normText(txt); if (t) inner += JSON.stringify(t); txt = ''; };
  for (const c of el.children) { if (c.type === 'text') txt += c.value; else { flush(); inner += canonical(c); } }
  flush();
  return `<${el.name}${attrs}>${inner}</${el.name}>`;
}
