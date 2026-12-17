const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const archiver = require('archiver');
const PDFKitDocument = require('pdfkit');
const office = require('./office');
const pdfLayout = require('./pdf-layout');
const pdfImage = require('./pdf-image');
const setupAnalytics = require('./analytics');
const { createLightspeed } = require('./lightspeed');

// Blijvende opslag. Alles wat de server bewaart (lopende sessies, dagoverzicht, sleutels,
// klantbestanden) staat in uploads/. Met UPLOADS_ROOT (Dockerfile: /data/uploads) wijst
// uploads/ naar die map. Hangt daar een Render-schijf op /data, dan overleeft alles een
// herstart of deploy. Zonder schijf werkt het zoals voorheen: leeg na elke herstart.
(function linkUploadsRoot() {
  const root = (process.env.UPLOADS_ROOT || '').trim();
  if (!root) return;
  try {
    const local = path.resolve('uploads');
    if (path.resolve(root) === local) return;
    fs.mkdirSync(root, { recursive: true });
    let stat = null;
    try { stat = fs.lstatSync(local); } catch (error) { stat = null; }
    if (stat && stat.isSymbolicLink()) return;
    if (stat && stat.isDirectory()) {
      if (fs.readdirSync(local).length) {
        console.warn('Opslag: uploads/ bevat al bestanden; UPLOADS_ROOT wordt niet gebruikt.');
        return;
      }
      fs.rmdirSync(local);
    }
    fs.symlinkSync(root, local, 'dir');
    console.log('Opslag: uploads -> ' + root);
  } catch (error) {
    console.warn('Opslag: UPLOADS_ROOT niet gekoppeld (' + error.message + '); uploads/ blijft lokaal.');
  }
}());
const { PDFDocument: PDFLibDocument, StandardFonts } = require('pdf-lib');
const sharp = require('sharp');
const QRCode = require('qrcode');

const app = express();
const port = Number.parseInt(process.env.PORT, 10) || 3000;
const host = process.env.HOST || '0.0.0.0';
const publicDir = path.join(__dirname, 'public');

if (process.env.NODE_ENV === 'development') {
  try {
    const livereload = require('livereload');
    const connectLivereload = require('connect-livereload');
    const liveReloadServer = livereload.createServer({ exts: ['html', 'css', 'js'] });

    liveReloadServer.watch(publicDir);
    app.use(connectLivereload());

    liveReloadServer.server.once('connection', () => {
      setTimeout(() => {
        liveReloadServer.refresh('/');
      }, 100);
    });
  } catch (error) {
    console.warn('Live reload niet beschikbaar in development:', error.message);
  }
}

app.use('/healthz', (req, res) => {
  res.status(200).send('ok');
});

// ---------------------------------------------------------------------------
// Stations: alles staat in stations.json (locaties, namen, tarief, klaar-knop,
// vrije sessie, inactiviteitscheck). Per station kan elke instelling uit
// 'defaults' overschreven worden.
// ---------------------------------------------------------------------------
const stationConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'stations.json'), 'utf8'));
const stationSettings = new Map(stationConfig.stations.map((station) => {
  const merged = { ...stationConfig.defaults, ...station };
  merged.pricing = { ...stationConfig.defaults.pricing, ...(station.pricing || {}) };
  merged.name = station.name || station.label;
  return [station.folder, merged];
}));
const validFolders = stationConfig.stations.map((station) => station.folder);
function stationSetting(folder) {
  return stationSettings.get(folder) || null;
}
// Lightspeed-koppeling (bon bij "Betaald"); zie lightspeed.js.
// De OAuth-toegang staat in Neon (LIGHTSPEED_DATABASE_URL of dezelfde database
// als de analyse), zodat die een deploy overleeft.
const lightspeedDatabaseUrl = (process.env.LIGHTSPEED_DATABASE_URL || process.env.ANALYTICS_DATABASE_URL || '').trim();
let lightspeedSql = null;
try {
  if (lightspeedDatabaseUrl) lightspeedSql = setupAnalytics.createNeonClient(lightspeedDatabaseUrl);
} catch (error) {
  console.warn('Lightspeed: database-adres ongeldig, toegang wordt in uploads/ bewaard:', error.message);
}
const lightspeed = createLightspeed({ config: stationConfig.lightspeed || {}, stationSetting, dataDir: 'uploads', sql: lightspeedSql });
const maxUploadFilesPerRequest = 50;
const accessLinkTtlMs = 10 * 60 * 1000;
const supportedUploadExtensions = new Set(['.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif']);
const genericUploadMimeTypes = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/download',
  'application/force-download',
  'application/x-download',
  'application/unknown'
]);
const extensionMimeTypes = {
  '.pdf': new Set(['application/pdf']),
  '.doc': new Set(['application/msword', 'application/doc', 'application/vnd.ms-word']),
  '.docx': new Set([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip'
  ]),
  '.txt': new Set(['text/plain']),
  '.jpg': new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']),
  '.jpeg': new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']),
  '.png': new Set(['image/png', 'image/x-png']),
  '.webp': new Set(['image/webp']),
  '.gif': new Set(['image/gif']),
  '.bmp': new Set(['image/bmp', 'image/x-ms-bmp']),
  '.tif': new Set(['image/tiff']),
  '.tiff': new Set(['image/tiff']),
  '.avif': new Set(['image/avif']),
  '.heic': new Set(['image/heic', 'image/heif']),
  '.heif': new Set(['image/heif', 'image/heic'])
};

// In-memory ownership and access registry (ephemeral on restart).
const fileOwners = new Map();
const accessLinks = new Map();
const activeSessionOwners = new Map();

// pdf.js (pagina-miniaturen in "Kies pagina's" bij direct printen).
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build'), {
  setHeaders: (res, filePath) => { if (filePath.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); }
}));
// Dezelfde opmaak als /fit-pdf, maar in de browser van de kiosk (fastPrint): geen upload naar de server.
app.use('/vendor/pdf-lib', express.static(path.join(__dirname, 'node_modules', 'pdf-lib', 'dist')));
let browserLayoutJs = null;
app.get('/vendor/pdf-layout.js', (req, res) => {
  try {
    if (!browserLayoutJs) {
      const code = fs.readFileSync(path.join(__dirname, 'pdf-layout.js'), 'utf8');
      browserLayoutJs = '(function(){var module={exports:{}};var require=function(){return window.PDFLib;};\n'
        + code + '\nwindow.FDPLayout=module.exports;})();\n';
    }
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(browserLayoutJs);
  } catch (error) {
    res.status(500).send('// pdf-layout niet beschikbaar');
  }
});
app.use(express.static(publicDir));

app.get('/qr', async (req, res) => {
  const text = typeof req.query.text === 'string' ? req.query.text : '';
  const sizeRaw = Number.parseInt(req.query.size, 10);
  const size = Number.isFinite(sizeRaw) && sizeRaw >= 100 && sizeRaw <= 1200 ? sizeRaw : 220;

  if (!text || text.length > 3000) {
    return res.status(400).send('Invalid qr text');
  }

  try {
    const svg = await QRCode.toString(text, {
      type: 'svg',
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M'
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(svg);
  } catch (error) {
    return res.status(500).send('QR generation failed');
  }
});

// Ensure all upload folders exist
const uploadDirs = validFolders.map(folder => path.join('uploads', folder));
uploadDirs.forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

function isValidFolder(folder) {
  return validFolders.includes(folder);
}

function getUploaderToken(req) {
  const token = req.get('x-uploader-token');
  if (!token || typeof token !== 'string') return null;
  if (token.length < 16 || token.length > 200) return null;
  return token;
}

function buildFileKey(folder, filename) {
  return `${folder}/${filename}`;
}

function cleanupExpiredAccessLinks() {
  const now = Date.now();
  for (const [code, data] of accessLinks.entries()) {
    if (data.expiresAt <= now) accessLinks.delete(code);
  }
}

function setActiveSessionOwner(folder, uploaderToken) {
  activeSessionOwners.set(folder, uploaderToken);

  // Invalidate old QR codes for this folder immediately.
  for (const [code, data] of accessLinks.entries()) {
    if (data.folder === folder) {
      accessLinks.delete(code);
    }
  }
}

function resolveAccess(req, folder) {
  cleanupExpiredAccessLinks();
  const accessCode = req.query.access;
  if (typeof accessCode !== 'string' || !accessCode) return null;
  const access = accessLinks.get(accessCode);
  if (!access) return null;
  if (access.folder !== folder) return null;
  if (access.expiresAt <= Date.now()) {
    accessLinks.delete(accessCode);
    return null;
  }
  return access;
}

function resolveOwner(req, folder) {
  const directToken = getUploaderToken(req);
  if (directToken) return directToken;
  const access = resolveAccess(req, folder);
  if (access) return access.uploaderToken;
  return null;
}

function requireOwner(req, res, folder) {
  const ownerToken = resolveOwner(req, folder);
  if (!ownerToken) {
    res.status(401).json({ error: 'Unauthorized. Geldige uploader-token of access-token vereist.' });
    return null;
  }

  const activeOwner = activeSessionOwners.get(folder);
  if (activeOwner && activeOwner !== ownerToken) {
    res.status(403).json({ error: 'Sessie verlopen. Scan een nieuwe QR-code om door te gaan.' });
    return null;
  }

  if (!activeOwner) {
    activeSessionOwners.set(folder, ownerToken);
  }

  return ownerToken;
}

// Helper function
function getUploadExtension(filename) {
  return path.extname(filename || '').toLowerCase();
}

function isGenericUploadMimeType(mimeType) {
  return genericUploadMimeTypes.has((mimeType || '').toLowerCase());
}

function isAllowedMimeType(extension, mimeType) {
  const normalizedMimeType = (mimeType || '').toLowerCase();

  if (isGenericUploadMimeType(normalizedMimeType)) return true;
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif'].includes(extension) && normalizedMimeType.startsWith('image/')) return true;

  const allowedMimeTypes = extensionMimeTypes[extension];
  return Boolean(allowedMimeTypes && allowedMimeTypes.has(normalizedMimeType));
}

function validateUploadCandidate(file) {
  const extension = getUploadExtension(file && file.originalname);

  if (!supportedUploadExtensions.has(extension)) {
    return {
      ok: false,
      error: 'Unsupported file type. Ondersteunde bestanden: PDF, DOC, DOCX, TXT, JPG, JPEG, PNG, WEBP, GIF, BMP, TIF, TIFF, AVIF, HEIC, HEIF.'
    };
  }

  if (!isAllowedMimeType(extension, file && file.mimetype)) {
    return {
      ok: false,
      error: 'Unsupported file type. Het bestandstype of MIME-type wordt niet ondersteund.'
    };
  }

  return { ok: true, extension };
}

function sanitizeUploadedFilename(originalName) {
  const baseName = path.basename(String(originalName || 'bestand'));
  const normalized = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '-')
    .trim();

  if (!normalized) return 'bestand';
  if (normalized === '.' || normalized === '..') return 'bestand';
  return normalized;
}

function resolveUniqueFilename(uploadPath, originalName) {
  const sanitizedName = sanitizeUploadedFilename(originalName);
  const parsed = path.parse(sanitizedName);
  const extension = parsed.ext;
  const rawBase = parsed.name || 'bestand';
  const safeBase = rawBase.trim() || 'bestand';

  let candidate = safeBase + extension;
  let counter = 2;

  while (fs.existsSync(path.join(uploadPath, candidate))) {
    candidate = `${safeBase} (${counter})${extension}`;
    counter += 1;
  }

  return candidate;
}

function createUploadMiddleware(uploadPath) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadPath),
    filename: (req, file, cb) => {
      const filename = resolveUniqueFilename(uploadPath, file.originalname);
      cb(null, filename);
    }
  });

  return multer({
    storage: storage,
    fileFilter: (req, file, cb) => {
      const validation = validateUploadCandidate(file);
      if (!validation.ok) {
        const error = new Error(validation.error);
        error.statusCode = 400;
        return cb(error);
      }

      return cb(null, true);
    }
  });
}

function createUploadRoute(folder) {
  return (req, res) => {
    const sessionAccess = resolveAccess(req, folder);
    const uploaderToken = sessionAccess ? sessionAccess.uploaderToken : getUploaderToken(req);
    if (!uploaderToken) {
      return res.status(401).json({ error: 'Uploader token ontbreekt.' });
    }

    const activeOwner = activeSessionOwners.get(folder);
    if (activeOwner && activeOwner !== uploaderToken) {
      return res.status(403).json({ error: 'Sessie verlopen. Scan een nieuwe QR-code om door te gaan.' });
    }
    if (!activeOwner) {
      activeSessionOwners.set(folder, uploaderToken);
    }

    let uploadedFiles = [];
    if (Array.isArray(req.files)) {
      uploadedFiles = req.files;
    } else if (req.files && typeof req.files === 'object') {
      uploadedFiles = Object.values(req.files).flat();
    } else if (req.file) {
      uploadedFiles = [req.file];
    }

    if (uploadedFiles.length === 0) {
      return res.status(400).json({ error: 'Geen bestand ontvangen.' });
    }

    uploadedFiles.forEach((uploadedFile) => {
      fileOwners.set(buildFileKey(folder, uploadedFile.filename), uploaderToken);
    });

    return res.status(200).json({
      ok: true,
      filenames: uploadedFiles.map((uploadedFile) => uploadedFile.filename),
      folder
    });
  };
}

function sanitizeAndResolveFilePath(folder, filename) {
  const filePath = path.join('uploads', folder, filename);
  const resolvedPath = path.resolve(filePath);
  const resolvedDir = path.resolve(`uploads/${folder}`);
  if (!resolvedPath.startsWith(resolvedDir)) return null;
  if (!fs.existsSync(filePath)) return null;
  return { filePath, resolvedPath };
}

function userOwnsFile(folder, filename, ownerToken) {
  const owner = fileOwners.get(buildFileKey(folder, filename));
  return owner && owner === ownerToken;
}

async function sendPdfFromFile(res, inputPath, outputName, extension, options = {}) {
  const disposition = options.disposition || 'attachment';
  const pdfFileName = `${outputName}.pdf`;
  // Word-bestanden echt omzetten met LibreOffice (stations met "officeTools").
  if (options.folder && officeToolsFor(options.folder) && office.isOfficeFile(inputPath)) {
    const pdf = await office.toPdf(inputPath);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(pdfFileName)}"`);
    return res.end(pdf);
  }
  const doc = new PDFKitDocument({ margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="${pdfFileName}"`);
  doc.pipe(res);

  if (extension === '.txt') {
    const textContent = fs.readFileSync(inputPath, 'utf8');
    doc.fontSize(12).text(textContent || '(Leeg tekstbestand)');
  } else if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif'].includes(extension)) {
    let imageSource = inputPath;
    if (!['.jpg', '.jpeg', '.png'].includes(extension)) {
      imageSource = await sharp(inputPath).png().toBuffer();
    }

    doc.image(imageSource, {
      fit: [520, 700],
      align: 'center',
      valign: 'center'
    });
  } else {
    doc.fontSize(13).text('Dit bestandstype kan niet inhoudelijk gerenderd worden naar PDF.');
    doc.moveDown(1);
    doc.text(`Bestandsnaam: ${outputName}${extension}`);
  }

  doc.end();
}

function getSafeFolderFiles(folder) {
  const folderPath = path.resolve(path.join('uploads', folder));
  const files = fs.readdirSync(folderPath)
    .filter(f => f !== '.DS_Store')
    .filter((filename) => {
      const absolutePath = path.resolve(path.join(folderPath, filename));
      return absolutePath.startsWith(folderPath) && fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile();
    });

  return { folderPath, files };
}

function imageTargetSize(pageWidth, pageHeight, imageWidth, imageHeight) {
  const margin = 36;
  const maxWidth = pageWidth - (margin * 2);
  const maxHeight = pageHeight - (margin * 2);
  const scale = Math.min(maxWidth / imageWidth, maxHeight / imageHeight);
  return {
    width: imageWidth * scale,
    height: imageHeight * scale,
    margin
  };
}

async function addNotePage(doc, font, title, message) {
  const page = doc.addPage([595.28, 841.89]);
  page.drawText(title, {
    x: 40,
    y: 790,
    size: 16,
    font
  });
  page.drawText(message, {
    x: 40,
    y: 760,
    size: 11,
    font,
    maxWidth: 515,
    lineHeight: 14
  });
}

async function appendImageAsPdfPage(doc, filePath, extension) {
  const imageBuffer = fs.readFileSync(filePath);
  let embedBuffer = imageBuffer;
  let embedType = extension;

  if (!['.jpg', '.jpeg', '.png'].includes(extension)) {
    embedBuffer = await sharp(imageBuffer).png().toBuffer();
    embedType = '.png';
  }

  const image = embedType === '.png'
    ? await doc.embedPng(embedBuffer)
    : await doc.embedJpg(embedBuffer);

  const page = doc.addPage([595.28, 841.89]);
  const size = imageTargetSize(page.getWidth(), page.getHeight(), image.width, image.height);
  page.drawImage(image, {
    x: (page.getWidth() - size.width) / 2,
    y: (page.getHeight() - size.height) / 2,
    width: size.width,
    height: size.height
  });
}

async function appendTextAsPdfPages(doc, font, filePath, filename) {
  const rawText = fs.readFileSync(filePath, 'utf8');
  const content = rawText && rawText.trim() ? rawText : '(Leeg tekstbestand)';
  const chunkSize = 3600;

  for (let offset = 0; offset < content.length; offset += chunkSize) {
    const chunk = content.slice(offset, offset + chunkSize);
    const page = doc.addPage([595.28, 841.89]);
    const pageNumber = Math.floor(offset / chunkSize) + 1;

    page.drawText(`${filename} (tekst) - pagina ${pageNumber}`, {
      x: 40,
      y: 790,
      size: 12,
      font
    });

    page.drawText(chunk, {
      x: 40,
      y: 760,
      size: 10,
      font,
      maxWidth: 515,
      lineHeight: 12
    });
  }
}

async function createCombinedPdfBuffer(folder, files) {
  const outputPdf = await PDFLibDocument.create();
  const font = await outputPdf.embedFont(StandardFonts.Helvetica);
  let addedPages = 0;

  for (const filename of files) {
    const extension = path.extname(filename).toLowerCase();
    const { filePath } = sanitizeAndResolveFilePath(folder, filename) || {};
    if (!filePath) continue;

    try {
      if (extension === '.pdf') {
        const sourceBytes = fs.readFileSync(filePath);
        const sourcePdf = await PDFLibDocument.load(sourceBytes, { ignoreEncryption: true });
        const sourcePageIndices = sourcePdf.getPageIndices();
        if (sourcePageIndices.length === 0) {
          await addNotePage(outputPdf, font, 'Lege PDF overgeslagen', `Bestand ${filename} bevat geen pagina's.`);
          addedPages += 1;
          continue;
        }
        const copiedPages = await outputPdf.copyPages(sourcePdf, sourcePageIndices);
        copiedPages.forEach((page) => outputPdf.addPage(page));
        addedPages += copiedPages.length;
        continue;
      }

      if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif'].includes(extension)) {
        await appendImageAsPdfPage(outputPdf, filePath, extension);
        addedPages += 1;
        continue;
      }

      if (officeToolsFor(folder) && office.isOfficeFile(filename)) {
        const converted = await PDFLibDocument.load(await office.toPdf(filePath), { ignoreEncryption: true });
        const pages = await outputPdf.copyPages(converted, converted.getPageIndices());
        pages.forEach((page) => outputPdf.addPage(page));
        addedPages += pages.length;
        continue;
      }

      if (extension === '.txt') {
        await appendTextAsPdfPages(outputPdf, font, filePath, filename);
        addedPages += 1;
        continue;
      }

      await addNotePage(outputPdf, font, 'Bestand toegevoegd als infopagina', `Bestand ${filename} kon niet inhoudelijk worden gerenderd naar PDF. Dit info-blad is toegevoegd zodat alle uploads in de printset zitten.`);
      addedPages += 1;
    } catch (error) {
      await addNotePage(outputPdf, font, 'Bestand kon niet verwerkt worden', `Bestand ${filename} kon niet worden toegevoegd. Reden: ${error.message}`);
      addedPages += 1;
    }
  }

  if (addedPages === 0) {
    await addNotePage(outputPdf, font, 'Geen bestanden verwerkt', 'Er waren geen bruikbare bestanden om samen te voegen.');
  }

  return Buffer.from(await outputPdf.save());
}

function streamZipDownload(res, folder, files) {
  const zipFilename = `${folder}-files.zip`;
  const folderPath = path.resolve(path.join('uploads', folder));

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

  const archive = archiver('zip', { zlib: { level: 9 } });

  archive.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.end();
  });

  archive.pipe(res);

  for (const filename of files) {
    const absolutePath = path.resolve(path.join(folderPath, filename));
    if (absolutePath.startsWith(folderPath) && fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
      archive.file(absolutePath, { name: filename });
    }
  }

  archive.finalize();
}

// Weigert uploads zolang een station met timer niet is geactiveerd
// (draait vóór multer, dus er wordt niets opgeslagen).
function requireActivatedStation(folder) {
  return (req, res, next) => {
    if (!timerFolders.includes(folder)) return next();
    const session = stationSessions.get(folder);
    if (session && !session.stoppedAt) return next(); // actief of gepauzeerd
    return res.status(423).json({ error: 'Deze computer is nog niet geactiveerd. Vraag een van onze medewerkers om hem te activeren.' });
  };
}

// ---------------------------------------------------------------------------
// Word-bestanden bewerken en omzetten naar PDF (stations met "officeTools")
//
// GET  /office/html/:folder/:filename  -> bewerkbare HTML voor de editor op de kiosk
// POST /office/save/:folder/:filename  -> bewerkte tekst opslaan als "<naam> (bewerkt).docx" (origineel blijft)
// POST /office/pdf/:folder/:filename   -> Word-bestand omzetten naar PDF (nieuw bestand)
// Alleen terwijl de computer is geactiveerd.
// ---------------------------------------------------------------------------
function officeToolsFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.officeTools && office.isAvailable());
}

function officeTarget(req, res) {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder) || !officeToolsFor(folder)) {
    res.status(404).json({ error: 'Word bewerken is niet beschikbaar op deze computer.' });
    return null;
  }
  const session = stationSessions.get(folder);
  if (timerFolders.includes(folder) && (!session || session.stoppedAt)) {
    res.status(423).json({ error: 'Deze computer is nog niet geactiveerd.' });
    return null;
  }
  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file || !office.isOfficeFile(filename)) {
    res.status(404).json({ error: 'Word-bestand niet gevonden.' });
    return null;
  }
  return { folder, filename, file };
}

// Nieuw bestand naast het origineel, met dezelfde eigenaar (zodat het in de lijst van de klant staat).
function saveNewFile(folder, sourceName, wantedName, buffer) {
  const uploadPath = path.join('uploads', folder);
  const name = resolveUniqueFilename(uploadPath, wantedName);
  fs.writeFileSync(path.join(uploadPath, name), buffer);
  const owner = fileOwners.get(buildFileKey(folder, sourceName));
  if (owner) fileOwners.set(buildFileKey(folder, name), owner);
  return name;
}

app.get('/office/html/:folder/:filename', async (req, res) => {
  const target = officeTarget(req, res);
  if (!target) return;
  try {
    const result = await office.toEditableHtml(target.file.filePath);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: 'Kon het document niet openen: ' + error.message });
  }
});

// Bewerkte tekst opslaan als "<naam> (bewerkt).docx" naast het origineel. Het origineel
// blijft altijd staan; er is per document maar één bewerkte versie (die wordt bijgewerkt).
// De kiosk zet die versie direct naast het origineel, met een label.
function editedNameFor(filename) {
  const base = path.parse(filename).name.replace(/ \(bewerkt\)$/, '');
  return base + ' (bewerkt).docx';
}

app.post('/office/save/:folder/:filename', express.json({ limit: '25mb' }), async (req, res) => {
  const target = officeTarget(req, res);
  if (!target) return;
  const body = req.body || {};
  if (typeof body.html !== 'string' || !body.html.trim()) return res.status(400).json({ error: 'Het document is leeg.' });
  try {
    const buffer = await office.htmlTo(body.html, 'docx', typeof body.style === 'string' ? body.style : '');
    const name = editedNameFor(target.filename);
    fs.writeFileSync(path.join('uploads', target.folder, name), buffer);
    if (name !== target.filename) {
      const owner = fileOwners.get(buildFileKey(target.folder, target.filename));
      if (owner) fileOwners.set(buildFileKey(target.folder, name), owner);
    }
    return res.json({ ok: true, file: name });
  } catch (error) {
    return res.status(500).json({ error: 'Opslaan mislukt: ' + error.message });
  }
});

app.post('/office/pdf/:folder/:filename', async (req, res) => {
  const target = officeTarget(req, res);
  if (!target) return;
  try {
    const pdf = await office.toPdf(target.file.filePath);
    const name = saveNewFile(target.folder, target.filename, path.parse(target.filename).name + '.pdf', pdf);
    return res.json({ ok: true, file: name });
  } catch (error) {
    return res.status(500).json({ error: 'Omzetten naar PDF mislukt: ' + error.message });
  }
});

// ---------------------------------------------------------------------------
// Labels en tickets: PDF op een hele, halve of kwart pagina, 1/2/4 keer, of
// meerdere labels samen op één A4/A3-vel (stations met "labelTools").
// GET /pdf-info/:folder/:filename   -> { pages, widthMm, heightMm, small }
// GET /layout-pdf/:folder?files=[..]&paper=a4|a3&size=full|half|quarter&copies=1..8&orient=auto|portrait|landscape
//     -> het vel als PDF om direct te printen (er wordt geen bestand opgeslagen)
// ---------------------------------------------------------------------------
function labelToolsFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.labelTools);
}

function labelGuard(folder, res) {
  if (!isValidFolder(folder) || !labelToolsFor(folder)) {
    res.status(404).json({ error: 'Niet beschikbaar op deze computer.' });
    return false;
  }
  const session = stationSessions.get(folder);
  if (timerFolders.includes(folder) && (!session || session.stoppedAt)) {
    res.status(423).json({ error: 'Deze computer is nog niet geactiveerd.' });
    return false;
  }
  return true;
}

app.get('/pdf-info/:folder/:filename', async (req, res) => {
  const { folder, filename } = req.params;
  if (!labelGuard(folder, res)) return;
  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file || path.extname(filename).toLowerCase() !== '.pdf') return res.status(404).json({ error: 'PDF niet gevonden.' });
  try {
    const result = await pdfLayout.info(fs.readFileSync(file.filePath));
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error) {
    return res.status(422).json({ error: 'Deze PDF kan niet gelezen worden.' });
  }
});

app.get('/layout-pdf/:folder', async (req, res) => {
  const { folder } = req.params;
  if (!labelGuard(folder, res)) return;
  let names = [];
  try { names = JSON.parse(String(req.query.files || '[]')); } catch (error) { names = []; }
  if (!Array.isArray(names) || !names.length || names.length > 40) return res.status(400).json({ error: 'Kies een of meer PDF-bestanden.' });
  const items = [];
  for (const name of names) {
    const file = typeof name === 'string' ? sanitizeAndResolveFilePath(folder, name) : null;
    if (!file || path.extname(name).toLowerCase() !== '.pdf') return res.status(404).json({ error: 'PDF niet gevonden: ' + name });
    items.push({ buffer: fs.readFileSync(file.filePath) });
  }
  try {
    const result = await pdfLayout.layout(items, {
      paper: String(req.query.paper || 'a4'),
      size: String(req.query.size || 'full'),
      copies: req.query.copies,
      orient: String(req.query.orient || 'auto')
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="labels.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Sheets', String(result.sheets));
    return res.end(result.buffer);
  } catch (error) {
    return res.status(422).json({ error: 'Het vel kon niet gemaakt worden: ' + error.message });
  }
});

// ---------------------------------------------------------------------------
// Passend op pagina (stations met "printFit" in stations.json, bv. ["a4","a3"]).
// Het voorbeeldscherm stuurt de PDF die geprint gaat worden; terug komt dezelfde
// PDF met elke pagina passend (en zo nodig gedraaid) op een A4- of A3-vel.
// POST /fit-pdf/:folder?paper=a4|a3|original&copies=1..99   body: application/pdf
// Met hotFolderPrint ook: duplex=1, scale=fit|actual, size=full|half|quarter (1/2/4 per vel),
// pages=2-5 of 1,3,6-8. Antwoord-headers: X-Source-Pages, X-Printed-Sides, X-Paper-Sheets.
// duplex=1: bij een oneven aantal pagina's een lege pagina na elk exemplaar, zodat
// een nieuw exemplaar nooit op de achterkant van het vorige begint.
// 'original' laat het formaat zoals het is en herhaalt alleen het aantal exemplaren.
// ---------------------------------------------------------------------------
function printFitFor(folder) {
  const settings = stationSetting(folder);
  const value = settings && settings.printFit;
  if (!Array.isArray(value)) return [];
  return value.filter((paper) => paper === 'a4' || paper === 'a3');
}

// Aantal exemplaren in het voorbeeldscherm (stations met "printCopies").
function printCopiesFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.printCopies && printFitFor(folder).length);
}

// Direct printen via hot folders op de kiosk-pc (stations met "hotFolderPrint").
// De kiosk downloadt de printklare PDF; het printscript op de pc print hem.
// Versie van deze server (Render zet de commit in RENDER_GIT_COMMIT). Stations met
// "autoUpdate" herladen de kioskpagina zodra er een nieuwe versie is en er geen sessie loopt.
const appVersion = String(process.env.RENDER_GIT_COMMIT || Date.now());

function hotFolderPrintFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.hotFolderPrint && printFitFor(folder).length);
}

app.post('/fit-pdf/:folder', express.raw({ type: 'application/pdf', limit: '150mb' }), async (req, res) => {
  const { folder } = req.params;
  const paper = String(req.query.paper || 'a4').toLowerCase();
  const fitPapers = isValidFolder(folder) ? printFitFor(folder) : [];
  const copiesAllowed = isValidFolder(folder) && (printCopiesFor(folder) || hotFolderPrintFor(folder));
  if (!fitPapers.length || (paper === 'original' ? !copiesAllowed : !fitPapers.includes(paper))) {
    return res.status(404).json({ error: 'Niet beschikbaar op deze computer.' });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    return res.status(400).json({ error: 'Geen PDF ontvangen.' });
  }
  try {
    // Extra keuzes (pagina's, ware grootte, pagina's per vel, dubbelzijdig): stations met hotFolderPrint.
    const extra = hotFolderPrintFor(folder);
    const size = extra && ['full', 'half', 'quarter'].includes(req.query.size) ? req.query.size : 'full';
    const result = await pdfLayout.layout([{ buffer: req.body }], {
      paper,
      size,
      copies: copiesAllowed ? req.query.copies : 1,
      maxCopies: 99,
      collate: true,
      orient: 'auto',
      duplex: extra && req.query.duplex === '1',
      scale: extra && req.query.scale === 'actual' ? 'actual' : 'fit',
      pages: extra ? String(req.query.pages || '') : ''
    });
    res.setHeader('X-Source-Pages', String(result.sourcePages));
    res.setHeader('X-Printed-Sides', String(result.printedSides));
    res.setHeader('X-Paper-Sheets', String(result.paperSheets));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(result.buffer);
  } catch (error) {
    return res.status(422).json({ error: 'Het formaat kon niet aangepast worden.' });
  }
});

// Upload routes
validFolders.forEach((folder) => {
  app.post('/upload_' + folder, requireActivatedStation(folder), createUploadMiddleware('uploads/' + folder).fields([{ name: 'mijnBestand', maxCount: maxUploadFilesPerRequest }, { name: 'mijnBestand[]', maxCount: maxUploadFilesPerRequest }]), createUploadRoute(folder));
});

// Compatibility route so QR links also work when .html is omitted.
app.get('/upload_test_copy1', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'upload_test_copy1.html'));
});

app.post('/secure/access-link/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const uploaderToken = getUploaderToken(req);
  if (!uploaderToken) {
    return res.status(401).json({ error: 'Uploader token ontbreekt.' });
  }

  // New QR means new session owner for this folder.
  setActiveSessionOwner(folder, uploaderToken);

  const accessCode = crypto.randomBytes(18).toString('hex');
  accessLinks.set(accessCode, {
    uploaderToken,
    folder,
    expiresAt: Date.now() + accessLinkTtlMs
  });

  const pageName = `files_${folder}.html`;
  return res.json({
    ok: true,
    accessCode,
    expiresInSeconds: Math.floor(accessLinkTtlMs / 1000),
    accessPath: `/${pageName}?access=${encodeURIComponent(accessCode)}`
  });
});

app.post('/secure/start-session/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const uploaderToken = getUploaderToken(req);
  if (!uploaderToken) {
    return res.status(401).json({ error: 'Uploader token ontbreekt.' });
  }

  setActiveSessionOwner(folder, uploaderToken);
  return res.json({ ok: true, folder });
});

// Protected file listing
app.get('/secure/files/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const folderPath = `uploads/${folder}`;
  try {
    const files = fs.readdirSync(folderPath)
      .filter(f => f !== '.DS_Store')
      .filter(f => userOwnsFile(folder, f, ownerToken));

    res.json({ folder, files, count: files.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Protected file download
app.get('/secure/download/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;

  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');
  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');
  if (!userOwnsFile(folder, filename, ownerToken)) {
    return res.status(403).send('Geen toegang tot dit bestand');
  }

  res.download(file.filePath, filename);
});

app.get('/secure/download-all/:folder', (req, res) => {
  const { folder } = req.params;

  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const folderPath = path.join('uploads', folder);
  try {
    const files = fs.readdirSync(folderPath)
      .filter(f => f !== '.DS_Store')
      .filter(f => userOwnsFile(folder, f, ownerToken));

    if (files.length === 0) {
      return res.status(404).json({ error: 'Geen bestanden gevonden om te downloaden.' });
    }

    return streamZipDownload(res, folder, files);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/secure/download-all-pdf/:folder', async (req, res) => {
  const { folder } = req.params;

  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  try {
    const { files } = getSafeFolderFiles(folder);
    const ownedFiles = files.filter((filename) => userOwnsFile(folder, filename, ownerToken));

    if (ownedFiles.length === 0) {
      return res.status(404).json({ error: 'Geen bestanden gevonden om te downloaden.' });
    }

    const pdfBuffer = await createCombinedPdfBuffer(folder, ownedFiles);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${folder}-files.pdf"`);
    return res.send(pdfBuffer);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/secure/preview/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');
  if (!userOwnsFile(folder, filename, ownerToken)) return res.status(403).send('Geen toegang tot dit bestand');

  res.sendFile(file.resolvedPath);
});

app.get('/secure/text-preview/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');
  if (!userOwnsFile(folder, filename, ownerToken)) return res.status(403).send('Geen toegang tot dit bestand');

  const extension = path.extname(filename).toLowerCase();
  if (extension !== '.txt') return res.status(400).send('Alleen tekstpreview is ondersteund');

  const content = fs.readFileSync(file.filePath, 'utf8').slice(0, 5000);
  res.type('text/plain').send(content || '(Leeg bestand)');
});

app.get('/secure/render-pdf/:folder/:filename', async (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');
  if (!userOwnsFile(folder, filename, ownerToken)) return res.status(403).send('Geen toegang tot dit bestand');

  const extension = path.extname(filename).toLowerCase();
  const baseName = path.basename(filename, extension);

  const inlineRequested = req.query.inline === '1';

  if (extension === '.pdf') {
    if (inlineRequested) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${baseName}.pdf"`);
      return res.sendFile(file.resolvedPath);
    }
    return res.download(file.filePath, `${baseName}.pdf`);
  }

  try {
    await sendPdfFromFile(res, file.filePath, baseName, extension, {
      disposition: inlineRequested ? 'inline' : 'attachment',
      folder
    });
  } catch (error) {
    res.status(500).send('Kon PDF niet renderen: ' + error.message);
  }
});

app.delete('/secure/delete/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).json({ error: 'Invalid folder' });

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).json({ error: 'File not found' });
  if (!userOwnsFile(folder, filename, ownerToken)) return res.status(403).json({ error: 'Geen toegang tot dit bestand' });

  try {
    fs.unlinkSync(file.filePath);
    fileOwners.delete(buildFileKey(folder, filename));
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/secure/delete-all/:folder', (req, res) => {
  const { folder } = req.params;
  if (!isValidFolder(folder)) return res.status(400).json({ error: 'Invalid folder' });

  const ownerToken = requireOwner(req, res, folder);
  if (!ownerToken) return;

  const folderPath = path.join('uploads', folder);

  try {
    const files = fs.readdirSync(folderPath)
      .filter(filename => filename !== '.DS_Store')
      .filter(filename => userOwnsFile(folder, filename, ownerToken));

    for (const filename of files) {
      const filePath = path.join(folderPath, filename);
      const resolvedDir = path.resolve(folderPath);
      const resolvedFile = path.resolve(filePath);
      if (resolvedFile.startsWith(resolvedDir)) {
        fs.unlinkSync(filePath);
        fileOwners.delete(buildFileKey(folder, filename));
      }
    }

    return res.json({ ok: true, deleted: files.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/preview/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');

  res.sendFile(file.resolvedPath);
});

// Kleine miniatuur voor de fotoalbum-weergave (ongeveer 320 px, juist gedraaid).
app.get('/thumb/:folder/:filename', async (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');

  const extension = getUploadExtension(filename);
  if (!['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif'].includes(extension)) {
    return res.status(415).send('No thumbnail for this file type');
  }

  try {
    const thumbnail = await sharp(file.resolvedPath)
      .rotate()
      .resize(320, 320, { fit: 'cover', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(thumbnail);
  } catch (error) {
    return res.status(500).send('Thumbnail failed');
  }
});

app.get('/text-preview/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');

  const extension = path.extname(filename).toLowerCase();
  if (extension !== '.txt') return res.status(400).send('Alleen tekstpreview is ondersteund');

  const content = fs.readFileSync(file.filePath, 'utf8').slice(0, 5000);
  res.type('text/plain').send(content || '(Leeg bestand)');
});

// Eerste pagina van een PDF als JPEG, voor Impose (foto aangeleverd als PDF).
// Adres: /pdf-image/<station>/<bestand.pdf>.jpg  (alleen stations met hotFolderPrint)
app.get('/pdf-image/:folder/:filename', async (req, res) => {
  const { folder } = req.params;
  if (!isValidFolder(folder) || !hotFolderPrintFor(folder)) return res.status(404).send('Not available');
  const pdfName = String(req.params.filename).replace(/\.jpg$/i, '');
  if (path.extname(pdfName).toLowerCase() !== '.pdf') return res.status(415).send('Only PDF');
  const file = sanitizeAndResolveFilePath(folder, pdfName);
  if (!file) return res.status(404).send('File not found');
  try {
    const stat = fs.statSync(file.resolvedPath);
    const jpeg = await pdfImage.firstPageJpeg(fs.readFileSync(file.resolvedPath), file.resolvedPath + '|' + stat.mtimeMs + '|' + stat.size);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(jpeg);
  } catch (error) {
    console.error('pdf-image error:', error.message);
    return res.status(422).send('Could not render PDF');
  }
});

app.get('/render-pdf/:folder/:filename', async (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');

  const extension = path.extname(filename).toLowerCase();
  const baseName = path.basename(filename, extension);

  const inlineRequested = req.query.inline === '1';

  if (extension === '.pdf') {
    if (inlineRequested) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${baseName}.pdf"`);
      return res.sendFile(file.resolvedPath);
    }
    return res.download(file.filePath, `${baseName}.pdf`);
  }

  try {
    await sendPdfFromFile(res, file.filePath, baseName, extension, {
      disposition: inlineRequested ? 'inline' : 'attachment',
      folder
    });
  } catch (error) {
    res.status(500).send('Kon PDF niet renderen: ' + error.message);
  }
});

// Legacy public endpoint retained for backward compatibility.
app.get('/files/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const folderPath = `uploads/${folder}`;
  try {
    const files = fs.readdirSync(folderPath).filter(f => f !== '.DS_Store');
    res.json({ folder, files, count: files.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Legacy public download endpoint retained for backward compatibility.
app.get('/download/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).send('Invalid folder');

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).send('File not found');

  res.download(file.filePath, filename);
});

app.get('/download-all/:folder', (req, res) => {
  const { folder } = req.params;

  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  const folderPath = path.join('uploads', folder);
  try {
    const files = fs.readdirSync(folderPath)
      .filter(f => f !== '.DS_Store');

    if (files.length === 0) {
      return res.status(404).json({ error: 'Geen bestanden gevonden om te downloaden.' });
    }

    return streamZipDownload(res, folder, files);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/download-all-pdf/:folder', async (req, res) => {
  const { folder } = req.params;

  if (!isValidFolder(folder)) {
    return res.status(400).json({ error: 'Invalid folder' });
  }

  try {
    const { files } = getSafeFolderFiles(folder);

    if (files.length === 0) {
      return res.status(404).json({ error: 'Geen bestanden gevonden om te downloaden.' });
    }

    const pdfBuffer = await createCombinedPdfBuffer(folder, files);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${folder}-files.pdf"`);
    return res.send(pdfBuffer);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

// Public delete endpoint
app.delete('/delete/:folder/:filename', (req, res) => {
  const { folder, filename } = req.params;
  if (!isValidFolder(folder)) return res.status(400).json({ error: 'Invalid folder' });

  const file = sanitizeAndResolveFilePath(folder, filename);
  if (!file) return res.status(404).json({ error: 'File not found' });

  try {
    fs.unlinkSync(file.filePath);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Delete all files in a folder (called on new session)
app.delete('/delete-all/:folder', (req, res) => {
  const { folder } = req.params;
  if (!isValidFolder(folder)) return res.status(400).json({ error: 'Invalid folder' });

  const folderPath = `uploads/${folder}`;
  try {
    const files = fs.readdirSync(folderPath).filter(f => f !== '.DS_Store');
    for (const filename of files) {
      const filePath = path.join(folderPath, filename);
      const resolvedDir = path.resolve(folderPath);
      const resolvedFile = path.resolve(filePath);
      if (resolvedFile.startsWith(resolvedDir)) {
        fs.unlinkSync(filePath);
        fileOwners.delete(buildFileKey(folder, filename));
      }
    }
    return res.json({ ok: true, deleted: files.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Station timer (computer vrijgeven vanuit de backoffice)
//
// De backoffice start per station een sessie; het kioskscherm toont dan de
// verstreken tijd en de kosten rechtsonder. Tarief en andere instellingen
// per station staan in stations.json.
// Welke stations meedoen staat in STATION_TIMER_FOLDERS (komma-gescheiden),
// standaard alle stations.
// ---------------------------------------------------------------------------
// Tarief, klaar-knop en vrije sessie komen uit stations.json.
const stationPricing = stationConfig.defaults.pricing;
function pricingFor(folder) {
  const settings = stationSetting(folder);
  return settings ? settings.pricing : stationPricing;
}
// Stations waar de klant zelf op "Ik ben klaar" kan drukken (stopt de tijd).
const selfFinishFolders = validFolders.filter((folder) => stationSetting(folder).selfFinish);
// Stations waar het personeel een vrije sessie kan starten (geen tijdslimiet, geen kosten).
const freeSessionFolders = validFolders.filter((folder) => stationSetting(folder).freeSession);
const timerFolders = (process.env.STATION_TIMER_FOLDERS || validFolders.join(','))
  .split(',')
  .map((folder) => folder.trim())
  .filter((folder) => isValidFolder(folder));
const stationStateFile = path.join('uploads', '.station-sessions.json');
const stationSessions = new Map();

// Inactiviteitscheck: na X minuten zonder aanraking vraagt de kiosk 'Ben je nog bezig?'.
function idleCheckFor(folder) {
  const settings = stationSetting(folder);
  if (!settings || !settings.idleCheck) return null;
  return { minutes: settings.idleMinutes, countdownSeconds: settings.idleCountdownSeconds };
}

function stationLabel(folder) {
  const settings = stationSetting(folder);
  return settings ? settings.name : folder;
}

function calculateStationCostCents(elapsedMs, pricing) {
  const p = pricing || stationPricing;
  const baseMs = p.baseMinutes * 60 * 1000;
  const stepMs = p.stepMinutes * 60 * 1000;
  const extraSteps = elapsedMs > baseMs ? Math.ceil((elapsedMs - baseMs) / stepMs) : 0;
  return p.baseCents + extraSteps * p.stepCents;
}

function loadStationSessions() {
  try {
    if (!fs.existsSync(stationStateFile)) return;
    const saved = JSON.parse(fs.readFileSync(stationStateFile, 'utf8'));
    Object.entries(saved || {}).forEach(([folder, session]) => {
      if (timerFolders.includes(folder) && session && Number.isFinite(session.startedAt)) {
        stationSessions.set(folder, session);
      }
    });
  } catch (error) {
    console.warn('Station-sessies konden niet geladen worden:', error.message);
  }
}

function saveStationSessions() {
  try {
    fs.writeFileSync(stationStateFile, JSON.stringify(Object.fromEntries(stationSessions), null, 2));
  } catch (error) {
    console.warn('Station-sessies konden niet opgeslagen worden:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Printjes tellen (stations met "printCounting" in stations.json)
//
// Elke computer heeft een eigen printer. Het hulpprogramma tools/printer-agent.js
// draait in de winkel, leest via SNMP de tellers van de printer uit
// (zwart-wit/kleur, A4/A3) en stuurt ze naar POST /printer-agent/report.
// Printjes van een klant = tellerstand nu - tellerstand bij de start.
// Na "klaar" tellen nog 2 minuten mee (printjes die nog uit de printer komen).
// ---------------------------------------------------------------------------
const printTypes = ['bwA4', 'bwA3', 'colorA4', 'colorA3'];
const printerLatest = new Map(); // folder -> { counters, at, error }
const printerFreshMs = 60 * 1000;
const printerConnectedMs = 30 * 1000;
const printGraceAfterStopMs = 2 * 60 * 1000;

function printCountingFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.printCounting);
}

function printPricingFor(folder) {
  const settings = stationSetting(folder);
  return (settings && settings.printPricing) || stationConfig.defaults.printPricing || {};
}

// Staffelprijs per schijf: elke staffel geldt alleen voor de printjes binnen die staffel.
// Voorbeeld zwart-wit A4 [[150, 15], [300, 13], ...]: printje 1 t/m 150 kost 15 cent,
// printje 151 t/m 300 kost 13 cent. 151 printjes = 150 x 15 + 1 x 13 = 2263 cent.
function printTierParts(tiers, count) {
  const parts = [];
  let done = 0;
  for (const [upTo, cents] of tiers || []) {
    if (done >= count) break;
    const end = upTo === null ? count : Math.min(count, upTo);
    if (end > done) {
      parts.push({ count: end - done, unitCents: cents, cents: (end - done) * cents });
      done = end;
    }
  }
  return parts;
}

function calculatePrints(folder, counts) {
  const pricing = printPricingFor(folder);
  const lines = printTypes.map((type) => {
    const count = counts[type] || 0;
    const tiers = pricing[type] && pricing[type].tiers;
    const parts = printTierParts(tiers, count);
    const firstTier = tiers && tiers[0] ? tiers[0][1] : 0;
    return {
      type,
      label: (pricing[type] && pricing[type].label) || type,
      count,
      unitCents: parts.length ? parts[0].unitCents : firstTier, // prijs van de eerste staffel
      parts,
      cents: parts.reduce((sum, part) => sum + part.cents, 0)
    };
  });
  return {
    counts,
    lines: lines.filter((line) => line.count > 0),
    pages: lines.reduce((sum, line) => sum + line.count, 0),
    cents: lines.reduce((sum, line) => sum + line.cents, 0)
  };
}

function printerStatus(folder) {
  if (!printCountingFor(folder)) return null;
  const latest = printerLatest.get(folder);
  return {
    connected: !!(latest && !latest.error && Date.now() - latest.at < printerConnectedMs),
    lastSeen: latest ? latest.at : null,
    error: latest && latest.error ? latest.error : null
  };
}

function describePrints(folder, session) {
  if (!printCountingFor(folder) || !session) return null;
  const counts = {};
  printTypes.forEach((type) => {
    const base = session.printBase ? session.printBase[type] : null;
    const now = session.printNow ? session.printNow[type] : null;
    const made = Number.isFinite(base) && Number.isFinite(now) ? Math.max(0, now - base) : 0;
    // Correctie door het personeel (eigen printjes, misdrukken): niet meerekenen.
    const deduct = session.printDeduct ? Math.max(0, Math.floor(Number(session.printDeduct[type]) || 0)) : 0;
    counts[type] = Math.max(0, made - deduct);
  });
  const result = calculatePrints(folder, counts);
  result.deduct = session.printDeduct ? { ...session.printDeduct } : null;
  if (session.free && stationSetting(folder).freeSessionCoversPrints) result.cents = 0;
  result.started = !!session.printBase;
  return result;
}

function cleanCounters(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const counters = {};
  for (const type of printTypes) {
    const value = Number(raw[type]);
    if (!Number.isFinite(value) || value < 0) return null;
    counters[type] = Math.floor(value);
  }
  return counters;
}

// ---------------------------------------------------------------------------
// Downloads printen (stations met "downloadPrint"): de balk op de kiosk-pc (terugknop.ps1)
// ziet een download uit mail, chat of een website en stuurt hem bij "Printen" hierheen.
// Het bestand komt bij de bestanden van de klant en de kioskpagina opent direct
// "Controleer je print" (openFile in /station/status, bevestigd met /station/opened).
// POST /kiosk-agent/upload/:folder   headers: x-printer-key, x-file-name (URL-gecodeerd)
//   optioneel x-open: 0 = het printscherm niet openen (bij meer bestanden tegelijk)
// ---------------------------------------------------------------------------
const pendingOpenFiles = new Map(); // folder -> { id, name, at }

// freshChrome: bij het einde van de sessie wist de kiosk-pc het hele Chrome-profiel
// (geschiedenis, cache, inlogs) en start Chrome schoon opnieuw (kiosk.ps1); de server
// wist de bestanden van de klant al bij 'Ik ben klaar'.
function freshChromeFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.freshChrome);
}

function downloadPrintFor(folder) {
  const settings = stationSetting(folder);
  return !!(settings && settings.downloadPrint);
}

function pendingOpenFor(folder) {
  const pending = pendingOpenFiles.get(folder);
  if (!pending) return null;
  if (Date.now() - pending.at > 3 * 60 * 1000) { pendingOpenFiles.delete(folder); return null; }
  return { id: pending.id, name: pending.name };
}

app.post('/kiosk-agent/upload/:folder', express.raw({ type: () => true, limit: '150mb' }), (req, res) => {
  const { folder } = req.params;
  const key = String(req.get('x-printer-key') || '');
  if (!key || !sameSecret(key, accessKeys.printer)) return res.status(401).json({ error: 'Onjuiste printersleutel.' });
  if (!isValidFolder(folder) || !downloadPrintFor(folder)) return res.status(404).json({ error: 'Niet beschikbaar op deze computer.' });
  const session = stationSessions.get(folder);
  if (timerFolders.includes(folder) && (!session || session.stoppedAt)) {
    return res.status(423).json({ error: 'Deze computer is nog niet geactiveerd.' });
  }
  let wanted = '';
  try { wanted = decodeURIComponent(String(req.get('x-file-name') || '')); } catch (error) { wanted = ''; }
  wanted = sanitizeUploadedFilename(wanted);
  if (!supportedUploadExtensions.has(getUploadExtension(wanted))) {
    return res.status(415).json({ error: 'Dit soort bestand kan niet geprint worden.' });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Leeg bestand.' });
  try {
    const uploadPath = path.join('uploads', folder);
    fs.mkdirSync(uploadPath, { recursive: true });
    const name = resolveUniqueFilename(uploadPath, wanted);
    fs.writeFileSync(path.join(uploadPath, name), req.body);
    const owner = activeSessionOwners.get(folder);
    if (owner) fileOwners.set(buildFileKey(folder, name), owner);
    const id = crypto.randomBytes(6).toString('hex');
    // x-open: 0 = alleen bij de bestanden zetten (de klant stuurt er meer tegelijk);
    // anders opent de kiosk meteen "Controleer je print" voor dit bestand.
    const open = String(req.get('x-open') || '1') !== '0';
    if (open) pendingOpenFiles.set(folder, { id, name, at: Date.now() });
    return res.json({ ok: true, file: name, id, open });
  } catch (error) {
    return res.status(500).json({ error: 'Opslaan mislukt.' });
  }
});

app.post('/station/opened/:folder', express.json({ limit: '4kb' }), (req, res) => {
  const { folder } = req.params;
  const pending = pendingOpenFiles.get(folder);
  if (pending && req.body && req.body.id === pending.id) pendingOpenFiles.delete(folder);
  return res.json({ ok: true });
});

app.post('/printer-agent/report', express.json({ limit: '64kb' }), (req, res) => {
  const key = String(req.get('x-printer-key') || '');
  if (!key || !sameSecret(key, accessKeys.printer)) return res.status(401).json({ error: 'Onjuiste printersleutel.' });
  const reports = Array.isArray(req.body && req.body.reports) ? req.body.reports : [];
  const now = Date.now();
  const result = {};
  let changed = false;
  reports.slice(0, 50).forEach((report) => {
    const folder = report && report.folder;
    if (!isValidFolder(folder) || !printCountingFor(folder)) {
      result[folder] = { ok: false, error: 'Station telt geen printjes.' };
      return;
    }
    const counters = cleanCounters(report.counters);
    if (!counters) {
      printerLatest.set(folder, { ...(printerLatest.get(folder) || {}), at: now, error: String(report.error || 'Geen tellerstand') });
      result[folder] = { ok: false, error: 'Geen geldige tellerstand.' };
      return;
    }
    printerLatest.set(folder, { counters, at: now, error: null });
    const session = stationSessions.get(folder);
    const counting = session && (!session.stoppedAt || now - session.stoppedAt < printGraceAfterStopMs);
    if (counting) {
      if (!session.printBase) {
        session.printBase = { ...counters };
        changed = true;
      } else if (printTypes.some((type) => counters[type] < session.printBase[type])) {
        // Teller ging terug (printer vervangen of gereset): tel verder vanaf de nieuwe stand.
        const sofar = describePrints(folder, session).counts;
        session.printBase = Object.fromEntries(printTypes.map((type) => [type, counters[type] - sofar[type]]));
        changed = true;
      }
      if (!session.printNow || printTypes.some((type) => session.printNow[type] !== counters[type])) {
        session.printNow = { ...counters };
        changed = true;
      }
    }
    result[folder] = { ok: true, status: session ? describeStation(folder).status : 'idle' };
  });
  if (changed) saveStationSessions();
  return res.json({ ok: true, serverNow: now, stations: result });
});

function describeStation(folder) {
  const session = stationSessions.get(folder) || null;
  const now = Date.now();
  const base = { folder, label: stationLabel(folder), serverNow: now, pricing: pricingFor(folder), selfFinish: selfFinishFolders.includes(folder), freeSessionAllowed: freeSessionFolders.includes(folder), idleCheck: idleCheckFor(folder), finishAlert: !!(stationSetting(folder) && stationSetting(folder).finishAlert), printCounting: printCountingFor(folder), printer: printerStatus(folder), office: officeToolsFor(folder), labelTools: labelToolsFor(folder), printConfirm: !!(stationSetting(folder) && stationSetting(folder).printConfirm), safePreview: !!(stationSetting(folder) && stationSetting(folder).safePreview), linkGuard: !!(stationSetting(folder) && stationSetting(folder).linkGuard), printFit: printFitFor(folder), printCopies: printCopiesFor(folder), hotFolderPrint: hotFolderPrintFor(folder), fastPrint: hotFolderPrintFor(folder) && !!(stationSetting(folder) && stationSetting(folder).fastPrint), directPdf: hotFolderPrintFor(folder) && !!(stationSetting(folder) && stationSetting(folder).directPdf), downloadPrint: downloadPrintFor(folder), freshChrome: freshChromeFor(folder), damagedNotice: !!(stationSetting(folder) && stationSetting(folder).damagedNotice), appVersion, autoUpdate: !!(stationSetting(folder) && stationSetting(folder).autoUpdate), lightspeed: lightspeed.infoFor(folder) };

  if (!session) return { ...base, status: 'idle' };

  const elapsedMs = sessionElapsedMs(session, now);
  const timeCents = session.free ? 0 : calculateStationCostCents(elapsedMs, pricingFor(folder));
  const prints = describePrints(folder, session);
  let status = 'active';
  if (session.stoppedAt) status = 'stopped';
  else if (session.pausedAt) status = 'paused';

  return {
    ...base,
    status,
    openFile: status === 'active' || status === 'paused' ? pendingOpenFor(folder) : null,
    startedAt: session.startedAt,
    stoppedAt: session.stoppedAt || null,
    pausedAt: session.pausedAt || null,
    pausedBy: session.pausedAt ? (session.pausedBy || 'staff') : null,
    elapsedMs,
    free: !!session.free,
    timeCents,
    prints,
    costCents: timeCents + (prints ? prints.cents : 0),
    stoppedBy: session.stoppedBy || null
  };
}

// Betaalde tijd = tijd sinds start, min alle pauzes (ook een lopende pauze).
function sessionElapsedMs(session, now) {
  const endedAt = session.stoppedAt || now;
  const pausedTotal = session.pausedTotalMs || 0;
  const runningPause = session.pausedAt ? Math.max(0, endedAt - session.pausedAt) : 0;
  return Math.max(0, endedAt - session.startedAt - pausedTotal - runningPause);
}

// ---------------------------------------------------------------------------
// Toegang per locatie
//
// Elke locatie heeft een eigen geheime link (/locatie/<sleutel>) waarop alleen de
// eigen stations staan. De eigenaar heeft een beheerlink (/beheer/<sleutel>) met
// het overzicht van alle stations en de links van de locaties.
// Sleutels komen uit de omgeving (OWNER_ACCESS_KEY, ACCESS_KEY_AMSTERDAM,
// ACCESS_KEY_UTRECHT, ACCESS_KEY_HOOGVLIET). Ontbreekt er een, dan wordt die
// eenmalig gemaakt en bewaard in uploads/.access-keys.json.
// BACKOFFICE_PASSWORD (als die is ingesteld) geeft ook volledige toegang.
// ---------------------------------------------------------------------------
const stationLocations = Object.fromEntries(Object.entries(stationConfig.locations).map(([loc, info]) => [
  loc,
  { label: info.label, folders: validFolders.filter((folder) => stationSetting(folder).location === loc) }
]));
const accessKeyEnvNames = {
  owner: 'OWNER_ACCESS_KEY',
  amsterdam: 'ACCESS_KEY_AMSTERDAM',
  utrecht: 'ACCESS_KEY_UTRECHT',
  hoogvliet: 'ACCESS_KEY_HOOGVLIET',
  printer: 'PRINTER_AGENT_KEY'
};
const accessKeyFile = path.join('uploads', '.access-keys.json');
const accessKeys = loadAccessKeys();

function loadAccessKeys() {
  let saved = {};
  try {
    if (fs.existsSync(accessKeyFile)) saved = JSON.parse(fs.readFileSync(accessKeyFile, 'utf8')) || {};
  } catch (error) {
    console.warn('Toegangssleutels konden niet gelezen worden:', error.message);
  }

  const keys = {};
  let changedFile = false;
  Object.keys(accessKeyEnvNames).forEach((role) => {
    const fromEnv = (process.env[accessKeyEnvNames[role]] || '').trim();
    if (fromEnv) {
      keys[role] = fromEnv;
    } else if (typeof saved[role] === 'string' && saved[role].length >= 16) {
      keys[role] = saved[role];
    } else {
      keys[role] = crypto.randomBytes(18).toString('base64url');
      saved[role] = keys[role];
      changedFile = true;
    }
  });

  if (changedFile) {
    try {
      fs.mkdirSync(path.dirname(accessKeyFile), { recursive: true });
      fs.writeFileSync(accessKeyFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
    } catch (error) {
      console.warn('Toegangssleutels konden niet opgeslagen worden:', error.message);
    }
  }

  console.log('Beheerlink:  /beheer/' + keys.owner);
  Object.keys(stationLocations).forEach((loc) => {
    console.log('Locatielink ' + stationLocations[loc].label + ': /locatie/' + keys[loc]);
  });
  return keys;
}

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Sleutel -> { role: 'owner' } of { role: 'location', location: 'amsterdam' } of null.
function accessForKey(key) {
  if (!key) return null;
  const password = process.env.BACKOFFICE_PASSWORD || '';
  if (password && sameSecret(key, password)) return { role: 'owner' };
  if (sameSecret(key, accessKeys.owner)) return { role: 'owner' };
  for (const loc of Object.keys(stationLocations)) {
    if (sameSecret(key, accessKeys[loc])) return { role: 'location', location: loc };
  }
  return null;
}

function foldersFor(access) {
  if (!access) return [];
  if (access.role === 'owner') return timerFolders;
  const loc = stationLocations[access.location];
  return loc ? timerFolders.filter((folder) => loc.folders.includes(folder)) : [];
}

// Geen wachtwoord nodig (op verzoek): zonder (geldige) sleutel is er volledige toegang,
// zoals voorheen. Met een locatiesleutel zie en bedien je alleen die locatie.
function requireBackoffice(req, res) {
  const key = String(req.get('x-access-key') || req.get('x-backoffice-key') || '');
  const access = accessForKey(key) || { role: 'owner' };
  const folder = req.params && req.params.folder;
  if (folder && access.role !== 'owner' && !foldersFor(access).includes(folder)) {
    res.status(403).json({ error: 'Dit station hoort niet bij jouw locatie.' });
    return false;
  }
  req.fdpAccess = access;
  return true;
}

function clearFolderFiles(folder) {
  const folderPath = path.resolve(path.join('uploads', folder));
  try {
    fs.readdirSync(folderPath).forEach((filename) => {
      const filePath = path.resolve(path.join(folderPath, filename));
      if (filePath.startsWith(folderPath + path.sep) && fs.statSync(filePath).isFile()) {
        fs.unlinkSync(filePath);
        fileOwners.delete(buildFileKey(folder, filename));
      }
    });
  } catch (error) {
    console.warn(`Bestanden van ${folder} konden niet gewist worden:`, error.message);
  }
}

function requireTimerFolder(req, res) {
  const folder = req.params.folder;
  if (!timerFolders.includes(folder)) {
    res.status(404).json({ error: 'Timer is niet actief voor dit station.' });
    return null;
  }
  return folder;
}

loadStationSessions();
// Sessies die bij een herstart nog op het dagoverzicht wachtten, alsnog wegschrijven.
setTimeout(() => stationSessions.forEach((session, folder) => {
  if (session.logPending && session.stoppedAt && Date.now() - session.stoppedAt > printGraceAfterStopMs) flushSessionLog(folder);
}), 1000).unref();

// Public status, polled by the kiosk screen of that station.
app.get('/station/status/:folder', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const folder = req.params.folder;
  if (!timerFolders.includes(folder)) {
    return res.json({ folder, status: 'disabled', serverNow: Date.now() });
  }
  return res.json(describeStation(folder));
});

// Prijzen voor de prijslijst op het kioskscherm (één bron: stations.json).
app.get('/station/prices/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!isValidFolder(folder)) return res.status(404).json({ error: 'Onbekend station.' });
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ pricing: pricingFor(folder), printPricing: printPricingFor(folder) });
});

app.get('/backoffice', (req, res) => {
  res.sendFile(path.join(publicDir, 'backoffice.html'));
});

app.get('/backoffice/api/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ passwordRequired: false });
});

app.get('/backoffice/api/stations', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireBackoffice(req, res)) return;
  const access = req.fdpAccess;
  return res.json({
    role: access.role,
    location: access.location || null,
    stations: foldersFor(access).map(describeStation),
    serverNow: Date.now()
  });
});

// Overzichtspagina's: beheer (alle stations) en per locatie (alleen eigen stations).
const overviewTemplatePath = path.join(__dirname, 'views', 'overview.html');

function sendOverview(res, config) {
  let html;
  try {
    html = fs.readFileSync(overviewTemplatePath, 'utf8');
  } catch (error) {
    return res.status(500).send('Overzicht niet gevonden.');
  }
  const inject = '<meta name="robots" content="noindex, nofollow">'
    + '<meta name="referrer" content="no-referrer">'
    + '<script>window.FDPAccess = ' + JSON.stringify(config).replace(/</g, '\\u003c') + ';</script>';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html.replace('</head>', inject + '</head>'));
}

function sendInvalidLink(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).send('<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Link niet geldig</title></head><body style="font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f4f4f5">'
    + '<div style="text-align:center;padding:2rem"><h1 style="color:#b91c1c">Link niet geldig</h1>'
    + '<p>Deze link werkt niet (meer). Vraag de juiste link voor jouw locatie.</p></div></body></html>');
}

// Startpagina: weer het volledige overzicht van alle stations, zonder inloggen.
// Het overzicht (bestandsmonitor) is open; alleen Admin en het dagoverzicht hebben een wachtwoord.
function sendStartPage(req, res) {
  return sendOverview(res, { key: '', role: 'open', adminPath: '/admin' });
}
app.get('/', sendStartPage);
app.get('/index.html', sendStartPage);

// ---------------------------------------------------------------------------
// Wachtwoord voor de beheerpagina's (/beheer/<sleutel>, Admin, downloads, Alle
// bestanden). Staat aan zodra OWNER_PASSWORD in Render is ingesteld. Na inloggen
// blijft de browser 12 uur ingelogd (cookie, alleen voor /beheer).
// ---------------------------------------------------------------------------
const ownerSessionMs = 12 * 60 * 60 * 1000;
const loginFailures = new Map(); // ip -> { count, until }

function ownerPassword() { return (process.env.OWNER_PASSWORD || '').trim(); }

function ownerCookieSignature(expires) {
  return crypto.createHmac('sha256', accessKeys.owner + '|' + ownerPassword()).update(String(expires)).digest('base64url');
}

function readCookie(req, name) {
  const header = String(req.headers.cookie || '');
  const part = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
}

function hasOwnerSession(req) {
  if (!ownerPassword()) return true; // geen wachtwoord ingesteld: open zoals voorheen
  const [expires, signature] = readCookie(req, 'fdp_beheer').split('.');
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  return sameSecret(signature, ownerCookieSignature(expires));
}

function sendOwnerLogin(res, next, message) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(message ? 401 : 200).send('<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex, nofollow"><title>Beheer - inloggen</title>'
    + '<style>body{margin:0;font-family:system-ui,sans-serif;background:#f4f4f5;display:flex;min-height:100vh;align-items:center;justify-content:center}'
    + 'form{background:#fff;padding:28px;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.08);width:min(380px,92vw)}'
    + 'h1{margin:0 0 4px;color:#dc2626;font-size:1.5rem}p{margin:0 0 16px;color:#71717a}'
    + 'input{width:100%;box-sizing:border-box;font-size:1.1rem;padding:12px;border:2px solid #e4e4e7;border-radius:12px;margin-bottom:12px}'
    + 'button{width:100%;font-size:1.1rem;font-weight:800;padding:12px;border:0;border-radius:12px;background:#dc2626;color:#fff;cursor:pointer}'
    + '.err{color:#b91c1c;font-weight:700;margin:0 0 12px}</style></head><body>'
    + '<form method="post" action="/login"><input type="hidden" name="next" value="' + String(next || '/').replace(/[^A-Za-z0-9_\-\/.]/g, '') + '">'
    + '<h1>FD Printing Center</h1><p>Beheer - vul het wachtwoord in.</p>'
    + (message ? '<p class="err">' + message + '</p>' : '')
    + '<input type="password" name="password" autocomplete="current-password" autofocus required placeholder="Wachtwoord">'
    + '<button type="submit">Inloggen</button></form></body></html>');
}

// Controleert sleutel + wachtwoord. Geeft false terug als er al geantwoord is.
function requireOwnerPage(req, res) {
  const access = accessForKey(req.params.key);
  if (!access || access.role !== 'owner') { sendInvalidLink(res); return false; }
  if (!hasOwnerSession(req)) { sendOwnerLogin(res, req.originalUrl, ''); return false; }
  return true;
}

// Alleen een pad op deze site als terugadres na inloggen.
function safeNext(value) {
  const next = String(value || '/');
  return /^\/[A-Za-z0-9_\-\/.]*$/.test(next) && !next.startsWith('//') ? next : '/';
}

app.post('/login', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
  const next = safeNext(req.body && req.body.next);
  if (!ownerPassword()) return res.redirect(303, next);
  const ip = String(req.get('x-forwarded-for') || req.ip || 'onbekend').split(',')[0].trim();
  const failure = loginFailures.get(ip);
  if (failure && failure.until > Date.now()) return sendOwnerLogin(res, next, 'Te vaak fout. Probeer het over een minuut opnieuw.');
  const password = String((req.body && req.body.password) || '');
  if (!sameSecret(password, ownerPassword())) {
    const count = (failure ? failure.count : 0) + 1;
    loginFailures.set(ip, { count, until: count >= 5 ? Date.now() + 60 * 1000 : 0 });
    return sendOwnerLogin(res, next, 'Onjuist wachtwoord.');
  }
  loginFailures.delete(ip);
  const expires = Date.now() + ownerSessionMs;
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  res.setHeader('Set-Cookie', 'fdp_beheer=' + expires + '.' + ownerCookieSignature(expires)
    + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(ownerSessionMs / 1000) + (secure ? '; Secure' : ''));
  return res.redirect(303, next);
});

app.get('/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'fdp_beheer=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  return res.redirect(303, '/');
});

app.get('/beheer/:key', (req, res) => {
  const access = accessForKey(req.params.key);
  if (!access || access.role !== 'owner') return sendInvalidLink(res);
  return sendOverview(res, {
    key: req.params.key,
    role: 'owner',
    adminPath: '/beheer/' + encodeURIComponent(req.params.key) + '/admin',
    printerKey: accessKeys.printer,
    locations: Object.keys(stationLocations).map((loc) => ({
      id: loc,
      label: stationLocations[loc].label,
      path: '/locatie/' + accessKeys[loc]
    }))
  });
});

app.get('/locatie/:key', (req, res) => {
  const access = accessForKey(req.params.key);
  if (!access || access.role !== 'location') return sendInvalidLink(res);
  return sendOverview(res, {
    key: req.params.key,
    role: 'location',
    location: access.location,
    label: stationLocations[access.location].label
  });
});

app.post('/backoffice/api/stations/:folder/start', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;

  const current = stationSessions.get(folder);
  if (current && !current.stoppedAt) {
    return res.status(409).json({ error: 'Deze computer is al vrijgegeven.', station: describeStation(folder) });
  }

  // ?mode=free: vrije sessie zonder tijdslimiet en zonder kosten (alleen waar toegestaan).
  const free = req.query && req.query.mode === 'free';
  if (free && !freeSessionFolders.includes(folder)) {
    return res.status(403).json({ error: 'Vrije sessie is voor dit station nog niet beschikbaar.', station: describeStation(folder) });
  }

  flushSessionLog(folder);
  // Privacy: begin elke klant met een lege map, zonder bestanden van de vorige klant.
  clearFolderFiles(folder);
  const newSession = { startedAt: Date.now(), stoppedAt: null, pausedAt: null, pausedTotalMs: 0, free: !!free };
  // Printjes tellen vanaf de tellerstand van dit moment (als de printer net is uitgelezen).
  const latest = printerLatest.get(folder);
  if (printCountingFor(folder) && latest && Date.now() - latest.at < printerFreshMs) {
    newSession.printBase = { ...latest.counters };
    newSession.printNow = { ...latest.counters };
  }
  stationSessions.set(folder, newSession);
  saveStationSessions();
  console.log(`Station ${folder} vrijgegeven${free ? ' (vrije sessie)' : ''}.`);
  return res.json({ ok: true, station: describeStation(folder) });
});

app.post('/backoffice/api/stations/:folder/stop', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;

  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt) {
    return res.status(409).json({ error: 'Deze computer heeft geen lopende sessie.', station: describeStation(folder) });
  }

  return res.json({ ok: true, station: stopStationSession(folder, current, 'staff') });
});

function stopStationSession(folder, current, by) {
  const stopTime = Date.now();
  if (current.pausedAt) {
    current.pausedTotalMs = (current.pausedTotalMs || 0) + (stopTime - current.pausedAt);
    current.pausedAt = null;
  }
  current.stoppedAt = stopTime;
  current.stoppedBy = by;
  current.pausedBy = null;
  // In het dagoverzicht zetten zodra de laatste printjes binnen zijn (of bij Betaald / nieuwe klant).
  current.logPending = true;
  saveStationSessions();
  // Schone kiosk (freshChrome): de bestanden van de klant meteen wissen, niet pas bij de volgende klant.
  if (freshChromeFor(folder)) {
    clearFolderFiles(folder);
    pendingOpenFiles.delete(folder);
  }
  const station = describeStation(folder);
  const startedAt = current.startedAt;
  setTimeout(() => flushSessionLog(folder, startedAt), (printCountingFor(folder) ? printGraceAfterStopMs : 0) + 1000).unref();
  console.log(`Station ${folder} gestopt (${by}) na ${Math.round(station.elapsedMs / 1000)}s, kosten ${station.costCents} cent.`);
  return station;
}

// ---------------------------------------------------------------------------
// Sessielog en dagoverzicht
//
// Elke afgeronde sessie (stations met "sessionLog" in stations.json) komt als
// één regel in uploads/.session-log.jsonl. /rapport toont per dag en per
// station het aantal sessies, de totale tijd, de opbrengst en vrije sessies.
// ---------------------------------------------------------------------------
const sessionLogFile = path.join('uploads', '.session-log.jsonl');
const reportTimeZone = 'Europe/Amsterdam';

function dayKey(timestamp) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: reportTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp));
}

function logFinishedSession(folder, session, station) {
  const settings = stationSetting(folder);
  if (!settings || !settings.sessionLog) return;
  const entry = {
    folder,
    name: station.label,
    location: settings.location || null,
    day: dayKey(session.startedAt),
    startedAt: session.startedAt,
    stoppedAt: session.stoppedAt,
    elapsedMs: station.elapsedMs,
    pausedMs: session.pausedTotalMs || 0,
    idlePauses: session.idlePauses || 0,
    free: !!session.free,
    costCents: station.costCents,
    timeCents: station.timeCents,
    prints: station.prints ? { counts: station.prints.counts, pages: station.prints.pages, cents: station.prints.cents } : null,
    stoppedBy: session.stoppedBy
  };
  try {
    fs.appendFileSync(sessionLogFile, JSON.stringify(entry) + '\n');
  } catch (error) {
    console.warn('Sessielog kon niet opgeslagen worden:', error.message);
  }
}

// Een al weggeschreven sessie bijwerken (bijv. na een printcorrectie bij het afrekenen).
function updateLoggedSession(folder, session) {
  try {
    if (!fs.existsSync(sessionLogFile)) return;
    const station = describeStation(folder);
    const lines = fs.readFileSync(sessionLogFile, 'utf8').split('\n');
    let changed = false;
    const updated = lines.map((line) => {
      if (!line) return line;
      try {
        const entry = JSON.parse(line);
        if (entry.folder !== folder || entry.startedAt !== session.startedAt) return line;
        changed = true;
        entry.costCents = station.costCents;
        entry.prints = station.prints ? { counts: station.prints.counts, pages: station.prints.pages, cents: station.prints.cents } : null;
        return JSON.stringify(entry);
      } catch (error) {
        return line;
      }
    });
    if (changed) fs.writeFileSync(sessionLogFile, updated.join('\n'));
  } catch (error) {
    console.warn('Sessielog kon niet bijgewerkt worden:', error.message);
  }
}

function flushSessionLog(folder, startedAt) {
  const session = stationSessions.get(folder);
  if (!session || !session.logPending || !session.stoppedAt) return;
  if (startedAt && session.startedAt !== startedAt) return;
  session.logPending = false;
  logFinishedSession(folder, session, describeStation(folder));
  saveStationSessions();
}

function readSessionLog() {
  try {
    if (!fs.existsSync(sessionLogFile)) return [];
    return fs.readFileSync(sessionLogFile, 'utf8').split('\n').filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch (error) { return null; }
    }).filter(Boolean);
  } catch (error) {
    console.warn('Sessielog kon niet gelezen worden:', error.message);
    return [];
  }
}

app.get('/backoffice/api/report', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  // Dagoverzicht van alle locaties alleen met wachtwoord; een locatiesleutel ziet zijn eigen stations.
  if (req.fdpAccess.role !== 'location' && !hasOwnerSession(req)) return res.status(401).json({ error: 'Log in via Admin om het dagoverzicht te zien.' });
  const access = accessForKey(req.get('x-access-key') || '') || { role: 'owner' };
  const allowed = foldersFor(access).filter((folder) => stationSetting(folder).sessionLog);
  const today = dayKey(Date.now());
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : today;
  const entries = readSessionLog().filter((entry) => allowed.includes(entry.folder));
  const days = Array.from(new Set(entries.map((entry) => entry.day).concat(today))).sort().reverse();
  const ofDay = entries.filter((entry) => entry.day === day);
  const stations = allowed.map((folder) => {
    const list = ofDay.filter((entry) => entry.folder === folder);
    return {
      folder,
      name: stationLabel(folder),
      sessions: list.length,
      paidSessions: list.filter((entry) => !entry.free).length,
      freeSessions: list.filter((entry) => entry.free).length,
      totalMs: list.reduce((sum, entry) => sum + entry.elapsedMs, 0),
      revenueCents: list.reduce((sum, entry) => sum + (entry.costCents || 0), 0),
      printCents: list.reduce((sum, entry) => sum + ((entry.prints && entry.prints.cents) || 0), 0),
      printPages: list.reduce((sum, entry) => sum + ((entry.prints && entry.prints.pages) || 0), 0),
      customerFinished: list.filter((entry) => entry.stoppedBy === 'customer').length,
      idlePauses: list.reduce((sum, entry) => sum + (entry.idlePauses || 0), 0),
      list: list.sort((a, b) => a.startedAt - b.startedAt)
    };
  });
  const totals = stations.reduce((sum, st) => ({
    sessions: sum.sessions + st.sessions,
    freeSessions: sum.freeSessions + st.freeSessions,
    totalMs: sum.totalMs + st.totalMs,
    revenueCents: sum.revenueCents + st.revenueCents,
    printCents: sum.printCents + st.printCents,
    printPages: sum.printPages + st.printPages
  }), { sessions: 0, freeSessions: 0, totalMs: 0, revenueCents: 0, printCents: 0, printPages: 0 });
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ day, today, days, timeZone: reportTimeZone, stations, totals });
});

// Kiosk-analyse: anonieme tik- en stapdata naar Neon (zie analytics.js).
setupAnalytics(app, { express, stationSetting, accessForKey });

app.get('/rapport', (req, res) => {
  // Dagoverzicht: met een locatielink open voor die locatie, anders alleen met wachtwoord.
  const access = accessForKey(String(req.query.key || ''));
  if (!(access && access.role === 'location') && !hasOwnerSession(req)) return sendOwnerLogin(res, '/rapport', '');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(path.join(__dirname, 'public', 'rapport.html'));
});

// ---------------------------------------------------------------------------
// Inactiviteitscheck (stations met "idleCheck" in stations.json)
//
// De kiosk vraagt na een tijd zonder aanraking "Ben je nog bezig?". Reageert
// niemand, dan zet de kiosk de tijd op pauze (pausedBy: 'idle'); het overzicht
// laat dat aan het personeel zien. Tikt de klant later, dan loopt de tijd door.
// ---------------------------------------------------------------------------
app.post('/station/idle/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!timerFolders.includes(folder) || !idleCheckFor(folder)) {
    return res.status(404).json({ error: 'Niet beschikbaar voor dit station.' });
  }
  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt || current.pausedAt) {
    return res.status(409).json({ error: 'Er is geen lopende sessie.', station: describeStation(folder) });
  }
  current.pausedAt = Date.now();
  current.pausedBy = 'idle';
  current.idlePauses = (current.idlePauses || 0) + 1;
  saveStationSessions();
  console.log(`Station ${folder} op pauze gezet: klant niet actief.`);
  return res.json({ ok: true, station: describeStation(folder) });
});

app.post('/station/continue/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!timerFolders.includes(folder) || !idleCheckFor(folder)) {
    return res.status(404).json({ error: 'Niet beschikbaar voor dit station.' });
  }
  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt || !current.pausedAt || current.pausedBy !== 'idle') {
    return res.status(409).json({ error: 'Deze sessie staat niet op pauze door inactiviteit.', station: describeStation(folder) });
  }
  current.pausedTotalMs = (current.pausedTotalMs || 0) + (Date.now() - current.pausedAt);
  current.pausedAt = null;
  current.pausedBy = null;
  saveStationSessions();
  return res.json({ ok: true, station: describeStation(folder) });
});

// De klant drukt op het kioskscherm op "Ik ben klaar": tijd stopt, kiosk gaat op slot.
app.post('/station/finish/:folder', (req, res) => {
  const folder = req.params.folder;
  if (!timerFolders.includes(folder) || !selfFinishFolders.includes(folder)) {
    return res.status(404).json({ error: 'Niet beschikbaar voor dit station.' });
  }
  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt) {
    return res.status(409).json({ error: 'Er is geen lopende sessie.', station: describeStation(folder) });
  }
  return res.json({ ok: true, station: stopStationSession(folder, current, 'customer') });
});

// Pause: time and cost stand still until resumed.
app.post('/backoffice/api/stations/:folder/pause', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;

  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt || current.pausedAt) {
    return res.status(409).json({ error: 'Er is geen lopende sessie om te pauzeren.', station: describeStation(folder) });
  }

  current.pausedAt = Date.now();
  current.pausedBy = 'staff';
  saveStationSessions();
  return res.json({ ok: true, station: describeStation(folder) });
});

app.post('/backoffice/api/stations/:folder/resume', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;

  const current = stationSessions.get(folder);
  if (!current || current.stoppedAt || !current.pausedAt) {
    return res.status(409).json({ error: 'Deze sessie staat niet op pauze.', station: describeStation(folder) });
  }

  current.pausedTotalMs = (current.pausedTotalMs || 0) + (Date.now() - current.pausedAt);
  current.pausedAt = null;
  current.pausedBy = null;
  saveStationSessions();
  return res.json({ ok: true, station: describeStation(folder) });
});

// Printjes corrigeren: het personeel geeft per soort aan hoeveel printjes niet
// meegerekend worden (eigen printjes op deze printer, misdrukken, papierstoring).
// Het getal vervangt de vorige correctie; 0 overal = geen correctie.
app.post('/backoffice/api/stations/:folder/print-correction', express.json({ limit: '4kb' }), (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;
  if (!printCountingFor(folder)) return res.status(404).json({ error: 'Dit station telt geen printjes.' });

  const current = stationSessions.get(folder);
  if (!current) return res.status(409).json({ error: 'Er is geen sessie om te corrigeren.', station: describeStation(folder) });

  const deduct = {};
  for (const type of printTypes) {
    const value = Number(req.body && req.body[type]);
    if (!Number.isFinite(value) || value < 0 || value > 100000) return res.status(400).json({ error: 'Ongeldig aantal.' });
    if (value > 0) deduct[type] = Math.floor(value);
  }
  current.printDeduct = Object.keys(deduct).length ? deduct : null;
  saveStationSessions();
  if (current.stoppedAt && !current.logPending) updateLoggedSession(folder, current);
  console.log(`Station ${folder}: printcorrectie ${JSON.stringify(deduct)}`);
  return res.json({ ok: true, station: describeStation(folder) });
});

// "Betaald": maakt het station vrij. Op stations met lightspeedSync gaat de
// sessie eerst als bon naar Lightspeed (?payment=pin|contant). Lukt dat niet,
// dan wordt het station toch vrijgemaakt en blijft de bon in de wachtrij.
app.post('/backoffice/api/stations/:folder/reset', async (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const folder = requireTimerFolder(req, res);
  if (!folder) return;

  const current = stationSessions.get(folder);
  if (current && !current.stoppedAt) {
    return res.status(409).json({ error: 'Stop eerst de lopende sessie.', station: describeStation(folder) });
  }

  let lightspeedResult = null;
  if (current && lightspeed.enabledFor(folder)) {
    const paid = describeStation(folder);
    try {
      lightspeedResult = await lightspeed.submitPaidSession(folder, paid, String((req.query && req.query.payment) || ''));
    } catch (error) {
      console.warn('Lightspeed-bon mislukt:', error.message);
      lightspeedResult = { status: 'failed', error: error.message };
    }
    // Ondertussen kan het personeel al op een andere knop gedrukt hebben.
    if (stationSessions.get(folder) !== current) {
      return res.json({ ok: true, station: describeStation(folder), lightspeed: lightspeedResult });
    }
  }

  flushSessionLog(folder);
  stationSessions.delete(folder);
  saveStationSessions();
  return res.json({ ok: true, station: describeStation(folder), lightspeed: lightspeedResult });
});

// Lightspeed: stand van de koppeling en de laatste bonnen (voor het overzicht).
app.get('/backoffice/api/lightspeed', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  return res.json(lightspeed.status());
});

app.post('/backoffice/api/lightspeed/:id/retry', async (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const job = await lightspeed.retry(String(req.params.id), String((req.query && req.query.payment) || ''));
  if (!job) return res.status(404).json({ error: 'Bon niet gevonden.' });
  return res.json({ ok: true, job });
});

app.post('/backoffice/api/lightspeed/:id/cancel', (req, res) => {
  if (!requireBackoffice(req, res)) return;
  const job = lightspeed.cancel(String(req.params.id));
  if (!job) return res.status(404).json({ error: 'Bon niet gevonden of al verstuurd.' });
  return res.json({ ok: true, job });
});

// Beheerpagina Lightspeed: stand, verbinden (OAuth), ID's opzoeken, wachtrij.
// Bereikbaar via de beheerlink (/beheer/<sleutel>/lightspeed) en via Admin
// (/admin/lightspeed); beide vragen het beheerwachtwoord als dat is ingesteld.
function lightspeedPageRoutes(base, guardPage, pathFor) {
  app.get(base + '/lightspeed', (req, res) => {
    if (!guardPage(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.sendFile(path.join(__dirname, 'views', 'lightspeed.html'));
  });

  app.get(base + '/lightspeed/lookup', async (req, res) => {
    if (!guardPage(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      return res.json(await lightspeed.lookup(String((req.query && req.query.name) || '').slice(0, 80)));
    } catch (error) {
      return res.status(502).json({ error: error.message });
    }
  });

  // "Verbind met Lightspeed": door naar Lightspeed om de toegang goed te keuren.
  app.get(base + '/lightspeed/connect', (req, res) => {
    if (!guardPage(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      return res.redirect(302, lightspeed.beginConnect(pathFor(req) + '/lightspeed'));
    } catch (error) {
      return res.status(400).send(lightspeedMessagePage('Verbinden kan nog niet', error.message, pathFor(req) + '/lightspeed'));
    }
  });

  app.post(base + '/lightspeed/disconnect', async (req, res) => {
    if (!guardPage(req, res)) return;
    try {
      await lightspeed.disconnect();
      return res.json({ ok: true });
    } catch (error) {
      return res.status(502).json({ error: error.message });
    }
  });
}

function lightspeedMessagePage(title, message, back) {
  const esc = (text) => String(text || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return '<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex, nofollow"><title>Lightspeed</title>'
    + '<style>body{margin:0;font-family:system-ui,sans-serif;background:#f4f4f5;display:flex;min-height:100vh;align-items:center;justify-content:center}'
    + 'div{background:#fff;padding:28px;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.08);width:min(460px,92vw)}'
    + 'h1{margin:0 0 8px;color:#dc2626;font-size:1.4rem}p{margin:0 0 16px;color:#3f3f46}'
    + 'a{display:inline-block;font-weight:800;padding:10px 16px;border-radius:12px;background:#27272a;color:#fff;text-decoration:none}</style></head><body>'
    + '<div><h1>' + esc(title) + '</h1><p>' + esc(message) + '</p><a href="' + esc(safeNext(back)) + '">Terug</a></div></body></html>';
}

lightspeedPageRoutes('/beheer/:key', (req, res) => requireOwnerPage(req, res), (req) => '/beheer/' + encodeURIComponent(req.params.key));
lightspeedPageRoutes('/admin', (req, res) => requirePasswordPage(req, res), () => '/admin');

// Hier komt de beheerder terug nadat de toegang in Lightspeed is goedgekeurd.
// De pagina zelf is open; alleen een koppelpoging die een ingelogde beheerder
// zojuist is gestart (eenmalige 'state') wordt geaccepteerd.
app.get('/lightspeed/callback', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const query = {};
  ['state', 'code', 'domain_prefix', 'error'].forEach((name) => {
    if (typeof req.query[name] === 'string') query[name] = req.query[name].slice(0, 2000);
  });
  const result = await lightspeed.completeConnect(query);
  if (result.ok) return res.redirect(303, safeNext(result.returnTo) + '?verbonden=1');
  return res.status(400).send(lightspeedMessagePage('Verbinden met Lightspeed is niet gelukt', result.error, result.returnTo));
});

// Browser page
// Overzicht van alle bestanden van alle stations: alleen via de beheerlink van de eigenaar.
// ---------------------------------------------------------------------------
// Admin (alleen met de beheerlink): downloads voor de kiosk-pc's en wijzigingen.
// De pakketten worden bij elke download vers gemaakt uit FDP-main/tools, dus ze
// zijn altijd de nieuwste versie uit de repo.
// ---------------------------------------------------------------------------
const toolsDir = path.join(__dirname, 'tools');
const adminTemplatePath = path.join(__dirname, 'views', 'admin.html');

function readReleases() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(toolsDir, 'releases.json'), 'utf8'));
    return Array.isArray(data.releases) ? data.releases : [];
  } catch (error) {
    return [];
  }
}

function latestVersion() {
  const releases = readReleases();
  return releases.length ? String(releases[0].version) : '';
}

// Versie van de pc-pakketten: de nieuwste wijziging die de kiosk-pc raakt (pc: true).
function latestPcVersion() {
  const release = readReleases().find((r) => r && r.pc);
  return release ? String(release.version) : latestVersion();
}

// Welke bestanden in welk pakket: [map in tools, bestand (leeg = hele map), pad in de zip]
const adminPackages = {
  'FD-Kiosk-installatie.zip': {
    root: 'FD-Kiosk-installatie/',
    parts: [['kiosk-installer', '', ''], ['kiosk-terugknop', 'terugknop.ps1', ''], ['direct-printen', '', 'Direct-printen/']]
  },
  'FD-Kiosk-update.zip': {
    root: 'FD-Kiosk-update/',
    parts: [
      ['update', '', ''],
      ['kiosk-installer', 'kiosk.ps1', ''], ['kiosk-installer', 'stoppen.ps1', ''], ['kiosk-installer', 'fd-logo.png', ''], ['kiosk-terugknop', 'terugknop.ps1', ''],
      ['direct-printen', 'print-watcher.ps1', ''], ['direct-printen', 'printer-teller.ps1', '']
    ]
  }
};

// Werkende versies: tools/stable/<versie>/ (gemaakt met tools/save_stable.py), nieuwste eerst.
const stableDir = path.join(toolsDir, 'stable');
function readStableVersions() {
  try {
    return fs.readdirSync(stableDir)
      .filter((name) => /^[A-Za-z0-9.-]+$/.test(name) && fs.existsSync(path.join(stableDir, name, 'meta.json')))
      .map((name) => {
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(path.join(stableDir, name, 'meta.json'), 'utf8')); } catch (error) { meta = {}; }
        return { version: name, date: meta.date || '', note: meta.note || '' };
      })
      .sort((a, b) => (b.date + b.version).localeCompare(a.date + a.version, 'nl', { numeric: true }));
  } catch (error) {
    return [];
  }
}

function packageFiles(pkg, baseDir) {
  const files = [];
  pkg.parts.forEach(([dir, file, prefix]) => {
    const base = path.join(baseDir || toolsDir, dir);
    const names = file ? [file] : fs.readdirSync(base).filter((name) => fs.statSync(path.join(base, name)).isFile());
    names.forEach((name) => files.push({ source: path.join(base, name), name: pkg.root + prefix + name }));
  });
  return files;
}

function sendAdminPackage(res, name, stable) {
  const pkg = adminPackages[name];
  const baseDir = stable ? path.join(stableDir, stable) : toolsDir;
  const version = stable || latestPcVersion();
  const archive = archiver('zip', { zlib: { level: 9 } });
  res.setHeader('Content-Type', 'application/zip');
  const fileName = stable ? name.replace(/\.zip$/, '-' + stable + '.zip') : name;
  res.setHeader('Content-Disposition', 'attachment; filename="' + fileName + '"');
  res.setHeader('Cache-Control', 'no-store');
  archive.on('error', (error) => { console.error('Admin zip error:', error.message); res.destroy(error); });
  archive.pipe(res);
  packageFiles(pkg, baseDir).forEach((file) => {
    let data = fs.readFileSync(file.source);
    // Windows-scripts en tekst met Windows-regeleinden (CRLF).
    if (/\.(bat|ps1|txt)$/i.test(file.name)) data = Buffer.from(data.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
    archive.append(data, { name: file.name });
  });
  archive.append(Buffer.from(version + '\r\n', 'utf8'), { name: pkg.root + 'VERSIE.txt' });
  archive.finalize();
}

function sendAdminPage(res, base, back) {
  let html;
  try {
    html = fs.readFileSync(adminTemplatePath, 'utf8');
  } catch (error) {
    return res.status(500).send('Admin-pagina niet gevonden.');
  }
  const config = {
    base,  // downloads: <base>/download/<pakket>
    back,  // terug naar de monitor
    printerKey: accessKeys.printer,
    passwordOn: !!ownerPassword(),
    version: latestPcVersion(),
    releases: readReleases(),
    stable: readStableVersions(),
    packages: Object.keys(adminPackages),
    stations: validFolders.map((folder) => {
      const st = (stationConfig.stations || []).find((s) => s.folder === folder) || {};
      return { folder, label: stationLabel(folder), location: st.location || (st.test ? 'test' : '') };
    })
  };
  const inject = '<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">'
    + '<script>window.FDPAdmin = ' + JSON.stringify(config).replace(/</g, '\\u003c') + ';</script>';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html.replace('</head>', inject + '</head>'));
}

function sendAdminDownload(res, name, stable) {
  if (!Object.prototype.hasOwnProperty.call(adminPackages, name)) return res.status(404).send('Onbekend pakket.');
  if (stable && !readStableVersions().some((v) => v.version === stable)) return res.status(404).send('Onbekende versie.');
  try {
    return sendAdminPackage(res, name, stable || '');
  } catch (error) {
    console.error('Admin download error:', error.message);
    return res.status(500).send('Pakket kon niet gemaakt worden.');
  }
}

app.get('/beheer/:key/admin', (req, res) => {
  if (!requireOwnerPage(req, res)) return;
  const base = '/beheer/' + encodeURIComponent(req.params.key);
  return sendAdminPage(res, base, base);
});

// Admin vanaf het overzicht (startpagina): alleen met wachtwoord.
function requirePasswordPage(req, res) {
  if (!ownerPassword()) { res.redirect(303, '/'); return false; }
  if (!hasOwnerSession(req)) { sendOwnerLogin(res, req.originalUrl, ''); return false; }
  return true;
}
app.get('/admin', (req, res) => {
  if (!requirePasswordPage(req, res)) return;
  return sendAdminPage(res, '/admin', '/');
});
app.get('/admin/download/:name', (req, res) => {
  if (!requirePasswordPage(req, res)) return;
  return sendAdminDownload(res, req.params.name);
});

app.get('/beheer/:key/download/:name', (req, res) => {
  if (!requireOwnerPage(req, res)) return;
  return sendAdminDownload(res, req.params.name);
});
app.get('/admin/download/versie/:version/:name', (req, res) => {
  if (!requirePasswordPage(req, res)) return;
  return sendAdminDownload(res, req.params.name, req.params.version);
});
app.get('/beheer/:key/download/versie/:version/:name', (req, res) => {
  if (!requireOwnerPage(req, res)) return;
  return sendAdminDownload(res, req.params.name, req.params.version);
});

// De oude openbare /browser is uitgeschakeld.
app.get('/browser', (req, res) => {
  res.status(404).send('Deze pagina is niet meer openbaar. Open hem via de beheerpagina (Alle bestanden).');
});

app.get('/beheer/:key/bestanden', (req, res) => {
  const access = accessForKey(req.params.key);
  if (!access || access.role !== 'owner') return sendInvalidLink(res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.send(`<!DOCTYPE html><html><head><title>Alle bestanden</title><meta name="robots" content="noindex, nofollow"><style>body{font-family:Arial;margin:20px;background:#f5f5f5}.container{max-width:1000px;margin:0 auto;background:#fff;padding:20px;border-radius:8px}h1{color:#333}.folder-section{margin:20px 0;padding:15px;border:1px solid #ddd;border-radius:5px;background:#fafafa}.folder-title{font-weight:bold;font-size:18px;color:#dc2626;margin-bottom:10px}.file-list{list-style:none;padding:0}.file-item{padding:8px;margin:5px 0;background:#fff;border-left:3px solid #dc2626;display:flex;justify-content:space-between;align-items:center}.download-btn{background:#dc2626;color:#fff;padding:5px 15px;border:none;border-radius:4px;cursor:pointer;text-decoration:none}.download-btn:hover{background:#b91c1c}.empty{color:#999;font-style:italic}</style></head><body><div class="container"><h1>📁 FD Printing - Files</h1><div id="content"></div></div><script>async function load(){const folders=${JSON.stringify(validFolders)};const names=${JSON.stringify(Object.fromEntries(validFolders.map((f) => [f, stationLabel(f)])))};const el=document.getElementById('content');for(const f of folders){try{const r=await fetch('/files/'+f);const d=await r.json();const label=names[f]||f;let h='<div class="folder-section"><div class="folder-title">'+label+'</div>';if(d.files.length===0){h+='<p class="empty">No files</p>'}else{h+='<ul class="file-list">';d.files.forEach(file=>{h+='<li class="file-item"><span>'+file+'</span><a href="/download/'+f+'/'+file+'" class="download-btn">Download</a></li>'});h+='</ul>'}h+='</div>';el.innerHTML+=h}catch(e){el.innerHTML+='<p>Error: '+e.message+'</p>'}}}load()</script></body></html>`);
});

app.use((err, req, res, next) => {
  if (!err) return next();

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Bestand is te groot om te uploaden.' });
    }

    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: `Te veel bestanden tegelijk of ongeldig upload-veld. Probeer maximaal ${maxUploadFilesPerRequest} bestanden per keer.` });
    }

    return res.status(400).json({ error: 'Upload failed. ' + err.message });
  }

  const statusCode = err.statusCode || err.status || 500;
  if (statusCode >= 500) {
    console.error('Request error:', err);
    return res.status(500).json({ error: 'Upload failed. Probeer het opnieuw.' });
  }

  return res.status(statusCode).json({ error: err.message || 'Upload failed.' });
});

app.listen(port, host, () => {
  console.log(`Server running on http://${host}:${port}`);
  console.log('Alle bestanden: via de beheerlink /beheer/<sleutel>/bestanden');
});
