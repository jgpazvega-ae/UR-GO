import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { extractPdfText, PdfError } from './ingestion/pdf';
import { chunkDocument } from './ingestion/chunker';

// Compiled tests run from dist/knowledge; the fixture lives in the source tree.
const fixture = fs.readFileSync(path.join(__dirname, '..', '..', 'knowledge', 'fixtures', 'ur-guide.pdf'));

/** Builds a minimal one-page PDF around a content stream; optional compression, extra objects and trailer text. */
function miniPdf(content: string, opts: { flate?: boolean; trailer?: string; fontExtra?: string; extraObjs?: string[] } = {}): Buffer {
  const body = opts.flate ? zlib.deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  const parts: Array<string | Buffer> = ['%PDF-1.4\n',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${body.length}${opts.flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, body, '\nendstream\nendobj\n',
    `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${opts.fontExtra ?? ''}>>\nendobj\n`, ...(opts.extraObjs ?? []),
    `trailer\n<< /Root 1 0 R ${opts.trailer ?? ''}>>\n%%EOF\n`];
  return Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p)));
}

test('extracts text, accents and typographic quotes from a real LibreOffice PDF (embedded fonts, per-font ToUnicode)', () => {
  const t = extractPdfText(fixture);
  assert.match(t, /Protective stops/); assert.match(t, /port 30004/); assert.match(t, /Café señal – “quoted”/);
  assert.ok(t.indexOf('Payload') < t.indexOf('Networking'), 'reading order is preserved');
});

test('classic and Flate content streams, TJ kerning, escapes and line breaks', () => {
  const c = 'BT /F1 12 Tf 72 700 Td [(RT) -20 (DE) -300 (port)] TJ 0 -14 Td (is 30004 \\(see \\\\ manual\\)) Tj T* (caf\\351) Tj ET';
  for (const flate of [false, true]) {
    const t = extractPdfText(miniPdf(c, { flate })); assert.equal(t, 'RTDE port\nis 30004 (see \\ manual)\ncafé');
  }
});

test('Type0 fonts decode through their own ToUnicode CMap, not a global one', () => {
  const cmap = (a: string) => `/CIDInit begin begincmap 1 begincodespacerange <00> <FF> endcodespacerange 2 beginbfchar <01> <${a}> <02> <0042> endbfchar endcmap`;
  const cm = (n: number, s: string) => `${n} 0 obj\n<< /Length ${s.length} >>\nstream\n${s}\nendstream\nendobj\n`;
  const pdf = miniPdf(`BT /F1 12 Tf <${'0102'.repeat(12)}> Tj ET`);
  // rebuild with a Type0 font whose CMap maps 01->'X'; a second, unused font maps 01->'Q' and must not leak in
  const s = pdf.toString('latin1').replace('/Subtype /Type1', '/Subtype /Type0 /ToUnicode 6 0 R').replace('trailer', cm(6, cmap('0058')) + cm(7, cmap('0051')) + 'trailer');
  assert.match(extractPdfText(Buffer.from(s, 'latin1')), /^(XB){12}$/);
});

test('unreadable inputs fail loudly instead of indexing garbage', () => {
  assert.throws(() => extractPdfText(Buffer.from('hello world, definitely not a pdf')), PdfError);
  assert.throws(() => extractPdfText(miniPdf('BT /F1 12 Tf (x) Tj ET', { trailer: '/Encrypt 9 0 R ' })), /Encrypted/);
  assert.throws(() => extractPdfText(miniPdf('q 100 0 0 100 0 0 cm /Im0 Do Q')), /No readable text/); // image-only / scanned
});

test('extracted PDF text feeds the chunker with citable numbered sections', () => {
  const t = extractPdfText(miniPdf('BT /F1 12 Tf 0 -14 Td (1.2 Protective stops) Tj 0 -14 Td (A wrong payload is a frequent cause of protective stops in practice.) Tj ET'));
  const c = chunkDocument('guide.pdf', t); assert.equal(c[0].section, '1.2 Protective stops'); assert.match(c[0].text, /wrong payload/);
});
