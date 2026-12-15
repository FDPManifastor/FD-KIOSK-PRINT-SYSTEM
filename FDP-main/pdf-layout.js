// PDF-pagina's (labels, tickets) op een A4- of A3-vel zetten.
//
// layout(items, opts):
//   items: [{ buffer }]          PDF-bestanden, in volgorde
//   opts.paper:  'a4' | 'a3'
//   opts.size:   'full' | 'half' | 'quarter'   (1, 2 of 4 vakken per vel)
//   opts.copies: 1..8                           (elke pagina zo vaak)
//   opts.orient: 'auto' | 'portrait' | 'landscape'
//   opts.scale:  'fit' (passend in het vak) | 'actual' (ware grootte: nooit vergroten,
//                alleen verkleinen als de pagina niet past)
//   opts.pages:  '' (alle) of bijv. '2-5' / '1,3,6-8'  (welke pagina's van het bestand)
//   opts.duplex: true = dubbelzijdig: elk exemplaar begint op een nieuw vel
// Elke pagina komt in het volgende vrije vak (linksboven eerst); is het vel vol,
// dan volgt een nieuw vel. Auto draait een pagina een kwartslag als hij dan
// groter in het vak past. Tussen de vakken staan lichte snijlijnen.
//
// info(buffer): aantal pagina's, maat van de eerste pagina (mm) en of het
// waarschijnlijk een label/ticket is (kleine pagina).
'use strict';

const { PDFDocument, rgb, degrees } = require('pdf-lib');

const PT_PER_MM = 72 / 25.4;
const PAPER = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55]
};
const GRID = {
  full: { cols: 1, rows: 1 },
  half: { cols: 1, rows: 2 },
  quarter: { cols: 2, rows: 2 }
};
const CELL_MARGIN = 3 * PT_PER_MM; // 3 mm rondom in elk vak

async function load(buffer) {
  return PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
}

function pageGeometry(page) {
  const { width, height } = page.getSize();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  return { width, height, rotation, shownWidth: swapped ? height : width, shownHeight: swapped ? width : height };
}

async function info(buffer) {
  const doc = await load(buffer);
  const first = pageGeometry(doc.getPage(0));
  const widthMm = Math.round(first.shownWidth / PT_PER_MM);
  const heightMm = Math.round(first.shownHeight / PT_PER_MM);
  const longSide = Math.max(widthMm, heightMm);
  const shortSide = Math.min(widthMm, heightMm);
  // A6 (105x148), 4x6 inch (102x152) en kleiner: een label of ticket.
  const small = longSide <= 160 && shortSide <= 115;
  return { pages: doc.getPageCount(), widthMm, heightMm, small };
}

function clampOptions(opts) {
  // 'original': elke pagina houdt zijn eigen maat (alleen om exemplaren te herhalen).
  const paper = (PAPER[opts.paper] || opts.paper === 'original') ? opts.paper : 'a4';
  const size = paper !== 'original' && GRID[opts.size] ? opts.size : 'full';
  const maxCopies = Math.min(99, Math.max(1, parseInt(opts.maxCopies, 10) || 8));
  const copies = Math.min(maxCopies, Math.max(1, parseInt(opts.copies, 10) || 1));
  const orient = ['auto', 'portrait', 'landscape'].includes(opts.orient) ? opts.orient : 'auto';
  // collate: hele sets achter elkaar (1,2,3,1,2,3) in plaats van per pagina (1,1,2,2).
  // duplex: bij dubbelzijdig printen elk exemplaar op een even aantal vakken laten eindigen.
  const scale = opts.scale === 'actual' ? 'actual' : 'fit';
  const pages = typeof opts.pages === 'string' ? opts.pages.replace(/\s+/g, '') : '';
  return { paper, size, copies, orient, collate: !!opts.collate, duplex: !!opts.duplex, scale, pages };
}

// '2-5' of '1,3,6-8' -> paginanummers (0-based) binnen 0..count-1, in volgorde. Leeg = alle.
function selectPages(spec, count) {
  const all = Array.from({ length: count }, (_, i) => i);
  if (!spec) return all;
  const chosen = [];
  spec.split(',').forEach((part) => {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return;
    let from = parseInt(m[1], 10);
    let to = m[2] ? parseInt(m[2], 10) : from;
    if (from > to) [from, to] = [to, from];
    for (let n = Math.max(1, from); n <= Math.min(count, to); n += 1) chosen.push(n - 1);
  });
  return chosen.length ? chosen : all;
}

function drawCutLines(page, sheetW, sheetH, grid) {
  const style = { thickness: 0.6, color: rgb(0.75, 0.75, 0.78), dashArray: [5, 4] };
  for (let c = 1; c < grid.cols; c += 1) {
    const x = (sheetW / grid.cols) * c;
    page.drawLine({ start: { x, y: 0 }, end: { x, y: sheetH }, ...style });
  }
  for (let r = 1; r < grid.rows; r += 1) {
    const y = (sheetH / grid.rows) * r;
    page.drawLine({ start: { x: 0, y }, end: { x: sheetW, y }, ...style });
  }
}

async function layout(items, rawOpts) {
  const opts = clampOptions(rawOpts || {});
  const original = opts.paper === 'original';
  let [sheetW, sheetH] = original ? [0, 0] : PAPER[opts.paper];
  const grid = GRID[opts.size];
  const perSheet = grid.cols * grid.rows;
  let cellW = sheetW / grid.cols;
  let cellH = sheetH / grid.rows;
  const margin = original ? 0 : CELL_MARGIN;

  const out = await PDFDocument.create();
  const queue = [];
  let sourcePages = 0;
  for (const item of items) {
    const src = await load(item.buffer);
    sourcePages += src.getPageCount();
    const indices = selectPages(opts.pages, src.getPageCount());
    const embedded = await out.embedPdf(src, indices);
    const entries = indices.map((index, i) => ({ page: embedded[i], geometry: pageGeometry(src.getPage(index)) }));
    if (opts.collate) {
      const filler = { blank: true, geometry: entries[entries.length - 1].geometry };
      for (let n = 0; n < opts.copies; n += 1) {
        entries.forEach((entry) => queue.push(entry));
        if (n === opts.copies - 1) break;
        // Elk volgend exemplaar begint op een nieuw vel; bij dubbelzijdig ook op een nieuwe voorkant.
        while (queue.length % perSheet !== 0) queue.push(filler);
        if (opts.duplex && (queue.length / perSheet) % 2 === 1) {
          for (let k = 0; k < perSheet; k += 1) queue.push(filler);
        }
      }
    } else {
      entries.forEach((entry) => { for (let n = 0; n < opts.copies; n += 1) queue.push(entry); });
    }
  }
  if (queue.length > 2000) throw new Error('Te veel pagina\'s.');
  if (!queue.length) throw new Error('Geen pagina\'s om te plaatsen.');

  let sheet = null;
  let sheetHasContent = false;
  let printedSides = 0;
  queue.forEach((entry, index) => {
    const slot = index % perSheet;
    if (original) {
      sheetW = entry.geometry.shownWidth;
      sheetH = entry.geometry.shownHeight;
      cellW = sheetW;
      cellH = sheetH;
    }
    if (slot === 0) {
      sheet = out.addPage([sheetW, sheetH]);
      sheetHasContent = false;
    }
    if (entry.blank) return;
    if (!sheetHasContent) {
      sheetHasContent = true;
      printedSides += 1;
      if (perSheet > 1) drawCutLines(sheet, sheetW, sheetH, grid);
    }
    const col = slot % grid.cols;
    const row = Math.floor(slot / grid.cols);
    const cellX = col * cellW;
    const cellY = sheetH - (row + 1) * cellH; // pdf telt van onderen
    const availW = cellW - 2 * margin;
    const availH = cellH - 2 * margin;

    const g = entry.geometry;
    const fit = (w, h) => Math.min(availW / w, availH / h);
    // Extra kwartslag (tegen de klok in) bovenop de draaiing die de pagina zelf al heeft.
    let extra = 0;
    const shownLandscape = g.shownWidth > g.shownHeight;
    if (original) {
      extra = 0;
    } else if (opts.orient === 'auto') {
      if (fit(g.shownHeight, g.shownWidth) > fit(g.shownWidth, g.shownHeight) * 1.02) extra = 90;
    } else if ((opts.orient === 'landscape') !== shownLandscape && g.shownWidth !== g.shownHeight) {
      extra = 90;
    }
    let finalW = extra ? g.shownHeight : g.shownWidth;
    let finalH = extra ? g.shownWidth : g.shownHeight;
    if (opts.scale === 'actual' && !original) {
      // Ware grootte: liever niet draaien; alleen draaien als hij dan wel op 100% past.
      const fitsAsIs = g.shownWidth <= availW && g.shownHeight <= availH;
      const fitsTurned = g.shownHeight <= availW && g.shownWidth <= availH;
      if (fitsAsIs || !fitsTurned) {
        extra = 0;
        finalW = g.shownWidth;
        finalH = g.shownHeight;
      }
    }
    const scale = opts.scale === 'actual' && !original ? Math.min(1, fit(finalW, finalH)) : fit(finalW, finalH);
    const boxW = finalW * scale;
    const boxH = finalH * scale;
    // Midden in het vak.
    const bx = cellX + (cellW - boxW) / 2;
    const by = cellY + (cellH - boxH) / 2;

    // Totale draaiing tegen de klok in: /Rotate van de pagina is met de klok mee.
    const total = ((360 - g.rotation) + extra) % 360;
    const w = g.width * scale;
    const h = g.height * scale;
    let x = bx;
    let y = by;
    if (total === 90) { x = bx + h; y = by; }
    else if (total === 180) { x = bx + w; y = by + h; }
    else if (total === 270) { x = bx; y = by + w; }
    sheet.drawPage(entry.page, { x, y, xScale: scale, yScale: scale, rotate: degrees(total) });
  });

  const outPages = Math.ceil(queue.length / perSheet);
  return {
    // In de browser (kiosk) is er geen Buffer: dan gewoon de bytes.
    buffer: typeof Buffer !== 'undefined' ? Buffer.from(await out.save()) : await out.save(),
    sourcePages,
    printedSides, // bedrukte kanten (zo telt de printer)
    paperSheets: opts.duplex ? Math.ceil(outPages / 2) : outPages,
    sheets: outPages,
    items: queue.length,
    options: opts
  };
}

module.exports = { layout, info, PAPER, GRID };
