// ---------------------------------------------------------------------------
// Kiosk-analyse (stations met "analytics": true in stations.json)
//
// Het kioskscherm (public/kiosk-analytics.js) stuurt kleine, anonieme events:
// tikken (ook "dode" tikken naast een knop en snel herhaald tikken), bereikte
// stappen (bestand binnen, voorbeeld, print, klaar), geopende vensters, fouten.
// Nooit bestandsnamen, bestandsinhoud of ingetypte tekst.
//
// Opslag:
//  - ANALYTICS_DATABASE_URL gezet (Neon connection string): events gaan via
//    Neon's SQL-over-HTTP naar de tabel kiosk_events. Geen extra npm-pakket nodig.
//    De server verzamelt events en schrijft ze eens per ANALYTICS_FLUSH_MINUTES
//    (standaard 15) in één keer weg, zodat de Neon-database tussendoor kan slapen
//    en het gratis plan ruim volstaat.
//  - Niet gezet: events gaan naar uploads/.analytics-events.jsonl (alleen voor
//    lokaal testen; op Render is die map na een deploy leeg).
//
// Uitlezen: GET /analytics/summary?days=7[&station=test_copy1]
//   met header x-access-key: ANALYTICS_API_KEY (of de eigenaarssleutel).
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EVENT_TYPES = new Set([
  'page_view', 'tap', 'rage_tap', 'milestone', 'files', 'files_selected', 'status',
  'modal', 'language', 'js_error', 'api_error', 'feedback'
]);
const MAX_EVENTS_PER_REQUEST = 300;
const MAX_BUFFER = 20000;
const INSERT_CHUNK = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function clip(value, max) {
  if (value === undefined || value === null || value === '') return null;
  return String(value).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) || null;
}

function cleanData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = {};
  let n = 0;
  for (const [key, value] of Object.entries(data)) {
    if (n >= 12 || !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(key)) continue;
    if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.round(value * 100) / 100;
    else if (typeof value === 'string') out[key] = clip(value, 160);
    else continue;
    n += 1;
  }
  return n ? out : null;
}

function percent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

// ---------------------------------------------------------------------------
// Neon via HTTP (zelfde route als @neondatabase/serverless gebruikt)
// ---------------------------------------------------------------------------
function createNeonClient(connectionString) {
  const url = new URL(connectionString);
  const candidates = process.env.ANALYTICS_SQL_ENDPOINT
    ? [process.env.ANALYTICS_SQL_ENDPOINT]
    : ['https://' + url.hostname.replace(/^[^.]+\./, 'api.') + '/sql', 'https://' + url.hostname + '/sql'];
  let working = null;

  async function post(endpoint, query, params) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': connectionString,
        'Neon-Array-Mode': 'true'
      },
      body: JSON.stringify({ query, params }),
      signal: AbortSignal.timeout(30000)
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error('Neon ' + response.status + ': ' + text.slice(0, 300));
      error.status = response.status;
      throw error;
    }
    const json = JSON.parse(text);
    const names = (json.fields || []).map((field) => field.name);
    return (json.rows || []).map((row) => (Array.isArray(row)
      ? Object.fromEntries(names.map((name, i) => [name, row[i]]))
      : row));
  }

  return async function sql(query, params = []) {
    if (working) return post(working, query, params);
    let lastError = null;
    for (const endpoint of candidates) {
      try {
        const rows = await post(endpoint, query, params);
        working = endpoint;
        return rows;
      } catch (error) {
        lastError = error;
        // Een SQL-fout (400) komt van een werkend adres: niet verder proberen.
        if (error.status && error.status !== 404 && error.status !== 405) {
          working = endpoint;
          throw error;
        }
      }
    }
    throw lastError;
  };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kiosk_events (
    id bigserial PRIMARY KEY,
    ts timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    station text NOT NULL,
    location text,
    session text,
    visit text,
    page text,
    type text NOT NULL,
    target text,
    area text,
    x smallint,
    y smallint,
    data jsonb
  )`,
  'CREATE INDEX IF NOT EXISTS kiosk_events_ts_idx ON kiosk_events (ts)',
  'CREATE INDEX IF NOT EXISTS kiosk_events_station_ts_idx ON kiosk_events (station, ts)'
];

const INSERT_SQL = `INSERT INTO kiosk_events (ts, station, location, session, visit, page, type, target, area, x, y, data)
  SELECT to_timestamp((e->>'t')::double precision / 1000.0), e->>'station', e->>'location', e->>'session',
         e->>'visit', e->>'page', e->>'type', e->>'target', e->>'area',
         (e->>'x')::smallint, (e->>'y')::smallint, NULLIF(e->'data', 'null'::jsonb)
  FROM jsonb_array_elements($1::jsonb) AS e`;

// Eén query die de hele samenvatting als JSON teruggeeft ($1 = dagen, $2 = station of null).
const SUMMARY_SQL = `WITH ev AS (
  SELECT * FROM kiosk_events
  WHERE ts >= now() - make_interval(days => $1::int) AND ($2::text IS NULL OR station = $2::text)
), stopped AS (
  SELECT station, session, max((data->>'elapsedMs')::numeric) AS ms
  FROM ev WHERE type = 'status' AND data->>'status' = 'stopped' AND session IS NOT NULL
  GROUP BY station, session
)
SELECT json_build_object(
  'totals', (SELECT json_build_object(
    'events', count(*),
    'sessions', count(DISTINCT session) FILTER (WHERE page = 'files'),
    'visits', count(DISTINCT visit),
    'taps', count(*) FILTER (WHERE type = 'tap'),
    'deadTaps', count(*) FILTER (WHERE type = 'tap' AND data->>'dead' = 'true'),
    'disabledTaps', count(*) FILTER (WHERE type = 'tap' AND data->>'disabled' = 'true'),
    'rageTaps', count(*) FILTER (WHERE type = 'rage_tap'),
    'jsErrors', count(*) FILTER (WHERE type = 'js_error'),
    'apiErrors', count(*) FILTER (WHERE type = 'api_error'),
    'idlePauses', count(*) FILTER (WHERE type = 'status' AND data->>'status' = 'paused' AND data->>'pausedBy' = 'idle'),
    'uploadsOk', count(*) FILTER (WHERE type = 'milestone' AND target = 'upload_ok'),
    'uploadsFailed', count(*) FILTER (WHERE type = 'milestone' AND target = 'upload_failed'),
    'avgSecondsToFirstFile', round(avg((data->>'ms')::numeric) FILTER (WHERE type = 'milestone' AND target = 'files_received') / 1000, 0),
    'avgSessionMinutes', (SELECT round(avg(ms) / 60000, 1) FROM stopped)
  ) FROM ev),
  'funnel', (SELECT json_agg(json_build_object('step', s.step, 'sessions',
      (SELECT count(DISTINCT session) FROM ev WHERE type = 'milestone' AND target = s.step AND session IS NOT NULL)) ORDER BY s.ord)
    FROM unnest(ARRAY['files_received', 'preview', 'print', 'done']) WITH ORDINALITY AS s(step, ord)),
  'stations', (SELECT coalesce(json_agg(r ORDER BY r.station), '[]'::json) FROM (
    SELECT ev.station,
      count(DISTINCT ev.session) FILTER (WHERE ev.page = 'files') AS sessions,
      count(*) FILTER (WHERE ev.type = 'tap') AS taps,
      count(*) FILTER (WHERE ev.type = 'tap' AND ev.data->>'dead' = 'true') AS "deadTaps",
      count(*) FILTER (WHERE ev.type = 'rage_tap') AS "rageTaps",
      count(*) FILTER (WHERE ev.type IN ('js_error', 'api_error')) AS errors,
      (SELECT round(avg(ms) / 60000, 1) FROM stopped WHERE stopped.station = ev.station) AS "avgSessionMinutes"
    FROM ev GROUP BY ev.station) r),
  'topTargets', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT target, area, count(*) AS taps FROM ev
    WHERE type = 'tap' AND data->>'dead' IS DISTINCT FROM 'true'
    GROUP BY target, area ORDER BY taps DESC LIMIT 15) r),
  'deadSpots', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT area, target, count(*) AS taps, round(avg(x)) AS x, round(avg(y)) AS y FROM ev
    WHERE type = 'tap' AND data->>'dead' = 'true'
    GROUP BY area, target ORDER BY taps DESC LIMIT 10) r),
  'rageSpots', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT target, area, count(*) AS times FROM ev WHERE type = 'rage_tap'
    GROUP BY target, area ORDER BY times DESC LIMIT 10) r),
  'disabledTaps', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT target, area, count(*) AS taps FROM ev WHERE type = 'tap' AND data->>'disabled' = 'true'
    GROUP BY target, area ORDER BY taps DESC LIMIT 10) r),
  'modals', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT target AS modal,
      count(*) FILTER (WHERE data->>'open' = 'true') AS opens,
      round(avg((data->>'ms')::numeric) FILTER (WHERE data->>'open' = 'false') / 1000, 0) AS "avgSeconds"
    FROM ev WHERE type = 'modal' GROUP BY target ORDER BY opens DESC LIMIT 10) r),
  'errors', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT type, CASE WHEN type = 'js_error' THEN concat_ws(' @ ', data->>'message', target) ELSE target END AS what, data->>'status' AS status, count(*) AS times FROM ev
    WHERE type IN ('js_error', 'api_error')
    GROUP BY 1, 2, 3 ORDER BY times DESC LIMIT 10) r),
  'languages', (SELECT coalesce(json_agg(r), '[]'::json) FROM (
    SELECT target AS lang, count(*) AS times FROM ev WHERE type = 'language' GROUP BY target ORDER BY times DESC) r),
  'sessionsByHour', (SELECT coalesce(json_agg(r ORDER BY r.hour), '[]'::json) FROM (
    SELECT extract(hour FROM ts AT TIME ZONE 'Europe/Amsterdam')::int AS hour, count(DISTINCT session) AS sessions
    FROM ev WHERE page = 'files' AND session IS NOT NULL GROUP BY 1) r)
) AS summary`;

// ---------------------------------------------------------------------------
module.exports = function setupAnalytics(app, deps) {
  const { express, stationSetting, accessForKey } = deps;
  const dbUrl = process.env.ANALYTICS_DATABASE_URL || '';
  const sql = dbUrl ? createNeonClient(dbUrl) : null;
  const fileStore = path.join('uploads', '.analytics-events.jsonl');
  const flushMinutes = Number.parseFloat(process.env.ANALYTICS_FLUSH_MINUTES) || (sql ? 15 : 1);
  const retentionDays = Number.parseInt(process.env.ANALYTICS_RETENTION_DAYS, 10) || 90;
  const apiKey = process.env.ANALYTICS_API_KEY || '';

  let buffer = [];
  let dropped = 0;
  let flushing = null;
  let schemaReady = false;
  let lastCleanup = 0;
  let lastError = null;
  let lastFlushAt = null;

  function enabled(folder) {
    const settings = stationSetting(folder);
    return !!(settings && settings.analytics);
  }

  function authorized(req) {
    const key = String(req.get('x-access-key') || req.query.key || '');
    if (!key) return false;
    if (apiKey && sameSecret(key, apiKey)) return true;
    const access = accessForKey(key);
    return !!(access && access.role === 'owner');
  }

  async function ensureSchema() {
    if (schemaReady) return;
    for (const statement of SCHEMA) await sql(statement);
    schemaReady = true;
  }

  async function writeBatch(batch) {
    if (!sql) {
      fs.mkdirSync(path.dirname(fileStore), { recursive: true });
      try {
        if (fs.existsSync(fileStore) && fs.statSync(fileStore).size > 20 * 1024 * 1024) {
          fs.renameSync(fileStore, fileStore + '.old');
        }
      } catch (error) { /* rotatie mislukt: gewoon doorschrijven */ }
      fs.appendFileSync(fileStore, batch.map((event) => JSON.stringify(event)).join('\n') + '\n');
      return;
    }
    await ensureSchema();
    for (let i = 0; i < batch.length; i += INSERT_CHUNK) {
      await sql(INSERT_SQL, [JSON.stringify(batch.slice(i, i + INSERT_CHUNK))]);
    }
    if (Date.now() - lastCleanup > DAY_MS) {
      lastCleanup = Date.now();
      await sql('DELETE FROM kiosk_events WHERE ts < now() - make_interval(days => $1::int)', [retentionDays]);
    }
  }

  async function flush() {
    if (flushing) return flushing;
    if (!buffer.length) return null;
    const batch = buffer;
    buffer = [];
    flushing = (async () => {
      try {
        await writeBatch(batch);
        lastError = null;
        lastFlushAt = Date.now();
      } catch (error) {
        lastError = error.message;
        console.warn('Analyse-events konden niet opgeslagen worden:', error.message);
        // Terugzetten voor de volgende poging (binnen de limiet).
        buffer = batch.concat(buffer);
        if (buffer.length > MAX_BUFFER) {
          dropped += buffer.length - MAX_BUFFER;
          buffer = buffer.slice(buffer.length - MAX_BUFFER);
        }
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  setInterval(flush, flushMinutes * 60 * 1000).unref();

  // Bij een deploy of herstart stuurt Render SIGTERM: eerst nog wegschrijven.
  let stopping = false;
  function onStop(signal) {
    if (stopping) return;
    stopping = true;
    const done = () => process.exit(signal === 'SIGINT' ? 130 : 0);
    const timeout = setTimeout(done, 8000);
    Promise.resolve(flush()).catch(() => {}).finally(() => { clearTimeout(timeout); done(); });
  }
  process.once('SIGTERM', () => onStop('SIGTERM'));
  process.once('SIGINT', () => onStop('SIGINT'));

  // Mag dit station meten? (de kiosk vraagt dit één keer bij het laden)
  app.get('/analytics/config/:folder', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ enabled: enabled(req.params.folder) });
  });

  const parseEvents = express.json({ limit: '256kb', type: ['application/json', 'text/plain'] });
  app.post('/analytics/events/:folder', parseEvents, (req, res) => {
    const folder = req.params.folder;
    if (!enabled(folder)) return res.status(204).end();
    const list = Array.isArray(req.body && req.body.events) ? req.body.events.slice(0, MAX_EVENTS_PER_REQUEST) : [];
    const location = stationSetting(folder).location || null;
    const now = Date.now();
    let accepted = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || !EVENT_TYPES.has(raw.type)) continue;
      const t = Number(raw.t);
      const session = clip(raw.session, 20);
      buffer.push({
        t: Number.isFinite(t) && Math.abs(now - t) < DAY_MS ? Math.round(t) : now,
        station: folder,
        location,
        session: session ? folder + ':' + session : null,
        visit: clip(raw.visit, 40),
        page: clip(raw.page, 20),
        type: raw.type,
        target: clip(raw.target, 80),
        area: clip(raw.area, 60),
        x: percent(raw.x),
        y: percent(raw.y),
        data: cleanData(raw.data)
      });
      accepted += 1;
    }
    if (buffer.length > MAX_BUFFER) {
      dropped += buffer.length - MAX_BUFFER;
      buffer = buffer.slice(buffer.length - MAX_BUFFER);
    }
    return res.status(204).set('X-Accepted', String(accepted)).end();
  });

  // Samenvatting voor het weekrapport (n8n / Notion / Telegram).
  app.get('/analytics/summary', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!authorized(req)) return res.status(401).json({ error: 'Sleutel ontbreekt of klopt niet (header x-access-key).' });
    const days = Math.max(1, Math.min(365, Number.parseInt(req.query.days, 10) || 7));
    const station = req.query.station ? String(req.query.station) : null;
    if (station && !stationSetting(station)) return res.status(404).json({ error: 'Onbekend station.' });
    const meta = { days, station, storage: sql ? 'neon' : 'file', generatedAt: new Date().toISOString() };
    try {
      await flush();
      if (!sql) {
        let events = [];
        try {
          events = fs.readFileSync(fileStore, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
        } catch (error) { /* nog geen bestand */ }
        const since = Date.now() - days * DAY_MS;
        events = events.filter((event) => event.t >= since && (!station || event.station === station));
        return res.json({ ...meta, note: 'Zonder ANALYTICS_DATABASE_URL is er alleen een ruwe lijst (laatste 200 events).', count: events.length, recent: events.slice(-200) });
      }
      await ensureSchema();
      const rows = await sql(SUMMARY_SQL, [days, station]);
      let summary = rows[0] && rows[0].summary;
      if (typeof summary === 'string') summary = JSON.parse(summary);
      return res.json({ ...meta, ...summary });
    } catch (error) {
      console.warn('Analyse-samenvatting mislukt:', error.message);
      return res.status(502).json({ ...meta, error: 'Samenvatting kon niet gemaakt worden.', detail: error.message });
    }
  });

  // Gezondheid van de analyse (voor de Telegram-bot of een snelle controle).
  app.get('/analytics/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!authorized(req)) return res.status(401).json({ error: 'Sleutel ontbreekt of klopt niet.' });
    res.json({
      storage: sql ? 'neon' : 'file',
      buffered: buffer.length,
      dropped,
      flushMinutes,
      retentionDays,
      lastFlushAt: lastFlushAt ? new Date(lastFlushAt).toISOString() : null,
      lastError
    });
  });

  return { flush };
};

module.exports.createNeonClient = createNeonClient;
