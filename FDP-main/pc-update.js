// Updates op afstand voor de kiosk-pc's.
//
// Elke kiosk-pc draait de taak "FD Kiosk Updater" (tools/update/updater.ps1, als
// SYSTEM). Die meldt zich elke 10 minuten bij POST /pc/check met zijn versie en
// krijgt terug welke versie het station hoort te hebben (de doelversie). Wijkt
// die af, dan haalt de pc het update-pakket op bij GET /pc/package/<versie>,
// controleert de SHA-256 en werkt bij zodra er geen sessie loopt.
//
// - Doelversies stel je in op de Admin-pagina (per station, per locatie of alles).
//   Zonder doelversie doet een pc niets; hij meldt alleen zijn versie.
// - Alleen werkende versies (tools/stable/<versie>) gaan in bulk uit. De nieuwste,
//   nog niet geteste versie kan alleen per los station (om te testen).
// - Doelversies staan in Neon (tabel kiosk_settings) als er een database is,
//   anders in uploads/ (weg na een deploy; de pc's doen dan gewoon niets).
// - Meldingen van de pc's staan in het geheugen; na een deploy melden de pc's zich
//   binnen 10 minuten opnieuw.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const archiver = require('archiver');

const SETTINGS_KEY = 'pc_update';
const VERSION_PATTERN = /^[A-Za-z0-9.-]{1,40}$/;
const PACKAGE_ROOT = 'FD-Kiosk-update/';

function clean(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

module.exports = function setupPcUpdate(app, deps) {
  const {
    express, sql, toolsDir, stableDir, parts, readStableVersions, latestPcVersion,
    validFolders, isValidFolder, stationLabel, stationInfo, sessionStatus,
    printerKey, sameSecret, requirePasswordPage, requireOwnerPage
  } = deps;
  const file = path.join('uploads', '.pc-update.json');

  // ----------------------------------------------------------------- opslag
  let targets = {};       // folder -> { version: 'latest' | '<werkende versie>', nonce, setAt }
  let storeError = null;
  let tableReady = null;
  function ensureTable() {
    if (!tableReady) {
      tableReady = sql('CREATE TABLE IF NOT EXISTS kiosk_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())')
        .catch((error) => { tableReady = null; throw error; });
    }
    return tableReady;
  }
  async function loadTargets() {
    let value = null;
    if (sql) {
      await ensureTable();
      const rows = await sql('SELECT value FROM kiosk_settings WHERE key = $1', [SETTINGS_KEY]);
      value = rows[0] && rows[0].value;
      if (typeof value === 'string') value = JSON.parse(value);
    } else if (fs.existsSync(file)) {
      value = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    const loaded = (value && value.targets) || {};
    targets = {};
    Object.keys(loaded).forEach((folder) => {
      const t = loaded[folder];
      if (isValidFolder(folder) && t && (t.version === 'latest' || VERSION_PATTERN.test(String(t.version)))) {
        targets[folder] = { version: String(t.version), nonce: Number(t.nonce) || 0, setAt: Number(t.setAt) || 0 };
      }
    });
  }
  async function saveTargets() {
    const value = { targets };
    if (sql) {
      await ensureTable();
      await sql('INSERT INTO kiosk_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [SETTINGS_KEY, JSON.stringify(value)]);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  }
  // Tot de doelversies geladen zijn krijgt geen enkele pc een doelversie.
  let loaded = false;
  const ready = loadTargets()
    .then(() => { loaded = true; })
    .catch((error) => { storeError = error.message; console.warn('Pc-updates: doelversies niet geladen:', error.message); });

  // ----------------------------------------------------------------- versies
  // Kan deze versie zichzelf installeren? Dan zit de updater erin en kent
  // bijwerken.ps1 de stille modus (-Silent).
  function autoCapable(baseDir) {
    try {
      const script = fs.readFileSync(path.join(baseDir, 'update', 'bijwerken.ps1'), 'utf8');
      return /\[switch\]\s*\$Silent/i.test(script) && fs.existsSync(path.join(baseDir, 'update', 'updater.ps1'));
    } catch (error) {
      return false;
    }
  }
  function baseDirFor(version) {
    if (!VERSION_PATTERN.test(String(version))) return null;
    if (readStableVersions().some((v) => v.version === version)) return path.join(stableDir, version);
    if (version === latestPcVersion()) return toolsDir;
    return null;
  }
  // Instelling ('latest' of een werkende versie) -> de versie die de pc moet krijgen.
  function resolveTarget(setting) {
    if (!setting) return { version: '', ok: false, reason: '' };
    const version = setting === 'latest' ? latestPcVersion() : setting;
    const baseDir = baseDirFor(version);
    if (!baseDir) return { version, ok: false, reason: 'Deze versie bestaat niet meer op de server.' };
    if (!autoCapable(baseDir)) return { version, ok: false, reason: 'Deze versie kan niet automatisch geinstalleerd worden (van voor de updater).' };
    return { version, ok: true, reason: '' };
  }
  function versionOptions() {
    const latest = latestPcVersion();
    const stable = readStableVersions().map((v) => ({
      value: v.version, label: v.version + ' (werkend)', stable: true, auto: autoCapable(path.join(stableDir, v.version)), date: v.date, note: v.note
    }));
    return [{ value: 'latest', label: 'Nieuwste: ' + latest + ' (nog niet getest)', stable: false, auto: autoCapable(toolsDir), version: latest }].concat(stable);
  }

  // ----------------------------------------------------------------- pakket
  const packageCache = new Map(); // versie -> Promise<{ buffer, sha256 }>
  function buildPackage(version) {
    const baseDir = baseDirFor(version);
    if (!baseDir) return Promise.reject(new Error('Onbekende versie.'));
    const key = (baseDir === toolsDir ? 'latest:' : 'stable:') + version;
    if (!packageCache.has(key)) {
      const promise = new Promise((resolve, reject) => {
        const archive = archiver('zip', { zlib: { level: 9 } });
        const chunks = [];
        archive.on('data', (chunk) => chunks.push(chunk));
        archive.on('error', reject);
        archive.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({ buffer, sha256: crypto.createHash('sha256').update(buffer).digest('hex') });
        });
        parts.forEach(([dir, name]) => {
          const base = path.join(baseDir, dir);
          let names = [];
          try {
            names = name ? [name] : fs.readdirSync(base).filter((n) => fs.statSync(path.join(base, n)).isFile());
          } catch (error) { names = []; }
          names.forEach((n) => {
            const source = path.join(base, n);
            if (!fs.existsSync(source)) return;
            let data = fs.readFileSync(source);
            if (/\.(bat|ps1|txt)$/i.test(n)) data = Buffer.from(data.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
            archive.append(data, { name: PACKAGE_ROOT + n, date: new Date(0) });
          });
        });
        archive.append(Buffer.from(version + '\r\n', 'utf8'), { name: PACKAGE_ROOT + 'VERSIE.txt', date: new Date(0) });
        archive.finalize();
      });
      promise.catch(() => packageCache.delete(key));
      packageCache.set(key, promise);
    }
    return packageCache.get(key);
  }

  // ----------------------------------------------------------------- pc -> server
  const reports = new Map(); // folder -> laatste melding van de pc

  app.post('/pc/check', express.json({ limit: '8kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body || {};
    const folder = clean(body.station, 60);
    if (!isValidFolder(folder)) return res.status(404).json({ error: 'Onbekend station.' });
    const key = String(req.get('x-printer-key') || '');
    const last = body.last || {};
    reports.set(folder, {
      at: Date.now(),
      version: clean(body.version, 40),
      updater: clean(body.updater, 10),
      verified: !!(key && printerKey && sameSecret(key, printerKey)),
      state: clean(last.state, 20),
      message: clean(last.message, 300),
      stateVersion: clean(last.version, 40),
      stateAt: clean(last.at, 40)
    });
    await ready;
    const setting = loaded ? targets[folder] : null;
    const status = sessionStatus(folder);
    const busy = status === 'active' || status === 'paused' || status === 'stopped';
    let target = null;
    if (setting) {
      const resolved = resolveTarget(setting.version);
      if (resolved.ok) {
        try {
          const pkg = await buildPackage(resolved.version);
          target = { version: resolved.version, sha256: pkg.sha256, size: pkg.buffer.length, nonce: setting.nonce };
        } catch (error) {
          console.error('Pc-updates: pakket maken mislukt:', error.message);
        }
      }
    }
    return res.json({ station: folder, busy, target, serverNow: Date.now() });
  });

  app.get('/pc/package/:version', async (req, res) => {
    const version = String(req.params.version || '');
    if (!baseDirFor(version) || !autoCapable(baseDirFor(version))) return res.status(404).send('Onbekende versie.');
    try {
      const pkg = await buildPackage(version);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', pkg.buffer.length);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Package-Sha256', pkg.sha256);
      return res.end(pkg.buffer);
    } catch (error) {
      console.error('Pc-updates: pakket maken mislukt:', error.message);
      return res.status(500).send('Pakket kon niet gemaakt worden.');
    }
  });

  // ----------------------------------------------------------------- Admin
  function overview() {
    const now = Date.now();
    return {
      serverNow: now,
      store: sql ? 'database' : 'bestand',
      storeError,
      latest: latestPcVersion(),
      versions: versionOptions(),
      stations: validFolders.map((folder) => {
        const info = stationInfo(folder);
        const setting = targets[folder] || null;
        const resolved = resolveTarget(setting && setting.version);
        const status = sessionStatus(folder);
        return {
          folder,
          label: stationLabel(folder),
          location: info.location || (info.test ? 'test' : ''),
          busy: status === 'active' || status === 'paused' || status === 'stopped',
          report: reports.get(folder) || null,
          target: setting ? { setting: setting.version, version: resolved.version, ok: resolved.ok, reason: resolved.reason, setAt: setting.setAt } : null
        };
      })
    };
  }

  // Alleen verzoeken van de Admin-pagina zelf (geen formulier op een andere site).
  function sameOrigin(req) {
    const site = String(req.get('sec-fetch-site') || '');
    if (site && site !== 'same-origin') return false;
    const origin = req.get('origin');
    if (!origin) return true;
    try { return new URL(origin).host === req.get('host'); } catch (error) { return false; }
  }

  async function setTargets(req, res) {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Verzoek geweigerd.' });
    await ready;
    if (!loaded) return res.status(503).json({ error: 'Doelversies konden niet geladen worden: ' + (storeError || 'onbekende fout') });
    const body = req.body || {};
    const folders = Array.isArray(body.folders) ? body.folders.map(String).filter(isValidFolder) : [];
    const version = clean(body.version, 40);
    if (!folders.length) return res.status(400).json({ error: 'Geen station gekozen.' });
    if (version) {
      if (version === 'latest' && folders.length > 1) {
        return res.status(400).json({ error: 'De nieuwste, nog niet geteste versie kan alleen per los station. Bewaar hem eerst als werkende versie.' });
      }
      const resolved = resolveTarget(version);
      if (!resolved.ok) return res.status(400).json({ error: resolved.reason || 'Onbekende versie.' });
    }
    const before = JSON.stringify(targets);
    folders.forEach((folder) => {
      if (!version) { delete targets[folder]; return; }
      const old = targets[folder];
      // Dezelfde versie opnieuw kiezen = opnieuw proberen (na een mislukte update).
      targets[folder] = { version, nonce: old ? old.nonce + 1 : 1, setAt: Date.now() };
    });
    try {
      await saveTargets();
    } catch (error) {
      targets = JSON.parse(before);
      return res.status(500).json({ error: 'Opslaan mislukt: ' + error.message });
    }
    return res.json(overview());
  }

  const json = express.json({ limit: '8kb' });
  app.get('/admin/pc-status', (req, res) => {
    if (!requirePasswordPage(req, res)) return undefined;
    res.setHeader('Cache-Control', 'no-store');
    return res.json(overview());
  });
  app.get('/beheer/:key/pc-status', (req, res) => {
    if (!requireOwnerPage(req, res)) return undefined;
    res.setHeader('Cache-Control', 'no-store');
    return res.json(overview());
  });
  app.post('/admin/pc-target', json, (req, res) => {
    if (!requirePasswordPage(req, res)) return undefined;
    return setTargets(req, res);
  });
  app.post('/beheer/:key/pc-target', json, (req, res) => {
    if (!requireOwnerPage(req, res)) return undefined;
    return setTargets(req, res);
  });
};
