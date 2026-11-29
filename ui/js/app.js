import { plural, t } from "./i18n.js";
// Arranque: navegación, arrastrar y soltar, atajos de teclado y reparto de archivos.
import { api, isDev, on, ready } from "./api.js";
import { loadCatalog, state } from "./state.js";
import { applyTheme } from "./theme.js";
import { initTips, setTipsEnabled } from "./tips.js";
import { $, $$, hydrateIcons, toast } from "./util.js";
import * as activity from "./views/activity.js";
import * as convert from "./views/convert.js";
import * as pdf from "./views/pdf.js";
import * as settings from "./views/settings.js";

const VIEWS = { convert, pdf, activity, settings };
const ORDER = ["convert", "pdf", "activity"];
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

/** Archivos que llegan arrastrados o desde el clic derecho del Explorador («Convertir con Navaja»). */
async function receiveFiles(paths) {
  if (!paths?.length) return;
  await everything;
  if (current === "pdf" && paths.every((p) => PDF_LIKE.test(p))) return pdf.addPaths(paths);
  show("convert");
  convert.addPaths(paths);
}

function setupDrop() {
  const zone = $("#dropzone");
  let depth = 0;
  // Lo que arrastra el propio explorador (data-fxdrag) no es una llegada de archivos: eso lo trata él.
  const hasFiles = (e) => !document.documentElement.dataset.fxdrag && [...(e.dataTransfer?.types ?? [])].includes("Files");
  const titles = { pdf: t("drop.pdf") };
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    $("#dropzone-title").textContent = titles[current] ?? t("drop.add");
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
  el.textContent = `${plural("count.engines", loaded)}`;
  const gpu = await api.gpu();
  el.textContent = `${plural("count.engines", loaded)}${gpu ? ` · GPU ${gpu.split(" ")[0]}` : ""}`;
}

/** Sin licencia, una línea discreta en la barra lateral (nunca una ventana que interrumpa). Pasadas dos semanas
 *  de uso, además, un aviso al abrir. */
async function railLicense(status) {
  const lic = status ?? (await api.license_status());
  const el = $("#rail-license");
  el.hidden = lic.valid;
  if (lic.valid) return;
  el.textContent = lic.state === "invalid" ? t("license.invalid") : t("license.buyPrompt");
  if (lic.nag && !status && !sessionStorage.getItem("nv-nag")) {
    sessionStorage.setItem("nv-nag", "1");
    toast(t("license.reminder", { days: plural("count.days", lic.days) }), {
      action: t("license.view"), onAction: () => show("settings"), timeout: 12000,
    });
  }
}

async function boot() {
  initTips(); // antes que nada: ningún «title» llega a enseñar el recuadro de Windows
  hydrateIcons();
  await ready;
  api.mark("interfaz");
  const [initial, appInfo] = await Promise.all([api.initial_files(), api.app_info()]);
  state.appInfo = appInfo;
  $("#rail-license").addEventListener("click", () => show("settings"));
  on("license", (lic) => railLicense(lic));
  on("update", (info) => toast(t("update.announcement", { version: info.latest.version }), {
    action: t("download"), onAction: () => api.open_url(info.latest.setup || info.latest.url), timeout: 15000,
  }));
  applyTheme(state.settings.theme);
  setTipsEnabled(state.settings.tips);
  for (const item of $$(".nav-item")) item.addEventListener("click", () => show(item.dataset.view));
  on("files", (msg) => receiveFiles(msg.paths));
  on("show-view", (name) => show(name));
  setupDrop();
  setupKeys();

  const params = new URLSearchParams(location.search);
  await loadCatalog();
  for (const name of Object.keys(VIEWS)) if (!mounted.has(name)) mount(name);
  allMounted();
  api.mark("todo montado");
  const afterLanguageChange = sessionStorage.getItem("nv-language-view");
  sessionStorage.removeItem("nv-language-view");
  if (!current) show(pending ?? afterLanguageChange ?? params.get("view") ?? "convert");
  else if (pending) show(pending);
  railStatus();
  railLicense().catch(() => {});
  receiveFiles(initial.paths);

  // Servidor de desarrollo: ?demo=convert|pdf carga archivos de muestra para revisar la interfaz
  // (con &file=<ruta>, ese archivo).
  if (isDev() && params.get("demo")) {
    const files = params.get("file") ? [params.get("file")] : await api.dev_files(params.get("demo"));
    if (params.get("demo") === "pdf") pdf.addPaths(files);
    else convert.addPaths(files);
  }
}

boot();
