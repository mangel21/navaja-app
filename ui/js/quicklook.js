// Vista rápida del explorador (Espacio), como Quick Look de macOS: una hoja grande sobre la
// ventana con el archivo del cursor, o (opción `dock`) un panel a la derecha de la lista que sigue
// al cursor mientras uno se mueve con las flechas. Solo carga el actual; si el usuario pasa a otro antes de que
// llegue, lo que llegue tarde se tira (contador de secuencia). El teclado lo gestiona el explorador,
// que reenvía su keydown a quickLookKey() mientras está abierta.
import { api } from "./api.js";
import { esc, fmtDuration, fmtSize, html, ic, raw, tonearm } from "./util.js";

const KINDS = {
  dir: ["folder", "Carpeta"],
  image: ["image", "Imagen"],
  audio: ["music", "Audio"],
  video: ["film", "Vídeo"],
  pdf: ["file-text", "PDF"],
  doc: ["file-text", "Documento"],
  slides: ["presentation", "Presentación"],
  sheet: ["file-spreadsheet", "Hoja de cálculo"],
  text: ["file-text", "Texto"],
  code: ["file-code", "Código"],
  archive: ["archive", "Comprimido"],
  model3d: ["box", "Modelo 3D"],
  app: ["app-window", "Aplicación"],
  font: ["type", "Fuente"],
  link: ["file-symlink", "Acceso directo"],
  file: ["file", "Archivo"],
};
// Lo que WebView2 pinta tal cual; el resto (HEIC, TIFF, PSD…) va por la miniatura del servidor.
const WEB_IMG = new Set(["jpg", "jpeg", "jfif", "pjpeg", "pjp", "png", "apng", "webp", "gif", "avif", "bmp", "svg", "ico"]);
const ALPHA = new Set(["png", "apng", "webp", "gif", "avif", "ico", "svg", "tif", "tiff", "psd", "tga", "heic", "heif"]);
const IMG_EXT = new Set([...WEB_IMG, "tif", "tiff", "heic", "heif", "psd", "tga", "dng", "cr2", "nef", "arw", "raw"]);
const WEB_VIDEO = new Set(["mp4", "m4v", "mov", "webm", "mkv", "ogv"]);
const WEB_AUDIO = new Set(["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus"]);
const DELIM = new Set(["csv", "tsv", "tab"]);
const TEXT_EXT = new Set([
  "txt", "text", "log", "md", "markdown", "rst", "json", "jsonl", "ndjson", "geojson", "xml", "yml", "yaml", "toml", "ini", "cfg",
  "conf", "env", "properties", "gitignore", "gitattributes", "editorconfig", "srt", "vtt", "ass", "nfo", "diz", "lrc", "m3u", "m3u8",
  "cue", "py", "pyw", "js", "mjs", "cjs", "ts", "tsx", "jsx", "html", "htm", "css", "scss", "less", "c", "h", "cpp", "hpp", "cc",
  "cs", "java", "kt", "rs", "go", "rb", "php", "lua", "pl", "r", "swift", "tex", "bib", "sty", "cls", "sh", "bash", "zsh", "ps1",
  "psm1", "bat", "cmd", "sql", "ino", "v", "sv", "vhd", "vhdl", "m", "asm", "s", "make", "mk", "cmake", "dockerfile", "gradle",
  "vue", "svelte", "csproj", "sln", "reg", "url", "desktop", "plist", "gcode", "nc",
]);
const MAX_ROWS = 300;
const MAX_COLS = 60;
const MAX_CELLS = 20000; // tope de celdas en la tabla: un CSV raro (miles de comas) no puede bloquear la interfaz
const MAX_CELL = 400; // caracteres por celda
const DIR_ROWS = 60;
const PEEK = 262144;

const dateFmt = new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const nf = new Intl.NumberFormat("es-ES");
const extOf = (name) => (String(name).includes(".") ? String(name).split(".").pop().toLowerCase() : "");
const fmtDate = (t) => {
  if (!t) return "";
  const ms = t > 1e12 ? t : t * 1000;
  return dateFmt.format(new Date(ms));
};

let S = null; // estado mientras está abierta
let SEQ = 0; // nunca se reinicia: una respuesta de una apertura anterior no puede colarse en la nueva
const HEVC_OK = (() => {
  try { return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"'); } catch { return false; }
})();

export const isQuickLookOpen = () => S !== null;
export const isQuickLookDocked = () => Boolean(S?.dock);

/** En el panel: pasa al elemento `i` (el cursor del explorador se ha movido). Con las flechas pulsadas
 *  llegan decenas por segundo: solo se carga el último, tras una pausa corta. */
export function followQuickLook(i) {
  if (!S || i < 0 || i >= S.items.length) return;
  clearTimeout(S.follow);
  if (i === S.index) return;
  S.follow = setTimeout(() => { if (S && i < S.items.length && i !== S.index) show(i); }, 90);
}

/** En el panel, sin nada que enseñar (carpeta vacía, filtro sin resultados): para lo que sonara y lo dice. */
export function clearQuickLook(text) {
  if (!S) return;
  clearTimeout(S.follow);
  S.seq = ++SEQ;
  disposeItem(S);
  S.index = -1;
  S.body.className = "ql-body";
  S.body.replaceChildren(el(html`<p class="ql-msg">${text}</p>`));
  S.root.querySelector(".ql-name").textContent = "";
  S.root.querySelector(".ql-ext").hidden = true;
  S.root.querySelector(".ql-path").textContent = "";
  info("");
}

export function openQuickLook({ items, index = 0, thumbBase = "", onIndex, onOpen, onClose, dock = null } = {}) {
  if (!items?.length) return;
  if (S && S.dock !== dock) closeQuickLook();
  if (S) {
    clearTimeout(S.follow);
    Object.assign(S, { items, thumbBase, onIndex, onOpen, onClose });
    S.index = -1;
    show(Math.max(0, Math.min(items.length - 1, index)));
    return;
  }
  const root = document.createElement("div");
  root.className = dock ? "ql docked" : "ql";
  root.innerHTML = html`<div class="ql-sheet" role="${dock ? "region" : "dialog"}" aria-modal="false" aria-label="Vista rápida">
      <header class="ql-head">
        <span class="ql-ico"></span>
        <div class="ql-title"><span class="ql-name"></span><span class="ql-ext" hidden></span><span class="ql-meta"></span></div>
        <span class="ql-pos"></span>
        <button class="ql-nb" data-ql="prev" title="Anterior (←)" aria-label="Anterior">${ic("chevron-left", 16)}</button>
        <button class="ql-nb" data-ql="next" title="Siguiente (→)" aria-label="Siguiente">${ic("chevron-right", 16)}</button>
        <span class="ql-sep"></span>
        <button class="btn sm" data-ql="open" title="Abrir (Intro)">${ic("external-link", 14)}Abrir</button>
        <button class="btn sm ghost icon-only" data-ql="close" title="Cerrar (Espacio o Esc)" aria-label="Cerrar">${ic("x", 16)}</button>
      </header>
      <div class="ql-body"></div>
      <footer class="ql-foot"><span class="ql-path"></span><span class="ql-info"></span></footer>
    </div>`;
  S = {
    root, items, index: -1, thumbBase, onIndex, onOpen, onClose,
    seq: 0, item: [], fit: null, dock, follow: 0, fetch: new Set(), // fetch: los de la nube que se pidió bajar
    sheet: root.firstElementChild,
    body: root.querySelector(".ql-body"),
    focus: document.activeElement, // al cerrar vuelve aquí (la lista del explorador)
  };
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("click", onClick);
  root.addEventListener("dblclick", onDouble);
  S.ro = new ResizeObserver(() => S?.fit?.());
  S.ro.observe(S.body);
  (dock ?? document.body).append(root);
  show(Math.max(0, Math.min(items.length - 1, index)));
}

export function closeQuickLook() {
  if (!S) return;
  const s = S;
  S = null;
  s.seq = ++SEQ;
  clearTimeout(s.follow);
  disposeItem(s);
  s.ro.disconnect();
  s.root.removeEventListener("pointerdown", onDown);
  s.root.removeEventListener("click", onClick);
  s.root.removeEventListener("dblclick", onDouble);
  // Si el foco se quedó en la hoja (un clic en un botón o en el texto), vuelve al explorador.
  const active = document.activeElement;
  if ((!active || active === document.body || s.root.contains(active)) && s.focus?.isConnected) s.focus.focus({ preventScroll: true });
  // Se va al instante (como Quick Look al pulsar Espacio): sin temporizadores que dejen restos.
  s.root.replaceChildren();
  s.root.remove();
  s.onClose?.();
}

export function quickLookKey(e) {
  if (!S) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  // En el panel, el teclado es del explorador (flechas, Intro…); aquí solo se cierra.
  if (S.dock) {
    if (e.key !== " " && e.key !== "Escape") return false;
    closeQuickLook();
    return true;
  }
  switch (e.key) {
    case " ":
    case "Escape":
      closeQuickLook();
      return true;
    case "ArrowLeft":
    case "ArrowUp":
      step(-1);
      return true;
    case "ArrowRight":
    case "ArrowDown":
      step(1);
      return true;
    case "Enter":
      openCurrent();
      return true;
    case "PageDown":
    case "PageUp":
    case "Home":
    case "End": {
      const sc = S.body.querySelector(".ql-scroll");
      if (!sc) return e.key.startsWith("Page");
      const page = sc.clientHeight * 0.9;
      if (e.key === "PageDown") sc.scrollTop += page;
      else if (e.key === "PageUp") sc.scrollTop -= page;
      else sc.scrollTop = e.key === "Home" ? 0 : sc.scrollHeight;
      return true;
    }
    default:
      return false;
  }
}

// Navegación y eventos -------------------------------------------------------------------------
function step(d) {
  const i = S.index + d;
  if (i < 0 || i >= S.items.length) return;
  show(i);
  S?.onIndex?.(i);
}

function openCurrent() {
  const it = S?.items[S.index];
  if (it) S.onOpen?.(it);
}

function onDown(e) {
  // Clic fuera de la hoja: cierra (en pointerdown, como un menú, para no esperar al soltar).
  if (e.button === 0 && e.target === S?.root && !S.dock) {
    e.preventDefault();
    closeQuickLook();
  }
}

function onClick(e) {
  const b = e.target.closest("[data-ql]");
  if (!b || !S) return;
  switch (b.dataset.ql) {
    case "fetch": {
      const it = S.items[S.index];
      if (!it) return;
      S.fetch.add(it.path);
      const i = S.index;
      S.index = -1;
      return show(i);
    }
    case "prev": return step(-1);
    case "next": return step(1);
    case "open": return openCurrent();
    case "close": return closeQuickLook();
  }
}

function onDouble(e) {
  // Doble clic en una fila de la carpeta, o en la imagen o la página: abre.
  if (!S || e.target.closest("button, audio, video, .ql-text, .ql-table")) return;
  if (e.target.closest(".ql-body")) openCurrent();
}

// Pintado ----------------------------------------------------------------------------------------
function kindOf(it) {
  if (it.isDir || it.kind === "dir") return "dir";
  return KINDS[it.kind] ? it.kind : "file";
}

function modeOf(it) {
  const kind = kindOf(it);
  const ext = extOf(it.name);
  if (kind === "dir") return "dir";
  if (kind === "image" || (kind === "file" && IMG_EXT.has(ext))) return "image";
  if (kind === "audio") return "audio";
  if (kind === "video") return "video";
  if (kind === "pdf" || ext === "pdf") return "pdf";
  if (DELIM.has(ext)) return "table";
  if (kind === "text" || kind === "code" || TEXT_EXT.has(ext)) return "text";
  if (kind === "model3d") return "model";
  return "other";
}

const thumb = (path, size) => `${S.thumbBase}/thumb/x?p=${encodeURIComponent(path)}&s=${size}${S.fetch.has(path) ? "&cloud=1" : ""}`;
const live = (token) => S !== null && token === S.seq;
const safe = (p) => Promise.resolve(p).then((r) => r, () => null);

function disposeItem(s = S) {
  if (!s) return;
  for (const fn of s.item.splice(0)) {
    try { fn(); } catch { /* nada que hacer */ }
  }
  s.fit = null;
}

function show(i) {
  const s = S;
  s.index = i;
  const it = s.items[i];
  const token = ++SEQ;
  s.seq = token;
  disposeItem(s);
  head(it);
  s.body.replaceChildren();
  s.body.className = "ql-body loading";
  s.body.dataset.mode = modeOf(it);
  info("");
  // Solo en la nube: verlo lo descarga entero. Se pregunta en vez de bajarlo al pasar por encima.
  const render = it.cloud && !it.isDir && !s.fetch.has(it.path) ? cloudCard : RENDER[modeOf(it)] ?? other;
  Promise.resolve()
    .then(() => render(it, token))
    .catch((err) => {
      if (live(token)) other(it, token, `No se puede previsualizar: ${err?.message ?? err}`);
    })
    .finally(() => {
      if (live(token)) s.body.classList.remove("loading");
    });
}

function head(it) {
  const { root } = S;
  const kind = kindOf(it);
  const ext = kind === "dir" ? "" : extOf(it.name);
  const ico = root.querySelector(".ql-ico");
  ico.innerHTML = ic(KINDS[kind][0], 17).__raw;
  ico.dataset.kind = kind;
  const name = root.querySelector(".ql-name");
  name.textContent = it.name;
  name.title = it.name;
  const code = root.querySelector(".ql-ext");
  code.hidden = !ext || ext.length > 6;
  code.textContent = ext;
  const bits = [];
  if (!ext || ext.length > 6 || kind === "dir") bits.push(KINDS[kind][1]);
  if (kind !== "dir" && it.size != null) bits.push(fmtSize(it.size));
  if (it.mtime) bits.push(fmtDate(it.mtime));
  root.querySelector(".ql-meta").textContent = bits.join(" · ");
  root.querySelector(".ql-pos").textContent = `${nf.format(S.index + 1)} de ${nf.format(S.items.length)}`;
  root.querySelector('[data-ql="prev"]').disabled = S.index <= 0;
  root.querySelector('[data-ql="next"]').disabled = S.index >= S.items.length - 1;
  const path = root.querySelector(".ql-path");
  path.textContent = it.path;
  path.title = it.path;
  S.sheet.setAttribute("aria-label", `Vista rápida: ${it.name}`);
}

function info(text) {
  if (S) S.root.querySelector(".ql-info").textContent = text;
}

function put(token, ...nodes) {
  if (!live(token)) return false;
  S.body.replaceChildren(...nodes);
  return true;
}

function el(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

// Imagen ---------------------------------------------------------------------------------------
async function loadImage(src) {
  const img = new Image();
  img.decoding = "async";
  img.draggable = false;
  img.alt = "";
  img.src = src;
  try {
    await img.decode();
    return img;
  } catch {
    img.removeAttribute("src");
    return null;
  }
}

/** Ajusta la imagen a la hoja sin deformarla. `grow` es cuánto se puede ampliar: 1 para una foto
 *  (nunca por encima de su tamaño real), real/miniatura para una miniatura, Infinity para SVG y páginas. */
function fitTo(img, grow = 1) {
  const fit = () => {
    const r = S?.body.getBoundingClientRect();
    if (!r) return;
    const pad = 48;
    const nw = img.naturalWidth || 300;
    const nh = img.naturalHeight || 150;
    const k = Math.max(0, Math.min((r.width - pad) / nw, (r.height - pad) / nh, grow));
    img.style.width = `${Math.max(1, Math.floor(nw * k))}px`;
    img.style.height = `${Math.max(1, Math.floor(nh * k))}px`;
  };
  S.fit = fit;
  fit();
}

async function image(it, token) {
  const ext = extOf(it.name);
  let img = null;
  let viaThumb = false;
  // Datos de la foto (tamaño real, cámara, fecha EXIF) en paralelo con la imagen.
  const meta = safe(api.media_meta(it.path));
  if (WEB_IMG.has(ext)) {
    const r = await safe(api.fs_media_url(it.path));
    if (!live(token)) return;
    if (r?.ok && r.src) img = await loadImage(r.src);
  }
  let m = null;
  if (!img && live(token)) {
    viaThumb = true;
    [img, m] = await Promise.all([loadImage(thumb(it.path, 1600)), meta]);
  }
  if (!live(token)) {
    img?.removeAttribute("src");
    return;
  }
  if (!img) return other(it, token, "No se puede mostrar esta imagen. Puede que esté dañada.");
  img.className = "ql-pic";
  if (ALPHA.has(ext)) img.classList.add("alpha");
  const wrap = el(`<div class="ql-stage"></div>`);
  wrap.append(img);
  put(token, wrap);
  // Una miniatura se amplía hasta el tamaño real de la foto, no más (si no se sabe, hasta la hoja).
  fitTo(img, ext === "svg" ? Infinity : viaThumb ? (m?.width ? m.width / img.naturalWidth : Infinity) : 1);
  S.item.push(() => img.removeAttribute("src"));
  if (!viaThumb && ext !== "svg") info(`${nf.format(img.naturalWidth)} × ${nf.format(img.naturalHeight)} px`);
  m = m ?? (await meta);
  if (!live(token) || !m) return;
  const bits = [];
  if (m.width) bits.push(`${nf.format(m.width)} × ${nf.format(m.height)} px`);
  if (m.frames > 1) bits.push(`${m.frames} fotogramas`);
  if (m.camera) bits.push(m.camera);
  if (m.date) bits.push(m.date);
  if (bits.length) info(bits.join(" · "));
}

// Audio ----------------------------------------------------------------------------------------
async function audio(it, token) {
  const ext = extOf(it.name);
  const box = el(html`<div class="ql-audio">
      <div class="platter ql-plat"><div class="ql-disc"><span class="ql-label">${ext || "audio"}</span></div>${tonearm()}</div>
      <div class="ql-track">
        <h2 class="ql-tt">${it.name.replace(/\.[^.]+$/, "")}</h2>
        <p class="ql-sub"></p>
        <audio controls autoplay preload="auto"></audio>
        <p class="ql-note" hidden></p>
      </div>
    </div>`);
  const disc = box.querySelector(".ql-disc");
  const player = box.querySelector("audio");
  const note = box.querySelector(".ql-note");
  if (!put(token, box)) return;
  // Carátula: si no hay, se queda el vinilo con el código de formato.
  if (S.thumbBase) {
    const cover = new Image();
    cover.alt = "";
    cover.draggable = false;
    cover.onload = () => {
      if (live(token)) {
        disc.dataset.cover = "true";
        cover.classList.add("ready");
      }
    };
    cover.onerror = () => cover.remove();
    cover.src = thumb(it.path, 600);
    disc.append(cover);
  }
  const stop = () => {
    player.pause();
    player.removeAttribute("src");
    player.load();
  };
  S.item.push(stop);
  const spin = () => { disc.dataset.playing = String(!player.paused); };
  player.addEventListener("play", spin);
  player.addEventListener("pause", spin);
  player.addEventListener("ended", spin);
  let src = null;
  if (WEB_AUDIO.has(ext)) {
    const r = await safe(api.fs_media_url(it.path));
    if (!live(token)) return;
    if (r?.ok) src = r.src;
  }
  if (!src) {
    note.hidden = false;
    note.textContent = "Preparando una copia que se pueda reproducir…";
    const r = await safe(api.media_playable(it.path));
    if (!live(token)) return;
    if (r?.ok) {
      src = r.src;
      note.hidden = true;
    } else {
      note.textContent = r?.error || "Este audio no se puede reproducir aquí.";
      player.hidden = true;
    }
  }
  if (src) {
    player.addEventListener("error", () => {
      if (!live(token) || !player.getAttribute("src")) return;
      note.hidden = false;
      note.textContent = "Este audio no se puede reproducir aquí.";
    });
    player.src = src;
    player.play().catch(() => { /* sin gesto del usuario: se queda en pausa con los controles */ });
  }
  const m = await safe(api.media_meta(it.path));
  if (!live(token) || !m) return;
  if (m.title) box.querySelector(".ql-tt").textContent = m.title;
  box.querySelector(".ql-sub").textContent = [m.artist, m.album, m.year].filter(Boolean).join(" · ");
  const bits = [m.codec, m.bitrate ? `${Math.round(m.bitrate / 1000)} kbps` : "", m.sample_rate ? `${(m.sample_rate / 1000).toLocaleString("es-ES")} kHz` : "", m.duration ? fmtDuration(m.duration) : ""];
  info(bits.filter(Boolean).join(" · "));
}

// Vídeo ----------------------------------------------------------------------------------------
async function video(it, token) {
  const r = await safe(api.fs_media_url(it.path));
  if (!live(token)) return;
  if (!r?.ok || !r.src) return videoFallback(it, token);
  // Lo que WebView2 no decodifica (HEVC de los .mov del iPhone, AVI, WMV…) se convierte al vuelo con FFmpeg,
  // como en el reproductor grande. Un vídeo solo en la nube y grande, no: se descargaría entero.
  const ext = extOf(it.name);
  const stream = r.stream && !(r.cloud && (it.size ?? 0) > 300 * 1024 * 1024) ? r.stream : null;
  // Los .mov y .3gp casi siempre son HEVC: sin su decodificador, al vuelo desde el principio.
  const direct = WEB_VIDEO.has(ext) && !(stream && !HEVC_OK && /^(mov|3gp)$/.test(ext));
  return playVideo(it, token, direct ? r.src : null, stream);
}

function playVideo(it, token, src, stream) {
  if (!src && !stream) return videoFallback(it, token);
  const onTheFly = !src; // MP4 fragmentado: sin duración ni saltos fuera de lo recibido
  const v = document.createElement("video");
  v.className = "ql-video";
  v.controls = true;
  v.autoplay = true;
  v.playsInline = true;
  v.preload = "auto";
  const stop = () => {
    v.pause();
    v.removeAttribute("src");
    v.load();
  };
  S.item.push(stop);
  let failed = false;
  const fail = () => {
    if (failed || !live(token)) return;
    failed = true;
    stop();
    // Directo sin imagen: se intenta al vuelo antes de rendirse a la miniatura.
    if (!onTheFly && stream) return playVideo(it, token, null, stream);
    videoFallback(it, token);
  };
  v.addEventListener("error", fail);
  // Hay contenedores con los que el navegador ni avisa ni arranca: si no hay ni metadatos a tiempo, fuera
  // (al vuelo hay que esperar a que arranque FFmpeg).
  const slow = setTimeout(() => { if (v.readyState < 1) fail(); }, onTheFly ? 15000 : 6000);
  S.item.push(() => clearTimeout(slow));
  v.addEventListener("loadedmetadata", () => {
    if (!live(token)) return;
    // Sin imagen (códec que WebView2 no decodifica): mejor la miniatura que una caja negra con sonido.
    if (!v.videoWidth) return fail();
    info([`${nf.format(v.videoWidth)} × ${nf.format(v.videoHeight)}`, !onTheFly && Number.isFinite(v.duration) ? fmtDuration(v.duration) : "", onTheFly ? "convertido al vuelo" : ""].filter(Boolean).join(" · "));
  });
  const wrap = el(`<div class="ql-stage vid"></div>`);
  wrap.append(v);
  put(token, wrap);
  v.src = src || `${stream}?t=0&c=ql`;
  v.play().catch(() => { /* sin gesto o error: lo dice el evento error */ });
}

async function videoFallback(it, token) {
  const img = await loadImage(thumb(it.path, 1400));
  if (!live(token)) return;
  const wrap = el(html`<div class="ql-stage col"><p class="ql-msg">${ic("film", 16)}Este vídeo no se puede previsualizar aquí</p></div>`);
  if (img) {
    img.className = "ql-pic dim";
    wrap.prepend(img);
    put(token, wrap);
    fitTo(img, 2); // un fotograma pequeño ampliado de más solo enseña píxeles
  } else put(token, wrap);
}

// PDF ------------------------------------------------------------------------------------------
async function pdf(it, token) {
  const img = await loadImage(thumb(it.path, 1400));
  if (!live(token)) return;
  if (!img) return other(it, token, "No se puede mostrar la primera página.");
  img.className = "ql-pic page";
  const wrap = el(html`<div class="ql-stage col"><p class="ql-hint">Primera página · <kbd>Intro</kbd> abre el lector</p></div>`);
  wrap.prepend(img);
  put(token, wrap);
  fitTo(img, Infinity);
  info("Primera página");
}

// Texto y código -------------------------------------------------------------------------------
async function peek(it, token) {
  const r = await api.fs_peek(it.path, PEEK);
  if (!live(token)) return null;
  if (!r?.ok) {
    other(it, token, r?.error || "No se puede leer el archivo.");
    return null;
  }
  if (r.binary) {
    other(it, token, "No es un archivo de texto: no hay vista previa del contenido.");
    return null;
  }
  return r;
}

function truncNote(r) {
  return r.truncated
    ? html`<p class="ql-trunc">Vista previa recortada: se muestran los primeros ${fmtSize(PEEK)}${r.size ? ` de ${fmtSize(r.size)}` : ""}.</p>`
    : "";
}

async function text(it, token) {
  const r = await peek(it, token);
  if (!r) return;
  let body = String(r.text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const ext = extOf(it.name);
  // JSON en una sola línea: se indenta para que se pueda leer.
  if (ext === "json" && !r.truncated && body.length > 160 && body.split("\n", 4).length < 3) {
    try { body = JSON.stringify(JSON.parse(body), null, 2); } catch { /* se deja tal cual */ }
  }
  let lines = body.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines = lines.slice(0, -1);
  const nums = Array.from({ length: lines.length }, (_, i) => i + 1).join("\n");
  // El texto va con textContent: el analizador de HTML se come el primer salto de línea de un <pre>.
  const box = el(`<div class="ql-text ql-scroll"><div class="ql-code-grid"><pre class="ql-ln" aria-hidden="true"></pre><pre class="ql-src"></pre></div></div>`);
  box.querySelector(".ql-ln").textContent = nums;
  box.querySelector(".ql-src").textContent = lines.join("\n");
  if (r.truncated) box.insertAdjacentHTML("beforeend", truncNote(r));
  if (!put(token, box)) return;
  const enc = r.encoding ? String(r.encoding).toUpperCase() : "";
  info([enc, `${nf.format(lines.length)} ${lines.length === 1 ? "línea" : "líneas"}`, r.truncated ? "recortado" : ""].filter(Boolean).join(" · "));
}

/** Separador más probable: el que aparece el mismo número de veces (y más de cero) en más líneas. */
function sniff(sample, ext) {
  if (ext === "tsv" || ext === "tab") return "\t";
  const lines = sample.split("\n", 12).filter((l) => l.trim());
  let best = ",";
  let bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => l.split(d).length - 1);
    if (!counts.length || !counts[0]) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const score = same * 100 + counts[0];
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** CSV con comillas (RFC 4180); para en `max` filas. */
function parseDelimited(src, d, max) {
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === d) { row.push(cell); cell = ""; }
    else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= max) return { rows, more: i < src.length - 1 };
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return { rows, more: false };
}

async function table(it, token) {
  const r = await peek(it, token);
  if (!r) return;
  const src = String(r.text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const d = sniff(src, extOf(it.name));
  let { rows, more } = parseDelimited(src, d, MAX_ROWS + 1);
  // Si el recorte cortó la última fila a medias, fuera.
  if (r.truncated && !more && rows.length > 1) rows = rows.slice(0, -1);
  if (rows.length > MAX_ROWS) {
    rows = rows.slice(0, MAX_ROWS);
    more = true;
  }
  if (!rows.length) return other(it, token, "El archivo está vacío.");
  const allCols = rows.reduce((n, x) => Math.max(n, x.length), 0);
  const cols = Math.min(allCols, MAX_COLS);
  const fit = Math.max(2, Math.floor(MAX_CELLS / Math.max(1, cols)));
  if (rows.length > fit) {
    rows = rows.slice(0, fit);
    more = true;
  }
  const [first, ...rest] = rows;
  const cell = (v, tag) => `<${tag}>${esc(v.length > MAX_CELL ? `${v.slice(0, MAX_CELL)}…` : v)}</${tag}>`;
  const headRow = `<tr><th class="n">1</th>${Array.from({ length: cols }, (_, i) => cell(first[i] ?? "", "th")).join("")}</tr>`;
  const bodyRows = rest.map((x, i) => `<tr><td class="n">${i + 2}</td>${Array.from({ length: cols }, (_, j) => cell(x[j] ?? "", "td")).join("")}</tr>`).join("");
  const sepName = { ",": "coma", ";": "punto y coma", "\t": "tabulador", "|": "barra" }[d];
  const box = el(html`<div class="ql-table ql-scroll">
      <table><thead>${raw(headRow)}</thead><tbody>${raw(bodyRows)}</tbody></table>
      ${raw(more || r.truncated || allCols > cols ? html`<p class="ql-trunc">Se muestran ${more || r.truncated ? `las primeras ${nf.format(rows.length)} filas` : "todas las filas"}${allCols > cols ? ` y ${nf.format(cols)} de ${nf.format(allCols)} columnas` : ""}.</p>` : "")}
    </div>`);
  if (!put(token, box)) return;
  info([`${nf.format(rows.length)}${more || r.truncated ? "+" : ""} filas`, `${nf.format(allCols)} ${allCols === 1 ? "columna" : "columnas"}`, `separador: ${sepName}`].join(" · "));
}

// Carpeta --------------------------------------------------------------------------------------
const F_DIR = 1, F_HIDDEN = 2, F_SYSTEM = 4;
const EXT_KIND = [
  [/^(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif|svg|ico|psd|tga|jfif)$/, "image"],
  [/^(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|alac)$/, "music"],
  [/^(mp4|mov|mkv|avi|webm|m4v|wmv|flv|mpe?g|3gp|ts|mts)$/, "film"],
  [/^(zip|rar|7z|tar|gz|bz2|xz|iso)$/, "archive"],
  [/^(xlsx|xls|csv|tsv|ods)$/, "file-spreadsheet"],
  [/^(pptx?|odp|key)$/, "presentation"],
  [/^(stl|obj|ply|glb|gltf|3mf|off|dae|step|stp)$/, "box"],
  [/^(pdf|docx?|odt|rtf|txt|md|epub|log)$/, "file-text"],
];
const iconFor = (name, dir) => {
  if (dir) return "folder";
  const ext = extOf(name);
  for (const [rx, icon] of EXT_KIND) if (rx.test(ext)) return icon;
  return TEXT_EXT.has(ext) ? "file-code" : "file";
};

async function folder(it, token) {
  const r = await api.fs_list(it.path);
  if (!live(token)) return;
  if (!r?.ok) return other(it, token, r?.error || "No se puede abrir esta carpeta.");
  const all = r.items ?? [];
  const shown = all.filter((x) => !(x[1] & (F_HIDDEN | F_SYSTEM)));
  const hidden = all.length - shown.length;
  const dirs = shown.filter((x) => x[1] & F_DIR).length;
  const files = shown.length - dirs;
  const bytes = shown.reduce((sum, x) => sum + (x[1] & F_DIR ? 0 : x[2] || 0), 0);
  const sorted = shown.sort((a, b) => (b[1] & F_DIR) - (a[1] & F_DIR) || collator.compare(a[0], b[0])).slice(0, DIR_ROWS);
  const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;
  const rows = sorted.map((x) => {
    const isDir = Boolean(x[1] & F_DIR);
    return html`<li class="ql-row"><span class="ico" data-kind="${isDir ? "dir" : "file"}">${ic(iconFor(x[0], isDir), 16)}</span><span class="nm">${x[0]}</span><span class="sz">${isDir ? "" : fmtSize(x[2] || 0)}</span><span class="dt">${fmtDate(x[3])}</span></li>`;
  }).join("");
  const left = shown.length - sorted.length;
  const box = el(html`<div class="ql-dir ql-scroll">
      <div class="ql-dir-sum">
        <div><b>${nf.format(dirs)}</b><span>${dirs === 1 ? "carpeta" : "carpetas"}</span></div>
        <div><b>${nf.format(files)}</b><span>${files === 1 ? "archivo" : "archivos"}</span></div>
        <div><b>${fmtSize(bytes)}</b><span>en archivos de este nivel</span></div>
      </div>
      ${raw(shown.length ? html`<ul class="ql-list">${raw(rows)}</ul>` : html`<p class="ql-empty">Carpeta vacía${hidden ? " (solo hay elementos ocultos)" : ""}.</p>`)}
      ${raw(left > 0 ? html`<p class="ql-more">y ${plural(left, "elemento más", "elementos más")}</p>` : "")}
    </div>`);
  if (!put(token, box)) return;
  info([plural(dirs, "carpeta", "carpetas"), plural(files, "archivo", "archivos"), hidden ? plural(hidden, "oculto", "ocultos") : ""].filter(Boolean).join(" · "));
}

// Modelo 3D y el resto ---------------------------------------------------------------------------
async function model(it, token) {
  const img = S.thumbBase ? await loadImage(thumb(it.path, 1000)) : null;
  if (!live(token)) return;
  if (!img) return other(it, token);
  img.className = "ql-pic";
  const wrap = el(`<div class="ql-stage"></div>`);
  wrap.append(img);
  put(token, wrap);
  fitTo(img, Infinity);
}

function cloudCard(it, token) {
  if (!live(token)) return;
  put(token, el(html`<div class="ql-card">
      <span class="ql-big" data-kind="${kindOf(it)}">${ic("cloud", 48)}</span>
      <h2>${it.name}</h2>
      <p class="ql-msg">Está solo en la nube (OneDrive). Para verlo hay que descargarlo${it.size ? ` (${fmtSize(it.size)})` : ""}.</p>
      <button class="btn" data-ql="fetch" style="margin-top:16px">${ic("download", 15)}Descargar y ver</button>
    </div>`));
  info("Solo en la nube");
}

function other(it, token, message = "") {
  if (!live(token)) return;
  const kind = kindOf(it);
  const ext = kind === "dir" ? "" : extOf(it.name);
  const rows = [
    ["Tipo", ext ? `${KINDS[kind][1]} · ${ext.toUpperCase()}` : KINDS[kind][1]],
    kind !== "dir" && it.size != null ? ["Tamaño", `${fmtSize(it.size)}${it.size >= 1024 ? ` (${nf.format(it.size)} bytes)` : ""}`] : null,
    it.mtime ? ["Modificado", fmtDate(it.mtime)] : null,
  ].filter(Boolean);
  const box = el(html`<div class="ql-card">
      <span class="ql-big" data-kind="${kind}">${ic(KINDS[kind][0], 56)}</span>
      <h2>${it.name}</h2>
      ${raw(message ? html`<p class="ql-msg">${message}</p>` : "")}
      <dl>${raw(rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`).join(""))}<div><dt>Ubicación</dt><dd class="mono">${it.path}</dd></div></dl>
    </div>`);
  put(token, box);
}

const RENDER = { image, audio, video, pdf, text, table, dir: folder, model, other: (it, token) => other(it, token) };
