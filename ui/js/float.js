// Ventana aparte (float.html?fid=…&kind=…): el reproductor, un vídeo, las fotos o un PDF fuera de la ventana
// principal, en una ventanita sin barra de Windows que puede estar siempre delante, normal o siempre detrás.
// Comparte la Api de Python con la principal; los avisos entre ventanas van por api.win_send(destino, tipo, datos).
// Traspaso de audio y vídeo sin cortes (ver views/open.js): quien recibe prepara en pausa y avisa (handoff-ready);
// quien lo tenía lo suelta y le dice el segundo exacto (handoff-go).
import { api, on, ready, WINDOW } from "./api.js";
import { loadSettings, saveSettings, state } from "./state.js";
import { applyTheme } from "./theme.js";
import { initTips, setTipsEnabled } from "./tips.js";
import { $, fmtDuration, html, ic, raw, toast } from "./util.js";

const kind = new URLSearchParams(location.search).get("kind");
// Visor abierto desde fuera (doble clic en el Explorador, un adjunto de WhatsApp…): una ventana normal e
// independiente. Cerrarla no cierra Navaja; «Abrir en Navaja» y «Mostrar en la carpeta» abren la principal.
const VIEWER = new URLSearchParams(location.search).has("viewer");
const PIN_KEY = VIEWER ? "viewer_pin" : "float_pin";
const fid = WINDOW;
const PINS = {
  top: ["pin", "Siempre delante"],
  normal: ["pin-off", "Como una ventana normal"],
  bottom: ["arrow-down-to-line", "Siempre detrás de las demás"],
};
const NEXT_PIN = { top: "normal", normal: "bottom", bottom: "top" };
let pin = "top";
let body = null;
let leaving = false;
let idleTimer = 0;
let P = null;
let VV = null;
let IV = null;
let PV = null;

async function boot() {
  initTips();
  await ready;
  const [info] = await Promise.all([api.float_state(fid), loadSettings()]);
  applyTheme(state.settings.theme, { titleBar: false });
  setTipsEnabled(state.settings.tips);
  if (!info) return api.float_close(fid);
  document.body.innerHTML = html`<div class="fl" data-kind="${kind}" data-idle="false" data-viewer="${String(VIEWER)}">
      <div class="fl-bar">
        <span class="fl-mark" aria-hidden="true">${raw(MARK)}</span><span class="fl-title"></span>
        <span class="fl-note" aria-live="polite"></span><span class="spacer"></span>
        <button class="fl-btn" data-fl="pin"></button>
        ${VIEWER
          ? raw(html`<button class="fl-btn" data-fl="reveal" title="Mostrar en la carpeta (abre el explorador de Navaja)">${ic("folder-open", 15)}</button>
            <button class="fl-btn wide" data-fl="dock" title="Abrir en la ventana completa de Navaja">${ic("square-arrow-down-left", 15)}<span>Abrir en Navaja</span></button>
            <button class="fl-btn" data-fl="min" title="Minimizar">${ic("minus", 15)}</button>
            <button class="fl-btn" data-fl="max" title="Maximizar (doble clic en la barra)">${ic("maximize", 15)}</button>`)
          : raw(html`<button class="fl-btn" data-fl="dock" title="Volver a la ventana de Navaja">${ic("square-arrow-down-left", 15)}</button>`)}
        <button class="fl-btn close" data-fl="close" title="Cerrar">${ic("x", 15)}</button>
      </div>
      <div class="fl-body"></div>
    </div><div class="toasts" id="toasts" aria-live="polite"></div>`;
  body = $(".fl-body");
  setupChrome();
  pin = state.settings[PIN_KEY] ?? (VIEWER ? "normal" : "top");
  if (pin !== info.pin) api.float_pin(fid, pin);
  patchPin(false);
  await mountKind(VIEWER ? await viewerState(info.state) : info.state);
}

/** El visor recibe rutas: la cola (la carpeta del archivo) la prepara Python, como en la vista Abrir. */
async function viewerState(st) {
  if (!st.paths || kind === "pdf") return st;
  const res = await api.media_open(st.paths);
  if (!res.ok) {
    toast(res.error, { error: true });
    return { items: [], index: 0, time: 0 };
  }
  return { items: res.items, index: res.start, time: 0, playing: false, wall: Date.now(), autoplay: true };
}

/** «Mostrar en la carpeta» desde el visor: abre el explorador de Navaja en la carpeta, con el archivo marcado. */
function revealCurrent() {
  const it = kind === "image" ? IV?.current() : kind === "video" ? VV?.current() : kind === "audio" ? P?.current() : PV?.current();
  if (it?.path) api.win_send("main", "files-reveal", { path: it.path });
}

/** Maximizar o devolver el visor a su tamaño (botón o doble clic en la barra). */
async function toggleMax() {
  const big = await api.float_maximize(fid);
  const btn = $('[data-fl="max"]');
  if (!btn) return;
  btn.innerHTML = ic(big ? "minimize" : "maximize", 15).__raw;
  btn.title = big ? "Volver al tamaño anterior (doble clic en la barra)" : "Maximizar (doble clic en la barra)";
}

const MARK = '<svg width="14" height="14" viewBox="0 0 32 32" fill="currentColor"><polygon points="3.09,21.74 8.85,17.24 7.67,26.86 1.91,31.36"/><polygon points="10.29,16.11 13.80,13.37 12.62,22.99 9.11,25.73"/><polygon points="15.24,12.24 18.75,9.50 17.57,19.12 14.06,21.87"/><polygon points="20.19,8.38 23.70,5.63 22.52,15.25 19.01,18.00"/><polygon points="25.14,4.51 30.09,0.64 28.91,10.26 23.96,14.13"/></svg>';

// Barra propia: arrastrar, fijar delante o detrás, volver y cerrar ---------------------------------------
function setupChrome() {
  const fl = $(".fl");
  // Arrastrar la ventana: desde la barra o desde cualquier zona marcada como .fl-drag (no desde los botones).
  fl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, input, canvas, a")) return;
    if (e.target.closest(".fl-bar, .fl-drag")) {
      e.preventDefault();
      api.float_drag(fid);
    }
  });
  fl.addEventListener("click", (e) => {
    const act = e.target.closest("[data-fl]")?.dataset.fl;
    if (act === "pin") setPin(NEXT_PIN[pin]);
    else if (act === "dock") dock();
    else if (act === "min") api.float_minimize(fid);
    else if (act === "reveal") revealCurrent();
    else if (act === "max") toggleMax();
    else if (act === "close") closeMe();
  });
  if (VIEWER) fl.addEventListener("dblclick", (e) => { if (e.target.closest(".fl-bar") && !e.target.closest("button")) toggleMax(); });
  fl.addEventListener("pointermove", wake);
  fl.addEventListener("pointerleave", () => { fl.dataset.idle = "true"; });
  wake();
  window.addEventListener("blur", () => { if (pin === "bottom") api.float_sink(fid); });
  window.addEventListener("keydown", onKey);
  on("dock-request", dock);
  on("float-focus", () => {
    fl.classList.remove("pulse");
    void fl.offsetWidth;
    fl.classList.add("pulse");
  });
  on("float-open-paths", openPaths);
  on("handoff-ready", onHandoffReady);
  on("handoff-go", onHandoffGo);
  on("theme", async () => applyTheme((await loadSettings()).theme, { titleBar: false }));
  on("close-self", () => window.close()); // servidor de desarrollo
  on("dev-resize", ({ width, height }) => window.resizeTo(width + (outerWidth - innerWidth), height + (outerHeight - innerHeight)));
}

function wake() {
  const fl = $(".fl");
  fl.dataset.idle = "false";
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!fl.matches(":hover") || kind === "video") fl.dataset.idle = "true"; }, 2200);
}

function setPin(mode) {
  pin = mode;
  api.float_pin(fid, mode);
  saveSettings({ [PIN_KEY]: mode });
  patchPin(true);
}

function patchPin(announce) {
  const [icon, label] = PINS[pin];
  const btn = $('[data-fl="pin"]');
  btn.innerHTML = ic(icon, 15).__raw;
  btn.title = `${label} (clic para cambiar)`;
  btn.setAttribute("aria-pressed", String(pin !== "normal"));
  if (!announce) return;
  const note = $(".fl-note");
  note.textContent = label;
  note.classList.remove("on");
  void note.offsetWidth;
  note.classList.add("on");
}

function setTitle(text) {
  const t = $(".fl-title");
  if (t) t.textContent = text || "";
  document.title = text ? `${text} · Navaja` : "Navaja";
}

// Contenido ------------------------------------------------------------------------------------------
async function mountKind(st) {
  if (kind === "audio") return mountAudio(st);
  if (kind === "video") return mountVideo(st);
  if (kind === "image") {
    IV = await import("./imageview.js");
    IV.open(st.items, st.index);
    IV.render(body);
    setTitle(IV.current()?.name);
    body.addEventListener("click", () => setTitle(IV.current()?.name));
    window.addEventListener("keyup", () => setTitle(IV.current()?.name)); // con las flechas también cambia
    return;
  }
  if (kind === "pdf") {
    PV = await import("./pdfview.js");
    PV.mount(body);
    await PV.openFiles(st.paths);
    setTitle(PV.current()?.name);
    on("pdf-empty", () => { if (!leaving) closeMe(); });
  }
}

/** Llega algo nuevo de ese tipo mientras esta ventana está abierta (doble clic en otro audio, por ejemplo). */
let openSeq = 0;
async function openPaths({ paths }) {
  const mine = ++openSeq;
  if (kind === "pdf") return PV?.openFiles(paths).then(() => setTitle(PV.current()?.name));
  const res = await api.media_open(paths);
  if (mine !== openSeq || leaving || !res.ok || res.kind !== kind) return;
  if (kind === "audio") P.load(res.items, res.start);
  else if (kind === "video") VV.open(res.items, res.start);
  else if (kind === "image") {
    IV.open(res.items, res.start);
    IV.render(body);
    setTitle(IV.current()?.name);
  }
}

async function mountVideo(st) {
  VV = await import("./videoview.js");
  on("video", ({ type, item, w, h }) => {
    if (type === "track") setTitle(item?.name);
    if (type === "size") fitTo(w, h);
  });
  VV.open(st.items, st.index, { time: estimate(st), autoplay: Boolean(st.autoplay) });
  VV.render(body, { compact: true, fid });
  setTitle(VV.current()?.name);
  await VV.whenReady();
  if (st.from) api.win_send(st.from, "handoff-ready", { fid, kind, path: VV.current()?.path });
}

/** La ventana toma la proporción del vídeo (ancho fijo si es horizontal, alto fijo si es vertical). */
function fitTo(w, h) {
  if (!w || !h) return;
  const W = innerWidth;
  const H = innerHeight;
  const want = w >= h ? { w: W, h: Math.round((W * h) / w) } : { w: Math.round((H * w) / h), h: H };
  if (Math.abs(want.w - W) > 3 || Math.abs(want.h - H) > 3) api.float_size(fid, want.w, want.h);
}

/** Si sonaba, el segundo en el que irá cuando esta ventana esté lista (luego se ajusta al exacto). */
const estimate = (st) => st.time + (st.playing ? (Date.now() - st.wall) / 1000 : 0);

// Traspaso ---------------------------------------------------------------------------------------------
/** La principal avisa de que ya tiene la pista preparada (al volver): aquí se suelta y se cierra. */
function onHandoffReady({ kind: k }) {
  if (k !== kind) return;
  let go = { kind, time: 0, playing: false, rate: 1 };
  if (kind === "audio") {
    go = { kind, time: P.now(), playing: P.isPlaying(), rate: P.player.audio.defaultPlaybackRate };
    P.release();
  } else if (kind === "video") {
    const snap = VV.snapshot();
    go = { kind, time: snap.time, playing: snap.playing, rate: snap.rate };
    VV.release();
  }
  api.win_send("main", "handoff-go", go);
  api.float_close(fid);
}

/** La principal ha soltado la pista (al sacarla): sigue aquí en el segundo exacto. */
function onHandoffGo({ time, playing, rate }) {
  if (kind === "audio") {
    if (rate) P.setRate(rate);
    P.seek(time);
    if (playing) P.play();
  } else if (kind === "video") {
    VV.resumeAt(time, playing, rate);
  }
}

async function dock() {
  if (leaving) return;
  leaving = true;
  let st = null;
  if (kind === "audio") st = P.snapshot();
  else if (kind === "video") st = VV.snapshot();
  else if (kind === "image") st = IV.snapshot();
  else if (kind === "pdf") {
    const path = await PV.release(); // guarda las anotaciones y lo suelta antes de que lo abra la principal
    if (!path) {
      leaving = false;
      return;
    }
    st = { paths: [path] };
  }
  $(".fl").classList.add("leaving");
  api.win_send("main", "float-dock", { fid, kind, state: st });
  // Audio y vídeo esperan a que la principal esté lista (handoff-ready); lo demás lo cierra la principal.
  setTimeout(() => { leaving = false; $(".fl").classList.remove("leaving"); }, 8000);
}

async function closeMe() {
  if (leaving) return;
  leaving = true;
  if (kind === "pdf" && PV?.isOpen() && !(await PV.release())) {
    leaving = false; // no se han podido guardar las anotaciones: no se cierra
    return;
  }
  P?.release();
  VV?.release();
  api.float_close(fid);
}

// Mini reproductor de audio ---------------------------------------------------------------------------------
let tape = null;
let shown = { now: "", total: "" };

async function mountAudio(st) {
  const [player, wave] = await Promise.all([import("./player.js"), import("./wave.js")]);
  P = player;
  P.setup();
  // Tres filas: quién suena (disco y título), la cinta a todo lo ancho con el cabezal en el centro, y debajo el
  // reloj a la izquierda, el transporte en el centro y velocidad y volumen a la derecha.
  body.innerHTML = html`<div class="fa">
      <div class="fa-top fl-drag">
        <div class="fa-plat platter"><div class="fa-disc disc"></div></div>
        <div class="fa-text"><b class="fa-title"></b><span class="fa-sub"></span></div>
      </div>
      <div class="fa-tape" title="Arrastra para moverte · clic para saltar"><canvas class="fa-wave"></canvas><i class="fa-head"></i></div>
      <div class="fa-row fl-drag">
        <span class="fa-time"><span class="t-now">0:00</span><span class="t-of"> / </span><span class="t-total">0:00</span></span>
        <div class="fa-ctl">
          <button class="fa-btn" data-fa="prev" title="Anterior (Ctrl ←)">${raw(glyph("prev", 15))}</button>
          <button class="fa-play" data-fa="toggle" aria-label="Reproducir (Espacio)"></button>
          <button class="fa-btn" data-fa="next" title="Siguiente (Ctrl →)">${raw(glyph("next", 15))}</button>
        </div>
        <div class="fa-side">
          <button class="fa-speed" data-fa="speed" title="Velocidad ([ y ])">1×</button>
          <button class="fa-btn sm" data-fa="mute" title="Silenciar (M)"></button>
        </div>
      </div>
    </div>`;
  tape = new wave.Wave($(".fa-wave", body), { mode: "scroll", pxPerSec: 26, bar: 2, gap: 1, curve: 0.6 });
  setupTape(wave);
  body.addEventListener("click", (e) => {
    switch (e.target.closest("[data-fa]")?.dataset.fa) {
      case "toggle": return P.toggle();
      case "prev": return P.prev();
      case "next": return P.next();
      case "speed": return P.cycleRate(1);
      case "mute": return P.toggleMute();
    }
  });
  body.addEventListener("pointerdown", (e) => { if (e.target.closest(".fa button")) e.preventDefault(); });
  on("player", ({ type }) => {
    if (type === "track" || type === "meta" || type === "queue") patchTrack(wave);
    patchAudioState();
  });
  wave.onFrame(() => {
    const d = P.duration();
    const t = tape.override ?? P.now();
    const a = fmtDuration(Math.min(t, d || t));
    const b = d ? fmtDuration(d) : "–:––";
    if (a !== shown.now) $(".t-now", body).textContent = shown.now = a;
    if (b !== shown.total) $(".t-total", body).textContent = shown.total = b;
  });
  P.load(st.items, st.index, { autoplay: Boolean(st.autoplay) });
  if (st.rate) P.setRate(st.rate);
  patchTrack(wave);
  patchAudioState();
  await P.whenReady();
  if (!st.autoplay) P.seek(estimate(st));
  if (st.from) api.win_send(st.from, "handoff-ready", { fid, kind, path: P.current()?.path });
}

const GLYPH = {
  play: '<path d="M7.5 4.9v14.2a1 1 0 0 0 1.52.85l11.4-7.1a1 1 0 0 0 0-1.7L9.02 4.05A1 1 0 0 0 7.5 4.9z"/>',
  pause: '<rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/>',
  prev: '<rect x="4.5" y="5" width="2.6" height="14" rx="1.1"/><path d="M19.5 6.2v11.6a1 1 0 0 1-1.56.83l-8.5-5.8a1 1 0 0 1 0-1.66l8.5-5.8a1 1 0 0 1 1.56.83z"/>',
  next: '<rect x="16.9" y="5" width="2.6" height="14" rx="1.1"/><path d="M4.5 6.2v11.6a1 1 0 0 0 1.56.83l8.5-5.8a1 1 0 0 0 0-1.66l-8.5-5.8A1 1 0 0 0 4.5 6.2z"/>',
};
const glyph = (name, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${GLYPH[name]}</svg>`;

function patchTrack(wave) {
  const it = P.current();
  if (!it) return;
  const m = it.meta;
  setTitle(m?.title || it.stem);
  $(".fa-title", body).textContent = m?.title || it.stem;
  $(".fa-title", body).title = it.name;
  $(".fa-sub", body).textContent = [m?.artist, m?.album].filter(Boolean).join(" · ") || it.folder;
  const disc = $(".fa-disc", body);
  const cover = String(Boolean(m?.cover));
  if (disc.dataset.path !== it.path || disc.dataset.cover !== cover) {
    disc.dataset.path = it.path;
    disc.dataset.cover = cover;
    disc.innerHTML = m?.cover ? html`<img src="${it.cover}" alt="" draggable="false">` : html`<span class="disc-label"><span>${it.ext}</span></span>`;
    const img = disc.querySelector("img");
    img?.decode().then(() => img.classList.add("ready"), () => img.remove());
  }
  tape.set(wave.peaksFor(it.peaks), P.duration());
  wave.kick();
}

function patchAudioState() {
  if (!P.current()) return;
  const playing = P.isPlaying();
  const btn = $(".fa-play", body);
  btn.innerHTML = glyph(playing ? "pause" : "play", 18);
  btn.setAttribute("aria-label", playing ? "Pausar (Espacio)" : "Reproducir (Espacio)");
  $(".fa-disc", body).dataset.playing = String(playing);
  $(".fa", body).dataset.status = P.player.status;
  const a = P.player.audio;
  const speed = $(".fa-speed", body);
  speed.textContent = `${a.defaultPlaybackRate.toLocaleString("es-ES", { maximumFractionDigits: 2 })}×`;
  speed.setAttribute("aria-pressed", String(a.defaultPlaybackRate !== 1));
  const level = a.muted ? 0 : a.volume;
  $('[data-fa="mute"]', body).innerHTML = ic(level === 0 ? "volume-x" : level < 0.5 ? "volume-1" : "volume-2", 15).__raw;
}

/** La cinta: arrastrar la mueve y suelta ahí; un clic sin mover salta a ese punto; la rueda avanza. */
function setupTape(wave) {
  const canvas = $(".fa-wave", body);
  let hold = null;
  let wheelTimer = 0;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    hold = { x0: e.clientX, t0: P.now(), moved: false };
    tape.override = hold.t0;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!hold) return;
    const dx = e.clientX - hold.x0;
    if (Math.abs(dx) > 3) hold.moved = true;
    tape.override = Math.max(0, Math.min(tape.length, hold.t0 - dx / tape.pxPerSec));
    wave.kick();
  });
  const release = (e) => {
    if (!hold) return;
    const target = hold.moved ? tape.override : tape.timeAt(e.clientX - canvas.getBoundingClientRect().left, hold.t0);
    hold = null;
    P.seek(target);
    tape.override = null;
    wave.kick();
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    tape.override = Math.max(0, Math.min(tape.length, (tape.override ?? P.now()) + (d * 0.6) / tape.pxPerSec));
    wave.kick();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      P.seek(tape.override);
      tape.override = null;
      wave.kick();
    }, 220);
  }, { passive: false });
}

// Teclado -----------------------------------------------------------------------------------------------
function onKey(e) {
  let handled = false;
  if (kind === "video") handled = VV?.key(e);
  else if (kind === "image") handled = IV?.key(e);
  else if (kind === "pdf") handled = PV?.key(e);
  else if (kind === "audio" && P) handled = audioKey(e);
  if (handled) e.preventDefault();
}

function audioKey(e) {
  if (e.target.tagName === "INPUT") return false;
  const mod = e.ctrlKey || e.metaKey;
  const a = P.player.audio;
  switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
    case " ": case "k": P.toggle(); return true;
    case "ArrowLeft": mod ? P.prev() : P.skip(e.shiftKey ? -30 : -5); return true;
    case "ArrowRight": mod ? P.next() : P.skip(e.shiftKey ? 30 : 5); return true;
    case "ArrowUp": P.setVolume((a.muted ? 0 : a.volume) + 0.05); return true;
    case "ArrowDown": P.setVolume((a.muted ? 0 : a.volume) - 0.05); return true;
    case "m": P.toggleMute(); return true;
    case "[": P.setRate(a.defaultPlaybackRate - 0.05); return true;
    case "]": P.setRate(a.defaultPlaybackRate + 0.05); return true;
    case "\\": P.setRate(1); return true;
  }
  return false;
}

boot().catch((e) => {
  console.error(e);
  toast(`No se ha podido abrir la ventana: ${e.message}`, { error: true });
});
