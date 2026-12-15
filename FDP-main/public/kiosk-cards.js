// Duidelijker kioskscherm (eerst alleen op de teststation).
//
// - Elk bestand: één grote groene "Printen", daaronder "Bekijken" en alleen wat
//   bij dat soort bestand past (Word: Aanpassen, PDF/foto: Formaat), de rest
//   onder "⋯" (Downloaden, Opslaan als PDF voor Word, Verwijderen met ongedaan maken).
// - Vaste printbalk onderin zodra een bestand gekozen is.
// - Werkbalk: "Alles printen" + "⋯ Meer" (Alles downloaden, Impose, Labels combineren).
// - Stappenbalk 1-2-3, leeg scherm dat naar de QR-code wijst, korte meldingen.
// - Labels/tickets (PDF): Formaat (hele/halve/kwart pagina, 1/2/4 keer, A4/A3,
//   richting) en meerdere labels combineren op één vel. Kleine PDF's (labels)
//   openen bij Printen eerst dit venster, met Kwart pagina al gekozen.
// Laden NA kiosk-office.js en kiosk-touch.js.
(function () {
  const config = window.FDPFilesPageConfig || {};
  const folder = config.folderName;
  const list = document.getElementById('files-list');
  const timer = window.FDPStationTimer;
  if (!folder || !list) return;
  document.documentElement.classList.add('fdp-cards');

  // ------------------------------------------------------------------ teksten
  const texts = {
    nl: {
      print: 'Printen', view: 'Bekijken', edit: 'Aanpassen', format: 'Formaat', more: 'Meer opties',
      arrange: 'Opmaken', editText: 'Bewerken', moreShort: 'Meer',
      download: 'Downloaden', savePdf: 'Opslaan als PDF', remove: 'Verwijderen',
      removed: 'Bestand verwijderd', undo: 'Ongedaan maken',
      sent: 'Naar de printer gestuurd', sentSub: 'Haal je print op bij de printer naast je.',
      chosen: 'Gekozen bestand', printAll: 'Alles printen', toolbarMore: 'Meer',
      downloadAll: 'Alles downloaden', impose: 'Foto-indeling (Impose)', combine: 'Labels combineren',
      step1: 'Stuur je bestanden', step2: 'Kies en print', step3: 'Klaar en afrekenen',
      emptyTitle: 'Scan de QR-code met je telefoon', emptyText: 'Kies je bestanden. Ze verschijnen hier vanzelf.',
      label: 'Label',
      fmtTitle: 'Formaat kiezen', paper: 'Papier', orient: 'Richting', auto: 'Automatisch', autoSub: 'past het best',
      portrait: 'Staand', landscape: 'Liggend', size: 'Grootte op het vel', full: 'Hele vel', half: 'Halve pagina', quarter: 'Kwart pagina',
      times: 'Hoe vaak op het vel', once: '1 keer', twice: '2 keer', four: '4 keer', cancel: 'Annuleren',
      labelHint: 'Dit lijkt een verzendlabel of ticket. We hebben Kwart pagina en de beste richting gekozen, dan blijft de barcode goed leesbaar.',
      sheets: '{n} vel {paper}', sheetsMany: '{n} vellen {paper}', preparing: 'Vel klaarmaken…',
      cmbTitle: 'Labels combineren', cmbPick: 'Tik aan welke op het vel moeten.', perSheet: 'Labels per vel',
      per2: '2 per vel', per2Sub: 'halve pagina', per4: '4 per vel', per4Sub: 'kwart pagina',
      cmbHelp: 'Op A4: 2 per vel = A5, 4 per vel = A6. Op A3: 2 per vel = A4, 4 per vel = A5.',
      cmbCount: '{n} labels', banner: 'Je hebt {n} labels. Samen op één vel printen? Dat bespaart papier.',
      pickOne: 'Kies minstens één label.', failed: 'Het vel kon niet gemaakt worden.'
    },
    en: {
      print: 'Print', view: 'View', edit: 'Edit', format: 'Size', more: 'More options',
      arrange: 'Arrange', editText: 'Edit', moreShort: 'More',
      download: 'Download', savePdf: 'Save as PDF', remove: 'Delete',
      removed: 'File deleted', undo: 'Undo',
      sent: 'Sent to the printer', sentSub: 'Collect your print at the printer next to you.',
      chosen: 'Selected file', printAll: 'Print all', toolbarMore: 'More',
      downloadAll: 'Download all', impose: 'Photo layout (Impose)', combine: 'Combine labels',
      step1: 'Send your files', step2: 'Choose and print', step3: 'Done and pay',
      emptyTitle: 'Scan the QR code with your phone', emptyText: 'Choose your files. They appear here automatically.',
      label: 'Label',
      fmtTitle: 'Choose size', paper: 'Paper', orient: 'Orientation', auto: 'Automatic', autoSub: 'best fit',
      portrait: 'Portrait', landscape: 'Landscape', size: 'Size on the sheet', full: 'Full sheet', half: 'Half page', quarter: 'Quarter page',
      times: 'How many on the sheet', once: '1 time', twice: '2 times', four: '4 times', cancel: 'Cancel',
      labelHint: 'This looks like a shipping label or ticket. We chose Quarter page and the best orientation, so the barcode stays readable.',
      sheets: '{n} sheet {paper}', sheetsMany: '{n} sheets {paper}', preparing: 'Preparing sheet…',
      cmbTitle: 'Combine labels', cmbPick: 'Tap the ones to put on the sheet.', perSheet: 'Labels per sheet',
      per2: '2 per sheet', per2Sub: 'half page', per4: '4 per sheet', per4Sub: 'quarter page',
      cmbHelp: 'On A4: 2 per sheet = A5, 4 per sheet = A6. On A3: 2 per sheet = A4, 4 per sheet = A5.',
      cmbCount: '{n} labels', banner: 'You have {n} labels. Print them together on one sheet? Saves paper.',
      pickOne: 'Choose at least one label.', failed: 'The sheet could not be made.'
    }
  };
  function lang() {
    try { return localStorage.getItem('fdp-lang') === 'en' ? 'en' : 'nl'; } catch (error) { return 'nl'; }
  }
  function t(key, vars) {
    let s = texts[lang()][key] || texts.nl[key] || key;
    Object.keys(vars || {}).forEach(function (k) { s = s.replace('{' + k + '}', vars[k]); });
    return s;
  }
  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  // ------------------------------------------------------------------ iconen
  // Bewegende pictogrammen (direct printen / teststation): laten zien wat de knop doet.
  const liveIcon = {
    print: '<svg class="fdp-li fdp-li--print" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<g class="fdp-li__paper"><path d="M8 13h8v8H8z" fill="currentColor" fill-opacity=".25"/><path d="M10 16h4M10 18.5h3"/></g>'
      + '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>',
    view: '<svg class="fdp-li fdp-li--view" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<g class="fdp-li__eye"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle class="fdp-li__pupil" cx="12" cy="12" r="3"/></g></svg>',
    arrange: '<svg class="fdp-li fdp-li--arrange" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="m6 16 4-4 3 3 2-2 3 3"/>'
      + '<g class="fdp-li__crop"><path d="M3 7V3h4M21 7V3h-4M3 17v4h4M21 17v4h-4"/></g></svg>',
    editText: '<svg class="fdp-li fdp-li--edit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<path class="fdp-li__line" d="M3 21h11"/><g class="fdp-li__pen"><path d="M15.5 4.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></g></svg>',
    more: '<svg class="fdp-li fdp-li--more" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>'
  };

  const icon = {
    print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="6" y="14" width="12" height="7" rx="1"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>',
    photo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>'
  };

  // ------------------------------------------------------------------ stijl
  const style = document.createElement('style');
  style.textContent = [
    // oude knoppen weg, nieuwe acties
    '.fdp-cards #files-list .file-actions-row,.fdp-cards #files-list .fdp-office-row{display:none !important}',
    '.fdp-cards #files-list li.upload-item.fdp-pending-delete{display:none !important}',
    '.fdp-act{display:flex;flex-direction:column;gap:8px;padding:.5rem .7rem .8rem}',
    '.fdp-album #files-list .fdp-act{order:3}',
    '.fdp-act__print{position:relative !important;display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:58px;border:0;border-radius:16px;',
    'background:#16a34a;color:#fff;font:800 1.15rem Manrope,system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 16px rgba(22,163,74,.3);transition:transform .12s ease,background .15s ease}',
    '.fdp-act__print:active{transform:scale(.97);background:#15803d}',
    '.fdp-act__print svg{width:24px;height:24px}',
    '.fdp-act__row{display:flex;gap:5px}',
    '.fdp-act__btn{position:relative !important;flex:1;min-width:0;min-height:46px;border:1px solid #d4d4d8;border-radius:12px;background:#fff;color:#18181b;',
    'font:700 .84rem Manrope,system-ui,sans-serif;letter-spacing:-.01em;cursor:pointer;padding:0 .2rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.fdp-act__btn:active{transform:scale(.97)}',
    '.fdp-act__btn--edit,.fdp-act__btn--format{flex:1.3}',
    '.fdp-act__btn--edit{border-color:#bfdbfe;background:#eff6ff;color:#1d4ed8}',
    '.fdp-act__btn--format{border-color:#fed7aa;background:#fff7ed;color:#c2410c}',
    '.fdp-act__more{position:relative !important;flex:0 0 40px;min-height:46px;border:1px solid #d4d4d8;border-radius:12px;background:#fff;color:#52525b;font:800 1.3rem Manrope,system-ui,sans-serif;line-height:1;cursor:pointer}',
    '.fdp-label-chip{position:absolute;left:.5rem;top:.5rem;z-index:2;border-radius:999px;background:#1d4ed8;color:#fff;font:800 .72rem Manrope,system-ui,sans-serif;letter-spacing:.06em;padding:.2rem .55rem;text-transform:uppercase}',
    // menu
    '.fdp-menu{position:fixed;z-index:2147481000;min-width:15rem;background:#fff;border-radius:18px;box-shadow:0 18px 40px rgba(0,0,0,.2);padding:8px;display:flex;flex-direction:column;',
    'font-family:Manrope,system-ui,sans-serif;opacity:0;transform:translateY(-6px) scale(.98);pointer-events:none;transition:opacity .15s ease,transform .15s ease}',
    '.fdp-menu.is-open{opacity:1;transform:none;pointer-events:auto}',
    '.fdp-menu__item{position:relative !important;display:flex;align-items:center;gap:12px;min-height:56px;border:0;border-radius:12px;background:#fff;padding:0 16px;font:700 1.05rem Manrope,system-ui,sans-serif;color:#18181b;text-align:left;cursor:pointer;text-decoration:none}',
    '.fdp-menu__item:active{background:#f4f4f5}',
    '.fdp-menu__item svg{width:22px;height:22px;flex:none}',
    '.fdp-menu__item--danger{color:#b91c1c}',
    '.fdp-menu__sep{height:1px;background:#e4e4e7;margin:6px 10px}',
    '.fdp-menu-backdrop{position:fixed;inset:0;z-index:2147480999;display:none}',
    '.fdp-menu-backdrop.is-open{display:block}',
    // werkbalk
    '.fdp-cards #refresh-files,.fdp-cards #download-all-files,.fdp-cards #open-edit-layout-modal,.fdp-cards #new-session-btn{display:none !important}',
    '.fdp-cards #print-all-files{position:relative !important;min-height:52px !important;padding:0 1.2rem !important;border-radius:14px !important;background:#fff !important;color:#15803d !important;border:2px solid #16a34a !important;box-shadow:none !important;font-weight:800 !important;font-size:1rem !important}',
    '.fdp-toolbar-more{position:relative !important;min-height:52px;padding:0 1.1rem;border:1px solid #d4d4d8;border-radius:14px;background:#fff;color:#3f3f46;font:700 1rem Manrope,system-ui,sans-serif;cursor:pointer}',
    // stappen
    '.fdp-steps{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin:0 0 4px;font-family:Manrope,system-ui,sans-serif}',
    '.fdp-step{display:flex;align-items:center;gap:10px;border-radius:999px;background:#fff;color:#71717a;padding:8px 18px 8px 8px;font-weight:700;font-size:1rem;box-shadow:0 2px 8px rgba(0,0,0,.05);transition:background .3s ease,color .3s ease}',
    '.fdp-step__n{width:32px;height:32px;border-radius:50%;background:#e4e4e7;color:#52525b;display:flex;align-items:center;justify-content:center;font-weight:800}',
    '.fdp-step__n svg{width:16px;height:16px}',
    '.fdp-step.is-now{background:#16a34a;color:#fff;font-weight:800;box-shadow:0 6px 16px rgba(22,163,74,.3)}',
    '.fdp-step.is-now .fdp-step__n{background:#fff;color:#15803d}',
    '.fdp-step.is-done .fdp-step__n{background:#dcfce7;color:#15803d}',
    // leeg
    '.fdp-empty{display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px;min-height:22rem;padding:2rem 1rem;font-family:Manrope,system-ui,sans-serif}',
    '.fdp-is-empty .fdp-empty{display:flex}',
    '.fdp-is-empty #files-status{display:none !important}',
    '.fdp-is-empty #print-all-files,.fdp-is-empty .fdp-toolbar-more{display:none !important}',
    '.fdp-empty__arrow{width:72px;height:72px;border-radius:50%;background:#fef2f2;color:#dc2626;display:flex;align-items:center;justify-content:center;animation:fdpNudge 1.6s ease-in-out infinite}',
    '.fdp-empty__arrow svg{width:36px;height:36px}',
    '.fdp-empty__title{margin:0;font-size:1.9rem;line-height:1.15;font-weight:800;color:#18181b;max-width:22rem}',
    '.fdp-empty__text{margin:0;font-size:1.1rem;color:#52525b;max-width:22rem}',
    '@keyframes fdpNudge{0%,100%{transform:translateX(0)}50%{transform:translateX(-10px)}}',
    '.fdp-is-empty #qr-image{animation:fdpQrGlow 2.2s ease-in-out infinite}',
    '@keyframes fdpQrGlow{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}50%{box-shadow:0 0 0 10px rgba(255,255,255,.55)}}',
    // printbalk
    '.fdp-printbar{position:fixed !important;left:50%;bottom:20px;z-index:2147479000;display:flex;align-items:center;gap:14px;max-width:min(560px,calc(100vw - 840px));min-width:300px;',
    'background:#18181b;color:#fff;border-radius:20px;padding:10px 10px 10px 20px;box-shadow:0 18px 40px rgba(0,0,0,.35);font-family:Manrope,system-ui,sans-serif;',
    'transform:translate(-50%,140%);opacity:0;pointer-events:none;transition:transform .35s cubic-bezier(.2,.9,.3,1.1),opacity .25s ease}',
    '.fdp-printbar.is-open{transform:translate(-50%,0);opacity:1;pointer-events:auto}',
    '.fdp-printbar__name{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
    '.fdp-printbar__name small{font-size:.75rem;font-weight:700;color:#a1a1aa}',
    '.fdp-printbar__name strong{font-size:1rem;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.fdp-printbar .fdp-act__print{width:auto;padding:0 26px;flex:none}',
    'body.fdp-kiosk-locked .fdp-printbar{display:none}',
    '@media (max-width:1100px){.fdp-printbar{max-width:calc(100vw - 32px);bottom:96px}}',
    // meldingen
    '.fdp-ui-toast{position:fixed;left:50%;bottom:104px;z-index:2147482600;display:flex;align-items:center;gap:14px;max-width:calc(100vw - 2rem);border-radius:16px;',
    'padding:12px 12px 12px 18px;background:#18181b;color:#fff;font-family:Manrope,system-ui,sans-serif;box-shadow:0 14px 30px rgba(0,0,0,.3);',
    'transform:translate(-50%,20px);opacity:0;pointer-events:none;transition:opacity .25s ease,transform .3s ease}',
    '.fdp-ui-toast.is-open{transform:translate(-50%,0);opacity:1;pointer-events:auto}',
    '.fdp-ui-toast--ok{background:#15803d;padding:14px 20px}',
    '.fdp-ui-toast__icon{width:40px;height:40px;border-radius:50%;background:#fff;color:#15803d;display:flex;align-items:center;justify-content:center;flex:none}',
    '.fdp-ui-toast__icon svg{width:22px;height:22px}',
    '.fdp-ui-toast strong{display:block;font-size:1.05rem}',
    '.fdp-ui-toast span{display:block;font-size:.9rem;opacity:.9}',
    '.fdp-ui-toast button{position:relative !important;min-height:48px;padding:0 18px;border:0;border-radius:12px;background:#fff;color:#18181b;font:800 .95rem Manrope,system-ui,sans-serif;cursor:pointer}',
    // labelbanner
    '.fdp-label-banner[hidden]{display:none !important}',
    '.fdp-label-banner{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 0 12px;border-radius:16px;background:#eff6ff;border:1px solid #bfdbfe;padding:10px 10px 10px 14px;font-family:Manrope,system-ui,sans-serif}',
    '.fdp-label-banner span{display:flex;align-items:center;gap:10px;font-weight:700;color:#1e3a8a;font-size:.95rem}',
    '.fdp-label-banner svg{width:22px;height:22px;flex:none}',
    '.fdp-label-banner button{position:relative !important;min-height:48px;padding:0 18px;border:0;border-radius:12px;background:#1d4ed8;color:#fff;font:800 .95rem Manrope,system-ui,sans-serif;cursor:pointer;flex:none}',
    // venster Formaat/Combineren
    '.fdp-sheet-dlg{position:fixed;inset:0;z-index:2147482400;display:flex;align-items:center;justify-content:center;padding:1.2rem;background:rgba(24,24,27,.6);',
    'opacity:0;pointer-events:none;transition:opacity .2s ease;font-family:Manrope,system-ui,sans-serif;color:#18181b}',
    '.fdp-sheet-dlg.is-open{opacity:1;pointer-events:auto}',
    '.fdp-sheet-dlg__card{width:min(1120px,100%);max-height:calc(100vh - 2.4rem);overflow:auto;background:#fff;border-radius:26px;box-shadow:0 30px 80px rgba(0,0,0,.35);padding:26px 32px;box-sizing:border-box;',
    'display:flex;gap:32px;transform:scale(.97);transition:transform .25s cubic-bezier(.2,.9,.3,1.2)}',
    '.fdp-sheet-dlg.is-open .fdp-sheet-dlg__card{transform:none}',
    '.fdp-sheet-dlg__side{display:flex;flex-direction:column;align-items:center;gap:10px;flex:none}',
    '.fdp-sheet-dlg__main{flex:1;min-width:0;display:flex;flex-direction:column;gap:14px}',
    '.fdp-sheet-dlg__title{margin:0;font-size:1.7rem;font-weight:800;letter-spacing:-.02em}',
    '.fdp-sheet-dlg__sub{margin:0;font-size:.95rem;color:#52525b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fdp-sheet-dlg__hint{display:flex;gap:10px;align-items:flex-start;border-radius:14px;background:#eff6ff;border:1px solid #bfdbfe;padding:12px 14px;color:#1e3a8a;font-weight:700;font-size:.95rem;line-height:1.4}',
    '.fdp-sheet-dlg__hint svg{width:22px;height:22px;flex:none;color:#1d4ed8}',
    '.fdp-sheet-dlg__label{margin:0;font-size:.78rem;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#71717a}',
    '.fdp-seg{display:flex;gap:8px}',
    '.fdp-opt{position:relative !important;flex:1;min-height:54px;border:1px solid #d4d4d8;border-radius:12px;background:#fff;color:#3f3f46;font:700 1rem Manrope,system-ui,sans-serif;cursor:pointer;',
    'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:6px 8px}',
    '.fdp-opt small{font-size:.75rem;font-weight:600;color:#71717a}',
    '.fdp-opt.is-on{border:2px solid #16a34a;background:#f0fdf4;color:#15803d;font-weight:800}',
    '.fdp-opt.is-on small{color:#166534}',
    '.fdp-opt:disabled{opacity:.4;cursor:not-allowed}',
    '.fdp-opt__mini{display:block;border:2px solid currentColor;border-radius:3px;box-sizing:border-box;margin-bottom:2px}',
    '.fdp-sheet-dlg__actions{display:flex;gap:12px;margin-top:4px}',
    '.fdp-sheet-dlg__cancel{position:relative !important;min-height:64px;padding:0 24px;border:0;border-radius:16px;background:#f4f4f5;color:#3f3f46;font:800 1.05rem Manrope,system-ui,sans-serif;cursor:pointer}',
    '.fdp-sheet-dlg__go{position:relative !important;flex:1;min-height:64px;border:0;border-radius:16px;background:#16a34a;color:#fff;font:800 1.25rem Manrope,system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:10px;box-shadow:0 8px 20px rgba(22,163,74,.35)}',
    '.fdp-sheet-dlg__go svg{width:24px;height:24px}',
    '.fdp-sheet-dlg__go:disabled{opacity:.6;cursor:wait}',
    '.fdp-sheet-dlg__err{margin:0;color:#b91c1c;font-weight:700;font-size:.95rem}',
    '.fdp-pick{position:relative !important;display:flex;align-items:center;gap:10px;width:100%;min-height:54px;border:1px solid #d4d4d8;border-radius:12px;background:#fff;padding:0 12px;text-align:left;font:600 .92rem Manrope,system-ui,sans-serif;color:#71717a;cursor:pointer}',
    '.fdp-pick.is-on{border:2px solid #16a34a;background:#f0fdf4;color:#18181b;font-weight:700}',
    '.fdp-pick__n{width:26px;height:26px;border-radius:50%;border:2px solid #d4d4d8;box-sizing:border-box;flex:none;display:flex;align-items:center;justify-content:center;font-size:.8rem;font-weight:800}',
    '.fdp-pick.is-on .fdp-pick__n{border:0;background:#15803d;color:#fff}',
    '.fdp-pick span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fdp-picks{display:flex;flex-direction:column;gap:8px;width:260px;max-height:440px;overflow:auto}',
    // schets van het vel
    '.fdp-paper{position:relative;background:#fff;border:1px solid #d4d4d8;border-radius:4px;box-shadow:0 10px 30px rgba(0,0,0,.12);display:grid;overflow:hidden}',
    '.fdp-paper__cell{position:relative;display:flex;align-items:center;justify-content:center;border-right:2px dashed #e4e4e7;border-bottom:2px dashed #e4e4e7;padding:6%}',
    '.fdp-paper__item{display:flex;align-items:center;justify-content:center;border:2px solid #18181b;border-radius:4px;background:repeating-linear-gradient(90deg,#fff 0 6px,#f4f4f5 6px 8px);box-sizing:border-box;',
    'font:800 1.1rem Manrope,system-ui,sans-serif;color:#fff;transition:all .25s ease}',
    '.fdp-paper__item span{width:2.2rem;height:2.2rem;border-radius:50%;background:#15803d;display:flex;align-items:center;justify-content:center}',
    '.fdp-paper__caption{margin:0;font-size:.9rem;font-weight:700;color:#52525b;text-align:center;max-width:22rem}',
    '@media (max-width:900px){.fdp-sheet-dlg__card{flex-direction:column;align-items:stretch}.fdp-picks{width:auto;max-height:none}}',
    // Bewegende pictogrammen: kort bewegen, dan even rust (rustig beeld).
    '.fdp-act--live .fdp-act__row{gap:5px}',
    '.fdp-act--live .fdp-act__btn,.fdp-act--live .fdp-act__more{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:64px;white-space:normal;font-size:.82rem;line-height:1.1;padding:4px 2px}',
    '.fdp-act--live .fdp-act__more{flex:0 0 46px;font-size:.78rem;font-weight:700}',
    '.fdp-act--live .fdp-act__btn{flex:1 1 0;font-size:.8rem;letter-spacing:-.02em}',
    '.fdp-act--live .fdp-act__btn svg,.fdp-act--live .fdp-act__more svg{width:26px;height:26px;flex:none;overflow:visible}',
    '.fdp-act--live .fdp-act__print svg{width:28px;height:28px;overflow:visible}',
    '.fdp-li *{transform-box:fill-box;transform-origin:center}',
    '.fdp-li__paper{animation:fdpLiPaper 3.2s ease-in-out infinite}',
    '@keyframes fdpLiPaper{0%,55%{transform:translateY(-3px)}75%,90%{transform:translateY(1.5px)}100%{transform:translateY(-3px)}}',
    '.fdp-li__eye{animation:fdpLiBlink 4s ease-in-out infinite}',
    '@keyframes fdpLiBlink{0%,44%,52%,100%{transform:scaleY(1)}48%{transform:scaleY(.1)}}',
    '.fdp-li__pupil{animation:fdpLiLook 4s ease-in-out infinite}',
    '@keyframes fdpLiLook{0%,15%{transform:translateX(0)}25%,35%{transform:translateX(-2px)}45%,60%{transform:translateX(2px)}70%,100%{transform:translateX(0)}}',
    '.fdp-li__crop{animation:fdpLiCrop 3.4s ease-in-out infinite}',
    '@keyframes fdpLiCrop{0%,40%,100%{transform:scale(1)}60%,75%{transform:scale(.8)}}',
    '.fdp-li__pen{animation:fdpLiPen 3s ease-in-out infinite}',
    '@keyframes fdpLiPen{0%,30%{transform:translate(0,0)}55%{transform:translate(4px,0)}65%,100%{transform:translate(0,0)}}',
    '.fdp-li__line{stroke-dasharray:12;animation:fdpLiLine 3s ease-in-out infinite}',
    '@keyframes fdpLiLine{0%,30%{stroke-dashoffset:12}55%,90%{stroke-dashoffset:0}100%{stroke-dashoffset:12}}',
    '.fdp-li--more circle{animation:fdpLiDot 2.8s ease-in-out infinite}',
    '.fdp-li--more circle:nth-child(2){animation-delay:.15s}.fdp-li--more circle:nth-child(3){animation-delay:.3s}',
    '@keyframes fdpLiDot{0%,30%,60%,100%{transform:translateY(0)}45%{transform:translateY(-3px)}}',
    '@media (prefers-reduced-motion:reduce){.fdp-li *{animation:none !important}}',
    // Gekozen bestand: komt iets naar voren, met een groene rand; de knoppen springen eruit.
    '.fdp-cards #files-list li.upload-item{transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s ease,outline-color .25s ease}',
    '.fdp-cards #files-list li.upload-item.fdp-is-picked{transform:translateY(-8px) scale(1.04);z-index:3;outline:4px solid #16a34a;outline-offset:2px;box-shadow:0 22px 40px rgba(22,163,74,.28),0 8px 18px rgba(0,0,0,.12)}',
    '.fdp-is-picked .fdp-act--live .fdp-act__btn,.fdp-is-picked .fdp-act--live .fdp-act__more{border-width:2px;border-color:#86efac}',
    '.fdp-is-picked .fdp-act--live .fdp-act__print{animation:fdpPickPulse 1.6s ease-in-out 2}',
    '@keyframes fdpPickPulse{0%,100%{box-shadow:0 6px 16px rgba(22,163,74,.3)}50%{box-shadow:0 0 0 8px rgba(22,163,74,.25),0 6px 16px rgba(22,163,74,.3)}}',
    '@media (prefers-reduced-motion:reduce){.fdp-cards #files-list li.upload-item{transition:none}.fdp-is-picked .fdp-act--live .fdp-act__print{animation:none}}'
  ].join('');
  document.head.appendChild(style);

  // ------------------------------------------------------------------ hulpjes
  const officeRe = /\.(docx?|odt|rtf)$/i;
  const imageRe = /\.(jpe?g|png|gif|webp|bmp|tiff?|avif|heic|heif)$/i;
  const pdfRe = /\.pdf$/i;
  const labelWords = /(label|verzend|zending|pakket|retour|ticket|postnl|dhl|dpd|gls|ups|boarding|instapkaart|shipping)/i;

  function station() { return timer && timer.getStation ? timer.getStation() : null; }
  function officeOn() { const s = station(); return !!(s && s.office); }
  function labelsOn() { const s = station(); return !!(s && s.labelTools); }
  // Direct printen (hotFolderPrint): formaat, per vel en aantal zitten in het printscherm.
  // "Formaat" is dan overal Impose: ook voor een PDF van één pagina (vaak een foto).
  function hotOn() { const s = station(); return !!(s && s.hotFolderPrint); }
  function pdfPages(name) { const i = pdfInfo.get(name); return i && i !== 'loading' ? (i.pages || 0) : 0; }
  function kindOf(name) {
    if (officeRe.test(name)) return 'word';
    if (pdfRe.test(name)) return 'pdf';
    if (imageRe.test(name)) return 'image';
    return 'other';
  }
  function items() { return Array.prototype.slice.call(list.querySelectorAll('li.upload-item[data-file-name]')).filter(function (li) { return !li.classList.contains('fdp-pending-delete'); }); }
  function itemFor(name) { return items().find(function (li) { return li.getAttribute('data-file-name') === name; }) || null; }
  function names() { return items().map(function (li) { return li.getAttribute('data-file-name'); }); }

  // ------------------------------------------------------------------ PDF-info (labels herkennen)
  const pdfInfo = new Map(); // naam -> {small, ...} | 'loading'
  function loadPdfInfo(name) {
    if (!(labelsOn() || hotOn()) || pdfInfo.has(name)) return;
    pdfInfo.set(name, 'loading');
    fetch('/pdf-info/' + encodeURIComponent(folder) + '/' + encodeURIComponent(name), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) { pdfInfo.set(name, info || {}); render(); })
      .catch(function () { pdfInfo.set(name, {}); });
  }
  function isSmallLabel(name) { const info = pdfInfo.get(name); return !!(info && info !== 'loading' && info.small); }
  function looksLikeLabel(name) { return isSmallLabel(name) || labelWords.test(name); }

  // ------------------------------------------------------------------ meldingen
  const toast = document.createElement('div');
  toast.className = 'fdp-ui-toast';
  toast.setAttribute('role', 'status');
  document.body.appendChild(toast);
  let toastTimer = null;
  function showToast(html, kind, ms) {
    toast.className = 'fdp-ui-toast' + (kind ? ' fdp-ui-toast--' + kind : '');
    toast.innerHTML = html;
    void toast.offsetWidth;
    toast.classList.add('is-open');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 5000);
  }
  function hideToast() { toast.classList.remove('is-open'); }
  function showSent() {
    showToast('<span class="fdp-ui-toast__icon">' + icon.check + '</span><div><strong>' + t('sent') + '</strong><span>' + t('sentSub') + '</span></div>', 'ok', 5000);
  }

  // ------------------------------------------------------------------ printen
  function printFile(name) {
    if (kindOf(name) === 'pdf' && labelsOn() && isSmallLabel(name)) return openFormat(name, true);
    if (typeof window.startPrintFlow === 'function') {
      Promise.resolve(window.startPrintFlow(encodeURIComponent(name))).catch(function () {});
    }
  }

  function openPdfAndPrint(blob) {
    // Geen nieuw venster: in Chrome-kioskmodus kan de klant daar niet meer uit.
    // fdpPrintInFrame (files-page.js) print via een onzichtbaar iframe.
    const url = URL.createObjectURL(blob);
    if (typeof window.fdpPrintInFrame === 'function') {
      window.fdpPrintInFrame({ url: url, revoke: true });
    } else {
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    }
  }

  // ------------------------------------------------------------------ kaartjes
  function buildActions(li, name) {
    const kind = kindOf(name);
    if (hotOn()) {
      // Teststation: duidelijke namen met bewegende pictogrammen.
      let mid = '';
      if (kind === 'word' && officeOn()) mid = '<button type="button" class="fdp-act__btn fdp-act__btn--edit" data-office="edit">' + liveIcon.editText + '<span>' + t('editText') + '</span></button>';
      if (kind === 'image' || (kind === 'pdf' && pdfPages(name) === 1)) mid = '<button type="button" class="fdp-act__btn fdp-act__btn--format" data-ui="impose">' + liveIcon.arrange + '<span>' + t('arrange') + '</span></button>';
      return '<button type="button" class="fdp-act__print" data-ui="print">' + liveIcon.print + '<span>' + t('print') + '</span></button>'
        + '<div class="fdp-act__row"><button type="button" class="fdp-act__btn" data-ui="view">' + liveIcon.view + '<span>' + t('view') + '</span></button>' + mid
        + '<button type="button" class="fdp-act__more" data-ui="more" aria-label="' + t('more') + '">' + liveIcon.more + '<span>' + t('moreShort') + '</span></button></div>';
    }
    let middle = '';
    if (kind === 'word' && officeOn()) middle = '<button type="button" class="fdp-act__btn fdp-act__btn--edit" data-office="edit">' + t('edit') + '</button>';
    if (kind === 'pdf' && hotOn()) {
      if (pdfPages(name) === 1) middle = '<button type="button" class="fdp-act__btn fdp-act__btn--format" data-ui="impose">' + t('format') + '</button>';
    } else if (kind === 'pdf' && labelsOn()) middle = '<button type="button" class="fdp-act__btn fdp-act__btn--format" data-ui="format">' + t('format') + '</button>';
    if (kind === 'image') middle = '<button type="button" class="fdp-act__btn fdp-act__btn--format" data-ui="impose">' + t('format') + '</button>';
    return '<button type="button" class="fdp-act__print" data-ui="print">' + icon.print + '<span>' + t('print') + '</span></button>'
      + '<div class="fdp-act__row"><button type="button" class="fdp-act__btn" data-ui="view">' + t('view') + '</button>' + middle
      + '<button type="button" class="fdp-act__more" data-ui="more" aria-label="' + t('more') + '">⋯</button></div>';
  }

  function decorateCard(li) {
    const name = li.getAttribute('data-file-name');
    const key = lang() + '|' + officeOn() + '|' + labelsOn() + '|' + hotOn() + '|' + pdfPages(name);
    let box = li.querySelector(':scope > .fdp-act');
    if (!box || box.getAttribute('data-key') !== key) {
      if (box) box.remove();
      box = document.createElement('div');
      box.className = 'fdp-act' + (hotOn() ? ' fdp-act--live' : '');
      box.setAttribute('data-key', key);
      box.innerHTML = buildActions(li, name);
      const row = li.querySelector('.file-actions-row');
      if (row && row.parentNode === li) row.insertAdjacentElement('afterend', box);
      else li.appendChild(box);
    }
    if (kindOf(name) === 'pdf') loadPdfInfo(name);
    // Label-chip op de miniatuur.
    const thumb = li.querySelector('.fdp-thumb') || li;
    let chip = thumb.querySelector(':scope > .fdp-label-chip');
    if (kindOf(name) === 'pdf' && isSmallLabel(name)) {
      if (!chip) { chip = document.createElement('span'); chip.className = 'fdp-label-chip'; thumb.appendChild(chip); }
      chip.textContent = t('label');
    } else if (chip) chip.remove();
  }

  list.addEventListener('click', function (event) {
    const btn = event.target.closest('[data-ui]');
    if (!btn || !list.contains(btn)) return;
    const li = btn.closest('li.upload-item');
    const name = li && li.getAttribute('data-file-name');
    if (!name) return;
    event.preventDefault();
    event.stopPropagation();
    const what = btn.getAttribute('data-ui');
    select(name);
    if (what === 'print') printFile(name);
    else if (what === 'view') {
      if (hotOn() && typeof window.fdpOpenViewer === 'function') window.fdpOpenViewer(encodeURIComponent(name));
      else if (typeof window.showPreview === 'function') window.showPreview(encodeURIComponent(name));
    }
    else if (what === 'format') openFormat(name, false);
    else if (what === 'impose') openImpose(name);
    else if (what === 'more') openCardMenu(btn, name);
  }, true);

  // ------------------------------------------------------------------ menu's
  const backdrop = document.createElement('div');
  backdrop.className = 'fdp-menu-backdrop';
  const menu = document.createElement('div');
  menu.className = 'fdp-menu';
  menu.setAttribute('role', 'menu');
  document.body.appendChild(backdrop);
  document.body.appendChild(menu);
  let menuActions = {};

  function openMenu(anchor, entries) {
    menuActions = {};
    menu.innerHTML = entries.map(function (entry, i) {
      if (entry === 'sep') return '<div class="fdp-menu__sep"></div>';
      menuActions[i] = entry.run;
      if (entry.href) return '<a class="fdp-menu__item" role="menuitem" href="' + esc(entry.href) + '" data-menu="' + i + '">' + entry.icon + '<span>' + entry.label + '</span></a>';
      return '<button type="button" role="menuitem" class="fdp-menu__item' + (entry.danger ? ' fdp-menu__item--danger' : '') + '" data-menu="' + i + '">' + entry.icon + '<span>' + entry.label + '</span></button>';
    }).join('');
    const r = anchor.getBoundingClientRect();
    menu.style.visibility = 'hidden';
    menu.classList.add('is-open');
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    const left = Math.max(12, Math.min(window.innerWidth - mw - 12, r.right - mw));
    const below = r.bottom + 8 + mh < window.innerHeight;
    menu.style.left = left + 'px';
    menu.style.top = (below ? r.bottom + 8 : Math.max(12, r.top - mh - 8)) + 'px';
    menu.style.visibility = '';
    backdrop.classList.add('is-open');
  }
  function closeMenu() { menu.classList.remove('is-open'); backdrop.classList.remove('is-open'); }
  backdrop.addEventListener('click', closeMenu);
  menu.addEventListener('click', function (event) {
    const item = event.target.closest('[data-menu]');
    if (!item) return;
    const run = menuActions[item.getAttribute('data-menu')];
    if (run) { if (item.tagName !== 'A') event.preventDefault(); run(); }
    closeMenu();
  });

  function downloadHref(li) {
    const a = li.querySelector('.file-actions-row > a');
    return a ? a.getAttribute('href') : '/download/' + encodeURIComponent(folder) + '/' + encodeURIComponent(li.getAttribute('data-file-name'));
  }

  function openCardMenu(anchor, name) {
    const li = itemFor(name);
    if (!li) return;
    const entries = [{ icon: icon.download, label: t('download'), href: downloadHref(li), run: null }];
    if (kindOf(name) === 'word' && officeOn()) entries.push({ icon: icon.pdf, label: t('savePdf'), run: function () { const proxy = li.querySelector('[data-office="pdf"]'); if (proxy) proxy.click(); } });
    entries.push('sep');
    entries.push({ icon: icon.trash, label: t('remove'), danger: true, run: function () { removeWithUndo(name); } });
    openMenu(anchor, entries);
  }

  // ------------------------------------------------------------------ verwijderen met ongedaan maken
  const pendingDeletes = new Map(); // naam -> timer
  function removeWithUndo(name) {
    const li = itemFor(name);
    if (!li) return;
    li.classList.add('fdp-pending-delete');
    if (selected === name) select(null);
    const go = setTimeout(function () { reallyDelete(name); }, 6000);
    pendingDeletes.set(name, go);
    showToast('<div><strong>' + t('removed') + '</strong></div><button type="button" data-undo="' + esc(name) + '">' + t('undo') + '</button>', '', 6000);
    render();
  }
  toast.addEventListener('click', function (event) {
    const btn = event.target.closest('[data-undo]');
    if (!btn) return;
    const name = btn.getAttribute('data-undo');
    clearTimeout(pendingDeletes.get(name));
    pendingDeletes.delete(name);
    list.querySelectorAll('li.fdp-pending-delete').forEach(function (li) { if (li.getAttribute('data-file-name') === name) li.classList.remove('fdp-pending-delete'); });
    hideToast();
    render();
  });
  function reallyDelete(name) {
    pendingDeletes.delete(name);
    if (typeof window.deleteFile !== 'function') return;
    const original = window.confirm;
    window.confirm = function () { return true; };
    try { window.deleteFile(encodeURIComponent(name)); } finally { window.confirm = original; }
  }
  // Ook na het verversen van de lijst verborgen houden.
  function reapplyPending() {
    list.querySelectorAll('li.upload-item[data-file-name]').forEach(function (li) {
      li.classList.toggle('fdp-pending-delete', pendingDeletes.has(li.getAttribute('data-file-name')));
    });
  }

  // ------------------------------------------------------------------ foto: bestaande Impose voor dit bestand
  // Voor het Bekijken-venster (files-page.js): kan dit bestand opgemaakt worden?
  window.fdpCanArrange = function (name) { const kind = kindOf(name); return kind === 'image' || (kind === 'pdf' && pdfPages(name) === 1); };
  window.fdpOpenImpose = function (name) { openImpose(name); };

  function openImpose(name) {
    const enc = encodeURIComponent(name);
    Promise.resolve(window.showPreview ? window.showPreview(enc) : null).then(function () {
      const openBtn = document.getElementById('open-edit-layout-modal');
      if (!openBtn) return;
      openBtn.click();
      setTimeout(function () {
        const sel = document.getElementById('edit-layout-file-select');
        if (sel && sel.value !== enc && Array.prototype.some.call(sel.options, function (o) { return o.value === enc; })) {
          sel.value = enc;
          sel.dispatchEvent(new Event('change'));
        }
      }, 150);
    });
  }

  // ------------------------------------------------------------------ gekozen bestand + printbalk
  let selected = null;
  const bar = document.createElement('div');
  bar.className = 'fdp-printbar';
  document.body.appendChild(bar);
  function select(name) {
    selected = name;
    // Gekozen bestand naar voren laten komen (teststation).
    items().forEach(function (li) {
      li.classList.toggle('fdp-is-picked', hotOn() && li.getAttribute('data-file-name') === name);
    });
    // Snel printen: het bestand alvast ophalen.
    if (name && typeof window.fdpPrefetch === 'function') window.fdpPrefetch(name);
    renderBar();
  }
  function renderBar() {
    const ok = selected && itemFor(selected) && !document.querySelector('.fdp-editor.is-open,.fdp-sheet-dlg.is-open');
    if (ok) {
      const key = lang() + '|' + selected;
      if (bar.getAttribute('data-key') !== key) {
        bar.setAttribute('data-key', key);
        bar.innerHTML = '<div class="fdp-printbar__name"><small>' + t('chosen') + '</small><strong>' + esc(selected) + '</strong></div>'
          + '<button type="button" class="fdp-act__print" data-bar="print">' + icon.print + '<span>' + t('print') + '</span></button>';
      }
    }
    bar.classList.toggle('is-open', !!ok);
  }
  bar.addEventListener('click', function (event) {
    if (event.target.closest('[data-bar="print"]') && selected) printFile(selected);
  });
  // Tik op een kaartje (of Voorbeeld) = gekozen.
  list.addEventListener('click', function (event) {
    const li = event.target.closest('li.upload-item[data-file-name]');
    if (li && !event.target.closest('[data-ui],[data-office]')) select(li.getAttribute('data-file-name'));
  });
  if (typeof window.showPreview === 'function') {
    const originalShow = window.showPreview;
    window.showPreview = function (enc) {
      try { select(decodeURIComponent(enc)); } catch (error) { /* negeer */ }
      return originalShow.apply(this, arguments);
    };
  }
  const previewPrint = document.getElementById('preview-print-btn');
  // "Verzonden" verschijnt pas als de klant in het bevestigingsscherm op Printen drukt.
  window.addEventListener('fdp:printed', showSent);

  // ------------------------------------------------------------------ werkbalk
  const printAll = document.getElementById('print-all-files');
  let toolbarMore = null;
  if (printAll) {
    toolbarMore = document.createElement('button');
    toolbarMore.type = 'button';
    toolbarMore.className = 'fdp-toolbar-more';
    printAll.insertAdjacentElement('afterend', toolbarMore);
    toolbarMore.addEventListener('click', function () {
      const entries = [
        { icon: icon.download, label: t('downloadAll'), run: function () { const b = document.getElementById('download-all-files'); if (b) b.click(); } },
        { icon: icon.photo, label: t('impose'), run: function () { const b = document.getElementById('open-edit-layout-modal'); if (b) b.click(); } }
      ];
      if (labelsOn() && pdfNames().length >= 2) entries.push({ icon: icon.grid, label: t('combine'), run: function () { openCombine(); } });
      openMenu(toolbarMore, entries);
    });
  }

  // ------------------------------------------------------------------ stappen
  const steps = document.createElement('div');
  steps.className = 'fdp-steps';
  const firstSection = document.querySelector('main .max-w-7xl > section');
  if (firstSection) firstSection.parentNode.insertBefore(steps, firstSection);

  // ------------------------------------------------------------------ leeg scherm
  const empty = document.createElement('div');
  empty.className = 'fdp-empty';
  const status = document.getElementById('files-status');
  if (status) status.insertAdjacentElement('beforebegin', empty);

  // ------------------------------------------------------------------ labelbanner
  const banner = document.createElement('div');
  banner.className = 'fdp-label-banner';
  banner.hidden = true;
  const scrollBox = list.closest('.overflow-y-auto') || list.parentNode;
  scrollBox.parentNode.insertBefore(banner, scrollBox);
  banner.addEventListener('click', function (event) { if (event.target.closest('button')) openCombine(); });
  let bannerClosedFor = '';

  function pdfNames() { return names().filter(function (n) { return kindOf(n) === 'pdf'; }); }
  function labelNames() { return pdfNames().filter(looksLikeLabel); }

  // ------------------------------------------------------------------ alles bijwerken
  let rendering = false;
  function render() {
    if (rendering) return;
    rendering = true;
    try {
      reapplyPending();
      const all = items();
      all.forEach(decorateCard);
      const isEmpty = all.length === 0 && !document.body.classList.contains('fdp-kiosk-locked');
      document.body.classList.toggle('fdp-is-empty', isEmpty);
      const emptyKey = lang();
      if (empty.getAttribute('data-key') !== emptyKey) {
        empty.setAttribute('data-key', emptyKey);
        empty.innerHTML = '<span class="fdp-empty__arrow">' + icon.arrow + '</span><p class="fdp-empty__title">' + t('emptyTitle') + '</p><p class="fdp-empty__text">' + t('emptyText') + '</p>';
      }
      // stappen
      const locked = document.body.classList.contains('fdp-kiosk-locked');
      const now = locked ? 3 : (all.length ? 2 : 1);
      const stepKey = lang() + '|' + now;
      if (steps.getAttribute('data-key') !== stepKey) {
        steps.setAttribute('data-key', stepKey);
        steps.innerHTML = [1, 2, 3].map(function (n) {
          const cls = n === now ? ' is-now' : (n < now ? ' is-done' : '');
          return '<div class="fdp-step' + cls + '"><span class="fdp-step__n">' + (n < now ? icon.check : n) + '</span><span>' + t('step' + n) + '</span></div>';
        }).join('');
      }
      // werkbalk
      if (printAll) {
        const label = t('printAll') + (all.length ? ' (' + all.length + ')' : '');
        const span = printAll.querySelector('.fdp-printall-label');
        if (!span) {
          printAll.querySelectorAll('span:not(.action-icon):not([aria-hidden])').forEach(function (s) { s.remove(); });
          Array.prototype.slice.call(printAll.childNodes).forEach(function (node) { if (node.nodeType === 3) node.remove(); });
          printAll.insertAdjacentHTML('beforeend', '<span class="fdp-printall-label">' + label + '</span>');
        } else if (span.textContent !== label) span.textContent = label;
      }
      if (toolbarMore) toolbarMore.textContent = '⋯ ' + t('toolbarMore');
      // labelbanner
      const labels = labelsOn() ? labelNames() : [];
      const bannerKey = lang() + '|' + labels.join('|');
      if (labels.length >= 2 && bannerClosedFor !== bannerKey) {
        if (banner.getAttribute('data-key') !== bannerKey) {
          banner.setAttribute('data-key', bannerKey);
          banner.innerHTML = '<span>' + icon.grid + t('banner', { n: labels.length }) + '</span><button type="button">' + t('combine') + '</button>';
        }
        banner.hidden = false;
      } else banner.hidden = true;
      if (selected && !itemFor(selected)) selected = null;
      renderBar();
    } finally {
      rendering = false;
    }
  }

  // ------------------------------------------------------------------ venster Formaat / Combineren
  const dlg = document.createElement('div');
  dlg.className = 'fdp-sheet-dlg';
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  document.body.appendChild(dlg);
  let state = null; // { mode, files, picked, paper, orient, size, copies, hint, busy, error }

  function sizeFor(mode, s) { return mode === 'combine' ? (s.per === 2 ? 'half' : 'quarter') : s.size; }
  function perSheet(size) { return size === 'quarter' ? 4 : (size === 'half' ? 2 : 1); }
  // Bij combineren: in de volgorde van aantikken (zelfde nummers als op het vel).
  function chosenFiles() { return state.mode === 'combine' ? state.picked.filter(function (f) { return state.files.indexOf(f) > -1; }) : state.files; }
  function itemCount() {
    if (state.mode === 'combine') return chosenFiles().reduce(function (sum, f) { const i = pdfInfo.get(f); return sum + ((i && i.pages) || 1); }, 0);
    const i = pdfInfo.get(state.files[0]);
    return ((i && i.pages) || 1) * state.copies;
  }

  function openFormat(name, suggested) {
    const small = isSmallLabel(name);
    state = { mode: 'format', files: [name], paper: 'a4', orient: 'auto', size: small ? 'quarter' : 'full', copies: 1, hint: small || suggested, busy: false, error: '' };
    renderDialog();
    dlg.classList.add('is-open');
    renderBar();
  }

  function openCombine() {
    const pdfs = pdfNames();
    const labels = labelNames();
    state = { mode: 'combine', files: pdfs, picked: (labels.length >= 2 ? labels : pdfs).slice(0, 8), paper: 'a4', orient: 'auto', per: 4, busy: false, error: '' };
    renderDialog();
    dlg.classList.add('is-open');
    renderBar();
  }

  function closeDialog() { dlg.classList.remove('is-open'); state = null; renderBar(); }

  function opt(group, value, labelHtml, on, disabled) {
    return '<button type="button" class="fdp-opt' + (on ? ' is-on' : '') + '" data-set="' + group + '" data-val="' + value + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (disabled ? ' disabled' : '') + '>' + labelHtml + '</button>';
  }
  function mini(w, h, fill) {
    return '<span class="fdp-opt__mini" style="width:' + w + 'px;height:' + h + 'px;background:' + fill + '"></span>';
  }

  // Schets van het eerste vel (met nummers per vak).
  function paperSketch() {
    const size = sizeFor(state.mode, state);
    const per = perSheet(size);
    const cols = size === 'quarter' ? 2 : 1;
    const rows = size === 'full' ? 1 : 2;
    const W = state.paper === 'a3' ? 300 : 300;
    const H = Math.round(W * 1.414);
    const count = Math.min(per, itemCount());
    let cells = '';
    for (let i = 0; i < per; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const borders = 'border-right-style:' + (col < cols - 1 ? 'dashed' : 'none') + ';border-bottom-style:' + (row < rows - 1 ? 'dashed' : 'none');
      let inner = '';
      if (i < count) {
        // rechthoek van het label: staand of liggend in het vak
        const cellLandscape = (W / cols) > (H / rows);
        let landscape = cellLandscape;
        if (state.orient === 'portrait') landscape = false;
        if (state.orient === 'landscape') landscape = true;
        const w = landscape ? '92%' : (cellLandscape ? '46%' : '86%');
        const h = landscape ? (cellLandscape ? '86%' : '46%') : '92%';
        const number = state.mode === 'combine' ? (i + 1) : '';
        inner = '<div class="fdp-paper__item" style="width:' + w + ';height:' + h + '">' + (number ? '<span>' + number + '</span>' : '') + '</div>';
      }
      cells += '<div class="fdp-paper__cell" style="' + borders + '">' + inner + '</div>';
    }
    const sheets = Math.max(1, Math.ceil(itemCount() / per));
    const sizeName = { a4: { full: 'A4', half: 'A5', quarter: 'A6' }, a3: { full: 'A3', half: 'A4', quarter: 'A5' } }[state.paper][size];
    return '<div class="fdp-paper" style="width:' + W + 'px;height:' + H + 'px;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));grid-template-rows:repeat(' + rows + ',minmax(0,1fr))">' + cells + '</div>'
      + '<p class="fdp-paper__caption">' + state.paper.toUpperCase() + ' · ' + sizeName + ' ' + (lang() === 'en' ? 'per item' : 'per stuk') + ' · ' + t(sheets === 1 ? 'sheets' : 'sheetsMany', { n: sheets, paper: state.paper.toUpperCase() }) + '</p>';
  }

  function renderDialog() {
    if (!state) return;
    const sheetsCount = Math.max(1, Math.ceil(itemCount() / perSheet(sizeFor(state.mode, state))));
    const goLabel = state.busy ? t('preparing') : t('print') + ' · ' + t(sheetsCount === 1 ? 'sheets' : 'sheetsMany', { n: sheetsCount, paper: state.paper.toUpperCase() });
    let left = '';
    let main = '';
    if (state.mode === 'combine') {
      left = '<div class="fdp-sheet-dlg__side" style="align-items:stretch"><p class="fdp-sheet-dlg__title">' + t('cmbTitle') + '</p><p class="fdp-sheet-dlg__sub" style="white-space:normal">' + t('cmbPick') + '</p><div class="fdp-picks">'
        + state.files.map(function (f) {
          const n = state.picked.indexOf(f);
          return '<button type="button" class="fdp-pick' + (n > -1 ? ' is-on' : '') + '" data-pick="' + esc(f) + '" aria-pressed="' + (n > -1) + '"><span class="fdp-pick__n">' + (n > -1 ? (n + 1) : '') + '</span><span>' + esc(f) + '</span></button>';
        }).join('') + '</div></div>'
        + '<div class="fdp-sheet-dlg__side">' + paperSketch() + '</div>';
      main = '<p class="fdp-sheet-dlg__label">' + t('paper') + '</p><div class="fdp-seg">' + opt('paper', 'a4', 'A4', state.paper === 'a4') + opt('paper', 'a3', 'A3', state.paper === 'a3') + '</div>'
        + '<p class="fdp-sheet-dlg__label">' + t('orient') + '</p><div class="fdp-seg">' + opt('orient', 'auto', t('auto') + '<small>' + t('autoSub') + '</small>', state.orient === 'auto') + opt('orient', 'portrait', t('portrait'), state.orient === 'portrait') + opt('orient', 'landscape', t('landscape'), state.orient === 'landscape') + '</div>'
        + '<p class="fdp-sheet-dlg__label">' + t('perSheet') + '</p><div class="fdp-seg">' + opt('per', '2', t('per2') + '<small>' + t('per2Sub') + '</small>', state.per === 2) + opt('per', '4', t('per4') + '<small>' + t('per4Sub') + '</small>', state.per === 4) + '</div>'
        + '<p class="fdp-sheet-dlg__sub" style="white-space:normal;font-size:.85rem">' + t('cmbHelp') + '</p>'
        + '<div style="flex:1"></div><p class="fdp-sheet-dlg__sub">' + t('cmbCount', { n: chosenFiles().length }) + '</p>';
    } else {
      left = '<div class="fdp-sheet-dlg__side">' + paperSketch() + '</div>';
      main = '<div><p class="fdp-sheet-dlg__title">' + t('fmtTitle') + '</p><p class="fdp-sheet-dlg__sub">' + esc(state.files[0]) + '</p></div>'
        + (state.hint ? '<div class="fdp-sheet-dlg__hint">' + icon.info + '<span>' + t('labelHint') + '</span></div>' : '')
        + '<p class="fdp-sheet-dlg__label">' + t('paper') + '</p><div class="fdp-seg">' + opt('paper', 'a4', 'A4', state.paper === 'a4') + opt('paper', 'a3', 'A3', state.paper === 'a3') + '</div>'
        + '<p class="fdp-sheet-dlg__label">' + t('orient') + '</p><div class="fdp-seg">' + opt('orient', 'auto', t('auto') + '<small>' + t('autoSub') + '</small>', state.orient === 'auto') + opt('orient', 'portrait', t('portrait'), state.orient === 'portrait') + opt('orient', 'landscape', t('landscape'), state.orient === 'landscape') + '</div>'
        + '<p class="fdp-sheet-dlg__label">' + t('size') + '</p><div class="fdp-seg">'
        + opt('size', 'full', mini(20, 28, 'currentColor') + t('full'), state.size === 'full')
        + opt('size', 'half', mini(20, 28, 'linear-gradient(currentColor 0 50%,transparent 50%)') + t('half'), state.size === 'half')
        + opt('size', 'quarter', mini(20, 28, 'linear-gradient(90deg,currentColor 0 50%,transparent 50%) top left/100% 50% no-repeat') + t('quarter'), state.size === 'quarter') + '</div>'
        + '<p class="fdp-sheet-dlg__label">' + t('times') + '</p><div class="fdp-seg">' + opt('copies', '1', t('once'), state.copies === 1) + opt('copies', '2', t('twice'), state.copies === 2) + opt('copies', '4', t('four'), state.copies === 4) + '</div>';
    }
    main += (state.error ? '<p class="fdp-sheet-dlg__err" role="alert">' + esc(state.error) + '</p>' : '')
      + '<div class="fdp-sheet-dlg__actions"><button type="button" class="fdp-sheet-dlg__cancel" data-dlg="cancel">' + t('cancel') + '</button>'
      + '<button type="button" class="fdp-sheet-dlg__go" data-dlg="go"' + (state.busy ? ' disabled' : '') + '>' + icon.print + '<span>' + goLabel + '</span></button></div>';
    dlg.innerHTML = '<div class="fdp-sheet-dlg__card">' + left + '<div class="fdp-sheet-dlg__main">' + main + '</div></div>';
  }

  dlg.addEventListener('click', function (event) {
    if (!state) return;
    if (event.target === dlg) return closeDialog();
    const set = event.target.closest('[data-set]');
    if (set && !set.disabled) {
      const group = set.getAttribute('data-set');
      const val = set.getAttribute('data-val');
      state[group] = (group === 'copies' || group === 'per') ? Number(val) : val;
      state.error = '';
      return renderDialog();
    }
    const pick = event.target.closest('[data-pick]');
    if (pick) {
      const f = pick.getAttribute('data-pick');
      const i = state.picked.indexOf(f);
      if (i > -1) state.picked.splice(i, 1); else state.picked.push(f);
      state.error = '';
      return renderDialog();
    }
    const action = event.target.closest('[data-dlg]');
    if (!action) return;
    if (action.getAttribute('data-dlg') === 'cancel') return closeDialog();
    printSheet();
  });

  async function printSheet() {
    const files = chosenFiles();
    if (!files.length) { state.error = t('pickOne'); return renderDialog(); }
    state.busy = true;
    renderDialog();
    const query = 'files=' + encodeURIComponent(JSON.stringify(files)) + '&paper=' + state.paper + '&size=' + sizeFor(state.mode, state)
      + '&copies=' + (state.mode === 'combine' ? 1 : state.copies) + '&orient=' + state.orient;
    try {
      const response = await fetch('/layout-pdf/' + encodeURIComponent(folder) + '?' + query, { cache: 'no-store' });
      if (!response.ok) {
        const data = await response.json().catch(function () { return {}; });
        throw new Error(data.error || t('failed'));
      }
      const blob = await response.blob();
      window.__fdpLastSheet = { query: query, size: blob.size }; // voor tests
      closeDialog();
      openPdfAndPrint(blob);
    } catch (error) {
      if (!state) return;
      state.busy = false;
      state.error = error.message || t('failed');
      renderDialog();
    }
  }

  window.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (menu.classList.contains('is-open')) closeMenu();
    else if (state) closeDialog();
  });

  // ------------------------------------------------------------------ starten
  new MutationObserver(function () { render(); }).observe(list, { childList: true });
  new MutationObserver(function () { render(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('fdp-station-status', render);
  const toggle = document.getElementById('language-toggle');
  if (toggle) toggle.addEventListener('click', function () { setTimeout(render, 0); });
  setInterval(render, 2000);
  render();

  window.FDPCards = { printFile: printFile, openFormat: openFormat, openCombine: openCombine, select: select };
})();
