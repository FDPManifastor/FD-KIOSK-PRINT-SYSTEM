(function () {
  const config = window.FDPFilesPageConfig;

  if (!config || !config.folderName || !config.uploadPath) {
    throw new Error('FDP files page config is missing.');
  }

  // Printen zonder nieuw venster.
  // Chrome draait op de kiosk in kioskmodus: een nieuw venster (window.open) wordt
  // dan schermvullend zonder knoppen en de klant kan niet meer terug naar de kiosk.
  // Daarom tonen we wat geprint wordt in een bevestigingsscherm op dezelfde pagina
  // (groot voorbeeld + Printen/Annuleren). Pas na "Printen" gaat de opdracht naar
  // de printer. De klant blijft altijd op de kioskpagina.
  //   source.url    -> een PDF/afbeelding (blob:-url of url van deze site)
  //   source.html   -> een complete HTML-pagina (opmaakvel, tekstbestand)
  //   source.revoke -> true als de blob:-url na afloop vrijgegeven mag worden
  // Bestandsvoorbeeld zonder de werkbalk van Chrome (printer, presenteren, downloaden):
  // die printer-knop print in kioskmodus direct, buiten "Controleer je print" om, en
  // "Presenteren" zet de PDF schermvullend zonder weg terug. Per station: safePreview.
  function safePreviewUrl(url) {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    if (!station || !station.safePreview || !url || url.indexOf('#') !== -1) return url;
    return url + '#toolbar=0&navpanes=0&view=FitH';
  }

  function printConfirmOn() {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    return !!(station && station.printConfirm);
  }

  // Zonder bevestigingsscherm: direct printen via een onzichtbaar iframe.
  function printSilently(source) {
    const previous = document.getElementById('fdp-print-frame');
    if (previous) previous.remove();

    const frame = document.createElement('iframe');
    frame.id = 'fdp-print-frame';
    frame.title = 'print';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    // Buiten beeld maar met normale afmetingen: de PDF-viewer van Chrome print
    // niets als het iframe 0 groot of display:none is.
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:1100px;border:0;opacity:0;pointer-events:none;';

    return new Promise(function (resolve) {
      let printed = false;
      frame.addEventListener('load', function () {
        if (printed) return;
        printed = true;
        setTimeout(function () {
          try {
            frame.contentWindow.focus();
            frame.contentWindow.print();
            window.dispatchEvent(new CustomEvent('fdp:printed'));
          } catch (error) {
            console.error('Print error:', error);
          }
          try { window.focus(); } catch (error) { /* negeer */ }
          resolve(true);
        }, source.html ? 250 : 800);
      });

      if (source.html) {
        frame.srcdoc = source.html;
      } else {
        frame.src = source.url;
      }
      document.body.appendChild(frame);

      setTimeout(function () {
        if (frame.isConnected) frame.remove();
        if (source.revoke && source.url) URL.revokeObjectURL(source.url);
      }, 120000);
    });
  }

  function printInFrame(source) {
    // Bevestigingsscherm alleen op stations met "printConfirm" in stations.json.
    if (!printConfirmOn()) return printSilently(source);
    // Direct printen via printmappen: eigen scherm met alle printinstellingen.
    if (hotFolderOn(source)) return printHotFolder(source);

    const en = typeof currentLanguage !== 'undefined' && currentLanguage === 'en';
    const text = en
      ? { title: 'Check your print', sub: 'This is what will be printed. Is it correct? Press Print.', print: 'Print', cancel: 'Cancel' }
      : { title: 'Controleer je print', sub: 'Zo wordt je bestand geprint. Klopt het? Druk dan op Printen.', print: 'Printen', cancel: 'Annuleren' };
    Object.assign(text, en
      ? { size: 'Size', original: 'Original', fit: 'Fit to ', busy: 'Adjusting…', failed: 'Could not adjust. The original is shown, 1 copy.', copies: 'Copies', fewer: 'Fewer', more: 'More' }
      : { size: 'Formaat', original: 'Origineel', fit: 'Passend op ', busy: 'Bezig met aanpassen…', failed: 'Aanpassen lukte niet. Je ziet het origineel, 1 exemplaar.', copies: 'Aantal', fewer: 'Minder', more: 'Meer' });

    // "Passend op A4/A3": alleen voor PDF's en op stations met "printFit".
    const timerApi = window.FDPStationTimer;
    const stationInfo = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    const fitPapers = !source.html && stationInfo && Array.isArray(stationInfo.printFit) ? stationInfo.printFit : [];
    // Aantal exemplaren: stations met "printCopies".
    const copiesOn = fitPapers.length > 0 && !!stationInfo.printCopies;

    const previous = document.getElementById('fdp-print-confirm');
    if (previous) previous.remove();

    if (!document.getElementById('fdp-print-confirm-style')) {
      const style = document.createElement('style');
      style.id = 'fdp-print-confirm-style';
      style.textContent = ''
        + '#fdp-print-confirm{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:2vh 2vw;font-family:inherit}'
        + '#fdp-print-confirm .fdp-pc__card{background:#fff;border-radius:20px;width:min(1100px,96vw);height:min(94vh,1400px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.35)}'
        + '#fdp-print-confirm .fdp-pc__head{padding:18px 24px 10px}'
        + '#fdp-print-confirm .fdp-pc__title{margin:0;font-size:1.6rem;font-weight:800;color:#18181b}'
        + '#fdp-print-confirm .fdp-pc__sub{margin:4px 0 0;font-size:1.05rem;color:#52525b}'
        + '#fdp-print-confirm .fdp-pc__frame{flex:1;margin:0 24px;border:1px solid #e4e4e7;border-radius:12px;background:#f4f4f5;width:auto;min-height:0}'
        + '#fdp-print-confirm .fdp-pc__bar{display:flex;gap:16px;justify-content:flex-end;padding:16px 24px 20px}'
        + '#fdp-print-confirm .fdp-pc__btn{min-height:64px;min-width:200px;border:0;border-radius:999px;font-size:1.25rem;font-weight:800;cursor:pointer;padding:0 32px}'
        + '#fdp-print-confirm .fdp-pc__cancel{background:#e4e4e7;color:#18181b}'
        + '#fdp-print-confirm .fdp-pc__print{background:#059669;color:#fff}'
        + '#fdp-print-confirm .fdp-pc__print:disabled{opacity:.5;cursor:wait}'
        + '#fdp-print-confirm .fdp-pc__opts{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:0 24px 12px}'
        + '#fdp-print-confirm .fdp-pc__label{font-size:1.05rem;font-weight:800;color:#18181b;margin-right:4px}'
        + '#fdp-print-confirm .fdp-pc__chip{min-height:56px;padding:0 24px;border-radius:999px;border:2px solid #d4d4d8;background:#fff;color:#18181b;font-size:1.1rem;font-weight:700;cursor:pointer}'
        + '#fdp-print-confirm .fdp-pc__chip[aria-pressed="true"]{background:#18181b;border-color:#18181b;color:#fff}'
        + '#fdp-print-confirm .fdp-pc__note{font-size:1rem;font-weight:600;color:#52525b}'
        + '#fdp-print-confirm .fdp-pc__gap{width:18px}'
        + '#fdp-print-confirm .fdp-pc__step{width:56px;height:56px;border-radius:999px;border:2px solid #d4d4d8;background:#fff;color:#18181b;font-size:1.7rem;font-weight:800;line-height:1;cursor:pointer}'
        + '#fdp-print-confirm .fdp-pc__step:disabled{opacity:.35}'
        + '#fdp-print-confirm .fdp-pc__count{min-width:56px;text-align:center;font-size:1.6rem;font-weight:800;color:#18181b}';
      document.head.appendChild(style);
    }

    const overlay = document.createElement('div');
    overlay.id = 'fdp-print-confirm';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = '<div class="fdp-pc__card">'
      + '<div class="fdp-pc__head"><h2 class="fdp-pc__title"></h2><p class="fdp-pc__sub"></p></div>'
      + (fitPapers.length
        ? '<div class="fdp-pc__opts"><span class="fdp-pc__label"></span>'
          + '<button type="button" class="fdp-pc__chip" data-fit="" aria-pressed="true"></button>'
          + fitPapers.map(function (paper) { return '<button type="button" class="fdp-pc__chip" data-fit="' + paper + '" aria-pressed="false"></button>'; }).join('')
          + (copiesOn
            ? '<span class="fdp-pc__gap"></span><span class="fdp-pc__label" data-copies-label></span>'
              + '<button type="button" class="fdp-pc__step" data-copies="-1">&minus;</button>'
              + '<span class="fdp-pc__count" aria-live="polite">1</span>'
              + '<button type="button" class="fdp-pc__step" data-copies="1">+</button>'
            : '')
          + '<span class="fdp-pc__note" aria-live="polite"></span></div>'
        : '')
      + '<iframe class="fdp-pc__frame" title="print"></iframe>'
      + '<div class="fdp-pc__bar">'
      + '<button type="button" class="fdp-pc__btn fdp-pc__cancel" data-pc="cancel"></button>'
      + '<button type="button" class="fdp-pc__btn fdp-pc__print" data-pc="print" disabled></button>'
      + '</div></div>';
    overlay.querySelector('.fdp-pc__title').textContent = text.title;
    overlay.querySelector('.fdp-pc__sub').textContent = text.sub;
    overlay.querySelector('[data-pc="cancel"]').textContent = text.cancel;
    const printButton = overlay.querySelector('[data-pc="print"]');
    printButton.textContent = text.print;
    const frame = overlay.querySelector('iframe');

    let finished = false;
    const fitUrls = {}; // per papiermaat de aangepaste PDF (blob:-url)
    let fitRequest = 0;
    function close() {
      clearTimeout(fitTimer);
      if (overlay.isConnected) overlay.remove();
      if (source.revoke && source.url) setTimeout(function () { URL.revokeObjectURL(source.url); }, 60000);
      Object.keys(fitUrls).forEach(function (paper) {
        const url = fitUrls[paper];
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      });
    }

    function showUrl(url) {
      printButton.disabled = true;
      // Werkbalk van de PDF-viewer verbergen en de hele pagina tonen.
      frame.src = url + (url.indexOf('#') === -1 ? '#toolbar=0&navpanes=0&view=Fit' : '');
    }

    const note = overlay.querySelector('.fdp-pc__note');
    function markChoice(paper) {
      overlay.querySelectorAll('[data-fit]').forEach(function (chip) {
        chip.setAttribute('aria-pressed', chip.getAttribute('data-fit') === paper ? 'true' : 'false');
      });
    }

    const maxCopies = 99;
    let chosenPaper = '';
    let chosenCopies = 1;
    let fitTimer = null;
    function showChoice() {
      markChoice(chosenPaper);
      const count = overlay.querySelector('.fdp-pc__count');
      if (count) count.textContent = String(chosenCopies);
      const minus = overlay.querySelector('[data-copies="-1"]');
      const plus = overlay.querySelector('[data-copies="1"]');
      if (minus) minus.disabled = chosenCopies <= 1;
      if (plus) plus.disabled = chosenCopies >= maxCopies;
    }

    // Formaat en aantal zitten in de PDF zelf: wat de klant ziet is wat er uit de printer komt.
    async function applyChoice() {
      if (finished) return;
      const request = ++fitRequest;
      const paper = chosenPaper;
      const copies = chosenCopies;
      note.textContent = '';
      if (!paper && copies === 1) return showUrl(source.url);
      const key = (paper || 'original') + ':' + copies;
      if (fitUrls[key]) return showUrl(fitUrls[key]);
      printButton.disabled = true;
      note.textContent = text.busy;
      try {
        const original = await (await fetch(source.url)).blob();
        const response = await fetch('/fit-pdf/' + encodeURIComponent(config.folderName) + '?paper=' + (paper || 'original') + '&copies=' + copies, {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: original
        });
        if (!response.ok) throw new Error('Status ' + response.status);
        const fitted = await response.blob();
        fitUrls[key] = URL.createObjectURL(new Blob([fitted], { type: 'application/pdf' }));
        if (request !== fitRequest || finished) return;
        note.textContent = '';
        showUrl(fitUrls[key]);
      } catch (error) {
        console.error('Fit error:', error);
        if (request !== fitRequest || finished) return;
        chosenPaper = '';
        chosenCopies = 1;
        showChoice();
        note.textContent = text.failed;
        showUrl(source.url);
      }
    }

    function chooseFit(paper) {
      chosenPaper = paper;
      showChoice();
      applyChoice();
    }

    function stepCopies(delta) {
      chosenCopies = Math.min(maxCopies, Math.max(1, chosenCopies + delta));
      showChoice();
      // Even wachten: de klant tikt vaak een paar keer achter elkaar op + of -.
      printButton.disabled = true;
      clearTimeout(fitTimer);
      fitTimer = setTimeout(applyChoice, 450);
    }

    if (fitPapers.length) {
      overlay.querySelector('.fdp-pc__label').textContent = text.size;
      overlay.querySelectorAll('[data-fit]').forEach(function (chip) {
        const paper = chip.getAttribute('data-fit');
        chip.textContent = paper ? text.fit + paper.toUpperCase() : text.original;
      });
      if (copiesOn) {
        overlay.querySelector('[data-copies-label]').textContent = text.copies;
        overlay.querySelector('[data-copies="-1"]').setAttribute('aria-label', text.fewer);
        overlay.querySelector('[data-copies="1"]').setAttribute('aria-label', text.more);
      }
      showChoice();
    }

    return new Promise(function (resolve) {
      frame.addEventListener('load', function () {
        // PDF-viewer heeft even nodig om de pagina's op te bouwen.
        setTimeout(function () { printButton.disabled = false; }, source.html ? 150 : 600);
      });

      overlay.addEventListener('click', function (event) {
        const action = event.target && event.target.getAttribute && event.target.getAttribute('data-pc');
        const fitChip = event.target && event.target.closest ? event.target.closest('[data-fit]') : null;
        if (fitChip && !finished) {
          chooseFit(fitChip.getAttribute('data-fit'));
          return;
        }
        const stepButton = event.target && event.target.closest ? event.target.closest('[data-copies]') : null;
        if (stepButton && !finished) {
          if (!stepButton.disabled) stepCopies(Number(stepButton.getAttribute('data-copies')));
          return;
        }
        if (!action || finished) return;
        if (action === 'cancel') {
          finished = true;
          close();
          resolve(false);
          return;
        }
        if (action === 'print' && !printButton.disabled) {
          finished = true;
          printButton.disabled = true;
          try {
            frame.contentWindow.focus();
            frame.contentWindow.print();
            window.dispatchEvent(new CustomEvent('fdp:printed'));
          } catch (error) {
            console.error('Print error:', error);
          }
          setTimeout(function () {
            close();
            try { window.focus(); } catch (error) { /* negeer */ }
            resolve(true);
          }, 1500);
        }
      });

      if (source.html) {
        frame.srcdoc = source.html;
      } else {
        showUrl(source.url);
      }
      document.body.appendChild(overlay);
    });
  }

  // ---------------------------------------------------------------------------
  // Direct printen via de printmappen op de kiosk-pc (stations met "hotFolderPrint").
  // Een eigen, touchvriendelijk scherm: links alle keuzes met grote knoppen, rechts
  // het voorbeeld, onderaan hoeveel pagina's en vellen er geprint worden.
  // Alle keuzes behalve kleur en zijden zitten in de PDF zelf (pagina's, formaat,
  // ware grootte, pagina's per vel, aantal). Kleur en zijden bepalen de printmap
  // (bijv. KL_A4_Dubbelzijdig), dus er zijn niet meer mappen nodig dan 6.
  // "Printen" downloadt de PDF als FDP__<map>__<station>__<tijd>.pdf naar de inbox;
  // het printscript op de pc print hem (zie tools/direct-printen).
  // ---------------------------------------------------------------------------
  // pdf-lib + dezelfde opmaak als de server, maar in de browser (fastPrint).
  let layoutLibPromise = null;
  function loadLayoutLib() {
    if (window.FDPLayout) return Promise.resolve(window.FDPLayout);
    if (!layoutLibPromise) {
      const load = function (src) {
        return new Promise(function (resolve, reject) {
          const script = document.createElement('script');
          script.src = src;
          script.onload = resolve;
          script.onerror = function () { reject(new Error('Laden mislukt: ' + src)); };
          document.head.appendChild(script);
        });
      };
      layoutLibPromise = (window.PDFLib ? Promise.resolve() : load('/vendor/pdf-lib/pdf-lib.min.js'))
        .then(function () { return load('/vendor/pdf-layout.js'); })
        .then(function () {
          if (!window.FDPLayout) throw new Error('FDPLayout ontbreekt');
          return window.FDPLayout;
        })
        .catch(function (error) { layoutLibPromise = null; throw error; });
    }
    return layoutLibPromise;
  }

  // Alvast ophalen zodra de klant een bestand aantikt (fastPrint): dan staat het er al
  // als het printscherm opengaat. Hooguit de laatste 3 bestanden in het geheugen.
  const prefetchByUrl = new Map();
  const prefetchPdfUrlByName = new Map();
  function fastPrintOn() {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    return !!(station && station.fastPrint && station.hotFolderPrint);
  }
  function rememberPrefetch(map, key, value) {
    map.delete(key);
    map.set(key, value);
    while (map.size > 3) map.delete(map.keys().next().value);
  }
  window.fdpPrefetch = function (fileName) {
    try {
      if (!fileName || !fastPrintOn()) return;
      const encoded = encodeURIComponent(fileName);
      const extension = fileExtensionFromName(fileName);
      if (extension === 'pdf') {
        const url = buildAssetUrl('preview', encoded);
        if (prefetchByUrl.has(url)) return;
        const promise = fetch(url).then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); return r.blob(); });
        promise.catch(function () { prefetchByUrl.delete(url); });
        rememberPrefetch(prefetchByUrl, url, promise);
      } else if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif'].includes(extension)) {
        if (prefetchPdfUrlByName.has(encoded)) return;
        const promise = getPdfBlobUrl(encoded);
        promise.catch(function () { prefetchPdfUrlByName.delete(encoded); });
        rememberPrefetch(prefetchPdfUrlByName, encoded, promise);
      }
    } catch (error) { /* alvast ophalen is een extraatje */ }
  };
  window.fdpPrefetched = function (url) { return prefetchByUrl.get(url) || null; };

  function hotFolderOn(source) {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    return !!(station && station.hotFolderPrint && !source.html && Array.isArray(station.printFit) && station.printFit.length);
  }

  function printHotFolder(source) {
    const en = typeof currentLanguage !== 'undefined' && currentLanguage === 'en';
    const text = en ? {
      title: 'Check your print', sub: 'Choose your settings and press Print.',
      color: 'Colour', bw: 'Black & white', colour: 'Colour',
      paper: 'Paper size', scale: 'Size', fit: 'Fit to page', actual: 'Actual size',
      sides: 'Sides', simplex: 'Single-sided', duplex: 'Double-sided', duplexA3: 'Double-sided only on A4',
      copies: 'Copies', fewer: 'Fewer', more: 'More',
      moreSettings: 'More settings', lessSettings: 'Fewer settings',
      pages: 'Pages', allPages: 'All pages', choosePages: 'Choose pages',
      perSheet: 'Pages per sheet',
      pickTitle: 'Which pages do you want to print?', pickSub: 'Tap a page to select or deselect it.',
      pickAll: 'Select all', pickNone: 'Clear', pickDone: 'Done', pickLoading: 'Loading pages…',
      pickFailed: 'The pages could not be shown.',
      pageN: function (n) { return 'Page ' + n; },
      chosen: function (list, total) { return list.length === total ? 'All pages' : (list.length === 1 ? 'Page ' : 'Pages ') + list.join(', '); },
      busy: 'Preparing preview…', failed: 'The preview could not be prepared. Try another setting or ask staff.',
      damaged: 'This file cannot be read. It may be damaged. Please ask at the counter.',
      summary: function (pages, sheets) { return (pages === 1 ? '1 page' : pages + ' pages') + ' on ' + (sheets === 1 ? '1 sheet' : sheets + ' sheets'); },
      typeCount: 'Type a number', typeHint: 'Tap the number to type it', kpTitle: 'How many copies?', kpClear: 'Clear', kpOk: 'OK', kpMax: 'At most 99',
      print: 'Print', cancel: 'Cancel', sending: 'Sending to the printer…', sentShort: 'Sent ✓',
      sent: 'Sent to the printer. Collect your print at the printer.', sendFailed: 'Sending to the printer failed. Please try again or ask staff.'
    } : {
      title: 'Controleer je print', sub: 'Kies je instellingen en druk op Printen.',
      color: 'Kleur', bw: 'Zwart-wit', colour: 'Kleur',
      paper: 'Formaat', scale: 'Grootte', fit: 'Passend', actual: 'Ware grootte',
      sides: 'Zijden', simplex: 'Enkelzijdig', duplex: 'Dubbelzijdig', duplexA3: 'Dubbelzijdig alleen op A4',
      copies: 'Aantal', fewer: 'Minder', more: 'Meer',
      moreSettings: 'Meer instellingen', lessSettings: 'Minder instellingen',
      pages: "Pagina's", allPages: "Alle pagina's", choosePages: "Kies pagina's",
      perSheet: "Pagina's per vel",
      pickTitle: "Welke pagina's wil je printen?", pickSub: 'Tik op een pagina om hem aan of uit te zetten.',
      pickAll: 'Alles kiezen', pickNone: 'Niets', pickDone: 'Klaar', pickLoading: "Pagina's laden…",
      pickFailed: "De pagina's konden niet getoond worden.",
      pageN: function (n) { return 'Pagina ' + n; },
      chosen: function (list, total) { return list.length === total ? "Alle pagina's" : (list.length === 1 ? 'Pagina ' : "Pagina's ") + list.join(', '); },
      busy: 'Voorbeeld wordt gemaakt…', failed: 'Het voorbeeld lukte niet. Kies een andere instelling of vraag het personeel.',
      damaged: 'Dit bestand kan niet gelezen worden. Het is mogelijk beschadigd. Vraag hulp bij de balie.',
      summary: function (pages, sheets) { return (pages === 1 ? '1 pagina' : pages + " pagina's") + ' op ' + (sheets === 1 ? '1 vel' : sheets + ' vellen'); },
      typeCount: 'Aantal typen', typeHint: 'Tik op het getal om zelf te typen', kpTitle: 'Hoeveel exemplaren?', kpClear: 'Wissen', kpOk: 'OK', kpMax: 'Maximaal 99',
      print: 'Printen', cancel: 'Annuleren', sending: 'Je print gaat naar de printer…', sentShort: 'Verstuurd ✓',
      sent: 'Verstuurd naar de printer. Je print ligt zo bij de printer.', sendFailed: 'Versturen naar de printer lukte niet. Probeer het opnieuw of vraag het personeel.'
    };

    const stationInfo = window.FDPStationTimer.getStation();
    const papers = stationInfo.printFit.filter(function (p) { return p === 'a4' || p === 'a3'; });
    const copiesOn = !!stationInfo.printCopies;
    const maxCopies = 99;
    // fixed: het vel ligt al vast (bijv. uit Impose): alleen Kleur en Aantal kiezen.
    const fixed = source.fixed || null;
    const state = {
      color: 'zw', paper: fixed ? fixed.paper : (papers.indexOf('a4') !== -1 ? 'a4' : papers[0]), scale: 'fit', perSheet: 1,
      sides: 1, copies: fixed ? Math.min(99, Math.max(1, Number(fixed.copies) || 1)) : 1, selected: null // null = alle pagina's, anders [3, 5]
    };
    let totalPages = 0; // aantal pagina's van het bestand (komt van de server)
    let currentUrl = '';
    let lastInfo = null;
    let finished = false;
    let request = 0;
    let timer = null;
    let moreOpen = false;
    const cache = {};
    // fastPrint: het origineel printen met de instellingen als opdracht (geen nieuwe PDF,
    // geen upload). Alleen 2/4 per vel of dubbelzijdig met oneven pagina's en meer
    // exemplaren maakt de kiosk zelf een PDF (in de browser, niet op de server).
    const fast = !!stationInfo.fastPrint && !fixed;
    let currentTicket = null;
    let frameLoaded = false;

    const previous = document.getElementById('fdp-hot');
    if (previous) previous.remove();
    if (!document.getElementById('fdp-hot-style')) {
      const style = document.createElement('style');
      style.id = 'fdp-hot-style';
      style.textContent = ''
        + '#fdp-hot{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:1.5vh 1.5vw;font-family:inherit;-webkit-user-select:none;user-select:none;touch-action:manipulation}'
        + '#fdp-hot .h-card{position:relative;background:#fff;border-radius:22px;width:min(1500px,98vw);height:min(96vh,1500px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.35)}'
        + '#fdp-hot .h-head{padding:16px 26px 6px}'
        + '#fdp-hot .h-title{margin:0;font-size:1.9rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-sub{margin:4px 0 0;font-size:1.15rem;color:#52525b}'
        + '#fdp-hot .h-body{flex:1;min-height:0;display:flex;gap:22px;padding:10px 26px 0}'
        + '#fdp-hot .h-opts{width:min(540px,45%);overflow-y:auto;padding-right:6px;-webkit-overflow-scrolling:touch}'
        + '#fdp-hot .h-row{margin:0 0 16px}'
        + '#fdp-hot .h-pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}'
        + '#fdp-hot .h-label{display:block;margin:0 0 8px;font-size:1.1rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-chips{display:flex;gap:12px;align-items:center}'
        + '#fdp-hot .h-chip{position:relative;flex:1 1 0;min-width:0;min-height:74px;padding:0 10px;border-radius:18px;border:3px solid #d4d4d8;background:#fff;color:#18181b;font-size:1.25rem;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:12px;line-height:1.15}'
        + '#fdp-hot .h-chip[aria-pressed="true"]{border-color:#059669;box-shadow:0 0 0 4px rgba(5,150,105,.22);background:#ecfdf5}'
        + '#fdp-hot .h-chip[aria-pressed="true"]::after{content:"\\2713";position:absolute;top:5px;right:10px;font-size:1rem;color:#059669}'
        + '#fdp-hot .h-chip:disabled{opacity:.35;cursor:not-allowed}'
        + '#fdp-hot .h-chip i{display:inline-block;width:30px;height:30px;border-radius:999px;flex:none}'
        + '#fdp-hot .h-chip--bw{background:#fff;color:#111}'
        + '#fdp-hot .h-chip--bw i{background:linear-gradient(90deg,#111 50%,#fff 50%);border:3px solid #111}'
        + '#fdp-hot .h-chip--bw[aria-pressed="true"]{background:#fff}'
        + '#fdp-hot .h-chip--cl{background:linear-gradient(90deg,#a5f3fc,#f5d0fe,#fef08a);color:#111}'
        + '#fdp-hot .h-chip--cl i{background:conic-gradient(#06b6d4,#d946ef,#facc15,#06b6d4);border:3px solid #fff}'
        + '#fdp-hot .h-chip--cl[aria-pressed="true"]{background:linear-gradient(90deg,#22d3ee,#e879f9,#facc15)}'
        + '#fdp-hot .h-hint{margin:8px 0 0;font-size:1rem;font-weight:600;color:#71717a}'
        + '#fdp-hot .h-hint[hidden],#fdp-hot .h-more[hidden]{display:none}'
        + '#fdp-hot .h-step{display:flex;align-items:center;gap:10px}'
        + '#fdp-hot .h-btn{width:74px;height:74px;border-radius:18px;border:3px solid #d4d4d8;background:#fff;color:#18181b;font-size:2.1rem;font-weight:800;line-height:1;cursor:pointer;flex:none}'
        + '#fdp-hot .h-btn:disabled{opacity:.3}'
        + '#fdp-hot .h-num{flex:1;min-width:48px;text-align:center;font-size:2rem;font-weight:800;color:#18181b;font-variant-numeric:tabular-nums}'
        + '#fdp-hot .h-toggle{width:100%;min-height:64px;border:0;border-radius:16px;background:#f4f4f5;color:#3f3f46;font-size:1.15rem;font-weight:800;cursor:pointer;margin:2px 0 16px}'
        + '#fdp-hot .h-more{border-top:2px dashed #e4e4e7;padding-top:14px}'
        + '#fdp-hot .h-picked{margin:8px 0 0;font-size:1.05rem;font-weight:700;color:#047857}'
        + '#fdp-hot .h-preview{flex:1;min-width:0;display:flex;flex-direction:column}'
        + '#fdp-hot .h-frame{flex:1;min-height:0;width:100%;border:1px solid #e4e4e7;border-radius:14px;background:#f4f4f5}'
        // Aantal typen (fastPrint): tik op het getal, dan cijfertoetsen.
        + '#fdp-hot .h-num--edit{height:74px;border-radius:18px;border:3px dashed #059669;background:#ecfdf5;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:10px;font:inherit;font-size:2rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-num--edit b{font-weight:800}'
        // Snelkeuze voor het aantal: klanten tikten tot 38 keer op + (analyse 16 dec).
        + '#fdp-hot .h-quick{display:flex;gap:8px;margin-top:10px}'
        + '#fdp-hot .h-qbtn{flex:1 1 0;min-width:0;min-height:54px;border-radius:14px;border:2px solid #d4d4d8;background:#fff;color:#18181b;font:inherit;font-size:1.15rem;font-weight:800;cursor:pointer}'
        + '#fdp-hot .h-qbtn[aria-pressed="true"]{border-color:#059669;background:#ecfdf5}'
        + '#fdp-hot .h-kp-hint{margin:8px 0 0;font-size:1rem;font-weight:700;color:#047857}'
        + '#fdp-hot .h-kp{position:absolute;inset:0;z-index:3;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center}'
        + '#fdp-hot .h-kp[hidden]{display:none}'
        + '#fdp-hot .h-kp-card{width:min(460px,92%);background:#fff;border-radius:22px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.3);display:flex;flex-direction:column;gap:14px}'
        + '#fdp-hot .h-kp-card h3{margin:0;text-align:center;font-size:1.6rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-kp-show{height:80px;border-radius:16px;background:#f4f4f5;display:flex;align-items:center;justify-content:center;font-size:2.8rem;font-weight:800;color:#18181b;font-variant-numeric:tabular-nums}'
        + '#fdp-hot .h-kp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}'
        + '#fdp-hot .h-kp-grid button{height:70px;border-radius:16px;border:2px solid #d4d4d8;background:#fff;font-size:1.7rem;font-weight:800;color:#18181b;cursor:pointer}'
        + '#fdp-hot .h-kp-grid [data-kp="clear"]{background:#f4f4f5;font-size:1.2rem}'
        + '#fdp-hot .h-kp-grid [data-kp="ok"]{background:#059669;border-color:#059669;color:#fff;font-size:1.4rem}'
        + '#fdp-hot .h-kp-grid [data-kp="ok"]:disabled{opacity:.4}'
        + '#fdp-hot .h-kp-max{margin:0;text-align:center;font-size:1rem;color:#52525b}'
        // Snel voorbeeld (fastPrint): één pagina tegelijk, de rest pas als de klant bladert.
        + '#fdp-hot .h-pv{flex:1;min-height:0;display:flex;flex-direction:column;gap:10px}'
        + '#fdp-hot .h-pv[hidden]{display:none}'
        + '#fdp-hot .h-pv-stage{flex:1;min-height:0;border:1px solid #e4e4e7;border-radius:14px;background:#f4f4f5;display:flex;align-items:center;justify-content:center;overflow:hidden}'
        + '#fdp-hot .h-pv-stage canvas{max-width:100%;max-height:100%;background:#fff;box-shadow:0 4px 16px rgba(0,0,0,.18)}'
        + '#fdp-hot .h-pv-nav{display:flex;align-items:center;justify-content:center;gap:16px}'
        + '#fdp-hot .h-pv-nav span{min-width:220px;text-align:center;font-size:1.15rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-note{min-height:1.5em;margin:8px 0 0;font-size:1.1rem;font-weight:700;color:#b45309}'
        + '#fdp-hot .h-note--bad{font-size:1.45rem;color:#fff;background:#ED1C24;border-radius:12px;padding:12px 16px}'
        + '#fdp-hot .h-bar{display:flex;align-items:center;gap:18px;padding:14px 26px 20px;border-top:1px solid #f4f4f5;margin-top:8px}'
        + '#fdp-hot .h-sum{flex:1;font-size:1.4rem;font-weight:800;color:#18181b}'
        + '#fdp-hot .h-big{min-height:80px;min-width:220px;border:0;border-radius:999px;font-size:1.4rem;font-weight:800;cursor:pointer;padding:0 36px}'
        + '#fdp-hot .h-cancel{background:#e4e4e7;color:#18181b}'
        + '#fdp-hot .h-print{background:#059669;color:#fff}'
        + '#fdp-hot .h-print:disabled{opacity:.5;cursor:wait}'
        // Tabblad "Kies pagina's": alle pagina's als miniatuur.
        + '#fdp-hot .h-pick{position:absolute;inset:0;background:#fff;display:flex;flex-direction:column;z-index:2}'
        + '#fdp-hot .h-pick[hidden]{display:none}'
        + '#fdp-hot .h-pick-tools{display:flex;gap:12px;padding:0 26px 10px}'
        + '#fdp-hot .h-pick-tools .h-chip{flex:0 0 auto;min-width:180px}'
        + '#fdp-hot .h-grid{flex:1;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:18px;padding:6px 26px 16px;align-content:start;-webkit-overflow-scrolling:touch}'
        + '#fdp-hot .h-page{position:relative;border:4px solid #e4e4e7;border-radius:16px;background:#f4f4f5;padding:10px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:8px}'
        + '#fdp-hot .h-page canvas{max-width:100%;height:auto;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.15);opacity:.45}'
        + '#fdp-hot .h-page b{font-size:1.1rem;color:#52525b}'
        + '#fdp-hot .h-page[aria-pressed="true"]{border-color:#059669;background:#ecfdf5}'
        + '#fdp-hot .h-page[aria-pressed="true"] canvas{opacity:1}'
        + '#fdp-hot .h-page[aria-pressed="true"] b{color:#047857}'
        + '#fdp-hot .h-page[aria-pressed="true"]::after{content:"\\2713";position:absolute;top:8px;right:8px;width:40px;height:40px;border-radius:999px;background:#059669;color:#fff;font-size:1.4rem;font-weight:800;display:flex;align-items:center;justify-content:center}'
        + '#fdp-hot .h-page .h-ph{width:150px;height:200px;background:#fff}'
        + '@media (max-width:900px){#fdp-hot .h-body{flex-direction:column}#fdp-hot .h-opts{width:auto;max-height:50%}}'
        // Lage schermen (bijv. 1024x768 of 1366x768): alles compacter, zodat de basis zonder scrollen past.
        + '@media (max-height:860px){#fdp-hot .h-head{padding:10px 22px 2px}#fdp-hot .h-title{font-size:1.5rem}#fdp-hot .h-sub{font-size:1rem}'
        + '#fdp-hot .h-body{padding-top:6px}#fdp-hot .h-row{margin-bottom:10px}#fdp-hot .h-label{margin-bottom:5px;font-size:1rem}'
        + '#fdp-hot .h-chip{min-height:60px;font-size:1.1rem}#fdp-hot .h-btn{width:60px;height:60px;font-size:1.8rem}#fdp-hot .h-num{font-size:1.7rem}'
        + '#fdp-hot .h-toggle{min-height:54px;margin-bottom:10px}#fdp-hot .h-bar{padding:10px 22px 14px}#fdp-hot .h-big{min-height:66px;min-width:180px;font-size:1.25rem}'
        + '#fdp-hot .h-sum{font-size:1.2rem}#fdp-hot .h-chip i{width:24px;height:24px}}';
      document.head.appendChild(style);
    }

    function chip(group, value, label, extraClass) {
      return '<button type="button" class="h-chip' + (extraClass ? ' ' + extraClass : '') + '" data-group="' + group + '" data-value="' + value + '">' + label + '</button>';
    }

    const overlay = document.createElement('div');
    overlay.id = 'fdp-hot';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = '<div class="h-card">'
      + '<div class="h-head"><h2 class="h-title">' + text.title + '</h2><p class="h-sub">' + text.sub + '</p></div>'
      + '<div class="h-body"><div class="h-opts">'
      // Basisinstellingen: altijd zichtbaar.
      + '<div class="h-row"><span class="h-label">' + text.color + '</span><div class="h-chips">'
      + chip('color', 'zw', '<i></i>' + text.bw, 'h-chip--bw') + chip('color', 'kl', '<i></i>' + text.colour, 'h-chip--cl') + '</div></div>'
      + '<div class="h-pair">'
      + (copiesOn || fixed
        ? '<div class="h-row"><span class="h-label">' + text.copies + '</span><div class="h-step">'
          + '<button type="button" class="h-btn" data-step="copies" data-delta="-1" aria-label="' + text.fewer + '">&minus;</button>'
          + (fast
            ? '<button type="button" class="h-num h-num--edit" data-act="keypad" aria-label="' + text.typeCount + '"><b data-num="copies">1</b>'
              + '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>'
            : '<span class="h-num" data-num="copies">1</span>')
          + '<button type="button" class="h-btn" data-step="copies" data-delta="1" aria-label="' + text.more + '">+</button></div>'
          + (fast ? '<div class="h-quick" role="group" aria-label="' + text.copies + '">'
            + [5, 10, 25, 50].map(function (n) { return '<button type="button" class="h-qbtn" data-quick="' + n + '">' + n + '</button>'; }).join('')
            + '</div><p class="h-kp-hint">' + text.typeHint + '</p>' : '') + '</div>'
        : '<div></div>')
      + (fixed ? '<div></div>' : '<div class="h-row"><span class="h-label">' + text.paper + '</span><div class="h-chips">'
      + papers.map(function (p) { return chip('paper', p, p.toUpperCase()); }).join('') + '</div></div>')
      + '</div>'
      + (fixed ? '' : '<div class="h-row"><span class="h-label">' + text.sides + '</span><div class="h-chips">'
      + chip('sides', '1', text.simplex) + chip('sides', '2', text.duplex) + '</div><p class="h-hint" data-duplex-hint hidden>' + text.duplexA3 + '</p></div>'
      + '<div class="h-row"><span class="h-label">' + text.scale + '</span><div class="h-chips">'
      + chip('scale', 'fit', text.fit) + chip('scale', 'actual', text.actual) + '</div></div>'
      // Meer instellingen: alleen als de klant erom vraagt.
      + '<button type="button" class="h-toggle" data-act="more">' + text.moreSettings + ' &#9662;</button>'
      + '<div class="h-more" hidden>'
      + '<div class="h-row"><span class="h-label">' + text.pages + '</span><div class="h-chips">'
      + chip('pages', 'all', text.allPages) + chip('pages', 'pick', text.choosePages) + '</div><p class="h-picked" hidden></p></div>'
      + '<div class="h-row"><span class="h-label">' + text.perSheet + '</span><div class="h-chips">'
      + chip('perSheet', '1', '1') + chip('perSheet', '2', '2') + chip('perSheet', '4', '4') + '</div></div>'
      + '</div>')
      + '</div>'
      + '<div class="h-preview"><iframe class="h-frame" title="print"></iframe>'
      + '<div class="h-pv" hidden><div class="h-pv-stage"><canvas aria-label="' + text.title + '"></canvas></div>'
      + '<div class="h-pv-nav"><button type="button" class="h-btn" data-act="pv-prev" aria-label="&lsaquo;">&lsaquo;</button>'
      + '<span data-pv-label></span><button type="button" class="h-btn" data-act="pv-next" aria-label="&rsaquo;">&rsaquo;</button></div></div>'
      + '<p class="h-note" aria-live="polite"></p></div></div>'
      + '<div class="h-bar"><div class="h-sum" aria-live="polite"></div>'
      + '<button type="button" class="h-big h-cancel" data-act="cancel">' + text.cancel + '</button>'
      + '<button type="button" class="h-big h-print" data-act="print" disabled>' + text.print + '</button></div>'
      // Cijfertoetsen voor het aantal (fastPrint).
      + (fast ? '<div class="h-kp" hidden><div class="h-kp-card" role="dialog" aria-label="' + text.kpTitle + '"><h3>' + text.kpTitle + '</h3>'
        + '<div class="h-kp-show" data-kp-show></div><div class="h-kp-grid">'
        + ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(function (d) { return '<button type="button" data-kp="' + d + '">' + d + '</button>'; }).join('')
        + '<button type="button" data-kp="clear">' + text.kpClear + '</button><button type="button" data-kp="0">0</button>'
        + '<button type="button" data-kp="ok">' + text.kpOk + '</button></div><p class="h-kp-max">' + text.kpMax + '</p></div></div>' : '')
      // Tabblad: pagina's kiezen.
      + '<div class="h-pick" hidden>'
      + '<div class="h-head"><h2 class="h-title">' + text.pickTitle + '</h2><p class="h-sub">' + text.pickSub + '</p></div>'
      + '<div class="h-pick-tools">' + '<button type="button" class="h-chip" data-act="pick-all">' + text.pickAll + '</button>'
      + '<button type="button" class="h-chip" data-act="pick-none">' + text.pickNone + '</button></div>'
      + '<div class="h-grid"></div>'
      + '<div class="h-bar"><div class="h-sum" data-pick-sum></div>'
      + '<button type="button" class="h-big h-print" data-act="pick-done">' + text.pickDone + '</button></div>'
      + '</div>'
      + '</div>';

    const frame = overlay.querySelector('.h-frame');
    const note = overlay.querySelector('.h-note');
    const summary = overlay.querySelector('.h-bar .h-sum');
    const printButton = overlay.querySelector('[data-act="print"]');
    const pick = overlay.querySelector('.h-pick');
    const grid = overlay.querySelector('.h-grid');
    let pickDraft = [];
    let thumbsBuilt = false;

    function duplexAllowed() { return state.paper === 'a4'; }

    function folderProfile() {
      return (state.color === 'kl' ? 'KL' : 'ZW') + '_' + (state.paper === 'a3' ? 'A3' : 'A4') + '_'
        + (state.sides === 2 && duplexAllowed() ? 'Dubbelzijdig' : 'Enkelzijdig');
    }

    function render() {
      if (!duplexAllowed()) state.sides = 1;
      overlay.querySelectorAll('.h-opts [data-group]').forEach(function (button) {
        const group = button.getAttribute('data-group');
        const value = button.getAttribute('data-value');
        const on = group === 'pages' ? (value === 'all') === !state.selected : String(state[group]) === value;
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (group === 'sides' && value === '2') button.disabled = !duplexAllowed();
      });
      if (!fixed) {
        overlay.querySelector('[data-duplex-hint]').hidden = duplexAllowed();
        overlay.querySelector('.h-more').hidden = !moreOpen;
        overlay.querySelector('[data-act="more"]').innerHTML = (moreOpen ? text.lessSettings + ' &#9652;' : text.moreSettings + ' &#9662;');
        const picked = overlay.querySelector('.h-picked');
        picked.hidden = !state.selected;
        if (state.selected) picked.textContent = text.chosen(state.selected, totalPages);
      }
      const num = overlay.querySelector('[data-num="copies"]');
      if (num) num.textContent = String(state.copies);
      overlay.querySelectorAll('[data-quick]').forEach(function (button) {
        button.setAttribute('aria-pressed', Number(button.getAttribute('data-quick')) === state.copies ? 'true' : 'false');
      });
      overlay.querySelectorAll('[data-step="copies"]').forEach(function (button) {
        button.disabled = Number(button.getAttribute('data-delta')) < 0 ? state.copies <= 1 : state.copies >= maxCopies;
      });
      summary.textContent = lastInfo ? '\u{1F5A8} ' + text.summary(lastInfo.sides, lastInfo.sheets) : '';
    }

    // [1,2,3,5] -> '1-3,5'
    function pagesSpec() {
      if (!state.selected || !state.selected.length) return '';
      const parts = [];
      let start = state.selected[0];
      let prev = start;
      for (let i = 1; i <= state.selected.length; i += 1) {
        const n = state.selected[i];
        if (n === prev + 1) { prev = n; continue; }
        parts.push(start === prev ? String(start) : start + '-' + prev);
        start = n;
        prev = n;
      }
      return parts.join(',');
    }

    // ---------------------------------------------------------- snel voorbeeld (fastPrint)
    // Printen staat meteen aan zodra het bestand er is; het voorbeeld tekent alleen de
    // pagina die je ziet. Geprint wordt altijd het hele bestand met de gekozen instellingen.
    const pv = overlay.querySelector('.h-pv');
    const pvCanvas = overlay.querySelector('.h-pv-stage canvas');
    const pvLabel = overlay.querySelector('[data-pv-label]');
    const pdfDocs = {};
    let pvPage = 1;
    let kpDraft = '';
    function renderKeypad() {
      const show = overlay.querySelector('[data-kp-show]');
      if (!show) return;
      show.textContent = kpDraft || '–';
      overlay.querySelector('[data-kp="ok"]').disabled = !(Number(kpDraft) >= 1);
    }
    let pvTask = null;
    let pvToken = 0;
    if (fast) { frame.style.display = 'none'; pv.hidden = false; }

    async function loadPdfjs() {
      const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      return pdfjs;
    }
    function pdfDocFor(url) {
      if (!pdfDocs[url]) {
        pdfDocs[url] = loadPdfjs().then(function (pdfjs) { return pdfjs.getDocument({ url: url }).promise; });
        pdfDocs[url].catch(function () { delete pdfDocs[url]; });
      }
      return pdfDocs[url];
    }
    async function renderPreview() {
      const token = ++pvToken;
      const url = currentUrl;
      if (!url) return;
      try {
        const doc = await pdfDocFor(url);
        if (token !== pvToken) return;
        pvPage = Math.min(Math.max(1, pvPage), doc.numPages);
        pvLabel.textContent = (en ? 'Page ' : 'Pagina ') + pvPage + (en ? ' of ' : ' van ') + doc.numPages;
        overlay.querySelector('[data-act="pv-prev"]').disabled = pvPage <= 1;
        overlay.querySelector('[data-act="pv-next"]').disabled = pvPage >= doc.numPages;
        const page = await doc.getPage(pvPage);
        if (token !== pvToken) return;
        const stage = pvCanvas.parentElement;
        const base = page.getViewport({ scale: 1 });
        const fit = Math.min((stage.clientWidth - 24) / base.width, (stage.clientHeight - 24) / base.height);
        const ratio = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: Math.max(0.1, fit) * ratio });
        if (pvTask) { try { pvTask.cancel(); } catch (error) { /* negeer */ } }
        pvCanvas.width = Math.round(viewport.width);
        pvCanvas.height = Math.round(viewport.height);
        pvCanvas.style.width = Math.round(viewport.width / ratio) + 'px';
        pvCanvas.style.height = Math.round(viewport.height / ratio) + 'px';
        pvTask = page.render({ canvasContext: pvCanvas.getContext('2d'), viewport: viewport });
        await pvTask.promise;
      } catch (error) {
        if (error && error.name === 'RenderingCancelledException') return;
        console.warn('Voorbeeld tekenen lukte niet:', error);
      }
    }

    function showUrl(url) {
      if (fast) {
        if (url !== currentUrl) pvPage = state.selected && state.selected.length ? state.selected[0] : 1;
        currentUrl = url;
        if (!finished) printButton.disabled = false;
        renderPreview();
        return;
      }
      if (url === currentUrl && frameLoaded) {
        // Zelfde PDF (bijv. alleen het aantal veranderd): niet opnieuw laden.
        if (!finished) printButton.disabled = false;
        return;
      }
      currentUrl = url;
      frameLoaded = false;
      printButton.disabled = true;
      frame.src = url + '#toolbar=0&navpanes=0&view=Fit';
    }

    async function originalBlob() {
      if (!cache.original && fast && typeof window.fdpPrefetched === 'function') {
        const early = window.fdpPrefetched(source.url);
        if (early) cache.original = await early.catch(function () { return null; });
      }
      if (!cache.original) cache.original = await (await fetch(source.url)).blob();
      return cache.original;
    }

    // Snelle weg: bepaalt zelf het aantal pagina's en vellen; geeft false als het niet lukt.
    async function updateFast(query, opts) {
      const original = await originalBlob();
      if (!cache.originalUrl) cache.originalUrl = URL.createObjectURL(new Blob([original], { type: 'application/pdf' }));
      if (!totalPages) totalPages = (await pdfDocFor(cache.originalUrl)).numPages;
      const count = state.selected ? state.selected.filter(function (n) { return n <= totalPages; }).length : totalPages;
      const asIs = opts.size === 'full' && !(opts.duplex && count % 2 === 1 && state.copies > 1);
      if (asIs) {
        const perCopy = opts.duplex ? Math.ceil(count / 2) : count;
        cache[query] = {
          url: cache.originalUrl,
          info: { sides: count * state.copies, sheets: perCopy * state.copies },
          ticket: { copies: state.copies, pages: opts.pages, scale: state.scale }
        };
      } else {
        const api = await loadLayoutLib();
        if (!cache.bytes) cache.bytes = new Uint8Array(await original.arrayBuffer());
        const result = await api.layout([{ buffer: cache.bytes }], {
          paper: state.paper, size: opts.size, copies: state.copies, maxCopies: 99, collate: true, orient: 'auto',
          duplex: opts.duplex, scale: state.scale === 'actual' ? 'actual' : 'fit', pages: opts.pages
        });
        totalPages = result.sourcePages || totalPages;
        cache[query] = {
          url: URL.createObjectURL(new Blob([result.buffer], { type: 'application/pdf' })),
          info: { sides: result.printedSides, sheets: result.paperSheets },
          ticket: null
        };
      }
      return true;
    }

    async function update() {
      if (finished) return;
      const mine = ++request;
      note.classList.remove('h-note--bad');
      const duplex = state.sides === 2 && duplexAllowed();
      const size = state.perSheet === 4 ? 'quarter' : state.perSheet === 2 ? 'half' : 'full';
      const spec = pagesSpec();
      // Vast vel (Impose): de pagina is al precies A4/A3, dus niet nog eens schalen.
      const query = 'paper=' + (fixed ? 'original' : state.paper) + '&copies=' + state.copies + '&size=' + size + '&scale=' + state.scale
        + (duplex ? '&duplex=1' : '') + (spec ? '&pages=' + encodeURIComponent(spec) : '');
      if (cache[query]) {
        lastInfo = cache[query].info;
        currentTicket = cache[query].ticket || null;
        note.textContent = '';
        render();
        return showUrl(cache[query].url);
      }
      printButton.disabled = true;
      if (fast) {
        note.textContent = cache.originalUrl ? '' : text.busy;
        try {
          await updateFast(query, { size: size, duplex: duplex, pages: spec });
          if (mine !== request || finished) return;
          lastInfo = cache[query].info;
          currentTicket = cache[query].ticket || null;
          note.textContent = '';
          render();
          return showUrl(cache[query].url);
        } catch (error) {
          // Lukt het niet in de browser (bijv. een vreemde PDF), dan de oude weg via de server.
          console.warn('Snel printen niet mogelijk, via de server:', error);
          if (mine !== request || finished) return;
        }
      }
      currentTicket = null;
      if (fixed && fixed.build) {
        // Vel uit Impose: de PDF wordt hier gemaakt, zonder de server (sneller).
        const local = fixed.build(state.copies);
        cache[query] = { url: URL.createObjectURL(local), info: { sides: state.copies, sheets: state.copies } };
        totalPages = 1;
        lastInfo = cache[query].info;
        note.textContent = '';
        render();
        return showUrl(cache[query].url);
      }
      note.textContent = text.busy;
      try {
        const response = await fetch('/fit-pdf/' + encodeURIComponent(config.folderName) + '?' + query, {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: await originalBlob()
        });
        if (!response.ok) {
          const failure = new Error('Status ' + response.status);
          failure.status = response.status;
          throw failure;
        }
        const blob = await response.blob();
        const info = {
          sides: Number(response.headers.get('X-Printed-Sides')) || 0,
          sheets: Number(response.headers.get('X-Paper-Sheets')) || 0
        };
        totalPages = Number(response.headers.get('X-Source-Pages')) || totalPages;
        cache[query] = { url: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), info: info };
        if (mine !== request || finished) return;
        lastInfo = info;
        note.textContent = '';
        render();
        showUrl(cache[query].url);
      } catch (error) {
        console.error('Hot folder preview error:', error);
        if (mine !== request || finished) return;
        // 422 = de server kan het bestand niet lezen (beschadigde PDF): zeg dat duidelijk.
        const unreadable = error && error.status === 422 && !!stationInfo.damagedNotice;
        note.textContent = unreadable ? text.damaged : text.failed;
        note.classList.toggle('h-note--bad', unreadable);
        lastInfo = null;
        render();
      }
    }

    function scheduleUpdate(delay) {
      printButton.disabled = true;
      clearTimeout(timer);
      timer = setTimeout(update, delay);
    }

    // ---------------------------------------------------------- pagina's kiezen
    function renderPick() {
      grid.querySelectorAll('.h-page').forEach(function (tile) {
        const n = Number(tile.getAttribute('data-page'));
        tile.setAttribute('aria-pressed', pickDraft.indexOf(n) !== -1 ? 'true' : 'false');
      });
      const sum = overlay.querySelector('[data-pick-sum]');
      sum.textContent = pickDraft.length ? text.chosen(pickDraft, totalPages) : '';
      overlay.querySelector('[data-act="pick-done"]').disabled = !pickDraft.length;
    }

    async function buildThumbs() {
      if (thumbsBuilt) return;
      thumbsBuilt = true;
      grid.innerHTML = '<p class="h-note" style="color:#52525b">' + text.pickLoading + '</p>';
      try {
        const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
        const data = new Uint8Array(await (await originalBlob()).arrayBuffer());
        const doc = await pdfjs.getDocument({ data: data }).promise;
        totalPages = doc.numPages;
        grid.innerHTML = '';
        const tiles = [];
        for (let n = 1; n <= doc.numPages; n += 1) {
          const tile = document.createElement('button');
          tile.type = 'button';
          tile.className = 'h-page';
          tile.setAttribute('data-page', String(n));
          tile.innerHTML = '<div class="h-ph"></div><b>' + text.pageN(n) + '</b>';
          grid.appendChild(tile);
          tiles.push(tile);
        }
        renderPick();
        // Miniaturen één voor één tekenen; de tegels zijn meteen al aan te tikken.
        for (let n = 1; n <= doc.numPages; n += 1) {
          if (finished) return;
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: 300 / Math.max(base.width, base.height) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
          const placeholder = tiles[n - 1].querySelector('.h-ph');
          if (placeholder) placeholder.replaceWith(canvas);
        }
      } catch (error) {
        console.error('Page thumbnails error:', error);
        thumbsBuilt = false;
        grid.innerHTML = '<p class="h-note">' + text.pickFailed + '</p>';
      }
    }

    function openPick() {
      pickDraft = state.selected ? state.selected.slice() : [];
      if (!state.selected && totalPages) pickDraft = Array.from({ length: totalPages }, function (_, i) { return i + 1; });
      pick.hidden = false;
      renderPick();
      buildThumbs().then(function () {
        if (!state.selected && !pickDraft.length && totalPages) {
          pickDraft = Array.from({ length: totalPages }, function (_, i) { return i + 1; });
        }
        renderPick();
      });
    }

    function closePick(apply) {
      pick.hidden = true;
      if (!apply) { render(); return; }
      const list = pickDraft.slice().sort(function (a, b) { return a - b; });
      state.selected = !list.length || list.length === totalPages ? null : list;
      render();
      scheduleUpdate(50);
    }

    // ---------------------------------------------------------- printen
    async function send() {
      const blob = await (await fetch(currentUrl)).blob();
      const now = new Date();
      const pad = function (n, size) { return String(n).padStart(size || 2, '0'); };
      const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-'
        + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds()) + '-' + pad(now.getMilliseconds(), 3);
      // Met opdracht (fastPrint): FDP2__<map>__<station>__<tijd>__c<aantal>__p<pagina's>__<fit|shrink>.pdf
      // Het printscript zet aantal, pagina's en schaal in SumatraPDF; het origineel blijft zoals het is.
      const ticket = currentTicket;
      const name = ticket
        ? 'FDP2__' + folderProfile() + '__' + config.folderName + '__' + stamp + '__c' + ticket.copies
          + '__p' + (ticket.pages ? ticket.pages.replace(/,/g, '+') : 'all') + '__' + (ticket.scale === 'actual' ? 'shrink' : 'fit') + '.pdf'
        : 'FDP__' + folderProfile() + '__' + config.folderName + '__' + stamp + '.pdf';
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }

    function close() {
      clearTimeout(timer);
      if (overlay.isConnected) overlay.remove();
      if (source.revoke && source.url) setTimeout(function () { URL.revokeObjectURL(source.url); }, 60000);
      Object.keys(cache).forEach(function (key) {
        if (cache[key] && cache[key].url) {
          const url = cache[key].url;
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        }
      });
    }

    return new Promise(function (resolve) {
      frame.addEventListener('load', function () {
        if (!currentUrl) return;
        frameLoaded = true;
        setTimeout(function () { if (!finished) printButton.disabled = false; }, 600);
      });

      overlay.addEventListener('click', function (event) {
        if (finished) return;
        const target = event.target && event.target.closest ? event.target : null;
        if (!target) return;

        // Cijfertoetsen: tikken naast het venster = annuleren.
        const kp = overlay.querySelector('.h-kp');
        if (kp && !kp.hidden) {
          const key = target.closest('[data-kp]');
          if (!target.closest('.h-kp-card')) { kp.hidden = true; return; }
          if (!key) return;
          const value = key.getAttribute('data-kp');
          if (value === 'clear') kpDraft = '';
          else if (value === 'ok') {
            const n = Number(kpDraft);
            if (n >= 1) {
              state.copies = Math.min(maxCopies, n);
              kp.hidden = true;
              render();
              scheduleUpdate(50);
            }
            return;
          } else if (kpDraft.length < 2) kpDraft = (kpDraft === '0' ? '' : kpDraft) + value;
          renderKeypad();
          return;
        }
        if (target.closest('[data-act="keypad"]')) {
          kpDraft = '';
          renderKeypad();
          kp.hidden = false;
          return;
        }

        const tile = target.closest('.h-page');
        if (tile) {
          const n = Number(tile.getAttribute('data-page'));
          const at = pickDraft.indexOf(n);
          if (at === -1) pickDraft.push(n); else pickDraft.splice(at, 1);
          renderPick();
          return;
        }

        const choice = target.closest('[data-group]');
        if (choice && !choice.disabled) {
          const group = choice.getAttribute('data-group');
          const value = choice.getAttribute('data-value');
          if (group === 'pages') {
            if (value === 'pick') { openPick(); return; }
            state.selected = null;
          } else if (group === 'color') {
            state.color = value;
            render();
            return; // kleur verandert de PDF niet, alleen de printmap
          } else {
            state[group] = group === 'paper' || group === 'scale' ? value : Number(value);
          }
          render();
          scheduleUpdate(150);
          return;
        }

        const quick = target.closest('[data-quick]');
        if (quick) {
          state.copies = Math.min(maxCopies, Math.max(1, Number(quick.getAttribute('data-quick')) || 1));
          render();
          scheduleUpdate(150);
          return;
        }

        const step = target.closest('[data-step]');
        if (step && !step.disabled) {
          state.copies = Math.min(maxCopies, Math.max(1, state.copies + Number(step.getAttribute('data-delta'))));
          render();
          scheduleUpdate(450); // klanten tikken vaak een paar keer achter elkaar
          return;
        }

        const act = target.closest('[data-act]');
        if (!act || act.disabled) return;
        const action = act.getAttribute('data-act');
        if (action === 'pv-prev' || action === 'pv-next') {
          pvPage += action === 'pv-next' ? 1 : -1;
          renderPreview();
          return;
        }
        if (action === 'more') {
          moreOpen = !moreOpen;
          render();
          const opts = overlay.querySelector('.h-opts');
          if (moreOpen) setTimeout(function () { opts.scrollTo({ top: opts.scrollHeight, behavior: 'smooth' }); }, 50);
          return;
        }
        if (action === 'pick-all') { pickDraft = Array.from({ length: totalPages }, function (_, i) { return i + 1; }); renderPick(); return; }
        if (action === 'pick-none') { pickDraft = []; renderPick(); return; }
        if (action === 'pick-done') { closePick(true); return; }
        if (action === 'cancel') {
          finished = true;
          close();
          resolve(false);
          return;
        }
        if (action === 'print' && !printButton.disabled) {
          finished = true;
          printButton.disabled = true;
          note.style.color = '#18181b';
          note.textContent = text.sending;
          send().then(function () {
            window.dispatchEvent(new CustomEvent('fdp:printed', { detail: { profile: folderProfile(), copies: state.copies } }));
            note.style.color = '#047857';
            note.textContent = text.sent;
            printButton.textContent = text.sentShort;
            setTimeout(function () { close(); resolve(true); }, 2200);
          }).catch(function (error) {
            console.error('Hot folder print error:', error);
            finished = false;
            note.style.color = '';
            note.textContent = text.sendFailed;
            printButton.disabled = false;
          });
        }
      });

      document.body.appendChild(overlay);
      render();
      update();
    });
  }

  window.fdpPrintInFrame = printInFrame;

  const folderName = config.folderName;
  const uploadPath = config.uploadPath;
  const downloadAllEnabled = config.enableDownloadAll === true;
  // Minuten computergebruik inbegrepen bij de opstartkosten (prijslijst).
  const startupMinutes = Number.isFinite(config.startupMinutes) ? config.startupMinutes : 5;
  const productionUploadOrigin = config.productionUploadOrigin || 'https://fd-printing-uploads.onrender.com';
  const copyNumberMatch = folderName.match(/copy(\d+)/i);
  const copyNumber = copyNumberMatch ? copyNumberMatch[1] : '';
  const copyLabel = config.copyLabel || ('COPY ' + copyNumber);
  const uploaderTokenKey = config.uploaderTokenKey || ('fdp-uploader-' + folderName);
  const languageKey = 'fdp-lang';
  const currentParams = new URLSearchParams(window.location.search);

  const filesStatus = document.getElementById('files-status');
  const filesList = document.getElementById('files-list');
  const refreshButton = document.getElementById('refresh-files');
  const downloadAllButton = document.getElementById('download-all-files');
  const printAllButton = document.getElementById('print-all-files');
  const qrImage = document.getElementById('qr-image');
  const uploadLink = document.getElementById('upload-link');
  const finishButton = document.getElementById('finish-btn');
  const languageToggle = document.getElementById('language-toggle');
  const currentLangLabel = document.getElementById('current-lang');
  const previewEmpty = document.getElementById('preview-empty');
  const previewContent = document.getElementById('preview-content');
  const previewPrintButton = document.getElementById('preview-print-btn');
  const fallbackContainer = document.getElementById('fallback-container');
  const languagePanel = languageToggle ? languageToggle.parentElement : null;

  let currentLanguage = localStorage.getItem(languageKey) || 'nl';
  let currentAccessCode = currentParams.get('access') || '';
  let lastFileKeys = null;
  let currentPreviewEncodedFileName = null;
  let currentPreviewPdfObjectUrl = null;
  let currentFileNames = [];
  let activeHoverPreview = null;
  const hoverPreviewCache = new Map();

  const translations = {
    nl: {
      pageTitle: 'FD Printing Center - Bestanden {copyLabel}',
      langLabel: 'NL',
      stepLabel: 'Stap 1: Scan QR-code',
      quickAccessLabel: 'Snelle toegang',
      scanUploadText: 'Scan en upload bestand',
      openPriceListBtn: 'Prijslijst',
      closePriceListAria: 'Sluit prijslijst',
      uploadLinkText: 'Open uploadpagina {copyLabel}',
      newSessionBtn: 'Nieuwe sessie',
      newSessionConfirm: 'Weet je zeker dat je een nieuwe sessie wilt starten? Alle bestanden die je hebt geupload gaan verloren!',
      newSessionYes: 'Ja, starten',
      newSessionNo: 'Annuleren',
      refreshBtn: 'Ververs',
      downloadAllBtn: 'Download alles',
      printAllBtn: 'Alles printen',
      downloadAllEmptyError: 'Er zijn geen bestanden om te downloaden.',
      downloadAllError: 'Kon alle bestanden niet downloaden.',
      printAllError: 'Kon niet alles printen.',
      sessionDoneTitle: 'Ben je klaar met je sessie?',
      sessionDoneText: 'Als je klaar bent, wordt de sessie afgesloten en worden alle bestanden verwijderd.',
      sessionDoneYes: 'Ja',
      sessionDoneNo: 'Nee',
      sessionAutoResetText: 'Geen reactie ontvangen. De sessie wordt automatisch opnieuw gestart over',
      finishBtn: 'Klaar',
      finishNote: 'Klik op klaar wanneer je klaar bent om al je bestanden te verwijderen.',
      guideTitle: 'Handleiding',
      guideStep1: 'Scan de QR-code met je telefoon en open de link.',
      guideStep2: 'Tik op Selecteer bestand en upload je bestand.',
      guideStep3: 'Na het uploaden verschijnt het bestand automatisch op de computer waar de QR-code is gescand.',
      guideStep4: 'Je vindt het bestand in de uploadlijst aan de rechterkant.',
      guideTip: '<strong>Klik op Printen of Downloaden (optioneel: Voorbeeld om eerst te bekijken).</strong>',
      liveBadge: 'Live',
      uploadsTitle: 'Uploads',
      previewTitle: 'Bestandsvoorbeeld',
      previewSubtitle: 'Klik op Voorbeeld om de inhoud hier direct te zien.',
      previewEmpty: 'Nog geen voorbeeld geselecteerd.',
      priceModalTitle: 'Selfservice Printen en Kopieren',
      priceModalSubtitle: 'Duidelijke prijzen voor printen, kopieren en afwerken',
      priceStartupHeader: 'Opstart kosten / Hulp',
      priceStartupRow1: '<strong>Opstart kosten</strong><br><small>Incl. {minutes}min. computergebruik.</small>',
      priceStartupRow2: '<strong>Opstart kosten</strong><br><small>Hulp van personeel</small>',
      priceBwHeader: 'Printen zwart-wit*',
      pricePerPageA4A3: 'Prijs per pagina - A4 en A3',
      priceAmountCol: 'Aantal',
      priceColorHeader: 'Printen in kleur*',
      priceOnRequest: 'Op aanvraag',
      pricePaperHeader: 'Dikker papier**',
      pricePerSheetA4A3: 'Toeslag per vel - A4 en A3',
      priceGramCol: 'Gram',
      pricePosterHeader: 'Posters 120 g mat',
      pricePerPosterBwColor: 'Prijs per poster - zwart-wit of kleur',
      priceSizeCol: 'Formaat',
      priceBwCol: 'zwart/wit',
      priceColorCol: 'kleur',
      pricePosterFootnote: 'Ander formaat nodig? Vraag een medewerker, we helpen je graag.',
      priceBindHeader: 'Inbinden (extra)',
      priceBindTrim: '<strong>Schoonsnijden</strong><br><small>Bij kleine oplage</small>',
      priceLaminateHeader: 'Lamineren**',
      priceLaminateCut: '<strong>Snijden per snede</strong>',
      priceScanHeader: 'Scannen*',
      priceFootnotePage: '<strong>* = prijs per pagina</strong>',
      priceFootnoteSheet: '<strong>** = prijs per vel</strong>',
      pricePrintWarning: 'Controleer je bestand goed. Fout geprinte pagina\'s worden wel berekend.',
      priceDownloadWarning: 'Download je bestand eerst op deze computer en start daarna met printen.',
      previewImageAlt: 'Voorbeeld van bestand',
      qrAltText: 'QR-code naar de uploadpagina van {copyLabel}',
      fallbackTitle: 'Alternatief als QR niet werkt',
      fallbackSubtext: 'Open een maildienst direct op je telefoon of laptop.',
      filesLoading: 'Bestanden laden...',
      filesEmpty: 'Nog geen bestanden geupload.',
      filesError: 'Kon bestanden niet laden.',
      filesUnauthorized: 'Deze prive-link is verlopen of niet meer geldig.',
      previewLoading: 'Voorbeeld laden...',
      previewUnsupported: 'Voor dit bestandstype is geen inline voorbeeld. Gebruik Download of PDF.',
      previewQuickUnsupported: 'Geen snel voorbeeld beschikbaar voor dit bestandstype.',
      previewTextError: 'Kon tekstvoorbeeld niet laden.',
      previewIconLabel: 'Voorbeeld van {fileName}',
      downloadBtnLabel: 'Download',
      downloadBtnShort: 'Down',
      previewBtnLabel: 'Voorbeeld',
      previewBtnShort: 'Prev',
      printBtnLabel: 'Print',
      printBtnShort: 'Print',
      editLayoutBtnLabel: 'Edit Layout',
      printConfirmStep1: 'Dit wordt geprint: {fileName}. Klopt dit voorbeeld?',
      printConfirmStep2: 'Definitief printen? Daarna opent het printervenster met instellingen.',
      pdfBtnLabel: 'PDF',
      deleteBtnLabel: 'Verwijderen',
      deleteBtnShort: 'Del',
      deleteConfirm: 'Weet je zeker dat je dit bestand wilt verwijderen?',
      deleteError: 'Kon bestand niet verwijderen.',
      fileBadgeNew: 'nieuw',
      fileBadgeReady: 'klaar'
    },
    en: {
      pageTitle: 'FD Printing Center - Files {copyLabel}',
      langLabel: 'EN',
      stepLabel: 'Step 1: Scan QR code',
      quickAccessLabel: 'Quick Access',
      scanUploadText: 'Scan and upload file',
      openPriceListBtn: 'Price List',
      closePriceListAria: 'Close price list',
      uploadLinkText: 'Open {copyLabel} upload page',
      newSessionBtn: 'New session',
      newSessionConfirm: 'Are you sure you want to start a new session? All uploaded files will be lost!',
      newSessionYes: 'Yes, start',
      newSessionNo: 'Cancel',
      refreshBtn: 'Refresh',
      downloadAllBtn: 'Download all',
      printAllBtn: 'Print all',
      downloadAllEmptyError: 'There are no files to download.',
      downloadAllError: 'Could not download all files.',
      printAllError: 'Could not print all files.',
      sessionDoneTitle: 'Are you done with your session?',
      sessionDoneText: 'If you are finished, the session will end and all files will be deleted.',
      sessionDoneYes: 'Yes',
      sessionDoneNo: 'No',
      sessionAutoResetText: 'No response received. The session will automatically restart in',
      finishBtn: 'Finish',
      finishNote: 'Click finish when you are done to delete all your files.',
      guideTitle: 'Instructions:',
      guideStep1: '1. Scan the QR code on the right or open the {copyLabel} upload page.',
      guideStep2: '2. Upload your file from your phone, tablet, or laptop.',
      guideStep3: '3. Wait until the file appears below in the uploads list.',
      guideStep4: '4. Click Preview or Download to open the file.',
      guideTip: '<strong>Tip:</strong> You can render the file to PDF before downloading it.',
      liveBadge: 'Live',
      uploadsTitle: 'Uploads',
      previewTitle: 'File preview',
      previewSubtitle: 'Click Preview to see the file content here instantly.',
      previewEmpty: 'No preview selected yet.',
      priceModalTitle: 'Self-service Printing and Copying',
      priceModalSubtitle: 'Clear prices for printing, copying, and finishing',
      priceStartupHeader: 'Startup costs / Assistance',
      priceStartupRow1: '<strong>Startup costs</strong><br><small>Includes {minutes} minutes of computer use.</small>',
      priceStartupRow2: '<strong>Startup costs</strong><br><small>Assistance from staff</small>',
      priceBwHeader: 'Black-and-white printing*',
      pricePerPageA4A3: 'Price per page - A4 and A3',
      priceAmountCol: 'Quantity',
      priceColorHeader: 'Color printing*',
      priceOnRequest: 'On request',
      pricePaperHeader: 'Heavier paper**',
      pricePerSheetA4A3: 'Surcharge per sheet - A4 and A3',
      priceGramCol: 'Weight (g)',
      pricePosterHeader: 'Posters 120 g matte',
      pricePerPosterBwColor: 'Price per poster - black-and-white or color',
      priceSizeCol: 'Size',
      priceBwCol: 'black and white',
      priceColorCol: 'color',
      pricePosterFootnote: 'Need another size? Ask a staff member, we are happy to help.',
      priceBindHeader: 'Binding (extra)',
      priceBindTrim: '<strong>Edge trimming</strong><br><small>For small print runs</small>',
      priceLaminateHeader: 'Lamination**',
      priceLaminateCut: '<strong>Cutting per cut</strong>',
      priceScanHeader: 'Scanning*',
      priceFootnotePage: '<strong>* = price per page</strong>',
      priceFootnoteSheet: '<strong>** = price per sheet</strong>',
      pricePrintWarning: 'Please check your file carefully. Misprinted pages will still be charged.',
      priceDownloadWarning: 'First download your file on this computer, then start printing.',
      previewImageAlt: 'File preview',
      qrAltText: 'QR code to the {copyLabel} upload page',
      fallbackTitle: 'Alternative if QR does not work',
      fallbackSubtext: 'Open a mail service directly on your phone or laptop.',
      filesLoading: 'Loading files...',
      filesEmpty: 'No files uploaded yet.',
      filesError: 'Could not load files.',
      filesUnauthorized: 'This private link has expired or is no longer valid.',
      previewLoading: 'Loading preview...',
      previewUnsupported: 'Inline preview is not available for this file type. Use Download or PDF.',
      previewQuickUnsupported: 'Quick preview is not available for this file type.',
      previewTextError: 'Could not load text preview.',
      previewIconLabel: 'Preview of {fileName}',
      downloadBtnLabel: 'Download',
      downloadBtnShort: 'Down',
      previewBtnLabel: 'Preview',
      previewBtnShort: 'Prev',
      printBtnLabel: 'Print',
      printBtnShort: 'Print',
      editLayoutBtnLabel: 'Edit Layout',
      printConfirmStep1: 'This will be printed: {fileName}. Is this preview correct?',
      printConfirmStep2: 'Print now? The printer settings dialog will open next.',
      pdfBtnLabel: 'PDF',
      deleteBtnLabel: 'Delete',
      deleteBtnShort: 'Del',
      deleteConfirm: 'Are you sure you want to delete this file?',
      deleteError: 'Could not delete file.',
      fileBadgeNew: 'new',
      fileBadgeReady: 'ready'
    }
  };

  function escapeHtml(value) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function getStoredUploaderToken() {
    return localStorage.getItem(uploaderTokenKey) || '';
  }

  function hasSecureFetchAccess() {
    return Boolean(currentAccessCode || getStoredUploaderToken());
  }

  function hasSecureAssetAccess() {
    return Boolean(currentAccessCode);
  }

  function accessQuery() {
    return currentAccessCode ? '?access=' + encodeURIComponent(currentAccessCode) : '';
  }

  function getUploaderToken() {
    let token = localStorage.getItem(uploaderTokenKey);
    if (token) return token;

    if (window.crypto && window.crypto.randomUUID) {
      token = window.crypto.randomUUID() + '-' + Date.now();
    } else {
      token = 'tok-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    }

    localStorage.setItem(uploaderTokenKey, token);
    return token;
  }

  function secureHeaders() {
    const uploaderToken = getStoredUploaderToken();
    return uploaderToken ? { 'x-uploader-token': uploaderToken } : {};
  }

  function buildUploadUrl(accessCode = '') {
    const baseUrl = getUploadOrigin() + uploadPath;
    return accessCode ? baseUrl + '?access=' + encodeURIComponent(accessCode) : baseUrl;
  }

  function formatText(value) {
    return value.replaceAll('{copyLabel}', copyLabel);
  }

  function t(key) {
    const languagePack = translations[currentLanguage] || translations.nl;
    const fallbackValue = translations.nl[key] || key;
    const value = languagePack[key] || fallbackValue;
    return typeof value === 'string' ? formatText(value) : value;
  }

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function setHtml(id, value) {
    const element = document.getElementById(id);
    if (element) element.innerHTML = value;
  }

  function setAttr(id, name, value) {
    const element = document.getElementById(id);
    if (element) element.setAttribute(name, value);
  }

  function buildBrandButton(label, href, domain, iconMarkup) {
    const iconUrl = domain ? 'https://www.google.com/s2/favicons?sz=64&domain=' + encodeURIComponent(domain) : '';
    const iconContent = iconMarkup || ('<img src="' + iconUrl + '" alt="" aria-hidden="true" class="block h-full w-full object-contain">');
    return [
      '<a href="' + href + '" target="_blank" rel="noopener noreferrer" class="inline-flex w-max items-center justify-center gap-1 rounded-full border border-white/70 bg-white/95 px-2 py-1 text-[11px] font-bold leading-none text-zinc-800 shadow-lg hover:bg-white hover:-translate-y-0.5 transition whitespace-nowrap">',
      '<span class="inline-flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-sm">',
      iconContent,
      '</span>',
      '<span class="whitespace-nowrap leading-none">' + escapeHtml(label) + '</span>',
      '</a>'
    ].join('');
  }

  function whatsappIcon() {
    return [
      '<svg viewBox="0 0 24 24" aria-hidden="true" class="block h-full w-full" fill="none">',
      '<path d="M12 2.75c-5.1 0-9.25 4.03-9.25 8.98 0 1.71.49 3.38 1.42 4.83L3.1 21.25l4.9-1.56a9.43 9.43 0 0 0 4 .88c5.1 0 9.25-4.03 9.25-8.98s-4.15-8.84-9.25-8.84Z" fill="#25D366"/>',
      '<path d="M8.6 7.95c-.22-.5-.46-.51-.67-.52h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1-1.04 2.44s1.07 2.82 1.22 3.02c.15.2 2.07 3.26 5.1 4.44 2.52.98 3.04.79 3.59.74.55-.05 1.78-.72 2.03-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35-.3-.15-1.78-.9-2.06-1-.27-.1-.47-.15-.67.15-.2.3-.77 1-.95 1.2-.17.2-.35.22-.65.07-.3-.15-1.28-.46-2.43-1.47-.9-.8-1.5-1.77-1.67-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.66-1.64-.91-2.24Z" fill="#ffffff"/>',
      '</svg>'
    ].join('');
  }

  function yahooIcon() {
    return [
      '<svg viewBox="0 0 24 24" aria-hidden="true" class="block h-full w-full" fill="none">',
      '<rect x="2" y="2" width="20" height="20" rx="5" fill="#6001D2"/>',
      '<path d="M8.15 7.25h2.4l1.8 3.38 1.82-3.38h2.34l-3.08 5.18v4.32h-2.2v-4.32L8.15 7.25Zm8.73 0h2.02l-.47 7.03h-1.08l-.47-7.03Zm-.08 8.1h2.18v2.1H16.8v-2.1Z" fill="#ffffff"/>',
      '</svg>'
    ].join('');
  }

  function ensureFallbackButtons() {
    if (!fallbackContainer || document.getElementById('qr-fallback-links')) {
      return;
    }

    const fallbackBlock = document.createElement('div');
    fallbackBlock.id = 'qr-fallback-links';
    fallbackBlock.className = 'inline-flex flex-col items-center gap-1 bg-white/95 rounded-2xl border border-white/70 px-3 py-2 shadow-lg';
    fallbackBlock.innerHTML = [
      '<div class="flex flex-row flex-wrap items-center justify-center gap-1.5">',
      buildBrandButton('Gmail', 'https://mail.google.com/', 'mail.google.com'),
      buildBrandButton('Hotmail', 'https://outlook.live.com/mail/', 'outlook.live.com'),
      buildBrandButton('Temp Mail', 'https://temp-mail.org/', 'temp-mail.org'),
      buildBrandButton('WhatsApp', 'https://web.whatsapp.com', '', whatsappIcon()),
      buildBrandButton('Yahoo Mail', 'https://mail.yahoo.com', '', yahooIcon()),
      '</div>',
      '</div>'
    ].join('');

    fallbackContainer.appendChild(fallbackBlock);
    fallbackBlock.addEventListener('click', function (event) {
      const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!link) return;
      if (openSiteWindow(link.getAttribute('href'))) event.preventDefault();
    });
  }

  // Eigen venster per website (stations met downloadPrint).
  // Elke site (WhatsApp, Hotmail, ...) krijgt een eigen venster dat open blijft tot de
  // klant het sluit of de sessie eindigt. Terug naar de kiosk sluit dus niets meer, en
  // nog een keer op dezelfde knop drukken haalt het bestaande venster weer naar voren.
  // De venstertitel krijgt kort "[venster:<site>]": de knoppenbalk op de pc
  // (terugknop.ps1) leest dat en haalt het venster ook zelf naar voren.
  const siteWindows = {};
  let siteTitleTimer = null;

  function siteKey(href) {
    try {
      return new URL(href).hostname.replace(/^www\./, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    } catch (error) {
      return '';
    }
  }

  function signalSiteWindow(key) {
    const clean = document.title.replace(/ \[venster:[a-z0-9]+\]$/, '');
    document.title = clean + ' [venster:' + key + ']';
    if (siteTitleTimer) clearTimeout(siteTitleTimer);
    siteTitleTimer = setTimeout(function () {
      document.title = document.title.replace(/ \[venster:[a-z0-9]+\]$/, '');
    }, 1600);
  }

  function openSiteWindow(href) {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    const key = siteKey(href);
    if (!station || !station.downloadPrint || !key) return false;

    let win = siteWindows[key];
    let alive = false;
    try { alive = !!(win && !win.closed); } catch (error) { alive = false; }
    if (alive) {
      signalSiteWindow(key);
      try { win.focus(); } catch (error) { /* de knoppenbalk haalt het venster naar voren */ }
      return true;
    }

    win = window.open(href, 'fdp_' + key, 'popup=yes');
    if (!win) return false;
    try { win.opener = null; } catch (error) { /* negeer */ }
    siteWindows[key] = win;
    signalSiteWindow(key);
    return true;
  }

  function fillTemplate(template, variables) {
    let value = template;
    Object.keys(variables).forEach(function (key) {
      value = value.replaceAll('{' + key + '}', String(variables[key]));
    });
    return value;
  }

  function applyLanguage() {
    currentLangLabel.textContent = t('langLabel');
    setText('step-label', t('stepLabel'));
    setText('quick-access-label', t('quickAccessLabel'));
    setText('scan-upload-text', t('scanUploadText'));
    setText('openPrijzenBtn', t('openPriceListBtn'));
    setAttr('prijzen-close-btn', 'aria-label', t('closePriceListAria'));
    setText('upload-link', t('uploadLinkText'));
    setText('new-session-btn', t('newSessionBtn'));
    setText('guide-title', t('guideTitle'));
    setText('guide-step-1', t('guideStep1'));
    setText('guide-step-2', t('guideStep2'));
    setText('guide-step-3', t('guideStep3'));
    setText('guide-step-4', t('guideStep4'));
    setHtml('guide-tip', t('guideTip'));
    setText('live-badge-text', t('liveBadge'));
    setText('uploads-title', t('uploadsTitle'));
    setText('refresh-files', t('refreshBtn'));
    setText('download-all-files', t('downloadAllBtn'));
    setText('print-all-files', t('printAllBtn'));
    setText('fallback-title', t('fallbackTitle'));
    setText('fallback-subtext', t('fallbackSubtext'));
    setText('finish-btn', t('finishBtn'));
    setText('finish-note', t('finishNote'));
    setText('preview-title', t('previewTitle'));
    setText('preview-subtitle', t('previewSubtitle'));
    setText('edit-layout-btn', t('editLayoutBtnLabel'));
    setText('prijzenModalTitle', t('priceModalTitle'));
    setText('prijzen-subtitle', t('priceModalSubtitle'));
    setText('prijzen-startup-header', t('priceStartupHeader'));
    setHtml('prijzen-startup-row-1', fillTemplate(t('priceStartupRow1'), { minutes: startupMinutes }));
    setHtml('prijzen-startup-row-2', t('priceStartupRow2'));
    setHtml('prijzen-bw-header', t('priceBwHeader') + ' <span id="prijzen-bw-sub" class="subheader-text">' + t('pricePerPageA4A3') + '</span>');
    setText('prijzen-bw-col-amount', t('priceAmountCol'));
    setHtml('prijzen-color-header', t('priceColorHeader') + ' <span id="prijzen-color-sub" class="subheader-text">' + t('pricePerPageA4A3') + '</span>');
    setText('prijzen-color-col-amount', t('priceAmountCol'));
    setText('prijzen-color-on-request', t('priceOnRequest'));
    setHtml('prijzen-paper-header', t('pricePaperHeader') + ' <span id="prijzen-paper-sub" class="subheader-text">' + t('pricePerSheetA4A3') + '</span>');
    setText('prijzen-paper-col-gram', t('priceGramCol'));
    setHtml('prijzen-poster-header', t('pricePosterHeader') + ' <span id="prijzen-poster-sub" class="subheader-text">' + t('pricePerPosterBwColor') + '</span>');
    setText('prijzen-poster-col-size', t('priceSizeCol'));
    setText('prijzen-poster-col-bw', t('priceBwCol'));
    setText('prijzen-poster-col-color', t('priceColorCol'));
    setText('prijzen-poster-footnote', t('pricePosterFootnote'));
    setText('prijzen-bind-header', t('priceBindHeader'));
    setHtml('prijzen-bind-trim', t('priceBindTrim'));
    setText('prijzen-laminate-header', t('priceLaminateHeader'));
    setHtml('prijzen-laminate-cut', t('priceLaminateCut'));
    setText('prijzen-scan-header', t('priceScanHeader'));
    setHtml('prijzen-footnote-page', t('priceFootnotePage'));
    setHtml('prijzen-footnote-sheet', t('priceFootnoteSheet'));
    setText('prijzen-print-warning', t('pricePrintWarning'));
    setText('prijzen-download-warning', t('priceDownloadWarning'));
    document.title = t('pageTitle');
    qrImage.alt = t('qrAltText');

    if (previewContent.classList.contains('hidden')) {
      previewEmpty.textContent = t('previewEmpty');
    }
  }

  function qrProviderUrl(provider, value) {
    const encoded = encodeURIComponent(value);
    if (provider === 'local') {
      return '/qr?size=700&text=' + encoded;
    }
    if (provider === 'quickchart') {
      return 'https://quickchart.io/qr?size=700&text=' + encoded;
    }
    return 'https://api.qrserver.com/v1/create-qr-code/?size=700x700&data=' + encoded;
  }

  function setQrWithFallback(imgElement, value) {
    let stage = 0;
    imgElement.onerror = function () {
      stage += 1;
      if (stage === 1) {
        imgElement.src = qrProviderUrl('quickchart', value);
        return;
      }
      if (stage === 2) {
        imgElement.src = qrProviderUrl('qrserver', value);
        return;
      }
      imgElement.onerror = null;
    };
    imgElement.src = qrProviderUrl('local', value);
  }

  function setQrCode() {
    const absoluteUploadUrl = buildUploadUrl(currentAccessCode);
    if (uploadLink) {
      uploadLink.href = absoluteUploadUrl;
    }
    setQrWithFallback(qrImage, absoluteUploadUrl);
  }

  async function createSessionAccessCode() {
    const response = await fetch('/secure/access-link/' + folderName, {
      method: 'POST',
      headers: { 'x-uploader-token': getUploaderToken() }
    });

    if (!response.ok) {
      throw new Error('Status ' + response.status);
    }

    const data = await response.json();
    if (!data || !data.accessCode) {
      throw new Error('No access code returned');
    }

    return data.accessCode;
  }

  function getUploadOrigin() {
    if (typeof config.uploadOrigin === 'string' && config.uploadOrigin) {
      return config.uploadOrigin.replace(/\/$/, '');
    }

    if (window.location && /^https?:/i.test(window.location.origin || '')) {
      return window.location.origin.replace(/\/$/, '');
    }

    return productionUploadOrigin;
  }

  function resetPreview() {
    if (currentPreviewPdfObjectUrl) {
      URL.revokeObjectURL(currentPreviewPdfObjectUrl);
      currentPreviewPdfObjectUrl = null;
    }
    previewContent.innerHTML = '';
    previewContent.classList.add('hidden');
    previewEmpty.classList.remove('hidden');
    previewEmpty.textContent = t('previewEmpty');
    currentPreviewEncodedFileName = null;
    if (previewPrintButton) {
      previewPrintButton.disabled = true;
      previewPrintButton.classList.add('opacity-50', 'cursor-not-allowed');
      previewPrintButton.classList.remove('hover:bg-emerald-500');
    }
  }

  function scrollToPreviewSection() {
    const previewTitle = document.getElementById('preview-title');
    const previewSection = previewTitle ? previewTitle.closest('section') : null;
    const target = previewSection || previewContent;

    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function fileStatusBadge(isNew) {
    if (isNew) {
      return '<span class="shrink-0 rounded-full bg-red-100 border border-red-300 px-2 py-0.5 text-xs font-bold text-red-700">' + t('fileBadgeNew') + '</span>';
    }
    return '<span class="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-semibold text-zinc-500">' + t('fileBadgeReady') + '</span>';
  }

  function buildAssetUrl(type, encodedFileName) {
    return {
      download: '/download/' + folderName + '/' + encodedFileName,
      preview: '/preview/' + folderName + '/' + encodedFileName,
      textPreview: '/text-preview/' + folderName + '/' + encodedFileName,
      renderPdf: '/render-pdf/' + folderName + '/' + encodedFileName
    }[type];
  }

  function buildInlinePdfUrl(encodedFileName) {
    return buildAssetUrl('renderPdf', encodedFileName) + '?inline=1';
  }

  // Word-bestanden: op stations met Word-functies (kiosk-office.js) via een echte PDF tonen en printen.
  function isOfficePdfExtension(extension) {
    return ['doc', 'docx', 'odt', 'rtf'].includes(extension) && Boolean(window.FDPOffice && window.FDPOffice.enabled);
  }

  async function getPdfBlobUrl(encodedFileName) {
    const pdfResponse = await fetch(buildInlinePdfUrl(encodedFileName), {
      headers: hasSecureAssetAccess() ? secureHeaders() : {}
    });

    if (!pdfResponse.ok) {
      throw new Error('Status ' + pdfResponse.status);
    }

    const pdfBlob = await pdfResponse.blob();
    return URL.createObjectURL(pdfBlob);
  }

  function fileExtensionFromName(fileName) {
    return fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function getHoverPreviewMarkup(encodedFileName, fileName, textContent) {
    const extension = fileExtensionFromName(fileName);

    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'heic', 'heif'].includes(extension)) {
      return '<img src="' + buildAssetUrl('preview', encodedFileName) + '" alt="' + escapeHtml(fileName) + '" class="preview-media">';
    }

    if (extension === 'pdf') {
      return '<iframe src="' + buildAssetUrl('preview', encodedFileName) + '#toolbar=0&navpanes=0&scrollbar=0&page=1" class="preview-pdf" loading="lazy"></iframe>';
    }

    if (extension === 'txt') {
      return '<pre class="preview-text">' + escapeHtml(textContent || '') + '</pre>';
    }

    return '<div class="preview-unsupported">' + t('previewQuickUnsupported') + '</div>';
  }

  async function ensureHoverPreviewContent(popover, encodedFileName, fileName) {
    const cacheKey = encodedFileName;

    if (hoverPreviewCache.has(cacheKey)) {
      popover.innerHTML = hoverPreviewCache.get(cacheKey);
      return;
    }

    popover.innerHTML = '<div class="preview-loading-placeholder">' + t('previewLoading') + '</div>';

    let textContent = '';
    const extension = fileExtensionFromName(fileName);

    if (extension === 'txt') {
      try {
        const response = await fetch(buildAssetUrl('textPreview', encodedFileName), {
          headers: hasSecureAssetAccess() ? secureHeaders() : {}
        });
        if (response.ok) {
          textContent = await response.text();
        }
      } catch (error) {
        textContent = '';
      }
    }

    const html = getHoverPreviewMarkup(encodedFileName, fileName, textContent);
    hoverPreviewCache.set(cacheKey, html);

    if (popover) {
      popover.innerHTML = html;
    }
  }

  function stopHoverPreviewAnimation(state) {
    if (!state || !state.rafId) return;
    window.cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }

  function hideActiveHoverPreview() {
    if (!activeHoverPreview) return;

    activeHoverPreview.popover.classList.remove('is-visible');
    activeHoverPreview.popover.setAttribute('aria-hidden', 'true');
    stopHoverPreviewAnimation(activeHoverPreview);
    activeHoverPreview = null;
  }

  function updateHoverPreviewTarget(state, event) {
    if (!state || !event) return;

    const width = state.popover.offsetWidth || 320;
    const height = state.popover.offsetHeight || 232;
    const padding = 14;

    const targetX = clamp(event.clientX + 22, padding, window.innerWidth - width - padding);
    const targetY = clamp(event.clientY - (height * 0.38), padding, window.innerHeight - height - padding);

    state.targetX = targetX;
    state.targetY = targetY;
  }

  function startHoverPreviewAnimation(state) {
    if (!state || state.rafId) return;

    function step() {
      state.currentX += (state.targetX - state.currentX) * 0.2;
      state.currentY += (state.targetY - state.currentY) * 0.2;

      state.popover.style.setProperty('--preview-x', state.currentX.toFixed(2) + 'px');
      state.popover.style.setProperty('--preview-y', state.currentY.toFixed(2) + 'px');

      state.rafId = window.requestAnimationFrame(step);
    }

    state.rafId = window.requestAnimationFrame(step);
  }

  function showHoverPreview(item, event) {
    if (!item) return;

    const popover = item.querySelector('.file-preview-popover');
    const encodedFileName = item.getAttribute('data-encoded-file') || '';
    const fileName = item.getAttribute('data-file-name') || '';

    if (!popover || !encodedFileName || !fileName) return;

    if (activeHoverPreview && activeHoverPreview.item !== item) {
      hideActiveHoverPreview();
    }

    if (!activeHoverPreview) {
      const initialX = event ? event.clientX + 18 : 0;
      const initialY = event ? event.clientY - 24 : 0;

      activeHoverPreview = {
        item: item,
        popover: popover,
        currentX: initialX,
        currentY: initialY,
        targetX: initialX,
        targetY: initialY,
        rafId: null
      };

      popover.style.setProperty('--preview-x', initialX + 'px');
      popover.style.setProperty('--preview-y', initialY + 'px');
      popover.classList.add('is-visible');
      popover.setAttribute('aria-hidden', 'false');

      startHoverPreviewAnimation(activeHoverPreview);
      ensureHoverPreviewContent(popover, encodedFileName, fileName);
    }

    updateHoverPreviewTarget(activeHoverPreview, event);
  }

  function bindHoverPreviewInteractions() {
    const items = filesList.querySelectorAll('.upload-item');

    items.forEach(function (item) {
      const trigger = item.querySelector('.preview-trigger-icon');

      item.addEventListener('mouseenter', function (event) {
        showHoverPreview(item, event);
      });

      item.addEventListener('mousemove', function (event) {
        if (activeHoverPreview && activeHoverPreview.item === item) {
          updateHoverPreviewTarget(activeHoverPreview, event);
          return;
        }
        showHoverPreview(item, event);
      });

      item.addEventListener('mouseleave', function () {
        if (activeHoverPreview && activeHoverPreview.item === item) {
          hideActiveHoverPreview();
        }
      });

      if (trigger) {
        trigger.addEventListener('focus', function () {
          const rect = trigger.getBoundingClientRect();
          showHoverPreview(item, {
            clientX: rect.left + rect.width,
            clientY: rect.top + (rect.height / 2)
          });
        });

        trigger.addEventListener('blur', function () {
          if (activeHoverPreview && activeHoverPreview.item === item) {
            hideActiveHoverPreview();
          }
        });
      }
    });
  }

  function buildListMarkup(files, previousFiles) {
    function responsiveActionLabel(fullLabelKey, shortLabelKey) {
      const fullLabel = t(fullLabelKey);
      const shortLabel = t(shortLabelKey) || fullLabel;
      return '<span class="action-label-full">' + fullLabel + '</span><span class="action-label-short">' + shortLabel + '</span>';
    }

    const newFileSet = new Set(files.filter(function (fileName) {
      return previousFiles.indexOf(fileName) === -1;
    }));

    return files.map(function (fileName) {
      const safeName = escapeHtml(fileName);
      const encodedFile = encodeURIComponent(fileName);
      const isNew = newFileSet.has(fileName) && previousFiles.length > 0;
      const previewLabel = escapeHtml(fillTemplate(t('previewIconLabel'), { fileName: fileName }));
      const printIcon = '<span class="action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M6 9V3h12v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><rect x="4" y="9" width="16" height="8" rx="2" stroke="currentColor" stroke-width="1.8"></rect><path d="M7 14h10v7H7z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"></path></svg></span>';
      const downloadIcon = '<span class="action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 4v10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path><path d="m8 10 4 4 4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><path d="M4 19h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path></svg></span>';
      const pdfIcon = '<span class="action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M7 3h7l5 5v13H7z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"></path><path d="M14 3v5h5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"></path><path d="M10 16h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path></svg></span>';

      return '<li class="upload-item rounded-xl border border-zinc-200 bg-white/95 p-3 shadow-sm' + (isNew ? ' new-file-highlight' : '') + '" data-file-name="' + safeName + '" data-encoded-file="' + encodedFile + '">'
        + '<div class="flex items-start justify-between gap-2 mb-2">'
        + '<div class="file-info">'
        + '<button type="button" class="preview-trigger-icon" aria-label="' + previewLabel + '">'
        + '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M1.5 12s3.8-6.5 10.5-6.5S22.5 12 22.5 12 18.7 18.5 12 18.5 1.5 12 1.5 12Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="1.8"></circle></svg>'
        + '</button>'
        + '<div class="file-name">' + safeName + '</div>'
        + '</div>'
        + fileStatusBadge(isNew)
        + '</div>'
        + '<div class="file-actions-row">'
        + '<button class="soft-btn file-action-btn bg-emerald-600 hover:bg-emerald-500 text-white" onclick="window.startPrintFlow(\'' + encodedFile + '\')">' + printIcon + responsiveActionLabel('printBtnLabel', 'printBtnShort') + '</button>'
        + '<a class="soft-btn file-action-btn bg-red-600 hover:bg-red-500 text-white" href="' + buildAssetUrl('download', encodedFile) + '">' + downloadIcon + responsiveActionLabel('downloadBtnLabel', 'downloadBtnShort') + '</a>'
        + '<button class="soft-btn file-action-btn bg-zinc-800 hover:bg-zinc-700 text-white" onclick="window.showPreview(\'' + encodedFile + '\')">' + responsiveActionLabel('previewBtnLabel', 'previewBtnShort') + '</button>'
        + '<a class="soft-btn file-action-btn bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-200" href="' + buildAssetUrl('renderPdf', encodedFile) + '">' + pdfIcon + t('pdfBtnLabel') + '</a>'
        + '<button class="soft-btn file-action-btn bg-red-50 hover:bg-red-100 text-red-700 border border-red-200" onclick="window.deleteFile(\'' + encodedFile + '\')">' + responsiveActionLabel('deleteBtnLabel', 'deleteBtnShort') + '</button>'
        + '</div>'
        + '<div class="file-preview-popover" aria-hidden="true">'
        + '<div class="preview-loading-placeholder">' + t('previewLoading') + '</div>'
        + '</div>'
        + '</li>';
    }).join('');
  }

  async function fetchFileList() {
    if (!hasSecureFetchAccess()) {
      return fetch('/files/' + folderName);
    }

    return fetch(currentAccessCode ? '/secure/files/' + folderName + accessQuery() : '/secure/files/' + folderName, {
      headers: secureHeaders()
    });
  }

  async function fetchPublicFileList() {
    return fetch('/files/' + folderName);
  }

  function downloadFilenameFromHeaders(headers) {
    const disposition = headers.get('content-disposition') || '';
    const matches = disposition.match(/filename="?([^";]+)"?/i);
    if (matches && matches[1]) return matches[1];
    return folderName + '-files.pdf';
  }

  async function fetchBulkWithFallback(securePath, publicPath) {
    if (hasSecureFetchAccess()) {
      try {
        const secureResponse = await fetch(securePath, {
          headers: secureHeaders()
        });

        if (secureResponse.ok) {
          return secureResponse;
        }

        console.warn('Secure bulk endpoint returned status', secureResponse.status, 'falling back to public endpoint.');
      } catch (error) {
        console.warn('Secure bulk endpoint failed, trying public endpoint.', error);
      }
    }

    return fetch(publicPath);
  }

  async function downloadAllFiles() {
    if (!downloadAllButton) return;

    downloadAllButton.disabled = true;
    try {
      const response = await fetchBulkWithFallback(
        '/secure/download-all/' + folderName + accessQuery(),
        '/download-all/' + folderName
      );

      if (response.status === 404) {
        window.alert(t('downloadAllEmptyError'));
        return;
      }

      if (!response.ok) throw new Error('Status ' + response.status);

      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = folderName + '-files.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(downloadUrl);
    } catch (error) {
      window.alert(t('downloadAllError'));
      console.error('Download all error:', error);
    } finally {
      downloadAllButton.disabled = false;
    }
  }

  async function printAllFiles() {
    if (!printAllButton) return;

    printAllButton.disabled = true;
    try {
      const response = await fetchBulkWithFallback(
        '/secure/download-all-pdf/' + folderName + accessQuery(),
        '/download-all-pdf/' + folderName
      );

      if (response.status === 404) {
        window.alert(t('downloadAllEmptyError'));
        return;
      }

      if (!response.ok) throw new Error('Status ' + response.status);

      const blob = await response.blob();
      const pdfObjectUrl = URL.createObjectURL(blob);
      printInFrame({ url: pdfObjectUrl, revoke: true });
    } catch (error) {
      window.alert(t('printAllError'));
      console.error('Print all error:', error);
    } finally {
      printAllButton.disabled = false;
    }
  }

  async function loadFiles(showLoading) {
    if (showLoading || lastFileKeys === null) {
      filesStatus.classList.remove('hidden');
      filesStatus.textContent = t('filesLoading');
      filesList.classList.add('hidden');
    }

    try {
      const response = await fetchPublicFileList();

      if (!response.ok) throw new Error('Status ' + response.status);

      const data = await response.json();
      const files = data.files || [];
      currentFileNames = files.slice();
      const newKeys = JSON.stringify(files);

      if (newKeys === lastFileKeys) return;

      const previousFiles = lastFileKeys !== null ? JSON.parse(lastFileKeys) : [];
      lastFileKeys = newKeys;

      if (files.length === 0) {
        hideActiveHoverPreview();
        filesStatus.classList.remove('hidden');
        filesStatus.textContent = t('filesEmpty');
        filesList.classList.add('hidden');
        filesList.innerHTML = '';
        return;
      }

      filesStatus.classList.add('hidden');
      filesList.classList.remove('hidden');
      filesList.innerHTML = buildListMarkup(files, previousFiles);
      bindHoverPreviewInteractions();
    } catch (error) {
      if (showLoading || lastFileKeys === null) {
        filesStatus.classList.remove('hidden');
        filesStatus.textContent = t('filesError');
      }
      console.error('Load files error:', error);
    }
  }

  async function showPreview(encodedFileName) {
    const fileName = decodeURIComponent(encodedFileName);
    const extension = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    const previewUrl = buildAssetUrl('preview', encodedFileName);
    const showAsPdf = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'heic', 'heif'].includes(extension) || isOfficePdfExtension(extension);

    // Direct printen: niet meer naar beneden scrollen (Bekijken opent een groot venster).
    if (!hotStation()) scrollToPreviewSection();

    currentPreviewEncodedFileName = encodedFileName;
    if (typeof window.setImpositionActiveFile === 'function') {
      window.setImpositionActiveFile(encodedFileName);
    }

    if (typeof window.loadFileIntoImpositionPreview === 'function') {
      window.loadFileIntoImpositionPreview(previewUrl);
    }

    if (previewPrintButton) {
      previewPrintButton.disabled = false;
      previewPrintButton.classList.remove('opacity-50', 'cursor-not-allowed');
      previewPrintButton.classList.add('hover:bg-emerald-500');
    }

    previewEmpty.classList.add('hidden');
    previewContent.classList.remove('hidden');
    previewContent.innerHTML = '<p class="text-sm text-zinc-500">' + t('previewLoading') + '</p>';

    const printAction = '<div class="flex justify-end mb-3">'
      + '<button class="soft-btn bg-emerald-600 hover:bg-emerald-500 text-white text-xs px-3 py-1.5" onclick="window.startPrintFlow(\'' + encodedFileName + '\')">'
      + t('printBtnLabel')
      + '</button>'
      + '</div>';

    if (showAsPdf) {
      try {
        if (currentPreviewPdfObjectUrl) {
          URL.revokeObjectURL(currentPreviewPdfObjectUrl);
          currentPreviewPdfObjectUrl = null;
        }

        currentPreviewPdfObjectUrl = await getPdfBlobUrl(encodedFileName);
        previewContent.innerHTML = printAction
          + '<iframe src="' + safePreviewUrl(currentPreviewPdfObjectUrl) + '" class="w-full h-96 rounded-xl border border-zinc-100 bg-white"></iframe>';
      } catch (error) {
        previewContent.innerHTML = '<p class="text-sm text-red-700">' + t('filesError') + '</p>';
      }
      return;
    }

    if (extension === 'pdf') {
      previewContent.innerHTML = printAction
        + '<iframe src="' + safePreviewUrl(previewUrl) + '" class="w-full h-96 rounded-xl border border-zinc-100 bg-white"></iframe>';
      return;
    }

    if (extension === 'txt') {
      try {
        const response = await fetch(buildAssetUrl('textPreview', encodedFileName), {
          headers: hasSecureAssetAccess() ? secureHeaders() : {}
        });
        if (!response.ok) throw new Error('Status ' + response.status);
        const text = await response.text();
        previewContent.innerHTML = printAction
          + '<pre class="text-xs text-zinc-700 whitespace-pre-wrap break-words">' + escapeHtml(text) + '</pre>';
      } catch (error) {
        previewContent.innerHTML = '<p class="text-sm text-red-700">' + t('previewTextError') + '</p>';
      }
      return;
    }

    previewContent.innerHTML = '<p class="text-sm text-zinc-700">' + t('previewUnsupported') + '</p>';
    currentPreviewEncodedFileName = null;
    if (previewPrintButton) {
      previewPrintButton.disabled = true;
      previewPrintButton.classList.add('opacity-50', 'cursor-not-allowed');
      previewPrintButton.classList.remove('hover:bg-emerald-500');
    }
  }

  async function printPreview(encodedFileName) {
    function resolveImpositionPreset(presetId) {
      const presets = {
        full: { cols: 1, rows: 1, centered: false, tileScale: 1 },
        p10x15: { cols: 1, rows: 2, centered: false, tileScale: 1 },
        p13x18: { cols: 2, rows: 1, centered: false, tileScale: 1 },
        p20x25: { cols: 1, rows: 1, centered: true, tileScale: 0.82 },
        p9x13: { cols: 2, rows: 2, centered: false, tileScale: 1 },
        wallet: { cols: 3, rows: 3, centered: false, tileScale: 1 }
      };

      return presets[presetId] || null;
    }

    function resolveImpositionSettings(targetEncodedFileName) {
      const settings = window.FDPImpositionSettings;
      if (!settings || typeof settings !== 'object') return null;
      if (!settings.encodedFileName || settings.encodedFileName !== targetEncodedFileName) return null;

      const preset = resolveImpositionPreset(settings.presetId);
      if (!preset) return null;

      const imageUrl = typeof settings.imageUrl === 'string' ? settings.imageUrl : '';
      if (!imageUrl || !/\.(png|jpe?g|gif|webp|bmp|tiff?|avif|heic|heif)(\?|$)/i.test(imageUrl)) return null;

      const copies = clamp(Number.parseInt(settings.copies, 10) || 1, 1, 200);
      const fitToFrame = settings.fitToFrame !== false;
      const paperSize = settings.paperSize === 'A3' ? 'A3' : 'A4';
      const orientation = settings.orientation === 'landscape' ? 'landscape' : 'portrait';
      // Optioneel (Impose-schaalopties): 'fit' = passend met grootte %, 'fill' = vullen,
      // 'free' = vrij formaat met eigen breedte/hoogte %. Zonder deze velden: oude werking.
      const scaleMode = ['fit', 'fill', 'free'].includes(settings.scaleMode) ? settings.scaleMode : '';
      const scalePct = clamp(Number(settings.scalePct) || 100, 5, 100);
      const freeWidthPct = clamp(Number(settings.freeWidthPct) || 100, 5, 100);
      const freeHeightPct = clamp(Number(settings.freeHeightPct) || 100, 5, 100);

      return {
        imageUrl,
        copies,
        fitToFrame,
        paperSize,
        orientation,
        preset,
        scaleMode,
        scalePct,
        freeWidthPct,
        freeHeightPct,
        impose: settings.impose && typeof settings.impose === 'object' ? settings.impose : null,
        label: settings.presetLabel || settings.presetId || 'Layout'
      };
    }

    function buildImpositionSheetMarkup(layout) {
      const totalSlots = layout.preset.cols * layout.preset.rows;
      let cells = '';

      // Verhouding van één vak op papier (6 mm rand, 2,5 mm tussenruimte), voor de Impose-berekening.
      const a3 = layout.paperSize === 'A3';
      const shortMm = a3 ? 297 : 210;
      const longMm = a3 ? 420 : 297;
      const sheetW = layout.orientation === 'landscape' ? longMm : shortMm;
      const sheetH = layout.orientation === 'landscape' ? shortMm : longMm;
      const cellW = ((sheetW - 12) - 2.5 * (layout.preset.cols - 1)) / layout.preset.cols;
      const cellH = ((sheetH - 12) - 2.5 * (layout.preset.rows - 1)) / layout.preset.rows;
      let imposeCss = '';
      if (layout.impose && typeof window.FDPImposeStyle === 'function') {
        const css = window.FDPImposeStyle(layout.impose, cellW / cellH);
        imposeCss = Object.keys(css).map(function (key) {
          return key.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }) + ':' + css[key];
        }).join(';') + ';';
      }

      for (let index = 0; index < totalSlots; index += 1) {
        const tileStyle = layout.preset.centered
          ? 'width:' + Math.round(layout.preset.tileScale * 100) + '%;height:' + Math.round(layout.preset.tileScale * 100) + '%;'
          : 'width:100%;height:100%;';

        let imageStyle = 'object-fit:' + (layout.fitToFrame ? 'cover' : 'contain') + ';';
        if (imposeCss) {
          imageStyle = imposeCss;
        } else if (layout.scaleMode === 'fit') {
          imageStyle = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);object-fit:contain;'
            + 'width:' + layout.scalePct + '%;height:' + layout.scalePct + '%;';
        } else if (layout.scaleMode === 'free') {
          imageStyle = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);object-fit:fill;'
            + 'width:' + layout.freeWidthPct + '%;height:' + layout.freeHeightPct + '%;';
        } else if (layout.scaleMode === 'fill') {
          imageStyle = 'object-fit:cover;';
        }

        cells += '<div class="slot-wrap">'
          + '<div class="slot" style="' + tileStyle + '">'
          + '<img src="' + escapeHtml(layout.imageUrl) + '" alt="Imposition image" style="' + imageStyle + '">'
          + '</div>'
          + '</div>';
      }

      return '<div class="sheet-grid" style="grid-template-columns:repeat(' + layout.preset.cols + ',1fr);grid-template-rows:repeat(' + layout.preset.rows + ',1fr);">'
        + cells
        + '</div>';
    }

    // Direct printen: het Impose-vel als PDF tekenen (zelfde berekening als de HTML-print),
    // zodat het via "Controleer je print" en de printmappen gaat.
    function impositionCellBox(layout, cellAspect) {
      // Geeft { cx, cy, w, h } in fracties van het vak, de draaiing en object-fit/-position.
      if (layout.impose && typeof window.FDPImposeStyle === 'function') {
        const css = window.FDPImposeStyle(layout.impose, cellAspect);
        const pct = function (v) { return (parseFloat(v) || 0) / 100; };
        const rot = /rotate\((-?[\d.]+)deg\)/.exec(css.transform || '');
        const pos = String(css.objectPosition || '50% 50%').split(/\s+/);
        return { cx: pct(css.left), cy: pct(css.top), w: pct(css.width), h: pct(css.height), rot: rot ? Number(rot[1]) : 0, fit: css.objectFit || 'contain', px: pct(pos[0]), py: pct(pos[1] || pos[0]) };
      }
      if (layout.scaleMode === 'fit') return { cx: 0.5, cy: 0.5, w: layout.scalePct / 100, h: layout.scalePct / 100, rot: 0, fit: 'contain', px: 0.5, py: 0.5 };
      if (layout.scaleMode === 'free') return { cx: 0.5, cy: 0.5, w: layout.freeWidthPct / 100, h: layout.freeHeightPct / 100, rot: 0, fit: 'fill', px: 0.5, py: 0.5 };
      if (layout.scaleMode === 'fill') return { cx: 0.5, cy: 0.5, w: 1, h: 1, rot: 0, fit: 'cover', px: 0.5, py: 0.5 };
      return { cx: 0.5, cy: 0.5, w: 1, h: 1, rot: 0, fit: layout.fitToFrame ? 'cover' : 'contain', px: 0.5, py: 0.5 };
    }

    function loadImageElement(url) {
      return new Promise(function (resolve, reject) {
        const img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('Afbeelding laden mislukt')); };
        img.src = url;
      });
    }

    // Eén JPEG als PDF-pagina (zonder extra bibliotheek).
    function jpegToPdf(jpeg, pxW, pxH, ptW, ptH, pageCount) {
      const pages = Math.max(1, Math.min(99, Number(pageCount) || 1));
      const enc = new TextEncoder();
      const chunks = [];
      const offsets = [];
      let length = 0;
      function add(part) {
        const bytes = typeof part === 'string' ? enc.encode(part) : part;
        chunks.push(bytes);
        length += bytes.length;
      }
      function obj(n, body) { offsets[n] = length; add(n + ' 0 obj\n' + body + '\nendobj\n'); }
      const w = ptW.toFixed(2);
      const h = ptH.toFixed(2);
      const content = 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im0 Do Q';
      add('%PDF-1.4\n');
      obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      // Pagina's: object 6, 7, ... (allemaal hetzelfde vel, de afbeelding staat er één keer in).
      const kids = [];
      for (let i = 0; i < pages; i += 1) kids.push((6 + i) + ' 0 R');
      obj(2, '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pages + ' >>');
      offsets[4] = length;
      add('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + pxW + ' /Height ' + pxH + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>\nstream\n');
      add(jpeg);
      add('\nendstream\nendobj\n');
      obj(5, '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
      for (let i = 0; i < pages; i += 1) {
        obj(6 + i, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
      }
      const total = 6 + pages;
      const xref = length;
      let table = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
      for (let n = 1; n < total; n += 1) table += String(offsets[n] || 0).padStart(10, '0') + (offsets[n] ? ' 00000 n \n' : ' 65535 f \n');
      add(table + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
      return new Blob(chunks, { type: 'application/pdf' });
    }

    async function renderImpositionPdf(layout) {
      const dpi = 200;
      const pxPerMm = dpi / 25.4;
      const a3 = layout.paperSize === 'A3';
      const shortMm = a3 ? 297 : 210;
      const longMm = a3 ? 420 : 297;
      const landscape = layout.orientation === 'landscape';
      const sheetW = landscape ? longMm : shortMm;
      const sheetH = landscape ? shortMm : longMm;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(sheetW * pxPerMm);
      canvas.height = Math.round(sheetH * pxPerMm);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const img = await loadImageElement(layout.imageUrl);
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;

      const cols = layout.preset.cols;
      const rows = layout.preset.rows;
      const cellW = ((sheetW - 12) - 2.5 * (cols - 1)) / cols;
      const cellH = ((sheetH - 12) - 2.5 * (rows - 1)) / rows;
      const tile = layout.preset.centered ? layout.preset.tileScale : 1;
      const box = impositionCellBox(layout, cellW / cellH);

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const slotW = cellW * tile * pxPerMm;
          const slotH = cellH * tile * pxPerMm;
          const slotX = (6 + c * (cellW + 2.5)) * pxPerMm + (cellW * pxPerMm - slotW) / 2;
          const slotY = (6 + r * (cellH + 2.5)) * pxPerMm + (cellH * pxPerMm - slotH) / 2;
          ctx.save();
          ctx.beginPath();
          ctx.rect(slotX, slotY, slotW, slotH);
          ctx.clip();
          ctx.translate(slotX + box.cx * slotW, slotY + box.cy * slotH);
          ctx.rotate(box.rot * Math.PI / 180);
          const bw = box.w * slotW;
          const bh = box.h * slotH;
          ctx.beginPath();
          ctx.rect(-bw / 2, -bh / 2, bw, bh);
          ctx.clip();
          let dw = bw;
          let dh = bh;
          if (box.fit === 'contain' || box.fit === 'cover') {
            const s = box.fit === 'contain' ? Math.min(bw / iw, bh / ih) : Math.max(bw / iw, bh / ih);
            dw = iw * s;
            dh = ih * s;
          }
          ctx.drawImage(img, -bw / 2 + (bw - dw) * box.px, -bh / 2 + (bh - dh) * box.py, dw, dh);
          ctx.restore();
          // Lichte snijrand, zoals op de gewone print.
          ctx.strokeStyle = '#d4d4d8';
          ctx.lineWidth = Math.max(1, 0.26 * pxPerMm);
          ctx.strokeRect(slotX, slotY, slotW, slotH);
        }
      }

      const jpegBlob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.92); });
      const jpeg = new Uint8Array(await jpegBlob.arrayBuffer());
      const ptPerMm = 72 / 25.4;
      // Geeft een functie terug: aantal exemplaren -> PDF (zonder de server, dus direct).
      return function (copies) {
        return jpegToPdf(jpeg, canvas.width, canvas.height, sheetW * ptPerMm, sheetH * ptPerMm, copies);
      };
    }

    function printImpositionLayout(layout) {
      // Direct printen (hotFolderPrint): als PDF door "Controleer je print" en de printmappen.
      if (hotFolderOn({ url: layout.imageUrl })) {
        return renderImpositionPdf(layout).then(function (build) {
          return printHotFolder({
            url: URL.createObjectURL(build(1)),
            revoke: true,
            fixed: { paper: layout.paperSize === 'A3' ? 'a3' : 'a4', copies: layout.copies, build: build }
          });
        }).catch(function (error) {
          console.error('Impose to PDF error:', error);
          return printImpositionLayoutHtml(layout);
        });
      }
      return printImpositionLayoutHtml(layout);
    }

    function printImpositionLayoutHtml(layout) {

      const isA3 = layout.paperSize === 'A3';
      const shortEdgeMm = isA3 ? 297 : 210;
      const longEdgeMm = isA3 ? 420 : 297;
      const isLandscape = layout.orientation === 'landscape';
      const sheetDimensions = {
        width: (isLandscape ? longEdgeMm : shortEdgeMm) + 'mm',
        height: (isLandscape ? shortEdgeMm : longEdgeMm) + 'mm'
      };

      let pagesMarkup = '';
      for (let pageIndex = 0; pageIndex < layout.copies; pageIndex += 1) {
        pagesMarkup += '<section class="print-page">'
          + '<div class="sheet" style="width:' + sheetDimensions.width + ';height:' + sheetDimensions.height + ';">'
          + buildImpositionSheetMarkup(layout)
          + '</div>'
          + '</section>';
      }

      const html = '<!doctype html><html><head><title>Print Layout</title>'
        + '<style>'
        + '@page{size:' + layout.paperSize + ' ' + layout.orientation + ';margin:0;}'
        + 'html,body{margin:0;padding:0;background:#f4f4f5;font-family:Arial,sans-serif;}'
        + '.print-page{min-height:100vh;display:flex;align-items:center;justify-content:center;page-break-after:always;padding:8mm;box-sizing:border-box;}'
        + '.print-page:last-child{page-break-after:auto;}'
        + '.sheet{background:#fff;box-shadow:0 0 0 1px rgba(15,23,42,.18);padding:6mm;box-sizing:border-box;display:block;}'
        + '.sheet-grid{width:100%;height:100%;display:grid;gap:2.5mm;}'
        + '.slot-wrap{width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;}'
        + '.slot{position:relative;overflow:hidden;border:1px solid #d4d4d8;background:#fafafa;}'
        + '.slot img{display:block;width:100%;height:100%;}'
        + '@media print{html,body{background:#fff;} .print-page{padding:0;min-height:auto;align-items:flex-start;justify-content:center;} .sheet{box-shadow:none;}}'
        + '</style></head><body>'
        + pagesMarkup
        + '</body></html>';

      return printInFrame({ html: html });
    }

    const impositionLayout = resolveImpositionSettings(encodedFileName);
    // Direct printen: Impose alleen als de klant het zelf heeft toegepast. Anders is een
    // foto gewoon een bestand en kiest de klant formaat en passend/ware grootte.
    const imposeApplied = !!(window.FDPImpositionSettings && window.FDPImpositionSettings.applied);
    if (impositionLayout && (imposeApplied || !hotFolderOn({ url: impositionLayout.imageUrl }))) {
      return printImpositionLayout(impositionLayout);
    }

    const fileName = decodeURIComponent(encodedFileName);
    const extension = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';

    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'pdf'].includes(extension) || isOfficePdfExtension(extension)) {
      const shouldConvertToPdf = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'heic', 'heif'].includes(extension) || isOfficePdfExtension(extension);
      const printableUrl = shouldConvertToPdf
        ? (currentPreviewPdfObjectUrl
          || (prefetchPdfUrlByName.has(encodedFileName) ? await prefetchPdfUrlByName.get(encodedFileName).catch(function () { return getPdfBlobUrl(encodedFileName); }) : null)
          || await getPdfBlobUrl(encodedFileName))
        : buildAssetUrl('preview', encodedFileName);
      // currentPreviewPdfObjectUrl wordt nog door de voorbeeldweergave gebruikt,
      // dus die niet vrijgeven.
      return printInFrame({ url: printableUrl });
    }

    if (extension === 'txt') {
      try {
        const response = await fetch(buildAssetUrl('textPreview', encodedFileName));
        if (!response.ok) throw new Error('Status ' + response.status);
        const text = await response.text();
        return printInFrame({ html: '<!doctype html><html><head><title>' + escapeHtml(fileName) + '</title><style>@page { margin: 0; } * { margin: 0; padding: 0; } body { margin: 0; padding: 1cm; font-family: monospace; white-space: pre-wrap; word-break: break-word; } @media print { * { margin: 0 !important; padding: 0 !important; } body { margin: 0 !important; padding: 1cm !important; } }</style></head><body><pre>' + escapeHtml(text) + '</pre></body></html>' });
      } catch (error) {
        console.error('Print text error:', error);
      }
    }
  }

  async function startPrintFlow(encodedFileName) {
    await showPreview(encodedFileName);
    return printPreview(encodedFileName);
  }

  async function openLayoutEditor(encodedFileName) {
    if (encodedFileName) {
      await showPreview(encodedFileName);
      return;
    }

    if (!currentPreviewEncodedFileName && currentFileNames[0]) {
      await showPreview(encodeURIComponent(currentFileNames[0]));
    }
  }

  async function deleteFile(encodedFileName) {
    if (!window.confirm(t('deleteConfirm'))) return;

    try {
      if (!hasSecureFetchAccess()) {
        const publicResponse = await fetch('/delete/' + folderName + '/' + encodedFileName, { method: 'DELETE' });
        if (!publicResponse.ok) throw new Error('Status ' + publicResponse.status);
      } else {
        const secureResponse = await fetch(currentAccessCode ? '/secure/delete/' + folderName + '/' + encodedFileName + accessQuery() : '/secure/delete/' + folderName + '/' + encodedFileName, {
          method: 'DELETE',
          headers: secureHeaders()
        });
        if (!secureResponse.ok) throw new Error('Status ' + secureResponse.status);
      }

      lastFileKeys = null;
      await loadFiles(true);
    } catch (error) {
      window.alert(t('deleteError'));
      console.error('Delete error:', error);
    }
  }

  async function newSession(options) {
    const skipConfirm = Boolean(options && options.skipConfirm);

    if (!skipConfirm && !confirm(t('newSessionConfirm'))) {
      return;
    }

    try {
      // Always clear the full folder for privacy between customers.
      if (hasSecureFetchAccess()) {
        await fetch(currentAccessCode ? '/secure/delete-all/' + folderName + accessQuery() : '/secure/delete-all/' + folderName, {
          method: 'DELETE',
          headers: secureHeaders()
        });
      }

      await fetch('/delete-all/' + folderName, { method: 'DELETE' });
    } catch (error) {
      console.error('Delete all error:', error);
    }

    localStorage.removeItem(uploaderTokenKey);
    currentAccessCode = '';

    try {
      currentAccessCode = await createSessionAccessCode();
    } catch (error) {
      console.error('Create session access code error:', error);
      currentAccessCode = '';
    }

    const uploadUrl = buildUploadUrl(currentAccessCode);
    if (uploadLink) {
      uploadLink.href = uploadUrl;
    }
    setQrWithFallback(qrImage, uploadUrl);
    resetPreview();
    filesList.innerHTML = '';
    filesList.classList.add('hidden');
    filesStatus.classList.remove('hidden');
    filesStatus.textContent = t('filesLoading');
    lastFileKeys = null;

    await loadFiles(true);
  }

  const baseNewSession = newSession;
  async function restartSessionFromTimeout() {
    await baseNewSession({ skipConfirm: true });
  }

  // sessionTimeout: false in de paginaconfig zet het venster "Ben je klaar met je
  // sessie?" (automatisch herstarten na een paar minuten) uit.
  const sessionTimeoutApi = config.sessionTimeout === false
    ? { start: function () {}, refresh: function () {}, restartTimer: function () {}, wrapRestart: function (fn) { return fn; } }
    : window.createSessionTimeoutController({
      translate: t,
      restartSession: restartSessionFromTimeout,
      minimumMs: 5 * 60 * 1000,
      responseMs: 60 * 1000
    });

  newSession = sessionTimeoutApi.wrapRestart(baseNewSession);
  // ---------------------------------------------------------------------------
  // Bekijken als groot venster (stations met hotFolderPrint), in plaats van het
  // voorbeeld onderaan de pagina waar de klant naartoe moest scrollen.
  // ---------------------------------------------------------------------------
  function hotStation() {
    const timerApi = window.FDPStationTimer;
    const station = timerApi && timerApi.getStation ? timerApi.getStation() : null;
    return !!(station && station.hotFolderPrint);
  }

  function syncPreviewSection() {
    const title = document.getElementById('preview-title');
    const section = title ? title.closest('section') : null;
    if (section) section.style.display = hotStation() ? 'none' : '';
  }
  window.addEventListener('fdp-station-status', syncPreviewSection);

  async function openViewer(encodedFileName) {
    const en = typeof currentLanguage !== 'undefined' && currentLanguage === 'en';
    const text = en
      ? { close: 'Close', print: 'Print', arrange: 'Arrange', loading: 'Loading…' }
      : { close: 'Sluiten', print: 'Printen', arrange: 'Opmaken', loading: 'Laden…' };
    const fileName = decodeURIComponent(encodedFileName);
    const previous = document.getElementById('fdp-viewer');
    if (previous) previous.remove();
    if (!document.getElementById('fdp-viewer-style')) {
      const style = document.createElement('style');
      style.id = 'fdp-viewer-style';
      style.textContent = ''
        + '#fdp-viewer{position:fixed;inset:0;z-index:2147482500;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:1.5vh 1.5vw;opacity:0;transition:opacity .2s ease;touch-action:manipulation}'
        + '#fdp-viewer.is-open{opacity:1}'
        + '#fdp-viewer .v-card{background:#fff;border-radius:22px;width:min(1300px,98vw);height:min(96vh,1500px);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.35);transform:translateY(14px) scale(.98);transition:transform .25s ease}'
        + '#fdp-viewer.is-open .v-card{transform:none}'
        + '#fdp-viewer .v-head{display:flex;align-items:center;gap:16px;padding:14px 22px 10px}'
        + '#fdp-viewer .v-name{flex:1;min-width:0;margin:0;font-size:1.4rem;font-weight:800;color:#18181b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
        + '#fdp-viewer .v-x{width:64px;height:64px;border-radius:999px;border:0;background:#f4f4f5;color:#18181b;font-size:2rem;font-weight:700;cursor:pointer;flex:none}'
        + '#fdp-viewer .v-body{flex:1;min-height:0;margin:0 22px;border:1px solid #e4e4e7;border-radius:14px;background:#f4f4f5;display:flex;align-items:center;justify-content:center;overflow:auto}'
        + '#fdp-viewer .v-body iframe{width:100%;height:100%;border:0}'
        + '#fdp-viewer .v-body pre{align-self:stretch;margin:0;padding:18px;background:#fff;font-size:1rem;white-space:pre-wrap;word-break:break-word}'
        + '#fdp-viewer .v-body p{font-size:1.2rem;font-weight:700;color:#52525b}'
        + '#fdp-viewer .v-bar{display:flex;justify-content:flex-end;gap:16px;padding:14px 22px 18px}'
        + '#fdp-viewer .v-btn{min-height:76px;min-width:200px;border:0;border-radius:999px;font-size:1.35rem;font-weight:800;cursor:pointer;padding:0 34px}'
        + '#fdp-viewer .v-close{background:#e4e4e7;color:#18181b}'
        + '#fdp-viewer .v-arrange{background:#fff7ed;color:#c2410c;border:3px solid #fed7aa}'
        + '#fdp-viewer .v-print{background:#16a34a;color:#fff}'
        + '@media (prefers-reduced-motion:reduce){#fdp-viewer,#fdp-viewer .v-card{transition:none}}';
      document.head.appendChild(style);
    }
    const canArrange = typeof window.fdpCanArrange === 'function' && window.fdpCanArrange(fileName);
    const overlay = document.createElement('div');
    overlay.id = 'fdp-viewer';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = '<div class="v-card"><div class="v-head"><h2 class="v-name"></h2>'
      + '<button type="button" class="v-x" data-v="close" aria-label="' + text.close + '">&times;</button></div>'
      + '<div class="v-body"><p>' + text.loading + '</p></div>'
      + '<div class="v-bar">'
      + '<button type="button" class="v-btn v-close" data-v="close">' + text.close + '</button>'
      + (canArrange ? '<button type="button" class="v-btn v-arrange" data-v="arrange">' + text.arrange + '</button>' : '')
      + '<button type="button" class="v-btn v-print" data-v="print">' + text.print + '</button>'
      + '</div></div>';
    overlay.querySelector('.v-name').textContent = fileName;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add('is-open'); });

    function close() {
      overlay.classList.remove('is-open');
      setTimeout(function () { overlay.remove(); }, 200);
    }
    overlay.addEventListener('click', function (event) {
      const button = event.target.closest ? event.target.closest('[data-v]') : null;
      if (!button && event.target === overlay) { close(); return; }
      if (!button) return;
      const action = button.getAttribute('data-v');
      close();
      if (action === 'print') startPrintFlow(encodedFileName);
      if (action === 'arrange' && typeof window.fdpOpenImpose === 'function') window.fdpOpenImpose(fileName);
    });

    // Het voorbeeld wordt nog steeds (onzichtbaar) onderaan opgebouwd: Impose en
    // Printen gebruiken dat. Daarna tonen we hetzelfde hier groot.
    await showPreview(encodedFileName);
    if (!overlay.isConnected) return;
    const body = overlay.querySelector('.v-body');
    const frame = previewContent.querySelector('iframe');
    const pre = previewContent.querySelector('pre');
    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(ext)) {
      // Foto: direct de afbeelding tonen (scherper en sneller dan als PDF).
      body.innerHTML = '<img alt="" style="max-width:100%;max-height:100%;object-fit:contain;background:#fff;box-shadow:0 4px 16px rgba(0,0,0,.15)">';
      body.querySelector('img').src = buildAssetUrl('preview', encodedFileName);
    } else if (frame && frame.src) {
      const src = frame.src.split('#')[0];
      body.innerHTML = '<iframe title="' + escapeHtml(fileName) + '"></iframe>';
      body.querySelector('iframe').src = src + '#toolbar=0&navpanes=0&view=FitH';
    } else if (pre) {
      body.innerHTML = '';
      body.appendChild(pre.cloneNode(true));
    } else {
      body.innerHTML = previewContent.innerHTML;
    }
  }
  window.fdpOpenViewer = openViewer;
  window.showPreview = showPreview;
  window.startPrintFlow = startPrintFlow;
  window.openLayoutEditor = openLayoutEditor;
  window.printPreview = printPreview;
  window.deleteFile = deleteFile;
  // Lijst direct verversen (bijv. na het opslaan van een bewerkt Word-bestand).
  window.FDPReloadFiles = function () { lastFileKeys = null; return loadFiles(false); };

  // Downloads printen: een bestand uit mail/chat/website dat de balk op de pc heeft gestuurd.
  // Eerst de lijst verversen, dan direct "Controleer je print" openen.
  const openedFileIds = new Set();
  window.addEventListener('fdp-open-file', async function (event) {
    const info = event.detail || {};
    if (!info.id || !info.name || openedFileIds.has(info.id)) return;
    openedFileIds.add(info.id);
    try {
      await fetch('/station/opened/' + encodeURIComponent(folderName), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: info.id })
      });
    } catch (error) { /* de server vergeet het na 3 minuten vanzelf */ }
    try {
      lastFileKeys = null;
      await loadFiles(false);
      if (document.getElementById('fdp-hot')) return; // klant is al met een print bezig
      await printPreview(encodeURIComponent(info.name));
    } catch (error) {
      console.error('Download openen mislukt:', error);
    }
  });

  if (previewPrintButton) {
    previewPrintButton.addEventListener('click', function () {
      if (!currentPreviewEncodedFileName) return;
      startPrintFlow(currentPreviewEncodedFileName);
    });
  }

  document.getElementById('new-session-btn').addEventListener('click', newSession);
  if (finishButton) {
    finishButton.addEventListener('click', newSession);
  }

  languageToggle.addEventListener('click', function () {
    currentLanguage = currentLanguage === 'nl' ? 'en' : 'nl';
    localStorage.setItem(languageKey, currentLanguage);
    applyLanguage();
    sessionTimeoutApi.refresh();
    lastFileKeys = null;
    loadFiles(true);
  });

  refreshButton.addEventListener('click', function () {
    lastFileKeys = null;
    loadFiles(true);
  });

  if (downloadAllButton) {
    downloadAllButton.addEventListener('click', downloadAllFiles);
  }

  if (printAllButton) {
    printAllButton.addEventListener('click', printAllFiles);
  }

  applyLanguage();
  window.addEventListener('scroll', hideActiveHoverPreview, true);
  window.addEventListener('resize', hideActiveHoverPreview);
  ensureFallbackButtons();
  setText('copy-hero-label', copyLabel);
  setText('uploads-subtitle', copyLabel);
  setQrCode();
  resetPreview();
  loadFiles(true);
  sessionTimeoutApi.start();
  window.setInterval(function () {
    loadFiles(false);
  }, 2500);
})();