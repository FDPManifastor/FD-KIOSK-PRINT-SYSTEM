// ---------------------------------------------------------------------------
// Koppeling met Lightspeed Retail (X-Series)
//
// Drukt het personeel op "Betaald", dan maakt de server in Lightspeed een bon
// (sale) met aparte regels voor computergebruik en voor printen per soort
// (zwart-wit/kleur, A4/A3, per staffel). Alleen voor stations met
// "lightspeedSync": true in stations.json (nu alleen het teststation).
//
// API: POST https://<domain_prefix>.retail.lightspeed.app/api/<versie>/sales
//
// Inloggen gaat via OAuth (applicatie "FDP Kiosk" in het Lightspeed Developer
// Portal). Een beheerder klikt eenmalig op "Verbind met Lightspeed" op de
// Lightspeed-pagina en keurt de toegang goed; daarna bewaart en ververst de
// server de toegang zelf. Persoonlijke tokens bestaan alleen op het Plus-plan
// en worden door Lightspeed afgeschaft; LIGHTSPEED_TOKEN werkt nog wel (testen).
// Omgevingsvariabelen:
//   LIGHTSPEED_CLIENT_ID      Client ID van de applicatie
//   LIGHTSPEED_CLIENT_SECRET  Client Secret (geheim, nooit in de repo)
//   LIGHTSPEED_REDIRECT_URL   optioneel; standaard lightspeed.redirectUrl uit stations.json.
//                             Moet exact gelijk zijn aan de redirect-URL van de applicatie.
//   LIGHTSPEED_DATABASE_URL   optioneel; Neon-database voor de toegang (standaard
//                             ANALYTICS_DATABASE_URL). Zonder database staat de toegang
//                             in uploads/ en is die na een deploy weg (opnieuw verbinden).
//   LIGHTSPEED_DOMAIN_PREFIX  optioneel; standaard lightspeed.domainPrefix. Alleen dit
//                             account mag gekoppeld worden.
//   LIGHTSPEED_TOKEN          optioneel: vast token in plaats van OAuth (testen)
//   LIGHTSPEED_BASE_URL       optioneel, alleen voor testen met tools/fake-lightspeed.js
// De ID's (kassa's, kassamedewerker, BTW, betaalwijzen, producten) staan in
// stations.json onder "lightspeed". Ze zijn op te zoeken via /beheer/<sleutel>/lightspeed.
//
// Lukt het versturen niet (internet weg, Lightspeed even onbereikbaar), dan
// blijft de bon in een wachtrij (uploads/.lightspeed-bonnen.json) en probeert de
// server het elke minuut opnieuw. Elke bon heeft een vast eigen ID, dus een
// nieuwe poging maakt nooit een dubbele bon.
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const printTypeKeys = ['bwA4', 'bwA3', 'colorA4', 'colorA3'];
const retryEveryMs = 60 * 1000;
const maxAutoAttempts = 60; // ongeveer een uur blijven proberen
const keepJobs = 300;
const requestTimeoutMs = 15 * 1000;
const refreshBeforeMs = 60 * 60 * 1000; // een uur voor het verlopen verversen
const stateLifeMs = 15 * 60 * 1000;
const defaultScopes = ['sales:read', 'sales:write', 'products:read', 'registers:read', 'outlets:read', 'users:read', 'taxes:read', 'payment_types:read', 'retailer:read'];
const settingsKey = 'lightspeed-oauth';

function validPrefix(value) {
  return /^[a-z0-9][a-z0-9-]{0,62}$/i.test(String(value || ''));
}

// De toegang (access- en refresh-token) wordt versleuteld bewaard; de sleutel
// komt uit het Client Secret, dus zonder dat secret is de opslag onleesbaar.
function seal(secret, value) {
  const key = crypto.createHash('sha256').update('fdp-lightspeed|' + secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function unseal(secret, sealed) {
  if (!sealed || sealed.v !== 1) return null;
  const key = crypto.createHash('sha256').update('fdp-lightspeed|' + secret).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8'));
}

// Opslag van de toegang: Neon (tabel kiosk_settings) als er een database is,
// anders een bestand in uploads/ (alleen voor lokaal testen).
function createTokenStore(options) {
  const sql = options.sql || null;
  const file = options.file;
  let tableReady = null;
  function ensureTable() {
    if (!tableReady) {
      tableReady = sql('CREATE TABLE IF NOT EXISTS kiosk_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())')
        .catch((error) => { tableReady = null; throw error; });
    }
    return tableReady;
  }
  return {
    kind: sql ? 'neon' : 'file',
    async load() {
      if (sql) {
        await ensureTable();
        const rows = await sql('SELECT value FROM kiosk_settings WHERE key = $1', [settingsKey]);
        const value = rows[0] && rows[0].value;
        return typeof value === 'string' ? JSON.parse(value) : (value || null);
      }
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    },
    async save(value) {
      if (sql) {
        await ensureTable();
        await sql('INSERT INTO kiosk_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [settingsKey, JSON.stringify(value)]);
        return;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    },
    async clear() {
      if (sql) {
        await ensureTable();
        await sql('DELETE FROM kiosk_settings WHERE key = $1', [settingsKey]);
        return;
      }
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  };
}

function round5(value) {
  return Math.round(value * 100000) / 100000;
}

// Prijs incl. BTW (centen) -> prijs excl. BTW en BTW per stuk, zodat
// prijs + BTW precies het bedrag incl. BTW is (Lightspeed rekent met 5 decimalen).
function splitTax(inclCents, ratePercent) {
  const incl = inclCents / 100;
  const price = round5(incl / (1 + ratePercent / 100));
  const tax = round5(incl - price);
  return { price, tax };
}

function euro(cents) {
  return '€' + (cents / 100).toFixed(2).replace('.', ',');
}

function clockTime(timestamp) {
  return new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}

function createLightspeed(options) {
  const config = options.config || {};
  const stationSetting = options.stationSetting;
  const log = options.log || console;
  const jobsFile = path.join(options.dataDir || 'uploads', '.lightspeed-bonnen.json');
  const env = options.env || process.env;
  const domainPrefix = String(env.LIGHTSPEED_DOMAIN_PREFIX || config.domainPrefix || '').trim().toLowerCase();
  const staticToken = String(env.LIGHTSPEED_TOKEN || '').trim();
  const baseUrlOverride = String(env.LIGHTSPEED_BASE_URL || '').trim().replace(/\/+$/, '');
  const clientId = String(env.LIGHTSPEED_CLIENT_ID || '').trim();
  const clientSecret = String(env.LIGHTSPEED_CLIENT_SECRET || '').trim();
  const redirectUrl = String(env.LIGHTSPEED_REDIRECT_URL || config.redirectUrl || '').trim();
  const authorizeUrl = String(env.LIGHTSPEED_AUTH_URL || '').trim() || 'https://secure.retail.lightspeed.app/connect';
  const scopes = Array.isArray(config.scopes) && config.scopes.length ? config.scopes.map(String) : defaultScopes;
  const oauthOn = !staticToken && !!(clientId && clientSecret);
  const store = createTokenStore({ sql: options.sql || null, file: path.join(options.dataDir || 'uploads', '.lightspeed-oauth.json') });

  // De toegang zoals die nu in het geheugen staat (null = niet verbonden).
  let oauth = null;
  let oauthError = null;      // waarom verversen of laden niet lukte
  let needsReconnect = false; // Lightspeed weigert de toegang: opnieuw verbinden
  const pendingStates = new Map(); // state -> { expires, returnTo }
  let refreshing = null;

  function currentPrefix() {
    return oauthOn ? (oauth && oauth.domainPrefix) || '' : domainPrefix;
  }
  function currentBaseUrl() {
    if (baseUrlOverride) return baseUrlOverride;
    const prefix = currentPrefix();
    return validPrefix(prefix) ? 'https://' + prefix + '.retail.lightspeed.app' : '';
  }
  const apiVersion = config.apiVersion || '2026-10';
  const saleState = config.saleState === 'parked' ? 'parked' : 'closed';
  const taxRate = Number.isFinite(Number(config.taxRatePercent)) ? Number(config.taxRatePercent) : 21;
  const products = config.products || {};
  const paymentTypes = Object.fromEntries(Object.entries(config.paymentTypes || {}).filter(([, id]) => id));

  let jobs = loadJobs();

  function loadJobs() {
    try {
      if (fs.existsSync(jobsFile)) {
        const saved = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
        if (Array.isArray(saved)) return saved;
      }
    } catch (error) {
      log.warn('Lightspeed-bonnen konden niet gelezen worden:', error.message);
    }
    return [];
  }

  function saveJobs() {
    try {
      jobs = jobs.slice(-keepJobs);
      fs.mkdirSync(path.dirname(jobsFile), { recursive: true });
      fs.writeFileSync(jobsFile, JSON.stringify(jobs, null, 2));
    } catch (error) {
      log.warn('Lightspeed-bonnen konden niet opgeslagen worden:', error.message);
    }
  }

  function enabledFor(folder) {
    const settings = stationSetting(folder);
    return !!(settings && settings.lightspeedSync);
  }

  function registerFor(folder) {
    const settings = stationSetting(folder) || {};
    const registers = config.registers || {};
    const key = settings.lightspeedRegister || settings.location || '';
    return registers[key] || '';
  }

  // Wat er nog ontbreekt in de instellingen (leeg = klaar voor gebruik).
  function missingFor(folder) {
    const missing = [];
    if (staticToken) {
      if (!currentBaseUrl()) missing.push('LIGHTSPEED_DOMAIN_PREFIX');
    } else if (!oauthOn) {
      missing.push('LIGHTSPEED_CLIENT_ID en LIGHTSPEED_CLIENT_SECRET (in Render)');
    } else if (!redirectUrl) {
      missing.push('lightspeed.redirectUrl');
    } else if (!oauth) {
      missing.push('Verbinden met Lightspeed (knop op de Lightspeed-pagina)');
    } else if (needsReconnect) {
      missing.push('Opnieuw verbinden met Lightspeed (toegang is verlopen of ingetrokken)');
    }
    if (!config.userId) missing.push('lightspeed.userId');
    if (!config.taxId) missing.push('lightspeed.taxId');
    if (!products.computer) missing.push('lightspeed.products.computer');
    printTypeKeys.forEach((type) => { if (!products[type]) missing.push('lightspeed.products.' + type); });
    if (saleState === 'closed' && !Object.keys(paymentTypes).length) missing.push('lightspeed.paymentTypes');
    if (folder && !registerFor(folder)) missing.push('lightspeed.registers (' + folder + ')');
    return missing;
  }

  // Voor het overzicht: mag het personeel kiezen tussen PIN en contant?
  function infoFor(folder) {
    if (!enabledFor(folder)) return null;
    return {
      enabled: true,
      ready: missingFor(folder).length === 0,
      state: saleState,
      payments: saleState === 'closed' ? Object.keys(paymentTypes) : []
    };
  }

  // Bonregels uit de sessie: één regel computergebruik en per printsoort één
  // regel per staffel (bijv. 150 x €0,15 en 1 x €0,13), zodat de bon precies
  // klopt met het bedrag op de kiosk.
  function buildLines(station) {
    const lines = [];
    if (station.timeCents > 0) {
      lines.push({ kind: 'computer', label: 'Computergebruik', productId: products.computer, quantity: 1, unitCents: station.timeCents });
    }
    const prints = station.prints;
    if (prints && prints.cents > 0) {
      (prints.lines || []).forEach((line) => {
        (line.parts || []).forEach((part) => {
          if (part.count > 0) {
            lines.push({ kind: line.type, label: 'Print ' + line.label, productId: products[line.type], quantity: part.count, unitCents: part.unitCents });
          }
        });
      });
    }
    return lines;
  }

  function buildPayload(job) {
    const payload = {
      id: job.saleId,
      state: saleState,
      date: new Date(job.paidAt).toISOString(),
      note: job.note,
      source: {
        author_id: config.userId,
        register_id: job.registerId,
        id: job.sessionKey,
        type: 'FD Kiosk'
      },
      line_items: job.lines.map((line) => {
        const split = splitTax(line.unitCents, taxRate);
        return {
          product: { id: line.productId },
          quantity: line.quantity,
          pricing: { price: split.price },
          tax: { id: config.taxId, amount: split.tax }
        };
      })
    };
    if (saleState === 'closed') {
      payload.payments = [{
        type: { config_id: paymentTypes[job.payment] },
        amount: job.totalCents / 100,
        date: payload.date,
        source: { register_id: job.registerId }
      }];
    }
    return payload;
  }

  // ---- OAuth -------------------------------------------------------------
  function tokenEndpoint(prefix) {
    return (baseUrlOverride || 'https://' + prefix + '.retail.lightspeed.app') + '/api/1.0/token';
  }

  async function tokenRequest(prefix, fields) {
    const response = await fetch(tokenEndpoint(prefix), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': 'FD-Kiosk/1.0' },
      body: new URLSearchParams({ ...fields, client_id: clientId, client_secret: clientSecret }).toString(),
      signal: AbortSignal.timeout(requestTimeoutMs)
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
    return { status: response.status, data: data || {} };
  }

  function fromTokenResponse(data, previous) {
    const expiresAt = Number(data.expires) > 0 ? Number(data.expires) * 1000 : Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return {
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || (previous && previous.refreshToken) || ''),
      expiresAt,
      domainPrefix: String(data.domain_prefix || (previous && previous.domainPrefix) || '').toLowerCase(),
      scope: String(data.scope || (previous && previous.scope) || ''),
      connectedAt: (previous && previous.connectedAt) || Date.now(),
      refreshedAt: Date.now()
    };
  }

  async function loadStored() {
    const sealed = await store.load();
    if (!sealed) return null;
    try {
      const value = unseal(clientSecret, sealed);
      return value && value.accessToken && validPrefix(value.domainPrefix) ? value : null;
    } catch (error) {
      // Ander Client Secret dan waarmee is opgeslagen: opnieuw verbinden.
      return null;
    }
  }

  async function persist(value) {
    oauth = value;
    needsReconnect = false;
    oauthError = null;
    await store.save(seal(clientSecret, value));
  }

  // Bij het starten: de bewaarde toegang inlezen.
  const ready = (async () => {
    if (!oauthOn) return;
    try {
      oauth = await loadStored();
    } catch (error) {
      oauthError = 'Bewaarde toegang kon niet gelezen worden: ' + error.message;
      log.warn('Lightspeed: ' + oauthError);
    }
  })();

  function refresh() {
    if (!refreshing) {
      refreshing = refreshOnce().finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function refreshOnce() {
    // Een andere server (bijv. tijdens een deploy) kan al ververst hebben: de
    // refresh-token is eenmalig, dus eerst kijken wat er nu bewaard is.
    try {
      const stored = await loadStored();
      if (stored && (!oauth || stored.refreshedAt > oauth.refreshedAt)) {
        oauth = stored;
        if (oauth.expiresAt - Date.now() > refreshBeforeMs) return oauth;
      }
    } catch (error) { /* opslag even niet bereikbaar: met het geheugen verder */ }
    if (!oauth || !oauth.refreshToken) throw new Error('Niet verbonden met Lightspeed.');

    const used = oauth;
    const result = await tokenRequest(used.domainPrefix, { grant_type: 'refresh_token', refresh_token: used.refreshToken });
    if (result.status >= 200 && result.status < 300 && result.data.access_token) {
      await persist(fromTokenResponse(result.data, used));
      log.log('Lightspeed: toegang ververst.');
      return oauth;
    }
    if (result.status === 400 || result.status === 401) {
      // Geweigerd. Misschien heeft een andere server net ververst.
      const stored = await loadStored().catch(() => null);
      if (stored && stored.refreshToken !== used.refreshToken) {
        oauth = stored;
        return oauth;
      }
      needsReconnect = true;
      oauthError = 'Lightspeed weigert de toegang (' + result.status + '). Verbind opnieuw.';
      log.warn('Lightspeed: ' + oauthError);
      throw new Error(oauthError);
    }
    oauthError = 'Toegang verversen lukte niet (Lightspeed antwoordde ' + result.status + ').';
    throw new Error(oauthError);
  }

  async function accessToken() {
    if (staticToken) return staticToken;
    await ready;
    if (!oauthOn) throw new Error('LIGHTSPEED_CLIENT_ID en LIGHTSPEED_CLIENT_SECRET zijn niet ingesteld.');
    if (!oauth) throw new Error('Niet verbonden met Lightspeed.');
    if (needsReconnect) throw new Error('Opnieuw verbinden met Lightspeed nodig.');
    if (oauth.expiresAt - Date.now() < 5 * 60 * 1000) await refresh();
    return oauth.accessToken;
  }

  // Stap 1: adres waar de beheerder de toegang goedkeurt.
  function beginConnect(returnTo) {
    if (!oauthOn) throw new Error('Zet eerst LIGHTSPEED_CLIENT_ID en LIGHTSPEED_CLIENT_SECRET in Render.');
    if (!redirectUrl) throw new Error('lightspeed.redirectUrl ontbreekt in stations.json.');
    const now = Date.now();
    pendingStates.forEach((value, key) => { if (value.expires < now) pendingStates.delete(key); });
    const state = crypto.randomBytes(24).toString('base64url');
    pendingStates.set(state, { expires: now + stateLifeMs, returnTo: returnTo || '/' });
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUrl, state, scope: scopes.join(' ') });
    return authorizeUrl + '?' + query.toString();
  }

  // Stap 2: Lightspeed stuurt de beheerder terug met een code; die ruilen we
  // in voor de toegang. Geeft { ok, returnTo, error } terug.
  async function completeConnect(query) {
    const state = String((query && query.state) || '');
    const pending = pendingStates.get(state);
    pendingStates.delete(state);
    if (!pending || pending.expires < Date.now()) {
      return { ok: false, returnTo: '/', error: 'Deze koppelpoging is verlopen. Klik opnieuw op "Verbind met Lightspeed".' };
    }
    const returnTo = pending.returnTo;
    if (query.error) {
      return { ok: false, returnTo, error: query.error === 'access_denied' ? 'De toegang is niet goedgekeurd in Lightspeed.' : 'Lightspeed meldde: ' + String(query.error).slice(0, 120) };
    }
    const prefix = String(query.domain_prefix || '').toLowerCase();
    const code = String(query.code || '');
    if (!code || !validPrefix(prefix)) return { ok: false, returnTo, error: 'Onvolledig antwoord van Lightspeed.' };
    if (domainPrefix && prefix !== domainPrefix) {
      return { ok: false, returnTo, error: 'Dit is een ander Lightspeed-account (' + prefix + ') dan ingesteld (' + domainPrefix + ').' };
    }
    try {
      const result = await tokenRequest(prefix, { grant_type: 'authorization_code', code, redirect_uri: redirectUrl });
      if (!(result.status >= 200 && result.status < 300) || !result.data.access_token) {
        const detail = result.data.error_description || result.data.error || result.data.message || '';
        return { ok: false, returnTo, error: 'Lightspeed gaf geen toegang (' + result.status + (detail ? ': ' + String(detail).slice(0, 200) : '') + ').' };
      }
      const value = fromTokenResponse({ ...result.data, domain_prefix: result.data.domain_prefix || prefix }, null);
      if (domainPrefix && value.domainPrefix !== domainPrefix) {
        return { ok: false, returnTo, error: 'Dit is een ander Lightspeed-account dan ingesteld.' };
      }
      await persist(value);
      log.log('Lightspeed: verbonden met ' + value.domainPrefix + '.');
      return { ok: true, returnTo };
    } catch (error) {
      return { ok: false, returnTo, error: 'Verbinden lukte niet: ' + (error.name === 'TimeoutError' ? 'geen antwoord van Lightspeed' : error.message) };
    }
  }

  async function disconnect() {
    oauth = null;
    needsReconnect = false;
    oauthError = null;
    await store.clear();
    log.log('Lightspeed: verbinding verbroken.');
  }

  // Ruim voor het verlopen verversen, zodat de toegang nooit stilvalt.
  async function keepFresh() {
    await ready;
    if (!oauthOn || !oauth || needsReconnect) return;
    if (oauth.expiresAt - Date.now() < refreshBeforeMs) await refresh();
  }

  async function request(method, apiPath, body) {
    let result = await requestOnce(method, apiPath, body, await accessToken());
    if (result.status === 401 && oauthOn && oauth && !needsReconnect) {
      // Token toch niet meer geldig: één keer verversen en opnieuw.
      await refresh();
      result = await requestOnce(method, apiPath, body, oauth.accessToken);
    }
    return result;
  }

  async function requestOnce(method, apiPath, body, token) {
    const response = await fetch(currentBaseUrl() + apiPath, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'FD-Kiosk/1.0'
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(requestTimeoutMs)
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = { raw: text.slice(0, 500) }; }
    return { status: response.status, data };
  }

  function errorText(result) {
    const data = result.data || {};
    const detail = data.error || data.message || data.details || data.raw || '';
    return 'Lightspeed antwoordde ' + result.status + (detail ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : '');
  }

  const inFlight = new Set();

  async function send(job) {
    if (inFlight.has(job.id)) return job;
    inFlight.add(job.id);
    try {
      return await sendOnce(job);
    } finally {
      inFlight.delete(job.id);
    }
  }

  async function sendOnce(job) {
    job.attempts = (job.attempts || 0) + 1;
    job.lastAttemptAt = Date.now();
    try {
      let result = await request('POST', '/api/' + apiVersion + '/sales', buildPayload(job));
      if (result.status === 409) {
        // Bestaat de bon al (eerdere poging kwam toch aan)? Dan is hij verstuurd.
        const existing = await request('GET', '/api/' + apiVersion + '/sales/' + job.saleId);
        if (existing.status === 200) result = existing;
      }
      if (result.status >= 200 && result.status < 300) {
        const sale = (result.data && result.data.data) || {};
        job.status = 'sent';
        job.sentAt = Date.now();
        job.lightspeedId = sale.id || job.saleId;
        job.invoiceNumber = sale.invoice_number || job.invoiceNumber || null;
        job.error = null;
        log.log(`Lightspeed: bon voor ${job.folder} verstuurd (${euro(job.totalCents)}${job.invoiceNumber ? ', ' + job.invoiceNumber : ''}).`);
      } else {
        // 429 en 5xx: tijdelijk, automatisch opnieuw. Overige fouten (token,
        // verkeerde ID's) moeten eerst opgelost worden; daarna "Opnieuw".
        const temporary = result.status === 429 || result.status >= 500;
        job.status = temporary && job.attempts < maxAutoAttempts ? 'retrying' : 'failed';
        job.error = errorText(result);
        log.warn(`Lightspeed: bon voor ${job.folder} niet gelukt: ${job.error}`);
      }
    } catch (error) {
      job.status = job.attempts < maxAutoAttempts ? 'retrying' : 'failed';
      job.error = 'Lightspeed niet bereikbaar: ' + (error.name === 'TimeoutError' ? 'geen antwoord binnen 15 seconden' : error.message);
      log.warn(`Lightspeed: bon voor ${job.folder} niet gelukt: ${job.error}`);
    }
    saveJobs();
    return job;
  }

  // Aangeroepen bij "Betaald". station = describeStation(folder) vlak voor het vrijmaken.
  async function submitPaidSession(folder, station, payment) {
    if (!enabledFor(folder)) return { status: 'off' };
    if (!station || station.status !== 'stopped' || !station.startedAt) return { status: 'skipped', reason: 'Geen afgeronde sessie.' };
    const sessionKey = folder + '-' + station.startedAt;
    const already = jobs.find((job) => job.sessionKey === sessionKey);
    if (already) return publicJob(already);

    const lines = buildLines(station);
    const totalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
    if (!lines.length || totalCents <= 0) return { status: 'skipped', reason: 'Niets te betalen (vrije sessie).' };
    if (totalCents !== station.costCents) {
      log.warn(`Lightspeed: bonregels (${totalCents}) wijken af van het kioskbedrag (${station.costCents}) voor ${folder}.`);
    }

    const chosen = saleState === 'closed'
      ? (paymentTypes[payment] ? payment : (Object.keys(paymentTypes).length === 1 ? Object.keys(paymentTypes)[0] : null))
      : null;
    const prints = station.prints && station.prints.pages ? ' · ' + station.prints.pages + ' printjes' : '';
    const job = {
      id: crypto.randomUUID(),
      saleId: crypto.randomUUID(),
      sessionKey,
      folder,
      name: station.label,
      registerId: registerFor(folder),
      payment: chosen,
      paidAt: Date.now(),
      startedAt: station.startedAt,
      stoppedAt: station.stoppedAt,
      lines,
      totalCents,
      note: 'Kiosk ' + station.label + ' · ' + clockTime(station.startedAt) + '-' + clockTime(station.stoppedAt)
        + ' · ' + Math.max(1, Math.round(station.elapsedMs / 60000)) + ' min' + prints,
      status: 'pending',
      attempts: 0,
      createdAt: Date.now()
    };
    jobs.push(job);

    const missing = missingFor(folder);
    if (saleState === 'closed' && !chosen) missing.push('betaalwijze (PIN of contant)');
    if (missing.length) {
      job.status = 'failed';
      job.error = 'Koppeling nog niet compleet: ' + missing.join(', ');
      saveJobs();
      log.warn(`Lightspeed: bon voor ${folder} niet verstuurd. ${job.error}`);
      return publicJob(job);
    }
    saveJobs();
    await send(job);
    return publicJob(job);
  }

  function publicJob(job) {
    return {
      id: job.id,
      status: job.status,
      folder: job.folder,
      name: job.name,
      totalCents: job.totalCents,
      payment: job.payment,
      parked: saleState === 'parked',
      paidAt: job.paidAt,
      attempts: job.attempts,
      error: job.error || null,
      invoiceNumber: job.invoiceNumber || null,
      lightspeedId: job.lightspeedId || null,
      lines: job.lines.map((line) => ({ label: line.label, quantity: line.quantity, unitCents: line.unitCents }))
    };
  }

  async function retry(id, payment) {
    const job = jobs.find((item) => item.id === id);
    if (!job) return null;
    if (job.status === 'sent') return publicJob(job);
    if (payment && paymentTypes[payment]) job.payment = payment;
    if (!job.registerId) job.registerId = registerFor(job.folder);
    const missing = missingFor(job.folder);
    if (saleState === 'closed' && !paymentTypes[job.payment]) missing.push('betaalwijze (PIN of contant)');
    if (missing.length) {
      job.status = 'failed';
      job.error = 'Koppeling nog niet compleet: ' + missing.join(', ');
      saveJobs();
      return publicJob(job);
    }
    job.attempts = 0;
    await send(job);
    return publicJob(job);
  }

  function cancel(id) {
    const job = jobs.find((item) => item.id === id);
    if (!job || job.status === 'sent') return null;
    job.status = 'cancelled';
    job.error = null;
    saveJobs();
    return publicJob(job);
  }

  function status() {
    return {
      configured: { baseUrl: !!currentBaseUrl(), token: !!staticToken || !!(oauth && !needsReconnect), domainPrefix: currentPrefix() || null, apiVersion, saleState, taxRatePercent: taxRate },
      connection: {
        mode: staticToken ? 'token' : 'oauth',
        clientConfigured: oauthOn,
        redirectUrl: redirectUrl || null,
        expectedPrefix: domainPrefix || null,
        connected: !!staticToken || !!(oauth && !needsReconnect),
        needsReconnect,
        domainPrefix: currentPrefix() || null,
        connectedAt: oauth ? oauth.connectedAt : null,
        refreshedAt: oauth ? oauth.refreshedAt : null,
        expiresAt: oauth ? oauth.expiresAt : null,
        scope: oauth ? oauth.scope : null,
        storage: store.kind,
        error: oauthError
      },
      missing: missingFor(null),
      payments: Object.keys(paymentTypes),
      jobs: jobs.slice().reverse().map(publicJob)
    };
  }

  // ID's opzoeken in Lightspeed om stations.json in te vullen.
  async function lookup(productName) {
    await ready;
    if (!staticToken && !oauth) return { error: 'Verbind eerst met Lightspeed.' };
    if (!currentBaseUrl()) return { error: 'Het Lightspeed-account is nog niet bekend.' };
    async function list(name, query) {
      const paths = ['/api/' + apiVersion + '/' + name + (query || ''), '/api/2.0/' + name + (query || '')];
      let last = null;
      for (const p of paths) {
        try {
          const result = await request('GET', p);
          if (result.status === 200) return (result.data && result.data.data) || [];
          last = errorText(result);
        } catch (error) {
          last = error.message;
        }
      }
      return { error: last };
    }
    const pick = (items, fields) => Array.isArray(items) ? items.map((item) => Object.fromEntries(fields.map((f) => [f, item[f] === undefined ? null : item[f]]))) : items;
    const [registers, users, taxes, paymentTypesList, outlets] = await Promise.all([
      list('registers'), list('users'), list('taxes'), list('payment_types'), list('outlets')
    ]);
    const searchTerms = productName ? [productName] : ['Computergebruik', 'Print'];
    const productResults = [];
    for (const term of searchTerms) {
      const found = await list('products', '?name=' + encodeURIComponent(term));
      if (Array.isArray(found)) found.forEach((p) => productResults.push(p));
      else productResults.push({ name: term, error: found.error });
    }
    return {
      registers: pick(registers, ['id', 'name', 'outlet_id']),
      outlets: pick(outlets, ['id', 'name']),
      users: pick(users, ['id', 'display_name', 'username', 'account_type']),
      taxes: pick(taxes, ['id', 'name', 'rate', 'display_name']),
      paymentTypes: pick(paymentTypesList, ['id', 'name', 'config_id', 'payment_type_id', 'type_id']),
      products: pick(productResults, ['id', 'name', 'sku', 'price_including_tax', 'price_excluding_tax', 'error'])
    };
  }

  // Wachtrij: elke minuut opnieuw proberen wat nog niet gelukt is.
  async function retryPending() {
    for (const job of jobs.filter((item) => item.status === 'retrying' || item.status === 'pending')) {
      if (missingFor(job.folder).length) continue;
      await send(job);
    }
  }
  const timer = setInterval(() => {
    keepFresh().catch((error) => log.warn('Lightspeed-toegang:', error.message))
      .then(() => retryPending()).catch((error) => log.warn('Lightspeed-wachtrij:', error.message));
  }, retryEveryMs);
  if (timer.unref) timer.unref();
  // Na een herstart: wat nog in de wachtrij stond meteen proberen.
  setTimeout(() => { retryPending().catch(() => {}); }, 5000).unref();

  return { enabledFor, infoFor, missingFor, buildLines, buildPayload, submitPaidSession, retry, cancel, status, lookup, splitTax, beginConnect, completeConnect, disconnect, keepFresh, ready, _jobs: () => jobs };
}

module.exports = { createLightspeed, splitTax, seal, unseal };
