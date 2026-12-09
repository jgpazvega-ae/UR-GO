export interface Chunk { source: string; section: string; index: number; text: string }

/** Splits text/markdown into ~maxChars chunks, preserving the heading path as the "section" for citations. */
export function chunkDocument(source: string, text: string, maxChars = 900, overlap = 120): Chunk[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const heads: string[] = [];
  const blocks: Array<{ section: string; text: string }> = [];
  let cur: string[] = [];
  const flush = () => { const t = cur.join('\n').trim(); if (t) blocks.push({ section: heads.filter(Boolean).join(' > ') || '(document start)', text: t }); cur = []; };
  for (const l of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(l) ?? /^(\d+(?:\.\d+)*)\s{1,}([A-Z].{2,80})$/.exec(l);
    if (h) { flush(); if (h[1].startsWith('#')) { heads.length = h[1].length - 1; heads[h[1].length - 1] = h[2].trim(); } else { const d = h[1].split('.').length; heads.length = d - 1; heads[d - 1] = `${h[1]} ${h[2].trim()}`; } continue; }
    cur.push(l);
  }
  flush();
  const out: Chunk[] = []; let idx = 0;
  for (const b of blocks) {
    if (b.text.length <= maxChars) { out.push({ source, section: b.section, index: idx++, text: b.text }); continue; }
    const paras = b.text.split(/\n{2,}/); let buf = '';
    for (const p of paras) {
      if (buf && buf.length + p.length > maxChars) { out.push({ source, section: b.section, index: idx++, text: buf.trim() }); buf = buf.slice(Math.max(0, buf.length - overlap)); }
      if (p.length > maxChars) { for (let i = 0; i < p.length; i += maxChars - overlap) out.push({ source, section: b.section, index: idx++, text: p.slice(i, i + maxChars) }); buf = ''; }
      else buf += (buf ? '\n\n' : '') + p;
    }
    if (buf.trim()) out.push({ source, section: b.section, index: idx++, text: buf.trim() });
  }
  return out;
}
