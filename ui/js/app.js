// Arranque: navegación, arrastrar y soltar, atajos de teclado y reparto de archivos.
import { api, isDev, on, ready } from "./api.js";
import { loadCatalog, loadSettings, state } from "./state.js";
import { applyTheme } from "./theme.js";
import { initTips, setTipsEnabled } from "./tips.js";
import { $, $$, hydrateIcons, plural } from "./util.js";
import * as activity from "./views/activity.js";
import * as convert from "./views/convert.js";
import * as filesView from "./views/files.js";
import * as open from "./views/open.js";
import * as pdf from "./views/pdf.js";
import * as settings from "./views/settings.js";

const VIEWS = { convert, pdf, open, files: filesView, activity, settings };
const ORDER = ["convert", "pdf", "open", "files", "activity"];
const PDF_LIKE = /\.(pdf|png|jpe?g|webp|heic|heif|bmp|tiff?|gif|avif)$/i;
const mounted = new Set();
let current = null;
let pending = null; // vista pedida antes de que estuviera montada
let allMounted;
const everything = new Promise((resolve) => { allMounted = resolve; });

function show(name) {
  if (name === current) return;
  if (!mounted.has(name)) {
    pending = name;
    return;
  }
  VIEWS[current]?.onHide?.();
  current = name;
  for (const item of $$(".nav-item")) {
    if (item.dataset.view === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const view of $$(".view")) view.hidden = view.dataset.view !== name;
  VIEWS[name].onShow?.();
}

function mount(name) {
  VIEWS[name].mount($(`#view-${name}`));
  mounted.add(name);
}

/** Archivos que llegan arrastrados o desde el Explorador. open: doble clic en un audio
 *  (Navaja como programa predeterminado): se reproduce en vez de ir a Convertir. */
async function receiveFiles(paths, { open: wantsOpen = false, source = "" } = {}) {
  if (!paths?.length) return;
  if ((wantsOpen || current === "open") && paths.some(open.canOpen)) {
    show("open");
    if (await open.openPaths(paths, { fromShell: source === "shell" })) return;
  }
  await everything;
  if (current === "files") return filesView.dropPaths(paths);
  if (current === "pdf" && paths.every((p) => PDF_LIKE.test(p))) return pdf.addPaths(paths);
  show("convert");
  convert.addPaths(paths);
}

function setupDrop() {
  const zone = $("#dropzone");
  let depth = 0;
  // Lo que arrastra el propio explorador (data-fxdrag) no es una llegada de archivos: eso lo trata él.
  const hasFiles = (e) => !document.documentElement.dataset.fxdrag && [...(e.dataTransfer?.types ?? [])].includes("Files");
  const titles = { pdf: "Suelta para añadir páginas", open: "Suelta para abrir", files: "Suelta para copiar aquí" };
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    $("#dropzone-title").textContent = titles[current] ?? "Suelta para añadir";
    zone.hidden = false;
  });
  window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) zone.hidden = true;
  });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    zone.hidden = true;
  });
}

function setupKeys() {
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const view = VIEWS[current];
    if (mod && /^[1-6]$/.test(e.key)) { e.preventDefault(); return show(ORDER[Number(e.key) - 1]); }
    if (mod && e.key === ",") { e.preventDefault(); return show("settings"); }
    if (mod && e.key.toLowerCase() === "o") { e.preventDefault(); return view?.shortcuts?.add?.(); }
    if (mod && e.key === "Enter" && view?.shortcuts?.run) { e.preventDefault(); return view.shortcuts.run(); }
    if (view?.onKey?.(e)) e.preventDefault();
  });
}

async function railStatus() {
  const loaded = Object.keys(state.catalog.kinds).length - Object.keys(state.catalog.failed ?? {}).length;
  const el = $("#rail-status");
  el.textContent = `${plural(loaded, "motor listo", "motores listos")}`;
  const gpu = await api.gpu();
  el.textContent = `${plural(loaded, "motor listo", "motores listos")}${gpu ? ` · GPU ${gpu.split(" ")[0]}` : ""}`;
}

async function boot() {
  initTips(); // antes que nada: ningún «title» llega a enseñar el recuadro de Windows
  hydrateIcons();
  await ready;
  api.mark("interfaz");
  const [initial] = await Promise.all([api.initial_files(), loadSettings()]);
  applyTheme(state.settings.theme);
  setTipsEnabled(state.settings.tips);
  for (const item of $$(".nav-item")) item.addEventListener("click", () => show(item.dataset.view));
  on("files", (msg) => receiveFiles(msg.paths, msg));
  on("show-view", (name) => show(name));
  // «Convertir» desde Abrir: a Convertir siempre, aunque sean audios o fotos.
  on("convert-files", async ({ paths }) => {
    await everything;
    show("convert");
    convert.addPaths(paths);
  });
  // «Mostrar en la carpeta» de algo abierto desde el explorador: vuelve al explorador de Navaja.
  on("files-reveal", async ({ path }) => {
    await everything;
    show("files");
    filesView.revealPath(path);
  });
  // «Editar páginas…» desde el lector de PDF: el archivo entra en el editor de la vista PDF.
  on("pdf-edit", async ({ paths }) => {
    await everything;
    show("pdf");
    pdf.addPaths(paths);
  });
  setupDrop();
  setupKeys();

  // El reproductor no necesita el catálogo de conversiones, que tarda en cargar: con doble
  // clic en un audio, suena antes de que estén listos los motores.
  mount("open");
  const params = new URLSearchParams(location.search);
  if (initial.open) receiveFiles(initial.paths, { open: true, source: "shell" });
  // Si la principal se ha abierto desde un visor («Abrir en Navaja», «Mostrar en la carpeta»), le llega aquí.
  for (const msg of await api.main_hello()) window.navaja.receive(msg);
  await loadCatalog();
  for (const name of Object.keys(VIEWS)) if (!mounted.has(name)) mount(name);
  allMounted();
  api.mark("todo montado");
  if (!current) show(pending ?? params.get("view") ?? "convert");
  else if (pending) show(pending);
  railStatus();
  if (!initial.open) receiveFiles(initial.paths);

  // Servidor de desarrollo: ?demo=convert|pdf|open carga archivos de muestra para revisar la interfaz
  // (con &file=<ruta>, ese archivo).
  if (isDev() && params.get("demo")) {
    const files = params.get("file") ? [params.get("file")] : await api.dev_files(params.get("demo"));
    if (params.get("demo") === "pdf") pdf.addPaths(files);
    else if (params.get("demo") === "open") open.openPaths(files.slice(0, 1));
    else convert.addPaths(files);
  }
}

boot();
