// Kiosk-analyse: anoniem bijhouden waar klanten op tikken en waar ze vastlopen.
// Alleen actief als de server voor dit station "analytics": true heeft (stations.json).
//
// Wat we meten:
//  - tikken op knoppen (welke knop, waar op het scherm in procenten)
//  - "dode" tikken: tikken naast een knop (klant denkt dat iets een knop is)
//  - tikken op een uitgeschakelde knop
//  - snel herhaald tikken op dezelfde plek (frustratie: iets reageert niet)
//  - bereikte stappen: bestand binnen, voorbeeld, printen, klaar
//  - geopende vensters en hoe lang ze open staan, taalkeuze
//  - fouten in de pagina en mislukte serververzoeken
// Wat we NIET meten: bestandsnamen, bestandsinhoud, ingetypte tekst.
//
// Laden als LAATSTE script (na station-timer.js). Werkt ook op de uploadpagina
// voor de telefoon: zet daar window.FDPAnalyticsConfig = { folder, page: 'upload' }.
(function () {
  const cfg = window.FDPAnalyticsConfig || {};
  const pageCfg = window.FDPFilesPageConfig || {};
  const folder = cfg.folder || pageCfg.folderName;
  const page = cfg.page || 'files';
  if (!folder || !window.fetch || window.__fdpAnalytics) return;

  const ENDPOINT = '/analytics/events/' + encodeURIComponent(folder);
  const SEND_EVERY_MS = 30 * 1000;
  const MAX_QUEUE = 600;
  const TAP_MOVE_PX = 14;
  const LONG_PRESS_MS = 800;
  const RAGE_COUNT = 3;
  const RAGE_WINDOW_MS = 1200;
  const RAGE_RADIUS_PX = 40;
  const INTERACTIVE = 'button, a[href], input, select, textarea, label, summary, [role="button"], [role="tab"], [role="link"], [role="option"], [onclick], [data-analytics]';
  const FILE_EXT = /[^\s/\\'"]+\.(pdf|docx?|odt|rtf|txt|jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif|xlsx?|pptx?|zip)\b/gi;

  let enabled = null; // null = nog onbekend: alvast verzamelen, pas versturen na akkoord
  let queue = [];
  let sending = false;
  const visit = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  // ------------------------------------------------------------------ hulpjes
  function station() {
    const timer = window.FDPStationTimer;
    return timer && timer.getStation ? timer.getStation() : null;
  }
  function sessionKey() {
    const st = station();
    return st && st.startedAt && st.status && st.status !== 'idle' && st.status !== 'disabled' ? String(st.startedAt) : null;
  }
  // Betaalde sessietijd tot nu (ms), zoals de timer die ook toont.
  function msSinceSessionStart() {
    const timer = window.FDPStationTimer;
    if (!sessionKey() || !timer || !timer.getElapsedMs) return null;
    return Math.round(timer.getElapsedMs());
  }
  function scrub(text, el, max) {
    let out = String(text || '').replace(/\s+/g, ' ').trim();
    const row = el && el.closest ? el.closest('[data-file-name]') : null;
    const fileName = row && row.getAttribute('data-file-name');
    if (fileName) out = out.split(fileName).join('[bestand]');
    out = out.replace(FILE_EXT, '[bestand]')
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]')
      .replace(/\d{5,}/g, '#');
    return out.slice(0, max || 40);
  }
  function route(url) {
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return null;
      const parts = u.pathname.split('/');
      let afterStation = false;
      return parts.map(function (part) {
        if (!part) return part;
        if (part === folder) { afterStation = true; return ':station'; }
        if (afterStation) return ':file';
        return part.indexOf(folder) > -1 ? part.replace(folder, ':station') : part;
      }).join('/');
    } catch (error) {
      return null;
    }
  }
  function onclickName(el) {
    const code = el.getAttribute && el.getAttribute('onclick');
    const match = code && code.match(/([A-Za-z_$][\w$]*)\s*\(/);
    return match ? match[1] : null;
  }
  function areaOf(el) {
    let node = el && el.parentElement;
    while (node && node !== document.body) {
      if (node.id) return node.id;
      if (node.getAttribute('role') === 'dialog' || node.getAttribute('aria-modal') === 'true') {
        return '.' + String(node.className || 'dialog').split(/\s+/)[0];
      }
      node = node.parentElement;
    }
    return null;
  }
  function describe(el) {
    if (!el || el.nodeType !== 1) return null;
    const tag = el.tagName.toLowerCase();
    const named = el.getAttribute('data-analytics') || (el.id ? '#' + el.id : null);
    if (named) return named;
    if (tag === 'a' && el.getAttribute('href')) {
      const r = route(el.getAttribute('href'));
      if (r) return 'a:' + r;
    }
    const fn = onclickName(el);
    if (fn) return tag + ':' + fn;
    if (tag === 'input') return 'input:' + (el.type || 'text');
    const label = el.getAttribute('aria-label') || el.getAttribute('title');
    if (label) return tag + ':' + scrub(label, el);
    const cls = String(el.className || '').split(/\s+/).find(function (c) { return /^(fdp|file|kiosk|preview|soft)-/.test(c); });
    const text = (tag === 'button' || tag === 'a' || tag === 'label' || el.getAttribute('role')) ? scrub(el.textContent, el) : '';
    return tag + (cls ? '.' + cls : '') + (text ? ':' + text : '');
  }
  function looksClickable(el) {
    let node = el;
    for (let i = 0; node && node !== document.body && i < 4; i += 1, node = node.parentElement) {
      try { if (getComputedStyle(node).cursor === 'pointer') return node; } catch (error) { return null; }
    }
    return null;
  }

  // ------------------------------------------------------------------ verzamelen en versturen
  function track(type, fields) {
    if (enabled === false) return;
    const event = Object.assign({ t: Date.now(), type: type, page: page, visit: visit, session: sessionKey() }, fields || {});
    queue.push(event);
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    if (queue.length >= 60) send();
  }

  async function send(useBeacon) {
    if (enabled !== true || sending || !queue.length) return;
    const batch = queue.splice(0, 200);
    const body = JSON.stringify({ events: batch });
    if (useBeacon && navigator.sendBeacon) {
      if (navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }))) return;
    }
    sending = true;
    try {
      const response = await originalFetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: body.length < 60000
      });
      if (!response.ok && response.status >= 500) throw new Error('server ' + response.status);
    } catch (error) {
      queue = batch.concat(queue).slice(-MAX_QUEUE); // later opnieuw proberen
    } finally {
      sending = false;
    }
  }

  const originalFetch = window.fetch.bind(window);

  // ------------------------------------------------------------------ stappen (milestones)
  const reached = {};
  function milestone(name, data) {
    const key = (sessionKey() || visit) + ':' + name;
    if (reached[key]) return;
    reached[key] = true;
    track('milestone', { target: name, data: data || null });
  }
  const MILESTONE_BY_ID = {
    'preview-print-btn': 'print',
    'print-all-files': 'print',
    'download-all-files': 'download',
    'open-edit-layout-modal': 'layout',
    'openPrijzenBtn': 'prices',
    'new-session-btn': 'new_session'
  };
  const MILESTONE_BY_FN = { startPrintFlow: 'print', showPreview: 'preview', deleteFile: 'delete' };
  function milestoneForTap(el) {
    if (el.id && MILESTONE_BY_ID[el.id]) return MILESTONE_BY_ID[el.id];
    const fn = onclickName(el);
    if (fn && MILESTONE_BY_FN[fn]) return MILESTONE_BY_FN[fn];
    if (el.classList && el.classList.contains('preview-trigger-icon')) return 'preview';
    const href = el.tagName === 'A' ? route(el.getAttribute('href') || '') : null;
    if (href && /download/.test(href)) return 'download';
    if (href && /render-pdf/.test(href)) return 'pdf';
    const text = String(el.textContent || '').trim().toLowerCase();
    if (/^(print|printen|afdrukken)\b/.test(text)) return 'print';
    if (/^(voorbeeld|preview|bekijk)\b/.test(text)) return 'preview';
    return null;
  }

  // ------------------------------------------------------------------ tikken
  let down = null;
  let recent = [];
  let lastRage = 0;

  document.addEventListener('pointerdown', function (e) {
    if (e.isPrimary === false) return;
    down = { x: e.clientX, y: e.clientY, t: Date.now(), target: e.target };
  }, { capture: true, passive: true });

  document.addEventListener('pointerup', function (e) {
    if (!down || e.isPrimary === false) return;
    const start = down;
    down = null;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_MOVE_PX) return; // scrollen/vegen
    const raw = start.target && start.target.nodeType === 1 ? start.target : (start.target && start.target.parentElement);
    if (!raw) return;
    const interactive = raw.closest(INTERACTIVE) || looksClickable(raw);
    const el = interactive || raw;
    const disabled = !!(interactive && (interactive.disabled || interactive.getAttribute('aria-disabled') === 'true'
      || /cursor-not-allowed/.test(interactive.className || '')));
    const data = {};
    if (!interactive) data.dead = true;
    if (disabled) data.disabled = true;
    if (Date.now() - start.t > LONG_PRESS_MS) data.long = true;
    if (e.pointerType) data.input = e.pointerType;
    const target = interactive ? describe(interactive) : raw.tagName.toLowerCase();
    const area = areaOf(el);
    track('tap', {
      target: target,
      area: area,
      x: start.x / Math.max(1, window.innerWidth) * 100,
      y: start.y / Math.max(1, window.innerHeight) * 100,
      data: data
    });
    if (interactive && !disabled) {
      const step = milestoneForTap(interactive);
      if (step) milestone(step, { ms: msSinceSessionStart() });
    }

    // Snel herhaald tikken op dezelfde plek
    const now = Date.now();
    recent = recent.filter(function (tap) { return now - tap.t < RAGE_WINDOW_MS; });
    recent.push({ t: now, x: start.x, y: start.y });
    const near = recent.filter(function (tap) { return Math.hypot(tap.x - start.x, tap.y - start.y) < RAGE_RADIUS_PX; });
    if (near.length >= RAGE_COUNT && now - lastRage > RAGE_WINDOW_MS) {
      lastRage = now;
      recent = [];
      track('rage_tap', { target: target, area: area, x: start.x / Math.max(1, window.innerWidth) * 100, y: start.y / Math.max(1, window.innerHeight) * 100, data: { taps: near.length, dead: !interactive } });
    }
  }, { capture: true, passive: true });

  // Bestanden kiezen (uploadpagina): alleen aantal en soorten, nooit namen
  document.addEventListener('change', function (e) {
    const input = e.target;
    if (!input || input.type !== 'file' || !input.files) return;
    const kinds = {};
    Array.prototype.forEach.call(input.files, function (file) {
      const ext = (String(file.name).split('.').pop() || '?').toLowerCase().slice(0, 6);
      kinds[ext] = (kinds[ext] || 0) + 1;
    });
    track('files_selected', { data: Object.assign({ count: input.files.length }, kinds) });
  }, true);

  // ------------------------------------------------------------------ bestanden binnen (kioskscherm)
  function watchFileList() {
    const list = document.getElementById('files-list');
    if (!list) return;
    let lastCount = -1;
    function check() {
      const count = list.querySelectorAll('[data-file-name]').length;
      if (count === lastCount) return;
      if (count > lastCount && lastCount >= 0) track('files', { data: { count: count, added: count - lastCount } });
      if (count > 0) milestone('files_received', { ms: msSinceSessionStart(), count: count });
      lastCount = count;
    }
    new MutationObserver(check).observe(list, { childList: true, subtree: true });
    check();
  }

  // ------------------------------------------------------------------ vensters (modals en dialogen)
  const openSince = new Map();
  function dialogName(node) {
    return node.id || String(node.className || 'dialog').split(/\s+/)[0];
  }
  function isDialog(node) {
    return node.nodeType === 1 && (node.classList.contains('modal') || node.getAttribute('role') === 'dialog' || node.getAttribute('aria-modal') === 'true');
  }
  function isOpen(node) {
    if (node.classList.contains('is-open')) return true;
    if (node.classList.contains('modal')) return node.getAttribute('aria-hidden') === 'false';
    return false;
  }
  function checkDialog(node) {
    if (!isDialog(node)) return;
    const open = isOpen(node);
    const was = openSince.has(node);
    if (open && !was) {
      openSince.set(node, Date.now());
      track('modal', { target: dialogName(node), data: { open: true } });
    } else if (!open && was) {
      const ms = Date.now() - openSince.get(node);
      openSince.delete(node);
      track('modal', { target: dialogName(node), data: { open: false, ms: ms } });
    }
  }
  new MutationObserver(function (mutations) {
    mutations.forEach(function (m) { if (m.type === 'attributes') checkDialog(m.target); });
  }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'aria-hidden'] });

  // ------------------------------------------------------------------ sessie, taal, fouten
  window.addEventListener('fdp-station-status', function () {
    const st = station();
    if (!st) return;
    const data = { status: st.status };
    if (st.pausedBy) data.pausedBy = st.pausedBy;
    if (st.stoppedBy) data.stoppedBy = st.stoppedBy;
    if (typeof st.elapsedMs === 'number') data.elapsedMs = st.elapsedMs;
    if (st.free) data.free = true;
    track('status', { target: st.status, data: data });
    if (st.status === 'stopped' && st.stoppedBy === 'customer') milestone('done', { ms: st.elapsedMs });
    if (st.status === 'paused' && st.pausedBy === 'idle') milestone('idle_paused');
  });

  window.addEventListener('fdp-kiosk-unlocked', function () { track('status', { target: 'unlocked' }); });
  window.addEventListener('fdp-language-chosen', function (e) {
    const lang = (e.detail && (e.detail.lang || e.detail.language)) || document.documentElement.lang || null;
    track('language', { target: lang ? String(lang).slice(0, 5) : null });
  });

  let errorCount = 0;
  window.addEventListener('error', function (e) {
    if (errorCount++ > 20) return;
    const src = e.filename ? String(e.filename).split('/').pop().split('?')[0] : null;
    track('js_error', { target: src, data: { message: scrub(e.message || 'Error', null, 120), line: e.lineno || 0 } });
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (errorCount++ > 20) return;
    const reason = e.reason && (e.reason.message || String(e.reason));
    track('js_error', { target: 'promise', data: { message: scrub(reason || 'rejection', null, 120) } });
  });

  // Mislukte verzoeken naar de eigen server (bijv. printen of omzetten naar PDF)
  const lastApiError = {};
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const r = route(url);
    const promise = originalFetch(input, init);
    if (!r || r.indexOf('/analytics/') === 0) return promise;
    return promise.then(function (response) {
      if (page === 'upload' && method === 'POST' && /^\/upload/.test(r)) {
        milestone(response.ok ? 'upload_ok' : 'upload_failed', { status: response.status });
        if (response.ok) delete reached[(sessionKey() || visit) + ':upload_ok'];
      }
      if (!response.ok) apiError(r, method, response.status);
      return response;
    }, function (error) {
      apiError(r, method, 0);
      throw error;
    });
  };
  function apiError(r, method, status) {
    const key = method + r + status;
    if (lastApiError[key] && Date.now() - lastApiError[key] < 60000) return; // niet elke poll opnieuw
    lastApiError[key] = Date.now();
    track('api_error', { target: method + ' ' + r, data: { status: status } });
  }

  // ------------------------------------------------------------------ starten
  window.__fdpAnalytics = { track: track, flush: function () { return send(); } };
  track('page_view', { data: { w: window.innerWidth, h: window.innerHeight, touch: navigator.maxTouchPoints || 0 } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchFileList);
  else watchFileList();

  originalFetch('/analytics/config/' + encodeURIComponent(folder), { cache: 'no-store' })
    .then(function (response) { return response.ok ? response.json() : { enabled: false }; })
    .then(function (json) {
      enabled = !!(json && json.enabled);
      if (!enabled) { queue = []; return; }
      send();
      setInterval(send, SEND_EVERY_MS);
    })
    .catch(function () { enabled = false; queue = []; });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') send(true);
  });
  window.addEventListener('pagehide', function () { send(true); });
})();
