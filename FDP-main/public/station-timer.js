// Tijd en kosten rechtsonder op het kioskscherm.
// Wordt zichtbaar zodra de backoffice deze computer vrijgeeft.
// Gebruik: zet window.FDPFilesPageConfig.folderName en laad dit script.
(function () {
  const config = window.FDPFilesPageConfig || {};
  const folder = config.folderName;
  if (!folder) return;

  const pollMs = 3000;
  const texts = {
    nl: {
      label: 'Gebruikstijd',
      cost: 'Kosten',
      next: 'Volgende {price} over',
      endedTitle: 'Sessie beëindigd',
      endedText: 'Betaal bij de balie',
      total: 'Totaal',
      paused: 'Gepauzeerd',
      pausedText: 'De tijd staat stil',
      freeLabel: 'Vrije sessie',
      freeCost: 'Vrij',
      freeText: 'Geen tijdslimiet',
      freeScope: 'Computergebruik zonder kosten · printen wordt apart gerekend',
      freeEndedText: 'Vraag een medewerker om opnieuw te beginnen',
      scope: 'Opstartkosten + computergebruik · excl. printen',
      scopePrints: 'Opstartkosten + computergebruik + printjes',
      prints: '{n} printjes',
      print1: '1 printje',
      freeScopePrints: 'Computergebruik zonder kosten · printjes worden gerekend',
      computerUse: 'Computergebruik',
      startFee: 'Opstartkosten (eerste {min} min)',
      extraTime: 'Extra tijd · {min} min',
      freeUse: 'Vrije sessie',
      printing: 'Printen',
      noPrints: 'Nog geen printjes',
      each: 'à',
      printFree: 'Vrij',
      types: { bwA4: 'Zwart-wit A4', bwA3: 'Zwart-wit A3', colorA4: 'Kleur A4', colorA3: 'Kleur A3' }
    },
    en: {
      label: 'Time used',
      cost: 'Cost',
      next: 'Next {price} in',
      endedTitle: 'Session ended',
      endedText: 'Please pay at the counter',
      total: 'Total',
      paused: 'Paused',
      pausedText: 'The clock is stopped',
      freeLabel: 'Free session',
      freeCost: 'Free',
      freeText: 'No time limit',
      freeScope: 'Computer use free of charge · printing is charged separately',
      freeEndedText: 'Ask a staff member to start again',
      scope: 'Start-up fee + computer use · excl. printing',
      scopePrints: 'Start-up fee + computer use + prints',
      prints: '{n} prints',
      print1: '1 print',
      freeScopePrints: 'Computer use free of charge · prints are charged',
      computerUse: 'Computer use',
      startFee: 'Start-up fee (first {min} min)',
      extraTime: 'Extra time · {min} min',
      freeUse: 'Free session',
      printing: 'Printing',
      noPrints: 'No prints yet',
      each: '@',
      printFree: 'Free',
      types: { bwA4: 'Black & white A4', bwA3: 'Black & white A3', colorA4: 'Colour A4', colorA3: 'Colour A3' }
    }
  };

  let station = { status: 'idle' };
  let loaded = false; // true after the first answer from the server
  let clockOffset = 0;

  function lang() {
    try {
      return localStorage.getItem('fdp-lang') === 'en' ? 'en' : 'nl';
    } catch (error) {
      return 'nl';
    }
  }

  function t(key) {
    return texts[lang()][key];
  }

  function euro(cents) {
    const value = (cents / 100).toFixed(2);
    return '€' + (lang() === 'nl' ? value.replace('.', ',') : value);
  }

  function duration(ms) {
    const total = Math.floor(Math.max(0, ms) / 1000);
    const h = Math.floor(total / 3600);
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return (h > 0 ? h + ':' : '') + m + ':' + s;
  }

  function pricingFor(elapsedMs) {
    const p = station.pricing;
    const baseMs = p.baseMinutes * 60000;
    const stepMs = p.stepMinutes * 60000;
    const extra = elapsedMs > baseMs ? Math.ceil((elapsedMs - baseMs) / stepMs) : 0;
    const paidUntilMs = baseMs + extra * stepMs;
    return {
      costCents: p.baseCents + extra * p.stepCents,
      baseCents: p.baseCents,
      extraCents: extra * p.stepCents,
      extraMinutes: extra * p.stepMinutes,
      msUntilNext: Math.max(0, paidUntilMs - elapsedMs)
    };
  }

  const style = document.createElement('style');
  style.textContent = [
    '.fdp-station-timer{position:fixed;right:1.25rem;bottom:1.25rem;z-index:9000;min-width:15rem;border-radius:1.25rem;',
    'background:rgba(24,24,27,.94);color:#fff;padding:1rem 1.25rem;box-shadow:0 20px 50px rgba(0,0,0,.35);',
    'font-family:Manrope,system-ui,sans-serif;font-variant-numeric:tabular-nums;border:1px solid rgba(255,255,255,.12)}',
    '.fdp-station-timer[hidden]{display:none}',
    '.fdp-station-timer__row{display:flex;align-items:flex-end;justify-content:space-between;gap:1.5rem}',
    '.fdp-station-timer__label{margin:0;font-size:.7rem;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.65)}',
    '.fdp-station-timer__time{margin:.15rem 0 0;font-size:2.25rem;font-weight:800;line-height:1}',
    '.fdp-station-timer__cost{margin:.15rem 0 0;font-size:2.25rem;font-weight:800;line-height:1;color:#fca5a5;text-align:right}',
    '.fdp-station-timer__next{margin:.65rem 0 0;font-size:.8rem;font-weight:600;color:rgba(255,255,255,.7)}',
    '.fdp-station-timer__scope{margin:.35rem 0 0;padding-top:.4rem;border-top:1px solid rgba(255,255,255,.18);font-size:.72rem;font-weight:700;color:rgba(255,255,255,.75)}',
    '.fdp-station-timer--ended{background:rgba(185,28,28,.96)}',
    '.fdp-station-timer--ended .fdp-station-timer__cost{color:#fff}',
    '.fdp-station-timer--paused{background:rgba(180,83,9,.95)}',
    '.fdp-station-timer--free{background:rgba(30,64,175,.95)}',
    '.fdp-station-timer--free .fdp-station-timer__cost{color:#bfdbfe}',
    '.fdp-station-timer--paused .fdp-station-timer__cost{color:#fff}',
    '.fdp-station-timer__prints{display:flex;justify-content:space-between;gap:1rem;margin:.55rem 0 0;padding:.4rem .6rem;border-radius:.6rem;background:rgba(255,255,255,.1);font-size:.85rem;font-weight:800}',
    '.fdp-station-timer__prints[hidden]{display:none}',
    '.fdp-station-timer__prints.is-bump{animation:fdpPrintBump .6s ease}',
    '@keyframes fdpPrintBump{0%{background:rgba(52,211,153,.6);transform:scale(1.04)}100%{background:rgba(255,255,255,.1);transform:none}}',
    '.fdp-station-timer--bill{min-width:20rem;max-width:24rem}',
    '.fdp-bill{margin:.75rem 0 0;font-size:.82rem}',
    '.fdp-bill__group{padding:.45rem .6rem;border-radius:.7rem;background:rgba(255,255,255,.08)}',
    '.fdp-bill__group+.fdp-bill__group{margin-top:.4rem}',
    '.fdp-bill__head{display:flex;justify-content:space-between;gap:1rem;font-weight:800;font-size:.95rem}',
    '.fdp-bill__head span:first-child{display:flex;align-items:center;gap:.4rem}',
    '.fdp-bill__line{display:flex;justify-content:space-between;gap:1rem;margin-top:.15rem;font-weight:600;color:rgba(255,255,255,.75)}',
    '.fdp-bill__line--tier{margin-top:0;padding-left:.9rem;font-size:.74rem;color:rgba(255,255,255,.55)}',
    '.fdp-bill__group.is-bump{animation:fdpPrintBump .6s ease}',
    '.fdp-station-timer__dot{display:inline-block;width:.5rem;height:.5rem;border-radius:999px;background:#34d399;margin-right:.4rem;',
    'animation:fdpTimerPulse 1.6s ease-in-out infinite}',
    '@keyframes fdpTimerPulse{0%,100%{opacity:1}50%{opacity:.3}}'
  ].join('');
  document.head.appendChild(style);

  const box = document.createElement('div');
  box.className = 'fdp-station-timer';
  box.hidden = true;
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'off');
  document.body.appendChild(box);

  // Printjes (alleen stations waar de printer wordt uitgelezen).
  function printInfo() {
    return station && station.printCounting && station.prints ? station.prints : null;
  }

  function printsText(p) {
    return p.pages === 1 ? t('print1') : t('prints').replace('{n}', p.pages);
  }

  function printsRow(p) {
    return '<p class="fdp-station-timer__prints" data-part="prints"' + (p ? '' : ' hidden') + '><span>&#128424; <span data-part="prints-n">' + (p ? printsText(p) : '') + '</span></span><span data-part="prints-c">' + (p ? euro(p.cents) : '') + '</span></p>';
  }

  function scopeText(free) {
    const counting = station && station.printCounting;
    if (free) return counting ? t('freeScopePrints') : t('freeScope');
    return counting ? t('scopePrints') : t('scope');
  }

  let lastPages = null;

  // Uitsplitsing voor stations die printjes tellen: computergebruik en printen
  // apart, met daarboven het totaal. Zo ziet de klant waar het bedrag uit bestaat.
  function billParts(elapsed) {
    const free = !!station.free;
    const time = free ? { costCents: 0, baseCents: 0, extraCents: 0, extraMinutes: 0, msUntilNext: 0 } : pricingFor(elapsed);
    const prints = printInfo() || { pages: 0, cents: 0, lines: [] };
    return { free, time, prints, total: time.costCents + prints.cents };
  }

  function billHtml(parts) {
    const p = station.pricing;
    const computer = parts.free
      ? '<div class="fdp-bill__line"><span>' + t('freeUse') + '</span><span>' + euro(0) + '</span></div>'
      : '<div class="fdp-bill__line"><span>' + t('startFee').replace('{min}', p.baseMinutes) + '</span><span>' + euro(parts.time.baseCents) + '</span></div>'
        + (parts.time.extraMinutes ? '<div class="fdp-bill__line"><span>' + t('extraTime').replace('{min}', parts.time.extraMinutes) + '</span><span>' + euro(parts.time.extraCents) + '</span></div>' : '');
    const printsFree = parts.prints.pages > 0 && parts.prints.cents === 0;
    const lines = (parts.prints.lines || []).map(function (line) {
      const label = t('types')[line.type] || line.label;
      const parts = line.parts && line.parts.length ? line.parts : [{ count: line.count, unitCents: line.unitCents }];
      const each = function (x) { return t('each') + ' ' + euro(x.unitCents); };
      if (parts.length === 1) {
        return '<div class="fdp-bill__line"><span>' + line.count + '× ' + label + ' ' + each(parts[0]) + '</span><span>'
          + (printsFree ? t('printFree') : euro(line.cents)) + '</span></div>';
      }
      // Staffel: eerst het totaal van deze soort, daaronder de schijven.
      return '<div class="fdp-bill__line"><span>' + line.count + '× ' + label + '</span><span>' + (printsFree ? t('printFree') : euro(line.cents)) + '</span></div>'
        + parts.map(function (x) { return '<div class="fdp-bill__line fdp-bill__line--tier"><span>' + x.count + ' ' + each(x) + '</span><span>' + euro(x.count * x.unitCents) + '</span></div>'; }).join('');
    }).join('') || '<div class="fdp-bill__line"><span>' + t('noPrints') + '</span><span></span></div>';
    return '<div class="fdp-bill">'
      + '<div class="fdp-bill__group"><div class="fdp-bill__head"><span>&#128421; ' + t('computerUse') + '</span><span>' + euro(parts.time.costCents) + '</span></div>' + computer + '</div>'
      + '<div class="fdp-bill__group" data-part="print-group"><div class="fdp-bill__head"><span>&#128424; ' + t('printing') + ' · '
      + (parts.prints.pages ? printsText(parts.prints) : '0') + '</span><span>' + euro(parts.prints.cents) + '</span></div>' + lines + '</div>'
      + '</div>';
  }

  function renderBill(elapsed) {
    const parts = billParts(elapsed);
    const status = station.status;
    const paused = status === 'paused';
    const ended = status === 'stopped';
    let label = '<span class="fdp-station-timer__dot"></span>' + (parts.free ? t('freeLabel') : t('label'));
    if (paused) label = '&#10073;&#10073; ' + t('paused');
    if (ended) label = t('endedTitle');
    let footer = '';
    if (ended) footer = '<p class="fdp-station-timer__next" style="color:#fff">' + (parts.free && !parts.total ? t('freeEndedText') : t('endedText')) + '</p>';
    else if (paused) footer = '<p class="fdp-station-timer__next">' + t('pausedText') + '</p>';
    else if (parts.free) footer = '<p class="fdp-station-timer__next">' + t('freeText') + '</p>';
    else footer = '<p class="fdp-station-timer__next">' + t('next').replace('{price}', euro(station.pricing.stepCents)) + ' ' + duration(parts.time.msUntilNext) + '</p>';

    box.dataset.layout = 'bill';
    box.className = 'fdp-station-timer fdp-station-timer--bill' + (ended ? ' fdp-station-timer--ended' : '') + (paused ? ' fdp-station-timer--paused' : '') + (parts.free && !ended ? ' fdp-station-timer--free' : '');
    box.innerHTML = '<div class="fdp-station-timer__row">'
      + '<div><p class="fdp-station-timer__label">' + label + '</p>'
      + '<p class="fdp-station-timer__time">' + duration(elapsed) + '</p></div>'
      + '<div><p class="fdp-station-timer__label" style="text-align:right">' + t('total') + '</p>'
      + '<p class="fdp-station-timer__cost">' + euro(parts.total) + '</p></div>'
      + '</div>'
      + billHtml(parts)
      + footer;
    if (lastPages !== null && parts.prints.pages > lastPages) {
      const group = box.querySelector('[data-part="print-group"]');
      if (group) group.classList.add('is-bump');
    }
    lastPages = parts.prints.pages;
  }

  function render() {
    if (station.status !== 'active' && station.status !== 'paused' && station.status !== 'stopped') {
      box.dataset.layout = '';
      box.hidden = true;
      return;
    }

    box.hidden = false;

    if (station.printCounting) {
      const running = station.status === 'active';
      renderBill(station.elapsedMs + (running ? Math.max(0, Date.now() + clockOffset - station.serverNow) : 0));
      return;
    }

    if (station.status === 'stopped') {
      box.dataset.layout = 'stopped';
      box.className = 'fdp-station-timer fdp-station-timer--ended';
      box.innerHTML = '<div class="fdp-station-timer__row">'
        + '<div><p class="fdp-station-timer__label">' + t('endedTitle') + '</p>'
        + '<p class="fdp-station-timer__time">' + duration(station.elapsedMs) + '</p></div>'
        + '<div><p class="fdp-station-timer__label" style="text-align:right">' + t('total') + '</p>'
        + '<p class="fdp-station-timer__cost">' + (station.free && !station.costCents ? t('freeCost') : euro(station.costCents)) + '</p></div>'
        + '</div>'
        + (printInfo() && printInfo().pages ? printsRow(printInfo()) : '')
        + '<p class="fdp-station-timer__next" style="color:#fff">' + (station.free ? t('freeEndedText') : t('endedText')) + '</p>'
        + '<p class="fdp-station-timer__scope">' + scopeText(station.free) + '</p>';
      return;
    }

    // Server sends the paid time at serverNow; while active we add the time since.
    const paused = station.status === 'paused';
    const elapsed = station.elapsedMs + (paused ? 0 : Math.max(0, Date.now() + clockOffset - station.serverNow));
    const price = pricingFor(elapsed);
    const free = !!station.free;
    const layoutKey = station.status + '-' + lang() + (free ? '-free' : '');

    if (box.dataset.layout !== layoutKey) {
      box.dataset.layout = layoutKey;
      box.className = 'fdp-station-timer' + (paused ? ' fdp-station-timer--paused' : '') + (free ? ' fdp-station-timer--free' : '');
      box.innerHTML = '<div class="fdp-station-timer__row">'
        + '<div><p class="fdp-station-timer__label">' + (paused ? '&#10073;&#10073; ' + t('paused') : '<span class="fdp-station-timer__dot"></span>' + (free ? t('freeLabel') : t('label'))) + '</p>'
        + '<p class="fdp-station-timer__time" data-part="time"></p></div>'
        + '<div><p class="fdp-station-timer__label" style="text-align:right">' + t('cost') + '</p>'
        + '<p class="fdp-station-timer__cost" data-part="cost"></p></div>'
        + '</div>'
        + (paused
          ? '<p class="fdp-station-timer__next">' + t('pausedText') + '<span data-part="next" hidden></span></p>'
          : (free
            ? '<p class="fdp-station-timer__next">' + t('freeText') + '<span data-part="next" hidden></span></p>'
            : '<p class="fdp-station-timer__next">' + t('next').replace('{price}', euro(station.pricing.stepCents)) + ' <span data-part="next"></span></p>'))
        + (station.printCounting ? printsRow(printInfo()) : '')
        + '<p class="fdp-station-timer__scope">' + scopeText(free) + '</p>';
    }

    box.querySelector('[data-part="time"]').textContent = duration(elapsed);
    const prints = printInfo();
    const printCents = prints ? prints.cents : 0;
    box.querySelector('[data-part="cost"]').textContent = free ? (printCents ? euro(printCents) : t('freeCost')) : euro(price.costCents + printCents);
    const row = box.querySelector('[data-part="prints"]');
    if (row) {
      row.hidden = !prints || !prints.pages;
      if (prints) {
        row.querySelector('[data-part="prints-n"]').textContent = printsText(prints);
        row.querySelector('[data-part="prints-c"]').textContent = euro(prints.cents);
        if (lastPages !== null && prints.pages > lastPages) {
          row.classList.remove('is-bump'); void row.offsetWidth; row.classList.add('is-bump');
        }
        lastPages = prints.pages;
      }
    }
    box.querySelector('[data-part="next"]').textContent = duration(price.msUntilNext);
  }

  async function poll() {
    try {
      const response = await fetch('/station/status/' + encodeURIComponent(folder), { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      clockOffset = data.serverNow - Date.now();
      const changed = !loaded || data.status !== station.status || data.startedAt !== station.startedAt;
      station = data;
      loaded = true;
      render();
      if (changed) {
        window.dispatchEvent(new CustomEvent('fdp-station-status', { detail: { status: data.status } }));
      }
    } catch (error) {
      // Netwerkfout: laat de laatst bekende stand staan.
    }
  }

  window.FDPStationTimer = {
    getStatus: function () { return loaded ? station.status : null; },
    getStation: function () { return loaded ? station : null; },
    // Betaalde tijd op dit moment (ms), ook tussen twee serverantwoorden in.
    getElapsedMs: function () {
      if (!loaded || !station || typeof station.elapsedMs !== 'number') return 0;
      if (station.status !== 'active') return station.elapsedMs;
      return station.elapsedMs + Math.max(0, Date.now() + clockOffset - station.serverNow);
    },
    getBox: function () { return box; },
    refresh: function () { return poll(); }
  };

  poll();
  setInterval(poll, pollMs);
  setInterval(render, 1000);
})();
