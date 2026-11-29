// Vista Abrir: Navaja como reproductor. Llegan archivos con doble clic (si Navaja es el
// programa para abrir audio), arrastrándolos aquí o desde Convertir. La cola es la carpeta
// del archivo, en el orden del Explorador. La forma de onda se arrastra como una cinta:
// el cabezal está fijo en el centro y la pista se mueve debajo.
import { api, emit, on } from "../api.js";
import * as IV from "../imageview.js";
import * as P from "../player.js";
import * as VV from "../videoview.js";
import { reveal } from "../state.js";
import { $, dirname, fmtDuration, fmtSize, html, ic, raw, toast, tonearm } from "../util.js";
import { Wave, kick, onFrame, peaksFor } from "../wave.js";

const AUDIO = /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|alac)$/i;
const IMAGE = /\.(jpe?g|jfif|png|webp|avif|heic|heif|bmp|tiff?|gif|ico|svg|psd|tga)$/i;
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|mpe?g|ts|mts|3gp|flv)$/i;
const kindOf = (path) => (AUDIO.test(path) ? "audio" : IMAGE.test(path) ? "image" : VIDEO.test(path) ? "video" : /\.pdf$/i.test(path) ? "pdf" : null);
export const canOpen = (path) => kindOf(path) !== null;

const GLYPH = {
  play: '<path d="M7.5 4.9v14.2a1 1 0 0 0 1.52.85l11.4-7.1a1 1 0 0 0 0-1.7L9.02 4.05A1 1 0 0 0 7.5 4.9z"/>',
  pause: '<rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/>',
  prev: '<rect x="4.5" y="5" width="2.6" height="14" rx="1.1"/><path d="M19.5 6.2v11.6a1 1 0 0 1-1.56.83l-8.5-5.8a1 1 0 0 1 0-1.66l8.5-5.8a1 1 0 0 1 1.56.83z"/>',
  next: '<rect x="16.9" y="5" width="2.6" height="14" rx="1.1"/><path d="M4.5 6.2v11.6a1 1 0 0 0 1.56.83l8.5-5.8a1 1 0 0 0 0-1.66l-8.5-5.8A1 1 0 0 0 4.5 6.2z"/>',
};
const glyphSVG = (name, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${GLYPH[name]}</svg>`;
const glyph = (name, size = 20) => raw(glyphSVG(name, size));

const IMAGE_KEYS = [
  ["← →", "Foto anterior o siguiente (también Espacio)"],
  ["Rueda", "Zoom hacia el cursor, hasta ver cada píxel"],
  ["Arrastrar", "Moverse por la foto ampliada"],
  ["0 · 1", "Ajustar a la ventana · tamaño real"],
  ["C", "Copiar el color del píxel bajo el cursor"],
  ["F", "Solo la foto (Esc para salir)"],
];
const PDF_KEYS = [
  ["Rueda · Espacio", "Desplazarse; Mayús+Espacio sube"],
  ["Ctrl + rueda · + −", "Zoom hacia el cursor"],
  ["0 · 9 · 1", "Ajustar al ancho · página entera · tamaño real"],
  ["← →", "Página anterior o siguiente"],
  ["Ctrl+F · F3", "Buscar · siguiente resultado"],
  ["H · U · C", "Con texto seleccionado: resaltar · subrayar · resaltar y comentar"],
  ["M · N", "Resaltador automático · añadir una nota"],
  ["S · T · F", "Barra lateral · tema claro u oscuro · solo el documento"],
  ["Alt ← →", "Volver tras seguir un enlace"],
];
const VIDEO_KEYS = [
  ["Espacio · clic", "Reproducir o pausar (doble clic: pantalla completa)"],
  ["Deslizar · rueda", "Arrastra sobre el vídeo para avanzar o volver; la rueda salta de 5 en 5 s"],
  ["Mantener pulsado", "A 2× mientras lo tengas pulsado"],
  ["← → · J", "5 s (con Mayús, 30) · 10 s atrás"],
  ["Ctrl ← → · AvPág", "Vídeo anterior o siguiente de la carpeta (L, la lista)"],
  [", .", "Fotograma a fotograma"],
  ["[ ] \\", "Más lento, más rápido, a 1×"],
  ["F · P", "Pantalla completa · ventana aparte"],
];
const KEYS = [
  ["Espacio", "Reproducir o pausar"],
  ["← →", "5 segundos atrás o adelante (con Mayús, 30)"],
  ["Ctrl ← →", "Pista anterior o siguiente"],
  ["↑ ↓", "Volumen"],
  ["0 … 9", "Saltar al 0 %, 10 % … 90 % de la pista"],
  ["M · R · S", "Silenciar · repetir · aleatorio"],
  ["[ ]", "Más lenta o más rápida (\\ vuelve a 1×)"],
  ["Ctrl + rueda", "Acercar o alejar la forma de onda"],
  ["P", "Mini reproductor en una ventana aparte"],
];

let root;
let visible = false;
let mode = "audio"; // audio · image · pdf · video: qué enseña la vista
let PV = null; // lector de PDF: se carga la primera vez que se abre uno (no frena el arranque)
const loadPV = async () => (PV ??= await import("../pdfview.js"));
let main = null; // forma de onda grande
let overview = null;
let mini = null;
let lastShell = { at: 0, paths: [], dir: "" };
let openSeq = 0; // la última apertura gana aunque otra anterior responda más tarde
let renderSeq = 0;
let drag = null;
let wheel = { target: null, timer: 0 };
let shown = { now: "", total: "" };

export function mount(el) {
  root = el;
  P.setup();
  render();
  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  on("player", onPlayer);
  on("open-pick", pick);
  on("pdf-empty", () => {
    if (mode !== "pdf") return;
    mode = "audio";
    render();
  });
  on("float-out", ({ kind }) => popOut(kind));
  on("handoff-ready", onHandoffReady);
  on("handoff-go", onHandoffGo);
  on("float-dock", onDock);
  on("float-closed", ({ fid, kind }) => {
    if (floats.get(kind) !== fid) return;
    floats.delete(kind);
    if (!root.querySelector(".player, .vv, .iv, .pv")) render();
  });
  // Un audio o vídeo abierto desde fuera, en su visor: aquí se pausa lo que sonara.
  on("pause-media", () => {
    if (P.isPlaying()) P.player.audio.pause();
    if (VV.isPlaying()) VV.pause();
  });
  // Ver un vídeo para la música y al revés.
  on("video", ({ type }) => { if (type === "track" && P.isPlaying()) P.player.audio.pause(); });
  P.player.audio.addEventListener("play", () => { if (VV.isPlaying()) VV.pause(); });
  onFrame(tick);
  mountMini();
}

export const shortcuts = { add: pick };

export function onShow() {
  visible = true;
  root.querySelector(".blank-recent") && render();
  syncMini();
  kick();
}

export function onHide() {
  visible = false;
  IV.hide();
  VV.hide();
  PV?.hide();
  syncMini();
}

// Abrir ---------------------------------------------------------------------------
/** fromShell: llegan del Explorador. Si son varios seleccionados, Windows lanza un proceso
 *  por archivo y llegan por separado en un instante: se juntan en la misma cola. */
export async function openPaths(paths, { fromShell = false } = {}) {
  const list = paths.filter(canOpen);
  if (!list.length) return false;
  // Si ese tipo está en una ventana aparte, lo abre ella (doble clic en otro audio con el mini reproductor fuera).
  const fid = floats.get(kindOf(list[0]));
  if (fid) {
    api.win_send(fid, "float-open-paths", { paths: list });
    return true;
  }
  let wanted = list;
  if (fromShell) {
    // Varios seleccionados en el Explorador llegan como procesos casi simultáneos de la misma
    // carpeta: se juntan. Dos dobles clics normales van separados por más tiempo.
    const t = performance.now();
    const dir = dirname(list[0]);
    if (t - lastShell.at < 600 && dir === lastShell.dir) wanted = [...new Set([...lastShell.paths, ...list])];
    lastShell = { at: t, paths: wanted, dir };
  }
  const mine = ++openSeq;
  const res = await api.media_open(wanted);
  if (mine !== openSeq) return true;
  if (!res.ok) {
    toast(res.error, { error: true });
    return false;
  }
  if (mode === "video" && res.kind !== "video") VV.hide();
  if (res.kind === "video") {
    mode = "video";
    VV.open(res.items, res.start);
    render();
    syncMini();
    return true;
  }
  if (res.kind === "pdf") {
    await loadPV();
    if (mine !== openSeq) return true;
    mode = "pdf";
    PV.mount(root); // la interfaz primero: si el PDF pide contraseña, el aviso sale dentro
    const ok = await PV.openFiles(res.items.map((it) => it.path));
    if (!ok && !PV.isOpen()) {
      mode = "audio";
      render();
    }
    syncMini();
    return true;
  }
  if (res.kind === "image") {
    mode = "image";
    IV.open(res.items, res.start);
    render();
    syncMini();
    return true;
  }
  const fresh = !P.current() || mode !== "audio";
  mode = "audio";
  P.load(res.items, res.start);
  if (fresh || !root.querySelector(".player")) render();
  return true;
}

async function pick() {
  const paths = await api.pick_files(true);
  if (!paths.length) return;
  if (!(await openPaths(paths))) emit("convert-files", { paths });
}

// Pintado --------------------------------------------------------------------------
async function render() {
  main?.destroy();
  overview?.destroy();
  main = overview = null;
  const mine = ++renderSeq;
  for (const a of root.getAnimations?.() ?? []) a.cancel(); // la animación de «ventana aparte», si quedaba
  if (mode === "pdf" && PV?.isOpen()) return PV.mount(root);
  PV?.detach();
  if (mode === "video" && VV.isOpen()) return VV.render(root, { compact: false });
  if (mode === "image" && IV.isOpen()) return IV.render(root);
  if (!P.current()) {
    const content = await emptyHTML();
    if (mine === renderSeq) root.innerHTML = content; // si entretanto se abrió algo, no se pisa
    return;
  }
  root.innerHTML = playerHTML();
  main = new Wave($(".wave-main", root), { mode: "scroll", pxPerSec: 42, bar: 2, gap: 2 });
  overview = new Wave($(".wave-overview", root), { mode: "overview", bar: 2, gap: 1, curve: 0.9 });
  setupScrub();
  setupOverview();
  patchTrack();
  patchState();
  patchPrefs();
}

async function emptyHTML() {
  const recent = await api.recent_files();
  const rows = recent.map((r) => html`<button class="recent-row" data-act="recent" data-path="${r.path}">
      <span class="recent-ext">${r.ext}</span><span class="recent-name">${r.name}</span>
      <span class="recent-folder">${r.folder}</span><span class="recent-size">${fmtSize(r.size)}</span></button>`);
  return html`
    <header class="view-head"><h1>Abrir</h1><span class="spacer"></span>
      <button class="btn" data-act="pick">${ic("file-plus")}Abrir archivo</button></header>
    <div class="empty blank-recent">
      ${raw(floatsHTML())}
      <div class="empty-drop">
        <h2>Suelta un audio, un vídeo, una foto o un PDF</h2>
        <p>El audio suena con su forma de onda; los vídeos empiezan al momento (también los del iPhone); las fotos se ven con zoom hasta el píxel; los PDF se leen al instante y se pueden resaltar y comentar. El resto de la carpeta queda en cola, en el orden del Explorador.</p>
        <div class="empty-actions"><button class="btn primary" data-act="pick">${ic("file-plus")}Elegir archivo</button></div>
      </div>
      ${raw(rows.length ? html`<h2 class="section-title">Recientes</h2><div class="recent">${raw(rows.join(""))}</div>` : "")}
      <h2 class="section-title">Vídeo</h2>${raw(keysHTML(VIDEO_KEYS))}
      <h2 class="section-title">Audio</h2>${raw(keysHTML(KEYS))}
      <h2 class="section-title">Fotos</h2>${raw(keysHTML(IMAGE_KEYS))}
      <h2 class="section-title">PDF</h2>${raw(keysHTML(PDF_KEYS))}
    </div>`;
}

const keysHTML = (keys) => html`<dl class="spec keys">${raw(keys.map(([k, v]) => html`<div class="spec-row"><dt><kbd>${k}</kbd></dt><dd>${v}</dd></div>`).join(""))}</dl>`;

function playerHTML() {
  const it = P.current();
  return html`
    <header class="view-head">
      <h1>Abrir</h1><span class="count folder-name" title="${it.dir}">${it.folder}</span>
      <span class="spacer"></span>
      <button class="btn ghost" data-act="reveal">${ic("folder-open")}Mostrar en la carpeta</button>
      <button class="btn ghost" data-act="convert">${ic("repeat-2")}Convertir</button>
      <button class="btn ghost" data-act="float" title="Mini reproductor en una ventana aparte (P)">${ic("picture-in-picture-2")}Mini reproductor</button>
      <button class="btn" data-act="pick">${ic("file-plus")}Abrir archivo</button>
    </header>
    <div class="player">
      <section class="deck" aria-label="Reproductor">
        <div class="np">
          <div class="platter"><div class="disc"></div>${tonearm()}</div>
          <h2 class="np-title"></h2>
          <p class="np-sub"></p>
          <p class="np-tech"></p>
        </div>
        <div class="scrub" title="Arrastra para moverte · clic para saltar · Ctrl + rueda para acercar">
          <canvas class="wave-main"></canvas>
          <div class="playhead"></div>
          <div class="hover-line" hidden><span></span></div>
        </div>
        <div class="clock"><span class="t-now">0:00</span><span class="t-of">/</span><span class="t-total">0:00</span><span class="t-note"></span></div>
        <div class="transport">
          <button class="tbtn" data-act="shuffle" title="Aleatorio (S)">${ic("shuffle", 18)}</button>
          <button class="tbtn" data-act="prev" title="Anterior (Ctrl ←)">${glyph("prev")}</button>
          <button class="play-btn" data-act="toggle" title="Reproducir o pausar (Espacio)"></button>
          <button class="tbtn" data-act="next" title="Siguiente (Ctrl →)">${glyph("next")}</button>
          <button class="tbtn" data-act="repeat"></button>
        </div>
        <div class="deck-foot">
          <button class="speed" data-act="speed" title="Velocidad ([ y ]; clic derecho para bajar)"></button>
          <canvas class="wave-overview" title="Toda la pista: clic o arrastra para saltar"></canvas>
          <div class="volume"><button class="tbtn sm" data-act="mute" title="Silenciar (M)"></button>
            <input class="range" type="range" min="0" max="1" step="0.01" data-act="volume" aria-label="Volumen"></div>
        </div>
      </section>
      <aside class="queue" aria-label="Cola">
        <div class="queue-head"><h2>En esta carpeta</h2><span class="n"></span></div>
        <div class="queue-list" role="list"></div>
      </aside>
    </div>`;
}

function discHTML(it) {
  if (it.meta?.cover) return html`<img src="${it.cover}" alt="" draggable="false">`;
  return html`<span class="disc-label"><span>${it.ext}</span></span>`;
}

function techLine(it) {
  const m = it.meta;
  const bits = [];
  if (m?.bitrate) bits.push(`${Math.round(m.bitrate / 1000)} kbps`);
  if (m?.sample_rate) bits.push(`${(m.sample_rate / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} kHz`);
  if (m?.channels === 1) bits.push("mono");
  bits.push(fmtSize(it.size));
  return html`<span class="codec">${m?.codec || it.ext}</span><span>${bits.join(" · ")}</span>`;
}

function patchTrack() {
  const it = P.current();
  if (!it || !root.querySelector(".player")) return;
  const m = it.meta;
  const disc = $(".deck .disc:not(.disc-out)", root);
  if (disc.dataset.path !== it.path || disc.dataset.cover !== String(Boolean(m?.cover))) {
    // Otra pista (no la misma con su carátula recién leída): animación de cambio de disco.
    if (disc.dataset.path && disc.dataset.path !== it.path && disc.childElementCount) swapDisc(disc);
    disc.dataset.path = it.path;
    disc.dataset.cover = String(Boolean(m?.cover));
    disc.innerHTML = discHTML(it);
    const img = disc.querySelector("img");
    if (img) {
      img.decode().then(() => img.classList.add("ready"), () => {
        if (disc.dataset.path === it.path && img.isConnected) disc.innerHTML = discHTML({ ...it, meta: null });
      });
    }
  }
  $(".np-title", root).textContent = m?.title || it.stem;
  $(".np-title", root).title = it.name;
  const sub = [m?.artist, m?.album].filter(Boolean).join(" · ");
  $(".np-sub", root).textContent = sub || it.folder;
  $(".np-tech", root).innerHTML = techLine(it);
  const folder = $(".folder-name", root);
  folder.textContent = it.folder;
  folder.title = it.dir;
  const peaks = peaksFor(it.peaks);
  main.set(peaks, P.duration());
  overview.set(peaks, P.duration());
  markCurrent();
}

/** Cambio de pista: el brazo se levanta, el disco que sonaba sale hacia la izquierda y el nuevo entra desde la
 *  cola (a la derecha); al llegar, el brazo vuelve a posarse. Una copia del disco viejo hace la salida. */
function swapDisc(disc) {
  if (REDUCED.matches) return;
  const platter = disc.parentElement;
  for (const old of platter.querySelectorAll(".disc-out")) old.remove();
  const out = disc.cloneNode(true);
  out.classList.add("disc-out");
  out.removeAttribute("data-playing");
  out.style.transform = disc.style.transform;
  platter.append(out);
  const ease = "cubic-bezier(0.55, 0, 0.75, 0.2)";
  out.animate([{ translate: "0 0", scale: "1", opacity: 1 }, { translate: "-78% 0", scale: "0.86", opacity: 0 }], { duration: 380, easing: ease, fill: "forwards" })
    .finished.then(() => out.remove(), () => out.remove());
  disc.animate([{ translate: "62% 0", scale: "0.9", opacity: 0 }, { translate: "0 0", scale: "1", opacity: 1 }],
    { duration: 520, delay: 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" });
  platter.classList.add("swap");
  clearTimeout(platter._swap);
  platter._swap = setTimeout(() => platter.classList.remove("swap"), 640);
}

function patchState() {
  if (!root.querySelector(".player")) return;
  const playing = P.isPlaying();
  $(".play-btn", root).innerHTML = glyphSVG(playing ? "pause" : "play", 26);
  $(".play-btn", root).setAttribute("aria-label", playing ? "Pausar" : "Reproducir");
  $(".disc", root).dataset.playing = String(playing);
  root.querySelector(".player").dataset.status = P.player.status;
  const note = $(".t-note", root);
  note.className = `t-note${P.player.status === "error" ? " err" : ""}`;
  note.textContent = { preparing: "Preparando para reproducir…", loading: "", error: P.player.error }[P.player.status] ?? "";
  const cur = root.querySelector(".q-row[aria-current]");
  if (cur) cur.dataset.playing = String(playing);
}

function patchPrefs() {
  if (!root.querySelector(".player")) return;
  const a = P.player.audio;
  const rep = $('[data-act="repeat"]', root);
  rep.innerHTML = ic(P.player.repeat === "one" ? "repeat-1" : "repeat", 18).__raw;
  rep.setAttribute("aria-pressed", String(P.player.repeat !== "off"));
  rep.title = { off: "Repetir: no (R)", all: "Repetir: toda la carpeta (R)", one: "Repetir: esta pista (R)" }[P.player.repeat];
  $('[data-act="shuffle"]', root).setAttribute("aria-pressed", String(P.player.shuffle));
  const speed = $(".speed", root);
  speed.textContent = `${a.defaultPlaybackRate.toLocaleString("es-ES", { maximumFractionDigits: 2 })}×`;
  speed.setAttribute("aria-pressed", String(a.defaultPlaybackRate !== 1));
  const level = a.muted ? 0 : a.volume;
  $('[data-act="mute"]', root).innerHTML = ic(level === 0 ? "volume-x" : level < 0.5 ? "volume-1" : "volume-2", 17).__raw;
  const range = $('[data-act="volume"]', root);
  range.value = String(level);
  range.style.setProperty("--fill", `${level * 100}%`);
}

function renderQueue() {
  const list = root.querySelector(".queue-list");
  if (!list) return;
  const q = P.player.queue;
  root.querySelector(".queue-head .n").textContent = String(q.length);
  const digits = String(q.length).length;
  list.innerHTML = q.map((it, i) => queueRow(it, i, digits)).join("");
  list.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  patchState();
}

/** Mueve la marca de «suena» sin volver a pintar la lista (puede tener miles de pistas). */
function markCurrent() {
  const list = root.querySelector(".queue-list");
  if (!list) return;
  const row = list.querySelector(`.q-row[data-i="${P.player.index}"]`);
  if (!row) return renderQueue();
  const old = list.querySelector(".q-row[aria-current]");
  if (old !== row) {
    old?.removeAttribute("aria-current");
    old?.removeAttribute("data-playing");
    row.setAttribute("aria-current", "true");
    row.scrollIntoView({ block: "nearest" });
  }
  patchState();
}

function queueRow(it, i, digits) {
  const m = it.meta;
  const isCur = i === P.player.index;
  const n = String(i + 1).padStart(Math.max(2, digits), "0");
  return html`<button class="q-row" role="listitem" data-i="${i}" ${raw(isCur ? 'aria-current="true"' : "")} title="${it.name}">
    <span class="q-n"><span>${n}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></span>
    <span class="q-t"><span class="q-title">${m?.title || it.stem}</span><span class="q-sub">${m?.artist || it.ext.toUpperCase()}</span></span>
    <span class="q-d">${m?.duration ? fmtDuration(m.duration) : ""}</span></button>`;
}

function patchQueueRow(it) {
  const i = P.player.queue.indexOf(it);
  const row = root.querySelector(`.q-row[data-i="${i}"]`);
  if (!row) return;
  const digits = String(P.player.queue.length).length;
  row.outerHTML = queueRow(it, i, digits);
}

/** En cada fotograma: relojes de texto. Solo toca el DOM cuando cambia el segundo. */
function tick(t) {
  const d = P.duration();
  const at = main?.override ?? t;
  // Con el lector de PDF o el visor de fotos delante, el reproductor grande no está en la página
  // (aunque `main` siga vivo): sin esta comprobación, el reloj fallaba y paraba la animación del mini.
  if (!visible || !main || mode !== "audio" || !main.canvas.isConnected) return;
  const nowText = fmtDuration(Math.min(at, d || at));
  const totalText = d ? fmtDuration(d) : "–:––";
  const nowEl = $(".t-now", root);
  const totalEl = $(".t-total", root);
  if (!nowEl || !totalEl) return;
  if (nowText !== shown.now) nowEl.textContent = shown.now = nowText;
  if (totalText !== shown.total) totalEl.textContent = shown.total = totalText;
  if (overview) {
    overview.override = main.override;
    overview.windowSec = main.w / main.pxPerSec;
  }
  // El vinilo gira con el audio, no por su cuenta: su ángulo sale del segundo que suena (una vuelta cada
  // 24 s). Al arrastrar la onda hacia delante o hacia atrás, el disco gira con ella, como un plato de verdad.
  const disc = $(".deck .platter > .disc:not(.disc-out)", root);
  if (disc && !REDUCED.matches) {
    const deg = String(Math.round(((at % DISC_TURN) / DISC_TURN) * 36000) / 100);
    if (disc.dataset.deg !== deg) {
      disc.dataset.deg = deg; // en el propio disco: si se rehace la vista, el nuevo se coloca solo
      disc.style.transform = `rotate(${deg}deg)`;
    }
  }
}
const DISC_TURN = 24; // segundos por vuelta
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

function onPlayer({ type, item }) {
  if (mode !== "audio") return syncMini();
  if (type === "track") {
    if (!root.querySelector(".player")) return render();
    // Un giro de rueda o un arrastre a medias no se aplican a la pista nueva.
    clearTimeout(wheel.timer);
    wheel.target = null;
    drag = null;
    if (main) main.override = null;
    shown = { now: "", total: "" };
    patchTrack();
    patchState();
  } else if (type === "queue") {
    renderQueue();
  } else if (type === "meta") {
    if (item === P.current()) patchTrack();
    else patchQueueRow(item);
  } else if (type === "state") {
    patchState();
  } else if (type === "prefs") {
    patchPrefs();
  }
  syncMini();
}

// Interacción ------------------------------------------------------------------------
function setupScrub() {
  const scrub = $(".scrub", root);
  const hover = $(".hover-line", root);
  const localX = (e) => e.clientX - scrub.getBoundingClientRect().left;

  scrub.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    scrub.setPointerCapture(e.pointerId);
    drag = { x0: e.clientX, t0: P.now(), moved: false };
    main.override = drag.t0;
    scrub.classList.add("dragging");
    hover.hidden = true;
  });
  scrub.addEventListener("pointermove", (e) => {
    if (drag) {
      const dx = e.clientX - drag.x0;
      if (Math.abs(dx) > 3) drag.moved = true;
      const len = main.length;
      main.override = Math.max(0, Math.min(len, drag.t0 - dx / main.pxPerSec));
      kick();
      return;
    }
    const x = localX(e);
    hover.hidden = false;
    hover.style.left = `${x}px`;
    hover.firstElementChild.textContent = fmtDuration(main.timeAt(x, P.now()));
  });
  const end = (e) => {
    if (!drag) return;
    const target = drag.moved ? main.override : main.timeAt(localX(e), drag.t0);
    drag = null;
    scrub.classList.remove("dragging");
    P.seek(target);
    main.override = null;
    kick();
  };
  scrub.addEventListener("pointerup", end);
  scrub.addEventListener("pointercancel", end);
  scrub.addEventListener("pointerleave", () => { hover.hidden = true; });
  scrub.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey) {
      main.pxPerSec = Math.max(6, Math.min(360, main.pxPerSec * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
      kick();
      return;
    }
    // La rueda mueve la cinta: el salto real se hace al parar de girar.
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheel.target = Math.max(0, Math.min(main.length, (wheel.target ?? P.now()) + (d * 0.6) / main.pxPerSec));
    main.override = wheel.target;
    clearTimeout(wheel.timer);
    wheel.timer = setTimeout(() => {
      P.seek(wheel.target);
      wheel.target = null;
      main.override = null;
      kick();
    }, 220);
    kick();
  }, { passive: false });
}

function setupOverview() {
  const canvas = $(".wave-overview", root);
  let active = false;
  const at = (e) => overview.timeAt(e.clientX - canvas.getBoundingClientRect().left, 0);
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    active = true;
    canvas.setPointerCapture(e.pointerId);
    main.override = at(e);
    kick();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!active) return;
    main.override = at(e);
    kick();
  });
  const end = (e) => {
    if (!active) return;
    active = false;
    P.seek(at(e));
    main.override = null;
    kick();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
}

function onClick(e) {
  const btn = e.target.closest("[data-act], .q-row");
  if (!btn) return;
  if (btn.classList.contains("q-row")) return P.playIndex(Number(btn.dataset.i));
  const it = P.current();
  switch (btn.dataset.act) {
    case "pick": return pick();
    case "recent": return openPaths([btn.dataset.path]);
    case "toggle": return P.toggle();
    case "prev": return P.prev();
    case "next": return P.next();
    case "repeat": return P.cycleRepeat();
    case "shuffle": return P.toggleShuffle();
    case "speed": return P.cycleRate(1);
    case "mute": return P.toggleMute();
    case "reveal": return it && reveal(it.path);
    case "convert": return it && emit("convert-files", { paths: [it.path] });
    case "float": return popOut("audio");
    case "dock": return api.win_send(floats.get(btn.dataset.kind), "dock-request");
    case "float-close": return api.float_close(floats.get(btn.dataset.kind));
  }
}

function onInput(e) {
  if (e.target.dataset.act === "volume") P.setVolume(Number(e.target.value));
}

// El botón de velocidad baja con el botón derecho.
document.addEventListener("contextmenu", (e) => {
  if (e.target.closest?.(".speed")) {
    e.preventDefault();
    P.cycleRate(-1);
  }
});

// Que los botones del reproductor no se queden con el foco al pulsarlos con el ratón:
// así Espacio sigue siendo reproducir/pausar y no «volver a pulsar el último botón».
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest?.(".transport button, .deck-foot button, .q-row, .mini button")) e.preventDefault();
});

export function onKey(e) {
  if (mode === "pdf") return PV?.key(e) ?? false;
  if (mode === "video") return VV.key(e);
  if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.tagName !== "INPUT") {
    if (mode === "image" && IV.isOpen()) return popOut("image"), true;
    if (mode === "audio" && P.current()) return popOut("audio"), true;
  }
  if (mode === "image") return IV.key(e);
  if (!P.current()) return false;
  const tag = e.target.tagName;
  if ((tag === "INPUT" && e.key !== " ") || tag === "TEXTAREA" || tag === "SELECT") return false;
  if (tag === "BUTTON" && (e.key === " " || e.key === "Enter")) return false;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const a = P.player.audio;
  switch (key) {
    case " ": case "k": P.toggle(); return true;
    case "ArrowLeft": mod ? P.prev() : P.skip(e.shiftKey ? -30 : -5); return true;
    case "ArrowRight": mod ? P.next() : P.skip(e.shiftKey ? 30 : 5); return true;
    case "j": P.skip(-10); return true;
    case "l": P.skip(10); return true;
    case "ArrowUp": P.setVolume((a.muted ? 0 : a.volume) + 0.05); return true;
    case "ArrowDown": P.setVolume((a.muted ? 0 : a.volume) - 0.05); return true;
    case "m": P.toggleMute(); return true;
    case "r": if (mod) return false; P.cycleRepeat(); return true;
    case "s": if (mod) return false; P.toggleShuffle(); return true;
    case "[": P.setRate(a.defaultPlaybackRate - 0.05); return true;
    case "]": P.setRate(a.defaultPlaybackRate + 0.05); return true;
    case "\\": P.setRate(1); return true;
    case "Home": P.seek(0); return true;
    case "End": P.seek(P.duration()); return true;
  }
  if (!mod && /^[0-9]$/.test(key)) {
    P.seek((Number(key) / 10) * P.duration());
    return true;
  }
  return false;
}

// Mini reproductor del panel lateral ------------------------------------------------
let miniShown = { title: "", sub: "", playing: null };

function mountMini() {
  const box = document.getElementById("mini");
  // Más curva que la grande: en 26 px los pasajes suaves se quedarían en una línea y no se vería avanzar.
  mini = new Wave($(".mini-wave", box), { mode: "scroll", pxPerSec: 22, bar: 2, gap: 1, curve: 0.55 });
  box.addEventListener("click", (e) => {
    const act = e.target.closest("[data-mini]")?.dataset.mini;
    if (act === "toggle") P.toggle();
    else if (act === "float") popOut("audio");
    else if (act === "show") {
      if (mode !== "audio") {
        mode = "audio";
        render();
      }
      emit("show-view", "open");
      syncMini();
    }
  });
  // Igual que la cinta grande: arrastrar mueve la onda (y suelta ahí); un clic sin mover salta a ese punto.
  const canvas = $(".mini-wave", box);
  let hold = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    hold = { x0: e.clientX, t0: P.now(), moved: false };
    mini.override = hold.t0;
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!hold) return;
    const dx = e.clientX - hold.x0;
    if (Math.abs(dx) > 3) hold.moved = true;
    mini.override = Math.max(0, Math.min(mini.length, hold.t0 - dx / mini.pxPerSec));
    kick();
  });
  const release = (e) => {
    if (!hold) return;
    const target = hold.moved ? mini.override : mini.timeAt(e.clientX - canvas.getBoundingClientRect().left, hold.t0);
    hold = null;
    canvas.classList.remove("dragging");
    P.seek(target);
    mini.override = null;
    kick();
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
}

function syncMini() {
  const box = document.getElementById("mini");
  const it = P.current();
  box.hidden = !it || (visible && mode === "audio");
  if (!it) return;
  const m = it.meta;
  const title = m?.title || it.stem;
  const sub = m?.artist || it.folder;
  if (title !== miniShown.title) $(".mini-title", box).textContent = miniShown.title = title;
  if (sub !== miniShown.sub) $(".mini-sub", box).textContent = miniShown.sub = sub;
  const playing = P.isPlaying();
  if (playing !== miniShown.playing) {
    miniShown.playing = playing;
    const btn = $(".mini-play", box);
    btn.innerHTML = glyphSVG(playing ? "pause" : "play", 14);
    btn.setAttribute("aria-label", playing ? "Pausar" : "Reproducir");
  }
  mini.set(peaksFor(it.peaks), P.duration());
  kick();
}

// Ventanas aparte ----------------------------------------------------------------------------
// El reproductor, un vídeo, las fotos o un PDF pueden salir a una ventanita propia (ui/float.html) y volver.
// Audio y vídeo no se cortan: la ventana que recibe prepara la pista en pausa en el mismo segundo y avisa
// (handoff-ready); la que lo tenía lo suelta y le dice el segundo exacto y si sonaba (handoff-go).
const floats = new Map(); // tipo -> fid de su ventana
const FLOAT_LABEL = { audio: "El reproductor está en una ventana aparte", video: "El vídeo está en una ventana aparte", image: "Las fotos están en una ventana aparte", pdf: "El PDF está en una ventana aparte" };

function floatsHTML() {
  if (!floats.size) return "";
  return html`<div class="fl-here">${raw([...floats.keys()].map((kind) => html`<div class="fl-here-row">
    ${ic("picture-in-picture-2", 18)}<span>${FLOAT_LABEL[kind]}</span><span class="spacer"></span>
    <button class="btn sm" data-act="dock" data-kind="${kind}">${ic("square-arrow-down-left", 15)}Traer aquí</button>
    <button class="btn sm ghost" data-act="float-close" data-kind="${kind}">Cerrar</button></div>`).join(""))}</div>`;
}

let flyTimer = 0;
/** La vista se encoge hacia la esquina donde aparece la ventanita (y se queda así hasta el traspaso). */
function flyAway() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !root.firstElementChild) return;
  root.animate([
    { transform: "none", opacity: 1, borderRadius: "0px" },
    { transform: "translate(28%, 30%) scale(0.32)", opacity: 0, borderRadius: "18px" },
  ], { duration: 340, easing: "cubic-bezier(0.55, 0, 0.75, 0.2)", fill: "forwards" });
  clearTimeout(flyTimer);
  flyTimer = setTimeout(() => { for (const a of root.getAnimations()) a.cancel(); }, 8000); // si la ventana no llega
}

function flyIn() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  root.animate([{ opacity: 0, transform: "scale(0.985)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
}

export async function popOut(kind) {
  if (floats.has(kind)) {
    // Ya hay una ventana aparte de este tipo: una foto nueva va a esa ventana (antes solo parpadeaba y había
    // que cerrarla para sacar otra), y la ventana se trae delante.
    const fid = floats.get(kind);
    const path = kind === "image" && IV.isOpen() ? IV.current()?.path : null;
    if (path && (await api.win_send(fid, "float-open-paths", { paths: [path] }))) {
      IV.close();
      mode = "audio";
      render();
    }
    if (await api.float_front(fid)) return api.win_send(fid, "float-focus");
    floats.delete(kind); // ya no existe (se cerró sin avisar): se abre una nueva
  }
  let state;
  if (kind === "audio" && P.current()) state = P.snapshot();
  else if (kind === "video" && VV.isOpen()) state = VV.snapshot();
  else if (kind === "image" && IV.isOpen()) state = IV.snapshot();
  else if (kind === "pdf" && PV?.isOpen()) {
    const path = await PV.release(); // se guarda y se cierra aquí antes de abrirlo allí
    state = path ? { paths: [path] } : null;
  }
  if (!state) return;
  const size = kind === "video" ? videoFloatSize() : null;
  flyAway();
  const res = await api.float_open(kind, { ...state, from: "main" }, size?.w ?? 0, size?.h ?? 0);
  if (!res.ok) {
    for (const a of root.getAnimations()) a.cancel();
    toast(res.error, { error: true });
    if (kind === "pdf") openPaths(state.paths);
    return;
  }
  floats.set(kind, res.fid);
  // Servidor de desarrollo: la «ventana» es una ventana emergente del navegador.
  if (res.url) window.open(res.url, res.fid, `popup,width=${size?.w ?? 420},height=${size?.h ?? 200}`);
  if (kind === "image") {
    IV.close();
    mode = "audio";
    render();
    flyIn();
  } else if (kind === "pdf") {
    render();
    flyIn();
  }
}

/** Ventana del vídeo con su proporción: 520 de ancho (o 300 de alto si es vertical). */
function videoFloatSize() {
  const { w, h } = VV.size();
  if (!w || !h) return null;
  return w >= h ? { w: 520, h: Math.round((520 * h) / w) } : { w: Math.round((420 * w) / h), h: 420 };
}

/** La ventanita ya tiene la pista preparada: aquí se suelta y se le dice el segundo exacto. */
function onHandoffReady({ fid, kind, path }) {
  if (floats.get(kind) !== fid) return;
  clearTimeout(flyTimer);
  const here = kind === "audio" ? P.current()?.path : VV.current()?.path;
  if (path && here && path !== here) {
    // Mientras se abría la ventana, aquí se puso otra cosa: se queda aquí y la ventanita sobra.
    for (const a of root.getAnimations()) a.cancel();
    api.float_close(fid);
    return;
  }
  let go = { time: 0, playing: false, rate: 1 };
  if (kind === "audio") {
    go = { time: P.now(), playing: P.isPlaying(), rate: P.player.audio.defaultPlaybackRate };
    P.release();
  } else if (kind === "video") {
    const snap = VV.snapshot();
    go = { time: snap.time, playing: snap.playing, rate: snap.rate };
    VV.release();
    if (mode === "video") mode = "audio";
  }
  api.win_send(fid, "handoff-go", go);
  render();
  flyIn();
  syncMini();
}

/** Vuelve de una ventana aparte: se prepara aquí en pausa y se avisa a la ventanita para que suelte. */
async function onDock({ fid, kind, state }) {
  if (floats.get(kind) === fid) floats.delete(kind); // desde ya, lo de ese tipo se abre aquí
  emit("show-view", "open");
  if (mode === "video" && kind !== "video") VV.hide();
  if (kind === "audio") {
    mode = "audio";
    P.load(state.items, state.index, { autoplay: false });
    if (state.rate) P.setRate(state.rate);
    render();
    await P.whenReady();
    P.seek(state.time);
    api.win_send(fid, "handoff-ready", { fid: "main", kind });
  } else if (kind === "video") {
    mode = "video";
    VV.open(state.items, state.index, { time: state.time, autoplay: false });
    render();
    await VV.whenReady();
    api.win_send(fid, "handoff-ready", { fid: "main", kind });
  } else if (kind === "image") {
    mode = "image";
    IV.open(state.items, state.index);
    render();
    api.float_close(fid);
  } else if (kind === "pdf") {
    await openPaths(state.paths);
    api.float_close(fid);
  }
  flyIn();
  syncMini();
}

/** La ventanita ya ha soltado la pista: sigue aquí en el segundo exacto. */
function onHandoffGo({ kind, time, playing, rate }) {
  if (kind === "audio") {
    if (rate) P.setRate(rate);
    P.seek(time);
    if (playing) P.play();
  } else if (kind === "video") {
    VV.resumeAt(time, playing, rate);
  }
}

