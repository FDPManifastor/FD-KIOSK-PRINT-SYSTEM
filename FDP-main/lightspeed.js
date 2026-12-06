// ---------------------------------------------------------------------------
// Koppeling met Lightspeed Retail (X-Series)
//
// Drukt het personeel op "Betaald", dan maakt de server in Lightspeed een bon
// (sale) met aparte regels voor computergebruik en voor printen per soort
// (zwart-wit/kleur, A4/A3, per staffel). Alleen voor stations met
// "lightspeedSync": true in stations.json (nu alleen het teststation).
//
// API: POST https://<domain_prefix>.retail.lightspeed.app/api/<versie>/sales
// Inloggen met een persoonlijk token (Lightspeed: Instellingen > Persoonlijke
// tokens; alleen een beheerder kan dat maken). Omgevingsvariabelen:
//   LIGHTSPEED_DOMAIN_PREFIX  bijv. "fdprinting" uit fdprinting.retail.lightspeed.app
//   LIGHTSPEED_TOKEN          het persoonlijke token (geheim, nooit in de repo)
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
  const domainPrefix = String(env.LIGHTSPEED_DOMAIN_PREFIX || config.domainPrefix || '').trim();
  const token = String(env.LIGHTSPEED_TOKEN || '').trim();
  const baseUrl = String(env.LIGHTSPEED_BASE_URL || '').trim().replace(/\/+$/, '')
    || (domainPrefix ? 'https://' + domainPrefix + '.retail.lightspeed.app' : '');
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
    if (!baseUrl) missing.push('LIGHTSPEED_DOMAIN_PREFIX');
    if (!token) missing.push('LIGHTSPEED_TOKEN');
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

  async function request(method, apiPath, body) {
    const response = await fetch(baseUrl + apiPath, {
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
      configured: { baseUrl: !!baseUrl, token: !!token, domainPrefix: domainPrefix || null, apiVersion, saleState, taxRatePercent: taxRate },
      missing: missingFor(null),
      payments: Object.keys(paymentTypes),
      jobs: jobs.slice().reverse().map(publicJob)
    };
  }

  // ID's opzoeken in Lightspeed om stations.json in te vullen.
  async function lookup(productName) {
    if (!baseUrl || !token) return { error: 'Zet eerst LIGHTSPEED_DOMAIN_PREFIX en LIGHTSPEED_TOKEN in de omgeving.' };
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
  const timer = setInterval(() => { retryPending().catch((error) => log.warn('Lightspeed-wachtrij:', error.message)); }, retryEveryMs);
  if (timer.unref) timer.unref();
  // Na een herstart: wat nog in de wachtrij stond meteen proberen.
  setTimeout(() => { retryPending().catch(() => {}); }, 5000).unref();

  return { enabledFor, infoFor, missingFor, buildLines, buildPayload, submitPaidSession, retry, cancel, status, lookup, splitTax, _jobs: () => jobs };
}

module.exports = { createLightspeed, splitTax };
