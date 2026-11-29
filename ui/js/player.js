// Lo que suena: un único <audio> para toda la app, la cola (la carpeta del archivo abierto),
// repetición, aleatorio, volumen y velocidad. Avisa a la interfaz con emit("player", {type}):
//   track  ha cambiado la pista · state  play, pausa, cargando o error · meta  llegan etiquetas
//   queue  ha cambiado la cola · prefs  volumen, velocidad o modos
import { api, emit } from "./api.js";
import { saveSettings, state } from "./state.js";
import { limiter } from "./util.js";
import { kick, keepPeaks, peaksFor, setClock } from "./wave.js";

// Formatos que WebView2 no reproduce: se pide directamente una copia en FLAC.
const NEEDS_COPY = new Set(["wma", "aiff", "aif", "alac"]);
export const RATES = [1, 1.25, 1.5, 2, 0.75];

const audio = new Audio();
audio.preload = "auto";
audio.preservesPitch = true;

export const player = {
  audio,
  queue: [],
  index: -1,
  repeat: "off", // off · all · one
  shuffle: false,
  order: [], // orden aleatorio de la cola
  status: "idle", // idle · loading · preparing · error
  error: "",
};

export const current = () => player.queue[player.index] ?? null;
export const isPlaying = () => !audio.paused && !audio.ended;
const tell = (type, extra) => emit("player", { type, ...extra });
const metaQueue = limiter(3);
let gen = 0; // sube con cada pista que se pone: las respuestas de una pista anterior se descartan
let metaGen = 0; // sube con cada cola: los metadatos pendientes de la anterior ya no se piden

// Reloj suave: currentTime puede avanzar a saltos; entre saltos se extrapola.
let lastCT = 0;
let lastStamp = 0;
export function now() {
  const ct = audio.currentTime;
  const t = performance.now();
  if (audio.paused || audio.seeking || ct !== lastCT) {
    lastCT = ct;
    lastStamp = t;
    return ct;
  }
  return Math.min(ct + ((t - lastStamp) / 1000) * audio.playbackRate, audio.duration || ct);
}

export const duration = () => (Number.isFinite(audio.duration) ? audio.duration : current()?.meta?.duration || 0);

export function setup() {
  const p = { volume: 0.9, muted: false, repeat: "off", shuffle: false, rate: 1, ...(state.settings.player ?? {}) };
  audio.volume = p.volume;
  audio.muted = p.muted;
  audio.defaultPlaybackRate = audio.playbackRate = p.rate;
  player.repeat = p.repeat;
  player.shuffle = p.shuffle;
  setClock(now, isPlaying);

  for (const type of ["play", "pause", "playing"]) audio.addEventListener(type, () => { player.status = "idle"; changed(); });
  audio.addEventListener("playing", () => api.mark(`suena ${current()?.name ?? ""}`));
  audio.addEventListener("waiting", () => { player.status = "loading"; changed(); });
  audio.addEventListener("loadedmetadata", () => { tell("track"); kick(); });
  audio.addEventListener("seeked", kick);
  audio.addEventListener("ended", onEnded);
  audio.addEventListener("error", onError);
  audio.addEventListener("ratechange", () => tell("prefs"));
  audio.addEventListener("volumechange", () => tell("prefs"));

  const session = navigator.mediaSession;
  if (session) {
    const handlers = {
      play: () => play(), pause: () => audio.pause(), previoustrack: () => prev(), nexttrack: () => next(),
      seekbackward: () => skip(-10), seekforward: () => skip(10), seekto: (d) => seek(d.seekTime),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { session.setActionHandler(action, fn); } catch { /* acción no admitida */ }
    }
  }
}

function changed() {
  if (navigator.mediaSession) navigator.mediaSession.playbackState = audio.paused ? "paused" : "playing";
  tell("state");
  kick();
}

// Cola -------------------------------------------------------------------------------
/** Carga una cola nueva. Si la pista que suena sigue en ella, no se corta. */
export function load(items, start = 0, { autoplay = true } = {}) {
  const playing = current();
  const keep = playing && items[start]?.path === playing.path;
  const known = new Map(player.queue.map((it) => [it.path, it]));
  player.queue = items.map((it) => ({ ...it, meta: known.get(it.path)?.meta ?? null, playSrc: known.get(it.path)?.playSrc }));
  reshuffle(start);
  if (keep) {
    player.index = start;
    tell("queue");
    tell("track");
  } else {
    tell("queue");
    playIndex(start, { autoplay });
  }
  const mine = ++metaGen;
  // Datos de toda la cola (título, duración), salvo lo que está solo en la nube: leerlo lo descargaría.
  for (const it of player.queue) if (!it.cloud) metaQueue(async () => (mine === metaGen ? ensureMeta(it) : null));
}

export async function ensureMeta(it) {
  if (!it || it.meta) return it?.meta;
  it.meta = await api.media_meta(it.path);
  tell("meta", { item: it });
  if (it === current()) updateSession();
  return it.meta;
}

export function playIndex(i, { autoplay = true } = {}) {
  const it = player.queue[i];
  if (!it) return;
  player.index = i;
  player.error = "";
  player.status = "loading";
  gen++;
  const n = peekNext();
  // Las formas de onda a medio calcular de pistas que ya no interesan se cancelan.
  keepPeaks([it.peaks, n != null ? player.queue[n].peaks : null]);
  peaksFor(it.peaks);
  if (!it.playSrc && NEEDS_COPY.has(it.ext)) {
    prepare(autoplay);
  } else {
    audio.src = it.playSrc ?? it.src;
    audio.playbackRate = audio.defaultPlaybackRate;
    if (autoplay) play();
  }
  ensureMeta(it).then(() => {
    // Con la pista ya en marcha, se adelanta la forma de onda de la siguiente.
    const n = peekNext();
    if (n != null && n !== i && !player.queue[n].cloud) peaksFor(player.queue[n].peaks);
  });
  tell("track");
  updateSession();
  kick();
}

async function prepare(autoplay) {
  const mine = gen;
  const path = current().path;
  player.status = "preparing";
  audio.removeAttribute("src");
  audio.load();
  tell("state");
  const res = await api.media_playable(path);
  // Si mientras tanto se ha puesto otra pista (aunque luego se vuelva a esta), no se toca nada.
  const it = current();
  if (mine !== gen || it?.path !== path) return;
  if (!res.ok) {
    player.status = "error";
    player.error = res.error;
    tell("state");
    return;
  }
  it.playSrc = res.src;
  player.status = "loading";
  audio.src = res.src;
  audio.playbackRate = audio.defaultPlaybackRate;
  if (autoplay) play();
  tell("state");
}

function onError() {
  const it = current();
  if (!it || !audio.getAttribute("src")) return;
  const code = audio.error?.code;
  // 3: no se puede decodificar · 4: formato no admitido (p. ej. ALAC dentro de un M4A)
  if (!it.playSrc && (code === 3 || code === 4)) {
    prepare(true);
    return;
  }
  player.status = "error";
  player.error = "No se puede reproducir este archivo.";
  tell("state");
}

export function play() {
  if (!current()) return;
  if (audio.ended) audio.currentTime = 0;
  audio.play().catch(() => changed());
}

export function toggle() {
  if (!current()) return;
  if (audio.paused) play();
  else audio.pause();
}

export function seek(t) {
  const d = duration();
  if (!current() || !d) return;
  audio.currentTime = Math.max(0, Math.min(d - 0.05, t));
  lastCT = audio.currentTime;
  lastStamp = performance.now();
  kick();
}

export const skip = (s) => seek(now() + s);

function reshuffle(start) {
  const rest = player.queue.map((_, i) => i).filter((i) => i !== start);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  player.order = [start, ...rest];
}

function step(dir, wrap) {
  const n = player.queue.length;
  if (!n) return null;
  if (player.shuffle) {
    const pos = player.order.indexOf(player.index) + dir;
    if (pos >= 0 && pos < n) return player.order[pos];
    return wrap ? player.order[(pos + n) % n] : null;
  }
  const i = player.index + dir;
  if (i >= 0 && i < n) return i;
  return wrap ? (i + n) % n : null;
}

const peekNext = () => step(1, player.repeat === "all");

export function next() {
  const i = step(1, true);
  if (i != null) playIndex(i, { autoplay: true });
}

export function prev() {
  if (now() > 3) return seek(0);
  const i = step(-1, true);
  if (i != null) playIndex(i, { autoplay: true });
}

function onEnded() {
  if (player.repeat === "one") {
    audio.currentTime = 0;
    play();
    return;
  }
  const i = peekNext();
  if (i == null) return changed();
  playIndex(i, { autoplay: true });
}

// Preferencias ---------------------------------------------------------------------
let saveTimer = 0;
function savePrefs() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveSettings({
    player: { volume: audio.volume, muted: audio.muted, repeat: player.repeat, shuffle: player.shuffle, rate: audio.defaultPlaybackRate },
  }), 600);
  tell("prefs");
}

export function setVolume(v) {
  audio.volume = Math.max(0, Math.min(1, v));
  audio.muted = audio.volume === 0;
  savePrefs();
}

export function toggleMute() {
  if (audio.muted && audio.volume === 0) audio.volume = 0.5;
  audio.muted = !audio.muted;
  savePrefs();
}

export function setRate(r) {
  const rate = Math.round(Math.max(0.5, Math.min(2, r)) * 100) / 100;
  audio.defaultPlaybackRate = audio.playbackRate = rate;
  savePrefs();
}

export function cycleRate(dir = 1) {
  const i = RATES.indexOf(audio.defaultPlaybackRate);
  setRate(RATES[(i + dir + RATES.length) % RATES.length] ?? 1);
}

export function cycleRepeat() {
  player.repeat = { off: "all", all: "one", one: "off" }[player.repeat];
  savePrefs();
}

export function toggleShuffle() {
  player.shuffle = !player.shuffle;
  reshuffle(player.index);
  savePrefs();
}

// Panel multimedia de Windows ---------------------------------------------------------
function updateSession() {
  const it = current();
  if (!navigator.mediaSession || !it) return;
  const m = it.meta ?? {};
  navigator.mediaSession.metadata = new MediaMetadata({
    title: m.title || it.stem,
    artist: m.artist || "",
    album: m.album || it.folder,
    artwork: m.cover ? [{ src: it.cover }] : [],
  });
}

// Traspaso a otra ventana (mini reproductor aparte) ------------------------------------------
/** Lo que otra ventana necesita para seguir exactamente donde va esta. */
export function snapshot() {
  return {
    items: player.queue.map((it) => ({ ...it })), index: player.index, time: now(), playing: isPlaying(),
    rate: audio.defaultPlaybackRate, wall: Date.now(),
  };
}

/** La música sigue en otra ventana: aquí se para y se vacía la cola (el panel lateral se esconde). */
export function release() {
  gen++;
  metaGen++;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  player.queue = [];
  player.index = -1;
  player.status = "idle";
  if (navigator.mediaSession) navigator.mediaSession.metadata = null;
  tell("queue");
  tell("track");
  changed();
}

/** Se resuelve cuando el audio ya puede sonar (para el traspaso entre ventanas). */
export function whenReady() {
  if (audio.readyState >= 3) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      audio.removeEventListener("canplay", done);
      audio.removeEventListener("error", done);
      resolve();
    };
    audio.addEventListener("canplay", done);
    audio.addEventListener("error", done);
    setTimeout(done, 10000); // si la pista necesita copia (WMA, ALAC) o falla, el traspaso sigue igual
  });
}
