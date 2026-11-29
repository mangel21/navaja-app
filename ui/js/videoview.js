// Reproductor de vídeo de la vista Abrir (y de la ventana flotante). Lo que importa es que empiece ya y que
// moverse por el vídeo sea fácil:
//   · lo que WebView2 entiende (MP4/MOV/MKV/WebM con H.264, VP9, AV1) va directo desde el servidor local
//   · lo demás (HEVC del iPhone si Windows no tiene su decodificador, AVI, TS, WMV…) lo convierte FFmpeg al vuelo
//     con la GPU (/tx/?t=): la línea de tiempo es nuestra y un salto fuera de lo ya recibido pide otro trozo
//   · deslizar sobre el vídeo avanza o retrocede, mantener pulsado va a 2×, la rueda salta de 5 en 5 s, y la
//     barra enseña miniaturas (tira de fotogramas clave que hace Python en segundo plano)
// Avisa con emit("video", {type}): track (otro vídeo) · ready (se puede reproducir) · size (ya sabe su tamaño).
import { api, emit } from "./api.js";
import { reveal, saveSettings, state as app } from "./state.js";
import { $, fmtDuration, fmtSize, html, ic, raw, toast } from "./util.js";

const IDLE_MS = 2200;
const RATES = [1, 1.25, 1.5, 2, 0.5, 0.75];
const REMEMBER_FROM = 300; // vídeos de más de 5 min: se recuerda dónde se quedó
const MAX_REMEMBERED = 150;
const DIRECT_FIRST = /^(mp4|m4v|webm|mkv)$/; // se prueban directos mientras llegan los metadatos
const WAIT_META = /^(mov|3gp)$/; // suelen ser HEVC (iPhone): mejor saber el códec antes
// ¿Tiene Windows el decodificador de HEVC? (extensión «HEVC Video Extensions» de Microsoft Store)
const HEVC_OK = (() => {
  try { return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"'); } catch { return false; }
})();

const GLYPH = {
  play: '<path d="M7.5 4.9v14.2a1 1 0 0 0 1.52.85l11.4-7.1a1 1 0 0 0 0-1.7L9.02 4.05A1 1 0 0 0 7.5 4.9z"/>',
  pause: '<rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/>',
  prev: '<rect x="4.5" y="5" width="2.6" height="14" rx="1.1"/><path d="M19.5 6.2v11.6a1 1 0 0 1-1.56.83l-8.5-5.8a1 1 0 0 1 0-1.66l8.5-5.8a1 1 0 0 1 1.56.83z"/>',
  next: '<rect x="16.9" y="5" width="2.6" height="14" rx="1.1"/><path d="M4.5 6.2v11.6a1 1 0 0 0 1.56.83l8.5-5.8a1 1 0 0 0 0-1.66l-8.5-5.8A1 1 0 0 0 4.5 6.2z"/>',
  back: '<path d="M11 6.5v11a.8.8 0 0 1-1.25.66L2.6 13.1a1.3 1.3 0 0 1 0-2.2l7.15-5.06A.8.8 0 0 1 11 6.5zm10 0v11a.8.8 0 0 1-1.25.66L12.6 13.1a1.3 1.3 0 0 1 0-2.2l7.15-5.06A.8.8 0 0 1 21 6.5z"/>',
  fwd: '<path d="M13 6.5v11a.8.8 0 0 0 1.25.66l7.15-5.06a1.3 1.3 0 0 0 0-2.2l-7.15-5.06A.8.8 0 0 0 13 6.5zm-10 0v11a.8.8 0 0 0 1.25.66l7.15-5.06a1.3 1.3 0 0 0 0-2.2L4.25 5.84A.8.8 0 0 0 3 6.5z"/>',
};
const glyph = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${GLYPH[name]}</svg>`;

const video = document.createElement("video");
video.className = "vv-video";
video.preload = "auto";
video.playsInline = true;
video.disablePictureInPicture = true;
video.crossOrigin = "anonymous"; // para copiar el fotograma a un canvas al cambiar de trozo

let root = null;
let compact = false;
let items = [];
let index = -1;
let mode = "direct"; // direct · stream
let offset = 0; // en stream, segundo del vídeo en el que empieza lo que se está recibiendo
let gen = 0;
let status = "idle"; // idle · loading · error · ended
let errorText = "";
let pendingSeek = null;
let story = null; // { w, h, cols, times, img, url } del vídeo actual
let storyFor = "";
let idleTimer = 0;
let raf = 0;
let scrub = null; // arrastre en la barra o sobre el vídeo: { t, from }
let hold = null; // mantener pulsado = 2×
let wheel = { target: null, timer: 0 };
let full = false;
let listOpen = false;
let fid = ""; // en una ventana flotante, su identificador (pantalla completa de esa ventana)
let rate = 1;
let loop = false;
let shown = { now: "", total: "" };
let readyWaiters = [];
let saveTimer = 0;
let intent = true; // lo que quiere el usuario: que suene o que esté en pausa (sobrevive a cambios de trozo)
const CLIENT = Math.random().toString(36).slice(2, 10); // esta ventana, para el servidor

export const isOpen = () => index >= 0 && items.length > 0;
export const current = () => items[index] ?? null;
export const isPlaying = () => !video.paused && !video.ended;
export const now = () => (mode === "stream" ? offset + video.currentTime : video.currentTime) || 0;
export const duration = () => (mode === "direct" && Number.isFinite(video.duration) && video.duration) || current()?.meta?.duration || 0;
export const size = () => ({ w: video.videoWidth, h: video.videoHeight });

// Abrir -------------------------------------------------------------------------------------
setupVideo();

/** Abre una cola (la carpeta) en el vídeo `start`. time: segundo por el que empezar. */
export function open(list, start = 0, { time = null, autoplay = true } = {}) {
  applyPrefs();
  items = list.map((it) => ({ ...it, meta: it.meta ?? null }));
  index = -1;
  load(start, { time, autoplay });
}

export function go(i, opts = {}) {
  if (!items.length) return;
  i = Math.max(0, Math.min(items.length - 1, i));
  if (i === index) return;
  load(i, { autoplay: opts.autoplay ?? isPlaying() ?? true });
}

function load(i, { time = null, autoplay = true } = {}) {
  rememberNow();
  const it = items[i];
  if (!it) return;
  index = i;
  const mine = ++gen;
  clearTimeout(wheel.timer);
  wheel = { target: null, timer: 0 };
  scrub = null;
  if (hold) {
    clearTimeout(hold.timer);
    hold = null;
  }
  root?.querySelector(".vv-seekcard")?.setAttribute("hidden", "");
  root?.querySelector(".vv-badge")?.setAttribute("hidden", "");
  root?.querySelector(".vv")?.classList.remove("scrubbing");
  for (const fn of readyWaiters.splice(0)) fn();
  status = "loading";
  errorText = "";
  story = null;
  storyFor = "";
  pendingSeek = null;
  video.pause();
  const resume = time == null ? remembered(it) : null;
  const at = time ?? resume ?? 0;
  const ext = it.ext.toLowerCase();
  if (it.meta) start(planFor(it.meta), at, autoplay);
  else if (DIRECT_FIRST.test(ext)) start("direct", at, autoplay);
  else if (!WAIT_META.test(ext)) start("stream", at, autoplay);
  else {
    video.removeAttribute("src");
    video.load();
  }
  intent = autoplay;
  ensureMeta(it).then((m) => {
    if (mine !== gen || !m) return;
    const want = planFor(m);
    const started = video.getAttribute("src");
    if (!started) start(want, at, intent);
    else if (want === "stream" && mode === "direct") switchToStream(pendingSeek ?? (now() || at), intent);
    else if (mode === "direct" && video.readyState >= 1 && !video.videoWidth && m.video) switchToStream(pendingSeek ?? (now() || at), intent);
    patchInfo();
  });
  if (resume) {
    toast(`Sigue en ${fmtDuration(resume)}, donde lo dejaste.`, {
      action: "Desde el principio", timeout: 5000, onAction: () => { if (current() === it) seek(0); },
    });
  }
  // Los vecinos: sus metadatos, para que pasar al siguiente no espere a FFprobe (los de la nube no: los bajaría).
  for (const j of [i + 1, i - 1]) if (items[j] && !items[j].cloud) ensureMeta(items[j]);
  emit("video", { type: "track", item: it });
  render();
}

function planFor(m) {
  if (m.plan === "direct") return "direct";
  if (m.plan === "hevc" && HEVC_OK) return "direct";
  return "stream";
}

async function ensureMeta(it) {
  if (it.meta) return it.meta;
  it.metaPromise ??= api.media_meta(it.path).then((m) => (it.meta = m), () => (it.meta = { ok: false, plan: "stream", duration: 0 }));
  return it.metaPromise;
}

function start(m, t, autoplay) {
  mode = m;
  status = "loading";
  const it = current();
  if (m === "direct") {
    offset = 0;
    pendingSeek = t > 0 ? t : null;
    video.src = it.src;
  } else {
    offset = Math.max(0, t || 0);
    video.src = `${it.stream}?t=${offset.toFixed(2)}&c=${CLIENT}`;
  }
  video.playbackRate = hold ? 2 : rate;
  if (autoplay) play();
  patchAll();
}

/** Lo directo no se ve (HEVC sin decodificador, un códec raro): se convierte al vuelo desde donde iba. */
function switchToStream(t, autoplay = intent) {
  freeze();
  start("stream", t, autoplay);
}

/** Un salto fuera de lo ya recibido en modo stream: se pide otro trozo desde ahí. */
function restartStream(t) {
  const playing = isPlaying() || hold;
  freeze();
  start("stream", t, playing);
}

/** Deja quieto el último fotograma mientras llega el trozo nuevo (si no, se ve negro un instante). */
function freeze() {
  const c = root?.querySelector(".vv-freeze");
  if (!c || !video.videoWidth) return;
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  try {
    c.getContext("2d").drawImage(video, 0, 0);
    c.hidden = false;
  } catch {
    c.hidden = true;
  }
}

function unfreeze() {
  const c = root?.querySelector(".vv-freeze");
  if (c) c.hidden = true;
}

export function play() {
  if (!current()) return;
  intent = true;
  if (status === "ended") {
    status = "idle";
    seek(0);
  }
  video.play().catch(() => patchState());
}

export function toggle() {
  if (!current()) return;
  if (video.paused || video.ended) play();
  else pause();
}

export function pause() {
  intent = false;
  video.pause();
}

export function seek(t) {
  const d = duration();
  if (!current()) return;
  t = Math.max(0, d ? Math.min(d - 0.05, t) : t);
  if (status === "ended") status = "idle";
  if (mode === "direct") {
    if (video.readyState < 1) pendingSeek = t;
    else video.currentTime = t;
  } else {
    const local = t - offset;
    if (local >= 0 && buffered(local)) video.currentTime = local;
    else restartStream(t);
  }
  kickLoop();
}

export const skip = (s) => seek(now() + s);

function buffered(local) {
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) if (local >= b.start(i) - 0.05 && local <= b.end(i) - 0.25) return true;
  return false;
}

/** Para pasar el vídeo a otra ventana: se para y se suelta. */
export function release() {
  rememberNow();
  gen++;
  video.pause();
  video.removeAttribute("src");
  video.load();
  items = [];
  index = -1;
  status = "idle";
  if (full) toggleFull();
}

/** Lo que otra ventana necesita para seguir exactamente donde está este. */
export function snapshot() {
  return {
    items: items.map(({ metaPromise, ...it }) => it), index, time: now(), playing: isPlaying(), rate, wall: Date.now(),
  };
}

/** Se resuelve cuando el vídeo ya se puede reproducir (para el traspaso entre ventanas). */
export function whenReady() {
  if (video.readyState >= 3) return Promise.resolve();
  return new Promise((resolve) => {
    readyWaiters.push(resolve);
    setTimeout(resolve, 10000); // si no llega a poder reproducirse (error), el traspaso sigue igual
  });
}

// Recordar dónde se quedó ------------------------------------------------------------------------
function remembered(it) {
  const t = app.settings?.video_last?.[it.path.toLowerCase()];
  const d = it.meta?.duration;
  return t && t > 10 && (!d || t < d - 15) ? t : null;
}

function rememberNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const it = current();
  const d = duration();
  if (!it || !d || d < REMEMBER_FROM) return;
  const t = now();
  const last = { ...(app.settings?.video_last ?? {}) };
  const key = it.path.toLowerCase();
  if (t < 10 || t > d - 15) delete last[key];
  else last[key] = Math.round(t);
  const keys = Object.keys(last);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED))) delete last[k];
  saveSettings({ video_last: last });
}

function rememberSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = 0; rememberNow(); }, 15000);
}

// Eventos del <video> -------------------------------------------------------------------------------
let prefsApplied = false;
function applyPrefs() {
  if (prefsApplied || !app.settings) return;
  prefsApplied = true;
  const p = { volume: 0.9, muted: false, ...(app.settings.video ?? {}) };
  video.volume = p.volume;
  video.muted = p.muted;
}

function setupVideo() {
  video.addEventListener("loadedmetadata", () => {
    if (pendingSeek != null && mode === "direct") {
      video.currentTime = pendingSeek;
      pendingSeek = null;
    }
    const m = current()?.meta;
    if (mode === "direct" && !video.videoWidth && m?.video) return switchToStream(pendingSeek ?? now());
    emit("video", { type: "size", w: video.videoWidth, h: video.videoHeight });
    patchInfo();
  });
  video.addEventListener("canplay", () => {
    for (const fn of readyWaiters.splice(0)) fn();
    if (status === "loading") status = "idle";
    emit("video", { type: "ready" });
    patchState();
  });
  video.addEventListener("loadeddata", unfreeze);
  video.addEventListener("seeked", unfreeze);
  video.addEventListener("waiting", () => { status = status === "ended" ? status : "loading"; patchState(); });
  video.addEventListener("playing", () => {
    status = "idle";
    unfreeze();
    patchState();
    loadStory();
    api.mark(`se ve ${current()?.name ?? ""}`);
  });
  video.addEventListener("play", () => { patchState(); kickLoop(); wake(); });
  video.addEventListener("pause", () => { patchState(); wake(); rememberNow(); });
  video.addEventListener("timeupdate", rememberSoon);
  video.addEventListener("ended", () => {
    if (loop) return seek(0), play();
    status = "ended";
    patchState();
    wake();
  });
  video.addEventListener("error", () => {
    if (!video.getAttribute("src") || !current()) return;
    if (mode === "direct") return switchToStream(pendingSeek ?? now());
    status = "error";
    errorText = "No se puede reproducir este vídeo. Puede que esté dañado o que FFmpeg no entienda su formato.";
    for (const fn of readyWaiters.splice(0)) fn();
    patchState();
  });
  video.addEventListener("volumechange", () => {
    patchVolume();
    clearTimeout(volTimer);
    volTimer = setTimeout(() => saveSettings({ video: { volume: video.volume, muted: video.muted } }), 600);
  });
}
let volTimer = 0;

// Pintado ----------------------------------------------------------------------------------------
/** opts.compact: ventana flotante (sin cabecera ni lista; la ventana pone su propia barra). */
export function render(el = root, opts = {}) {
  if (!el) return;
  if (opts.compact !== undefined) compact = opts.compact;
  if (opts.fid !== undefined) fid = opts.fid;
  root = el;
  const it = current();
  if (!it) return;
  if (!root.querySelector(".vv")) build();
  const stage = $(".vv-stage", root);
  if (video.parentElement !== stage) stage.prepend(video);
  patchAll();
}

function build() {
  const head = compact ? "" : html`
    <header class="view-head">
      <h1>Abrir</h1><span class="count vv-count"></span>
      <span class="spacer"></span>
      <button class="btn ghost" data-vv="reveal">${ic("folder-open")}Mostrar en la carpeta</button>
      <button class="btn ghost" data-vv="convert">${ic("repeat-2")}Convertir</button>
      <button class="btn ghost" data-vv="float" title="Sacar a una ventana pequeña (P)">${ic("picture-in-picture-2")}Ventana aparte</button>
      <button class="btn" data-vv="pick">${ic("file-plus")}Abrir archivo</button>
    </header>`;
  root.innerHTML = html`${raw(head)}
    <div class="vv${compact ? " compact" : ""}" data-idle="false" data-status="loading">
      <div class="vv-stage">
        <canvas class="vv-freeze" hidden></canvas>
        <div class="vv-spin" aria-hidden="true"></div>
        <p class="vv-msg" hidden></p>
        <div class="vv-flash" aria-hidden="true"></div>
        <div class="vv-badge" hidden></div>
        <div class="vv-seekcard" hidden><div class="vv-thumb"></div><span class="vv-seektime"></span></div>
        <button class="vv-nav prev" data-vv="prev" aria-label="Vídeo anterior (Ctrl ←)">${ic("chevron-left", 22)}</button>
        <button class="vv-nav next" data-vv="next" aria-label="Vídeo siguiente (Ctrl →)">${ic("chevron-right", 22)}</button>
        <aside class="vv-list" hidden aria-label="Vídeos de la carpeta"></aside>
      </div>
      <div class="vv-chrome">
        <div class="vv-info"><span class="vv-name"></span><span class="vv-meta"></span><span class="vv-live" hidden title="WebView2 no reproduce este formato tal cual: Navaja lo convierte mientras lo ves, con la GPU si puede">Al vuelo</span></div>
        <div class="vv-bar" title="Clic o arrastra para moverte">
          <div class="vv-track"><i class="vv-buf"></i><i class="vv-done"></i><i class="vv-knob"></i></div>
          <div class="vv-tip" hidden><div class="vv-thumb"></div><span></span></div>
        </div>
        <div class="vv-controls">
          <button class="vv-btn vv-play" data-vv="toggle" aria-label="Reproducir (Espacio)"></button>
          <button class="vv-btn" data-vv="prev" title="Anterior (Ctrl ←)">${raw(glyph("prev", 17))}</button>
          <button class="vv-btn" data-vv="next" title="Siguiente (Ctrl →)">${raw(glyph("next", 17))}</button>
          <span class="vv-time"><span class="t-now">0:00</span><span class="t-of"> / </span><span class="t-total">0:00</span></span>
          <span class="spacer"></span>
          <button class="vv-speed" data-vv="speed" title="Velocidad ([ y ]; clic derecho baja; mantén pulsado el vídeo para 2×)">1×</button>
          <button class="vv-btn" data-vv="loop" title="Repetir este vídeo (R)">${ic("repeat-1", 17)}</button>
          <span class="vv-vol"><button class="vv-btn" data-vv="mute" title="Silenciar (M)"></button><input class="range" type="range" min="0" max="1" step="0.01" data-vv="volume" aria-label="Volumen"></span>
          <button class="vv-btn vv-only-main" data-vv="list" title="Vídeos de la carpeta (L)">${ic("list", 17)}</button>
          <button class="vv-btn vv-only-main" data-vv="float" title="Ventana aparte (P)">${ic("picture-in-picture-2", 17)}</button>
          <button class="vv-btn" data-vv="full" title="Pantalla completa (F · doble clic)">${ic("maximize", 16)}</button>
        </div>
      </div>
    </div>`;
  shown = { now: "", total: "" };
  bind();
}

function patchAll() {
  patchInfo();
  patchState();
  patchVolume();
  patchSpeed();
  patchList();
}

function patchInfo() {
  if (!root?.querySelector(".vv")) return;
  const it = current();
  if (!it) return;
  const m = it.meta?.ok === false ? null : it.meta;
  const count = root.querySelector(".vv-count");
  if (count) count.textContent = `${index + 1} / ${items.length} · ${it.folder}`;
  $(".vv-name", root).textContent = it.name;
  $(".vv-name", root).title = it.path;
  const bits = [];
  if (m?.width) bits.push(`${m.width} × ${m.height}`);
  if (m?.codec) bits.push(m.codec);
  if (m?.hdr) bits.push(m.hdr);
  if (m?.fps) bits.push(`${Math.round(m.fps * 100) / 100} fps`);
  bits.push(fmtSize(it.size));
  if (m?.date) bits.push(m.date);
  if (m?.camera) bits.push(m.camera);
  $(".vv-meta", root).textContent = bits.join(" · ");
  $(".vv-live", root).hidden = mode !== "stream";
  for (const b of root.querySelectorAll('[data-vv="prev"]')) b.disabled = index <= 0;
  for (const b of root.querySelectorAll('[data-vv="next"]')) b.disabled = index >= items.length - 1;
  shown.total = "";
  tick();
}

function patchState() {
  const vv = root?.querySelector(".vv");
  if (!vv) return;
  const playing = isPlaying();
  vv.dataset.status = status;
  vv.dataset.playing = String(playing);
  const btn = $(".vv-play", root);
  btn.innerHTML = status === "ended" ? ic("rotate-ccw", 20).__raw : glyph(playing ? "pause" : "play", 20);
  btn.setAttribute("aria-label", playing ? "Pausar (Espacio)" : "Reproducir (Espacio)");
  const msg = $(".vv-msg", root);
  msg.hidden = status !== "error";
  msg.textContent = errorText;
  $('[data-vv="loop"]', root).setAttribute("aria-pressed", String(loop));
  if (playing) kickLoop();
}

function patchVolume() {
  if (!root?.querySelector(".vv")) return;
  const level = video.muted ? 0 : video.volume;
  $('[data-vv="mute"]', root).innerHTML = ic(level === 0 ? "volume-x" : level < 0.5 ? "volume-1" : "volume-2", 17).__raw;
  const range = $('[data-vv="volume"]', root);
  range.value = String(level);
  range.style.setProperty("--fill", `${level * 100}%`);
}

function patchSpeed() {
  const b = root?.querySelector(".vv-speed");
  if (!b) return;
  b.textContent = `${rate.toLocaleString("es-ES", { maximumFractionDigits: 2 })}×`;
  b.setAttribute("aria-pressed", String(rate !== 1));
}

function patchList() {
  const list = root?.querySelector(".vv-list");
  if (!list) return;
  list.hidden = !listOpen || compact;
  root.querySelector(".vv")?.classList.toggle("listing", listOpen && !compact);
  $('[data-vv="list"]', root)?.setAttribute("aria-pressed", String(listOpen));
  if (list.hidden) return;
  if (list.dataset.for !== items.map((x) => x.path).join("|")) {
    list.dataset.for = items.map((x) => x.path).join("|");
    api.fs_thumb_base().then((base) => {
      list.innerHTML = html`<div class="vv-list-head"><h2>En esta carpeta</h2><span class="n">${items.length}</span></div>
        <div class="vv-rows">${raw(items.map((x, i) => html`<button class="vv-row" data-i="${i}" title="${x.name}">
          <span class="vv-row-pic">${raw(x.cloud ? ic("cloud", 16).__raw : html`<img loading="lazy" alt="" draggable="false" src="${base}/thumb/x?p=${encodeURIComponent(x.path)}&s=160">`)}</span>
          <span class="vv-row-name">${x.stem}</span><span class="vv-row-ext">${x.ext.toUpperCase()}</span></button>`).join(""))}</div>`;
      markRow();
    });
  } else markRow();
}

function markRow() {
  const list = root?.querySelector(".vv-list");
  if (!list) return;
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  const row = list.querySelector(`.vv-row[data-i="${index}"]`);
  row?.setAttribute("aria-current", "true");
  row?.scrollIntoView({ block: "nearest" });
}

// Bucle de la barra de tiempo: solo corre mientras se reproduce o se arrastra.
function kickLoop() {
  if (!raf) raf = requestAnimationFrame(loopFrame);
}

function loopFrame() {
  raf = 0;
  tick();
  if ((isPlaying() || scrub) && root?.isConnected) kickLoop();
}

function tick() {
  if (!root?.querySelector(".vv")) return;
  const d = duration();
  const t = scrub ? scrub.t : now();
  const frac = d ? Math.max(0, Math.min(1, t / d)) : 0;
  const track = $(".vv-track", root);
  track.style.setProperty("--p", String(frac));
  // Lo ya recibido (en stream, desde donde empezó el trozo).
  let bufEnd = 0;
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 0.5) bufEnd = Math.max(bufEnd, b.end(i));
  const bufFrom = mode === "stream" ? offset : 0;
  track.style.setProperty("--b0", String(d ? bufFrom / d : 0));
  track.style.setProperty("--b1", String(d ? Math.min(1, (bufFrom + bufEnd) / d) : 0));
  const nowText = fmtDuration(t);
  const totalText = d ? fmtDuration(d) : "–:––";
  if (nowText !== shown.now) $(".t-now", root).textContent = shown.now = nowText;
  if (totalText !== shown.total) $(".t-total", root).textContent = shown.total = totalText;
}

// Miniaturas de la barra ----------------------------------------------------------------------------
async function loadStory() {
  const it = current();
  if (!it || storyFor === it.path) return;
  storyFor = it.path;
  try {
    const res = await fetch(it.story);
    if (!res.ok || current() !== it) return;
    const data = await res.json();
    const img = new Image();
    img.src = `${it.story.replace("/story/", "/storyimg/")}`;
    await img.decode();
    if (current() === it) story = { ...data, url: img.src };
  } catch {
    // sin miniaturas: la barra funciona igual
  }
}

function paintThumb(el, t) {
  if (!story || !el) {
    if (el) el.hidden = true;
    return;
  }
  const times = story.times;
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  el.hidden = false;
  el.style.width = `${story.w}px`;
  el.style.height = `${story.h}px`;
  el.style.backgroundImage = `url("${story.url}")`;
  el.style.backgroundPosition = `${-(lo % story.cols) * story.w}px ${-Math.floor(lo / story.cols) * story.h}px`;
}

// Interacción ---------------------------------------------------------------------------------------
function wake() {
  const vv = root?.querySelector(".vv");
  if (!vv) return;
  vv.dataset.idle = "false";
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!scrub && isPlaying() && !root.querySelector(".vv-chrome:hover, .vv-list:hover")) vv.dataset.idle = "true";
  }, IDLE_MS);
}

function flash(content) {
  const el = root?.querySelector(".vv-flash");
  if (!el) return;
  el.innerHTML = content;
  el.classList.remove("on");
  void el.offsetWidth; // reinicia la animación
  el.classList.add("on");
}

function bind() {
  const vv = $(".vv", root);
  const stage = $(".vv-stage", root);
  vv.addEventListener("pointermove", wake);
  root.addEventListener("click", onClick);
  root.addEventListener("input", (e) => {
    if (e.target.dataset.vv === "volume") {
      video.volume = Number(e.target.value);
      video.muted = video.volume === 0;
    }
  });
  root.addEventListener("contextmenu", (e) => {
    if (e.target.closest(".vv-speed")) {
      e.preventDefault();
      cycleRate(-1);
    }
  });
  // Que los botones no se queden con el foco: Espacio sigue siendo reproducir/pausar.
  root.addEventListener("pointerdown", (e) => { if (e.target.closest(".vv-controls button, .vv-nav, .vv-row")) e.preventDefault(); });
  setupBar();
  setupSurface(stage);
  wake();
}

function setupBar() {
  const bar = $(".vv-bar", root);
  const tip = $(".vv-tip", root);
  const at = (e) => {
    const r = bar.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), t: (Math.max(0, Math.min(r.width, e.clientX - r.left)) / r.width) * duration() };
  };
  const showTip = (x, t) => {
    tip.hidden = false;
    paintThumb($(".vv-thumb", tip), t);
    $("span", tip).textContent = fmtDuration(t);
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(w / 2, Math.min(bar.clientWidth - w / 2, x))}px`;
  };
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !duration()) return;
    bar.setPointerCapture(e.pointerId);
    const p = at(e);
    scrub = { t: p.t, from: "bar", last: 0 };
    vv().classList.add("scrubbing");
    liveSeek(p.t);
    showTip(p.x, p.t);
    kickLoop();
  });
  bar.addEventListener("pointermove", (e) => {
    if (!duration()) return;
    const p = at(e);
    if (scrub?.from === "bar") {
      scrub.t = p.t;
      liveSeek(p.t);
      kickLoop();
    }
    showTip(p.x, p.t);
  });
  const end = () => {
    if (scrub?.from !== "bar") return;
    const t = scrub.t;
    scrub = null;
    vv().classList.remove("scrubbing");
    seek(t);
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  bar.addEventListener("pointerleave", () => { if (!scrub) tip.hidden = true; });
}

const vv = () => root.querySelector(".vv");

/** Mientras se arrastra: en directo se ve el fotograma real (un salto cada vez que el anterior termina);
 *  convertido al vuelo, la miniatura, y el salto de verdad al soltar. */
function liveSeek(t) {
  if (mode !== "direct" || video.readyState < 1) return;
  if (video.seeking) {
    scrub && (scrub.pending = t);
    return;
  }
  video.currentTime = t;
  video.addEventListener("seeked", () => {
    if (scrub?.pending != null) {
      const next = scrub.pending;
      scrub.pending = null;
      liveSeek(next);
    }
  }, { once: true });
}

function setupSurface(stage) {
  const card = $(".vv-seekcard", root);
  const badge = $(".vv-badge", root);
  let down = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, .vv-list") || !current()) return;
    stage.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, t0: now(), moved: false };
    clearTimeout(hold?.timer);
    hold = { timer: setTimeout(startHold, 420), on: false };
  });
  const startHold = () => {
    if (!down || down.moved || !isPlaying()) return;
    hold.on = true;
    video.playbackRate = 2;
    badge.innerHTML = `${glyph("fwd", 14)}<span>2×</span>`;
    badge.hidden = false;
  };
  stage.addEventListener("pointermove", (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    if (!down.moved && Math.abs(dx) < 8) return;
    if (hold?.on) return;
    if (!down.moved) {
      down.moved = true;
      clearTimeout(hold?.timer);
      scrub = { t: down.t0, from: "surface" };
      vv().classList.add("scrubbing");
    }
    // Todo el ancho del vídeo son 90 s (o el vídeo entero si dura menos): fino para clips, útil en películas.
    const span = Math.min(duration() || 90, 90);
    scrub.t = Math.max(0, Math.min(duration() || 0, down.t0 + (dx / stage.clientWidth) * span));
    card.hidden = false;
    $(".vv-seektime", card).innerHTML = html`${fmtDuration(scrub.t)} <b>${dx >= 0 ? "+" : "−"}${fmtDuration(Math.abs(scrub.t - down.t0))}</b>`;
    const thumb = $(".vv-thumb", card);
    if (mode === "direct") thumb.hidden = true;
    else paintThumb(thumb, scrub.t);
    liveSeek(scrub.t);
    kickLoop();
  });
  const up = (e) => {
    if (!down) return;
    clearTimeout(hold?.timer);
    const was = down;
    down = null;
    if (hold?.on) {
      video.playbackRate = rate;
      badge.hidden = true;
      hold = null;
      return;
    }
    hold = null;
    if (was.moved && scrub) {
      const t = scrub.t;
      scrub = null;
      card.hidden = true;
      vv().classList.remove("scrubbing");
      seek(t);
      return;
    }
    if (e.type === "pointerup") {
      toggle();
      flash(glyph(isPlaying() ? "play" : "pause", 26));
    }
  };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener("dblclick", (e) => {
    if (e.target.closest("button, .vv-list")) return;
    toggle(); // el doble clic ya cambió dos veces reproducir/pausar: se deja como estaba
    toggleFull();
  });
  stage.addEventListener("wheel", (e) => {
    if (!current() || e.target.closest(".vv-list")) return;
    e.preventDefault();
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const step = horizontal ? (e.deltaX / stage.clientWidth) * Math.min(duration() || 90, 90) : Math.sign(e.deltaY) * 5;
    wheel.target = Math.max(0, Math.min(duration(), (wheel.target ?? now()) + step));
    scrub = { t: wheel.target, from: "wheel" };
    if (!horizontal) flash(html`${raw(glyph(e.deltaY > 0 ? "fwd" : "back", 22))}<span>${fmtDuration(wheel.target)}</span>`);
    liveSeek(wheel.target);
    kickLoop();
    clearTimeout(wheel.timer);
    wheel.timer = setTimeout(() => {
      const t = wheel.target;
      wheel.target = null;
      scrub = null;
      seek(t);
    }, mode === "direct" ? 120 : 260);
  }, { passive: false });
}

function onClick(e) {
  const row = e.target.closest(".vv-row");
  if (row) return go(Number(row.dataset.i), { autoplay: true });
  const btn = e.target.closest("[data-vv]");
  if (!btn || btn.tagName === "INPUT") return;
  const it = current();
  switch (btn.dataset.vv) {
    case "toggle": return toggle();
    case "prev": return go(index - 1, { autoplay: true });
    case "next": return go(index + 1, { autoplay: true });
    case "speed": return cycleRate(1);
    case "loop": loop = !loop; return patchState();
    case "mute": return toggleMute();
    case "list": listOpen = !listOpen; return patchList();
    case "full": return toggleFull();
    case "float": return emit("float-out", { kind: "video" });
    case "reveal": return it && reveal(it.path);
    case "convert": return it && (pause(), emit("convert-files", { paths: [it.path] }));
    case "pick": return emit("open-pick");
  }
}

function toggleMute() {
  if (video.muted && video.volume === 0) video.volume = 0.5;
  video.muted = !video.muted;
}

function setRate(r) {
  rate = Math.round(Math.max(0.25, Math.min(4, r)) * 100) / 100;
  if (!hold?.on) video.playbackRate = rate;
  patchSpeed();
  flash(html`<span>${rate.toLocaleString("es-ES", { maximumFractionDigits: 2 })}×</span>`);
}

function cycleRate(dir) {
  const i = RATES.indexOf(rate);
  setRate(RATES[(i + dir + RATES.length) % RATES.length] ?? 1);
}

export function toggleFull() {
  full = !full;
  api.window_fullscreen(fid);
  if (!fid) document.querySelector(".app")?.classList.toggle("focus", full);
  root?.querySelector(".vv")?.classList.toggle("full", full);
}

export function key(e) {
  if (!isOpen()) return false;
  const tag = e.target.tagName;
  if ((tag === "INPUT" && e.key !== " ") || tag === "TEXTAREA" || tag === "SELECT") return false;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  wake();
  const jump = (s) => {
    skip(s);
    flash(html`${raw(glyph(s > 0 ? "fwd" : "back", 22))}<span>${s > 0 ? "+" : "−"}${Math.abs(s)} s</span>`);
  };
  switch (k) {
    case " ": case "k": toggle(); flash(glyph(isPlaying() ? "play" : "pause", 26)); return true;
    case "ArrowLeft": mod ? go(index - 1, { autoplay: true }) : jump(e.shiftKey ? -30 : -5); return true;
    case "ArrowRight": mod ? go(index + 1, { autoplay: true }) : jump(e.shiftKey ? 30 : 5); return true;
    case "PageUp": go(index - 1, { autoplay: true }); return true;
    case "PageDown": go(index + 1, { autoplay: true }); return true;
    case "j": jump(-10); return true;
    case "l": if (mod) return false; listOpen = !listOpen; patchList(); return true;
    case ",": case ".":
      // Fotograma a fotograma, en pausa.
      pause();
      skip((k === "," ? -1 : 1) / (current()?.meta?.fps || 30));
      return true;
    case "ArrowUp": video.volume = Math.min(1, (video.muted ? 0 : video.volume) + 0.05); video.muted = false; return true;
    case "ArrowDown": video.volume = Math.max(0, (video.muted ? 0 : video.volume) - 0.05); return true;
    case "m": toggleMute(); return true;
    case "r": if (mod) return false; loop = !loop; patchState(); return true;
    case "[": setRate(rate - 0.25); return true;
    case "]": setRate(rate + 0.25); return true;
    case "\\": setRate(1); return true;
    case "Home": seek(0); return true;
    case "End": seek(duration()); return true;
    case "f": if (mod) return false; toggleFull(); return true;
    case "p": if (mod) return false; emit("float-out", { kind: "video" }); return true;
    case "Escape":
      if (full) { toggleFull(); return true; }
      if (listOpen) { listOpen = false; patchList(); return true; }
      return false;
  }
  if (!mod && /^[0-9]$/.test(k)) {
    seek((Number(k) / 10) * duration());
    return true;
  }
  return false;
}

/** La vista deja de verse: el vídeo se pausa (verlo es para mirarlo; para seguir viéndolo, «Ventana aparte»). */
export function hide() {
  if (isPlaying()) pause();
  if (full) toggleFull();
  rememberNow();
}

/** Para el traspaso: reproducir desde un segundo exacto (lo pide la otra ventana al soltar el suyo). */
export function resumeAt(t, playing, newRate) {
  if (newRate) setRate(newRate);
  if (Math.abs(now() - t) > 0.12) seek(t);
  if (playing) play();
}

export const _debug = { get mode() { return mode; }, get offset() { return offset; }, get status() { return status; }, video, get story() { return story; } };
