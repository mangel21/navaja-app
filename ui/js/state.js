import { t } from "./i18n.js";
// Estado compartido entre vistas: catálogo de operaciones, ajustes y trabajos.
import { api, on } from "./api.js";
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

/** Abre un resultado con su programa de Windows. */
export function openResult(path) {
  api.open_path(path);
}

/** «Mostrar en la carpeta»: el explorador que use el usuario. */
export function reveal(path) {
  api.reveal(path);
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
  if (s.dest_mode === "same") return download ? s.download_folder : t("destination.original");
  return t("destination.askAtStart");
}
