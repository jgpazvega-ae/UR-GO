# Development
Node 22+, `npm run build`, `npm test`, `npm run mock`, `npm start`. TypeScript strict, zero runtime deps. Add robot sources under `robot/`, never write commands: extend the allowlists *and* the tests that assert read-only traffic.
PS5: Java 8 + Maven. Shared code must not import either SDK.

## PDF ingestion
`knowledge/ingestion/pdf.ts` extracts text from PDFs with no third-party dependency (Node `zlib` only). It resolves the page tree, content streams (incl. object streams), simple WinAnsi fonts and Type0 fonts via each font's own ToUnicode CMap. `POST /api/knowledge` accepts `{source, pdfBase64}` (JSON only, same CSRF rules and `maxImportBytes` limit as other imports); the web UI exposes a PDF file picker in Settings.
Limits: encrypted PDFs and scanned/image-only PDFs are rejected with an explanatory error (no OCR); glyph-id fonts without ToUnicode are skipped; text inside Form XObjects and multi-column reading order are not reconstructed. Tables come out as text lines, not structured data. The test fixture `knowledge/fixtures/ur-guide.pdf` was produced with LibreOffice from markdown.
