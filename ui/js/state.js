// Estado compartido entre vistas: catálogo de operaciones, ajustes y trabajos.
import { WINDOW, api, emit, on } from "./api.js";
import { dirname } from "./util.js";

export const state = {
  catalog: { kinds: {}, operations: [], failed: {} },
  ops: {}, // id -> operación
  settings: {},
  jobs: new Map(),
};

export async function loadCatalog() {
  state.catalog = await api.catalog();
  state.ops = Object.fromEntries(state.catalog.operations.map((op) => [op.id, op]));
  return state.catalog;
}

export async function loadSettings() {
  state.settings = await api.settings_get();
  return state.settings;
}

export async function saveSettings(changes) {
  state.settings = await api.settings_set(changes);
  return state.settings;
}

const VIEWABLE = /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|aiff?|alac|jpe?g|png|webp|avif|heic|heif|bmp|tiff?|gif|pdf|mp4|m4v|mov|mkv|webm|avi|wmv|mpe?g|ts|mts|3gp|flv)$/i;

/** Abre un resultado: audio, vídeo, imágenes y PDF, dentro de Navaja; lo demás, con su programa. */
export function openResult(path) {
  if (VIEWABLE.test(path)) emit("files", { paths: [path], open: true });
  else api.open_path(path);
}

/** Carpetas desde las que se abrió algo en el explorador de Navaja (en minúsculas). */
export const openedFromExplorer = new Set();

/** «Mostrar en la carpeta»: si el archivo se abrió desde el explorador de Navaja, vuelve a él con el
 *  archivo seleccionado; si no, al explorador de Windows del usuario (File Pilot). */
export function reveal(path) {
  // En un visor o ventana aparte: al explorador de Navaja (la ventana principal se abre si no lo estaba).
  if (WINDOW !== "main") return api.win_send("main", "files-reveal", { path });
  if (openedFromExplorer.has(dirname(path).toLowerCase())) emit("files-reveal", { path });
  else api.reveal(path);
}

export const opsFor = (kind) => state.catalog.operations.filter((op) => op.kind === kind && !op.hidden);
export const kindLabel = (kind) => state.catalog.kinds[kind]?.label ?? kind;

// Los avisos de progreso llegan sin la lista de entradas (jobs.py): se completa con la última conocida. Este
// manejador se registra antes que los de las vistas (app.js importa state.js primero), así que ellas ya la ven.
on("job", (job) => {
  if (!job.inputs) job.inputs = state.jobs.get(job.id)?.inputs ?? [];
  state.jobs.set(job.id, job);
});

/** Destino de los resultados según los ajustes. null si el usuario cancela el diálogo. */
export async function chooseDestination(firstPath, { download = false } = {}) {
  const s = state.settings;
  if (s.dest_mode === "folder" && s.dest_folder) return { mode: "folder", folder: s.dest_folder };
  if (s.dest_mode === "same") {
    return download ? { mode: "folder", folder: s.download_folder } : { mode: "same" };
  }
  const initial = download ? s.download_folder : firstPath ? dirname(firstPath) : s.last_folder;
  const folder = await api.pick_folder(initial || "");
  if (!folder) return null;
  await saveSettings(download ? { download_folder: folder } : { last_folder: folder });
  return { mode: "folder", folder };
}

export function destinationLabel({ download = false } = {}) {
  const s = state.settings;
  if (s.dest_mode === "folder" && s.dest_folder) return s.dest_folder;
  if (s.dest_mode === "same") return download ? s.download_folder : "Junto al original";
  return "Se elige al empezar";
}
