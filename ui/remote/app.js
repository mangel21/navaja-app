// Navaja móvil · lógica de la interfaz. Sin dependencias, sin compilar.
// Todo lo que viene del servidor (nombres de archivo, mensajes) entra al DOM con textContent
// (a través de h()): no hay innerHTML con datos. Los únicos innerHTML son los iconos, que son texto fijo.
'use strict';
(() => {

// ============================================================ utilidades
const $ = (s, r = document) => r.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') el[k] = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  const add = k => {
    if (k == null || k === false) return;
    if (Array.isArray(k)) k.forEach(add);
    else el.append(k.nodeType ? k : String(k));
  };
  kids.forEach(add);
  return el;
}

const ICONS = {
  down: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  warn: '<path d="M12 8v5M12 16.5v.5M10.3 4.6L3 18a2 2 0 001.7 3h14.6A2 2 0 0021 18L13.7 4.6a2 2 0 00-3.4 0z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/>',
  again: '<path d="M4 12a8 8 0 0113.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 01-13.7 5.6L4 15.5M4 20v-4.5h4.5"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  file: '<path d="M6 3h8l5 5v13H6zM14 3v5h5"/>',
  cloud: '<path d="M7 18a4 4 0 01-.6-7.96A6 6 0 0118 9.5 4.25 4.25 0 0117.5 18z"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  monitor: '<path d="M3 5h18v11H3zM8 20h8M12 16v4"/>',
  pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  drive: '<path d="M3 14h18v5H3zM3 14l3-8h12l3 8M7 16.5h.01"/>',
  home: '<path d="M4 11l8-7 8 7M6 10v10h12V10"/>',
  image: '<path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9.5h.01"/>',
  music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  film: '<path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4"/>',
  doc: '<path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7"/>',
  desktop: '<path d="M3 5h18v11H3zM8 20h8M12 16v4"/>',
  phone: '<path d="M7 3h10v18H7zM11 18h2"/>',
  logout: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
  share: '<path d="M12 15V4M8 7.5l4-4 4 4M6 11H5v9h14v-9h-1"/>',
  caret: '<path d="M6 9l6 6 6-6"/>',
};
const iconCache = new Map();
function ico(name, cls = 'ico') {
  let tpl = iconCache.get(name);
  if (!tpl) {
    tpl = document.createElementNS(NS, 'svg');
    tpl.setAttribute('viewBox', '0 0 24 24');
    tpl.setAttribute('aria-hidden', 'true');
    tpl.innerHTML = ICONS[name] || ICONS.file; // texto fijo del propio código
    iconCache.set(name, tpl);
  }
  const s = tpl.cloneNode(true);
  s.setAttribute('class', cls);
  return s;
}

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento: no pasa nada */ } },
};
const session = {
  get(k, d) { try { const v = sessionStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* idem */ } },
};

const put = (parent, ...kids) => parent.append(...kids.flat().filter(k => k != null && k !== false));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clamp01 = x => Math.max(0, Math.min(1, x));
const comma = s => String(s).replace('.', ',');
const size = b => b >= 1e9 ? comma((b / 1e9).toFixed(2)) + ' GB'
  : b >= 1e6 ? comma((b / 1e6).toFixed(b >= 1e8 ? 0 : 1)) + ' MB'
  : Math.max(1, Math.round(b / 1e3)) + ' KB';
const extOf = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
const baseName = p => p.split(/[\\/]/).filter(Boolean).pop() || p;
const safeUrl = u => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//');
const withQuery = (u, q) => u + (u.includes('?') ? '&' : '?') + q;

const S = {
  info: null, catalog: null, catalogErr: '', extKind: new Map(),
  tab: 'convert', skew: 0,
  uploads: [], sel: new Set(),
  jobs: [], jobsLoaded: false,
  hidden: new Set(store.get('nv-hidden', [])),
  trashed: new Set(), expanded: new Set(),
  conn: 'wait',
};
const nowS = () => (Date.now() + S.skew) / 1000;

function ago(t) {
  const d = nowS() - t;
  if (d < 45) return 'ahora';
  if (d < 3600) return `hace ${Math.max(1, Math.round(d / 60))} min`;
  if (d < 86400) return `hace ${Math.floor(d / 3600)} h`;
  return fmtDate(t);
}
function fmtDate(t) {
  const d = new Date(t * 1000), n = new Date();
  return d.toLocaleDateString('es-ES', d.getFullYear() === n.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

// ============================================================ red
class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

let leaving = false;
function goPair() {
  if (leaving) return;
  leaving = true;
  const last = session.get('nv-pair-redirect', 0);
  if (Date.now() - last < 4000) return; // evita un bucle si el servidor se equivoca
  session.set('nv-pair-redirect', Date.now());
  location.replace('/'); // sin sesión, "/" sirve pair.html
}

async function api(path, { method = 'GET', json, signal } = {}) {
  const headers = {};
  if (method !== 'GET') headers['X-Navaja'] = '1';
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  let r;
  try {
    r = await fetch(path, {
      method, headers, signal, credentials: 'same-origin', cache: 'no-store',
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('Sin conexión con el PC', 0);
  }
  const date = Date.parse(r.headers.get('Date') || '');
  if (date) S.skew = date - Date.now();
  if (r.status === 401) { goPair(); throw new ApiError('Sin sesión', 401); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError((d && d.error) || `El PC respondió ${r.status}`, r.status);
  return d || {};
}

// ============================================================ avisos y hojas
function toast(text, kind = '', ms = 4200, action = null) {
  const el = h('div', { class: 'toast ' + kind, role: kind === 'err' ? 'alert' : null },
    ico(kind === 'ok' ? 'check' : kind === 'err' ? 'warn' : 'info'),
    h('span', { class: 't' }, text),
    action && h('button', { class: 'a', type: 'button', onclick: () => { action.fn(); dismiss(); } }, action.label));
  const dismiss = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  $('#toasts').append(el);
  setTimeout(dismiss, ms);
}

const sheets = [];
function openSheet({ onClose, label } = {}) {
  const z = 40 + sheets.length * 4;
  const scrim = h('div', { class: 'sheet-scrim', style: `z-index:${z}` });
  const body = h('div', { class: 'sheet-body' });
  const foot = h('div', { class: 'sheet-foot' });
  const el = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label || null, tabindex: '-1', style: `z-index:${z + 1}` },
    h('div', { class: 'grab' }), body, foot);
  const s = {
    el, body, foot, closed: false,
    close() {
      if (s.closed) return;
      s.closed = true;
      sheets.splice(sheets.indexOf(s), 1);
      el.querySelectorAll('video,audio').forEach(m => { try { m.pause(); } catch { /* da igual */ } });
      el.classList.add('closing'); scrim.classList.add('closing');
      setTimeout(() => { el.remove(); scrim.remove(); }, 230);
      if (!sheets.length) document.documentElement.classList.remove('lock');
      if (onClose) onClose();
    },
  };
  scrim.addEventListener('click', s.close);
  // Deslizar hacia abajo desde arriba de la hoja la cierra.
  let y0 = null;
  el.addEventListener('touchstart', e => { y0 = body.scrollTop <= 0 && !e.target.closest('video,audio,input[type=range]') ? e.touches[0].clientY : null; }, { passive: true });
  el.addEventListener('touchmove', e => { if (y0 == null) return; const dy = e.touches[0].clientY - y0; if (dy > 0) el.style.transform = `translateY(${dy}px)`; }, { passive: true });
  el.addEventListener('touchend', e => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0; y0 = null; el.style.transform = '';
    if (dy > 90) s.close();
  });
  document.body.append(scrim, el);
  sheets.push(s);
  document.documentElement.classList.add('lock');
  el.focus({ preventScroll: true });
  return s;
}
const closeAllSheets = () => [...sheets].reverse().forEach(s => s.close());
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheets.length) sheets[sheets.length - 1].close(); });

function confirmSheet({ title, text, ok = 'Continuar', danger = false }) {
  return new Promise(resolve => {
    let answered = false;
    const s = openSheet({ label: title, onClose: () => { if (!answered) resolve(false); } });
    const yes = () => { answered = true; resolve(true); s.close(); };
    s.body.append(h('h3', {}, title), h('p', { class: 'sub-t' }, text));
    s.foot.append(
      h('button', { class: 'btn main', type: 'button', onclick: yes, style: danger ? 'background:var(--err);border-color:var(--err);color:#fff' : null }, ok),
      h('button', { class: 'btn', type: 'button', style: 'margin-top:8px', onclick: () => s.close() }, 'Cancelar'));
  });
}

const cloudOk = new Set();
async function guardCloud(files) {
  const c = files.filter(f => f.cloud && !cloudOk.has(f.path));
  if (!c.length) return true;
  const ok = await confirmSheet({
    title: 'Archivo en la nube',
    text: c.length === 1
      ? `«${c[0].name}» está solo en OneDrive. Abrirlo, bajarlo o convertirlo lo descarga entero al PC y puede tardar.`
      : `${c.length} de estos archivos están solo en OneDrive. Usarlos los descarga enteros al PC y puede tardar.`,
    ok: 'Seguir',
  });
  if (ok) c.forEach(f => cloudOk.add(f.path));
  return ok;
}

// ============================================================ catálogo
async function loadCatalog() {
  try {
    const c = await api('/api/catalog');
    S.catalog = c; S.catalogErr = '';
    S.extKind = new Map();
    for (const [k, v] of Object.entries(c.kinds || {})) for (const e of v.exts || []) if (!S.extKind.has(e)) S.extKind.set(e, k);
  } catch (e) {
    if (e.status !== 401) S.catalogErr = e.message;
  }
  renderConvert();
}
const kindLabel = k => (k && S.catalog && S.catalog.kinds[k] && S.catalog.kinds[k].label) || 'Otros archivos';
const kindOfFile = f => S.extKind.get(f.ext) || (f.kind && S.catalog && S.catalog.kinds[f.kind] ? f.kind : null);
const accepts = (op, f) => op.accepts ? op.accepts.includes(f.ext) : op.kind === kindOfFile(f);
const opsFor = files => S.catalog ? S.catalog.operations.filter(op => files.some(f => accepts(op, f))) : [];

function groupFiles(files) {
  const m = new Map();
  for (const f of files) {
    const k = kindOfFile(f) || '';
    if (!m.has(k)) m.set(k, { kind: k, label: kindLabel(k), files: [] });
    m.get(k).files.push(f);
  }
  return [...m.values()];
}

// ============================================================ guardar en el móvil
const SAVE_IN_PAGE_MAX = 250e6; // por encima, que lo baje el navegador (no cabe cómodo en memoria)
const savedSet = new Set(store.get('nv-saved', []));
const markSaved = p => { savedSet.add(p); store.set('nv-saved', [...savedSet].slice(-300)); };
const saving = new Map(); // ruta -> 0..1
const saveUI = new Map(); // ruta -> Set<{el, fn}>
function onSave(path, el, fn) {
  if (!saveUI.has(path)) saveUI.set(path, new Set());
  saveUI.get(path).add({ el, fn });
}
function emitSave(path) {
  const set = saveUI.get(path);
  if (!set) return;
  for (const o of [...set]) { if (!o.el.isConnected) set.delete(o); else o.fn(); }
}

function download(url, name) {
  const a = h('a', { href: url, download: name || '' });
  document.body.append(a); a.click(); a.remove();
}

async function fetchFile(f, onProgress) {
  const r = await fetch(f.url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('El PC respondió ' + r.status);
  const type = r.headers.get('Content-Type') || 'application/octet-stream';
  const total = +r.headers.get('Content-Length') || f.size || 0;
  if (!r.body || !r.body.getReader) return new File([await r.blob()], f.name, { type });
  const reader = r.body.getReader(); const parts = []; let got = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    const p = total ? clamp01(got / total) : 0;
    if (p - last > 0.01) { last = p; onProgress(p); }
  }
  return new File(parts, f.name, { type });
}

async function saveFiles(files) {
  files = files.filter(f => f.url && !saving.has(f.path));
  if (!files.length) return;
  if (!(await guardCloud(files))) return;
  const total = files.reduce((a, f) => a + (f.size || 0), 0);
  const inPage = total <= SAVE_IN_PAGE_MAX && !!window.ReadableStream;

  if (!inPage) {
    // Demasiado grande para tenerlo en memoria: lo baja el propio navegador.
    for (const [i, f] of files.entries()) { setTimeout(() => download(f.dl || f.url, f.name), i * 700); markSaved(f.path); emitSave(f.path); }
    toast(files.length === 1
      ? 'El navegador lo está bajando. Mira la flecha de descargas; queda en Descargas.'
      : 'El navegador está bajando los archivos. Mira la flecha de descargas.', '', 8000);
    return;
  }

  files.forEach(f => { saving.set(f.path, 0); emitSave(f.path); });
  const ready = [];
  try {
    for (const f of files) {
      ready.push(await fetchFile(f, p => { saving.set(f.path, p); emitSave(f.path); }));
      saving.set(f.path, 1); emitSave(f.path);
    }
  } catch (err) {
    files.forEach(f => { saving.delete(f.path); emitSave(f.path); });
    toast('No se pudo guardar: ' + err.message, 'err', 6000);
    return;
  }
  files.forEach(f => saving.delete(f.path));

  const finish = () => { files.forEach(f => { markSaved(f.path); emitSave(f.path); }); };
  const canShare = !!(navigator.canShare && navigator.canShare({ files: ready }));
  if (canShare) {
    files.forEach(f => emitSave(f.path));
    try {
      await navigator.share({ files: ready });
      finish(); toast(files.length === 1 ? 'Guardado en el móvil' : 'Guardados en el móvil', 'ok');
      return;
    } catch (e) {
      if (e.name === 'AbortError') { files.forEach(f => emitSave(f.path)); return; }
      if (e.name === 'NotAllowedError') {
        // iOS caduca el permiso si la descarga fue larga: hace falta un toque nuevo.
        files.forEach(f => emitSave(f.path));
        toast('Listo para guardar.', 'ok', 15000, {
          label: 'Guardar',
          fn: () => navigator.share({ files: ready }).then(finish).catch(() => {}),
        });
        return;
      }
      // cualquier otro fallo: se baja como archivo normal
    }
  }
  ready.forEach((file, i) => {
    const url = URL.createObjectURL(file);
    setTimeout(() => { download(url, file.name); setTimeout(() => URL.revokeObjectURL(url), 60000); }, i * 600);
  });
  finish();
  toast('Pasado al móvil. Si el navegador pregunta, pulsa «Descargar»: queda en Descargas.', 'ok', 6500);
}

function saveButton(f) {
  const circ = 2 * Math.PI * 20.5;
  const btn = h('button', { class: 'round', type: 'button', 'data-act': 'save' });
  const paint = () => {
    const p = saving.get(f.path);
    btn.className = 'round' + (p == null && savedSet.has(f.path) ? ' done' : '');
    btn.disabled = p != null;
    btn.setAttribute('aria-label', p != null ? 'Guardando' : savedSet.has(f.path) ? 'Guardar otra vez en el móvil' : 'Guardar en el móvil');
    if (p != null) {
      btn.replaceChildren(
        (() => {
          const s = document.createElementNS(NS, 'svg');
          s.setAttribute('class', 'ring'); s.setAttribute('viewBox', '0 0 44 44');
          const c = document.createElementNS(NS, 'circle');
          c.setAttribute('cx', 22); c.setAttribute('cy', 22); c.setAttribute('r', 20.5);
          c.setAttribute('stroke-dasharray', circ); c.setAttribute('stroke-dashoffset', circ * (1 - p));
          s.append(c); return s;
        })(),
        h('span', { class: 'pct' }, Math.round(p * 100)));
    } else btn.replaceChildren(ico(savedSet.has(f.path) ? 'check' : 'down'));
  };
  btn.addEventListener('click', ev => { ev.stopPropagation(); saveFiles([f]); });
  onSave(f.path, btn, paint);
  paint();
  return btn;
}

// ============================================================ miniaturas y filas
const thumbUrl = (u, s = 192) => withQuery(u, 's=' + s);
const VIEW = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'heic', 'heif', 'svg'],
  video: ['mp4', 'm4v', 'mov', 'webm'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'],
  pdf: ['pdf'],
};
function viewKind(f) {
  for (const [k, list] of Object.entries(VIEW)) if (list.includes(f.ext)) return k;
  return null;
}

function thumbEl(e) {
  const box = h('div', { class: 'thumb' + (e.dir ? ' dir' : '') });
  if (e.dir) { box.append(ico('folder')); return box; }
  box.append(h('span', { class: 'code' }, e.ext || 'ARCHIVO'));
  if (e.thumb && !e.cloud && safeUrl(e.thumb)) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', src: thumbUrl(e.thumb) });
    img.addEventListener('error', () => img.remove());
    box.append(img);
  }
  return box;
}

function entryMeta(e) {
  return [
    e.ext && !e.cloud && h('span', { class: 'tag out' }, h('span', {}, e.ext)),
    e.cloud && h('span', { class: 'cloud' }, ico('cloud'), 'En la nube'),
    h('span', { class: 'mono' }, size(e.size || 0)),
    e.mtime ? h('span', {}, fmtDate(e.mtime)) : null,
  ];
}

function reconcile(box, items, key, sig, build) {
  const old = new Map();
  for (const n of box.children) if (n.dataset && n.dataset.k != null) old.set(n.dataset.k, n);
  let prev = null;
  for (const it of items) {
    const k = String(key(it)), s = sig(it);
    let n = old.get(k);
    if (n) old.delete(k);
    if (!n || n.dataset.s !== s) {
      const fresh = build(it);
      fresh.dataset.k = k; fresh.dataset.s = s;
      if (n) n.replaceWith(fresh);
      n = fresh;
    }
    const want = prev ? prev.nextSibling : box.firstChild;
    if (want !== n) box.insertBefore(n, want);
    prev = n;
  }
  old.forEach(n => n.remove());
}

// ============================================================ hoja de un archivo
function openFileSheet(f, { view = false } = {}) {
  const s = openSheet({ label: f.name });
  const vk = viewKind(f);
  const hasThumb = f.thumb && !f.cloud && safeUrl(f.thumb);
  const media = h('div', { class: 'media', hidden: !hasThumb });
  if (hasThumb) {
    const img = h('img', { alt: '', src: thumbUrl(f.thumb, 512) });
    img.addEventListener('error', () => { media.hidden = true; });
    media.append(img);
  }
  const prog = h('i');
  const progBox = h('div', { class: 'save-progress', hidden: true }, prog);
  const saveLbl = h('span', {}, 'Guardar en el móvil');
  const saveBtn = h('button', { class: 'btn main', type: 'button', onclick: () => saveFiles([f]) }, ico('down'), saveLbl);
  const paint = () => {
    const p = saving.get(f.path);
    progBox.hidden = p == null; prog.style.transform = `scaleX(${p || 0})`;
    saveBtn.disabled = p != null;
    saveLbl.textContent = p != null ? `Pasando al móvil · ${Math.round(p * 100)} %` : savedSet.has(f.path) ? 'Guardar otra vez' : 'Guardar en el móvil';
  };
  onSave(f.path, saveBtn, paint); paint();

  async function doView() {
    if (!(await guardCloud([f]))) return;
    if (vk === 'pdf') {
      const a = h('a', { href: f.url, target: '_blank', rel: 'noopener' });
      document.body.append(a); a.click(); a.remove();
      return;
    }
    media.hidden = false; media.className = 'media';
    if (vk === 'image') {
      const img = h('img', { alt: f.name, src: f.url });
      img.addEventListener('error', () => {
        if (hasThumb) { img.src = thumbUrl(f.thumb, 512); media.append(h('div', { class: 'cap' }, 'Este navegador no puede mostrar el original. Es una vista reducida.')); }
        else { media.replaceChildren(h('div', { class: 'cap' }, 'Este navegador no puede mostrar este archivo. Bájalo o conviértelo.')); }
      }, { once: true });
      media.replaceChildren(img);
    } else if (vk === 'video') {
      const v = h('video', { src: f.url, controls: true, playsinline: true, preload: 'metadata', poster: hasThumb ? thumbUrl(f.thumb, 512) : null });
      v.addEventListener('error', () => media.append(h('div', { class: 'cap' }, 'No se puede reproducir aquí. Bájalo al móvil o conviértelo a MP4.')), { once: true });
      media.replaceChildren(v); v.play().catch(() => {});
    } else if (vk === 'audio') {
      const a = h('audio', { src: f.url, controls: true, preload: 'metadata' });
      a.addEventListener('error', () => media.append(h('div', { class: 'cap' }, 'No se puede reproducir aquí. Bájalo al móvil.')), { once: true });
      media.replaceChildren(...[hasThumb ? media.firstChild : null, a].filter(Boolean)); a.play().catch(() => {});
    }
  }

  async function doConvert() {
    if (!S.catalog) { toast('Todavía no tengo el catálogo del PC. Prueba en un momento.', 'err'); return; }
    if (!(await guardCloud([f]))) return;
    openConvert(groupFiles([f]), { dest: 'same', onLaunched: jobs => afterLaunch(jobs, false) });
  }

  async function doTrash() {
    const ok = await confirmSheet({ title: 'Mandar a la Papelera', text: `«${f.name}» se manda a la Papelera del PC. Desde allí se puede recuperar.`, ok: 'Mandar a la Papelera', danger: true });
    if (!ok) return;
    try {
      await api('/api/trash', { method: 'POST', json: { path: f.path } });
      S.trashed.add(f.path); S.sel.delete(f.path);
      s.close(); toast('Enviado a la Papelera del PC', 'ok');
      renderJobs(); pcRefresh(); renderActionBar();
    } catch (e) { toast(e.message, 'err', 6000); }
  }

  put(s.body,
    f.cloud ? h('div', { class: 'warn-box' }, ico('cloud'), h('span', {}, 'Este archivo está solo en OneDrive. Verlo, bajarlo o convertirlo lo descarga entero al PC y puede tardar.')) : null,
    media,
    h('h3', {}, f.name),
    h('div', { class: 'facts' },
      f.ext && h('span', { class: 'tag out' }, h('span', {}, f.ext)),
      h('span', { class: 'mono' }, size(f.size || 0)),
      f.mtime ? h('span', {}, fmtDate(f.mtime)) : null),
    saveBtn, progBox,
    vk ? h('button', { class: 'btn', type: 'button', onclick: doView }, ico('eye'), vk === 'pdf' ? 'Abrir el PDF' : 'Ver') : null,
    h('button', { class: 'btn', type: 'button', onclick: doConvert }, ico('swap'), 'Convertir…'),
    canTrash(f.path) ? h('button', { class: 'btn danger', type: 'button', onclick: doTrash }, ico('trash'), 'Borrar del PC') : null);
  if (view && vk && vk !== 'pdf') doView();
  return s;
}

// La bandeja de entrada y «Para el móvil» cuelgan de la misma carpeta; el servidor decide en /api/trash.
function canTrash(p) {
  if (!pc.inbox || !p) return false;
  const norm = x => x.replace(/\//g, '\\').toLowerCase();
  const root = norm(pc.inbox).replace(/\\[^\\]*$/, '') + '\\';
  return norm(p).startsWith(root);
}

// ============================================================ hoja de conversión
function defaultOf(o) {
  if (o.default != null) return o.default;
  if (o.type === 'choice') return o.choices && o.choices[0] ? o.choices[0][0] : '';
  if (o.type === 'bool') return false;
  if (o.type === 'int' || o.type === 'float') return o.min != null ? o.min : 0;
  return '';
}
function validValue(o, v) {
  if (o.type === 'choice') return (o.choices || []).some(c => c[0] === v);
  if (o.type === 'int' || o.type === 'float') return typeof v === 'number' && (o.min == null || v >= o.min) && (o.max == null || v <= o.max);
  if (o.type === 'bool') return typeof v === 'boolean';
  return typeof v === 'string';
}

function openConvert(groups, { dest, onLaunched }) {
  if (!S.catalog) { toast('Todavía no tengo el catálogo del PC.', 'err'); return; }
  const s = openSheet({ label: 'Convertir' });
  const st = { group: groups.length === 1 ? groups[0] : null, op: null, target: '', opts: {}, busy: false };
  let step = groups.length > 1 ? 'groups' : 'ops';

  const okFiles = () => st.group.files.filter(f => accepts(st.op, f));
  const targetsOf = () => {
    const op = st.op, fs = okFiles();
    return (op.targets || []).filter(t => !(op.target_accepts && op.target_accepts[t]) || fs.some(f => op.target_accepts[t].includes(f.ext)));
  };
  const finalFiles = () => okFiles().filter(f => !st.target || !(st.op.target_accepts && st.op.target_accepts[st.target]) || st.op.target_accepts[st.target].includes(f.ext));
  const visibleOpts = () => (st.op.options || []).filter(o => !(o.targets && o.targets.length) || o.targets.includes(st.target));

  function pickGroup(g) {
    st.group = g;
    const ops = opsFor(g.files);
    if (ops.length === 1) pickOp(ops[0]); else step = 'ops';
  }
  function pickOp(op) {
    st.op = op;
    const last = (store.get('nv-last', {}) || {})[op.id] || {};
    const targets = targetsOf();
    st.target = targets.includes(last.target) ? last.target : (targets[0] || '');
    st.opts = {};
    for (const o of op.options || []) st.opts[o.id] = last.opts && o.id in last.opts && validValue(o, last.opts[o.id]) ? last.opts[o.id] : defaultOf(o);
    step = 'config';
  }
  function back() {
    if (step === 'config') {
      if (opsFor(st.group.files).length > 1) step = 'ops'; else if (groups.length > 1) { step = 'groups'; st.group = null; } else return;
    } else if (step === 'ops' && groups.length > 1) { step = 'groups'; st.group = null; }
    show();
  }
  const canBack = () => (step === 'config' && (opsFor(st.group.files).length > 1 || groups.length > 1)) || (step === 'ops' && groups.length > 1);
  const head = (title) => h('div', { class: 'sheet-head' + (canBack() ? '' : ' nb') },
    canBack() ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Atrás', onclick: back }, ico('back')) : null,
    h('h3', {}, title));

  function show() {
    s.body.replaceChildren(); s.foot.replaceChildren();
    if (step === 'groups') viewGroups(); else if (step === 'ops') viewOps(); else viewConfig();
    s.body.scrollTop = 0;
  }

  function viewGroups() {
    s.body.append(h('h3', {}, '¿Qué conviertes?'), h('p', { class: 'sub-t' }, 'Hay archivos de tipos distintos. Se convierten por grupos.'),
      ...groups.map(g => {
        const n = opsFor(g.files).length;
        return h('button', { class: 'oprow' + (n ? '' : ' off'), type: 'button', disabled: !n, onclick: () => { pickGroup(g); show(); } },
          h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 't' }, g.label), h('div', { class: 'd' }, plural(g.files.length, 'archivo', 'archivos') + (n ? '' : ' · sin operaciones'))),
          n ? h('span', { class: 'chev' }, ico('chev')) : null);
      }));
  }

  function summary(files) {
    const names = files.slice(0, 2).map(f => f.name).join(', ');
    return files.length > 2 ? `${names} y ${files.length - 2} más` : names;
  }

  function viewOps() {
    const ops = opsFor(st.group.files);
    s.body.append(head(st.group.label), h('p', { class: 'sum' }, `${plural(st.group.files.length, 'archivo', 'archivos')} · ${summary(st.group.files)}`),
      h('div', { class: 'eyebrow', style: 'margin-top:12px' }, 'Qué hacer'),
      ...ops.map(op => h('button', { class: 'oprow', type: 'button', onclick: () => { pickOp(op); show(); } },
        h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 't' }, op.label), op.description ? h('div', { class: 'd' }, op.description) : null),
        h('span', { class: 'chev' }, ico('chev')))));
  }

  const optsBox = h('div');
  const noteBox = h('p', { class: 'hint' });
  const goBtn = h('button', { class: 'primary', type: 'button' });
  const goLbl = h('span', {});

  function paintGo() {
    const n = finalFiles().length;
    goLbl.textContent = st.busy ? 'Lanzando…' : `Convertir ${plural(n, 'archivo', 'archivos')}`;
    goBtn.disabled = st.busy || !n;
    noteBox.textContent = [
      n < st.group.files.length ? `Se aplica a ${n} de ${st.group.files.length} archivos; el resto no encaja con esta operación${st.target ? ' y este formato' : ''}.` : '',
      st.op.batch === 'all' && n > 1 ? 'Sale un solo archivo con todos juntos.' : '',
      dest === 'inbox' ? 'El resultado queda en «Para el móvil», en el PC, y lo ves en Actividad.' : 'El resultado queda junto al original, en el PC.',
    ].filter(Boolean).join(' ');
  }

  function viewConfig() {
    const op = st.op;
    const targets = targetsOf();
    put(s.body, head(op.label), op.description ? h('p', { class: 'sub-t', style: 'margin-left:0' }, op.description) : null,
      h('p', { class: 'sum' }, `${plural(st.group.files.length, 'archivo', 'archivos')} · ${summary(st.group.files)}`));
    if (targets.length) {
      s.body.append(h('div', { class: 'eyebrow' }, 'Formato de salida'),
        h('div', { class: 'fmts', role: 'radiogroup', 'aria-label': 'Formato de salida' },
          targets.map(t => h('button', {
            class: 'chip', type: 'button', role: 'radio', 'aria-checked': String(t === st.target),
            onclick: ev => {
              st.target = t;
              ev.currentTarget.parentNode.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-checked', String(c === ev.currentTarget)));
              renderOpts(); paintGo();
            },
          }, t))));
    }
    s.body.append(optsBox, noteBox);
    renderOpts();
    s.foot.append(goBtn);
    goBtn.replaceChildren(goLbl); paintGo();
  }

  function renderOpts() {
    const list = visibleOpts();
    optsBox.replaceChildren(...[list.length ? h('div', { class: 'eyebrow' }, 'Opciones') : null, ...list.map(optControl)].filter(Boolean));
  }

  function optControl(o) {
    const id = 'opt-' + o.id;
    const val = () => st.opts[o.id];
    const set = v => { st.opts[o.id] = v; };
    const label = h('span', { class: 'l' }, o.label || o.id);
    const help = o.help ? h('p', { class: 'help' }, o.help) : null;
    const unit = o.unit ? ' ' + o.unit : '';

    if (o.type === 'bool') {
      const sw = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(!!val()), 'aria-label': o.label || o.id });
      sw.addEventListener('click', () => { set(!val()); sw.setAttribute('aria-checked', String(!!val())); });
      return h('div', { class: 'opt row-sw' }, h('div', {}, label, help), sw);
    }
    if (o.type === 'choice') {
      const ch = o.choices || [];
      if (ch.length > 5) {
        const sel = h('select', { id, 'aria-label': o.label || o.id }, ch.map(([v, l]) => h('option', { value: v, selected: v === val() }, l)));
        sel.addEventListener('change', () => set(sel.value));
        return h('div', { class: 'opt' }, h('div', { class: 'opt-head' }, label), help, h('div', { class: 'field ctl' }, sel, h('span', { class: 'caret' }, ico('caret'))));
      }
      const wrap = h('div', { class: 'chips ctl', role: 'radiogroup', 'aria-label': o.label || o.id }, ch.map(([v, l]) => h('button', {
        class: 'chip', type: 'button', role: 'radio', 'aria-checked': String(v === val()),
        onclick: ev => { set(v); wrap.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-checked', String(c === ev.currentTarget))); },
      }, l)));
      return h('div', { class: 'opt' }, h('div', { class: 'opt-head' }, label), help, wrap);
    }
    if (o.type === 'int' || o.type === 'float') {
      const isInt = o.type === 'int';
      const fmt = v => comma(isInt ? Math.round(v) : +(+v).toFixed(3)) + unit;
      const readout = h('span', { class: 'v' }, fmt(val()));
      let ctl;
      if (o.min != null && o.max != null) {
        const r = h('input', { type: 'range', id, min: o.min, max: o.max, step: o.step || (isInt ? 1 : 0.1), value: String(val()), 'aria-label': o.label || o.id });
        const paint = () => r.style.setProperty('--v', ((r.value - o.min) / (o.max - o.min || 1) * 100) + '%');
        r.addEventListener('input', () => { set(isInt ? Math.round(+r.value) : +r.value); readout.textContent = fmt(val()); paint(); });
        paint(); ctl = h('div', { class: 'ctl' }, r);
      } else {
        const inp = h('input', { type: 'number', id, inputmode: isInt ? 'numeric' : 'decimal', min: o.min, max: o.max, step: o.step || (isInt ? 1 : 'any'), value: String(val()), 'aria-label': o.label || o.id });
        inp.addEventListener('input', () => { const n = parseFloat(inp.value); if (!Number.isNaN(n)) { set(n); readout.textContent = fmt(n); } });
        ctl = h('div', { class: 'field ctl' }, inp, o.unit ? h('span', { class: 'unit' }, o.unit) : null);
      }
      return h('div', { class: 'opt' }, h('div', { class: 'opt-head' }, label, readout), help, ctl);
    }
    // text, pages
    const inp = h('input', {
      type: 'text', id, value: String(val() ?? ''), autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
      placeholder: o.type === 'pages' ? 'Ej.: 1-3, 5' : '', 'aria-label': o.label || o.id,
    });
    inp.addEventListener('input', () => set(inp.value));
    return h('div', { class: 'opt' }, h('div', { class: 'opt-head' }, label), help, h('div', { class: 'field ctl' }, inp));
  }

  goBtn.addEventListener('click', async () => {
    const op = st.op, files = finalFiles();
    if (!files.length || st.busy) return;
    st.busy = true; paintGo();
    const opts = {};
    for (const o of visibleOpts()) {
      const v = st.opts[o.id];
      if ((o.type === 'text' || o.type === 'pages') && !String(v ?? '').trim()) continue;
      opts[o.id] = typeof v === 'string' ? v.trim() : v;
    }
    try {
      const d = await api('/api/jobs', { method: 'POST', json: { op: op.id, inputs: files.map(f => f.path), ...(st.target ? { target: st.target } : {}), opts, dest } });
      const last = store.get('nv-last', {}) || {};
      last[op.id] = { target: st.target, opts: st.opts }; store.set('nv-last', last);
      closeAllSheets();
      onLaunched(d.jobs || []);
    } catch (e) {
      st.busy = false; paintGo();
      toast(e.message, 'err', 6500);
    }
  });

  if (groups.length === 1) pickGroup(groups[0]);
  show();
}

function afterLaunch(jobs, goActivity) {
  const known = new Set(S.jobs.map(j => j.id));
  S.jobs = [...jobs.filter(j => !known.has(j.id)), ...S.jobs];
  for (const j of jobs) seen.set(j.id, j.status);
  renderJobs(); updateBadge();
  toast(plural(jobs.length, 'trabajo en marcha', 'trabajos en marcha'), 'ok', 4000, goActivity ? null : { label: 'Actividad', fn: () => setTab('jobs') });
  if (goActivity) setTab('jobs');
  pollNow();
}

// ============================================================ pestaña Convertir
let uid = 0, activeUp = 0, wakeLock = null;

function addFiles(list) {
  for (const file of list) S.uploads.push({ id: ++uid, file, name: file.name, size: file.size, ext: extOf(file.name), status: 'queued', p: 0, entry: null, error: '', ui: null });
  renderConvert(); pumpUploads();
}
function pumpUploads() {
  while (activeUp < 2) {
    const u = S.uploads.find(x => x.status === 'queued');
    if (!u) break;
    startUpload(u);
  }
}
async function lockScreen() {
  try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* sin pantalla encendida */ }
}
function unlockScreen() { try { if (wakeLock) wakeLock.release(); } catch { /* idem */ } wakeLock = null; }

function startUpload(u) {
  const max = S.info && S.info.upload_max;
  if (!u.size) return failUpload(u, 'El archivo está vacío.');
  if (max && u.size > max) return failUpload(u, `Pesa más de lo que admite el PC (${size(max)}).`);
  u.status = 'uploading'; u.p = 0; activeUp++; lockScreen();
  const xhr = new XMLHttpRequest();
  u.xhr = xhr;
  xhr.open('POST', '/api/upload?name=' + encodeURIComponent(u.name));
  xhr.setRequestHeader('X-Navaja', '1');
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.upload.onprogress = e => { if (e.lengthComputable) { u.p = e.loaded / e.total; paintUpload(u); } };
  const end = () => { activeUp--; u.xhr = null; if (!activeUp) unlockScreen(); renderConvert(); pumpUploads(); };
  xhr.onload = () => {
    let d = {};
    try { d = JSON.parse(xhr.responseText); } catch { /* sin JSON */ }
    if (xhr.status === 401) { goPair(); }
    if (xhr.status === 200 && d.file) { u.status = 'done'; u.p = 1; u.entry = d.file; u.error = ''; }
    else { u.status = 'error'; u.error = xhr.status === 413 ? 'Es demasiado grande para el PC.' : (d.error || `El PC respondió ${xhr.status}`); }
    end();
  };
  xhr.onerror = () => { u.status = 'error'; u.error = 'Se cortó la conexión con el PC.'; end(); };
  xhr.onabort = () => { if (u.status === 'uploading') { u.status = 'error'; u.error = 'Cancelado.'; } end(); };
  xhr.send(u.file);
}
function failUpload(u, msg) { u.status = 'error'; u.error = msg; renderConvert(); }

function removeUpload(u) {
  S.uploads = S.uploads.filter(x => x !== u);
  if (u.xhr) { u.status = 'removed'; u.xhr.abort(); } else renderConvert();
}
function retryUpload(u) { u.status = 'queued'; u.p = 0; u.error = ''; renderConvert(); pumpUploads(); }

function paintUpload(u) {
  const ui = u.ui;
  if (!ui) return;
  ui.bar.style.transform = `scaleX(${u.status === 'uploading' ? u.p : 0})`;
  ui.state.replaceChildren(
    u.status === 'queued' ? 'En espera'
    : u.status === 'uploading' ? (u.p >= 1 ? 'Guardando en el PC…' : `Subiendo · ${Math.round(u.p * 100)} %`)
    : u.status === 'done' ? h('span', { class: 'ok' }, 'En el PC')
    : h('span', { class: 'err' }, u.error || 'No se subió'));
}

function uploadRow(u) {
  const bar = h('i'), state = h('span', {});
  u.ui = { bar, state };
  const thumb = thumbEl(u.entry || { ext: u.ext });
  const row = h('div', { class: 'row' },
    thumb,
    h('div', { class: 'body' },
      h('div', { class: 'title' }, u.name),
      h('div', { class: 'sub' }, h('span', { class: 'tag out' }, h('span', {}, u.ext || 'archivo')), h('span', { class: 'mono' }, size(u.size)), state)),
    u.status === 'error' && u.error !== 'El archivo está vacío.' ? h('button', { class: 'round quiet', type: 'button', 'aria-label': 'Reintentar', onclick: () => retryUpload(u) }, ico('again')) : null,
    h('button', { class: 'round quiet', type: 'button', 'aria-label': u.status === 'done' ? 'Quitar de la lista' : 'Cancelar', onclick: () => removeUpload(u) }, ico('x')),
    h('div', { class: 'bar-line' }, bar));
  paintUpload(u);
  return row;
}

function pickLabel(text, cls) {
  return h('label', { class: cls, for: 'file-in' }, ico('plus'), text);
}

function renderConvert() {
  const pane = $('#tab-convert');
  const parts = [];
  if (!S.catalog && S.catalogErr) {
    parts.push(h('div', { class: 'err-box' }, h('p', {}, 'No he podido cargar el catálogo del PC: ' + S.catalogErr),
      h('button', { class: 'btn', type: 'button', onclick: loadCatalog }, ico('again'), 'Reintentar')));
  }
  if (!S.uploads.length) {
    parts.push(h('div', { class: 'pick-box' },
      pickLabel('Elegir archivos', 'primary'),
      h('p', { class: 'hint' }, 'Se suben al PC y se convierten allí. El resultado te espera en Actividad.')));
    if (S.catalog) {
      parts.push(h('div', { class: 'eyebrow' }, 'Qué se puede convertir'),
        h('div', { class: 'specs' }, Object.entries(S.catalog.kinds).map(([k, v]) =>
          h('div', { class: 'spec' }, h('b', {}, v.label || k), h('span', {}, (v.exts || []).slice(0, 10).join(' ') + ((v.exts || []).length > 10 ? ' …' : ''))))));
    }
  } else {
    const groups = new Map();
    for (const u of S.uploads) {
      const k = kindOfFile(u) || '';
      if (!groups.has(k)) groups.set(k, { kind: k, label: kindLabel(k), ups: [] });
      groups.get(k).ups.push(u);
    }
    parts.push(h('div', { class: 'sec-head' }, h('h2', {}, 'Archivos'),
      h('button', { class: 'link', type: 'button', onclick: () => [...S.uploads].forEach(removeUpload) }, 'Vaciar')));
    for (const g of groups.values()) {
      const settled = g.ups.every(u => u.status === 'done' || u.status === 'error');
      const ready = g.ups.filter(u => u.status === 'done');
      const bad = g.ups.filter(u => u.status === 'error').length;
      const noOps = S.catalog && settled && ready.length && !opsFor(ready.map(u => u.entry)).length;
      parts.push(h('div', { class: 'group' },
        h('div', { class: 'group-head' }, h('div', { class: 'eyebrow' }, g.label), h('span', { class: 'meta' }, plural(g.ups.length, 'archivo', 'archivos'))),
        h('div', { class: 'list' }, g.ups.map(uploadRow)),
        noOps ? h('p', { class: 'group-note' }, 'Navaja no tiene operaciones para este tipo de archivo.')
          : h('button', {
            class: 'primary', type: 'button', disabled: !settled || !ready.length || !S.catalog,
            onclick: () => convertUploads(g, ready),
          }, settled ? `Convertir ${plural(ready.length, 'archivo', 'archivos')}` : 'Subiendo…'),
        bad && settled ? h('p', { class: 'group-note' }, bad === 1 ? 'Un archivo no se ha subido.' : `${bad} archivos no se han subido.`) : null));
    }
    parts.push(h('div', { class: 'more' }, pickLabel('Añadir más', 'btn')));
  }
  pane.replaceChildren(...parts);
}

function convertUploads(g, ready) {
  const files = ready.map(u => u.entry);
  openConvert([{ kind: g.kind, label: g.label, files }], {
    dest: 'inbox',
    onLaunched: jobs => {
      S.uploads = S.uploads.filter(u => !ready.includes(u));
      renderConvert(); afterLaunch(jobs, true);
    },
  });
}

// ============================================================ pestaña PC
const pc = { places: [], inbox: '', path: null, list: null, loading: false, error: '', seq: 0, by: new Map(), scroll: new Map() };
let pcBar, pcBody, placesEl, listEl;

async function loadPlaces() {
  try { const d = await api('/api/places'); pc.places = d.places || []; pc.inbox = d.inbox || ''; } catch (e) { if (e.status !== 401) pc.error = e.message; }
  renderPc(); renderJobs();
}

function buildPc() {
  const pane = $('#tab-pc');
  pcBar = h('div', { class: 'pc-bar', id: 'pc-bar' });
  pcBody = h('div', { id: 'pc-body' });
  placesEl = h('div', { class: 'list places', id: 'pc-places' });
  listEl = h('div', { class: 'list', id: 'pc-list' });
  pane.append(pcBar, pcBody);
  placesEl.addEventListener('click', ev => {
    const row = ev.target.closest('.row'); if (!row) return;
    pcGo(row.dataset.k);
  });
  listEl.addEventListener('click', ev => {
    const row = ev.target.closest('.row'); if (!row) return;
    const e = pc.by.get(row.dataset.k); if (!e) return;
    if (e.dir) { pcGo(e.path); return; }
    if (ev.target.closest('.pick') || S.sel.size) { toggleSel(e); return; }
    openFileSheet(e);
  });
}

const placeIcon = i => ({ download: 'down', downloads: 'down', desktop: 'desktop', documents: 'doc', docs: 'doc', pictures: 'image', images: 'image', photos: 'image', music: 'music', videos: 'film', video: 'film', drive: 'drive', disk: 'drive', home: 'home', cloud: 'cloud', onedrive: 'cloud' }[String(i || '').toLowerCase()] || 'folder');

function pcBarView() {
  if (pc.path == null) return [h('h1', { class: 'pc-name' }, 'Este PC')];
  const files = pc.list ? pc.list.entries.filter(e => !e.dir) : [];
  const pickable = files.filter(e => !e.cloud);
  const allSel = pickable.length && pickable.every(e => S.sel.has(e.path));
  return [
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Subir una carpeta', onclick: () => pcGo(pc.list ? pc.list.parent : null) }, ico('back')),
    h('div', { class: 'pc-ttl' }, h('div', { class: 'pc-name' }, (pc.list && pc.list.name) || baseName(pc.path)), h('div', { class: 'pc-path mono' }, pc.path)),
    pickable.length ? h('button', { class: 'link', type: 'button', onclick: () => { if (allSel) pickable.forEach(e => S.sel.delete(e.path)); else pickable.forEach(e => S.sel.add(e.path)); renderPc(); renderActionBar(); } }, allSel ? 'Ninguno' : 'Todo') : null,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Actualizar', onclick: () => pcLoad(pc.path, { silent: true }) }, ico('again')),
  ];
}

function renderPc() {
  if (!pcBar) return;
  pcBar.replaceChildren(...pcBarView().filter(Boolean));
  if (pc.path == null) {
    if (pcBody.firstChild !== placesEl) pcBody.replaceChildren(placesEl);
    if (!pc.places.length) {
      placesEl.replaceChildren(h('div', { class: 'empty' }, pc.error || 'Cargando los lugares del PC…'));
      return;
    }
    if (placesEl.firstChild && !placesEl.firstChild.dataset.k) placesEl.replaceChildren();
    const all = [...pc.places];
    if (pc.inbox && !all.some(p => p.path === pc.inbox)) all.unshift({ name: 'Desde el móvil', path: pc.inbox, icon: 'phone' });
    reconcile(placesEl, all, p => p.path, p => p.name + p.path,
      p => h('button', { class: 'row tap', type: 'button' },
        h('div', { class: 'thumb dir' }, ico(p.icon === 'phone' ? 'phone' : placeIcon(p.icon))),
        h('div', { class: 'body' }, h('div', { class: 'title' }, p.name), h('div', { class: 'sub mono' }, p.path)),
        h('span', { class: 'chev' }, ico('chev'))));
    return;
  }
  if (pc.loading) {
    pcBody.replaceChildren(h('div', { class: 'list' }, [1, 2, 3, 4, 5, 6].map(() =>
      h('div', { class: 'row skel' }, h('div', { class: 'thumb' }), h('div', { class: 'body' }, h('div', { class: 'bar' }), h('div', { class: 'bar s' }))))));
    return;
  }
  if (pc.error) {
    pcBody.replaceChildren(h('div', { class: 'err-box' }, h('p', {}, pc.error),
      h('button', { class: 'btn', type: 'button', onclick: () => pcLoad(pc.path) }, ico('again'), 'Reintentar')));
    return;
  }
  const entries = pc.list ? pc.list.entries : [];
  pc.by = new Map(entries.map(e => [e.path, e]));
  if (pcBody.firstChild !== listEl) pcBody.replaceChildren(listEl);
  pcBody.querySelectorAll('.pc-note, .empty').forEach(n => n.remove());
  if (!entries.length) { listEl.replaceChildren(); pcBody.append(h('div', { class: 'empty' }, 'Esta carpeta está vacía.')); return; }
  reconcile(listEl, entries, e => e.path, e => [e.name, e.size, e.mtime, e.thumb, e.cloud, S.sel.has(e.path)].join('|'), pcRow);
  if (pc.list.truncated) pcBody.append(h('p', { class: 'hint pc-note' }, 'Hay más de 3000 elementos. Solo se ven los primeros.'));
}

function pcRow(e) {
  if (e.dir) {
    return h('div', { class: 'row tap', role: 'button', tabindex: '0' }, thumbEl(e),
      h('div', { class: 'body' }, h('div', { class: 'title' }, e.name), e.mtime ? h('div', { class: 'sub' }, h('span', {}, fmtDate(e.mtime))) : null),
      h('span', { class: 'chev' }, ico('chev')));
  }
  const sel = S.sel.has(e.path);
  return h('div', { class: 'row tap' + (sel ? ' sel' : ''), role: 'button', tabindex: '0', 'aria-pressed': String(sel) }, thumbEl(e),
    h('div', { class: 'body' }, h('div', { class: 'title' }, e.name), h('div', { class: 'sub' }, entryMeta(e))),
    h('span', { class: 'pick', role: 'checkbox', 'aria-checked': String(sel), 'aria-label': 'Seleccionar ' + e.name }, h('i', {}, ico('check'))));
}

async function pcGo(path, push = true) {
  if (push) history.pushState({ pc: path }, '');
  await pcLoad(path);
  window.scrollTo(0, pc.scroll.get(path) || 0);
}

async function pcLoad(path, { silent = false } = {}) {
  if (!silent) { pc.scroll.set(pc.path, window.scrollY); S.sel.clear(); }
  pc.path = path;
  const seq = ++pc.seq;
  if (path == null) { pc.list = null; pc.error = ''; pc.loading = false; renderPc(); renderActionBar(); return; }
  pc.error = '';
  if (!silent) { pc.loading = true; pc.list = null; renderPc(); }
  try {
    const d = await api('/api/list?path=' + encodeURIComponent(path));
    if (seq !== pc.seq) return;
    pc.list = d;
    if (silent) { const have = new Set(d.entries.map(e => e.path)); for (const p of [...S.sel]) if (!have.has(p)) S.sel.delete(p); }
  } catch (e) {
    if (seq !== pc.seq) return;
    if (!silent) { pc.list = null; pc.error = e.status === 403 ? 'El PC no deja abrir esa carpeta.' : e.message; }
    else if (e.status !== 0) pc.error = e.message;
  }
  pc.loading = false;
  renderPc(); renderActionBar();
}
const pcRefresh = () => { if (pc.path != null && S.tab === 'pc') pcLoad(pc.path, { silent: true }); };

const selEntries = () => [...S.sel].map(p => pc.by.get(p)).filter(Boolean);
function toggleSel(e) {
  if (S.sel.has(e.path)) S.sel.delete(e.path); else S.sel.add(e.path);
  renderPc(); renderActionBar();
}
function clearSel() { S.sel.clear(); renderPc(); renderActionBar(); }

function renderActionBar() {
  const bar = $('#actionbar');
  const files = S.tab === 'pc' ? selEntries() : [];
  const show = files.length > 0;
  document.body.classList.toggle('has-bar', show);
  bar.hidden = !show;
  if (!show) { bar.replaceChildren(); return; }
  const one = files.length === 1 ? files[0] : null;
  bar.replaceChildren(h('div', { class: 'actionbar-in' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar la selección', onclick: clearSel }, ico('x')),
    h('div', { class: 'count', 'aria-label': plural(files.length, 'archivo seleccionado', 'archivos seleccionados') }, files.length),
    one && viewKind(one) ? h('button', { class: 'abtn', type: 'button', onclick: () => openFileSheet(one, { view: true }) }, 'Ver') : null,
    h('button', { class: 'abtn', type: 'button', onclick: () => saveFiles(files) }, 'Bajar'),
    h('button', { class: 'abtn main', type: 'button', onclick: convertSelection }, 'Convertir')));
}

async function convertSelection() {
  const files = selEntries();
  if (!files.length) return;
  if (!S.catalog) { toast('Todavía no tengo el catálogo del PC.', 'err'); return; }
  if (!(await guardCloud(files))) return;
  openConvert(groupFiles(files), { dest: 'same', onLaunched: jobs => { clearSel(); afterLaunch(jobs, false); } });
}

// ============================================================ pestaña Actividad
const seen = new Map(); // id -> último estado visto
let jobsHead, jobsList, jobsEmpty;

function buildJobs() {
  const pane = $('#tab-jobs');
  jobsHead = h('div', { class: 'sec-head' }, h('h2', {}, 'Trabajos'), h('button', { class: 'link', type: 'button', onclick: clearFinished, id: 'clean' }, 'Limpiar'));
  jobsList = h('div', { class: 'list', id: 'jobs-list' });
  jobsEmpty = h('div', { class: 'empty' }, h('b', {}, 'Todavía no hay trabajos.'), h('br'), 'Lanza una conversión desde Convertir o desde PC y aquí ves cómo va.');
  pane.append(jobsHead, jobsList, jobsEmpty);
  jobsList.addEventListener('click', ev => {
    const more = ev.target.closest('[data-more]');
    if (more) { S.expanded.add(more.dataset.more); renderJobs(); return; }
    const c = ev.target.closest('[data-cancel]');
    if (c) { cancelJob(c.dataset.cancel); return; }
    const row = ev.target.closest('.outs .row'); if (!row) return;
    const j = S.jobs.find(x => x.id === row.dataset.job); if (!j) return;
    const f = (j.outputs || []).find(o => o.path === row.dataset.k); if (f) openFileSheet(f);
  });
}

async function cancelJob(id) {
  try { await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }); pollNow(); }
  catch (e) { toast(e.message, 'err'); }
}
function clearFinished() {
  for (const j of S.jobs) if (!isRunning(j)) S.hidden.add(j.id);
  store.set('nv-hidden', [...S.hidden].slice(-200));
  renderJobs();
}
const isRunning = j => j.status === 'queued' || j.status === 'running';

function stateText(j) {
  if (j.status === 'queued') return 'En cola';
  if (j.status === 'running') return j.message || (j.progress != null ? Math.round(clamp01(j.progress) * 100) + ' %' : 'Trabajando…');
  if (j.status === 'done') return 'Listo' + (j.finished ? ' · ' + ago(j.finished) : '');
  if (j.status === 'cancelled') return 'Cancelado';
  return 'Ha fallado';
}

function jobCard(j) {
  const p = j.progress == null ? null : clamp01(j.progress);
  const cls = j.status === 'done' ? 'done' : j.status === 'error' ? 'err' : j.status === 'cancelled' ? 'quiet' : (p == null || j.status === 'queued') ? 'ind' : '';
  const names = (j.inputs || []).map(i => i.name);
  const outs = (j.outputs || []).filter(o => !S.trashed.has(o.path));
  const showAll = S.expanded.has(j.id) || outs.length <= 4;
  const shown = showAll ? outs : outs.slice(0, 3);
  return h('div', { class: 'job', 'data-job': j.id },
    h('div', { class: 'job-top' },
      h('span', { class: 'tag ' + cls, style: `--p:${p ?? 0}` }, h('span', {}, j.label || j.op)),
      h('span', { class: 'state mono ' + (j.status === 'done' ? 'ok' : j.status === 'error' ? 'err' : '') }, stateText(j)),
      isRunning(j) ? h('button', { class: 'round quiet', type: 'button', 'aria-label': 'Cancelar', 'data-cancel': j.id }, ico('x')) : null),
    names.length ? h('div', { class: 'job-in' }, (names.length > 2 ? `${names.slice(0, 2).join(', ')} y ${names.length - 2} más` : names.join(', ')) + (j.created ? ' · ' + ago(j.created) : '')) : null,
    j.status === 'error' && j.error ? h('div', { class: 'job-err' }, j.error) : null,
    j.status === 'done' && (j.outputs || []).length && !outs.length ? h('div', { class: 'job-in' }, 'Resultados borrados.') : null,
    outs.length ? h('div', { class: 'outs' },
      shown.map(o => h('div', { class: 'row tap', role: 'button', tabindex: '0', 'data-job': j.id, 'data-k': o.path },
        thumbEl(o),
        h('div', { class: 'body' }, h('div', { class: 'title' }, o.name), h('div', { class: 'sub' }, entryMeta(o))),
        saveButton(o))),
      showAll ? null : h('button', { class: 'outs-more', type: 'button', 'data-more': j.id }, `Ver los ${outs.length} resultados`)) : null,
    isRunning(j) ? h('div', { class: 'bar-line' }, h('i', { style: `transform:scaleX(${p ?? 0})` })) : null);
}

function renderJobs() {
  if (!jobsList) return;
  const list = S.jobs.filter(j => !S.hidden.has(j.id));
  jobsEmpty.hidden = list.length > 0 || !S.jobsLoaded;
  $('#clean').hidden = !list.some(j => !isRunning(j));
  reconcile(jobsList, list, j => j.id,
    j => [j.status, j.progress == null, j.error, (j.outputs || []).length, S.expanded.has(j.id), (j.outputs || []).filter(o => S.trashed.has(o.path)).length, j.finished && Math.floor(nowS() / 60), !isRunning(j) ? j.message : ''].join('|'),
    jobCard);
  // Lo que cambia con cada tic se actualiza en su sitio, sin rehacer la fila.
  for (const j of list) {
    if (!isRunning(j)) continue;
    const card = jobsList.querySelector(`[data-job="${CSS.escape(j.id)}"].job`); if (!card) continue;
    const p = j.progress == null ? null : clamp01(j.progress);
    card.querySelector('.tag').style.setProperty('--p', p ?? 0);
    card.querySelector('.state').textContent = stateText(j);
    const bl = card.querySelector('.bar-line i'); if (bl) bl.style.transform = `scaleX(${p ?? 0})`;
  }
}

function updateBadge() {
  const n = S.jobs.filter(isRunning).length;
  const t = $('#t-jobs');
  const old = t.querySelector('.n'); if (old) old.remove();
  if (n) t.append(h('span', { class: 'n', 'aria-label': plural(n, 'trabajo en marcha', 'trabajos en marcha') }, n));
}

// ============================================================ sondeo
let pollTimer = 0, polling = false, fails = 0;
function setConn(state) {
  S.conn = state;
  const c = $('#conn');
  c.className = 'conn ' + state;
  $('#conn-t').textContent = state === 'off' ? 'Sin conexión' : (S.info && S.info.pc) || 'PC';
  c.title = state === 'off' ? 'No llego al PC' : state === 'ok' ? 'Conectado al PC' : 'Conectando…';
}

async function poll() {
  clearTimeout(pollTimer);
  if (document.hidden || polling) return;
  polling = true;
  try {
    const d = await api('/api/jobs');
    const first = !S.jobsLoaded;
    fails = 0; setConn('ok');
    if (!S.info) loadInfo();
    S.jobs = d.jobs || []; S.jobsLoaded = true;
    jobEvents(S.jobs, first);
    renderJobs(); updateBadge();
  } catch (e) {
    if (e.status !== 401 && ++fails >= 2) setConn('off');
  }
  polling = false;
  if (!document.hidden) pollTimer = setTimeout(poll, S.jobs.some(isRunning) ? 1000 : 5000);
}
const pollNow = () => { clearTimeout(pollTimer); polling = false; poll(); };

function jobEvents(list, first) {
  for (const j of list) {
    const prev = seen.get(j.id);
    seen.set(j.id, j.status);
    if (first || prev === j.status) continue;
    const recent = nowS() - (j.created || 0) < 180;
    if (!prev && !recent) continue;
    if (j.status === 'done') {
      toast(`Listo: ${j.label || j.op}`, 'ok', 5000, S.tab === 'jobs' ? null : { label: 'Ver', fn: () => setTab('jobs') });
      pcRefresh();
    } else if (j.status === 'error') toast(j.error || `Ha fallado: ${j.label || j.op}`, 'err', 6500);
  }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) pollNow(); else clearTimeout(pollTimer); });
window.addEventListener('online', pollNow);

// ============================================================ cabecera y menú
async function loadInfo() {
  try { S.info = await api('/api/info'); setConn(S.conn); } catch { /* se reintenta en el sondeo */ }
}

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function openMenu() {
  const btn = $('#menu-btn');
  if ($('.menu')) return closeMenu();
  const dev = S.info && S.info.device;
  const menu = h('div', { class: 'menu', role: 'menu' },
    h('div', { class: 'who' }, h('b', {}, dev ? dev.name : 'Este móvil'), h('span', {}, [S.info && S.info.pc, S.info && S.info.version && 'Navaja ' + S.info.version, S.info && S.info.licensed === false && 'sin licencia'].filter(Boolean).join(' · '))),
    !standalone() ? h('button', { type: 'button', role: 'menuitem', onclick: () => { closeMenu(); installHelp(); } }, ico('plus'), 'Añadir a la pantalla de inicio') : null,
    h('button', { type: 'button', role: 'menuitem', class: 'danger', onclick: () => { closeMenu(); unlink(); } }, ico('logout'), 'Desvincular este móvil'));
  const scrim = h('div', { class: 'menu-scrim', onclick: closeMenu });
  document.body.append(scrim, menu);
  btn.setAttribute('aria-expanded', 'true');
}
function closeMenu() {
  document.querySelectorAll('.menu, .menu-scrim').forEach(n => n.remove());
  $('#menu-btn').setAttribute('aria-expanded', 'false');
}
async function installHelp() {
  if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; return; }
  const s = openSheet({ label: 'Añadir a la pantalla de inicio' });
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  s.body.append(h('h3', {}, 'Añadir a la pantalla de inicio'),
    h('p', { class: 'sub-t' }, ios
      ? 'En Safari, pulsa Compartir y luego «Añadir a pantalla de inicio». Se abre sin barras del navegador, como una app.'
      : 'En el menú del navegador (los tres puntos), elige «Instalar app» o «Añadir a pantalla de inicio».'));
  s.foot.append(h('button', { class: 'btn main', type: 'button', onclick: () => s.close() }, 'Entendido'));
}
async function unlink() {
  const ok = await confirmSheet({ title: 'Desvincular este móvil', text: 'Este móvil dejará de tener acceso a Navaja. Para volver, tendrás que vincularlo otra vez desde el PC.', ok: 'Desvincular', danger: true });
  if (!ok) return;
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { if (e.status === 0) { toast(e.message, 'err'); return; } }
  session.set('nv-pair-redirect', 0); leaving = false;
  location.replace('/');
}

// ============================================================ pestañas
const TABS = { convert: ['Convertir', 'swap'], pc: ['PC', 'monitor'], jobs: ['Actividad', 'pulse'] };
const scrolls = {};
function setTab(name) {
  if (!TABS[name]) name = 'convert';
  scrolls[S.tab] = window.scrollY;
  S.tab = name;
  store.set('nv-tab', name);
  for (const k of Object.keys(TABS)) {
    $('#tab-' + k).hidden = k !== name;
    $('#t-' + k).setAttribute('aria-selected', String(k === name));
  }
  renderActionBar();
  if (name === 'pc') { if (!pc.places.length) loadPlaces(); else if (pc.path != null) pcRefresh(); }
  if (name === 'jobs') pollNow(); // también los lanzados desde el PC o desde otro móvil, sin esperar al sondeo
  window.scrollTo(0, scrolls[name] || 0);
}

// ============================================================ arranque
function boot() {
  for (const [k, [label, icon]] of Object.entries(TABS)) {
    const b = $('#t-' + k);
    b.append(ico(icon), h('span', {}, label));
    b.addEventListener('click', () => setTab(k));
  }
  $('#menu-btn').append(ico('more'));
  $('#menu-btn').addEventListener('click', openMenu);
  buildPc(); buildJobs();

  const fin = $('#file-in');
  fin.addEventListener('change', () => { const list = [...fin.files]; fin.value = ''; if (list.length) addFiles(list); });

  // La cabecera es pegajosa: las barras de debajo se pegan a ella.
  const top = $('#top');
  const setTop = () => document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
  setTop(); window.addEventListener('resize', setTop);

  history.scrollRestoration = 'manual';
  history.replaceState({ pc: null }, '');
  window.addEventListener('popstate', e => {
    closeAllSheets();
    const st = e.state;
    if (st && 'pc' in st) { if (S.tab !== 'pc') setTab('pc'); pcLoad(st.pc).then(() => window.scrollTo(0, pc.scroll.get(st.pc) || 0)); }
  });

  renderConvert(); renderPc(); renderJobs();
  setTab(store.get('nv-tab', 'convert'));
  setConn('wait');
  loadInfo().then(() => setConn(S.conn));
  loadCatalog(); loadPlaces(); poll();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();

})();
