// Vista Archivos: el explorador de Navaja. Rápido por diseño: un listado es un solo scandir en
// Python, la lista se pinta virtualizada (solo las filas que se ven) y el orden y el filtro los
// calcula esta vista sobre listas compactas. Copiar, mover y borrar los hace Windows.
import { api, emit, isDev, on } from "../api.js";
import { openedFromExplorer, saveSettings, state } from "../state.js";
import { closePalette, openGoto, openHelp, paletteOpen } from "../fxpalette.js";
import { $, $$, basename, dirname, fmtSize, html, ic, raw, toast } from "../util.js";
import * as openView from "./open.js";

const F_DIR = 1, F_HIDDEN = 2, F_SYSTEM = 4, F_CLOUD = 16;
const ROW_H = 30;
const TILE_W = 132;
const TILE_H = 134;
const RECENT_N = 6; // carpetas en «Recientes» de la barra lateral
const FRESH_S = 15 * 60; // cambiado hace menos de un cuarto de hora: un punto junto al nombre
// [clave, extensiones, icono, nombre]. El color de cada clave está en files.css (--k-*).
const KINDS = [
  ["image", /^(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif|svg|ico|psd|tga|jfif|dng|cr2|cr3|nef|arw|raf)$/, "image", "Imagen"],
  ["audio", /^(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|alac|mid|midi)$/, "music", "Audio"],
  ["video", /^(mp4|mov|mkv|avi|webm|m4v|wmv|flv|mpe?g|3gp|ts|mts|m2ts)$/, "film", "Vídeo"],
  ["pdf", /^pdf$/, "file-text", "PDF"],
  ["doc", /^(docx?|docm|odt|rtf|pages|epub)$/, "file-text", "Documento"],
  ["slides", /^(pptx?|pptm|odp|key)$/, "presentation", "Presentación"],
  ["sheet", /^(xlsx|xlsm|xls|csv|tsv|ods|numbers)$/, "file-spreadsheet", "Hoja de cálculo"],
  ["text", /^(txt|md|log|nfo|rst)$/, "file-text", "Texto"],
  ["code", /^(py|pyw|js|mjs|cjs|ts|tsx|jsx|html?|css|scss|json|xml|c|h|cpp|hpp|cs|java|kt|rs|go|rb|php|lua|swift|tex|bib|sty|yml|yaml|toml|ini|cfg|conf|sh|ps1|bat|cmd|sql|ino|v|sv|vhd|vhdl|m|ipynb|r)$/, "file-code", "Código"],
  ["archive", /^(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|iso|cab)$/, "archive", "Comprimido"],
  ["model3d", /^(stl|obj|ply|glb|gltf|3mf|off|dae|step|stp|iges?|fbx|blend|f3d|sldprt|sldasm)$/, "box", "Modelo 3D"],
  ["app", /^(exe|msi|msix|appx|appinstaller|scr)$/, "app-window", "Aplicación"],
  ["font", /^(ttf|otf|woff2?|fon)$/, "type", "Fuente"],
  ["link", /^(lnk|url)$/, "file-symlink", "Acceso directo"],
];
const THUMB_KINDS = new Set(["image", "pdf", "video", "model3d", "audio"]);
// Accesos directos y programas: el icono de Windows de la app a la que llevan (sin él, todos se ven iguales).
const ICON_KINDS = new Set(["app", "link"]);
const sysIcon = (path, it, s) => ICON_KINDS.has(kindOf(it).key) && thumbBase
  ? `<img class="sico" data-src="${thumbBase}/thumb/x?p=${encodeURIComponent(path)}&s=${s}&v=${it[3]}-${it[2]}" alt="" draggable="false">` : "";
// Columnas de la lista. «Carpeta» solo sale con resultados de búsqueda; Nombre no se puede ocultar.
const COLS = {
  name: { label: "Nombre", min: 120, max: 1200, def: 340 },
  where: { label: "Carpeta", min: 80, max: 1200, def: 260 },
  date: { label: "Fecha de modificación", min: 90, max: 600, def: 150 },
  type: { label: "Tipo", min: 56, max: 600, def: 120 },
  size: { label: "Tamaño", min: 56, max: 600, def: 90 },
  info: { label: "Detalles", min: 70, max: 400, def: 110 },
};
const OPTIONAL = ["date", "type", "info", "size"]; // Detalles antes que Tamaño: las de texto a la izquierda, el tamaño cierra a la derecha
const INFO_KINDS = new Set(["image", "audio", "video"]);
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const dateFmt = new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const monthFmt = new Intl.DateTimeFormat("es-ES", { month: "long" });
const HDR_H = 30; // separador de fecha en la lista

/** Tramo de fecha de un archivo, como en File Pilot: [inicio del tramo (para ordenar), nombre]. */
function dateBucket(ts, now) {
  if (!ts) return [-1, "Sin fecha"];
  const n = new Date(now * 1000);
  const at = (y, m, d) => new Date(y, m, d).getTime() / 1000;
  const y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
  const today = at(y, m, d);
  if (ts >= today) return [today, "Hoy"];
  const yesterday = at(y, m, d - 1);
  if (ts >= yesterday) return [yesterday, "Ayer"];
  const week = at(y, m, d - ((n.getDay() + 6) % 7)); // lunes
  if (ts >= week) return [week, "Esta semana"];
  const lastWeek = at(y, m, d - ((n.getDay() + 6) % 7) - 7);
  if (ts >= lastWeek) return [lastWeek, "La semana pasada"];
  const month = at(y, m, 1);
  if (ts >= month) return [month, "Este mes"];
  const lastMonth = at(y, m - 1, 1);
  if (ts >= lastMonth) return [lastMonth, "El mes pasado"];
  const f = new Date(ts * 1000);
  if (f.getFullYear() === y) {
    const name = monthFmt.format(f);
    return [at(y, f.getMonth(), 1), name.charAt(0).toUpperCase() + name.slice(1)];
  }
  return [at(f.getFullYear(), 0, 1), String(f.getFullYear())];
}
const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const join = (dir, name) => (dir.endsWith("\\") ? dir + name : `${dir}\\${name}`);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dirOf = (p) => { const d = dirname(p); return /^[A-Za-z]:$/.test(d) ? `${d}\\` : d; };
const many = (n, one, other) => `${n.toLocaleString("es-ES")} ${n === 1 ? one : other}`;

let root;
let visible = false;
let started = false;
let tabs = [];
let cur = 0;
let prefs = { view: "list", preview: false, hidden: false, tint: true, dirsFirst: true, groups: false, mini: false, qlw: 460, sidew: 208, prevw: 300, sort: ["name", 1], cols: {}, hide: [], pins: [], tabs: [], tab: 0, visits: {} };
let places = { known: [], drives: [] };
let thumbBase = "";
let clipCut = new Set();
let clipVer = 0; // cambia cuando cambia lo cortado (filas atenuadas)
let layoutVer = 0; // cambia cuando cambian las columnas
let painted = null; // lo que hay pintado: si no cambia, un repintado solo actualiza la selección
let dragPaths = null;
let nativeDrag = false; // el arrastre lo lleva Windows (fs_drag_out): vale también para soltar en otras apps
let typed = { text: "", at: 0 };
let renaming = null;
let band = null; // selección por recuadro en curso
let swallowClick = false; // el clic que llega al soltar un recuadro no debe deseleccionar
let kbdMenuAt = 0; // la tecla Menú abre el menú aquí; el «contextmenu» nativo que llega después se ignora
const sizes = new Map(); // tamaños de carpeta ya calculados en esta sesión
// Columnas que se rellenan solas para lo que se ve: tamaño de las carpetas y duración o resolución.
const dirSizes = new Map(); // «ruta|fecha» → { size, partial }
const mediaInfo = new Map(); // «ruta|fecha|tamaño» → «1:23» o «4032 × 3024»
const pendingDir = new Set();
const pendingInfo = new Set();
let dirBusy = 0;
let infoBusy = false;
let fillTimer = 0;
let QL = null; // vista rápida (se carga al usarla)
let qlRows = null; // en el panel: las filas con las que se abrió (si cambian, se le pasan las nuevas)
let qlTab = null;
let filterTimer = 0;
let persistTimer = 0;
let sizeSeq = 0;
let searchSeq = 0;
const undoStack = [];
const closedTabs = [];

const tab = () => tabs[cur];
const itemPath = (t, it) => (t.path === "" ? it[0] : join(it[4] ?? t.path, it[0]));
const isDir = (it) => Boolean(it[1] & F_DIR);
const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
const effView = () => (prefs.view === "grid" && tab()?.path !== "" ? "grid" : "list");
const labelOf = (t, it) => (t.path === "" ? it[5] : it[0]);

function kindOf(it) {
  if (isDir(it)) return { key: "dir", icon: "folder", label: "Carpeta" };
  const ext = extOf(it[0]);
  for (const [key, rx, icon, label] of KINDS) if (rx.test(ext)) return { key, icon, label };
  return { key: "file", icon: "file", label: ext ? `Archivo ${ext.toUpperCase()}` : "Archivo" };
}

function newTab(path) {
  return { path: null, want: path, items: [], rows: [], rowsOf: null, hist: [], hi: -1, sel: new Set(), cursor: -1, anchor: -1, top: 0,
    filter: "", mode: "filter", search: null, free: 0, total: 0, parent: null, loading: false, gen: 0, lseq: 0, ver: 0, pending: false };
}

// Montaje -----------------------------------------------------------------------------------------
export function mount(el) {
  root = el;
  prefs = { ...prefs, ...(state.settings?.files ?? {}) };
  if (!Array.isArray(prefs.hide)) prefs.hide = [];
  if (!prefs.cols || typeof prefs.cols !== "object") prefs.cols = {};
  if (!prefs.visits || typeof prefs.visits !== "object") prefs.visits = {};
  root.innerHTML = html`<div class="fx" data-view="${prefs.view}" data-preview="${prefs.preview}" data-tint="${prefs.tint}" data-ql="false" style="--ql-w:${clamp(Number(prefs.qlw) || 460, 300, 1400)}px;--side-w:${clamp(Number(prefs.sidew) || 208, 150, 480)}px;--prev-w:${clamp(Number(prefs.prevw) || 300, 220, 700)}px">
    <aside class="fx-side" aria-label="Lugares"></aside>
    <section class="fx-main">
      <div class="fx-tabs" role="tablist"></div>
      <div class="fx-bar">
        <button class="fb" data-a="back" title="Atrás (Alt+←)">${ic("arrow-left", 17)}</button>
        <button class="fb" data-a="fwd" title="Adelante (Alt+→)">${ic("arrow-right", 17)}</button>
        <button class="fb" data-a="up" title="Carpeta superior (Alt+↑ o Retroceso)">${ic("arrow-up", 17)}</button>
        <button class="fb" data-a="refresh" title="Actualizar (F5)">${ic("refresh-cw", 16)}</button>
        <div class="fx-path" title="Clic para escribir una ruta (Ctrl+L)"></div>
        <label class="fx-filter" data-mode="filter"><button class="fb sm" data-a="mode" type="button" aria-pressed="false">${ic("list-filter", 15)}</button><input type="text" placeholder="Filtrar aquí (Ctrl+F)" spellcheck="false" aria-label="Filtrar o buscar"><button class="fb sm" data-a="clear-filter" type="button" title="Borrar (Esc)" hidden>${ic("x", 14)}</button></label>
        <span class="fx-sep"></span>
        <button class="fb" data-a="newdir" title="Nueva carpeta (Ctrl+Mayús+N)">${ic("folder-plus", 17)}</button>
        <button class="fb" data-a="hidden" title="Mostrar archivos ocultos (Ctrl+H)" aria-pressed="${prefs.hidden}">${ic("eye", 17)}</button>
        <button class="fb" data-a="view" title="Lista o iconos (Ctrl+Mayús+V)">${ic(prefs.view === "grid" ? "list" : "layout-grid", 17)}</button>
        <button class="fb" data-a="preview" title="Panel de detalles (Alt+P)" aria-pressed="${prefs.preview}">${ic("panel-right", 17)}</button>
        <button class="fb" data-a="opts" title="Opciones de vista y columnas">${ic("ellipsis", 17)}</button>
      </div>
      <div class="fx-head"></div>
      <div class="fx-body">
        <div class="fx-list" tabindex="0" role="listbox" aria-multiselectable="true"><div class="fx-spacer"><div class="fx-win"></div></div><div class="fx-empty" hidden></div></div>
        <canvas class="fx-mini" hidden aria-hidden="true"></canvas>
      </div>
      <div class="fx-status"></div>
    </section>
    <aside class="fx-prev" aria-label="Detalles"></aside>
    <aside class="fx-ql" aria-label="Vista rápida"><div class="fx-ql-grip" aria-hidden="true"></div></aside>
    <div class="fx-grip" data-grip="side" aria-hidden="true"></div>
    <div class="fx-grip" data-grip="prev" aria-hidden="true"></div>
    <div class="fx-menu" hidden></div>
  </div>`;
  bind();
  applyCols();
  renderSide();
  on("fs-changed", ({ path }) => {
    const t = tab();
    if (visible && t?.path && !t.search && path.toLowerCase() === t.path.toLowerCase()) reload(true, t);
  });
  on("fs-search", onSearchBatch);
  on("fs-op", onOp);
}

export function onShow() {
  visible = true;
  if (!started) {
    started = true;
    starting = start();
  } else {
    const t = tab();
    if (t?.path != null) api.fs_watch(t.path);
    if (t?.search?.cut) startSearch(true);
    else if (t?.path != null) reload(true, t);
    paint(true);
  }
  $(".fx-list", root).focus({ preventScroll: true });
}

export function onHide() {
  visible = false;
  api.fs_watch("");
  closeMenu();
  QL?.closeQuickLook();
  PP?.closeProps();
  closeTypeFilter();
  dropQueues(); // oculto: nada de seguir midiendo carpetas
  fillFor = null;
  closePalette();
  const t = tab();
  if (t?.search && !t.search.done) { // los resultados ya llegados se quedan; al volver, se busca otra vez
    api.fs_search_cancel(t.search.sid);
    t.search.cut = true;
  }
}

export const shortcuts = {
  async add() {
    const folder = await api.pick_folder(tab()?.path || "");
    if (folder) go(folder);
  },
};

let starting = null; // start() en curso o terminado

async function start() {
  const [p, base] = await Promise.all([api.fs_places(), api.fs_thumb_base()]);
  places = p;
  thumbBase = base;
  const paths = (prefs.tabs?.length ? prefs.tabs : [p.home]).filter((x) => typeof x === "string");
  tabs = paths.map(newTab);
  cur = clamp(prefs.tab ?? 0, 0, tabs.length - 1);
  renderTabs();
  renderSide();
  await go(tabs[cur].want, { first: true });
  for (let i = 0; i < tabs.length; i++) if (i !== cur) preload(tabs[i]);
}

async function preload(t) {
  // Las demás pestañas quedan listas para cambiar a ellas sin esperar.
  const mine = ++t.gen;
  const res = await api.fs_list(t.want);
  if (res.ok && t.path === null && mine === t.gen) {
    applyListing(t, res, true);
    t.hist = [res.path];
    t.hi = 0;
    if (visible) renderTabs();
  }
}

// Navegación -----------------------------------------------------------------------------------------
/** Abre una carpeta en una pestaña (la actual si no se dice otra). hist: índice del historial al ir
 *  atrás o adelante, que solo cambia si la carpeta se abre. */
async function go(path, { push = true, select = null, first = false, t = tab(), hist = null } = {}) {
  const mine = ++t.gen;
  cancelSearch(t);
  t.loading = true;
  const res = await api.fs_list(path);
  if (mine !== t.gen || !tabs.includes(t)) return false;
  t.loading = false;
  if (t.search) cancelSearch(t);
  if (!res.ok) {
    if (res.is_file) return go(dirname(res.path), { push, select: [res.path], t });
    toast(res.error, { error: true });
    if (hist != null) { // una carpeta del historial que ya no existe: fuera, para no tropezar otra vez
      t.hist.splice(hist, 1);
      if (t.hi > hist) t.hi--;
      if (t === tab()) patchNav();
    }
    if (first && t.path === null && path !== places.home) return go(places.home, { first: true, t });
    return false;
  }
  if (hist != null) t.hi = hist;
  else if (first || !t.hist.length) {
    t.hist = [res.path];
    t.hi = 0;
  } else if (push && t.hist[t.hi]?.toLowerCase() !== res.path.toLowerCase()) {
    t.hist.length = t.hi + 1;
    t.hist.push(res.path);
    t.hi = t.hist.length - 1;
  }
  t.filter = "";
  t.mode = "filter";
  recordVisit(res.path);
  applyListing(t, res, t !== tab(), select);
  renderSide(); // Recientes
  if (t === tab()) {
    syncFilter(t);
    if (visible) api.fs_watch(res.path);
    persist();
  }
  return true;
}

const itemsOf = (res) => (res.path === ""
  ? (res.drives ?? []).map((d) => [d.path, F_DIR, d.total - d.free, 0, undefined, `${d.label || (d.kind === "removable" ? "Unidad extraíble" : "Disco local")} (${d.path.slice(0, 2)})`, d])
  : res.items);

function applyListing(t, res, background = false, select = null) {
  t.path = res.path;
  t.parent = res.parent;
  t.free = res.free ?? 0;
  t.total = res.total ?? 0;
  t.items = itemsOf(res);
  t.sel = new Set(select ?? []);
  t.cursor = -1;
  t.anchor = -1;
  t.top = 0;
  rebuild(t, false);
  if (select?.length) {
    const want = new Set(select.map((p) => p.toLowerCase()));
    const i = t.rows.findIndex((k) => want.has(itemPath(t, t.items[k]).toLowerCase()));
    if (i >= 0) {
      t.cursor = t.anchor = i;
      t.sel = new Set([itemPath(t, t.items[t.rows[i]])]);
    }
  } else if (t.rows.length && !background) {
    t.cursor = 0;
  }
  if (!background && t === tab()) {
    renderAll();
    const list = $(".fx-list", root);
    list.scrollTop = 0;
    list.scrollLeft = 0;
    if (select?.length && t.cursor >= 0) scrollTo(t.cursor, true);
    paint();
  }
}

/** Vuelve a leer la carpeta (avisos del disco, F5) conservando selección, cursor y desplazamiento. */
async function reload(quiet = false, t = tab()) {
  if (!t || t.path == null || t.search) return;
  if (!quiet) dirSizes.clear(); // F5: los tamaños de carpeta se vuelven a calcular
  if (renaming) { t.pending = true; return; }
  const path = t.path;
  const mine = t.gen;
  const ls = ++t.lseq;
  const res = await api.fs_list(path);
  if (mine !== t.gen || ls !== t.lseq || t.path !== path || t.search || !tabs.includes(t)) return;
  if (!res.ok) {
    if (res.missing && t.parent != null) {
      toast("La carpeta abierta ya no existe.", { timeout: 2500 });
      go(t.parent, { t });
    } else if (!quiet) toast(res.error, { error: true });
    return;
  }
  if (renaming) { t.pending = true; return; }
  t.items = itemsOf(res);
  t.free = res.free ?? t.free;
  t.total = res.total ?? t.total;
  rebuild(t);
  if (t === tab()) {
    paint();
    renderStatus();
    renderPreview();
  }
  if (!quiet) toast("Actualizado.", { timeout: 1200 });
}

/** Tras una operación propia: relee la carpeta de esa pestaña y, si se pide, selecciona lo nuevo. */
async function afterChange(t, select = null) {
  if (!t || t.path == null || t.search || !tabs.includes(t)) return;
  dirSizes.clear(); // se ha copiado, movido o borrado algo: los tamaños de carpeta ya no valen
  const path = t.path;
  const mine = t.gen;
  const ls = ++t.lseq;
  const res = await api.fs_list(path);
  if (!res.ok || mine !== t.gen || ls !== t.lseq || t.path !== path || t.search || !tabs.includes(t)) return;
  t.items = itemsOf(res);
  t.free = res.free ?? t.free;
  rebuild(t);
  if (select?.length) {
    const want = new Set(select.map((p) => p.toLowerCase()));
    const sel = new Set();
    let first = -1;
    t.rows.forEach((k, r) => {
      const p = itemPath(t, t.items[k]);
      if (want.has(p.toLowerCase())) {
        sel.add(p);
        if (first < 0) first = r;
      }
    });
    if (sel.size) {
      t.sel = sel;
      t.cursor = t.anchor = first;
    }
  }
  if (t === tab()) {
    paint();
    renderStatus();
    renderPreview();
    if (select?.length && t.cursor >= 0) scrollTo(t.cursor);
  }
}

function back() {
  const t = tab();
  if (t.search) return void leaveSearch();
  if (t.hi > 0) go(t.hist[t.hi - 1], { push: false, hist: t.hi - 1 });
}
function fwd() {
  const t = tab();
  if (t.hi < t.hist.length - 1) go(t.hist[t.hi + 1], { push: false, hist: t.hi + 1 });
}
function up() {
  const t = tab();
  if (t.search) return void leaveSearch();
  if (t.parent == null) return;
  const was = t.path;
  go(t.parent, { select: was ? [was] : null });
}

// Ir a carpeta (Ctrl+P) ---------------------------------------------------------------------------------------
// Como el GoTo de File Pilot: unas letras de la carpeta («prog fil») y se salta a ella. Primero las ancladas y las
// más visitadas (frecuencia que se va olvidando con las semanas), luego las de Windows, las unidades y las de aquí.
const frecency = (v) => (v.n ?? 1) / (1 + (Date.now() / 1000 - (v.at ?? 0)) / (86400 * 14));

function recordVisit(path) {
  if (!path) return;
  const key = path.toLowerCase();
  const v = prefs.visits[key] ?? { p: path, n: 0 };
  prefs.visits[key] = { p: path, n: Math.min((v.n ?? 0) + 1, 9999), at: Math.floor(Date.now() / 1000) };
  const keys = Object.keys(prefs.visits);
  if (keys.length > 400) {
    keys.sort((a, b) => frecency(prefs.visits[a]) - frecency(prefs.visits[b]));
    for (const k of keys.slice(0, keys.length - 400)) delete prefs.visits[k];
  }
}

function gotoPalette() {
  const t = tab();
  const seen = new Set();
  const items = [];
  const add = (path, name, icon, weight) => {
    if (path == null || seen.has(path.toLowerCase())) return;
    seen.add(path.toLowerCase());
    items.push({ path, name: name || basename(path.replace(/\\$/, "")) || path, icon, weight, hint: path || "Unidades" });
  };
  for (const p of prefs.pins ?? []) add(p, null, "pin", 40);
  const visits = Object.values(prefs.visits ?? {}).sort((a, b) => frecency(b) - frecency(a));
  visits.forEach((v, i) => add(v.p, null, "history", Math.max(1, 30 - i * 0.25)));
  for (const k of places.known ?? []) add(k.path, k.name, k.icon, 12);
  for (const d of places.drives ?? []) add(d.path, `${d.path.slice(0, 2)} ${d.label || ""}`.trim(), "hard-drive", 8);
  add("", "Este equipo", "monitor", 2);
  if (t?.path && !t.search) {
    for (const k of t.rows) {
      const it = t.items[k];
      if (isDir(it)) add(itemPath(t, it), it[0], "folder", 3);
    }
  }
  openGoto($(".fx", root), {
    items,
    resolve: async (text) => {
      const res = await api.fs_resolve(text, tab()?.path ?? "");
      if (!res.ok) return null;
      const dir = res.kind === "file" ? res.dir : res.path;
      return { path: dir, name: dir === "" ? "Este equipo" : basename(dir.replace(/\\$/, "")) || dir, icon: res.kind === "file" ? "file" : "folder-open",
        hint: res.kind === "file" ? res.path : dir, select: res.kind === "file" ? res.path : null, weight: 100 };
    },
    onPick: (it, newTab) => {
      if (newTab) newTabAt(it.path);
      else go(it.path, it.select ? { select: [it.select] } : {});
    },
  });
}

const HELP = [
  ["Moverse", [["Intro / doble clic", "Abrir"], ["Retroceso / Alt+↑", "Carpeta superior"], ["Alt+← / Alt+→", "Atrás y adelante (y los botones laterales del ratón)"],
    ["Ctrl+P", "Ir a una carpeta escribiendo parte del nombre"], ["Ctrl+L", "Escribir la ruta"], ["Letras", "Saltar al nombre que empieza así"]]],
  ["Buscar", [["Ctrl+F", "Filtrar esta carpeta"], ["Ctrl+Mayús+F", "Buscar también en las subcarpetas"], ["Intro en el filtro", "Pasar a buscar en las subcarpetas"], ["Esc", "Salir de la búsqueda"]]],
  ["Seleccionar", [["Clic / Mayús+clic / Ctrl+clic", "Uno, un tramo, añadir o quitar"], ["Arrastrar desde un hueco", "Recuadro (Ctrl alterna, Mayús suma; Esc lo cancela)"],
    ["Ctrl+A", "Todo"], ["Ctrl+Espacio", "Marcar o desmarcar sin mover"], ["Espacio", "Vista rápida"]]],
  ["Archivos", [["F2", "Cambiar nombre (con varios, en lote; F2 otra vez cambia la parte elegida; Tab pasa al siguiente)"], ["Ctrl+C / Ctrl+X / Ctrl+V", "Copiar, cortar y pegar"],
    ["Ctrl+D", "Duplicar"], ["Ctrl+Mayús+C", "Copiar la ruta"], ["Supr / Mayús+Supr", "A la Papelera / borrar del todo"], ["Ctrl+Z", "Deshacer"], ["Ctrl+Mayús+N", "Nueva carpeta"], ["Alt+Intro", "Propiedades"]]],
  ["Vista y pestañas", [["Ctrl+T / Ctrl+W", "Abrir y cerrar pestaña"], ["Ctrl+Mayús+T", "Reabrir la última cerrada"], ["Ctrl+Tab", "Siguiente pestaña"], ["Ctrl+Mayús+V", "Lista o iconos"],
    ["Alt+P", "Panel de detalles"], ["Ctrl+H", "Archivos ocultos"], ["Doble clic en un borde", "Ajustar la columna"], ["F5", "Actualizar"]]],
];

// Orden y filtro -------------------------------------------------------------------------------------------
/** Calcula las filas visibles (ocultos, filtro y orden). keep: la selección, el cursor y el ancla siguen
 *  a sus archivos aunque cambien de sitio; lo que deja de verse deja de estar seleccionado. */
function rebuild(t, keep = true) {
  const old = t.rowsOf;
  const oldRows = t.rows;
  const at = (i) => (keep && old && i >= 0 && oldRows[i] != null && old[oldRows[i]] ? itemPath(t, old[oldRows[i]]) : null);
  const curP = at(t.cursor);
  const ancP = at(t.anchor);
  let [col, dir] = prefs.sort;
  if (col === "where" && !t.search) col = "name";
  const terms = fold(t.filter).split(/\s+/).filter(Boolean).map((x) => (/[*?]/.test(x)
    ? new RegExp(`^${x.split("*").map((piece) => piece.split("?").map((c) => c.replace(/[.+^${}()|[\]\\]/g, "\\$&")).join(".")).join(".*")}$`)
    : x));
  const idx = [];
  const items = t.items;
  const types = typeFilterOn(t) ? t.types : null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!prefs.hidden && it[1] & (F_HIDDEN | F_SYSTEM) && t.path !== "") continue;
    if (types && !types.has(kindOf(it).key)) continue;
    if (terms.length && !t.search) {
      const name = fold(it[0]);
      if (!terms.every((x) => (typeof x === "string" ? name.includes(x) : x.test(name)))) continue;
    }
    idx.push(i);
  }
  const byName = (a, b) => collator.compare(items[a][0], items[b][0]);
  const kinds = col === "type" ? new Map(idx.map((i) => [i, kindOf(items[i]).label])) : null;
  const cmp = {
    name: byName,
    where: (a, b) => collator.compare(items[a][4] ?? "", items[b][4] ?? "") || byName(a, b),
    date: (a, b) => items[a][3] - items[b][3] || byName(a, b),
    size: (a, b) => items[a][2] - items[b][2] || byName(a, b),
    type: (a, b) => collator.compare(kinds.get(a), kinds.get(b)) || collator.compare(extOf(items[a][0]), extOf(items[b][0])) || byName(a, b),
  }[col] ?? byName;
  // Agrupado por fecha: primero el tramo (Hoy, Ayer…), y dentro de cada tramo, carpetas primero si se quiere.
  const grouping = prefs.groups && col === "date" && t.path !== "" && !t.search;
  const now = Date.now() / 1000;
  const bucket = grouping ? new Map(idx.map((i) => [i, dateBucket(items[i][3], now)])) : null;
  if (t.path === "") idx.sort((a, b) => a - b);
  else idx.sort((a, b) => {
    if (bucket) {
      const ka = bucket.get(a)[0], kb = bucket.get(b)[0];
      if (ka !== kb) return dir * (ka - kb);
    }
    if (prefs.dirsFirst) {
      const da = items[a][1] & F_DIR, db = items[b][1] & F_DIR;
      if (da !== db) return db - da;
    }
    return dir * cmp(a, b);
  });
  t.groups = null;
  if (bucket && idx.length) {
    t.groups = [];
    let last = null;
    for (let r = 0; r < idx.length; r++) {
      const [key, label] = bucket.get(idx[r]);
      if (key !== last) {
        t.groups.push({ ri: r, label, n: 0 });
        last = key;
      }
      t.groups[t.groups.length - 1].n++;
    }
    t.groupAt = new Map(t.groups.map((g) => [g.ri, g]));
  }
  t.rows = idx;
  t.rowsOf = items;
  t.ver++;
  if (keep && (t.sel.size || curP || ancP)) {
    const live = new Map();
    for (let r = 0; r < idx.length; r++) live.set(itemPath(t, items[idx[r]]), r);
    if (t.sel.size) t.sel = new Set([...t.sel].filter((p) => live.has(p)));
    t.cursor = curP != null && live.has(curP) ? live.get(curP) : Math.min(t.cursor, idx.length - 1);
    t.anchor = ancP != null && live.has(ancP) ? live.get(ancP) : -1;
  } else {
    t.cursor = Math.min(t.cursor, idx.length - 1);
    t.anchor = Math.min(t.anchor, idx.length - 1);
  }
}

// Filtro por tipo, como el de Excel: en la cabecera «Tipo», una lista con los tipos que hay en la carpeta y
// cuántos hay de cada uno. Vale para la carpeta en la que se puso; al ir a otra, desaparece.
const typeFilterOn = (t) => Boolean(t?.types && t.typesFor === t.path && !t.search);

function typeCounts(t) {
  const counts = new Map();
  for (const it of t.items) {
    if (!prefs.hidden && it[1] & (F_HIDDEN | F_SYSTEM)) continue;
    const k = kindOf(it);
    const c = counts.get(k.key) ?? { key: k.key, label: k.key === "file" ? "Otros archivos" : k.label, icon: k.icon, n: 0 };
    c.n++;
    counts.set(k.key, c);
  }
  return [...counts.values()].sort((a, b) => (a.key === "dir" ? -1 : b.key === "dir" ? 1 : b.n - a.n || collator.compare(a.label, b.label)));
}

function setTypes(t, set) {
  const all = typeCounts(t).map((c) => c.key);
  t.types = set && set.size && set.size < all.length ? set : null;
  t.typesFor = t.path;
  rebuild(t);
  renderHead();
  paint(true);
  renderStatus();
  renderPreview();
}

function openTypeFilter(btn) {
  closeTypeFilter();
  const t = tab();
  if (!t?.path) return;
  const list = typeCounts(t);
  const on = typeFilterOn(t) ? t.types : null;
  const pop = document.createElement("div");
  pop.className = "fx-tf";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Filtrar por tipo");
  pop.innerHTML = html`<div class="tf-top"><button class="link" data-tf="all">Todos</button><button class="link" data-tf="none">Ninguno</button></div>
    <div class="tf-list">${raw(list.map((c) => html`<label class="tf-row"><input type="checkbox" class="check" data-k="${c.key}" ${raw(!on || on.has(c.key) ? "checked" : "")}><span class="ico" data-kind="${c.key}">${ic(c.icon, 15)}</span><span class="tf-l">${c.label}</span><span class="tf-n">${c.n.toLocaleString("es-ES")}</span></label>`).join(""))}</div>`;
  $(".fx", root).append(pop);
  const r = btn.getBoundingClientRect();
  const fr = $(".fx", root).getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(r.left - fr.left - 12, fr.width - pop.offsetWidth - 8))}px`;
  pop.style.top = `${r.bottom - fr.top + 4}px`;
  const read = () => new Set([...pop.querySelectorAll("input:checked")].map((x) => x.dataset.k));
  pop.addEventListener("change", () => setTypes(t, read()));
  pop.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tf]");
    if (!b) return;
    for (const x of pop.querySelectorAll("input")) x.checked = b.dataset.tf === "all";
    setTypes(t, b.dataset.tf === "all" ? null : read());
  });
  // «Solo este tipo»: doble clic en una fila.
  pop.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".tf-row");
    if (!row) return;
    for (const x of pop.querySelectorAll("input")) x.checked = x.dataset.k === row.querySelector("input").dataset.k;
    setTypes(t, read());
  });
  setTimeout(() => document.addEventListener("pointerdown", tfOutside, true), 0);
  document.addEventListener("keydown", tfKey, true);
}
function tfOutside(e) {
  if (!e.target.closest(".fx-tf, [data-a='type-filter']")) closeTypeFilter();
}
function tfKey(e) {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  closeTypeFilter();
}
function closeTypeFilter() {
  $(".fx-tf", root)?.remove();
  document.removeEventListener("pointerdown", tfOutside, true);
  document.removeEventListener("keydown", tfKey, true);
}

function setSort(col) {
  if (col === "info") return; // duración y medidas se leen solo para lo que se ve: no se puede ordenar por ellas
  prefs.sort = prefs.sort[0] === col ? [col, -prefs.sort[1]] : [col, col === "date" || col === "size" ? -1 : 1];
  const t = tab();
  rebuild(t);
  renderHead();
  paint();
  if (t.cursor >= 0) scrollTo(t.cursor);
  persist();
}

// Columnas -----------------------------------------------------------------------------------------------------
function colsFor(t) {
  const out = ["name"];
  if (t?.search) out.push("where");
  for (const k of OPTIONAL) if (!prefs.hide.includes(k)) out.push(k);
  return out;
}
const colW = (k) => clamp(Math.round(prefs.cols?.[k] ?? COLS[k].def), COLS[k].min, COLS[k].max);

/** Los anchos van en variables CSS: arrastrar un borde no repinta ninguna fila. */
function applyCols() {
  const ws = colsFor(tab()).map(colW);
  const fx = $(".fx", root);
  fx.style.setProperty("--col-tpl", ws.map((w) => `${w}px`).join(" "));
  fx.style.setProperty("--col-w", `${ws.reduce((a, b) => a + b, 0)}px`);
}

function startResize(e, key) {
  e.preventDefault();
  const x0 = e.clientX;
  const w0 = colW(key);
  const fx = $(".fx", root);
  fx.classList.add("resizing");
  const move = (ev) => {
    prefs.cols = { ...prefs.cols, [key]: clamp(Math.round(w0 + ev.clientX - x0), COLS[key].min, COLS[key].max) };
    applyCols();
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    fx.classList.remove("resizing");
    persist();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function cellText(t, it, key) {
  if (key === "name") return labelOf(t, it);
  if (key === "where") return whereOf(t, it);
  if (key === "date") return it[3] ? dateFmt.format(it[3] * 1000) : "";
  if (key === "type") return kindOf(it).label;
  if (key === "info") return infoOf(t, it);
  return isDir(it) ? dirSizeText(t, it) : fmtSize(it[2]);
}

const dirKey = (t, it) => `${itemPath(t, it).toLowerCase()}|${it[3]}`;
const infoKey = (t, it) => `${itemPath(t, it).toLowerCase()}|${it[3]}|${it[2]}`;
function dirSizeText(t, it) {
  const r = dirSizes.get(dirKey(t, it));
  return r ? `${r.partial ? "> " : ""}${fmtSize(r.size)}` : "";
}
const infoOf = (t, it) => (isDir(it) ? "" : mediaInfo.get(infoKey(t, it)) ?? "");

/** Pide lo que falta de las filas pintadas: tamaños de carpeta (dos a la vez, como mucho 8 s cada una) y
 *  duraciones o resoluciones (en tandas). Lo que está solo en la nube no se lee: lo descargaría. */
let fillFor = null;
function fillColumns(t, from, to) {
  if (!t || t.path === "" || t.path === null) return;
  // Otra carpeta: lo que quedaba en cola de la anterior ya no interesa.
  if (fillFor !== t.path) {
    fillFor = t.path;
    dropQueues();
  }
  const keys = colsFor(t);
  const wantSize = keys.includes("size") && prefs.dirSizes !== false;
  const wantInfo = keys.includes("info");
  if (!wantSize && !wantInfo) return;
  const infoPaths = [];
  for (let r = from; r <= to && r < t.rows.length; r++) {
    const it = t.items[t.rows[r]];
    if (!it) continue;
    if (isDir(it)) {
      const k = dirKey(t, it);
      if (wantSize && !dirSizes.has(k) && !pendingDir.has(k)) {
        pendingDir.add(k);
        dirQueue.push([k, itemPath(t, it)]);
      }
    } else if (wantInfo && !(it[1] & F_CLOUD) && INFO_KINDS.has(kindOf(it).key)) {
      const k = infoKey(t, it);
      if (!mediaInfo.has(k) && !pendingInfo.has(k)) {
        pendingInfo.add(k);
        infoPaths.push([k, itemPath(t, it)]);
      }
    }
  }
  if (infoPaths.length) infoQueue.push(...infoPaths);
  pumpDirs();
  pumpInfo();
}
const dirQueue = [];
const infoQueue = [];
function dropQueues() {
  for (const [k] of dirQueue) pendingDir.delete(k); // sin esto, al volver no se pedirían otra vez
  for (const [k] of infoQueue) pendingInfo.delete(k);
  dirQueue.length = 0;
  infoQueue.length = 0;
}
function refillSoon() {
  if (fillTimer) return;
  fillTimer = setTimeout(() => {
    fillTimer = 0;
    painted = null;
    if (visible) paint();
  }, 120);
}
function pumpDirs() {
  while (dirBusy < 2 && dirQueue.length) {
    const [k, p] = dirQueue.pop(); // las últimas pedidas (lo que se ve ahora) primero
    dirBusy++;
    api.fs_size(p, 8).then((r) => {
      dirSizes.set(k, { size: r?.size ?? 0, partial: Boolean(r?.partial) });
    }, () => dirSizes.set(k, { size: 0, partial: true })).finally(() => {
      dirBusy--;
      pendingDir.delete(k);
      refillSoon();
      pumpDirs();
    });
  }
}
function pumpInfo() {
  if (infoBusy || !infoQueue.length) return;
  infoBusy = true;
  const batch = infoQueue.splice(-40); // lo último pedido es lo que se ve
  api.fs_media_info(batch.map(([, p]) => p)).then((res) => {
    for (const [k, p] of batch) mediaInfo.set(k, res?.[p] ?? "");
  }, () => { for (const [k] of batch) mediaInfo.set(k, ""); }).finally(() => {
    for (const [k] of batch) pendingInfo.delete(k);
    infoBusy = false;
    refillSoon();
    pumpInfo();
  });
}

let measure = null;
/** Doble clic en el borde: la columna se ajusta a su texto más largo (como en el Explorador). */
function autofit(key, save = true) {
  const t = tab();
  if (!t?.rows) return;
  measure ??= document.createElement("canvas").getContext("2d");
  const fontOf = (sel, fallback) => {
    const el = $(sel, root);
    if (!el) return fallback;
    const cs = getComputedStyle(el);
    return `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  };
  measure.font = fontOf(".fx-head .hc button", "500 12.5px Barlow");
  let w = measure.measureText(COLS[key].label).width + 34; // cabecera, flecha de orden y asa
  measure.font = fontOf(key === "name" ? ".fx-row .nm" : `.fx-row .c-${key}`, key === "name" ? "400 14px Barlow" : "400 12.5px Barlow");
  let texts = t.rows.map((k) => cellText(t, t.items[k], key));
  if (texts.length > 400) texts = texts.sort((a, b) => b.length - a.length).slice(0, 400); // las más largas bastan
  const extra = key === "name" ? 17 + 10 + 30 + 14 : 20; // icono, hueco, nube o punto, margen
  for (const s of texts) w = Math.max(w, measure.measureText(s).width + extra);
  prefs.cols = { ...prefs.cols, [key]: clamp(Math.ceil(w), COLS[key].min, Math.min(COLS[key].max, 900)) };
  applyCols();
  if (save) persist();
}

function autofitAll() {
  for (const k of colsFor(tab())) autofit(k, false);
  persist();
}

function toggleCol(key) {
  prefs.hide = prefs.hide.includes(key) ? prefs.hide.filter((x) => x !== key) : [...prefs.hide, key];
  renderHead();
  paint(true);
  persist();
}

function resetCols() {
  prefs.cols = {};
  prefs.hide = [];
  renderHead();
  paint(true);
  persist();
}

// Pintado -----------------------------------------------------------------------------------------------------
function renderAll() {
  $(".fx", root).dataset.view = effView();
  renderTabs();
  renderPath();
  renderHead();
  renderSide();
  renderStatus();
  renderPreview();
  patchNav();
}

function patchNav() {
  const t = tab();
  $('[data-a="back"]', root).disabled = !t || (t.hi <= 0 && !t.search);
  $('[data-a="fwd"]', root).disabled = !t || t.hi >= t.hist.length - 1;
  $('[data-a="up"]', root).disabled = !t || (t.parent == null && !t.search);
  $('[data-a="newdir"]', root).disabled = !t || !t.path || Boolean(t.search);
}

function renderTabs() {
  const bar = $(".fx-tabs", root);
  bar.innerHTML = tabs.map((t, i) => html`<div class="fx-tab" role="tab" data-i="${i}" ${raw(i === cur ? 'aria-selected="true"' : "")} title="${t.path ?? ""}">
    <span class="tn">${t.path === "" ? "Este equipo" : t.path ? basename(t.path.replace(/\\$/, "")) || t.path : "…"}</span>
    ${raw(tabs.length > 1 ? html`<button class="tx" data-close="${i}" aria-label="Cerrar">${ic("x", 13)}</button>` : "")}</div>`).join("")
    + html`<button class="tadd" data-a="newtab" title="Nueva pestaña (Ctrl+T)">${ic("plus", 15)}</button>`;
}

function renderPath() {
  const t = tab();
  const el = $(".fx-path", root);
  const old = $("input", el);
  if (old) old._dead = true; // al vaciar el contenedor, el campo pierde el foco: que su aviso no haga nada
  if (t.search) {
    el.innerHTML = html`<span class="crumb-static">${ic("folder-search", 14)}Resultados de «${t.search.q}» en ${t.path === "" ? "Este equipo" : basename(t.path.replace(/\\$/, "")) || t.path} y sus subcarpetas</span>`;
    el.scrollLeft = 0;
    return;
  }
  const crumbs = [{ label: "Este equipo", path: "" }];
  if (t.path) {
    const m = t.path.match(/^([A-Za-z]:)\\?(.*)$/);
    if (m) {
      let acc = `${m[1]}\\`;
      crumbs.push({ label: m[1], path: acc });
      for (const part of m[2].split("\\").filter(Boolean)) {
        acc = join(acc, part);
        crumbs.push({ label: part, path: acc });
      }
    } else {
      // \\servidor\recurso\carpeta: el recurso es la raíz
      const parts = t.path.replace(/^\\\\/, "").split("\\").filter(Boolean);
      let acc = parts.length >= 2 ? `\\\\${parts[0]}\\${parts[1]}` : t.path;
      crumbs.push({ label: parts.length >= 2 ? `\\\\${parts[0]}\\${parts[1]}` : t.path, path: acc });
      for (const part of parts.slice(2)) {
        acc = join(acc, part);
        crumbs.push({ label: part, path: acc });
      }
    }
  }
  // Cada «›» despliega las subcarpetas de la miga anterior (como en el Explorador).
  el.innerHTML = crumbs.map((c, i) => html`<button class="crumb" data-go="${c.path}" ${raw(i === crumbs.length - 1 ? 'aria-current="true"' : "")}>${c.label}</button><button class="cs" data-sub="${c.path}" title="Subcarpetas">${ic("chevron-right", 13)}</button>`).join("") + '<span class="crumb-end"></span>';
  el.scrollLeft = el.scrollWidth;
}

function editPath() {
  const t = tab();
  const el = $(".fx-path", root);
  el.innerHTML = html`<input class="path-input" value="${t.path ?? ""}" spellcheck="false" aria-label="Ruta">`;
  const input = $("input", el);
  input.focus();
  input.select();
  input.scrollLeft = input.scrollWidth; // con rutas largas, lo que importa es el final
  const done = async (commit) => {
    if (!input.isConnected || input._dead) return;
    const text = input.value.trim();
    if (!commit || text === t.path) return renderPath();
    const res = await api.fs_resolve(text, t.path ?? "");
    if (t !== tab() || !tabs.includes(t)) return;
    if (!res.ok) {
      toast(res.error, { error: true });
      return renderPath();
    }
    if (res.kind === "file") go(res.dir, { select: [res.path], t });
    else go(res.path, { t });
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") done(true);
    else if (e.key === "Escape") { renderPath(); $(".fx-list", root).focus(); }
    e.stopPropagation();
  });
  input.addEventListener("blur", () => done(false));
}

async function crumbMenu(btn) {
  const p = btn.dataset.sub;
  const res = await api.fs_list(p);
  if (!res.ok) return toast(res.error, { error: true });
  const subs = p === ""
    ? itemsOf(res).map((it) => ({ label: it[5], path: it[0], icon: it[6]?.kind === "removable" ? "usb" : "hard-drive" }))
    : res.items.filter((it) => it[1] & F_DIR && (prefs.hidden || !(it[1] & (F_HIDDEN | F_SYSTEM))))
      .sort((a, b) => collator.compare(a[0], b[0])).map((it) => ({ label: it[0], path: join(res.path, it[0]), icon: "folder" }));
  const r = btn.getBoundingClientRect();
  const here = tab().path?.toLowerCase();
  openMenu(r.left - 6, r.bottom + 4, subs.length
    ? subs.slice(0, 400).map((s) => ({ label: s.label, icon: s.icon, on: here?.startsWith(s.path.toLowerCase()), run: () => go(s.path) }))
    : [{ label: "Sin subcarpetas", disabled: true }]);
}

function renderHead() {
  const head = $(".fx-head", root);
  const t = tab();
  layoutVer++;
  applyCols();
  head.hidden = effView() === "grid" || !t || t.path === "";
  if (head.hidden) return;
  const [col, dir] = prefs.sort;
  head.innerHTML = `<div class="fx-head-in">${colsFor(t).map((k) => html`<div class="hc" data-col="${k}"><button data-sort="${k}" ${raw(col === k ? `aria-sort="${dir > 0 ? "ascending" : "descending"}"` : "")}><span>${COLS[k].label}</span>${raw(col === k ? ic(dir > 0 ? "chevron-up" : "chevron-down", 13).__raw : "")}</button>${raw(k === "type" ? html`<button class="hf${typeFilterOn(t) ? " on" : ""}" data-a="type-filter" aria-label="Filtrar por tipo">${ic("list-filter", 13)}</button>` : "")}<span class="rz" data-rz="${k}" title="Arrastra para cambiar el ancho · doble clic para ajustarlo"></span></div>`).join("")}</div>`;
  head.scrollLeft = $(".fx-list", root).scrollLeft;
}

/** Separadores de la pestaña, si se ven (solo en la vista de lista). */
const groupsOf = (t) => (effView() === "list" && t?.groups?.length ? t.groups : null);

/** Dónde empieza la fila `ri` (con los separadores que tiene encima). */
function yOf(t, ri) {
  let y = ri * ROW_H;
  const g = groupsOf(t);
  if (g) for (const x of g) {
    if (x.ri > ri) break;
    y += HDR_H;
  }
  return y;
}

/** La fila que hay a la altura `y` (en un separador, la primera de su grupo). */
function riAt(t, y) {
  const g = groupsOf(t);
  if (!g) return Math.floor(y / ROW_H);
  for (let k = 0; k < g.length; k++) {
    const top = g[k].ri * ROW_H + (k + 1) * HDR_H;
    const end = k + 1 < g.length ? g[k + 1].ri * ROW_H + (k + 1) * HDR_H : Infinity;
    if (y < top) return g[k].ri;
    if (y < end) return Math.floor((y - (k + 1) * HDR_H) / ROW_H);
  }
  return t.rows.length - 1;
}

function colsNow() {
  if (effView() !== "grid") return 1;
  return Math.max(1, Math.floor(($(".fx-list", root).clientWidth - 16) / TILE_W));
}

function whereOf(t, it) {
  const dir = it[4] ?? "";
  const base = (t.path ?? "").replace(/\\$/, "");
  if (dir.toLowerCase() === base.toLowerCase() || dir.toLowerCase() === (t.path ?? "").toLowerCase()) return "(aquí)";
  return dir.toLowerCase().startsWith(`${base.toLowerCase()}\\`) ? dir.slice(base.length + 1) : dir;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function rowHTML(t, ri, grid, cols, now) {
  const it = t.items[t.rows[ri]];
  const path = itemPath(t, it);
  const k = kindOf(it);
  const sel = t.sel.has(path);
  const cls = ["fx-row"];
  if (sel) cls.push("sel");
  if (ri === t.cursor) cls.push("cur");
  if (it[1] & (F_HIDDEN | F_SYSTEM) || clipCut.has(path)) cls.push("dim");
  const label = labelOf(t, it);
  const attrs = `data-i="${ri}" role="option" aria-selected="${sel}"`;
  const cloud = it[1] & F_CLOUD ? `<span class="cloud" title="Solo en la nube (OneDrive)">${ic("cloud", 12).__raw}</span>` : "";
  const fresh = !isDir(it) && t.path !== "" && it[3] && now - it[3] < FRESH_S && now >= it[3] ? '<i class="fx-new" title="Cambiado hace un momento"></i>' : "";
  if (grid) {
    const thumb = THUMB_KINDS.has(k.key) && thumbBase
      ? `<img data-src="${thumbBase}/thumb/x?p=${encodeURIComponent(path)}&s=192&v=${it[3]}-${it[2]}" alt="" draggable="false">` : sysIcon(path, it, 96);
    const tip = t.search ? path : label;
    return `<div class="${cls.join(" ")}" ${attrs} title="${esc(tip)}"><div class="tile-art" data-kind="${k.key}" draggable="true"><span class="ico" data-kind="${k.key}">${ic(k.icon, 34).__raw}</span>${thumb}</div><span class="tile-name" draggable="true">${esc(label)}</span>${cloud}${fresh}</div>`;
  }
  if (t.path === "") { // Este equipo: cada unidad con su barra de uso
    const d = it[6] ?? {};
    const used = d.total ? Math.round(((d.total - d.free) / d.total) * 100) : 0;
    const icon = d.kind === "removable" ? "usb" : d.kind === "optical" ? "disc-3" : d.kind === "network" ? "globe" : "hard-drive";
    const space = d.total ? `<span class="dbar"><i style="width:${used}%"></i></span><span class="dfree">${fmtSize(d.free)} libres de ${fmtSize(d.total)}</span>` : "";
    return `<div class="${cls.join(" ")} drive" ${attrs}><span class="c-name"><span class="grab"><span class="ico" data-kind="drive">${ic(icon, 17).__raw}</span><span class="nm">${esc(label)}</span></span></span><span class="c-drive">${space}</span></div>`;
  }
  let out = `<div class="${cls.join(" ")}" ${attrs}>`;
  for (const key of cols) {
    if (key === "name") out += `<span class="c-name"><span class="grab" draggable="true"><span class="ico" data-kind="${k.key}">${ic(k.icon, 17).__raw}${sysIcon(path, it, 32)}</span><span class="nm" title="${esc(label)}">${esc(label)}</span></span>${fresh}${cloud}</span>`;
    else if (key === "where") out += `<span class="c-where" title="${esc(it[4] ?? "")}">${esc(whereOf(t, it))}</span>`;
    else if (key === "date") out += `<span class="c-date">${it[3] ? dateFmt.format(it[3] * 1000) : ""}</span>`;
    else if (key === "type") out += `<span class="c-type">${esc(k.label)}</span>`;
    else if (key === "info") out += `<span class="c-info">${esc(infoOf(t, it))}</span>`;
    else out += `<span class="c-size">${isDir(it) ? dirSizeText(t, it) : fmtSize(it[2])}</span>`;
  }
  return `${out}</div>`;
}

/** Pinta las filas visibles. Si lo pintado sigue valiendo (misma ventana de filas, mismos datos), solo
 *  cambia las clases de selección: así los nodos no se sustituyen entre los dos clics de un doble clic
 *  y las miniaturas no parpadean al seleccionar. */
function paint(force = false) {
  const t = tab();
  if (!t) return;
  if (t.path === null) { // cargando una pestaña nueva: fuera las filas de la anterior
    $(".fx-win", root).innerHTML = "";
    painted = null;
    return;
  }
  if (renaming?.isConnected) return; // repintar ahora destruiría el campo de «cambiar nombre»
  const list = $(".fx-list", root);
  const win = $(".fx-win", root);
  const spacer = $(".fx-spacer", root);
  const grid = effView() === "grid";
  const cols = grid ? colsNow() : 1;
  const rowH = grid ? TILE_H : ROW_H;
  miniSoon();
  if (QL?.isQuickLookDocked() && (t !== qlTab || t.rows !== qlRows)) syncDock(); // otro orden, filtro o carpeta
  const lines = Math.ceil(t.rows.length / cols);
  const vis = Math.ceil(list.clientHeight / rowH);
  const groups = grid ? null : groupsOf(t);
  const top = groups ? riAt(t, list.scrollTop) : Math.floor(list.scrollTop / rowH);
  // Se pinta por bloques de 8 líneas con margen: al desplazar no se rehace todo en cada fila.
  const first = Math.max(0, Math.floor((top - 4) / 8) * 8);
  const last = Math.min(lines - 1, first + vis + 16);
  const empty = $(".fx-empty", root);
  empty.hidden = t.rows.length > 0;
  if (!t.rows.length) {
    empty.innerHTML = t.search ? (t.search.done ? "Sin resultados en esta carpeta ni en sus subcarpetas." : "Buscando…")
      : t.filter ? "Ninguno coincide. <b>Intro</b> busca también en las subcarpetas." : t.loading ? "" : "Esta carpeta está vacía.";
  }
  const same = !force && painted && painted.t === t && painted.ver === t.ver && painted.first === first && painted.last === last
    && painted.cols === cols && painted.grid === grid && painted.clip === clipVer && painted.layout === layoutVer && win.childElementCount;
  if (same) return patchRows(t);
  spacer.style.height = `${(groups ? yOf(t, t.rows.length) : lines * rowH) + 8}px`;
  const keys = colsFor(t);
  const now = Date.now() / 1000;
  const out = [];
  for (let r = first * cols; r < Math.min(t.rows.length, (last + 1) * cols); r++) {
    const g = groups && t.groupAt.get(r);
    if (g) out.push(`<div class="fx-grp"><span>${esc(g.label)}</span><i>${g.n.toLocaleString("es-ES")}</i></div>`);
    out.push(rowHTML(t, r, grid, keys, now));
  }
  win.style.transform = `translateY(${groups ? yOf(t, first) - (t.groupAt.has(first) ? HDR_H : 0) : first * rowH}px)`;
  win.style.setProperty("--cols", String(cols));
  win.innerHTML = out.join("");
  painted = { t, ver: t.ver, first, last, cols, grid, clip: clipVer, layout: layoutVer };
  if (!grid) fillColumns(t, first, last);
  if (grid || win.querySelector("img[data-src]")) {
    setTimeout(() => {
      for (const img of $$("img[data-src]", win)) {
        const src = img.dataset.src;
        img.removeAttribute("data-src");
        img.onload = () => img.classList.add("ok");
        img.onerror = () => img.remove();
        img.src = src;
        if (img.complete && img.naturalWidth) img.classList.add("ok", "now"); // ya en caché: sin fundido
      }
    }, 60);
  }
}

function patchRows(t) {
  for (const el of $(".fx-win", root).children) {
    const ri = Number(el.dataset.i);
    const it = t.items[t.rows[ri]];
    if (!it) continue;
    const sel = t.sel.has(itemPath(t, it));
    el.classList.toggle("sel", sel);
    el.classList.toggle("cur", ri === t.cursor);
    el.setAttribute("aria-selected", String(sel));
  }
}

let paintRaf = 0;
function paintSoon() {
  if (paintRaf) return;
  paintRaf = requestAnimationFrame(() => { paintRaf = 0; paint(); });
}

function renderStatus() {
  const t = tab();
  const el = $(".fx-status", root);
  if (!t || t.path === null) return void (el.textContent = "");
  if (op) {
    const pct = op.total ? Math.floor((op.done / op.total) * 100) : 0;
    el.innerHTML = html`<span>${op.label}: ${op.done.toLocaleString("es-ES")} de ${op.total.toLocaleString("es-ES")} · ${pct} %</span><span class="fx-prog" style="--p:${pct}%"></span><button class="fx-tg" data-a="op-cancel">${ic("x", 13)}Cancelar</button><span class="spacer"></span>`;
    return;
  }
  const n = t.rows.length;
  const parts = [];
  let prog = "";
  if (t.search) {
    const s = t.search;
    parts.push(`${many(n, "resultado", "resultados")}${s.done ? "" : "…"}`);
    // El total es el de la última búsqueda completa en esa carpeta (lo recuerda el backend) y se fija al empezar:
    // la barra solo avanza. Contarlo antes costaría tanto como la búsqueda y retrasaría los resultados, así que
    // la primera vez en una carpeta no hay barra, solo el contador. Si la carpeta ha crecido desde entonces, la
    // barra espera en el 99 % y el texto lo dice.
    const fmt = (v) => v.toLocaleString("es-ES");
    if (!s.done && s.total && s.fixed === undefined) s.fixed = s.total;
    const total = s.fixed ?? 0;
    if (s.done) {
      if (s.scanned) parts.push(`${fmt(s.scanned)} revisados`);
    } else if (total) {
      const pct = Math.min(99, Math.floor((s.scanned / total) * 100));
      parts.push(s.scanned <= total ? `${fmt(s.scanned)} / ${fmt(total)} · ${pct} %` : `${fmt(s.scanned)} revisados (más que los ${fmt(total)} de la última vez)`);
      prog = `<span class="fx-prog" style="--p:${pct}%"></span>`;
    } else {
      parts.push(`${fmt(s.scanned)} revisados · primera búsqueda aquí: la próxima vez verás cuánto falta`);
    }
    if (s.limited) parts.push("límite alcanzado: afina la búsqueda");
  } else parts.push(many(n, "elemento", "elementos"));
  const typeNote = typeFilterOn(t) ? html`<button class="fx-tg on" data-a="type-clear">${ic("list-filter", 13)}Solo ${[...t.types].map((k) => (KINDS.find((x) => x[0] === k)?.[3] ?? (k === "dir" ? "carpetas" : "otros")).toLowerCase()).join(", ")} · quitar</button>` : "";
  if (t.sel.size) {
    let bytes = 0; // un solo recorrido: con 20 000 seleccionados, buscar uno a uno tardaría minutos
    for (const k of t.rows) {
      const it = t.items[k];
      if (!isDir(it) && t.sel.has(itemPath(t, it))) bytes += it[2];
    }
    parts.push(`${t.sel.size.toLocaleString("es-ES")} seleccionados${bytes ? ` · ${fmtSize(bytes)}` : ""}`);
  }
  const free = t.total ? `${fmtSize(t.free)} libres de ${fmtSize(t.total)}` : "";
  const tg = (a, on, label) => html`<button class="fx-tg" data-a="${a}" aria-pressed="${on}">${ic(on ? "check" : "minus", 13)}${label}</button>`;
  const toggles = t.path === "" ? "" : [
    tg("dirs-first", prefs.dirsFirst, "Carpetas primero"),
    effView() === "list" ? tg("groups", prefs.groups && prefs.sort[0] === "date", "Por fecha") : "",
    tg("mini", prefs.mini, "Minimapa"),
  ].join("");
  el.innerHTML = html`<span>${parts.join(" · ")}</span>${raw(prog)}${raw(typeNote)}<span class="spacer"></span>${raw(toggles ? `<span class="fx-tgs">${toggles}</span>` : "")}<span>${free}</span>`;
}

// Barra lateral --------------------------------------------------------------------------------------------------
function renderSide() {
  const side = $(".fx-side", root);
  const t = tab();
  const here = t?.path?.toLowerCase() ?? null;
  const row = (p, label, icon, extra = "") => html`<button class="pl${here === p.toLowerCase() ? " on" : ""}" data-go="${p}" data-drop="${p}" title="${p}">${ic(icon, 16)}<span>${label}</span>${raw(extra)}</button>`;
  const pins = (prefs.pins ?? []).map((p) => row(p, basename(p.replace(/\\$/, "")) || p, "pin", html`<span class="unpin" data-unpin="${p}" title="Quitar de la barra lateral">${ic("x", 12)}</span>`));
  const drives = (places.drives ?? []).map((d) => {
    const used = d.total ? Math.round(((d.total - d.free) / d.total) * 100) : 0;
    const label = `${d.path.slice(0, 2)} ${d.label || ""}`.trim();
    return row(d.path, label, d.kind === "removable" ? "usb" : d.kind === "optical" ? "disc-3" : "hard-drive",
      d.total ? html`<span class="bar" title="${fmtSize(d.free)} libres de ${fmtSize(d.total)}"><i style="width:${used}%"></i></span>` : "");
  });
  // Recientes: las últimas carpetas visitadas (de las visitas que ya se guardan para Ctrl+P), sin las ancladas.
  // Tampoco las que ya están en Carpetas ni las raíces de las unidades: aquí, solo lo que no tiene acceso directo.
  const pinned = new Set([...(prefs.pins ?? []), ...(places.known ?? []).map((k) => k.path), ...(places.drives ?? []).map((d) => d.path)].map((p) => p.toLowerCase()));
  const recent = Object.values(prefs.visits ?? {})
    .filter((v) => v?.p && v.at && !pinned.has(v.p.toLowerCase()))
    .sort((a, b) => b.at - a.at)
    .slice(0, RECENT_N)
    .map((v) => row(v.p, basename(v.p.replace(/\\$/, "")) || v.p, "history", html`<span class="unpin" data-unrecent="${v.p}" aria-label="Quitar de Recientes">${ic("x", 12)}</span>`));
  side.innerHTML = html`
    ${raw(row("", "Este equipo", "monitor"))}
    ${raw(pins.length ? html`<h3>Anclados</h3>${raw(pins.join(""))}` : "")}
    ${raw(recent.length ? html`<h3>Recientes</h3>${raw(recent.join(""))}` : "")}
    <h3>Carpetas</h3>${raw((places.known ?? []).map((k) => row(k.path, k.name, k.icon)).join(""))}
    <h3>Unidades</h3>${raw(drives.join(""))}`;
}

// Panel de detalles -----------------------------------------------------------------------------------------------------
function renderPreview() {
  if (QL?.isQuickLookDocked()) syncDock();
  const el = $(".fx-prev", root);
  if (!prefs.preview) return void (el.innerHTML = "");
  const t = tab();
  const paths = [...t.sel];
  if (paths.length !== 1) {
    el.innerHTML = html`<div class="pv-empty">${raw(paths.length ? `<b>${paths.length.toLocaleString("es-ES")}</b> seleccionados` : "Selecciona un archivo para ver sus detalles.")}</div>`;
    return;
  }
  const it = t.items.find((x) => itemPath(t, x) === paths[0]);
  if (!it) return void (el.innerHTML = "");
  const k = kindOf(it);
  const art = THUMB_KINDS.has(k.key) && thumbBase ? html`<img src="${thumbBase}/thumb/x?p=${encodeURIComponent(paths[0])}&s=320&v=${it[3]}-${it[2]}" alt="" onerror="this.remove()">`
    : ICON_KINDS.has(k.key) && thumbBase ? html`<img class="sico" src="${thumbBase}/thumb/x?p=${encodeURIComponent(paths[0])}&s=128&v=${it[3]}-${it[2]}" alt="" onerror="this.remove()">` : "";
  el.innerHTML = html`<div class="pv-art" data-kind="${k.key}"><span class="ico" data-kind="${k.key}">${ic(k.icon, 44)}</span>${raw(art)}</div>
    <h2 class="pv-name">${labelOf(t, it)}</h2><p class="pv-kind">${k.label}</p>
    <dl class="pv-meta">
      ${raw(isDir(it) ? html`<div><dt>Tamaño</dt><dd class="dsize">${raw(sizes.has(paths[0].toLowerCase()) ? sizeText(sizes.get(paths[0].toLowerCase())) : '<button class="link" data-a="calc">Calcular</button>')}</dd></div>` : html`<div><dt>Tamaño</dt><dd>${fmtSize(it[2])}</dd></div>`)}
      ${raw(!isDir(it) && INFO_KINDS.has(k.key) ? html`<div><dt>${k.key === "image" ? "Medidas" : "Duración"}</dt><dd class="dinfo">${it[1] & F_CLOUD ? "Solo en la nube" : infoOf(t, it) || "…"}</dd></div>` : "")}
      ${raw(it[3] ? html`<div><dt>Modificado</dt><dd>${dateFmt.format(it[3] * 1000)}</dd></div>` : "")}
      <div><dt>Ruta</dt><dd class="mono">${paths[0]}</dd></div>
      ${raw(!isDir(it) && t.path !== "" ? '<div><dt>SHA-256</dt><dd class="dhash mono"><button class="link" data-a="hash">Calcular</button></dd></div>' : "")}
    </dl>
    <div class="pv-actions"><button class="btn" data-a="open">${ic(isDir(it) ? "folder-open" : "eye", 15)}Abrir</button><button class="btn ghost" data-a="props">${ic("info", 15)}Propiedades</button></div>`;
  // Duración o medidas, si aún no se habían leído (la columna puede estar oculta).
  if (!isDir(it) && INFO_KINDS.has(k.key) && !(it[1] & F_CLOUD) && !mediaInfo.has(infoKey(t, it))) {
    const key = infoKey(t, it);
    api.fs_media_info([paths[0]]).then((r) => {
      mediaInfo.set(key, r?.[paths[0]] ?? "");
      const dd = $(".dinfo", root);
      if (dd && [...tab().sel][0] === paths[0]) dd.textContent = mediaInfo.get(key) || "—";
    });
  }
}

async function calcSize() {
  const t = tab();
  const [p] = [...t.sel];
  const dd = $(".dsize", root);
  if (!p || !dd) return;
  const mine = ++sizeSeq;
  dd.textContent = "Calculando…";
  const res = await api.fs_size(p);
  if (!res.partial) sizes.set(p.toLowerCase(), res);
  if (mine !== sizeSeq || !dd.isConnected) return;
  dd.textContent = sizeText(res);
}

const sizeText = (res) => `${fmtSize(res.size)} · ${many(res.files, "archivo", "archivos")}${res.partial ? " (parcial)" : ""}`;

async function calcHash() {
  const t = tab();
  const [p] = [...t.sel];
  const dd = $(".dhash", root);
  if (!p || !dd) return;
  const mine = ++sizeSeq;
  dd.textContent = "Calculando…";
  const res = await api.fs_hash(p, "sha256");
  if (mine !== sizeSeq || !dd.isConnected) return;
  dd.textContent = res.ok ? res.hash : res.error;
}

// Selección --------------------------------------------------------------------------------------------------------
function selectedItems() {
  const t = tab();
  return t.rows.map((k) => t.items[k]).filter((it) => t.sel.has(itemPath(t, it)));
}
const selectedPaths = () => [...tab().sel];

function setCursor(ri, { extend = false, keep = false, add = false, scroll = true } = {}) {
  const t = tab();
  if (!t.rows.length) return;
  ri = clamp(ri, 0, t.rows.length - 1);
  if (extend) {
    const a = clamp(t.anchor < 0 ? 0 : t.anchor, 0, t.rows.length - 1);
    t.anchor = a;
    t.sel = add ? new Set(t.sel) : new Set();
    for (let i = Math.min(a, ri); i <= Math.max(a, ri); i++) t.sel.add(itemPath(t, t.items[t.rows[i]]));
  } else if (!keep) {
    t.sel = new Set([itemPath(t, t.items[t.rows[ri]])]);
    t.anchor = ri;
  }
  t.cursor = ri;
  if (scroll) scrollTo(ri);
  paint();
  renderStatus();
  renderPreview();
}

function selectAll() {
  const t = tab();
  t.sel = new Set(t.rows.map((r) => itemPath(t, t.items[r])));
  paint();
  renderStatus();
  renderPreview();
}

function invertSelection() {
  const t = tab();
  const next = new Set();
  for (const r of t.rows) {
    const p = itemPath(t, t.items[r]);
    if (!t.sel.has(p)) next.add(p);
  }
  t.sel = next;
  paint();
  renderStatus();
  renderPreview();
}

function selectSameKind() {
  const t = tab();
  const kinds = new Set(selectedItems().map((it) => (isDir(it) ? "/" : extOf(it[0]))));
  t.sel = new Set(t.rows.map((r) => t.items[r]).filter((it) => kinds.has(isDir(it) ? "/" : extOf(it[0]))).map((it) => itemPath(t, it)));
  paint();
  renderStatus();
  renderPreview();
}

function scrollTo(ri, center = false) {
  const list = $(".fx-list", root);
  const grid = effView() === "grid";
  const cols = grid ? colsNow() : 1;
  const rowH = grid ? TILE_H : ROW_H;
  const t = tab();
  const groups = grid ? null : groupsOf(t);
  const top = groups ? yOf(t, ri) : Math.floor(ri / cols) * rowH;
  if (center) list.scrollTop = Math.max(0, top - list.clientHeight / 2 + rowH / 2);
  else if (top < list.scrollTop) list.scrollTop = top - (groups && t.groupAt.has(ri) ? HDR_H : 0);
  else if (top + rowH > list.scrollTop + list.clientHeight - 8) list.scrollTop = top + rowH - list.clientHeight + 8;
}

// Selección por recuadro: arrastrar desde un hueco (o desde una fila, fuera del icono y el nombre).
// Se calcula con índices y geometría, no con el DOM: vale igual con 20 000 filas virtualizadas.
function startBand(e) {
  const t = tab();
  const list = $(".fx-list", root);
  const r = list.getBoundingClientRect();
  if (!t || t.path === null || e.clientX - r.left >= list.clientWidth || e.clientY - r.top >= list.clientHeight) return; // barras de desplazamiento
  const x0 = e.clientX - r.left + list.scrollLeft;
  const y0 = e.clientY - r.top + list.scrollTop;
  band = { t, x0, y0, cx: e.clientX, cy: e.clientY, on: false, el: null, raf: 0, range: "",
    mode: e.ctrlKey || e.metaKey ? "toggle" : e.shiftKey ? "add" : "set", base: new Set(t.sel), cursor: t.cursor, anchor: t.anchor };
  window.addEventListener("pointermove", moveBand);
  window.addEventListener("pointerup", endBand);
  window.addEventListener("pointercancel", endBand);
}

function moveBand(e) {
  if (!band) return;
  band.cx = e.clientX;
  band.cy = e.clientY;
  if (!band.on) {
    const list = $(".fx-list", root);
    const r = list.getBoundingClientRect();
    if (Math.hypot(e.clientX - r.left + list.scrollLeft - band.x0, e.clientY - r.top + list.scrollTop - band.y0) < 5) return;
    band.on = true;
    swallowClick = true;
    band.el = document.createElement("div");
    band.el.className = "fx-band";
    $(".fx-spacer", root).append(band.el);
    list.classList.add("banding");
    list.focus({ preventScroll: true });
    band.raf = requestAnimationFrame(tickBand);
  }
  updateBand();
}

function tickBand() { // cerca de los bordes, la lista se desplaza sola (más rápido cuanto más fuera)
  if (!band?.on) return;
  const list = $(".fx-list", root);
  const r = list.getBoundingClientRect();
  const edge = 32;
  let dy = 0;
  if (band.cy < r.top + edge) dy = -(r.top + edge - band.cy) / 3;
  else if (band.cy > r.bottom - edge) dy = (band.cy - (r.bottom - edge)) / 3;
  if (dy) {
    const before = list.scrollTop;
    list.scrollTop += clamp(Math.round(dy), -80, 80) || Math.sign(dy);
    if (list.scrollTop !== before) {
      paint();
      updateBand();
    }
  }
  band.raf = requestAnimationFrame(tickBand);
}

function bandHits(x1, y1, x2, y2) {
  const t = band.t;
  const n = t.rows.length;
  const hits = [];
  if (!n || x2 <= x1 && y2 <= y1) return { hits, key: "" };
  if (effView() === "grid") {
    const cols = colsNow();
    const l0 = Math.max(0, Math.floor((y1 - 4) / TILE_H));
    const l1 = Math.floor((y2 - 4) / TILE_H);
    for (let line = l0; line <= l1; line++) {
      for (let c = 0; c < cols; c++) {
        const i = line * cols + c;
        if (i >= n) break;
        const tx = 8 + c * TILE_W + 8, ty = 4 + line * TILE_H + 6; // la casilla útil: dibujo y nombre
        if (x2 > tx && x1 < tx + TILE_W - 16 && y2 > ty && y1 < ty + TILE_H - 12) hits.push(i);
      }
    }
  } else {
    const rowW = t.path === "" ? $(".fx-spacer", root).offsetWidth : colsFor(t).map(colW).reduce((a, b) => a + b, 0) + 14;
    if (x2 > 8 && x1 < 8 + rowW) {
      const a = Math.max(0, riAt(t, y1));
      const b = Math.min(n - 1, riAt(t, y2 - 1));
      for (let i = a; i <= b; i++) {
        const top = yOf(t, i);
        if (y2 > top && y1 < top + ROW_H) hits.push(i);
      }
    }
  }
  return { hits, key: hits.length ? `${hits[0]}:${hits[hits.length - 1]}:${hits.length}` : "" };
}

function updateBand() {
  const list = $(".fx-list", root);
  const r = list.getBoundingClientRect();
  const spacer = $(".fx-spacer", root);
  const x = clamp(band.cx - r.left + list.scrollLeft, 0, spacer.offsetWidth);
  const y = clamp(band.cy - r.top + list.scrollTop, 0, spacer.offsetHeight);
  const x1 = Math.min(band.x0, x), x2 = Math.max(band.x0, x);
  const y1 = Math.min(band.y0, y), y2 = Math.max(band.y0, y);
  Object.assign(band.el.style, { left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` });
  const { hits, key } = bandHits(x1, y1, x2, y2);
  if (key === band.range) return;
  band.range = key;
  const t = band.t;
  const sel = band.mode === "set" ? new Set() : new Set(band.base);
  for (const i of hits) {
    const p = itemPath(t, t.items[t.rows[i]]);
    if (band.mode === "toggle" && band.base.has(p)) sel.delete(p);
    else sel.add(p);
  }
  t.sel = sel;
  if (hits.length) {
    t.cursor = y >= band.y0 ? hits[hits.length - 1] : hits[0];
    t.anchor = y >= band.y0 ? hits[0] : hits[hits.length - 1];
  }
  paint();
  renderStatus();
}

function endBand(e, cancel = false) {
  window.removeEventListener("pointermove", moveBand);
  window.removeEventListener("pointerup", endBand);
  window.removeEventListener("pointercancel", endBand);
  if (!band) return;
  const b = band;
  band = null;
  cancelAnimationFrame(b.raf);
  if (!b.on) return;
  b.el?.remove();
  $(".fx-list", root).classList.remove("banding");
  if (cancel) { // Esc: vuelve la selección de antes
    b.t.sel = b.base;
    b.t.cursor = b.cursor;
    b.t.anchor = b.anchor;
    paint();
  }
  renderStatus();
  renderPreview();
}

// Abrir ------------------------------------------------------------------------------------------------------
function openItem(it) {
  const t = tab();
  const p = itemPath(t, it);
  if (isDir(it)) return go(p);
  return openFiles([p]);
}

/** Audio, fotos y PDF se abren en Navaja (vista Abrir); lo demás, con su programa de Windows.
 *  Un acceso directo a una carpeta se abre aquí mismo. */
async function openFiles(paths) {
  if (paths.length === 1 && /\.lnk$/i.test(paths[0])) {
    const res = await api.fs_link(paths[0]).catch(() => null);
    if (res?.ok && res.exists && res.dir) return go(res.target);
    if (res?.ok && res.exists && res.target) paths = [res.target];
  }
  const media = paths.filter(openView.canOpen);
  for (const p of paths) if (!openView.canOpen(p)) api.open_path(p);
  if (!media.length) return;
  for (const p of media) openedFromExplorer.add(dirname(p).toLowerCase());
  emit("show-view", "open");
  if (!(await openView.openPaths(media))) { // Navaja no ha podido: que lo intente su programa
    emit("show-view", "files");
    api.open_path(media[0]);
  }
}

function openSelected() {
  const t = tab();
  const items = selectedItems();
  if (!items.length && t.cursor >= 0) return openItem(t.items[t.rows[t.cursor]]);
  if (items.length === 1) return openItem(items[0]);
  const files = items.filter((i) => !isDir(i)).map((i) => itemPath(t, i));
  const dirs = items.filter(isDir).map((i) => itemPath(t, i));
  if (files.length) openFiles(files);
  else dirs.slice(0, 12).forEach((d) => newTabAt(d));
}

const qlDocked = () => (state.settings.quicklook ?? "panel") === "panel";

/** Espacio: vista rápida, en una hoja sobre la ventana o en un panel a la derecha (Ajustes o menú ···).
 *  `refresh`: el panel ya está abierto y han cambiado las filas (otra carpeta, otro orden). */
async function quickLook(refresh = false) {
  const t = tab();
  if (t.cursor < 0 || !t.rows.length) return;
  QL ??= await import("../quicklook.js").catch(() => null);
  if (!QL) return toast("No se ha podido cargar la vista rápida.", { error: true });
  if (!refresh && QL.isQuickLookOpen()) return QL.closeQuickLook();
  const docked = qlDocked();
  const rows = t.rows;
  const items = rows.map((k) => {
    const it = t.items[k];
    return { path: itemPath(t, it), name: labelOf(t, it), isDir: isDir(it), size: it[2], mtime: it[3], kind: kindOf(it).key, cloud: Boolean(it[1] & F_CLOUD) };
  });
  const fx = $(".fx", root);
  QL.openQuickLook({
    items, index: t.cursor, thumbBase,
    dock: docked ? $(".fx-ql", root) : null,
    onIndex: (i) => { if (t === tab() && t.rows === rows) setCursor(i); },
    onOpen: (item) => {
      if (!docked) QL.closeQuickLook();
      const i = items.indexOf(item);
      if (t === tab() && t.rows === rows && i >= 0) openItem(t.items[rows[i]]);
    },
    onClose: () => {
      qlRows = null;
      qlTab = null;
      if (fx.dataset.ql === "true") {
        fx.dataset.ql = "false";
        renderPreview();
        paintSoon();
      }
      $(".fx-list", root)?.focus({ preventScroll: true });
    },
  });
  qlRows = rows;
  qlTab = t;
  if (docked && fx.dataset.ql !== "true") {
    fx.dataset.ql = "true";
    paintSoon();
    if (t.cursor >= 0) requestAnimationFrame(() => scrollTo(t.cursor));
  }
}

/** Propiedades con la estética de Navaja (la de Windows queda a un clic dentro). */
let PP = null;
async function showProps(paths) {
  if (!paths?.length) return;
  PP ??= await import("../props.js").catch(() => null);
  if (!PP) return api.fs_props(paths[0]);
  const t = tab();
  const it = paths.length === 1 ? t.items.find((x) => itemPath(t, x) === paths[0]) : null;
  PP.openProps(paths, { kindLabel: it ? kindOf(it).label : "", onChange: () => reload(true) });
}

/** El panel sigue al cursor del explorador. */
function syncDock() {
  const t = tab();
  if (!t || t.path === null || t.cursor < 0 || !t.rows.length) {
    qlRows = null; // la próxima vez que haya algo, se abre con las filas nuevas
    QL.clearQuickLook(t?.rows.length ? "Nada seleccionado" : "No hay nada que ver aquí");
    return;
  }
  if (t !== qlTab || t.rows !== qlRows) return void quickLook(true);
  QL.followQuickLook(t.cursor);
}

function setQuickLookMode(mode) {
  const wasOpen = QL?.isQuickLookOpen();
  if (wasOpen) QL.closeQuickLook();
  saveSettings({ quicklook: mode }).then(() => { if (wasOpen && visible) quickLook(); });
}

/** Ancho de la barra lateral o del panel de detalles: se arrastra su borde (doble clic: ancho de siempre). */
function bindGrip(name, pref, cssVar, min, max, widthAt) {
  const grip = $(`[data-grip="${name}"]`, root);
  const fx = $(".fx", root);
  const def = { sidew: 208, prevw: 300 }[pref];
  let drag = false;
  const apply = (w) => {
    prefs[pref] = Math.round(clamp(w, min, Math.min(max, fx.clientWidth - 360)));
    fx.style.setProperty(cssVar, `${prefs[pref]}px`);
    paintSoon();
  };
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = true;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("on");
    fx.classList.add("ql-resizing");
  });
  grip.addEventListener("pointermove", (e) => { if (drag) apply(widthAt(fx.getBoundingClientRect(), e.clientX)); });
  const end = () => {
    if (!drag) return;
    drag = false;
    grip.classList.remove("on");
    fx.classList.remove("ql-resizing");
    persist();
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => { apply(def); persist(); });
}

/** Ancho del panel de vista rápida: se arrastra su borde izquierdo. */
function bindQlGrip() {
  const grip = $(".fx-ql-grip", root);
  const fx = $(".fx", root);
  let drag = null;
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = { right: fx.getBoundingClientRect().right, max: fx.clientWidth - (Number(prefs.sidew) || 208) - 320 };
    grip.setPointerCapture(e.pointerId);
    fx.classList.add("ql-resizing");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!drag) return;
    prefs.qlw = Math.round(clamp(drag.right - e.clientX, 300, Math.max(300, drag.max)));
    fx.style.setProperty("--ql-w", `${prefs.qlw}px`);
    paintSoon();
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    fx.classList.remove("ql-resizing");
    persist();
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}

// Operaciones ------------------------------------------------------------------------------------------------
function pushUndo(label, run) {
  undoStack.push({ label, run, t: tab() });
  if (undoStack.length > 60) undoStack.shift();
}

async function undo() {
  const u = undoStack.pop();
  if (!u) return toast("No hay nada que deshacer.", { timeout: 1500 });
  try {
    const res = await u.run();
    const all = Array.isArray(res) ? res : [res];
    const bad = all.find((r) => r && (r.ok === false || r.aborted));
    if (bad) throw new Error(bad.error || "se canceló");
    const missing = all.flatMap((r) => r?.missing ?? []);
    if (missing.length) throw new Error(`${countLabel(missing)} ya no está en la Papelera`);
    const skipped = all.reduce((n, r) => n + (r?.skipped ?? 0), 0);
    if (skipped && all.length === 1) throw new Error("no se sabe de qué carpeta venía (había dos con el mismo nombre)");
    toast(skipped ? `Deshecho en parte: ${u.label} (${skipped} sin devolver: no se sabe de qué carpeta venían).` : `Deshecho: ${u.label}.`, { timeout: skipped ? 5000 : 2200 });
  } catch (e) {
    toast(`No se ha podido deshacer: ${e.message || e}`, { error: true });
  }
  const t = tab();
  if (t.search) return;
  await afterChange(t);
}

/** Deshacer un movimiento: cada elemento vuelve a la carpeta de donde salió. */
function moveBack(created, sources) {
  // Al mover no se cambian nombres, así que cada creado se empareja con su origen por el nombre. Si dos
  // orígenes se llamaban igual (venían de carpetas distintas), no se adivina: ese no se toca.
  const byName = new Map();
  for (const s of sources) {
    const k = basename(s).toLowerCase();
    byName.set(k, byName.has(k) ? null : dirOf(s));
  }
  const groups = new Map();
  let skipped = 0;
  for (const c of created) {
    const dir = byName.get(basename(c).toLowerCase());
    if (!dir) { skipped++; continue; }
    groups.set(dir, [...(groups.get(dir) ?? []), c]);
  }
  // Lo que no se ha podido devolver se dice (antes se anunciaba «Deshecho» aunque no se moviera nada).
  return Promise.all([...groups].map(([dir, list]) => api.fs_move(list, dir))).then((rs) => (skipped ? [...rs, { ok: true, skipped }] : rs));
}

/** Copiar o mover sobre nombres que ya existían: Windows reemplaza o fusiona, y eso no se puede deshacer. */
function noteReplaced(res) {
  if (res?.replaced) toast(`${res.replaced === 1 ? "Un elemento tenía" : `${res.replaced} elementos tenían`} el mismo nombre en el destino: si se reemplazó, deshacer no lo recupera.`, { timeout: 6000 });
}

const countLabel = (paths) => (paths.length === 1 ? `«${basename(paths[0])}»` : `${paths.length} elementos`);

async function doCopy(cut) {
  const paths = selectedPaths();
  if (!paths.length || tab().path === "") return;
  await api.fs_clip_set(paths, cut);
  clipCut = cut ? new Set(paths) : new Set();
  clipVer++;
  paint();
  toast(`${countLabel(paths)} ${cut ? "cortado" : "copiado"}.`, { timeout: 1600 });
}

function copyPaths() {
  const t = tab();
  const paths = selectedPaths().length ? selectedPaths() : t.path ? [t.path] : [];
  if (!paths.length) return;
  const text = paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join("\n");
  navigator.clipboard.writeText(text).then(() => toast(paths.length === 1 ? "Ruta copiada." : `${paths.length} rutas copiadas.`, { timeout: 1500 }));
}

async function doPaste(into = null) {
  const t = tab();
  if (!into && (!t.path || t.search)) return;
  const res = await api.fs_paste(into ?? t.path);
  if (!res.ok) return toast(res.error, { error: true });
  if (res.aborted) return;
  clipCut = new Set();
  clipVer++;
  const created = res.created ?? [];
  noteReplaced(res);
  if (created.length) {
    if (res.cut) pushUndo(`mover ${countLabel(created)}`, () => moveBack(created, res.sources ?? []));
    else pushUndo(`pegar ${countLabel(created)}`, () => api.fs_trash(created, false));
  }
  if (into) {
    if (created.length) toast(`${countLabel(created)} en «${basename(into)}».`, { timeout: 2000 });
    return void (t.search || afterChange(t));
  }
  await afterChange(t, created.length ? created : null);
}

async function duplicate() {
  const t = tab();
  const paths = selectedPaths();
  if (!paths.length || !t.path || t.path === "") return;
  const res = await api.fs_duplicate(paths);
  if (!res.ok) return toast(res.error, { error: true });
  if (res.aborted) return;
  const created = res.created ?? [];
  noteReplaced(res);
  if (created.length) pushUndo(`duplicar ${countLabel(paths)}`, () => api.fs_trash(created, false));
  if (t.search) return toast(`${countLabel(paths)} duplicado.`, { timeout: 1600 });
  await afterChange(t, created);
}

/** Borrar con el progreso en la barra de abajo de Navaja, no en la ventana de Windows (fs_trash_start). */
let op = null; // { job, label, done, total, resolve }
function onOp(m) {
  if (!op || m.job !== op.job) return;
  if (m.finished) return op.resolve(m);
  op.done = m.done;
  op.total = m.total;
  if (tab()) renderStatus();
}

async function doDelete(permanent = false) {
  const t = tab();
  const paths = selectedPaths();
  if (!paths.length || t.path === "") return;
  if (op) return toast("Espera a que termine el borrado en marcha.", { timeout: 2200 });
  if (permanent) {
    PP ??= await import("../props.js").catch(() => null);
    const sure = await PP?.confirmBox({
      title: `¿Eliminar ${countLabel(paths)} para siempre?`,
      text: "No pasa por la Papelera: no se podrá deshacer.", ok: "Eliminar para siempre",
    });
    if (!sure) return;
  }
  const job = `del-${Date.now().toString(36)}`;
  const res = await new Promise((resolve) => {
    op = { job, label: permanent ? "Eliminando" : "A la Papelera", done: 0, total: paths.length, resolve };
    renderStatus();
    api.fs_trash_start(job, paths, permanent);
  });
  op = null;
  renderStatus();
  if (!res.ok) toast(res.error || "Windows no ha podido borrarlo todo.", { error: true });
  const done = res.done ?? [];
  if (!done.length) return;
  if (!permanent) pushUndo(`mandar ${countLabel(done)} a la Papelera`, () => api.fs_untrash(done));
  if (res.aborted) toast(`Cancelado: ${countLabel(done)} ya ${done.length === 1 ? "se había borrado" : "se habían borrado"}.`, { timeout: 3500 });
  t.sel = new Set();
  if (t.search) {
    const gone = new Set(done);
    t.items = t.items.filter((it) => !gone.has(itemPath(t, it)));
    rebuild(t);
  } else await afterChange(t);
  // Como en el Explorador: queda seleccionado el siguiente.
  if (t.cursor >= 0 && t.rows.length) {
    t.sel = new Set([itemPath(t, t.items[t.rows[t.cursor]])]);
    t.anchor = t.cursor;
  }
  if (t === tab()) {
    paint();
    renderStatus();
    renderPreview();
  }
}

async function newFolder() {
  const t = tab();
  if (!t.path || t.search) return;
  if (t.filter) clearFilter();
  const res = await api.fs_mkdir(t.path);
  if (!res.ok) return toast(res.error, { error: true });
  pushUndo("crear la carpeta", () => api.fs_trash([res.path], false));
  await afterChange(t, [res.path]);
  if (t === tab()) startRename();
}

async function newFile() {
  const t = tab();
  if (!t.path || t.search) return;
  if (t.filter) clearFilter();
  const res = await api.fs_newfile(t.path);
  if (!res.ok) return toast(res.error, { error: true });
  pushUndo("crear el documento", () => api.fs_trash([res.path], false));
  await afterChange(t, [res.path]);
  if (t === tab()) startRename();
}

async function zipSelected() {
  const t = tab();
  const paths = selectedPaths();
  if (!paths.length || t.path === "") return;
  const dest = t.search ? dirOf(paths[0]) : t.path;
  toast("Comprimiendo…", { timeout: 1500 });
  const res = await api.fs_zip(paths, dest);
  if (!res.ok) return toast(res.error, { error: true });
  pushUndo("crear el ZIP", () => api.fs_trash([res.path], false));
  toast(`Creado «${basename(res.path)}».`, { timeout: 2000 });
  await afterChange(t, [res.path]);
}

async function unzipHere(path) {
  const t = tab();
  toast("Extrayendo…", { timeout: 1500 });
  const res = await api.fs_unzip(path, dirOf(path));
  if (!res.ok) return toast(res.error, { error: true });
  pushUndo("extraer el ZIP", () => api.fs_trash([res.path], false));
  toast(`Extraído en «${basename(res.path)}».`, { timeout: 2000 });
  await afterChange(t, [res.path]);
}

function startRename(text = null) {
  const t = tab();
  const paths = selectedPaths();
  if (t.path === "" || !paths.length) return;
  if (paths.length > 1) return batchRename(paths);
  const ri = t.rows.findIndex((k) => itemPath(t, t.items[k]) === paths[0]);
  if (ri < 0) return;
  scrollTo(ri);
  paint(true);
  const row = root.querySelector(`.fx-row[data-i="${ri}"]`);
  const nm = row && (row.querySelector(".nm") ?? row.querySelector(".tile-name"));
  if (!nm) return;
  const it = t.items[t.rows[ri]];
  const input = document.createElement("input");
  input.className = "rename";
  input.value = text ?? it[0];
  input.spellcheck = false;
  (nm.closest(".grab") ?? nm).replaceWith(input);
  input.focus();
  const dot = isDir(it) ? -1 : it[0].lastIndexOf(".");
  // F2 otra vez recorre: nombre sin extensión → extensión → todo.
  const ranges = dot > 0 ? [[0, dot], [dot + 1, it[0].length], [0, it[0].length]] : [[0, it[0].length]];
  let step = 0;
  input.setSelectionRange(...ranges[0]);
  renaming = input;
  let finished = false;
  const finish = async (commit, next = 0) => {
    if (finished) return;
    finished = true;
    renaming = null;
    const name = input.value.trim();
    const done = () => {
      if (t.pending) { t.pending = false; reload(true, t); }
      $(".fx-list", root)?.focus({ preventScroll: true });
    };
    if (!commit || !name || name === it[0]) {
      paint(true);
      if (next) moveAndRename(next);
      return done();
    }
    const res = await api.fs_rename(paths[0], name);
    if (!res.ok) {
      toast(res.error, { error: true });
      paint(true);
      if (t === tab()) return startRename(name); // se vuelve a abrir con lo escrito para corregirlo
      return done();
    }
    const oldName = it[0];
    pushUndo(`cambiar el nombre a «${name}»`, () => api.fs_rename(res.path, oldName));
    if (t.search) {
      it[0] = basename(res.path);
      t.sel = new Set([res.path]);
      rebuild(t);
      if (t === tab()) paint(true);
    } else await afterChange(t, [res.path]);
    if (next) moveAndRename(next);
    done();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
    else if (e.key === "Tab") { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
    else if (e.key === "F2") { e.preventDefault(); step = (step + 1) % ranges.length; input.setSelectionRange(...ranges[step]); }
    e.stopPropagation();
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("pointerdown", (e) => e.stopPropagation());
}

/** Tab al cambiar un nombre: pasa al siguiente (o al anterior) y sigue editando. */
function moveAndRename(delta) {
  const t = tab();
  if (t.cursor < 0) return;
  setCursor(t.cursor + delta);
  startRename();
}

async function batchRename(paths) {
  const t = tab();
  const BR = await import("../batchrename.js").catch(() => null);
  if (!BR) return toast("No se ha podido cargar el cambio de nombre en lote.", { error: true });
  BR.openBatchRename(paths, {
    onDone: async (done) => {
      if (!done?.length) return;
      pushUndo(`cambiar ${done.length} nombres`, () => api.fs_rename_many(done.map(([o, n]) => [n, basename(o)])));
      if (t.search) {
        const map = new Map(done.map(([o, n]) => [o, n]));
        for (const it of t.items) {
          const n = map.get(itemPath(t, it));
          if (n) it[0] = basename(n);
        }
        t.sel = new Set(done.map(([, n]) => n));
        rebuild(t);
        if (t === tab()) paint(true);
      } else await afterChange(t, done.map(([, n]) => n));
      $(".fx-list", root)?.focus({ preventScroll: true });
    },
  });
}

function togglePin(path) {
  const pins = prefs.pins ?? [];
  const has = pins.some((p) => p.toLowerCase() === path.toLowerCase());
  prefs.pins = has ? pins.filter((p) => p.toLowerCase() !== path.toLowerCase()) : [...pins, path];
  renderSide();
  persist();
}

// Pestañas -----------------------------------------------------------------------------------------------------------------------------
async function newTabAt(path) {
  const from = tab();
  if (from) from.top = $(".fx-list", root).scrollTop;
  tabs.push(newTab(path ?? from?.path ?? places.home));
  cur = tabs.length - 1;
  renderTabs();
  paint();
  await go(tabs[cur].want, { first: true });
}

function switchTab(i) {
  if (i === cur || !tabs[i]) return;
  const old = tab();
  if (old.search && !old.search.done) {
    api.fs_search_cancel(old.search.sid);
    old.search.cut = true;
  }
  old.top = $(".fx-list", root).scrollTop;
  cur = i;
  const t = tab();
  if (t.path === null) {
    renderTabs();
    go(t.want, { first: true });
    return;
  }
  api.fs_watch(t.path);
  syncFilter(t);
  renderAll();
  paint(true);
  $(".fx-list", root).scrollTop = t.top;
  paint();
  if (t.search?.cut) startSearch(true);
  else reload(true, t);
  persist();
}

function closeTab(i) {
  if (tabs.length === 1 || !tabs[i]) return;
  const gone = tabs[i];
  if (gone.search) cancelSearch(gone);
  gone.gen++; // lo que estuviera cargando ya no sirve
  if (gone.path != null) closedTabs.push(gone.path);
  if (closedTabs.length > 20) closedTabs.shift();
  const wasCur = i === cur;
  tabs.splice(i, 1);
  if (i < cur) cur--;
  if (cur >= tabs.length) cur = tabs.length - 1;
  if (wasCur) {
    const t = tab();
    if (t.path === null) {
      renderTabs();
      go(t.want, { first: true });
    } else {
      api.fs_watch(t.path);
      syncFilter(t);
      renderAll();
      paint(true);
      $(".fx-list", root).scrollTop = t.top;
      paint();
    }
  } else renderTabs();
  persist();
}

function closeOtherTabs(i, rightOnly = false) {
  for (let j = tabs.length - 1; j >= 0; j--) if (j !== i && (!rightOnly || j > i)) closeTab(j);
}

function reopenTab() {
  const p = closedTabs.pop();
  if (p != null) newTabAt(p);
}

function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const files = { ...prefs, tabs: tabs.map((t) => t.path ?? t.want).filter((p) => typeof p === "string"), tab: cur };
    saveSettings({ files });
  }, 600);
}

// Filtro y búsqueda en subcarpetas ------------------------------------------------------------------------------------------------------
// Ctrl+F filtra la carpeta abierta al escribir. Ctrl+Mayús+F (o Intro en el filtro) busca también en
// todas las subcarpetas, y en ese modo busca mientras se escribe.
function syncFilter(t) {
  const box = $(".fx-filter", root);
  const input = $("input", box);
  const deep = t.mode === "deep";
  box.dataset.mode = deep ? "deep" : "filter";
  if (input.value !== t.filter) input.value = t.filter;
  input.placeholder = deep ? "Buscar en subcarpetas (Ctrl+Mayús+F)" : "Filtrar aquí (Ctrl+F)";
  const btn = $('[data-a="mode"]', box);
  btn.innerHTML = ic(deep ? "folder-search" : "list-filter", 15).__raw;
  btn.title = deep ? "Buscando también en las subcarpetas. Clic: filtrar solo esta carpeta (Ctrl+F)"
    : "Filtrando esta carpeta. Clic: buscar también en las subcarpetas (Ctrl+Mayús+F)";
  btn.setAttribute("aria-pressed", String(deep));
  $('[data-a="clear-filter"]', box).hidden = !t.filter;
}

function setMode(mode, focus = true) {
  const t = tab();
  if (!t || t.path === null) return;
  if (mode === "deep" && t.path === "") {
    toast("Abre una carpeta o una unidad para buscar dentro.", { timeout: 2500 });
    mode = "filter";
  }
  const was = t.mode;
  t.mode = mode;
  syncFilter(t);
  const input = $(".fx-filter input", root);
  if (focus) {
    input.focus();
    input.select();
  }
  if (was === mode) return;
  clearTimeout(filterTimer);
  if (mode === "deep" && t.filter.trim()) startSearch();
  else if (mode === "filter") {
    if (t.search) leaveSearch(true);
    else applyFilter(t);
  }
}

function applyFilter(t) {
  rebuild(t, false);
  t.cursor = -1;
  t.sel = new Set();
  $(".fx-list", root).scrollTop = 0;
  paint();
  renderStatus();
  renderPreview();
}

function startSearch(force = false) {
  const t = tab();
  const q = t.filter.trim();
  if (!q || t.path === null) return;
  if (t.path === "") return toast("Abre una carpeta o una unidad para buscar dentro.", { timeout: 2500 });
  if (t.search && t.search.q === q && !force && !t.search.cut) return;
  const base = t.search?.base ?? { items: t.items, path: t.path };
  cancelSearch(t);
  t.gen++; // una carpeta que se estuviera abriendo ya no se aplica: los resultados son de esta
  t.loading = false;
  t.mode = "deep";
  const sid = `s${++searchSeq}`;
  t.search = { sid, q, done: false, scanned: 0, limited: false, base };
  t.items = [];
  t.sel = new Set();
  t.cursor = -1;
  t.anchor = -1;
  rebuild(t, false);
  if (t === tab()) {
    syncFilter(t);
    $(".fx-list", root).scrollTop = 0;
    renderPath();
    renderHead();
    patchNav();
    paint();
    renderStatus();
    renderPreview();
  }
  api.fs_search(sid, t.path, q, prefs.hidden);
}

function onSearchBatch({ sid, items, done, scanned, limited, total }) {
  const t = tabs.find((x) => x.search?.sid === sid);
  if (!t) return;
  t.search.done = done;
  t.search.scanned = scanned;
  t.search.limited = Boolean(limited);
  t.search.total = total ?? 0;
  // Llega una tanda cada 0,1 s aunque no haya resultados nuevos: entonces solo cambia el contador.
  if (!items.length && !done) {
    if (t === tab()) renderStatus();
    return;
  }
  for (const it of items) t.items.push(it);
  rebuild(t);
  if (t === tab()) {
    if (t.cursor < 0 && t.rows.length && document.activeElement === $(".fx-list", root)) t.cursor = 0;
    paintSoon();
    renderStatus();
  }
}

function cancelSearch(t, restore = false) {
  if (!t?.search) return;
  if (!t.search.done) api.fs_search_cancel(t.search.sid);
  const base = t.search.base;
  t.search = null;
  if (restore && base) {
    t.items = base.items;
    t.sel = new Set();
    t.cursor = -1;
    t.anchor = -1;
    rebuild(t, false);
  }
}

function leaveSearch(keepText = false) {
  const t = tab();
  if (!t.search) return false;
  cancelSearch(t, true);
  if (!keepText) {
    t.filter = "";
    t.mode = "filter";
  }
  rebuild(t, false);
  syncFilter(t);
  renderPath();
  renderHead();
  patchNav();
  paint();
  renderStatus();
  renderPreview();
  reload(true, t); // mientras se buscaba pudo cambiar algo en la carpeta
  return true;
}

function clearFilter() {
  const t = tab();
  clearTimeout(filterTimer);
  if (t.search) return void leaveSearch();
  t.filter = "";
  t.mode = "filter";
  syncFilter(t);
  rebuild(t);
  paint();
  renderStatus();
}

// Menús -------------------------------------------------------------------------------------------------------------------------------
function openMenu(x, y, items) {
  const menu = $(".fx-menu", root);
  menu.innerHTML = items.map((it, i) => it.sep ? '<div class="msep"></div>'
    : html`<button class="mi${raw(it.on ? " on" : "")}" data-mi="${i}" ${raw(it.disabled ? "disabled" : "")}><span class="mic">${raw(it.icon ? ic(it.icon, 15).__raw : "")}</span><span class="ml">${it.label}</span>${raw(it.hint ? html`<kbd>${it.hint}</kbd>` : "")}</button>`).join("");
  menu._items = items;
  menu.hidden = false;
  menu.scrollTop = 0;
  const b = root.firstElementChild.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(b.width - w - 4, x - b.left))}px`;
  menu.style.top = `${Math.max(4, Math.min(b.height - h - 4, y - b.top))}px`;
  document.addEventListener("pointerdown", menuOutside, true);
}

function menuOutside(e) {
  if (!e.target.closest?.(".fx-menu")) closeMenu();
}

/** true si había un menú abierto. */
function closeMenu() {
  document.removeEventListener("pointerdown", menuOutside, true);
  const menu = root && $(".fx-menu", root);
  if (menu && !menu.hidden) {
    menu.hidden = true;
    menu._items = null;
    return true;
  }
  return false;
}

const check = (on) => (on ? "check" : "");

function columnItems() {
  return [
    ...OPTIONAL.map((k) => ({ label: COLS[k].label, icon: check(!prefs.hide.includes(k)), run: () => toggleCol(k) })),
    { sep: true },
    { label: "Ajustar el ancho de las columnas", icon: "columns-3", run: autofitAll },
    { label: "Restablecer las columnas", icon: "rotate-ccw", run: resetCols },
  ];
}

function viewMenu() {
  return [
    { label: "Lista", icon: check(prefs.view === "list"), hint: "Ctrl+Mayús+V", run: () => prefs.view !== "list" && toggleView() },
    { label: "Iconos", icon: check(prefs.view === "grid"), run: () => prefs.view !== "grid" && toggleView() },
    { sep: true },
    { label: "Panel de detalles", icon: check(prefs.preview), hint: "Alt+P", run: togglePreview },
    { label: "Tamaño de las carpetas", icon: check(prefs.dirSizes !== false), run: () => { prefs.dirSizes = prefs.dirSizes === false; painted = null; paint(); persist(); } },
    { label: "Vista rápida en el panel", icon: check(qlDocked()), hint: "Espacio", run: () => setQuickLookMode(qlDocked() ? "window" : "panel") },
    { label: "Agrupar por fecha", icon: check(prefs.groups && prefs.sort[0] === "date"), run: toggleGroups },
    { label: "Minimapa", icon: check(prefs.mini), run: toggleMini },
    { label: "Archivos ocultos", icon: check(prefs.hidden), hint: "Ctrl+H", run: toggleHidden },
    { label: "Carpetas primero", icon: check(prefs.dirsFirst), run: toggleDirsFirst },
    { label: "Iconos en color", icon: check(prefs.tint), run: toggleTint },
    { sep: true },
    ...columnItems(),
    { sep: true },
    { label: "Ir a una carpeta…", icon: "folder-search", hint: "Ctrl+P", run: gotoPalette },
    { label: "Atajos de teclado", icon: "info", hint: "F1", run: () => openHelp($(".fx", root), HELP) },
  ];
}

function tabMenu(i) {
  return [
    { label: "Nueva pestaña", icon: "plus", hint: "Ctrl+T", run: () => newTabAt() },
    { label: "Duplicar la pestaña", icon: "copy", run: () => newTabAt(tabs[i]?.path ?? undefined) },
    { label: "Reabrir la pestaña cerrada", icon: "rotate-ccw", hint: "Ctrl+Mayús+T", disabled: !closedTabs.length, run: reopenTab },
    { sep: true },
    { label: "Cerrar", icon: "x", hint: "Ctrl+W", disabled: tabs.length === 1, run: () => closeTab(i) },
    { label: "Cerrar las demás", disabled: tabs.length === 1, run: () => closeOtherTabs(i) },
    { label: "Cerrar las de la derecha", disabled: i >= tabs.length - 1, run: () => closeOtherTabs(i, true) },
  ];
}

function contextFor(e) {
  const t = tab();
  const rowEl = e.target.closest(".fx-row");
  if (rowEl && !t.items[t.rows[Number(rowEl.dataset.i)]]) return [];
  if (rowEl) {
    const ri = Number(rowEl.dataset.i);
    const path = itemPath(t, t.items[t.rows[ri]]);
    if (!t.sel.has(path)) setCursor(ri, { scroll: false });
    else { t.cursor = ri; paint(); }
  } else if (e.target.closest(".fx-list")) {
    t.sel = new Set();
    paint();
    renderStatus();
    renderPreview();
  }
  const items = selectedItems();
  const paths = items.map((i) => itemPath(t, i));
  const one = items.length === 1 ? items[0] : null;
  const files = items.filter((i) => !isDir(i));
  const writable = Boolean(t.path) && !t.search;
  if (!items.length) {
    return [
      { label: "Nueva carpeta", icon: "folder-plus", hint: "Ctrl+Mayús+N", disabled: !writable, run: newFolder },
      { label: "Nuevo documento de texto", icon: "file-plus", disabled: !writable, run: newFile },
      { sep: true },
      { label: "Pegar", icon: "clipboard-paste", hint: "Ctrl+V", disabled: !writable, run: doPaste },
      { label: "Deshacer", icon: "undo-2", hint: "Ctrl+Z", disabled: !undoStack.length, run: undo },
      { label: "Seleccionar todo", icon: "square-dashed-mouse-pointer", hint: "Ctrl+A", disabled: !t.rows.length, run: selectAll },
      { sep: true },
      { label: "Buscar en las subcarpetas", icon: "folder-search", hint: "Ctrl+Mayús+F", disabled: !t.path, run: () => setMode("deep") },
      { label: "Copiar la ruta de esta carpeta", icon: "link", disabled: !t.path, run: copyPaths },
      { label: "Abrir una terminal aquí", icon: "square-pen", disabled: !t.path, run: () => api.fs_terminal(t.path) },
      { label: "Opciones de vista…", icon: "settings-2", run: () => openMenu(e.clientX, e.clientY, viewMenu()) },
      { label: "Actualizar", icon: "refresh-cw", hint: "F5", run: () => reload() },
    ];
  }
  const convertible = files.length > 0 && files.length === items.length;
  const media = one && !isDir(one) && openView.canOpen(paths[0]);
  const zip = one && !isDir(one) && /\.zip$/i.test(paths[0]);
  return [
    { label: media ? "Abrir en Navaja" : "Abrir", icon: media ? "eye" : "external-link", hint: "Intro", run: openSelected },
    ...(one && isDir(one) ? [{ label: "Abrir en una pestaña nueva", icon: "plus", hint: "Clic central", run: () => newTabAt(paths[0]) },
      { label: prefs.pins?.some((p) => p.toLowerCase() === paths[0].toLowerCase()) ? "Quitar de la barra lateral" : "Anclar a la barra lateral", icon: "pin", run: () => togglePin(paths[0]) }] : []),
    ...(media ? [{ label: "Abrir con su programa", icon: "external-link", run: () => api.open_path(paths[0]) }] : []),
    ...(one && !isDir(one) ? [{ label: "Abrir con…", icon: "external-link", run: () => api.fs_open_with(paths[0]) }] : []),
    ...(one ? [{ label: "Vista rápida", icon: "eye", hint: "Espacio", run: quickLook }] : []),
    ...(convertible ? [{ label: "Convertir en Navaja…", icon: "repeat-2", run: () => emit("convert-files", { paths }) }] : []),
    { sep: true },
    ...(one && isDir(one) && t.path !== "" ? [{ label: "Pegar dentro", icon: "clipboard-paste", run: () => doPaste(paths[0]) }] : []),
    { label: "Cortar", icon: "scissors", hint: "Ctrl+X", disabled: t.path === "", run: () => doCopy(true) },
    { label: "Copiar", icon: "copy", hint: "Ctrl+C", disabled: t.path === "", run: () => doCopy(false) },
    { label: "Duplicar", icon: "copy", hint: "Ctrl+D", disabled: !writable, run: duplicate },
    { label: "Copiar como ruta", icon: "link", hint: "Ctrl+Mayús+C", run: copyPaths },
    { sep: true },
    { label: items.length > 1 ? "Cambiar los nombres…" : "Cambiar nombre", icon: "pencil", hint: "F2", disabled: t.path === "", run: startRename },
    { label: "Comprimir en ZIP", icon: "archive", disabled: t.path === "", run: zipSelected },
    ...(zip ? [{ label: "Extraer aquí", icon: "folder-open", run: () => unzipHere(paths[0]) }] : []),
    { label: "Eliminar", icon: "trash-2", hint: "Supr", disabled: t.path === "", run: () => doDelete(false) },
    { sep: true },
    { label: "Seleccionar los del mismo tipo", icon: "square-dashed-mouse-pointer", run: selectSameKind },
    { label: "Invertir la selección", icon: "square-dashed-mouse-pointer", run: invertSelection },
    { label: "Mostrar en su carpeta", icon: "folder-open", run: () => (t.search || t.path === "" ? go(dirOf(paths[0]) || paths[0], { select: [paths[0]] }) : api.reveal(paths[0])) },
    { label: "Propiedades", icon: "info", hint: "Alt+Intro", run: () => showProps(paths) },
  ];
}

// Eventos -------------------------------------------------------------------------------------------------------------------------------------------
function bind() {
  const list = $(".fx-list", root);
  list.addEventListener("scroll", () => {
    const head = $(".fx-head", root);
    if (head.scrollLeft !== list.scrollLeft) head.scrollLeft = list.scrollLeft;
    paintSoon();
  }, { passive: true });
  new ResizeObserver(() => visible && paintSoon()).observe(list);
  // La ruta se pinta a veces con la vista oculta o antes de tener ancho: al cambiar de tamaño, otra vez al final.
  const bar = $(".fx-path", root);
  new ResizeObserver(() => { if (!$("input", bar)) bar.scrollLeft = bar.scrollWidth; }).observe(bar);
  bar.addEventListener("wheel", (e) => {
    if ($("input", bar) || !e.deltaY || e.deltaX) return;
    bar.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  bindMini();
  bindQlGrip();
  bindGrip("side", "sidew", "--side-w", 150, 480, (r, x) => x - r.left);
  bindGrip("prev", "prevw", "--prev-w", 220, 700, (r, x) => r.right - x);
  root.addEventListener("click", onClick);
  // Botones laterales del ratón: atrás y adelante (sin que el navegador navegue).
  root.addEventListener("mouseup", (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.button === 3) back();
    else fwd();
  });
  root.addEventListener("mousedown", (e) => {
    if (e.button === 1 && e.target.closest(".fx-row, [data-go], .fx-tab")) e.preventDefault();
  });
  root.addEventListener("dblclick", (e) => {
    const rz = e.target.closest("[data-rz]");
    if (rz) autofit(rz.dataset.rz);
  });
  root.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const row = e.target.closest(".fx-row");
    const tabEl = e.target.closest(".fx-tab");
    const go1 = e.target.closest("[data-go]");
    const t = tab();
    if (tabEl) closeTab(Number(tabEl.dataset.i));
    else if (row) {
      const it = t.items[t.rows[Number(row.dataset.i)]];
      if (it && isDir(it)) newTabAt(itemPath(t, it));
    } else if (go1) newTabAt(go1.dataset.go);
  });
  root.addEventListener("contextmenu", (e) => {
    if (performance.now() - kbdMenuAt < 500) return void e.preventDefault();
    if (e.target.closest("input, .fx-menu")) return;
    const place = e.target.closest(".pl");
    if (place && place.dataset.go != null) {
      e.preventDefault();
      const p = place.dataset.go;
      return openMenu(e.clientX, e.clientY, [
        { label: "Abrir", icon: "folder-open", run: () => go(p) },
        { label: "Abrir en una pestaña nueva", icon: "plus", run: () => newTabAt(p) },
        ...(p ? [{ label: prefs.pins?.some((x) => x.toLowerCase() === p.toLowerCase()) ? "Quitar de la barra lateral" : "Anclar a la barra lateral", icon: "pin", run: () => togglePin(p) }] : []),
      ]);
    }
    const tabEl = e.target.closest(".fx-tab");
    if (tabEl) {
      e.preventDefault();
      return openMenu(e.clientX, e.clientY, tabMenu(Number(tabEl.dataset.i)));
    }
    if (e.target.closest(".fx-head")) {
      e.preventDefault();
      return openMenu(e.clientX, e.clientY, columnItems());
    }
    if (!e.target.closest(".fx-list")) return;
    e.preventDefault();
    const items = contextFor(e);
    if (items.length) openMenu(e.clientX, e.clientY, items);
  });
  root.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    if (!e.target.closest(".fx-menu")) closeMenu();
    if (e.button !== 0) return;
    const rz = e.target.closest("[data-rz]");
    if (rz) return startResize(e, rz.dataset.rz);
    // Una fila ya seleccionada se arrastra desde cualquier punto (con toda la selección), no solo desde el nombre.
    const selRow = !e.ctrlKey && !e.shiftKey && e.target.closest(".fx-row.sel");
    if (selRow && !e.target.closest("input")) {
      selRow.draggable = true;
      window.addEventListener("pointerup", () => selRow.removeAttribute("draggable"), { once: true });
      return;
    }
    if (e.target.closest(".fx-list") && !e.target.closest('[draggable="true"], input')) startBand(e);
  });
  $(".fx-menu", root).addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
  list.addEventListener("wheel", () => closeMenu(), { passive: true });

  const input = $(".fx-filter input", root);
  input.addEventListener("input", () => {
    const t = tab();
    t.filter = input.value;
    $('[data-a="clear-filter"]', root).hidden = !input.value;
    clearTimeout(filterTimer);
    if (t.mode === "deep") {
      filterTimer = setTimeout(() => (t === tab() ? (t.filter.trim() ? startSearch() : leaveSearch(true)) : undefined), 250);
      return;
    }
    filterTimer = setTimeout(() => t === tab() && applyFilter(t), 60);
  });
  input.addEventListener("keydown", (e) => {
    const t = tab();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      setMode(e.shiftKey ? "deep" : "filter");
    } else if (e.key === "Enter" && input.value.trim()) {
      e.preventDefault();
      clearTimeout(filterTimer);
      if (t.mode !== "deep") setMode("deep", false); // Intro en el filtro: buscar también en las subcarpetas
      else startSearch();
      list.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      clearFilter();
      list.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list.focus();
      if (tab().cursor < 0) setCursor(0);
    }
    e.stopPropagation();
  });

  // Arrastrar dentro del explorador (desde el icono o el nombre): mover (Ctrl copia) a una carpeta,
  // un lugar de la barra o una miga de la ruta.
  root.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".fx-row");
    if (!row) return;
    const t = tab();
    const ri = Number(row.dataset.i);
    if (!t.items[t.rows[ri]]) return void e.preventDefault();
    const path = itemPath(t, t.items[t.rows[ri]]);
    if (!t.sel.has(path)) setCursor(ri, { scroll: false });
    dragPaths = selectedPaths();
    row.removeAttribute("draggable");
    if (!isDev() && api.fs_drag_out) {
      // En la app, el arrastre lo hace Windows con los archivos de verdad: se pueden soltar en el chat, el correo
      // o el Explorador, y dentro de Navaja llegan igual a los mismos sitios de siempre.
      e.preventDefault();
      const mine = dragPaths;
      nativeDrag = true;
      document.documentElement.dataset.fxdrag = "1";
      api.fs_drag_out(mine).finally(() => setTimeout(() => {
        nativeDrag = false;
        delete document.documentElement.dataset.fxdrag;
        if (dragPaths === mine) endDrag();
        else springOff();
      }, 300));
      return;
    }
    e.dataTransfer.setData("text/plain", dragPaths.join("\n"));
    e.dataTransfer.effectAllowed = "copyMove";
    if (dragPaths.length > 1) {
      const ghost = document.createElement("div");
      ghost.className = "fx-ghost";
      ghost.textContent = `${dragPaths.length.toLocaleString("es-ES")} elementos`;
      document.body.append(ghost);
      e.dataTransfer.setDragImage(ghost, -14, -10);
      setTimeout(() => ghost.remove(), 0);
    }
  });
  const endDrag = () => {
    dragPaths = null;
    springOff();
    $$(".drop", root).forEach((x) => x.classList.remove("drop"));
  };
  root.addEventListener("dragend", endDrag);
  // Si la fila de origen desapareció (el arrastre cambió de carpeta), su «dragend» ya no llega aquí: al volver a
  // mover el ratón sin botones, el arrastre ha terminado.
  root.addEventListener("mousemove", (e) => { if (dragPaths && !nativeDrag && !e.buttons) endDrag(); });
  const target = (e) => {
    // Pestaña: soltar ahí mueve a su carpeta; quedarse encima la abre (y se suelta dentro).
    const tabEl = e.target.closest(".fx-tab");
    if (tabEl) {
      const i = Number(tabEl.dataset.i);
      const p = tabs[i]?.path;
      return p ? { el: tabEl, path: p, tab: i } : { el: tabEl, path: null, tab: i };
    }
    const row = e.target.closest(".fx-row");
    if (row) {
      const t = tab();
      const it = t.items[t.rows[Number(row.dataset.i)]];
      if (it && isDir(it) && !dragPaths?.includes(itemPath(t, it))) return { el: row, path: itemPath(t, it), open: true };
    }
    const d = e.target.closest("[data-drop], .crumb[data-go]");
    if (d && (d.dataset.drop ?? d.dataset.go)) return { el: d, path: d.dataset.drop ?? d.dataset.go, open: true };
    // Un hueco de la lista (o una fila que no es carpeta): a la carpeta que se está viendo, si es otra.
    const list = e.target.closest(".fx-list");
    const t = tab();
    if (list && t?.path && !t.search && !dragPaths?.every((p) => dirname(p).toLowerCase() === t.path.replace(/\\$/, "").toLowerCase())) {
      return { el: list, path: t.path };
    }
    return null;
  };
  root.addEventListener("dragover", (e) => {
    if (!dragPaths) return;
    const tg = target(e);
    $$(".drop", root).forEach((x) => x !== tg?.el && x.classList.remove("drop"));
    springOn(tg);
    if (tg && tg.path) {
      e.preventDefault();
      e.dataTransfer.dropEffect = e.ctrlKey ? "copy" : "move";
      tg.el.classList.add("drop");
    } else if (tg && tg.tab != null) e.preventDefault(); // pestaña aún cargando: se puede esperar encima
  });
  root.addEventListener("dragleave", (e) => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) springOff(); });
  root.addEventListener("drop", async (e) => {
    if (!dragPaths) return;
    e.stopPropagation();
    const tg = target(e);
    springOff();
    $$(".drop", root).forEach((x) => x.classList.remove("drop"));
    if (!tg?.path) return void e.preventDefault();
    e.preventDefault();
    const paths = dragPaths;
    dragPaths = null;
    if (paths.every((p) => dirname(p).toLowerCase() === tg.path.replace(/\\$/, "").toLowerCase())) return;
    const t = tab();
    const copy = e.ctrlKey;
    const res = copy ? await api.fs_copy(paths, tg.path) : await api.fs_move(paths, tg.path);
    if (!res.ok) return toast(res.error, { error: true });
    if (res.aborted) return;
    const created = res.created ?? [];
  noteReplaced(res);
    if (created.length) {
      if (copy) pushUndo(`copiar ${countLabel(created)}`, () => api.fs_trash(created, false));
      else pushUndo(`mover ${countLabel(created)}`, () => moveBack(created, paths));
    }
    if (t.search) {
      const gone = new Set(copy ? [] : paths);
      t.items = t.items.filter((it) => !gone.has(itemPath(t, it)));
      rebuild(t);
      paint();
      renderStatus();
    } else await afterChange(t);
  });
}

// Arrastre con muelle (como en macOS o File Pilot): con algo arrastrado, quedarse un momento sobre una pestaña
// la abre, y sobre una carpeta (fila, lugar de la barra o miga de la ruta) entra en ella; luego se suelta dentro.
const SPRING_TAB = 450;
const SPRING_DIR = 850;
let spring = null; // { key, el, timer }
function springOn(tg) {
  const key = tg ? (tg.tab != null ? `tab:${tg.tab}` : tg.open ? `dir:${tg.path}` : "") : "";
  if (spring?.key === key) return;
  springOff();
  if (!key || (tg.tab != null && tg.tab === cur)) return;
  const el = tg.el;
  el.classList.add("spring");
  el.style.setProperty("--spring", `${tg.tab != null ? SPRING_TAB : SPRING_DIR}ms`);
  spring = {
    key, el,
    timer: setTimeout(() => {
      spring = null;
      el.classList.remove("spring");
      if (!dragPaths) return;
      if (tg.tab != null) switchTab(tg.tab);
      else go(tg.path);
    }, tg.tab != null ? SPRING_TAB : SPRING_DIR),
  };
}
function springOff() {
  if (!spring) return;
  clearTimeout(spring.timer);
  spring.el.classList.remove("spring");
  spring = null;
}

function onClick(e) {
  if (swallowClick) { // el clic que llega al soltar un recuadro
    swallowClick = false;
    return;
  }
  const t = e.target;
  const mi = t.closest(".mi");
  if (mi) {
    const menu = $(".fx-menu", root);
    const item = menu._items?.[Number(mi.dataset.mi)];
    closeMenu();
    return item?.run?.();
  }
  if (t.closest(".tx")) return closeTab(Number(t.closest(".tx").dataset.close));
  const tabEl = t.closest(".fx-tab");
  if (tabEl) return switchTab(Number(tabEl.dataset.i));
  if (t.closest(".fx-tabs") && !t.closest(".tadd") && e.detail === 2) return newTabAt(); // doble clic en la tira: pestaña nueva
  const un = t.closest("[data-unpin]");
  if (un) return togglePin(un.dataset.unpin);
  const ur = t.closest("[data-unrecent]");
  if (ur) {
    delete prefs.visits[ur.dataset.unrecent.toLowerCase()];
    renderSide();
    return persist();
  }
  const sort = t.closest("[data-sort]");
  if (sort) return setSort(sort.dataset.sort);
  const row = t.closest(".fx-row");
  if (row && !t.closest("input")) {
    const ri = Number(row.dataset.i);
    const tb = tab();
    const it = tb.items[tb.rows[ri]];
    if (!it) return;
    // Doble clic: el primer clic ya ha seleccionado. Se mira e.detail y no «dblclick» porque Chromium
    // no manda «dblclick» si la fila se ha repintado entre los dos clics.
    if (e.detail === 2 && !e.shiftKey) return openItem(it);
    if (e.detail > 2) return;
    if (e.shiftKey) setCursor(ri, { extend: true, add: e.ctrlKey || e.metaKey, scroll: false });
    else if (e.ctrlKey || e.metaKey) {
      const p = itemPath(tb, it);
      if (tb.sel.has(p)) tb.sel.delete(p);
      else tb.sel.add(p);
      tb.anchor = ri;
      setCursor(ri, { keep: true, scroll: false });
    } else setCursor(ri, { scroll: false });
    return $(".fx-list", root).focus({ preventScroll: true });
  }
  const sub = t.closest("[data-sub]");
  if (sub) return crumbMenu(sub);
  const goEl = t.closest("[data-go]");
  if (goEl) return go(goEl.dataset.go);
  if (t.closest(".fx-path") && !t.closest(".crumb")) return editPath();
  if (t.closest(".fx-list") && !row) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    const tb = tab();
    tb.sel = new Set();
    paint();
    renderStatus();
    renderPreview();
    return;
  }
  const btn = t.closest("[data-a]");
  const act = btn?.dataset.a;
  if (!act) return;
  switch (act) {
    case "back": return back();
    case "fwd": return fwd();
    case "up": return up();
    case "refresh": return reload();
    case "newtab": return newTabAt();
    case "newdir": return newFolder();
    case "clear-filter": e.preventDefault(); clearFilter(); return $(".fx-filter input", root).focus();
    case "mode": e.preventDefault(); return setMode(tab().mode === "deep" ? "filter" : "deep");
    case "hidden": return toggleHidden();
    case "view": return toggleView();
    case "preview": return togglePreview();
    case "dirs-first": return toggleDirsFirst();
    case "type-filter": return $(".fx-tf", root) ? closeTypeFilter() : openTypeFilter(btn);
    case "type-clear": return setTypes(tab(), null);
    case "op-cancel": return op && api.fs_search_cancel(op.job);
    case "groups": return toggleGroups();
    case "mini": return toggleMini();
    case "opts": {
      const r = btn.getBoundingClientRect();
      return openMenu(r.right - 260, r.bottom + 4, viewMenu());
    }
    case "calc": return calcSize();
    case "hash": return calcHash();
    case "open": return openSelected();
    case "props": return showProps(selectedPaths());
    default: return undefined;
  }
}

function toggleHidden() {
  prefs.hidden = !prefs.hidden;
  $('[data-a="hidden"]', root).setAttribute("aria-pressed", String(prefs.hidden));
  const t = tab();
  rebuild(t);
  paint();
  renderStatus();
  renderPreview();
  persist();
}

function toggleDirsFirst() {
  prefs.dirsFirst = !prefs.dirsFirst;
  rebuild(tab());
  paint();
  renderStatus();
  persist();
}

/** Separadores Hoy, Ayer, Esta semana… Solo tienen sentido ordenando por fecha: si no, se ordena por fecha
 *  (lo más reciente arriba). Volver a pulsarlo los quita y deja el orden como está. */
function toggleGroups() {
  const on = prefs.groups && prefs.sort[0] === "date";
  prefs.groups = !on;
  if (prefs.groups && prefs.sort[0] !== "date") prefs.sort = ["date", -1];
  const t = tab();
  rebuild(t);
  renderHead();
  paint(true);
  if (t.cursor >= 0) scrollTo(t.cursor);
  renderStatus();
  persist();
}

function toggleMini() {
  prefs.mini = !prefs.mini;
  miniSoon(true);
  renderStatus();
  persist();
}

// Minimapa: a la derecha de la lista, toda la carpeta en pequeño (una raya por elemento, con el color de su
// tipo y el largo de su nombre, como el minimapa de un editor de código) y un recuadro con lo que se ve.
// Arrastrar el recuadro o pulsar en cualquier punto mueve la lista. Solo sale si la lista es larga.
let miniRaf = 0;
let miniDrag = null;
function miniSoon(force = false) {
  if ((!prefs.mini && !force) || miniRaf) return;
  miniRaf = requestAnimationFrame(() => { miniRaf = 0; drawMini(); });
}

function miniGeom(t) {
  const list = $(".fx-list", root);
  const grid = effView() === "grid";
  const cols = grid ? colsNow() : 1;
  const content = grid ? Math.ceil(t.rows.length / cols) * TILE_H : yOf(t, t.rows.length);
  const c = $(".fx-mini", root);
  // Como mucho 4 px por fila: con pocas filas, el mapa ocupa solo la parte de arriba.
  const k = Math.min(c.clientHeight / Math.max(1, content), 4 / (grid ? TILE_H : ROW_H));
  return { list, grid, cols, content, k };
}

function drawMini() {
  const c = $(".fx-mini", root);
  const t = tab();
  const list = $(".fx-list", root);
  const show = prefs.mini && t && t.path && t.rows.length && list.scrollHeight > list.clientHeight * 1.6;
  if (c.hidden !== !show) {
    c.hidden = !show;
    if (show) return miniSoon(); // recién visible: su tamaño llega en el siguiente fotograma
  }
  if (!show) return;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
  }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const { grid, cols, content, k } = miniGeom(t);
  const css = getComputedStyle($(".fx", root));
  const color = {};
  const colorOf = (key) => (color[key] ??= css.getPropertyValue(`--k-${key}`).trim() || "#888");
  const fg = css.getPropertyValue("--fg").trim();
  const fg3 = css.getPropertyValue("--fg-3").trim();
  const n = t.rows.length;
  const unit = grid ? TILE_H : ROW_H;
  const rowPx = unit * k;
  const bar = (r, y, h) => {
    const it = t.items[t.rows[r]];
    if (!it) return;
    const name = labelOf(t, it);
    let x = 7, w = Math.min(W - 14, 5 + name.length * 1.5);
    if (grid) {
      const cw = (W - 12) / cols;
      x = 6 + (r % cols) * cw + 1;
      w = Math.max(1, cw - 2);
    }
    if (t.sel.has(itemPath(t, it))) {
      g.globalAlpha = 0.22;
      g.fillStyle = fg;
      g.fillRect(grid ? x - 1 : 0, y, grid ? w + 2 : W, Math.max(1, h));
    }
    g.globalAlpha = it[1] & (F_HIDDEN | F_SYSTEM) ? 0.35 : 0.8;
    g.fillStyle = colorOf(isDir(it) ? "dir" : kindOf(it).key);
    g.fillRect(x, y + (h > 3 ? 1 : 0), w, Math.max(1, h > 3 ? h - 2 : h));
  };
  if (rowPx >= 1) {
    for (let r = 0; r < n; r++) {
      const y = (grid ? Math.floor(r / cols) * TILE_H : yOf(t, r)) * k;
      if (y > H) break;
      bar(r, y, rowPx);
    }
  } else {
    // Más filas que píxeles: una raya por píxel, la de la fila que cae ahí.
    const end = Math.min(H, Math.ceil(content * k));
    for (let py = 0; py < end; py++) {
      const y = py / k;
      if (grid) {
        const line = Math.floor(y / TILE_H);
        for (let col = 0; col < cols; col++) if (line * cols + col < n) bar(line * cols + col, py, 1);
      } else bar(Math.min(n - 1, riAt(t, y)), py, 1);
    }
  }
  // Separadores de fecha: una línea y, si hay sitio, su nombre.
  const groups = grid ? null : groupsOf(t);
  if (groups) {
    g.font = "600 9px system-ui, sans-serif";
    g.textBaseline = "top";
    for (let i = 0; i < groups.length; i++) {
      const y = Math.round((yOf(t, groups[i].ri) - HDR_H) * k);
      const next = i + 1 < groups.length ? (yOf(t, groups[i + 1].ri) - HDR_H) * k : H;
      g.globalAlpha = 0.5;
      g.fillStyle = fg3;
      g.fillRect(0, y, W, 1);
      if (next - y >= 13) {
        const label = groups[i].label;
        const tw = g.measureText(label).width;
        g.globalAlpha = 0.92;
        g.fillStyle = css.getPropertyValue("--rail").trim() || "#111";
        g.fillRect(3, y + 2, tw + 6, 11);
        g.globalAlpha = 1;
        g.fillStyle = fg;
        g.fillText(label, 6, y + 3);
      }
    }
  }
  // Lo que se ve ahora.
  const vy = list.scrollTop * k;
  const vh = Math.max(14, list.clientHeight * k);
  g.globalAlpha = miniDrag ? 0.16 : 0.1;
  g.fillStyle = fg;
  g.fillRect(0, vy, W, vh);
  g.globalAlpha = 0.35;
  g.strokeStyle = fg;
  g.lineWidth = 1;
  g.strokeRect(0.5, Math.round(vy) + 0.5, W - 1, Math.round(vh) - 1);
  g.globalAlpha = 1;
}

function bindMini() {
  const c = $(".fx-mini", root);
  const list = $(".fx-list", root);
  const to = (py, grab) => {
    const { k } = miniGeom(tab());
    list.scrollTop = Math.max(0, (py - grab) / k);
  };
  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const t = tab();
    if (!t) return;
    const { k } = miniGeom(t);
    const py = e.offsetY;
    const vy = list.scrollTop * k;
    const vh = Math.max(14, list.clientHeight * k);
    // Sobre el recuadro: se arrastra desde donde se cogió. Fuera: salta para que ese punto quede en el centro.
    const grab = py >= vy && py <= vy + vh ? py - vy : vh / 2;
    miniDrag = { grab };
    c.setPointerCapture(e.pointerId);
    to(py, grab);
    miniSoon();
  });
  c.addEventListener("pointermove", (e) => { if (miniDrag) to(e.offsetY, miniDrag.grab); });
  const end = () => {
    if (!miniDrag) return;
    miniDrag = null;
    miniSoon();
    list.focus({ preventScroll: true });
  };
  c.addEventListener("pointerup", end);
  c.addEventListener("pointercancel", end);
  c.addEventListener("wheel", (e) => {
    e.preventDefault();
    list.scrollTop += e.deltaY;
  }, { passive: false });
}

function toggleTint() {
  prefs.tint = !prefs.tint;
  $(".fx", root).dataset.tint = String(prefs.tint);
  persist();
}

function toggleView() {
  prefs.view = prefs.view === "grid" ? "list" : "grid";
  $(".fx", root).dataset.view = effView();
  $('[data-a="view"]', root).innerHTML = ic(prefs.view === "grid" ? "list" : "layout-grid", 17).__raw;
  renderHead();
  renderStatus();
  const t = tab();
  $(".fx-list", root).scrollTop = 0;
  paint(true);
  if (t?.cursor >= 0) scrollTo(t.cursor, true);
  persist();
}

function togglePreview() {
  prefs.preview = !prefs.preview;
  $(".fx", root).dataset.preview = String(prefs.preview);
  $('[data-a="preview"]', root).setAttribute("aria-pressed", String(prefs.preview));
  renderPreview();
  paintSoon();
  persist();
}

/** «Mostrar en la carpeta» desde el reproductor o los visores: la carpeta en la pestaña actual, con el archivo seleccionado. */
export async function revealPath(path) {
  // Con la ventana recién abierta (desde un visor), la vista aún está cargando sus pestañas: se espera.
  await starting;
  const t = tab();
  if (!t) return;
  const dir = dirname(path);
  if (t.path && !t.search && t.path.toLowerCase() === dir.toLowerCase()) {
    const i = t.rows.findIndex((k) => itemPath(t, t.items[k]).toLowerCase() === path.toLowerCase());
    if (i >= 0) {
      t.anchor = i;
      setCursor(i, { scroll: false });
      scrollTo(i, true);
      return;
    }
  }
  await go(/^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir, { select: [path] });
}

/** Archivos soltados desde fuera (el Explorador de Windows, otra ventana): se copian a la carpeta abierta. */
export async function dropPaths(paths) {
  const t = tab();
  if (!t?.path || t.search) return toast("Abre una carpeta para soltar archivos en ella.", { error: true });
  const res = await api.fs_copy(paths, t.path);
  if (!res.ok) return toast(res.error, { error: true });
  if (res.aborted) return;
  const created = res.created ?? [];
  noteReplaced(res);
  if (created.length) pushUndo(`copiar ${countLabel(created)}`, () => api.fs_trash(created, false));
  await afterChange(t, created.length ? created : null);
  toast(`${countLabel(paths)} ${paths.length === 1 ? "copiado" : "copiados"} a esta carpeta.`, { timeout: 2500 });
}

// Teclado -----------------------------------------------------------------------------------------------------------------------------------------------
export function onKey(e) {
  if (!started || !tab() || tab().path === null) return false;
  if (QL?.isQuickLookOpen() && !QL.isQuickLookDocked()) return QL.quickLookKey(e);
  if (paletteOpen()) return false;
  const tag = e.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || renaming || e.target.closest?.("[role=dialog]")) return false;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const t = tab();
  const grid = effView() === "grid";
  const cols = grid ? colsNow() : 1;
  const page = Math.max(1, Math.floor($(".fx-list", root).clientHeight / (grid ? TILE_H : ROW_H) - 1)) * cols;
  const typing = e.key === " " && !mod && typed.text && performance.now() - typed.at < 900;
  if (!typing && QL?.isQuickLookDocked() && QL.quickLookKey(e)) return true;

  if (e.altKey) {
    if (k === "ArrowLeft") return back(), true;
    if (k === "ArrowRight") return fwd(), true;
    if (k === "ArrowUp") return up(), true;
    if (k === "Enter") return t.sel.size && showProps(selectedPaths()), true;
    if (k === "p") return togglePreview(), true;
    return false;
  }
  if (mod) {
    switch (k) {
      case "a": selectAll(); return true;
      case "c": if (e.shiftKey) copyPaths(); else doCopy(false); return true;
      case "x": doCopy(true); return true;
      case "v": if (e.shiftKey) toggleView(); else doPaste(); return true;
      case "d": duplicate(); return true;
      case "z": undo(); return true;
      case "l": editPath(); return true;
      case "p": gotoPalette(); return true;
      case "f": setMode(e.shiftKey ? "deep" : "filter"); return true;
      case "e": setMode("filter"); return true;
      case "t": if (e.shiftKey) reopenTab(); else newTabAt(); return true;
      case "w": closeTab(cur); return true;
      case "h": toggleHidden(); return true;
      case "n": if (e.shiftKey) { newFolder(); return true; } return false;
      case "Tab": switchTab((cur + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length); return true;
      case "ArrowUp": setCursor(t.cursor - cols, { keep: true }); return true;
      case "ArrowDown": setCursor((t.cursor < 0 ? -cols : t.cursor) + cols, { keep: true }); return true;
      case "ArrowLeft": if (grid) setCursor(t.cursor - 1, { keep: true }); return true;
      case "ArrowRight": if (grid) setCursor(t.cursor + 1, { keep: true }); return true;
      case "Enter": if (t.sel.size) openSelected(); return true;
      case " ": if (t.cursor >= 0) { // Ctrl+Espacio: marcar o desmarcar sin mover la selección
        const p = itemPath(t, t.items[t.rows[t.cursor]]);
        if (t.sel.has(p)) t.sel.delete(p);
        else t.sel.add(p);
        t.anchor = t.cursor;
        paint();
        renderStatus();
        renderPreview();
      } return true;
      default: return false;
    }
  }
  if (e.shiftKey && k === "F10") {
    kbdMenuAt = performance.now();
    const r = root.querySelector(".fx-row.cur")?.getBoundingClientRect() ?? $(".fx-list", root).getBoundingClientRect();
    openMenu(r.left + 40, r.bottom, contextFor({ target: root.querySelector(".fx-row.cur") ?? $(".fx-list", root) }));
    return true;
  }
  switch (k) {
    case "ArrowDown": setCursor((t.cursor < 0 ? -cols : t.cursor) + cols, { extend: e.shiftKey }); return true;
    case "ArrowUp": setCursor(t.cursor - cols, { extend: e.shiftKey }); return true;
    case "ArrowRight": if (grid) setCursor(t.cursor + 1, { extend: e.shiftKey }); else if (t.cursor >= 0 && isDir(t.items[t.rows[t.cursor]])) openItem(t.items[t.rows[t.cursor]]); return true;
    case "ArrowLeft": if (grid) setCursor(t.cursor - 1, { extend: e.shiftKey }); else up(); return true;
    case "PageDown": setCursor(Math.max(0, t.cursor) + page, { extend: e.shiftKey }); return true;
    case "PageUp": setCursor(Math.max(0, t.cursor) - page, { extend: e.shiftKey }); return true;
    case "Home": setCursor(0, { extend: e.shiftKey }); return true;
    case "End": setCursor(t.rows.length - 1, { extend: e.shiftKey }); return true;
    case "Enter": openSelected(); return true;
    case "Backspace": up(); return true;
    case "F2": startRename(); return true;
    case "F1": openHelp($(".fx", root), HELP); return true;
    case "F5": reload(); return true;
    case "Delete": if (t.sel.size) doDelete(e.shiftKey); return true;
    case " ": if (typing) break; quickLook(); return true;
    case "Escape":
      if (closeMenu()) return true;
      if (band) return endBand(null, true), true;
      if (t.search) return leaveSearch(), true;
      if (t.filter) return clearFilter(), true;
      if (clipCut.size) { clipCut = new Set(); clipVer++; paint(); return true; }
      if (t.sel.size) { t.sel = new Set(); paint(); renderStatus(); renderPreview(); return true; }
      return false;
    case "ContextMenu": {
      kbdMenuAt = performance.now();
      const r = root.querySelector(".fx-row.cur")?.getBoundingClientRect() ?? $(".fx-list", root).getBoundingClientRect();
      openMenu(r.left + 40, r.bottom, contextFor({ target: root.querySelector(".fx-row.cur") ?? $(".fx-list", root) }));
      return true;
    }
    default: break;
  }
  // Escribir con la lista enfocada salta al primer elemento que empieza así.
  if (e.key.length === 1 && !e.altKey) {
    const now = performance.now();
    typed = { text: (now - typed.at > 900 ? "" : typed.text) + fold(e.key), at: now };
    const from = typed.text.length === 1 ? Math.max(0, t.cursor + 1) : Math.max(0, t.cursor);
    const order = [...t.rows.keys()];
    const hit = order.slice(from).concat(order.slice(0, from)).find((i) => fold(labelOf(t, t.items[t.rows[i]])).startsWith(typed.text));
    if (hit !== undefined) setCursor(hit);
    return true;
  }
  return false;
}
