// Vista Convertir: lista de archivos a la izquierda, ajustes por tipo a la derecha.
// Al pulsar Convertir, los archivos pasan a una tanda con su propia pestaña (progreso
// total y visual) y la lista queda libre para preparar la siguiente, que espera en cola.
import { api, emit, on } from "../api.js";
import { defaults, optionsHTML, readControl, segmentedHTML } from "../controls.js";
import { createFlow } from "../flow.js";
import { chooseDestination, destinationLabel, openResult, opsFor, saveSettings, state } from "../state.js";
import { basename, fmtSize, html, ic, limiter, morph, plural, raw, tagHTML, toast } from "../util.js";

const KIND_ORDER = ["image", "video", "audio", "pdf", "document", "data", "model3d"];
const GROUP_TITLE = { image: "Imágenes", video: "Vídeos", audio: "Audio", pdf: "PDF", document: "Documentos", data: "Datos", model3d: "Modelos 3D" };
const DEFAULT_TARGET = { image: "jpg", video: "mp4", audio: "mp3", pdf: "jpg", document: "pdf", data: "xlsx", model3d: "stl" };
const THUMB_CONTAIN = new Set(["audio", "model3d", "pdf"]);
const NOUN = {
  image: ["imagen", "imágenes"], video: ["vídeo", "vídeos"], audio: ["audio", "audios"], pdf: ["PDF", "PDF"],
  document: ["documento", "documentos"], data: ["tabla", "tablas"], model3d: ["modelo 3D", "modelos 3D"],
};
const PREVIEWS = 10;

let root;
let rows = []; // la lista que se está preparando (pestaña «Nueva»)
const groups = {}; // familia -> { op, target, opts }
const batches = []; // tandas enviadas: { id, title, rows, jobs, previews, done, failed, first, started, finished }
const jobRows = new Map(); // id de trabajo -> { batch, rows }
let active = "new"; // pestaña visible: "new" o el id de una tanda
let flow = null;
let chromeQueued = false;
let starting = false;
let seq = 0;
let batchSeq = 0;
const queue = limiter(4);
const previewQueue = limiter(2);

export function mount(el) {
  root = el;
  render();
  root.addEventListener("click", onClick);
  root.addEventListener("input", onControl);
  root.addEventListener("change", onControl);
  on("job", onJob);
}

export const shortcuts = { add: pickFiles, run: start };

export function onHide() {
  flow?.destroy();
  flow = null;
}

export function onShow() {
  if (active !== "new" && !flow) render();
}

// Datos --------------------------------------------------------------------------
export async function addPaths(paths) {
  const infos = await api.inspect(paths);
  const known = new Set(rows.map((r) => r.path));
  const fresh = infos
    .filter((i) => !known.has(i.path))
    .map((i) => ({ ...i, id: `r${++seq}`, status: "idle", progress: 0, meta: "", thumb: null, outputs: [], error: "", message: "" }));
  if (!fresh.length) {
    if (infos.length) toast("Esos archivos ya están en la lista.");
    return;
  }
  rows.push(...fresh);
  for (const r of fresh) if (r.kind) ensureGroup(r.kind);
  active = "new";
  render();
  for (const r of fresh) loadDetails(r);
  const unknown = fresh.filter((r) => !r.kind).length;
  if (unknown) toast(`${plural(unknown, "archivo no tiene", "archivos no tienen")} un formato compatible.`);
}

function ensureGroup(kind) {
  if (groups[kind]) return;
  const ops = opsFor(kind);
  const pref = state.settings.prefs?.[kind] ?? {};
  const op = ops.find((o) => o.id === pref.op) ?? ops[0];
  if (!op) return;
  const targets = op.targets ?? [];
  const target = targets.includes(pref.target) ? pref.target : targets.includes(DEFAULT_TARGET[kind]) ? DEFAULT_TARGET[kind] : targets[0] ?? null;
  groups[kind] = { op: op.id, target, opts: { ...defaults(op), ...(pref.op === op.id ? pref.opts : {}) } };
}

async function loadDetails(r) {
  if (!r.kind) return;
  api.describe(r.path).then((meta) => {
    // Los números sueltos llevan su etiqueta ("3 páginas"); el resto ya se entiende solo.
    r.meta = Object.entries(meta)
      .slice(0, 3)
      .map(([k, v]) => (/^[\d.,]+$/.test(v) ? `${v} ${k.toLowerCase()}` : v))
      .join(" · ");
    patchRow(r);
  });
  queue(() => api.thumbnail(r.path, 96)).then((url) => {
    r.thumb = url;
    patchRow(r);
  });
}

/** null si la fila se puede procesar con el ajuste actual; si no, el motivo. */
function blocker(r) {
  if (!r.kind) return "Formato no compatible";
  const g = groups[r.kind];
  if (!g) return "Motor no disponible (ver Ajustes)";
  const op = state.ops[g?.op];
  if (!op) return "Sin operaciones";
  if (op.accepts && !op.accepts.includes(r.ext)) return `${op.label} no admite .${r.ext}`;
  const allowed = g.target && op.target_accepts?.[g.target];
  if (allowed && !allowed.includes(r.ext)) return `No se puede pasar .${r.ext} a ${g.target.toUpperCase()}`;
  return null;
}

function unchangedReason(r) {
  const g = groups[r.kind];
  if (g?.op === "video.convert" && ["mp4", "mov", "mkv"].includes(g.target)
      && r.ext === g.target && (g.opts.mode ?? "auto") === "auto"
      && !Number(g.opts.height || 0) && !g.opts.mute) {
    return `Ya está en ${g.target.toUpperCase()} · Sin cambios`;
  }
  return null;
}

const isPending = (r) => ["idle", "error", "cancelled"].includes(r.status) && !blocker(r) && !unchangedReason(r);
const isBusy = (r) => r.status === "queued" || r.status === "running";
const currentBatch = () => batches.find((b) => b.id === active) ?? null;

// Pintado ------------------------------------------------------------------------
function render() {
  flow?.destroy();
  flow = null;
  const b = currentBatch();
  if (!b) active = "new";
  const total = rows.reduce((n, r) => n + r.size, 0);
  root.innerHTML = html`
    <header class="view-head">
      <h1>Convertir</h1>
      ${rows.length && !b ? raw(html`<span class="count">${plural(rows.length, "archivo", "archivos")}</span>`) : ""}
      <span class="spacer"></span>
      <button class="btn" data-act="add-files">${ic("file-plus")}Añadir archivos</button>
      <button class="btn" data-act="add-folder">${ic("folder-plus")}Añadir carpeta</button>
    </header>
    ${batches.length ? raw(html`<div class="tabs" role="tablist" aria-label="Conversiones">${raw(tabsHTML())}</div>`) : ""}
    ${raw(b ? batchHTML(b) : rows.length ? workspaceHTML(total) : emptyHTML())}`;
  if (b) {
    flow = createFlow(root.querySelector(".flow"), b, { pctStyle: state.settings.pct_style ?? "paneles", layout: state.settings.flow_layout ?? "ramas", sweep: state.settings.flow_sweep ?? "glow" });
    refreshChrome();
  }
}

function workspaceHTML(total) {
  return html`
    <div class="workspace">
      <div class="list-pane">
        <div class="list" role="list">${raw(rows.map(rowHTML).join(""))}</div>
        <div class="list-foot">
          <span>${plural(rows.length, "archivo", "archivos")} · ${fmtSize(total)}</span>
          <span class="spacer"></span>
          <button class="btn sm ghost" data-act="clear-all">Vaciar lista</button>
        </div>
      </div>
      <aside class="inspector" aria-label="Ajustes de salida">${raw(inspectorHTML())}</aside>
    </div>`;
}

function rowHTML(r) {
  return html`<div class="row" role="listitem" data-row="${r.id}">${raw(rowInner(r))}</div>`;
}

function rowInner(r) {
  const thumb = r.thumb
    ? html`<div class="thumb${THUMB_CONTAIN.has(r.kind) ? " contain" : ""}"><img src="${r.thumb}" alt=""></div>`
    : html`<div class="thumb">${r.ext.slice(0, 4)}</div>`;
  const meta = [r.meta, r.folder].filter(Boolean).join(" · ");
  return html`${raw(thumb)}
    <div class="row-name"><div class="name" title="${r.path}">${r.name}</div><div class="meta">${meta}</div></div>
    <div class="row-size">${fmtSize(r.size)}</div>
    <div>${raw(rowTag(r))}</div>
    ${raw(rowStatus(r))}
    <div class="row-actions">${raw(rowActions(r))}</div>`;
}

/** Lo que sale de la fila: formato u operación. Queda fijo cuando entra en una tanda. */
function targetLabel(r) {
  if (r.to) return r.to;
  const g = groups[r.kind];
  const op = state.ops[g.op];
  return op.targets?.length ? g.target : op.label;
}

function rowTag(r) {
  const from = r.ext || "?";
  const why = r.batch ? null : blocker(r);
  if (why) return tagHTML(from, null, "unsupported");
  const to = targetLabel(r);
  if (r.status === "running") return tagHTML(from, to, r.progress == null ? "indeterminate" : "running", r.progress);
  if (r.status === "queued") return tagHTML(from, to, "queued");
  if (r.status === "done") return tagHTML(from, to, "done");
  if (r.status === "error") return tagHTML(from, to, "error");
  return tagHTML(from, to, "idle");
}

function rowStatus(r) {
  const why = r.batch ? null : blocker(r);
  if (r.status === "error") return html`<div class="row-status err" title="${r.error}">${r.error}</div>`;
  if (r.status === "done") {
    const out = r.outputs[0] ? basename(r.outputs[0]) : "";
    const summary = r.message && r.message !== "Listo" ? r.message : `Listo${out ? " · " + out : ""}`;
    return html`<div class="row-status ok" title="${r.outputs.join("\n")}">${summary}</div>`;
  }
  if (r.status === "running") {
    const pct = r.progress == null ? "" : `${Math.round(r.progress * 100)} %`;
    return html`<div class="row-status" title="${r.message}">${[pct, r.message].filter(Boolean).join(" · ")}</div>`;
  }
  if (r.status === "queued") return html`<div class="row-status">En cola</div>`;
  if (r.status === "cancelled") return html`<div class="row-status">Cancelado</div>`;
  if (why) return html`<div class="row-status">${why}</div>`;
  const unchanged = r.batch ? null : unchangedReason(r);
  if (unchanged) return html`<div class="row-status">${unchanged}</div>`;
  return html`<div class="row-status"></div>`;
}

function rowActions(r) {
  if (isBusy(r)) return html`<button class="btn sm ghost icon-only keep" data-act="cancel" title="Cancelar">${ic("circle-stop", 15)}</button>`;
  if (r.status === "done" && r.outputs.length) {
    return html`<button class="btn sm ghost icon-only keep" data-act="open" title="Abrir">${ic("external-link", 15)}</button>
      <button class="btn sm ghost icon-only keep" data-act="reveal" title="Mostrar en la carpeta">${ic("folder-open", 15)}</button>`;
  }
  if (r.batch) return "";
  const listen = r.kind === "audio" ? html`<button class="btn sm ghost icon-only" data-act="listen" title="Escuchar en Navaja">${ic("play", 15)}</button>`
    : r.kind === "image" ? html`<button class="btn sm ghost icon-only" data-act="listen" title="Ver en Navaja">${ic("eye", 15)}</button>` : "";
  return html`${raw(listen)}<button class="btn sm ghost icon-only" data-act="remove" title="Quitar de la lista">${ic("x", 15)}</button>`;
}

function patchRow(r) {
  const el = root.querySelector(`[data-row="${r.id}"]`);
  if (!el) return;
  // Solo se toca la etiqueta si existe: así su relleno anima en vez de saltar.
  const tag = el.querySelector(".tag");
  const fresh = document.createElement("div");
  fresh.innerHTML = rowInner(r);
  const freshTag = fresh.querySelector(".tag");
  if (tag && freshTag && tag.textContent === freshTag.textContent) {
    tag.dataset.state = freshTag.dataset.state;
    tag.style.setProperty("--p", freshTag.style.getPropertyValue("--p"));
    freshTag.replaceWith(tag);
  }
  el.replaceChildren(...fresh.childNodes);
}

function kindsPresent() {
  const present = new Set(rows.map((r) => r.kind).filter(Boolean));
  return KIND_ORDER.filter((k) => present.has(k) && groups[k]);
}

function inspectorHTML() {
  const kinds = kindsPresent();
  const pending = rows.filter(isPending).length;
  const running = batches.some((b) => batchStats(b).status !== "done");
  const body = kinds.map(groupHTML).join("");
  return html`
    <div class="inspector-body">${raw(body || html`<div class="group"><p class="group-desc">Ningún archivo de la lista tiene un formato compatible.</p></div>`)}</div>
    <div class="inspector-foot">
      <div class="dest"><span>Destino</span><span class="path" title="${destinationLabel()}">${destinationLabel()}</span><button class="link" data-act="settings">Cambiar</button></div>
      <button class="btn primary big" data-act="start" ${raw(pending ? "" : "disabled")}>${pending ? `${running ? "Poner en cola" : "Convertir"} ${plural(pending, "archivo", "archivos")}` : "Nada pendiente"}</button>
    </div>`;
}

function groupHTML(kind) {
  const g = groups[kind];
  const op = state.ops[g.op];
  const members = rows.filter((r) => r.kind === kind);
  const ops = opsFor(kind);
  const exts = new Set(members.map((r) => r.ext));
  const opSelector = ops.length > 1 ? segmentedHTML(`op:${kind}`, ops.map((o) => [o.id, o.label]), g.op) : "";
  let chips = "";
  if (op.targets?.length) {
    const buttons = op.targets.map((t) => {
      const allowed = op.target_accepts?.[t];
      const usable = !allowed || [...exts].some((e) => allowed.includes(e));
      return html`<button class="chip" data-target="${t}" data-kind="${kind}" aria-pressed="${t === g.target}" ${raw(usable ? "" : "disabled")}>${t}</button>`;
    });
    chips = html`<div class="field"><div class="field-label"><span>Formato de salida</span></div><div class="chips">${raw(buttons.join(""))}</div></div>`;
  }
  const blocked = members.filter((r) => blocker(r)).length;
  const warn = blocked
    ? html`<p class="warn">${ic("triangle-alert", 14)}<span>${plural(blocked, "archivo no admite", "archivos no admiten")} esta operación y se saltará${blocked === 1 ? "" : "n"}.</span></p>`
    : "";
  const batchNote = op.batch === "all" && members.length > 1 ? html`<p class="field-help" style="margin-top:12px">Se unen en el orden de la lista.</p>` : "";
  return html`
    <section class="group" data-kind="${kind}">
      <div class="group-head"><h2>${GROUP_TITLE[kind] ?? kind}</h2><span class="n">${members.length}</span></div>
      ${raw(opSelector)}
      <p class="group-desc">${op.description}</p>
      ${raw(chips)}
      ${raw(chips && op.options.length ? '<div style="height:18px"></div>' : "")}
      ${raw(optionsHTML(op, g.target, g.opts, kind))}
      ${raw(batchNote)}${raw(warn)}
    </section>`;
}

function refreshInspector() {
  const aside = root.querySelector(".inspector");
  if (!aside) return;
  const scroll = aside.querySelector(".inspector-body")?.scrollTop ?? 0;
  aside.innerHTML = inspectorHTML();
  aside.querySelector(".inspector-body").scrollTop = scroll;
}

function refreshRows() {
  for (const r of rows) patchRow(r);
  refreshInspector();
}

function emptyHTML() {
  const kinds = KIND_ORDER.filter((k) => state.catalog.kinds[k]);
  const lines = kinds.map((k) => {
    const exts = state.catalog.kinds[k].exts;
    const ops = opsFor(k);
    const targets = [...new Set(ops.flatMap((o) => o.targets ?? []))];
    const extra = ops.filter((o) => !o.targets?.length).map((o) => o.label.toLowerCase());
    const shown = exts.slice(0, 9).join("  ") + (exts.length > 9 ? "  …" : "");
    return html`<div class="spec-row"><dt>${GROUP_TITLE[k]}</dt><dd>${shown}</dd><dd><b>${targets.join("  ")}</b>${extra.length ? "  ·  " + extra.join(", ") : ""}</dd></div>`;
  });
  const busy = batches.some((b) => batchStats(b).status !== "done");
  return html`
    <div class="empty">
      <div class="empty-drop">
        <div>
          <h2>Arrastra archivos aquí</h2>
          <p style="margin-top:10px">${busy
            ? "Lo que añadas ahora se pone en cola detrás de las conversiones en marcha. Puedes seguirlas en sus pestañas."
            : "Fotos, vídeos, audio, PDF, documentos, hojas de cálculo o modelos 3D. Todo se convierte en este ordenador, sin subir nada."}</p>
        </div>
        <div class="empty-actions">
          <button class="btn primary" data-act="add-files">${ic("file-plus")}Elegir archivos</button>
          <button class="btn" data-act="add-folder">${ic("folder-plus")}Elegir carpeta</button>
        </div>
      </div>
      <dl class="spec">
        <div class="spec-head"><span>Tipo</span><span>Entra</span><span>Sale</span></div>
        ${raw(lines.join(""))}
      </dl>
    </div>`;
}

// Tandas -------------------------------------------------------------------------
function batchStats(b) {
  let weight = 0;
  let doneWeight = 0;
  const count = { done: 0, error: 0, cancelled: 0, running: 0, queued: 0 };
  for (const r of b.rows) {
    if (r.status in count) count[r.status]++;
    if (r.status === "cancelled") continue; // lo cancelado no cuenta como hecho ni como pendiente
    const w = Math.max(r.size, 256 * 1024); // los archivos diminutos también cuentan algo
    weight += w;
    if (r.status === "done" || r.status === "error") doneWeight += w;
    else if (r.status === "running") doneWeight += w * (r.progress ?? 0);
  }
  const finished = count.done + count.error + count.cancelled;
  const status = finished === b.rows.length ? "done" : count.running ? "running" : "queued";
  return { ...count, finished, status, fraction: weight ? doneWeight / weight : 0 };
}

function fmtSpan(ms) {
  const min = Math.round(ms / 60000);
  if (ms < 45000) return "menos de un minuto";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

function etaText(b, st) {
  if (!b.started) return "";
  const elapsed = Date.now() - b.started;
  if (st.fraction < 0.02 || elapsed < 4000) return "Calculando el tiempo…";
  const left = (elapsed * (1 - st.fraction)) / st.fraction;
  return left < 45000 ? "Queda menos de un minuto" : `Quedan unos ${fmtSpan(left)}`;
}

function tabMeta(st) {
  if (st.status === "queued") return "En cola";
  if (st.status === "running") return `${Math.floor(st.fraction * 100)} %`;
  if (st.error && !st.done) return "Error";
  if (st.error) return `${st.error} con error`;
  if (!st.done) return "Cancelada";
  return "Lista";
}

function tabsHTML() {
  const fresh = rows.length ? html`<span class="tab-meta">${rows.length.toLocaleString("es-ES")}</span>` : "";
  const tabs = [html`<button class="tab" role="tab" data-tab="new" aria-selected="${active === "new"}">${ic("plus", 14)}<span class="tab-title">Nueva</span>${raw(fresh)}</button>`];
  for (const b of batches) {
    const st = batchStats(b);
    const tone = st.status === "done" ? (st.error ? " err" : st.done ? " ok" : "") : "";
    const close = st.status === "done"
      ? html`<span class="tab-close" data-act="close-batch" data-batch="${b.id}" role="button" aria-label="Cerrar pestaña" title="Cerrar">${ic("x", 13)}</span>`
      : "";
    tabs.push(html`<button class="tab" role="tab" data-tab="${b.id}" data-state="${st.status}" aria-selected="${active === b.id}" style="--p:${st.fraction.toFixed(4)}"><span class="tab-title" title="${b.title}">${b.title}</span><span class="tab-meta${tone}">${tabMeta(st)}</span>${raw(close)}<span class="tab-bar"></span></button>`);
  }
  return tabs.join("");
}

function batchHTML(b) {
  return html`
    <div class="batch">
      <div class="flow"></div>
      <div class="batch-stats">
        <div class="batch-pct"><span data-stat="pct">0</span><small>%</small></div>
        <div class="batch-nums">
          <p class="batch-count" data-stat="count"></p>
          <p class="batch-sub" data-stat="sub"></p>
        </div>
        <span class="spacer"></span>
        <div class="batch-actions" data-stat="actions"></div>
      </div>
      <div class="list" role="list">${raw(b.rows.map(rowHTML).join(""))}</div>
    </div>`;
}

function batchActions(b, st) {
  const out = [];
  if (st.status !== "done") out.push(html`<button class="btn" data-act="cancel-batch">${ic("circle-stop", 15)}Cancelar todo</button>`);
  const retry = st.error + st.cancelled;
  if (st.status === "done" && retry) out.push(html`<button class="btn" data-act="retry-batch">${ic("rotate-cw", 15)}Reintentar ${plural(retry, "archivo", "archivos")}</button>`);
  if (b.first) out.push(html`<button class="btn" data-act="reveal-batch">${ic("folder-open", 15)}Mostrar en la carpeta</button>`);
  if (st.status === "done") out.push(html`<button class="btn ghost" data-act="close-batch" data-batch="${b.id}">Cerrar</button>`);
  return out.join("");
}

/** Pestañas, cifras y visual de la tanda visible. Varios avisos por segundo se juntan en un pintado. */
function scheduleChrome() {
  if (chromeQueued) return;
  chromeQueued = true;
  requestAnimationFrame(() => {
    chromeQueued = false;
    refreshChrome();
  });
}

function refreshChrome() {
  const tabs = root.querySelector(".tabs");
  if (tabs) morph(tabs, tabsHTML());
  const b = currentBatch();
  if (!b || !root.querySelector(".batch")) return;
  const st = batchStats(b);
  const set = (name, text) => {
    const el = root.querySelector(`[data-stat="${name}"]`);
    if (el && el.textContent !== text) el.textContent = text;
  };
  set("pct", String(Math.floor(st.fraction * 100)));
  set("count", `${st.finished.toLocaleString("es-ES")} de ${plural(b.rows.length, "archivo", "archivos")}`);
  let sub;
  if (st.status === "queued") sub = "En cola: empieza en cuanto quede sitio libre";
  else if (st.status === "running") sub = [etaText(b, st), st.error ? `${st.error} con error` : ""].filter(Boolean).join(" · ");
  else {
    sub = [
      st.done ? plural(st.done, "listo", "listos") : "",
      st.error ? `${st.error} con error` : "",
      st.cancelled ? plural(st.cancelled, "cancelado", "cancelados") : "",
      b.finished && b.started ? `en ${fmtSpan(b.finished - b.started)}` : "",
    ].filter(Boolean).join(" · ");
  }
  set("sub", sub);
  const actions = root.querySelector('[data-stat="actions"]');
  const markup = batchActions(b, st);
  if (actions && actions.dataset.markup !== markup) {
    actions.innerHTML = markup;
    actions.dataset.markup = markup;
  }
  root.querySelector(".batch-pct").dataset.state = st.status;
  // Si no salió ningún archivo (todo cancelado o con error), las ramas de la derecha se quedan vacías.
  flow?.update({ fraction: st.fraction, status: st.status === "done" && !st.done ? "stopped" : st.status });
}

function batchTitle(list) {
  const kinds = [...new Set(list.map((r) => r.kind))];
  const what = kinds.length === 1 ? plural(list.length, ...NOUN[kinds[0]]) : plural(list.length, "archivo", "archivos");
  const targets = [...new Set(list.map((r) => r.to))];
  if (targets.length !== 1) return what;
  const op = state.ops[groups[kinds[0]]?.op];
  return op?.targets?.length ? `${what} → ${targets[0].toUpperCase()}` : `${what} · ${targets[0]}`;
}

/** Hasta diez vistas previas repartidas por la tanda, algo más grandes que las de la lista. */
function pickPreviews(list) {
  const n = Math.min(PREVIEWS, list.length);
  const picked = Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);
  return picked.map((r) => {
    const p = { url: r.thumb, contain: THUMB_CONTAIN.has(r.kind), from: r.ext, to: r.to };
    previewQueue(() => api.thumbnail(r.path, 160)).then((url) => { if (url) p.url = url; });
    return p;
  });
}

function closeBatch(id) {
  const i = batches.findIndex((b) => b.id === id);
  if (i < 0) return;
  const [b] = batches.splice(i, 1);
  for (const r of b.rows) if (r.jobId) jobRows.delete(r.jobId);
  if (active === id) active = batches[i - 1]?.id ?? batches[i]?.id ?? "new";
  render();
}

/** Los archivos que fallaron o se cancelaron vuelven a la lista para intentarlo otra vez. */
function retryBatch(b) {
  const known = new Set(rows.map((r) => r.path));
  const again = b.rows
    .filter((r) => ["error", "cancelled"].includes(r.status) && !known.has(r.path))
    .map((r) => ({ ...r, id: `r${++seq}`, status: "idle", progress: 0, outputs: [], error: "", message: "", jobId: null, batch: null, to: null }));
  rows.push(...again);
  for (const r of again) if (r.kind) ensureGroup(r.kind);
  active = "new";
  render();
}

// Acciones -----------------------------------------------------------------------
function toComposer() {
  if (active === "new") return;
  active = "new";
  render();
}

async function pickFiles() {
  toComposer();
  const paths = await api.pick_files(true);
  if (paths?.length) addPaths(paths);
}

async function pickFolder() {
  toComposer();
  const folder = await api.pick_folder("");
  if (folder) addPaths([folder]);
}

function onClick(e) {
  const close = e.target.closest('[data-act="close-batch"]');
  if (close) return closeBatch(close.dataset.batch);
  const tab = e.target.closest("[data-tab]");
  if (tab) {
    if (tab.dataset.tab !== active) {
      active = tab.dataset.tab;
      render();
    }
    return;
  }
  const optButton = e.target.closest("button[data-opt]");
  if (optButton) {
    groups[optButton.dataset.scope].opts[optButton.dataset.opt] = readControl(optButton);
    refreshRows();
    return;
  }
  const chip = e.target.closest("[data-target]");
  if (chip) {
    groups[chip.dataset.kind].target = chip.dataset.target;
    refreshRows();
    return;
  }
  const seg = e.target.closest("[data-seg^='op:']");
  if (seg) {
    const kind = seg.dataset.seg.slice(3);
    const op = state.ops[seg.dataset.value];
    const prev = groups[kind];
    const targets = op.targets ?? [];
    const target = targets.includes(prev.target) ? prev.target : targets.includes(DEFAULT_TARGET[kind]) ? DEFAULT_TARGET[kind] : targets[0] ?? null;
    groups[kind] = { op: op.id, target, opts: defaults(op) };
    refreshRows();
    return;
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const b = currentBatch();
  const list = b ? b.rows : rows;
  const r = list.find((x) => x.id === btn.closest("[data-row]")?.dataset.row);
  switch (btn.dataset.act) {
    case "add-files": return pickFiles();
    case "add-folder": return pickFolder();
    case "start": return start();
    case "settings": return document.querySelector('.nav-item[data-view="settings"]').click();
    case "remove":
      rows = rows.filter((x) => x !== r);
      return rows.length ? (root.querySelector(`[data-row="${r.id}"]`).remove(), refreshInspector(), refreshCount()) : render();
    case "cancel": return r?.jobId && api.cancel(r.jobId);
    case "open": return openResult(r.outputs[0]);
    case "listen": return emit("files", { paths: [r.path], open: true });
    case "reveal": return api.reveal(r.outputs[0]);
    case "clear-all":
      rows = [];
      return render();
    case "cancel-batch":
      for (const id of new Set(b.rows.filter(isBusy).map((x) => x.jobId).filter(Boolean))) api.cancel(id);
      return;
    case "retry-batch": return retryBatch(b);
    case "reveal-batch": return b.first && api.reveal(b.first);
  }
}

function refreshCount() {
  const count = root.querySelector(".view-head .count");
  if (count) count.textContent = plural(rows.length, "archivo", "archivos");
  const foot = root.querySelector(".list-foot span");
  if (foot) foot.textContent = `${plural(rows.length, "archivo", "archivos")} · ${fmtSize(rows.reduce((n, r) => n + r.size, 0))}`;
  const tabs = root.querySelector(".tabs");
  if (tabs) morph(tabs, tabsHTML());
}

function onControl(e) {
  const el = e.target.closest("[data-opt]");
  if (!el || el.matches("button") || (e.type === "input" && el.type !== "range")) return;
  const g = groups[el.dataset.scope];
  if (!g) return;
  g.opts[el.dataset.opt] = readControl(el);
  if (["mode", "height", "mute"].includes(el.dataset.opt)) refreshRows();
}

async function start() {
  if (starting || active !== "new") return;
  starting = true;
  try {
    await submitPending();
  } finally {
    starting = false;
  }
}

async function submitPending() {
  const pending = rows.filter(isPending);
  if (!pending.length) return;
  const dest = await chooseDestination(pending[0].path);
  if (!dest) return;
  const b = { id: `t${++batchSeq}`, rows: pending, jobs: new Set(), done: 0, failed: 0, first: null, started: null, finished: null };
  for (const r of pending) Object.assign(r, { to: targetLabel(r), batch: b.id, status: "queued", progress: 0, error: "", outputs: [], message: "" });
  b.title = batchTitle(pending);
  b.previews = pickPreviews(pending);
  // La tanda sale de la lista; lo que queda (formatos no compatibles, sin cambios) sigue en «Nueva».
  rows = rows.filter((r) => !pending.includes(r));
  batches.push(b);
  active = b.id;
  render();
  for (const kind of KIND_ORDER) {
    const list = pending.filter((r) => r.kind === kind);
    if (!list.length) continue;
    const g = groups[kind];
    const op = state.ops[g.op];
    const res = await api.submit(g.op, list.map((r) => r.path), op.targets?.length ? g.target : null, g.opts, dest);
    if (!res.ok) {
      for (const r of list) Object.assign(r, { status: "error", error: res.error });
      continue;
    }
    for (const job of res.jobs) {
      const members = list.filter((r) => job.inputs.includes(r.path));
      jobRows.set(job.id, { batch: b, rows: members });
      b.jobs.add(job.id);
      for (const r of members) r.jobId = job.id;
    }
  }
  if (active === b.id) for (const r of pending) patchRow(r);
  if (!b.jobs.size) b.finished = Date.now();
  scheduleChrome();
  // Un trabajo rápido puede haber terminado antes de que llegara la respuesta de submit:
  // se aplica el último estado conocido para que ninguna fila se quede "En cola".
  for (const id of [...b.jobs]) {
    const latest = state.jobs.get(id);
    if (latest) onJob(latest);
  }
  const prefs = { ...(state.settings.prefs ?? {}) };
  for (const [kind, g] of Object.entries(groups)) prefs[kind] = g;
  saveSettings({ prefs });
}

function onJob(job) {
  const entry = jobRows.get(job.id);
  if (!entry) return;
  // Un trabajo con muchas entradas (unir 2000 PDF): mientras avanza, las filas se repintan como mucho 4 veces por segundo.
  const now = performance.now();
  const busy = job.status === "running" && entry.rows.length > 50 && now - (entry.painted ?? 0) < 250;
  if (!busy) entry.painted = now;
  const visible = entry.batch.id === active && !busy;
  for (const r of entry.rows) {
    r.status = job.status;
    r.progress = job.progress;
    r.message = job.message;
    r.outputs = job.outputs;
    r.error = job.error;
    if (visible) patchRow(r);
  }
  if (job.status === "running") entry.batch.started ??= Date.now();
  if (["done", "error", "cancelled"].includes(job.status)) finishBatch(entry.batch, job);
  scheduleChrome();
}

function finishBatch(b, job) {
  if (!b.jobs.has(job.id)) return;
  b.jobs.delete(job.id);
  if (job.status === "done") {
    b.done += job.inputs.length;
    b.first ??= job.outputs[0];
  } else if (job.status === "error") b.failed += job.inputs.length;
  if (b.jobs.size) return;
  b.finished = Date.now();
  b.started ??= b.finished;
  refreshInspector();
  const { done, failed, first } = b;
  const who = batches.length > 1 ? `${b.title}: ` : "";
  if (done && state.settings.open_when_done && first) api.reveal(first);
  if (failed && !done) toast(`${who}no se ha podido convertir ${plural(failed, "archivo", "archivos")}. Mira el motivo en su pestaña.`, { error: true });
  else if (done) {
    const msg = failed ? `${plural(done, "archivo listo", "archivos listos")}, ${failed} con error` : plural(done, "archivo listo", "archivos listos");
    toast(who + msg, first ? { action: "Mostrar", onAction: () => api.reveal(first) } : {});
  }
}
