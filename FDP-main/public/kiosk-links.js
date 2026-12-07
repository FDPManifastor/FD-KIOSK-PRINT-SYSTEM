// Mailknoppen en andere externe links (Gmail, Hotmail, WhatsApp, ...).
// Alleen op stations met "linkGuard" in stations.json.
//
// In Chrome-kioskmodus opent zo'n link een schermvullend venster zonder knoppen.
// Daarom eerst een uitlegvenster: log uit als je klaar bent, en onderin staat de
// knop "Terug naar de kiosk" (die zet het hulpprogramma tools/kiosk-terugknop op de
// kioskcomputer neer). Eindigt de sessie (scherm op slot), dan sluit de kiosk de
// vensters die hij geopend heeft.
// Laden NA station-timer.js.
(function () {
  const timer = window.FDPStationTimer;
  if (!timer) return;

  const texts = {
    nl: {
      title: 'Je gaat naar {site}',
      logout: 'Log uit als je klaar bent.',
      logoutSub: 'Anders blijft je account open voor de volgende klant.',
      back: 'Terug naar de kiosk?',
      backSub: 'Tik onderin het scherm op de knop "Terug naar de kiosk".',
      go: 'Ga naar {site}',
      cancel: 'Annuleren'
    },
    en: {
      title: 'You are going to {site}',
      logout: 'Sign out when you are done.',
      logoutSub: 'Otherwise your account stays open for the next customer.',
      back: 'Back to the kiosk?',
      backSub: 'Tap the "Back to the kiosk" button at the bottom of the screen.',
      go: 'Go to {site}',
      cancel: 'Cancel'
    }
  };
  function lang() {
    try { return localStorage.getItem('fdp-lang') === 'en' ? 'en' : 'nl'; } catch (error) { return 'nl'; }
  }
  function t(key, site) { return (texts[lang()][key] || key).replace('{site}', site || ''); }
  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function on() {
    const station = timer.getStation ? timer.getStation() : null;
    return !!(station && station.linkGuard);
  }

  const style = document.createElement('style');
  style.textContent = [
    '.fdp-leave{position:fixed;inset:0;z-index:2147482700;display:flex;align-items:center;justify-content:center;padding:1.2rem;background:rgba(24,24,27,.6);',
    'opacity:0;pointer-events:none;transition:opacity .2s ease;font-family:Manrope,system-ui,sans-serif;color:#18181b}',
    '.fdp-leave.is-open{opacity:1;pointer-events:auto}',
    '.fdp-leave__card{width:min(34rem,100%);background:#fff;border-radius:24px;padding:28px;box-shadow:0 30px 80px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:16px;',
    'transform:scale(.96);transition:transform .25s cubic-bezier(.2,.9,.3,1.2)}',
    '.fdp-leave.is-open .fdp-leave__card{transform:none}',
    '.fdp-leave__title{margin:0;font-size:1.6rem;font-weight:800;letter-spacing:-.02em}',
    '.fdp-leave__row{display:flex;gap:14px;align-items:flex-start;border-radius:16px;padding:14px 16px}',
    '.fdp-leave__row--warn{background:#fef2f2;border:1px solid #fecaca;color:#7f1d1d}',
    '.fdp-leave__row--info{background:#f4f4f5;color:#27272a}',
    '.fdp-leave__row strong{display:block;font-size:1.1rem;font-weight:800}',
    '.fdp-leave__row span{display:block;font-size:.95rem;margin-top:2px;line-height:1.4}',
    '.fdp-leave__icon{flex:none;width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center}',
    '.fdp-leave__row--warn .fdp-leave__icon{background:#dc2626;color:#fff}',
    '.fdp-leave__row--info .fdp-leave__icon{background:#18181b;color:#fff}',
    '.fdp-leave__icon svg{width:22px;height:22px}',
    '.fdp-leave__btns{display:flex;gap:12px;margin-top:4px}',
    '.fdp-leave__cancel{position:relative !important;min-height:60px;padding:0 22px;border:0;border-radius:16px;background:#f4f4f5;color:#3f3f46;font:800 1.05rem Manrope,system-ui,sans-serif;cursor:pointer}',
    '.fdp-leave__go{position:relative !important;flex:1;min-height:60px;border:0;border-radius:16px;background:#1d4ed8;color:#fff;font:800 1.15rem Manrope,system-ui,sans-serif;cursor:pointer}'
  ].join('');
  document.head.appendChild(style);

  const box = document.createElement('div');
  box.className = 'fdp-leave';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  document.body.appendChild(box);

  const lockIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const backIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>';

  let pending = null; // { href, site }
  const opened = [];

  function siteName(link) {
    const text = (link.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) return text;
    try { return new URL(link.href).hostname.replace(/^www\./, ''); } catch (error) { return link.href; }
  }

  function show(href, site) {
    pending = { href: href, site: site };
    box.innerHTML = '<div class="fdp-leave__card">'
      + '<p class="fdp-leave__title">' + esc(t('title', site)) + '</p>'
      + '<div class="fdp-leave__row fdp-leave__row--warn"><span class="fdp-leave__icon">' + lockIcon + '</span><div><strong>' + t('logout') + '</strong><span>' + t('logoutSub') + '</span></div></div>'
      + '<div class="fdp-leave__row fdp-leave__row--info"><span class="fdp-leave__icon">' + backIcon + '</span><div><strong>' + t('back') + '</strong><span>' + t('backSub') + '</span></div></div>'
      + '<div class="fdp-leave__btns"><button type="button" class="fdp-leave__cancel" data-leave="cancel">' + t('cancel') + '</button>'
      + '<button type="button" class="fdp-leave__go" data-leave="go">' + esc(t('go', site)) + '</button></div></div>';
    box.classList.add('is-open');
  }

  function hide() {
    box.classList.remove('is-open');
    pending = null;
  }

  box.addEventListener('click', function (event) {
    if (event.target === box) return hide();
    const btn = event.target.closest('[data-leave]');
    if (!btn) return;
    if (btn.getAttribute('data-leave') === 'go' && pending) {
      const win = window.open(pending.href, '_blank');
      // Geen opener = null: dan mag de kiosk het venster later niet meer sluiten.
      if (win) opened.push(win);
      window.dispatchEvent(new CustomEvent('fdp:external-link', { detail: { href: pending.href } }));
    }
    hide();
  });

  // Alle links naar een andere site via het uitlegvenster.
  document.addEventListener('click', function (event) {
    if (!on()) return;
    const link = event.target.closest('a[href]');
    if (!link || link.closest('.fdp-leave')) return;
    let url;
    try { url = new URL(link.getAttribute('href'), window.location.href); } catch (error) { return; }
    if (!/^https?:$/.test(url.protocol) || url.origin === window.location.origin) return;
    event.preventDefault();
    event.stopPropagation();
    show(url.href, siteName(link));
  }, true);

  // Sessie voorbij (scherm op slot): de vensters die de kiosk opende, sluiten.
  let wasLocked = document.body.classList.contains('fdp-kiosk-locked');
  new MutationObserver(function () {
    const locked = document.body.classList.contains('fdp-kiosk-locked');
    if (locked && !wasLocked) {
      opened.splice(0).forEach(function (win) { try { win.close(); } catch (error) { /* negeer */ } });
      hide();
    }
    wasLocked = locked;
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  window.addEventListener('keydown', function (event) { if (event.key === 'Escape' && pending) hide(); });
})();
