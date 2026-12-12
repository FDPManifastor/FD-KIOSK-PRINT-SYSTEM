// PDF-pagina's (labels, tickets) op een A4- of A3-vel zetten.
//
// layout(items, opts):
//   items: [{ buffer }]          PDF-bestanden, in volgorde
//   opts.paper:  'a4' | 'a3'
//   opts.size:   'full' | 'half' | 'quarter'   (1, 2 of 4 vakken per vel)
//   opts.copies: 1..8                           (elke pagina zo vaak)
//   opts.orient: 'auto' | 'portrait' | 'landscape'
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
  return { paper, size, copies, orient, collate: !!opts.collate, duplex: !!opts.duplex };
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
  for (const item of items) {
    const src = await load(item.buffer);
    const indices = src.getPageIndices();
    const embedded = await out.embedPdf(src, indices);
    const entries = indices.map((index, i) => ({ page: embedded[i], geometry: pageGeometry(src.getPage(index)) }));
    if (opts.collate) {
      for (let n = 0; n < opts.copies; n += 1) {
        entries.forEach((entry) => queue.push(entry));
        // Dubbelzijdig met een oneven aantal pagina's (alleen 1 vak per vel): lege achterkant.
        if (opts.duplex && perSheet === 1 && entries.length % 2 === 1 && n < opts.copies - 1) {
          queue.push({ blank: true, geometry: entries[entries.length - 1].geometry });
        }
      }
    } else {
      entries.forEach((entry) => { for (let n = 0; n < opts.copies; n += 1) queue.push(entry); });
    }
  }
  if (queue.length > 2000) throw new Error('Te veel pagina\'s.');
  if (!queue.length) throw new Error('Geen pagina\'s om te plaatsen.');

  let sheet = null;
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
      if (perSheet > 1) drawCutLines(sheet, sheetW, sheetH, grid);
    }
    if (entry.blank) return;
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
    const finalW = extra ? g.shownHeight : g.shownWidth;
    const finalH = extra ? g.shownWidth : g.shownHeight;
    const scale = fit(finalW, finalH);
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

  return {
    buffer: Buffer.from(await out.save()),
    sheets: Math.ceil(queue.length / perSheet),
    items: queue.length,
    options: opts
  };
}

module.exports = { layout, info, PAPER, GRID };
