// Kioskscherm altijd weer bovenaan beginnen, zodat de volgende klant meteen de
// QR-code ziet. Laden NA kiosk-lock.js.
//
// - Na herladen: de browser onthoudt de scrollpositie niet meer.
// - Bij een nieuwe sessie (computer geactiveerd), aan het eind van een sessie
//   (scherm op slot) en bij "Nieuwe sessie": terug naar boven.
// - Een knop "Naar boven" verschijnt zodra je ver naar beneden bent gescrold.
// - Na 3 minuten zonder aanraking scrolt de pagina rustig terug naar boven.
(function () {
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (error) { /* oud */ }

  const idleMs = 3 * 60 * 1000;
  const showButtonAfterPx = 500;

  const texts = { nl: 'Naar boven', en: 'Back to top' };
  function lang() {
    try { return localStorage.getItem('fdp-lang') === 'en' ? 'en' : 'nl'; } catch (error) { return 'nl'; }
  }

  // Ook binnenliggende scrollvakken (bijv. het voorbeeld) terugzetten, maar niet de editor of popups.
  function resetInnerScroll() {
    document.querySelectorAll('main, main *, #preview-section, #preview-section *').forEach(function (el) {
      if (el.scrollTop > 0 && !el.closest('.fdp-editor,.modal-content,.fdp-choose')) el.scrollTop = 0;
    });
  }

  // smooth = rustig scrollen (knop, na inactiviteit); anders direct (nieuwe klant, slot, herladen).
  // 'instant' omdat de pagina zelf scroll-behavior: smooth heeft.
  // Eigen animatie van maximaal een halve seconde (de standaard 'smooth' duurt over lange pagina's seconden).
  let animation = null;
  function glideToTop() {
    if (animation) cancelAnimationFrame(animation);
    const from = window.scrollY;
    const start = performance.now();
    const duration = Math.min(500, 200 + from / 10);
    function step(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      window.scrollTo({ top: Math.round(from * (1 - eased)), left: 0, behavior: 'instant' });
      animation = p < 1 ? requestAnimationFrame(step) : null;
    }
    animation = requestAnimationFrame(step);
  }

  function toTop(smooth) {
    if (smooth) glideToTop();
    else window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    resetInnerScroll();
    if (!smooth) {
      // Nog een keer kort daarna: soms verschuift de pagina nog door nieuwe inhoud.
      setTimeout(function () { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, 250);
    }
  }

  toTop(false);
  window.addEventListener('load', function () { toTop(false); });
  window.addEventListener('pageshow', function () { toTop(false); });

  // Nieuwe klant: computer net geactiveerd.
  window.addEventListener('fdp-kiosk-unlocked', function () { toTop(false); });

  // Sessie voorbij: zodra het scherm op slot gaat.
  let wasLocked = document.body.classList.contains('fdp-kiosk-locked');
  new MutationObserver(function () {
    const locked = document.body.classList.contains('fdp-kiosk-locked');
    if (locked && !wasLocked) toTop(false);
    wasLocked = locked;
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  const newSessionButton = document.getElementById('new-session-btn');
  if (newSessionButton) newSessionButton.addEventListener('click', function () { setTimeout(function () { toTop(true); }, 300); });

  // Knop "Naar boven".
  const style = document.createElement('style');
  style.textContent = [
    '.fdp-totop{position:fixed !important;left:1.2rem;bottom:1.2rem;z-index:2147480000;display:flex;align-items:center;gap:.5rem;border:0;border-radius:999px;',
    'min-height:56px;padding:0 1.2rem 0 1rem;background:#111827;color:#fff;font:800 1rem Manrope,system-ui,sans-serif;box-shadow:0 10px 25px rgba(0,0,0,.25);cursor:pointer;',
    'opacity:0;transform:translateY(20px);pointer-events:none;transition:opacity .25s ease,transform .3s cubic-bezier(.2,.9,.3,1.2)}',
    '.fdp-totop.is-visible{opacity:1;transform:none;pointer-events:auto}',
    '.fdp-totop svg{width:22px;height:22px}',
    'body.fdp-kiosk-locked .fdp-totop{display:none}'
  ].join('');
  document.head.appendChild(style);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fdp-totop';
  document.body.appendChild(button);

  let buttonLang = '';
  function renderButton() {
    if (buttonLang === lang()) return;
    buttonLang = lang();
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg><span>' + texts[buttonLang] + '</span>';
  }
  renderButton();

  button.addEventListener('click', function () { toTop(true); });

  function update() {
    renderButton();
    button.classList.toggle('is-visible', window.scrollY > showButtonAfterPx);
  }
  window.addEventListener('scroll', update, { passive: true });
  update();

  // Na een tijd zonder aanraking rustig terug naar boven.
  let lastActivity = Date.now();
  ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(function (type) {
    window.addEventListener(type, function () { lastActivity = Date.now(); }, { capture: true, passive: true });
  });
  setInterval(function () {
    update();
    if (window.scrollY > 0 && Date.now() - lastActivity > idleMs && !document.querySelector('.fdp-editor.is-open')) {
      toTop(true);
      lastActivity = Date.now();
    }
  }, 5000);
})();
