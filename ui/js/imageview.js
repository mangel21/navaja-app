// Visor de imágenes de la vista Abrir. Lo importante es la velocidad y ver la foto tal cual:
//   · precarga las vecinas ya decodificadas (4 a cada lado): pasar de foto es instantáneo
//   · zoom hasta 128× hacia el cursor; desde 2× sin suavizado y desde 8× con rejilla de píxel
//   · con zoom, la barra dice qué píxel hay bajo el cursor (posición y color; C lo copia)
//   · la barra y las flechas se apartan al quedarse quieto; F deja solo la foto
import { api, emit } from "./api.js";
import { reveal } from "./state.js";
import { $, fmtSize, html, ic, raw, toast } from "./util.js";

const PREFETCH = 4;
const KEEP = PREFETCH; // más allá, se sueltan para no acumular memoria (9 fotos de 12 Mpx ≈ 400 MB de píxeles)
const MAX_SCALE = 128;
const SHARP_FROM = 2;
const GRID_FROM = 8;
const GRID_FULL = 24;
const IDLE_MS = 1500;
// Formatos que pueden tener transparencia: detrás, un ajedrez fijo en pantalla.
const ALPHA = new Set(["png", "webp", "gif", "avif", "ico", "svg", "tif", "tiff", "psd", "tga", "heic", "heif"]);

let root = null;
let items = [];
let index = -1;
const cache = new Map(); // índice -> { img, ready }
let shown = null; // entrada en pantalla
let seq = 0;
let view = { s: 1, x: 0, y: 0, fit: true };
let box = { w: 0, h: 0 };
let stage = null;
let grid = null;
let checker = null;
let ro = null;
let idleTimer = 0;
let drag = null;
let picker = { img: null, ctx: null, at: null };
let pointer = null;

export const isOpen = () => index >= 0 && items.length > 0;
export const current = () => items[index] ?? null;

export function open(list, start) {
  for (const e of cache.values()) e.img.removeAttribute("src");
  cache.clear();
  items = list;
  index = -1;
  shown = null;
  go(start);
}

// Pintado -------------------------------------------------------------------------
export function render(el) {
  root = el;
  ro?.disconnect();
  root.innerHTML = html`
    <header class="view-head">
      <h1>Abrir</h1><span class="count iv-count"></span>
      <span class="spacer"></span>
      <button class="btn ghost" data-iv="reveal">${ic("folder-open")}Mostrar en la carpeta</button>
      <button class="btn ghost" data-iv="convert">${ic("repeat-2")}Convertir</button>
      <button class="btn ghost" data-iv="float" title="Sacar a una ventana pequeña (P)">${ic("picture-in-picture-2")}Ventana aparte</button>
      <button class="btn" data-iv="pick">${ic("file-plus")}Abrir archivo</button>
    </header>
    <div class="iv" data-idle="false">
      <div class="iv-stage">
        <div class="iv-checker" hidden></div>
        <div class="iv-grid" hidden></div>
        <p class="iv-msg" hidden></p>
        <button class="iv-nav prev" data-iv="prev" aria-label="Anterior (←)">${ic("chevron-left", 22)}</button>
        <button class="iv-nav next" data-iv="next" aria-label="Siguiente (→)">${ic("chevron-right", 22)}</button>
      </div>
      <div class="iv-bar">
        <span class="iv-name"></span>
        <span class="iv-meta"></span>
        <span class="spacer"></span>
        <span class="iv-pixel"></span>
        <button class="iv-zoom" data-iv="zoom" title="Ajustar o tamaño real (0 · 1)"></button>
      </div>
    </div>`;
  stage = $(".iv-stage", root);
  grid = $(".iv-grid", root);
  checker = $(".iv-checker", root);
  ro = new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    box = { w: r.width, h: r.height };
    if (view.fit) fit();
    else clampView();
    apply();
  });
  ro.observe(stage);
  setupStage();
  if (shown) place(shown);
  patchChrome();
}

function patchChrome() {
  // La vista puede estar enseñando otra cosa (audio, vídeo) con el visor aún sin volver a pintar.
  if (!root || !stage?.isConnected) return;
  const it = current();
  if (!it) return;
  $(".iv-count", root).textContent = `${index + 1} / ${items.length} · ${it.folder}`;
  $(".iv-name", root).textContent = it.name;
  $(".iv-name", root).title = it.path;
  const m = it.meta;
  const bits = [];
  if (m?.width) bits.push(`${m.width} × ${m.height}`);
  bits.push((m?.format || it.ext).toUpperCase(), fmtSize(it.size));
  if (m?.frames > 1) bits.push(`${m.frames} fotogramas`);
  if (m?.date) bits.push(m.date);
  if (m?.camera) bits.push(m.camera);
  $(".iv-meta", root).textContent = bits.join(" · ");
  $('[data-iv="prev"]', root).disabled = index <= 0;
  $('[data-iv="next"]', root).disabled = index >= items.length - 1;
}

// Carga y precarga -------------------------------------------------------------------
function entry(i) {
  let e = cache.get(i);
  if (!e) {
    const img = new Image();
    img.crossOrigin = "anonymous"; // para leer el color de un píxel
    img.decoding = "async";
    img.draggable = false;
    img.alt = "";
    img.src = items[i].src;
    e = { img, i, ready: img.decode().then(() => true, () => false) };
    cache.set(i, e);
  }
  return e;
}

async function ensureMeta(it) {
  if (!it.meta) it.meta = await api.media_meta(it.path);
  return it.meta;
}

export function go(i) {
  if (!items.length) return;
  i = Math.max(0, Math.min(items.length - 1, i));
  if (i === index && shown) return;
  index = i;
  const token = ++seq;
  const e = entry(i);
  const it = items[i];
  patchChrome();
  ensureMeta(it).then(() => { if (current() === it) patchChrome(); });
  stage?.classList.add("loading");
  e.ready.then((ok) => {
    if (token !== seq) return;
    stage?.classList.remove("loading");
    if (ok) place(e);
    else failed(it);
  });
  // Precarga: primero la siguiente, luego la anterior, y así hasta 4 a cada lado.
  for (let d = 1; d <= PREFETCH; d++) {
    for (const j of [i + d, i - d]) if (j >= 0 && j < items.length && !items[j].cloud) entry(j); // la nube: solo al verla
  }
  for (const [j, old] of cache) {
    if (Math.abs(j - i) > KEEP && old !== shown) {
      old.img.removeAttribute("src");
      cache.delete(j);
    }
  }
  for (let d = 1; d <= 2; d++) for (const j of [i + d, i - d]) if (items[j] && !items[j].cloud) ensureMeta(items[j]);
}

function place(e) {
  if (!stage?.isConnected) {
    shown = e;
    return;
  }
  $(".iv-msg", root).hidden = true;
  if (shown && shown !== e) shown.img.remove();
  shown = e;
  e.img.className = "iv-pic";
  checker.after(e.img);
  picker = { img: null, ctx: null, at: null };
  view.fit = true;
  fit();
  apply();
  api.mark(`se ve ${items[e.i]?.name ?? ""}`);
}

function failed(it) {
  if (!stage?.isConnected) return;
  shown?.img.remove();
  shown = null;
  grid.hidden = true;
  const msg = $(".iv-msg", root);
  msg.hidden = false;
  msg.textContent = `No se puede mostrar ${it.name}. Puede que esté dañada; prueba a convertirla.`;
}

// Geometría ----------------------------------------------------------------------------
const natural = () => ({ w: shown?.img.naturalWidth || 1, h: shown?.img.naturalHeight || 1 });
const fitScale = () => {
  const n = natural();
  return Math.min(box.w / n.w, box.h / n.h) || 1;
};
const minScale = () => Math.min(fitScale(), 1);

function fit() {
  const n = natural();
  view.s = fitScale();
  view.x = (box.w - n.w * view.s) / 2;
  view.y = (box.h - n.h * view.s) / 2;
}

function clampView() {
  const n = natural();
  const w = n.w * view.s;
  const h = n.h * view.s;
  view.x = w <= box.w ? (box.w - w) / 2 : Math.min(0, Math.max(box.w - w, view.x));
  view.y = h <= box.h ? (box.h - h) / 2 : Math.min(0, Math.max(box.h - h, view.y));
}

function zoomTo(s, cx = box.w / 2, cy = box.h / 2, animate = false) {
  const ns = Math.max(minScale(), Math.min(MAX_SCALE, s));
  view.x = cx - (cx - view.x) * (ns / view.s);
  view.y = cy - (cy - view.y) * (ns / view.s);
  view.s = ns;
  view.fit = Math.abs(ns - fitScale()) < 1e-6;
  clampView();
  apply(animate);
}

function apply(animate = false) {
  if (!shown || !stage?.isConnected) return;
  const img = shown.img;
  const { s } = view;
  const dpr = window.devicePixelRatio || 1;
  // A píxeles de pantalla enteros: con zoom, cada píxel de la foto cae en su sitio y la rejilla cuadra.
  const x = Math.round(view.x * dpr) / dpr;
  const y = Math.round(view.y * dpr) / dpr;
  const n = natural();
  img.classList.toggle("animate", animate);
  img.style.width = `${n.w}px`;
  img.style.height = `${n.h}px`;
  img.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  img.style.imageRendering = s >= SHARP_FROM ? "pixelated" : "auto";
  // El ajedrez no se escala con la foto: ocupa solo la parte visible, en coordenadas de pantalla.
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(box.w, x + n.w * s);
  const bottom = Math.min(box.h, y + n.h * s);
  checker.hidden = !ALPHA.has(current()?.ext) || right <= left || bottom <= top;
  if (!checker.hidden) {
    checker.style.transform = `translate(${left}px, ${top}px)`;
    checker.style.width = `${right - left}px`;
    checker.style.height = `${bottom - top}px`;
    checker.style.backgroundPosition = `${x - left}px ${y - top}px`;
  }
  const showGrid = s >= GRID_FROM && !animate;
  grid.hidden = !showGrid;
  if (showGrid) {
    grid.style.transform = `translate(${x}px, ${y}px)`;
    grid.style.width = `${n.w * s}px`;
    grid.style.height = `${n.h * s}px`;
    grid.style.backgroundSize = `${s}px ${s}px`;
    grid.style.opacity = String(0.12 + 0.28 * Math.min(1, (s - GRID_FROM) / (GRID_FULL - GRID_FROM)));
  }
  stage.classList.toggle("pannable", n.w * s > box.w + 1 || n.h * s > box.h + 1);
  const zoom = $(".iv-zoom", root);
  zoom.textContent = view.fit ? `Ajustada · ${Math.round(s * 100)} %` : `${s >= 10 ? Math.round(s) + "×" : Math.round(s * 100) + " %"}`;
  if (pointer) readPixel(pointer.x, pointer.y);
}

// Píxel bajo el cursor ------------------------------------------------------------------
function readPixel(cx, cy) {
  const out = $(".iv-pixel", root);
  if (!shown || view.s < SHARP_FROM) {
    out.textContent = "";
    return;
  }
  const n = natural();
  const px = Math.floor((cx - view.x) / view.s);
  const py = Math.floor((cy - view.y) / view.s);
  if (px < 0 || py < 0 || px >= n.w || py >= n.h) {
    out.textContent = "";
    picker.at = null;
    return;
  }
  if (n.w * n.h > 64e6) return; // fotos enormes: sin cuentagotas, copiarla costaría demasiada memoria
  if (picker.img !== shown.img) {
    // Una copia en un canvas, solo la primera vez que se mira un píxel de esta foto.
    try {
      const c = new OffscreenCanvas(n.w, n.h);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(shown.img, 0, 0);
      picker = { img: shown.img, ctx, at: null };
    } catch {
      picker = { img: shown.img, ctx: null, at: null };
    }
  }
  let hex = "";
  if (picker.ctx) {
    try {
      const [r, g, b, a] = picker.ctx.getImageData(px, py, 1, 1).data;
      hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase() + (a < 255 ? ` · ${Math.round((a / 255) * 100)} %` : "");
    } catch {
      hex = "";
    }
  }
  picker.at = hex.split(" ")[0];
  out.innerHTML = html`<span class="mono">x ${px} · y ${py}</span>${raw(hex ? html`<span class="swatch" style="background:${hex.split(" ")[0]}"></span><span class="mono">${hex}</span>` : "")}`;
}

// Interacción ----------------------------------------------------------------------------
function local(e) {
  const r = stage.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function wake() {
  const iv = root?.querySelector(".iv");
  if (!iv) return;
  iv.dataset.idle = "false";
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!drag) iv.dataset.idle = "true"; }, IDLE_MS);
}

function setupStage() {
  const iv = $(".iv", root);
  iv.addEventListener("pointermove", wake);
  root.querySelector(".view-head").addEventListener("pointermove", wake);
  iv.addEventListener("click", onClick);
  root.querySelector(".view-head").addEventListener("click", onClick);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!shown) return;
    const p = local(e);
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      view.x -= e.deltaX;
      view.fit = false;
      clampView();
      return apply();
    }
    zoomTo(view.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y);
  }, { passive: false });
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button") || !shown) return;
    stage.setPointerCapture(e.pointerId);
    const p = local(e);
    drag = { x: p.x, y: p.y, vx: view.x, vy: view.y };
    stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", (e) => {
    const p = local(e);
    pointer = p;
    if (drag) {
      view.x = drag.vx + (p.x - drag.x);
      view.y = drag.vy + (p.y - drag.y);
      view.fit = false;
      clampView();
      apply();
      return;
    }
    readPixel(p.x, p.y);
  });
  const end = () => {
    drag = null;
    stage.classList.remove("dragging");
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("pointerleave", () => {
    pointer = null;
    $(".iv-pixel", root).textContent = "";
  });
  stage.addEventListener("dblclick", (e) => {
    if (e.target.closest("button") || !shown) return;
    const p = local(e);
    // Doble clic: de ajustada a tamaño real (o al doble si ya es pequeña), y vuelta.
    if (view.fit) zoomTo(Math.max(1, fitScale() * 2), p.x, p.y, true);
    else toFit();
  });
  wake();
}

function toFit() {
  view.fit = true;
  fit();
  apply(true);
}

function onClick(e) {
  const btn = e.target.closest("[data-iv]");
  if (!btn) return;
  const it = current();
  switch (btn.dataset.iv) {
    case "prev": return go(index - 1);
    case "next": return go(index + 1);
    case "zoom": return view.fit ? zoomTo(1, box.w / 2, box.h / 2, true) : toFit();
    case "reveal": return it && reveal(it.path);
    case "convert": return it && emit("convert-files", { paths: [it.path] });
    case "pick": return emit("open-pick");
    case "float": return emit("float-out", { kind: "image" });
  }
}

export function key(e) {
  if (!isOpen()) return false;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const pan = 120;
  const zoomed = stage?.classList.contains("pannable");
  wake();
  switch (k) {
    case "ArrowLeft":
      if (e.shiftKey && zoomed) { view.x += pan; view.fit = false; clampView(); apply(); return true; }
      go(index - 1); return true;
    case "ArrowRight":
      if (e.shiftKey && zoomed) { view.x -= pan; view.fit = false; clampView(); apply(); return true; }
      go(index + 1); return true;
    case "PageUp": go(index - 1); return true;
    case "PageDown": case " ": go(index + (e.shiftKey ? -1 : 1)); return true;
    case "Home": go(0); return true;
    case "End": go(items.length - 1); return true;
    case "ArrowUp": if (zoomed) { view.y += pan; view.fit = false; clampView(); apply(); } return true;
    case "ArrowDown": if (zoomed) { view.y -= pan; view.fit = false; clampView(); apply(); } return true;
    case "0": toFit(); return true;
    case "1": zoomTo(1, box.w / 2, box.h / 2, true); return true;
    case "+": case "=": zoomTo(view.s * 1.5, box.w / 2, box.h / 2, true); return true;
    case "-": zoomTo(view.s / 1.5, box.w / 2, box.h / 2, true); return true;
    case "f":
      if (!document.querySelector(".app")) return false; // ventana aparte: no hay panel que esconder
      document.querySelector(".app").classList.toggle("focus");
      return true;
    case "Escape":
      if (!document.querySelector(".app")?.classList.contains("focus")) return false;
      document.querySelector(".app").classList.remove("focus");
      return true;
    case "c":
      if (e.ctrlKey || !picker.at) return false;
      navigator.clipboard.writeText(picker.at).then(() => toast(`Copiado ${picker.at}`, { timeout: 2000 }));
      return true;
  }
  return false;
}

export function hide() {
  document.querySelector(".app")?.classList.remove("focus");
}

/** Para sacar las fotos a otra ventana: qué se ve y en qué orden. */
export const snapshot = () => ({ items: items.map(({ meta, ...it }) => ({ ...it, meta })), index });

/** Las fotos pasan a otra ventana: aquí se sueltan. */
export function close() {
  for (const e of cache.values()) e.img.removeAttribute("src");
  cache.clear();
  items = [];
  index = -1;
  shown = null;
  hide();
}
