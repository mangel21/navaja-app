import { applyTranslations, initLanguage, supported, t } from "/i18n.js";

const lang = await initLanguage(supported(navigator.language), "/i18n");
applyTranslations(lang);

(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const code = $('code'), cells = [...document.querySelectorAll('#cells i')], err = $('err'), name = $('name');
  let busy = false;

  // ---- nombre propuesto a partir del navegador ----
  function guessName() {
    const ua = navigator.userAgent || '';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android' : t("phone.androidTablet");
    if (/Windows/.test(ua)) return 'Windows';
    if (/Macintosh/.test(ua)) return 'Mac';
    if (/Linux/.test(ua)) return 'Linux';
    return t("phone.device");
  }
  name.value = guessName();
  // En Android el modelo solo llega por esta vía (y no siempre).
  try {
    if (/Android/.test(navigator.userAgent) && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      navigator.userAgentData.getHighEntropyValues(['model']).then(v => {
        if (v && v.model && name.value === guessName()) name.value = 'Android ' + v.model;
      }).catch(() => {});
    }
  } catch (e) { /* sin modelo, se queda «Android» */ }

  function paint() {
    cells.forEach((c, i) => { c.textContent = code.value[i] || ''; c.classList.toggle('on', i === code.value.length && !busy); });
  }
  function setErr(t) { err.textContent = t || ''; }
  function shake() {
    const c = $('cells'); c.classList.add('shake');
    setTimeout(() => { c.classList.remove('shake'); code.value = ''; paint(); if (!busy) code.focus(); }, 450);
  }

  async function pair(body, fromQr) {
    if (busy) return;
    busy = true; setErr('');
    const n = name.value.trim();
    if (n) body.name = n;
    let r = null;
    try {
      r = await fetch('/api/pair', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Navaja': '1', 'Accept-Language': lang }, body: JSON.stringify(body),
      });
    } catch (e) { r = null; }
    if (r && r.ok) {
      try { sessionStorage.removeItem('nv-pair-redirect'); } catch (e) { /* da igual */ }
      location.replace('/');
      return;
    }
    const d = r ? await r.json().catch(() => ({})) : {};
    busy = false;
    $('auto').hidden = true; $('manual').hidden = false;
    if (!r) setErr(t("phone.pairOffline"));
    else if (r.status === 429) setErr(d.error || t("phone.rateLimit"));
    else setErr(fromQr ? t("phone.expiredQr") : (d.error || t("phone.invalidCode")));
    if (!fromQr) shake(); else { code.value = ''; paint(); }
  }

  code.addEventListener('input', () => {
    code.value = code.value.replace(/\D/g, '').slice(0, 6); paint(); setErr('');
    if (code.value.length === 6) pair({ code: code.value }, false);
  });
  // las casillas solo pintan; el campo real es #code
  document.getElementById('cells').addEventListener('click', () => code.focus());
  document.getElementById('manual').addEventListener('submit', e => e.preventDefault());

  // ---- arranque: ¿viene de escanear el QR? ----
  const m = /(?:^#|&)pair=([^&]+)/.exec(location.hash);
  if (m) {
    const token = decodeURIComponent(m[1]);
    history.replaceState(null, '', location.pathname + location.search); // el token no se queda en el historial
    $('manual').hidden = true; $('auto').hidden = false;
    pair({ token }, true);
  } else {
    paint();
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { type: 'module' }).catch(() => {});
  paint();
})();
