// Word-bestanden op de kiosk: bewerken in de pagina en omzetten naar PDF.
// Alleen op stations met "officeTools" in stations.json (de server geeft dat
// door in /station/status als station.office). Laden NA station-timer.js.
//
// - Bij elk Word-bestand (doc, docx, odt, rtf) komen twee knoppen: "Bewerken" en "Maak PDF".
// - Bewerken opent een groot venster met de tekst en een werkbalk (vet, kop, kleur, ...).
//   Opslaan maakt een NIEUW bestand ("naam (bewerkt).docx" of ".pdf"); het origineel blijft.
// - Maak PDF zet het bestand met LibreOffice om naar "naam.pdf" bij de bestanden.
(function () {
  const config = window.FDPFilesPageConfig || {};
  const folder = config.folderName;
  const timer = window.FDPStationTimer;
  const list = document.getElementById('files-list');
  if (!folder || !list) return;

  const officeExt = /\.(docx?|odt|rtf)$/i;
  window.FDPOffice = window.FDPOffice || { enabled: false };

  const texts = {
    nl: {
      edit: 'Bewerken', makePdf: 'Maak PDF', making: 'PDF maken…',
      opening: 'Document openen…', saving: 'Opslaan…',
      save: 'Opslaan', cancel: 'Sluiten', print: 'Printen', preparing: 'Klaarmaken om te printen…', saved: 'Opgeslagen als bewerkte versie',
      original: 'Origineel', editedVersion: 'Bewerkte versie', editedOf: 'van {name}',
      chooseTitle: 'Welke versie wil je openen?', chooseText: 'Van dit document is al een bewerkte versie.',
      chooseEdited: 'Bewerkte versie', chooseEditedSub: 'Met je laatste wijzigingen',
      chooseOriginal: 'Origineel', chooseOriginalSub: 'Zoals je het hebt geüpload. Opslaan vervangt de bewerkte versie.',
      chooseCancel: 'Annuleren',
      undo: 'Ongedaan maken', redo: 'Opnieuw', bold: 'Vet', italic: 'Schuin', underline: 'Onderstrepen',
      normal: 'Tekst', h1: 'Kop 1', h2: 'Kop 2', smaller: 'Kleiner', bigger: 'Groter',
      left: 'Links', center: 'Midden', right: 'Rechts', bullets: 'Opsomming', numbers: 'Nummering', color: 'Kleur',
      hint: 'Tik in de tekst om te typen. Je wijzigingen komen in een bewerkte versie naast het origineel. Klaar? Tik op Printen.',
      note: 'Let op: kop- en voetteksten en ingewikkelde opmaak kunnen bij bewerken verloren gaan. Alleen een PDF nodig? Gebruik dan "Maak PDF".',
      savedAs: 'Opgeslagen als', pdfMade: 'PDF gemaakt:', openError: 'Het document kon niet geopend worden.',
      saveError: 'Opslaan is mislukt.', pdfError: 'Omzetten naar PDF is mislukt.',
      unsaved: 'Je wijzigingen zijn nog niet opgeslagen. Toch sluiten?'
    },
    en: {
      edit: 'Edit', makePdf: 'Make PDF', making: 'Making PDF…',
      opening: 'Opening document…', saving: 'Saving…',
      save: 'Save', cancel: 'Close', print: 'Print', preparing: 'Preparing to print…', saved: 'Saved as edited version',
      original: 'Original', editedVersion: 'Edited version', editedOf: 'of {name}',
      chooseTitle: 'Which version do you want to open?', chooseText: 'This document already has an edited version.',
      chooseEdited: 'Edited version', chooseEditedSub: 'With your latest changes',
      chooseOriginal: 'Original', chooseOriginalSub: 'As you uploaded it. Saving replaces the edited version.',
      chooseCancel: 'Cancel',
      undo: 'Undo', redo: 'Redo', bold: 'Bold', italic: 'Italic', underline: 'Underline',
      normal: 'Text', h1: 'Heading 1', h2: 'Heading 2', smaller: 'Smaller', bigger: 'Bigger',
      left: 'Left', center: 'Center', right: 'Right', bullets: 'Bullets', numbers: 'Numbering', color: 'Colour',
      hint: 'Tap the text to type. Your changes go into an edited version next to the original. Done? Tap Print.',
      note: 'Note: headers, footers and complex layouts may be lost when editing. Only need a PDF? Use "Make PDF".',
      savedAs: 'Saved as', pdfMade: 'PDF created:', openError: 'The document could not be opened.',
      saveError: 'Saving failed.', pdfError: 'Converting to PDF failed.',
      unsaved: 'Your changes have not been saved yet. Close anyway?'
    }
  };
  function lang() {
    try { return localStorage.getItem('fdp-lang') === 'en' ? 'en' : 'nl'; } catch (error) { return 'nl'; }
  }
  function t(key) { return texts[lang()][key] || texts.nl[key] || key; }

  const icons = {
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 15h6"/><path d="m12 12 3 3-3 3"/></svg>'
  };

  const style = document.createElement('style');
  style.textContent = [
    '.fdp-office-row{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.5rem}',
    '.fdp-album #files-list .fdp-office-row{order:4;grid-template-columns:1fr;gap:6px;padding:0 .6rem .7rem;margin:0}',
    '.fdp-album #files-list .fdp-office-btn{min-height:44px;font-size:.9rem}',
    '.fdp-office-btn{display:flex;align-items:center;justify-content:center;gap:.45rem;min-height:48px;border:0;border-radius:999px;font:inherit;font-weight:800;font-size:.95rem;cursor:pointer;',
    'transition:transform .15s ease,filter .15s ease;position:relative !important}',
    '.fdp-office-btn:active{transform:scale(.97)}',
    '.fdp-office-btn svg{width:20px;height:20px;flex:none}',
    '.fdp-office-btn--edit{background:#1d4ed8;color:#fff}',
    '.fdp-office-btn--pdf{background:#fff;color:#991b1b;border:2px solid #fecaca}',
    '.fdp-office-btn[disabled]{opacity:.6;cursor:wait}',
    // versielabels en koppeling origineel <-> bewerkt
    '.fdp-version{display:flex;align-items:center;gap:.4rem;margin:0 0 .45rem;font-size:.78rem;font-weight:800;line-height:1.2}',
    '.fdp-album #files-list .fdp-version{order:0;margin:0;padding:.5rem .6rem 0}',
    '.fdp-version__chip{display:inline-flex;align-items:center;gap:.3rem;border-radius:999px;padding:.25rem .6rem;background:#f4f4f5;color:#3f3f46;white-space:nowrap}',
    '.fdp-version--edited .fdp-version__chip{background:#1d4ed8;color:#fff}',
    '.fdp-version__of{color:#1d4ed8;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
    'li.upload-item.fdp-is-edited{box-shadow:0 0 0 3px #bfdbfe !important;border-color:#1d4ed8 !important}',
    'li.upload-item.fdp-flash{animation:fdpVersionFlash 1.6s ease 2}',
    '@keyframes fdpVersionFlash{0%,100%{box-shadow:0 0 0 3px #bfdbfe}50%{box-shadow:0 0 0 10px rgba(29,78,216,.35)}}',
    // keuze-popup
    '.fdp-choose{position:fixed;inset:0;z-index:2147482500;display:flex;align-items:center;justify-content:center;padding:1.5rem;background:rgba(17,24,39,.55);',
    'opacity:0;pointer-events:none;transition:opacity .2s ease;font-family:Manrope,system-ui,sans-serif}',
    '.fdp-choose.is-open{opacity:1;pointer-events:auto}',
    '.fdp-choose__card{width:min(32rem,100%);background:#fff;border-radius:1.3rem;padding:1.6rem;box-shadow:0 25px 60px rgba(0,0,0,.3);transform:scale(.96);transition:transform .25s cubic-bezier(.2,.9,.3,1.2)}',
    '.fdp-choose.is-open .fdp-choose__card{transform:none}',
    '.fdp-choose__title{margin:0;font-size:1.45rem;font-weight:900;color:#111827}',
    '.fdp-choose__text{margin:.35rem 0 1.1rem;color:#52525b}',
    '.fdp-choose__opt{display:flex;align-items:center;gap:.9rem;width:100%;text-align:left;border:2px solid #e4e4e7;border-radius:1rem;background:#fff;padding:1rem;margin-bottom:.7rem;cursor:pointer;font:inherit;position:relative !important}',
    '.fdp-choose__opt:active{transform:scale(.98)}',
    '.fdp-choose__opt--edited{border-color:#1d4ed8;background:#eff6ff}',
    '.fdp-choose__opt strong{display:block;font-size:1.1rem;color:#111827}',
    '.fdp-choose__opt span{display:block;font-size:.85rem;color:#52525b;margin-top:.15rem}',
    '.fdp-choose__icon{flex:none;width:2.8rem;height:2.8rem;border-radius:.8rem;display:flex;align-items:center;justify-content:center;background:#f4f4f5;color:#3f3f46}',
    '.fdp-choose__opt--edited .fdp-choose__icon{background:#1d4ed8;color:#fff}',
    '.fdp-choose__icon svg{width:1.5rem;height:1.5rem}',
    '.fdp-choose__cancel{width:100%;min-height:52px;border:0;border-radius:.9rem;background:#f4f4f5;font:inherit;font-weight:800;cursor:pointer;position:relative !important}',
    '.fdp-editor__badge{display:inline-block;margin-left:.6rem;border-radius:999px;padding:.15rem .6rem;font-size:.75rem;vertical-align:middle;background:#374151}',
    '.fdp-editor__badge--edited{background:#1d4ed8}',
    '.fdp-office-spin{width:18px;height:18px;border-radius:50%;border:3px solid currentColor;border-right-color:transparent;animation:fdpOfficeSpin .8s linear infinite}',
    '@keyframes fdpOfficeSpin{to{transform:rotate(360deg)}}',
    // editor
    '.fdp-editor{position:fixed;inset:0;z-index:2147482000;display:flex;flex-direction:column;background:#e4e4e7;font-family:Manrope,system-ui,sans-serif;',
    'opacity:0;transform:translateY(18px);pointer-events:none;transition:opacity .25s ease,transform .3s cubic-bezier(.2,.9,.3,1)}',
    '.fdp-editor.is-open{opacity:1;transform:none;pointer-events:auto}',
    '.fdp-editor__top{display:flex;align-items:center;gap:.75rem;padding:.7rem 1rem;background:#111827;color:#fff}',
    '.fdp-editor__title{flex:1;min-width:0;font-weight:800;font-size:1.1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.fdp-editor__title small{display:block;font-weight:600;font-size:.75rem;opacity:.7;white-space:normal}',
    '.fdp-editor__act{border:0;border-radius:.8rem;min-height:52px;padding:0 1.1rem;font:inherit;font-weight:800;font-size:1rem;cursor:pointer;position:relative !important}',
    '.fdp-editor__act--close{background:#374151;color:#fff}',
    '.fdp-editor__act--docx{background:#1d4ed8;color:#fff}',
    '.fdp-editor__act--pdf{background:#dc2626;color:#fff}',
    '.fdp-editor__act--print{display:inline-flex;align-items:center;gap:.5rem;background:#059669;color:#fff;font-size:1.1rem;padding:0 1.5rem;box-shadow:0 0 0 3px rgba(16,185,129,.35)}',
    '.fdp-editor__act--print svg{width:22px;height:22px}',
    '.fdp-editor__act[disabled]{opacity:.55;cursor:wait}',
    '.fdp-editor__bar{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem;padding:.5rem .8rem;background:#fff;border-bottom:1px solid #d4d4d8}',
    '.fdp-editor__sep{width:1px;align-self:stretch;background:#e4e4e7;margin:0 .25rem}',
    '.fdp-tool{min-width:52px;height:52px;border:1px solid #e4e4e7;border-radius:.7rem;background:#fafafa;color:#111827;font:inherit;font-weight:800;font-size:1rem;',
    'display:inline-flex;align-items:center;justify-content:center;gap:.3rem;padding:0 .7rem;cursor:pointer;position:relative !important}',
    '.fdp-tool:active{background:#e4e4e7}',
    '.fdp-tool.is-on{background:#dbeafe;border-color:#93c5fd;color:#1d4ed8}',
    '.fdp-tool svg{width:22px;height:22px}',
    '.fdp-swatch{width:36px;height:36px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1px #d4d4d8;cursor:pointer;position:relative !important}',
    '.fdp-editor__body{flex:1;overflow:auto;padding:1.2rem;-webkit-overflow-scrolling:touch}',
    '.fdp-editor__page{display:block;width:min(21cm,100%);min-height:29.7cm;margin:0 auto;border:0;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.18);border-radius:2px}',
    '.fdp-editor__hint{max-width:21cm;margin:0 auto .8rem;font-size:.9rem;color:#3f3f46}',
    '.fdp-editor__hint em{display:block;font-style:normal;color:#9a3412;font-size:.8rem;margin-top:.2rem}',
    '.fdp-editor__loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:.8rem;background:rgba(228,228,231,.85);font-weight:800;font-size:1.2rem;color:#111827}',
    '.fdp-editor__loading[hidden]{display:none}',
    '.fdp-editor__loading .fdp-office-spin{width:28px;height:28px}',
    '.fdp-office-toast{position:fixed;left:50%;bottom:1.5rem;z-index:2147483001;transform:translate(-50%,20px);opacity:0;max-width:calc(100vw - 2rem);',
    'background:#111827;color:#fff;border-radius:1rem;padding:.9rem 1.2rem;font-weight:700;box-shadow:0 12px 30px rgba(0,0,0,.3);transition:opacity .25s ease,transform .3s ease;pointer-events:none;font-family:Manrope,system-ui,sans-serif}',
    '.fdp-office-toast.is-open{opacity:1;transform:translate(-50%,0)}',
    '.fdp-office-toast.is-error{background:#b91c1c}',
    '@media (max-width:720px){.fdp-editor__top{flex-wrap:wrap}.fdp-editor__act{flex:1}}'
  ].join('');
  document.head.appendChild(style);

  // ---------- melding onderin ----------
  const toast = document.createElement('div');
  toast.className = 'fdp-office-toast';
  document.body.appendChild(toast);
  let toastTimer = null;
  function showToast(message, isError) {
    toast.textContent = message;
    toast.classList.toggle('is-error', !!isError);
    toast.classList.add('is-open');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('is-open'); }, 4500);
  }

  function enabled() {
    const station = timer && timer.getStation ? timer.getStation() : null;
    return !!(station && station.office);
  }

  function spinner() { return '<span class="fdp-office-spin" aria-hidden="true"></span>'; }

  function reloadFiles() {
    if (typeof window.FDPReloadFiles === 'function') return Promise.resolve(window.FDPReloadFiles()).catch(function () {});
    return Promise.resolve();
  }

  // ---------- knoppen bij Word-bestanden ----------
  // Bewerkte versie hoort bij het origineel met dezelfde naam: "brief (bewerkt).docx" -> "brief.docx|.doc|...".
  function editedBase(name) {
    const match = /^(.*) \(bewerkt\)\.docx$/i.exec(name);
    return match ? match[1] : null;
  }

  function findOriginal(name, names) {
    const base = editedBase(name);
    if (base === null) return null;
    return names.find(function (other) { return other !== name && officeExt.test(other) && other.replace(/\.[^.]+$/, '') === base; }) || null;
  }

  function findEdited(name, names) {
    if (editedBase(name) !== null) return null;
    const wanted = name.replace(/\.[^.]+$/, '') + ' (bewerkt).docx';
    return names.indexOf(wanted) > -1 ? wanted : null;
  }

  function setBadge(item, kind, originalName) {
    let badge = item.querySelector(':scope > .fdp-version');
    const key = kind + '|' + (originalName || '') + '|' + lang();
    if (!kind) { if (badge) badge.remove(); item.classList.remove('fdp-is-edited'); return; }
    item.classList.toggle('fdp-is-edited', kind === 'edited');
    if (badge && badge.getAttribute('data-key') === key) return;
    if (!badge) {
      badge = document.createElement('div');
      item.insertBefore(badge, item.firstChild);
    }
    badge.className = 'fdp-version' + (kind === 'edited' ? ' fdp-version--edited' : '');
    badge.setAttribute('data-key', key);
    badge.innerHTML = kind === 'edited'
      ? '<span class="fdp-version__chip">' + icons.edit.replace('<svg ', '<svg width="13" height="13" ') + t('editedVersion') + '</span><span class="fdp-version__of">' + escapeHtml(t('editedOf').replace('{name}', originalName)) + '</span>'
      : '<span class="fdp-version__chip">' + t('original') + '</span>';
  }

  function pairVersions(on) {
    const items = Array.prototype.slice.call(list.querySelectorAll('li.upload-item[data-file-name]'));
    const names = items.map(function (item) { return item.getAttribute('data-file-name'); });
    items.forEach(function (item) {
      const name = item.getAttribute('data-file-name');
      if (!on) return setBadge(item, null);
      const original = findOriginal(name, names);
      if (original) {
        setBadge(item, 'edited', original);
        // Direct naast het origineel zetten.
        const originalItem = items[names.indexOf(original)];
        if (originalItem && originalItem.nextElementSibling !== item) originalItem.insertAdjacentElement('afterend', item);
      } else if (findEdited(name, names)) {
        setBadge(item, 'original');
      } else {
        setBadge(item, null);
      }
    });
  }

  function decorate() {
    const on = enabled();
    window.FDPOffice.enabled = on;
    pairVersions(on);
    list.querySelectorAll('li.upload-item[data-file-name]').forEach(function (item) {
      const name = item.getAttribute('data-file-name');
      const row = item.querySelector('.fdp-office-row');
      if (!on || !officeExt.test(name)) { if (row) row.remove(); return; }
      if (row && row.getAttribute('data-lang') === lang()) return;
      if (row) row.remove();
      const box = document.createElement('div');
      box.className = 'fdp-office-row';
      box.setAttribute('data-lang', lang());
      box.innerHTML = '<button type="button" class="fdp-office-btn fdp-office-btn--edit" data-office="edit">' + icons.edit + '<span>' + t('edit') + '</span></button>'
        + '<button type="button" class="fdp-office-btn fdp-office-btn--pdf" data-office="pdf">' + icons.pdf + '<span>' + t('makePdf') + '</span></button>';
      const actions = item.querySelector('.file-actions-row');
      if (actions && actions.parentNode === item) actions.insertAdjacentElement('afterend', box);
      else item.appendChild(box);
    });
  }

  list.addEventListener('click', function (event) {
    const btn = event.target.closest('[data-office]');
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation(); // niet ook het bestand selecteren/voorbeeld openen
    const item = btn.closest('li.upload-item');
    const name = item && item.getAttribute('data-file-name');
    if (!name) return;
    if (btn.getAttribute('data-office') === 'edit') chooseVersion(name);
    else makePdf(name, btn);
  }, true);

  async function makePdf(name, btn) {
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = spinner() + '<span>' + t('making') + '</span>';
    try {
      const response = await fetch('/office/pdf/' + encodeURIComponent(folder) + '/' + encodeURIComponent(name), { method: 'POST', cache: 'no-store' });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || t('pdfError'));
      showToast(t('pdfMade') + ' ' + data.file);
      reloadFiles();
    } catch (error) {
      showToast(error.message || t('pdfError'), true);
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }

  // ---------- keuze: bewerkte versie of origineel ----------
  const chooser = document.createElement('div');
  chooser.className = 'fdp-choose';
  chooser.setAttribute('role', 'dialog');
  chooser.setAttribute('aria-modal', 'true');
  document.body.appendChild(chooser);

  function currentNames() {
    return Array.prototype.map.call(list.querySelectorAll('li.upload-item[data-file-name]'), function (item) { return item.getAttribute('data-file-name'); });
  }

  function chooseVersion(name) {
    const edited = findEdited(name, currentNames());
    if (!edited) return openEditor(name);
    const docIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></svg>';
    chooser.innerHTML = '<div class="fdp-choose__card"><p class="fdp-choose__title">' + t('chooseTitle') + '</p><p class="fdp-choose__text">' + t('chooseText') + '</p>'
      + '<button type="button" class="fdp-choose__opt fdp-choose__opt--edited" data-open="' + escapeHtml(edited) + '"><span class="fdp-choose__icon">' + icons.edit + '</span><div><strong>' + t('chooseEdited') + '</strong><span>' + t('chooseEditedSub') + '</span></div></button>'
      + '<button type="button" class="fdp-choose__opt" data-open="' + escapeHtml(name) + '"><span class="fdp-choose__icon">' + docIcon + '</span><div><strong>' + t('chooseOriginal') + '</strong><span>' + t('chooseOriginalSub') + '</span></div></button>'
      + '<button type="button" class="fdp-choose__cancel" data-open="">' + t('chooseCancel') + '</button></div>';
    chooser.classList.add('is-open');
  }

  chooser.addEventListener('click', function (event) {
    const btn = event.target.closest('[data-open]');
    if (!btn && event.target !== chooser) return;
    chooser.classList.remove('is-open');
    const name = btn ? btn.getAttribute('data-open') : '';
    if (name) openEditor(name);
  });

  // Laat even zien waar de bewerkte versie staat.
  function flashItem(name) {
    const item = Array.prototype.find.call(list.querySelectorAll('li.upload-item[data-file-name]'), function (li) { return li.getAttribute('data-file-name') === name; });
    if (!item) return;
    item.classList.remove('fdp-flash'); void item.offsetWidth; item.classList.add('fdp-flash');
    setTimeout(function () { item.classList.remove('fdp-flash'); }, 3400);
  }

  // ---------- editor ----------
  const editor = document.createElement('div');
  editor.className = 'fdp-editor';
  editor.setAttribute('role', 'dialog');
  editor.setAttribute('aria-modal', 'true');
  document.body.appendChild(editor);

  let current = null; // { name, style, frame, dirty }

  const toolIcons = {
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
    redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h14"/></svg>',
    center: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M7 12h10M5 18h14"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M10 12h10M6 18h14"/></svg>',
    bullets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="5" cy="6" r="1.3" fill="currentColor"/><circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="5" cy="18" r="1.3" fill="currentColor"/><path d="M10 6h10M10 12h10M10 18h10"/></svg>',
    numbers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.5h1.5V9M4 9h3M4 14.5c.5-.7 2.8-.9 2.8.6 0 1.2-2.8 2.1-2.8 3.9H7" stroke-width="1.6"/></svg>'
  };
  const printIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="6" y="14" width="12" height="7" rx="1"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>';
  const colors = ['#000000', '#dc2626', '#1d4ed8', '#15803d', '#ea580c', '#7c3aed'];

  function tool(cmd, content, title, extra) {
    return '<button type="button" class="fdp-tool" data-cmd="' + cmd + '"' + (extra || '') + ' title="' + title + '" aria-label="' + title + '">' + content + '</button>';
  }

  function buildEditor(name) {
    editor.innerHTML = '<div class="fdp-editor__top">'
      + '<div class="fdp-editor__title">' + escapeHtml(name)
      + (editedBase(name) !== null ? '<span class="fdp-editor__badge fdp-editor__badge--edited">' + t('editedVersion') + '</span>'
        : (findEdited(name, currentNames()) ? '<span class="fdp-editor__badge">' + t('original') + '</span>' : ''))
      + '<small>' + t('hint') + '</small></div>'
      + '<button type="button" class="fdp-editor__act fdp-editor__act--close" data-act="close">' + t('cancel') + '</button>'
      + '<button type="button" class="fdp-editor__act fdp-editor__act--docx" data-act="save">' + t('save') + '</button>'
      + '<button type="button" class="fdp-editor__act fdp-editor__act--print" data-act="print">' + printIcon + t('print') + '</button>'
      + '</div>'
      + '<div class="fdp-editor__bar">'
      + tool('undo', toolIcons.undo, t('undo')) + tool('redo', toolIcons.redo, t('redo'))
      + '<span class="fdp-editor__sep"></span>'
      + tool('bold', '<b>B</b>', t('bold')) + tool('italic', '<i style="font-family:Georgia,serif">I</i>', t('italic')) + tool('underline', '<u>U</u>', t('underline'))
      + '<span class="fdp-editor__sep"></span>'
      + tool('block', t('normal'), t('normal'), ' data-arg="P"') + tool('block', t('h1'), t('h1'), ' data-arg="H1"') + tool('block', t('h2'), t('h2'), ' data-arg="H2"')
      + '<span class="fdp-editor__sep"></span>'
      + tool('size', 'A−', t('smaller'), ' data-arg="-1"') + tool('size', 'A+', t('bigger'), ' data-arg="1"')
      + '<span class="fdp-editor__sep"></span>'
      + tool('justifyLeft', toolIcons.left, t('left')) + tool('justifyCenter', toolIcons.center, t('center')) + tool('justifyRight', toolIcons.right, t('right'))
      + '<span class="fdp-editor__sep"></span>'
      + tool('insertUnorderedList', toolIcons.bullets, t('bullets')) + tool('insertOrderedList', toolIcons.numbers, t('numbers'))
      + '<span class="fdp-editor__sep"></span>'
      + colors.map(function (c) { return '<button type="button" class="fdp-swatch" data-cmd="foreColor" data-arg="' + c + '" style="background:' + c + '" title="' + t('color') + '" aria-label="' + t('color') + ' ' + c + '"></button>'; }).join('')
      + '</div>'
      + '<div class="fdp-editor__body"><p class="fdp-editor__hint"><em>' + t('note') + '</em></p><iframe class="fdp-editor__page" title="' + escapeHtml(name) + '"></iframe></div>'
      + '<div class="fdp-editor__loading">' + spinner() + '<span data-loading-text>' + t('opening') + '</span></div>';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function setLoading(text) {
    const box = editor.querySelector('.fdp-editor__loading');
    if (!box) return;
    box.hidden = !text;
    if (text) box.querySelector('[data-loading-text]').textContent = text;
    editor.querySelectorAll('.fdp-editor__act').forEach(function (b) { b.disabled = !!text && b.getAttribute('data-act') !== 'close'; });
  }

  function frameDoc() {
    return current && current.frame ? current.frame.contentDocument : null;
  }

  function fitFrame() {
    const doc = frameDoc();
    if (!doc || !current) return;
    current.frame.style.height = Math.max(1123, doc.documentElement.scrollHeight + 40) + 'px';
  }

  async function openEditor(name) {
    if (current) return; // al open (bijv. dubbel getikt)
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    current = { name: name, style: '', frame: null, dirty: false };
    buildEditor(name);
    editor.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    setLoading(t('opening'));
    try {
      const response = await fetch('/office/html/' + encodeURIComponent(folder) + '/' + encodeURIComponent(name), { cache: 'no-store' });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || t('openError'));
      if (!current || current.name !== name) return;
      current.style = data.style || '';
      const frame = editor.querySelector('iframe');
      current.frame = frame;
      // Eigen venster (iframe): de opmaak van het document raakt de kioskpagina niet.
      frame.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + current.style + '</style>'
        + '<style>html{background:#fff}body{margin:0;padding:2cm 2cm 3cm;min-height:25cm;outline:none;font-family:Calibri,Carlito,Arial,sans-serif;font-size:11pt;line-height:1.35;word-wrap:break-word;caret-color:#dc2626}'
        + 'img{max-width:100%;height:auto}table{max-width:100%}</style></head>'
        + '<body contenteditable="true" spellcheck="false">' + data.html + '</body></html>';
      frame.onload = function () {
        const doc = frameDoc();
        if (!doc) return;
        try { doc.execCommand('styleWithCSS', false, true); } catch (error) { /* oud */ }
        doc.addEventListener('input', function () { if (current) current.dirty = true; fitFrame(); });
        doc.addEventListener('selectionchange', updateToolState);
        doc.addEventListener('keyup', updateToolState);
        fitFrame();
        setLoading('');
        // Toetsenbord direct naar het document (niet naar de knop eronder).
        try { current.frame.contentWindow.focus(); doc.body.focus(); } catch (error) { /* negeer */ }
      };
    } catch (error) {
      setLoading('');
      closeEditor(true);
      showToast(error.message || t('openError'), true);
    }
  }

  function closeEditor(force) {
    if (!force && current && current.dirty && !window.confirm(t('unsaved'))) return;
    editor.classList.remove('is-open');
    document.body.style.overflow = '';
    current = null;
    setTimeout(function () { if (!current) editor.innerHTML = ''; }, 350);
  }

  function updateToolState() {
    const doc = frameDoc();
    if (!doc) return;
    ['bold', 'italic', 'underline', 'justifyLeft', 'justifyCenter', 'justifyRight', 'insertUnorderedList', 'insertOrderedList'].forEach(function (cmd) {
      const btn = editor.querySelector('.fdp-tool[data-cmd="' + cmd + '"]');
      if (!btn) return;
      let on = false;
      try { on = doc.queryCommandState(cmd); } catch (error) { on = false; }
      btn.classList.toggle('is-on', on);
    });
  }

  // Lettergrootte stap voor stap (pt), op de selectie.
  const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48];
  function changeSize(direction) {
    const doc = frameDoc();
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed) return;
    const range0 = sel.getRangeAt(0);
    let start = range0.startContainer;
    if (start.nodeType === 1 && start.childNodes[range0.startOffset]) start = start.childNodes[range0.startOffset];
    while (start && start.nodeType === 1 && start.firstChild) start = start.firstChild;
    const node = start && (start.nodeType === 1 ? start : start.parentElement);
    const currentPt = node ? parseFloat(doc.defaultView.getComputedStyle(node).fontSize) * 0.75 : 11;
    let index = sizes.findIndex(function (s) { return s >= Math.round(currentPt); });
    if (index === -1) index = sizes.length - 1;
    const next = sizes[Math.min(sizes.length - 1, Math.max(0, index + direction))];
    doc.execCommand('styleWithCSS', false, false);
    doc.execCommand('fontSize', false, '7');
    const made = [];
    doc.querySelectorAll('font[size="7"]').forEach(function (font) {
      const span = doc.createElement('span');
      span.style.fontSize = next + 'pt';
      while (font.firstChild) span.appendChild(font.firstChild);
      font.replaceWith(span);
      made.push(span);
      // Binnenliggende oude groottes weghalen, anders wint die.
      span.querySelectorAll('[style*="font-size"]').forEach(function (inner) { inner.style.fontSize = ''; });
    });
    doc.execCommand('styleWithCSS', false, true);
    // Selectie behouden, zodat je nog eens op Groter/Kleiner kunt tikken.
    if (made.length) {
      const range = doc.createRange();
      range.setStartBefore(made[0]);
      range.setEndAfter(made[made.length - 1]);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  editor.addEventListener('pointerdown', function (event) {
    // Knoppen mogen de selectie in het document niet wegnemen.
    if (event.target.closest('.fdp-tool,.fdp-swatch')) event.preventDefault();
  });

  editor.addEventListener('click', async function (event) {
    const act = event.target.closest('[data-act]');
    if (act) {
      const what = act.getAttribute('data-act');
      if (what === 'close') return closeEditor(false);
      return save(what);
    }
    const btn = event.target.closest('[data-cmd]');
    const doc = frameDoc();
    if (!btn || !doc) return;
    const cmd = btn.getAttribute('data-cmd');
    const arg = btn.getAttribute('data-arg');
    current.frame.contentWindow.focus();
    if (cmd === 'size') changeSize(Number(arg));
    else if (cmd === 'block') doc.execCommand('formatBlock', false, '<' + arg + '>');
    else doc.execCommand(cmd, false, arg || null);
    current.dirty = true;
    updateToolState();
    fitFrame();
  });

  // Wijzigingen terugschrijven in hetzelfde bestand; bij 'print' daarna direct printen.
  async function save(action) {
    const doc = frameDoc();
    if (!doc || !current) return;
    const printAfter = action === 'print';
    setLoading(printAfter ? t('preparing') : t('saving'));
    try {
      const response = await fetch('/office/save/' + encodeURIComponent(folder) + '/' + encodeURIComponent(current.name), {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ html: doc.body.innerHTML, style: current.style })
      });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || t('saveError'));
      closeEditor(true);
      if (!printAfter) showToast(t('saved'));
      await reloadFiles();
      decorate();
      flashItem(data.file);
      // Direct het printvenster van de kiosk openen voor het nieuwe bestand.
      if (printAfter && typeof window.startPrintFlow === 'function') window.startPrintFlow(encodeURIComponent(data.file));
    } catch (error) {
      setLoading('');
      showToast(error.message || t('saveError'), true);
    }
  }

  window.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && current) closeEditor(false);
  });

  // Sluit de editor als de sessie eindigt (computer op slot).
  function checkLocked() {
    if (current && document.body.classList.contains('fdp-kiosk-locked')) closeEditor(true);
  }

  new MutationObserver(decorate).observe(list, { childList: true });
  window.addEventListener('fdp-station-status', function () { decorate(); checkLocked(); });
  const toggle = document.getElementById('language-toggle');
  if (toggle) toggle.addEventListener('click', function () { setTimeout(decorate, 0); });
  setInterval(function () { decorate(); checkLocked(); }, 2000);
  decorate();
})();
