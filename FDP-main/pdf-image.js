// Eerste pagina van een PDF als JPEG (voor Impose: een foto die als PDF is aangeleverd).
// Gebruikt pdf.js met @napi-rs/canvas (komt mee met pdfjs-dist).
'use strict';

const path = require('path');

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}
const fontDir = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep;

// Kleine cache: Impose vraagt dezelfde afbeelding vaak een paar keer op.
const cache = new Map();
const MAX_CACHE = 12;

async function firstPageJpeg(buffer, cacheKey, opts) {
  if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey);
  const dpi = (opts && opts.dpi) || 200;
  const maxPx = (opts && opts.maxPx) || 4200;
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, standardFontDataUrl: fontDir });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(dpi / 72, maxPx / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const { canvas, context } = doc.canvasFactory.create(Math.round(viewport.width), Math.round(viewport.height));
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    const jpeg = canvas.toBuffer('image/jpeg', 90);
    if (cacheKey) {
      cache.set(cacheKey, jpeg);
      if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    }
    return jpeg;
  } finally {
    try { await task.destroy(); } catch (error) { /* negeer */ }
  }
}

module.exports = { firstPageJpeg };
