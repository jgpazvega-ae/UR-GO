// Renders docs/manual/manual.html to docs/UR-GO-Manual-de-usuario.pdf (needs Playwright + Chromium; not a project dependency).
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const root = path.join(__dirname, '..', '..'); const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://' + path.join(root, 'docs', 'manual', 'manual.html')); await p.waitForTimeout(500);
  await p.pdf({ path: path.join(root, 'docs', 'UR-GO-Manual-de-usuario.pdf'), format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#778">UR GO — Manual de usuario v0.1.0 · página <span class="pageNumber"></span> de <span class="totalPages"></span></div>', margin: { top: '20mm', bottom: '20mm', left: '18mm', right: '18mm' } });
  await b.close(); console.log('ok');
})();
