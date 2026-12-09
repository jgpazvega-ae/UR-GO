import * as zlib from 'zlib';

/**
 * Dependency-free PDF text extraction for the local knowledge base.
 *
 * Supported: classic and compressed (object stream) PDFs, Flate/ASCIIHex/ASCII85 streams, page order via the page tree,
 * text operators Tj, TJ, ' and ", simple WinAnsi fonts, and Type0/Identity fonts through their per-font ToUnicode CMap.
 * NOT supported (reported as errors, never indexed as garbage): encrypted PDFs, scanned/image-only PDFs (no OCR),
 * fonts without ToUnicode that use glyph-id encodings, text drawn inside Form XObjects.
 */
export class PdfError extends Error {}

const MAX_STREAM_BYTES = 64 * 1024 * 1024;

// ---------- stream decoding ----------
function ascii85(s: string): Buffer {
  const out: number[] = []; let g: number[] = [];
  const t = s.replace(/\s+/g, '').replace(/^<~/, '').replace(/~>.*$/, '');
  for (const ch of t) {
    if (ch === 'z' && !g.length) { out.push(0, 0, 0, 0); continue; }
    g.push(ch.charCodeAt(0) - 33);
    if (g.length === 5) { let v = 0; for (const d of g) v = v * 85 + d; out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); g = []; }
  }
  if (g.length > 1) { const n = g.length; while (g.length < 5) g.push(84); let v = 0; for (const d of g) v = v * 85 + d; out.push(...[(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, n - 1)); }
  return Buffer.from(out);
}

function decodeStream(dict: string, raw: Buffer): Buffer | null {
  const filt = readValue(dict, 'Filter');
  const filters = filt ? (filt.match(/\/\w+/g) ?? []).map((f) => f.slice(1)) : [];
  let buf = raw;
  try {
    for (const f of filters) {
      if (f === 'FlateDecode' || f === 'Fl') {
        try { buf = zlib.inflateSync(buf, { maxOutputLength: MAX_STREAM_BYTES }); }
        catch { buf = zlib.inflateSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: MAX_STREAM_BYTES }); } // tolerate truncated streams
      } else if (f === 'ASCIIHexDecode' || f === 'AHx') buf = Buffer.from(buf.toString('latin1').replace(/[^0-9a-fA-F]/g, ''), 'hex');
      else if (f === 'ASCII85Decode' || f === 'A85') buf = ascii85(buf.toString('latin1'));
      else return null; // DCT/CCITT/JBIG2/Crypt: not text
    }
  } catch { return null; }
  return buf;
}

// ---------- tiny dictionary reader (regex-level, enough for page tree / resources / fonts) ----------
/** Returns the raw text of the value of /key in a dictionary body: balanced <<..>> or [..], "N G R", or a single token. */
function readValue(dict: string, key: string): string | null {
  const re = new RegExp('/' + key + '(?![A-Za-z0-9_.#-])\\s*', 'g'); let m: RegExpExecArray | null;
  while ((m = re.exec(dict))) {
    let i = m.index + m[0].length; const c = dict[i];
    if (c === '<' && dict[i + 1] === '<') { let d = 0; for (let j = i; j < dict.length - 1; j++) { if (dict[j] === '<' && dict[j + 1] === '<') { d++; j++; } else if (dict[j] === '>' && dict[j + 1] === '>') { d--; j++; if (!d) return dict.slice(i, j + 1); } } return null; }
    if (c === '[') { let d = 0; for (let j = i; j < dict.length; j++) { if (dict[j] === '[') d++; else if (dict[j] === ']' && !--d) return dict.slice(i, j + 1); } return null; }
    const r = /^(\d+)\s+(\d+)\s+R\b/.exec(dict.slice(i, i + 40)); if (r) return r[0];
    const t = /^\/?[^\s/<>\[\]()]+/.exec(dict.slice(i, i + 200)); return t ? t[0] : null;
  }
  return null;
}
const refNums = (v: string | null): number[] => (v ? [...v.matchAll(/(\d+)\s+\d+\s+R\b/g)].map((x) => Number(x[1])) : []);

// ---------- object table ----------
interface PObj { num: number; dict: string; data?: Buffer }

function parseObjects(pdf: Buffer): Map<number, PObj> {
  const s = pdf.toString('latin1'); // 1:1 bytes, offsets valid for the Buffer
  const objs = new Map<number, PObj>(); const hdr = /(?:^|[\s>])(\d+)\s+(\d+)\s+obj\b/g; let m: RegExpExecArray | null;
  while ((m = hdr.exec(s))) {
    const num = Number(m[1]); const bodyStart = m.index + m[0].length;
    const st = /stream\r?\n/g; st.lastIndex = bodyStart; const sm = st.exec(s); const eo = s.indexOf('endobj', bodyStart);
    if (sm && (eo < 0 || sm.index < eo)) {
      const dict = s.slice(bodyStart, sm.index); const dataStart = sm.index + sm[0].length; let end = -1;
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      if (len) { const e = dataStart + Number(len[1]); if (/^\s*endstream/.test(s.slice(e, e + 14))) end = e; }
      if (end < 0) { end = s.indexOf('endstream', dataStart); if (end < 0) break; if (s[end - 1] === '\n') end--; if (s[end - 1] === '\r') end--; }
      objs.set(num, { num, dict, data: pdf.subarray(dataStart, end) }); hdr.lastIndex = end;
    } else { if (eo < 0) break; objs.set(num, { num, dict: s.slice(bodyStart, eo) }); hdr.lastIndex = eo + 6; }
  }
  // objects packed in object streams (PDF 1.5+)
  for (const o of [...objs.values()]) {
    if (!o.data || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const dec = decodeStream(o.dict, o.data); if (!dec) continue; const t = dec.toString('latin1');
    const n = Number(readValue(o.dict, 'N')); const first = Number(readValue(o.dict, 'First')); if (!(n > 0) || !(first >= 0)) continue;
    const nums = (t.slice(0, first).match(/\d+/g) ?? []).map(Number);
    for (let i = 0; i < n && 2 * i + 1 < nums.length; i++) { const a = first + nums[2 * i + 1]; const b = i + 1 < n && 2 * i + 3 < nums.length ? first + nums[2 * i + 3] : t.length; if (!objs.has(nums[2 * i])) objs.set(nums[2 * i], { num: nums[2 * i], dict: t.slice(a, b) }); }
  }
  return objs;
}

// ---------- fonts ----------
interface Font { cmap: Map<number, string> | null; width: 1 | 2; simple: boolean }

function parseCMap(text: string): { map: Map<number, string>; width: 1 | 2 } {
  const map = new Map<number, string>();
  const u = (h: string) => { h = h.padStart(4, '0'); let o = ''; for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o; };
  for (const blk of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(p[1], 16), u(p[2]));
  for (const blk of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(p[1], 16), hi = Math.min(parseInt(p[2], 16), lo + 0xffff);
      if (p[3].startsWith('[')) { let i = lo; for (const x of p[3].matchAll(/<([0-9a-fA-F]+)>/g)) map.set(i++, u(x[1])); }
      else { const base = p[3].slice(1, -1).padStart(4, '0'); const first = parseInt(base.slice(-4), 16); const pre = base.slice(0, -4); for (let c = lo; c <= hi; c++) map.set(c, u(pre + (first + c - lo).toString(16).padStart(4, '0'))); }
    }
  }
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(text);
  const width: 1 | 2 = cs ? (cs[1].length <= 2 ? 1 : 2) : ([...map.keys()].some((k) => k > 255) ? 2 : 1);
  return { map, width };
}

// WinAnsi 0x80-0x9F differs from Latin-1.
const WIN1252: Record<number, string> = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };
const winAnsi = (b: number) => WIN1252[b] ?? String.fromCharCode(b);
const DEFAULT_FONT: Font = { cmap: null, width: 1, simple: true };

function decodeBytes(bytes: number[], f: Font): string {
  let r = '';
  if (f.cmap) { for (let i = 0; i < bytes.length; i += f.width) { const code = f.width === 2 ? (bytes[i] << 8) | (bytes[i + 1] ?? 0) : bytes[i]; r += f.cmap.get(code) ?? ''; } return r; }
  if (!f.simple) return ''; // Type0 without ToUnicode: glyph ids, unreadable
  for (const b of bytes) r += winAnsi(b);
  return r;
}

function unescapeLiteral(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; if (c !== '\\') { out.push(s.charCodeAt(i) & 255); continue; }
    const n = s[++i]; if (n === undefined) break;
    if (n === 'n') out.push(10); else if (n === 'r') out.push(13); else if (n === 't') out.push(9); else if (n === 'b') out.push(8); else if (n === 'f') out.push(12);
    else if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) o += s[++i]; out.push(parseInt(o, 8) & 255); }
    else if (n === '\r') { if (s[i + 1] === '\n') i++; } else if (n === '\n') { /* line continuation */ } else out.push(n.charCodeAt(0) & 255);
  }
  return out;
}
const hexBytes = (tok: string): number[] => { const h = tok.slice(1, -1).replace(/\s+/g, ''); const p = h.length % 2 ? h + '0' : h; const o: number[] = []; for (let i = 0; i < p.length; i += 2) o.push(parseInt(p.slice(i, i + 2), 16)); return o; };

// ---------- content stream ----------
function extractFromContent(content: string, fonts: Map<string, Font>): string {
  let out = ''; let font = DEFAULT_FONT; let lineHasText = false;
  const tokRe = /\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[0-9a-fA-F\s]*>|\[|\]|-?\d*\.?\d+|\/[^\s/()<>\[\]]+|[A-Za-z'"*]+/g;
  const dec = (tok: string) => decodeBytes(tok[0] === '(' ? unescapeLiteral(tok.slice(1, -1)) : hexBytes(tok), font);
  const nl = () => { if (lineHasText) { out += '\n'; lineHasText = false; } };
  let arr: string[] | null = null; let operands: string[] = []; let m: RegExpExecArray | null;
  const isStr = (t: string) => t[0] === '(' || t[0] === '<';
  while ((m = tokRe.exec(content))) {
    const t = m[0];
    if (t === '[') { arr = []; continue; }
    if (t === ']') { if (arr) { operands.push('\u0001' + arr.join('')); arr = null; } continue; }
    if (arr) { if (isStr(t)) arr.push(dec(t)); else if (/^-?\d*\.?\d+$/.test(t) && Number(t) < -200) arr.push(' '); continue; }
    if (isStr(t)) { operands.push('\u0002' + dec(t)); continue; }
    if (/^-?\d*\.?\d+$/.test(t) || t[0] === '/') { operands.push(t); continue; }
    const last = operands[operands.length - 1];
    switch (t) {
      case 'Tf': { const name = operands[operands.length - 2]; font = (name && fonts.get(name.slice(1))) || DEFAULT_FONT; break; }
      case 'Tj': case "'": case '"': if (t !== 'Tj') nl(); if (last?.startsWith('\u0002')) { out += last.slice(1); lineHasText = true; } break;
      case 'TJ': if (last?.startsWith('\u0001')) { out += last.slice(1); lineHasText = true; } break;
      case 'Td': case 'TD': if (Number(last) !== 0) nl(); else if (lineHasText && !out.endsWith(' ')) out += ' '; break;
      case 'T*': case 'Tm': case 'ET': nl(); break;
      default: break;
    }
    operands = [];
  }
  nl();
  return out;
}

// ---------- document ----------
export function extractPdfText(pdf: Buffer): string {
  if (pdf.length < 8 || pdf.subarray(0, 1024).indexOf('%PDF-') < 0) throw new PdfError('Not a PDF file (missing %PDF- header).');
  const objs = parseObjects(pdf);
  const tail = pdf.subarray(Math.max(0, pdf.length - 4096)).toString('latin1');
  if (/\/Encrypt\b/.test(tail) || [...objs.values()].some((o) => /\/Type\s*\/XRef/.test(o.dict) && /\/Encrypt\b/.test(o.dict))) throw new PdfError('Encrypted PDFs are not supported. Remove the password protection and try again.');

  const stream = (n: number | undefined): string | null => { const o = n === undefined ? undefined : objs.get(n); if (!o?.data) return null; const b = decodeStream(o.dict, o.data); return b ? b.toString('latin1') : null; };
  const resolve = (v: string | null): string => { if (!v) return ''; const r = /^(\d+)\s+\d+\s+R$/.exec(v.trim()); return r ? objs.get(Number(r[1]))?.dict ?? '' : v; };

  const fontCache = new Map<number, Font>();
  const fontOf = (n: number): Font => {
    const hit = fontCache.get(n); if (hit) return hit; const d = objs.get(n)?.dict ?? '';
    const tu = refNums(readValue(d, 'ToUnicode'))[0]; const cm = tu !== undefined ? stream(tu) : null;
    const parsed = cm ? parseCMap(cm) : null;
    const f: Font = { cmap: parsed && parsed.map.size ? parsed.map : null, width: parsed?.width ?? 1, simple: !/\/Subtype\s*\/Type0/.test(d) };
    fontCache.set(n, f); return f;
  };
  const fontsOfResources = (res: string): Map<string, Font> => {
    const fm = new Map<string, Font>(); const fd = resolve(readValue(res, 'Font'));
    for (const p of fd.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R\b/g)) fm.set(p[1], fontOf(Number(p[2])));
    return fm;
  };

  // page order: walk the page tree from root(s) without /Parent; fall back to object order
  const isType = (o: PObj, t: string) => new RegExp('/Type\\s*/' + t + '(?![A-Za-z])').test(o.dict);
  const pages: PObj[] = []; const seen = new Set<number>();
  const walk = (o: PObj | undefined, depth = 0) => {
    if (!o || seen.has(o.num) || depth > 40) return; seen.add(o.num);
    if (isType(o, 'Pages')) for (const k of refNums(readValue(o.dict, 'Kids'))) walk(objs.get(k), depth + 1);
    else if (isType(o, 'Page')) pages.push(o);
  };
  for (const o of objs.values()) if (isType(o, 'Pages') && !/\/Parent\b/.test(o.dict)) walk(o);
  if (!pages.length) for (const o of [...objs.values()].sort((a, b) => a.num - b.num)) if (isType(o, 'Page')) pages.push(o);

  const inheritedResources = (o: PObj): string => { let cur: PObj | undefined = o; for (let i = 0; cur && i < 40; i++) { const r = readValue(cur.dict, 'Resources'); if (r) return resolve(r); cur = objs.get(refNums(readValue(cur.dict, 'Parent'))[0]); } return ''; };

  let text = '';
  if (pages.length) {
    for (const p of pages) {
      const fonts = fontsOfResources(inheritedResources(p));
      const content = refNums(readValue(p.dict, 'Contents')).map((n) => stream(n) ?? '').join('\n');
      if (content) text += extractFromContent(content, fonts) + '\n';
    }
  } else {
    for (const o of objs.values()) { // no page tree recovered: best effort over any content-like stream
      if (!o.data || /\/Subtype\s*\/Image|\/Type\s*\/(XRef|ObjStm|EmbeddedFile)|\/Length1|\/FontFile/.test(o.dict)) continue;
      const c = stream(o.num); if (c && /\bBT\b/.test(c) && !/begincmap/.test(c)) text += extractFromContent(c, new Map()) + '\n';
    }
  }
  text = text.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const good = (text.match(/[\p{L}\p{N}\p{P}\p{S}\s]/gu) ?? []).length;
  if (text.length < 20 || good / text.length < 0.9) throw new PdfError('No readable text found. The PDF may be scanned/image-only (OCR is not supported) or use an unsupported font encoding. Export it as text/markdown instead.');
  return text;
}
