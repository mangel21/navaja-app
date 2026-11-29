// Navaja móvil · service worker.
// Guarda en caché solo la interfaz (hoja de estilos, script, manifiesto, fuentes e iconos).
// Nunca toca /api, /f ni /thumb: son datos del PC y siempre van a la red.
import { initLanguage, supported, t } from "/i18n.js";
const VER = 'navaja-ui-2';
const SHELL = ['/app.css', '/app.js', '/pair.js', '/i18n.js', '/i18n/es.json', '/i18n/en.json', '/manifest.webmanifest'];

async function offline() {
  const cache = await caches.open(VER);
  const lang = await initLanguage(supported(navigator.language), '/i18n', (url) => cache.match(url));
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Navaja</title><style>
:root{color-scheme:dark light}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;text-align:center;
font:16px/1.45 -apple-system,system-ui,sans-serif;background:#0b0b0c;color:#ededeb}
@media(prefers-color-scheme:light){body{background:#fff;color:#1f2328}}
p{color:#82827d;margin:6px 0 20px}button{height:48px;padding:0 22px;border-radius:6px;border:0;background:#f2f2ef;color:#0b0b0c;font:600 16px inherit}
@media(prefers-color-scheme:light){button{background:#1f2328;color:#fff}}</style>
<div><h1 style="font-size:24px;margin:0">${t("phone.offline")}</h1>
<p>${t("phone.offlineHelp")}</p>
<button onclick="location.reload()">${t("retry")}</button></div></html>`;
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isData = u => u.pathname.startsWith('/api/') || u.pathname === '/f' || u.pathname === '/thumb';
const isStatic = u => u.pathname.startsWith('/fonts/') || /^\/icon-\d+\.png$/.test(u.pathname);
const isShell = u => SHELL.includes(u.pathname);

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== location.origin || isData(u) || req.headers.has('range')) return;

  // Páginas: siempre de la red (la misma ruta "/" sirve una página u otra según haya sesión).
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(async () => new Response(await offline(), { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
    return;
  }

  // Fuentes e iconos: primero la caché.
  if (isStatic(u)) {
    e.respondWith(caches.open(VER).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) c.put(req, r.clone());
      return r;
    }));
    return;
  }

  // Hoja de estilos, script y manifiesto: primero la red, y la caché si el PC no responde.
  if (isShell(u)) {
    e.respondWith(caches.open(VER).then(async c => {
      try {
        const r = await fetch(req);
        if (r.ok) c.put(req, r.clone());
        return r;
      } catch (err) {
        const hit = await c.match(req);
        if (hit) return hit;
        throw err;
      }
    }));
  }
});
