// Word-bestanden (doc, docx, odt, rtf) bekijken, bewerken en omzetten naar PDF
// met LibreOffice (soffice) op de server.
//
// - toPdf(pad)            -> PDF (Buffer), met cache zodat voorbeeld + print niet
//                            twee keer hoeven om te zetten.
// - toEditableHtml(pad)   -> HTML voor de editor op de kiosk (afbeeldingen inline).
// - htmlTo(html, 'docx'|'pdf') -> nieuw bestand (Buffer) uit de bewerkte HTML.
//
// Er draait steeds maar één omzetting tegelijk (LibreOffice is zwaar en de
// server heeft weinig geheugen); de rest wacht in een rij.
'use strict';

const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const officeExtensions = new Set(['.doc', '.docx', '.odt', '.rtf']);
const workRoot = path.join(os.tmpdir(), 'fdp-office');
const cacheDir = path.join(workRoot, 'cache');
const profileDir = path.join(workRoot, 'profile');
const timeoutMs = Number(process.env.OFFICE_TIMEOUT_MS) || 90 * 1000;

let sofficePath = null;
let checked = false;

function findSoffice() {
  if (checked) return sofficePath;
  checked = true;
  const candidates = [process.env.SOFFICE_PATH, '/usr/bin/soffice', '/usr/lib/libreoffice/program/soffice', '/opt/libreoffice/program/soffice', '/usr/local/bin/soffice'].filter(Boolean);
  sofficePath = candidates.find((candidate) => {
    try { return fs.statSync(candidate).isFile(); } catch (error) { return false; }
  }) || null;
  return sofficePath;
}

function isAvailable() {
  return !!findSoffice();
}

function isOfficeFile(filename) {
  return officeExtensions.has(path.extname(String(filename || '')).toLowerCase());
}

// --- Rij: één omzetting tegelijk -------------------------------------------
let queue = Promise.resolve();
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function runSoffice(args, cwd) {
  return new Promise((resolve, reject) => {
    const soffice = findSoffice();
    if (!soffice) return reject(new Error('LibreOffice is niet geïnstalleerd op de server.'));
    fs.mkdirSync(profileDir, { recursive: true });
    execFile(soffice, [
      '--headless', '--norestore', '--nologo', '--nodefault', '--nolockcheck',
      '-env:UserInstallation=file://' + profileDir,
      ...args
    ], { cwd, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const reason = error.killed ? 'omzetten duurde te lang' : (String(stderr || '').trim().split('\n').pop() || error.message);
        return reject(new Error(reason));
      }
      resolve(String(stdout || ''));
    });
  });
}

// Zet een bestand om in een eigen tijdelijke map; geeft het pad van het resultaat.
async function convert(inputPath, target, extraArgs, inputName) {
  return enqueue(async () => {
    const job = fs.mkdtempSync(path.join(workRoot + '-', ''));
    try {
      // Kopie met een eenvoudige naam: geen problemen met vreemde tekens in bestandsnamen.
      const ext = path.extname(inputName || inputPath).toLowerCase() || '.docx';
      const input = path.join(job, 'document' + ext);
      fs.copyFileSync(inputPath, input);
      const outDir = path.join(job, 'out');
      fs.mkdirSync(outDir);
      await runSoffice([...(extraArgs || []), '--convert-to', target, '--outdir', outDir, input], job);
      const produced = fs.readdirSync(outDir);
      const main = produced.find((name) => name.startsWith('document.'));
      if (!main) throw new Error('LibreOffice gaf geen resultaat.');
      return { job, outDir, file: path.join(outDir, main), produced };
    } catch (error) {
      fs.rmSync(job, { recursive: true, force: true });
      throw error;
    }
  });
}

function cacheKey(inputPath, kind) {
  const stat = fs.statSync(inputPath);
  return crypto.createHash('sha1').update(path.resolve(inputPath) + '|' + stat.size + '|' + stat.mtimeMs + '|' + kind).digest('hex');
}

async function toPdf(inputPath) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, cacheKey(inputPath, 'pdf') + '.pdf');
  if (fs.existsSync(cached)) return fs.readFileSync(cached);
  const result = await convert(inputPath, 'pdf:writer_pdf_Export');
  try {
    const buffer = fs.readFileSync(result.file);
    fs.writeFileSync(cached, buffer);
    pruneCache();
    return buffer;
  } finally {
    fs.rmSync(result.job, { recursive: true, force: true });
  }
}

// Houd de cache klein: oudste bestanden weg boven 80 stuks.
function pruneCache() {
  try {
    const files = fs.readdirSync(cacheDir).map((name) => ({ name, time: fs.statSync(path.join(cacheDir, name)).mtimeMs }));
    files.sort((a, b) => b.time - a.time).slice(80).forEach((file) => fs.rmSync(path.join(cacheDir, file.name), { force: true }));
  } catch (error) { /* negeer */ }
}

const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.wmf': 'image/wmf', '.emf': 'image/emf' };

// Haalt gevaarlijke onderdelen weg: scripts, frames, event-handlers, javascript:-links.
function sanitizeHtml(html) {
  return String(html)
    .replace(/<(script|iframe|object|embed|form|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|form|link|meta|base)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
}

async function toEditableHtml(inputPath) {
  const result = await convert(inputPath, 'html:XHTML Writer File:UTF8');
  try {
    let html = fs.readFileSync(result.file, 'utf8');
    // Afbeeldingen die LibreOffice los wegschrijft, inline zetten als data-URL.
    html = html.replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/gi, (match, before, src, after) => {
      if (/^data:/i.test(src)) return match;
      const local = path.join(result.outDir, path.basename(decodeURIComponent(src)));
      const type = imageTypes[path.extname(local).toLowerCase()];
      if (!type || !fs.existsSync(local)) return before + '' + after;
      return before + 'data:' + type + ';base64,' + fs.readFileSync(local).toString('base64') + after;
    });
    // Opsommingstekens uit het Symbol/Wingdings-lettertype (privé-tekens) als gewone tekens tonen.
    const symbols = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0fc': '✓', '\uf0d8': '➢', '\uf076': '❖', '\uf0a8': '◦', '\uf06f': '○', '\uf0e0': '➔' };
    html = html.replace(/[\uf020-\uf0ff]/g, (ch) => symbols[ch] || '•');
    const style = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/i) || [])[1] || '';
    const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [])[1] || html;
    return { style: sanitizeHtml(style).replace(/<\/?style[^>]*>/gi, ''), html: sanitizeHtml(body) };
  } finally {
    fs.rmSync(result.job, { recursive: true, force: true });
  }
}

const targets = {
  docx: 'docx:MS Word 2007 XML',
  pdf: 'pdf:writer_pdf_Export'
};

async function htmlTo(html, format, style) {
  if (!targets[format]) throw new Error('Onbekend formaat.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdp-office-in-'));
  try {
    const input = path.join(tmp, 'document.html');
    const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + (style || '') + '</style></head><body>' + sanitizeHtml(html) + '</body></html>';
    fs.writeFileSync(input, doc, 'utf8');
    // HTML importeren als gewoon Writer-document (niet als webpagina), dan krijg je A4-pagina's.
    const result = await convert(input, targets[format], ['--infilter=HTML (StarWriter)'], 'document.html');
    try {
      return fs.readFileSync(result.file);
    } finally {
      fs.rmSync(result.job, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { isAvailable, isOfficeFile, toPdf, toEditableHtml, htmlTo, sanitizeHtml };
