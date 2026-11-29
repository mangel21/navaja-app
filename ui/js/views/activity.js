import { t } from "../i18n.js";
// Vista Actividad: todo lo que se ha hecho en esta sesión.
import { api, on } from "../api.js";
import { openResult, state } from "../state.js";
import { basename, fmtTime, html, ic, morph, raw, tagHTML } from "../util.js";

let root;
let visible = false;
let pendingRender = false;

export function mount(el) {
  root = el;
  render();
  root.addEventListener("click", onClick);
  on("job", () => {
    updateBadge();
    if (!visible) return;
    // Varias actualizaciones por segundo se juntan en un solo pintado.
    if (!pendingRender) {
      pendingRender = true;
      requestAnimationFrame(() => { pendingRender = false; render(); });
    }
  });
}

export async function onShow() {
  visible = true;
  for (const job of await api.jobs()) state.jobs.set(job.id, job);
  render();
}
export function onHide() { visible = false; }

function sorted() {
  return [...state.jobs.values()].sort((a, b) => b.created - a.created);
}

function updateBadge() {
  const running = [...state.jobs.values()].filter((j) => j.status === "running" || j.status === "queued").length;
  const badge = document.getElementById("activity-count");
  badge.hidden = !running;
  badge.textContent = String(running);
}

function render() {
  const jobs = sorted();
  const finished = jobs.some((j) => ["done", "error", "cancelled"].includes(j.status));
  // morph: con trabajos en marcha se repinta varias veces por segundo; así los botones no se sustituyen bajo el ratón.
  morph(root, html`
    <header class="view-head">
      <h1>${t("activity")}</h1>
      <span class="spacer"></span>
      ${finished ? raw(html`<button class="btn" data-act="clear">${t("activity.clear")}</button>`) : ""}
    </header>
    ${raw(jobs.length ? html`<div class="activity">${raw(jobs.map(jobHTML).join(""))}</div>` : html`<div class="blank"><div><h2>${t("activity.empty")}</h2><p>${t("activity.emptyDetail")}</p></div></div>`)}`);
}

function jobHTML(j) {
  const op = state.ops[j.op];
  const from = op?.kind === "url" ? "WEB" : (j.inputs[0] ?? "").split(".").pop();
  const to = j.target ?? op?.label ?? "";
  // En el historial, lo terminado va en contorno: el relleno blanco se reserva a lo que está en marcha.
  const tagState = j.status === "running" ? (j.progress == null ? "indeterminate" : "running") : j.status === "done" || j.status === "cancelled" ? "idle" : j.status;
  const name = j.inputs.length > 1 ? t("activity.moreInputs", { first: basename(j.inputs[0]), more: j.inputs.length - 1 }) : op?.kind === "url" ? j.title || j.inputs[0] : basename(j.inputs[0]);
  const out = j.outputs.length ? j.outputs.map(basename).join(", ") : j.status === "error" ? j.error : j.message;
  const status = j.status === "done" ? html`<div class="row-status ok">${t("done")}</div>`
    : j.status === "error" ? html`<div class="row-status err">${t("error")}</div>`
    : j.status === "cancelled" ? html`<div class="row-status">${t("cancelled")}</div>`
    : j.status === "queued" ? html`<div class="row-status">${t("queued")}</div>`
    : html`<div class="row-status">${j.progress != null ? Math.round(j.progress * 100) + " %" : t("running")}</div>`;
  const actions = j.status === "done" && j.outputs.length
    ? html`<button class="btn sm ghost icon-only" data-act="open" data-job="${j.id}" title="${t("open")}">${ic("external-link", 15)}</button><button class="btn sm ghost icon-only" data-act="reveal" data-job="${j.id}" title="${t("reveal")}">${ic("folder-open", 15)}</button>`
    : ["queued", "running"].includes(j.status) ? html`<button class="btn sm ghost icon-only" data-act="cancel" data-job="${j.id}" title="${t("cancel")}">${ic("circle-stop", 15)}</button>` : "";
  return html`
    <div class="job">
      ${raw(tagHTML(from, to, tagState, j.progress))}
      <div class="what"><div class="name" title="${j.inputs.join("\n")}">${op?.label ?? j.op} · ${name}</div><div class="out${j.status === "error" ? " err" : ""}" title="${out ?? ""}">${out ?? ""}</div></div>
      ${raw(status)}
      <div class="row-actions"><span class="when">${fmtTime(j.created)}</span>${raw(actions)}</div>
    </div>`;
}

function onClick(e) {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const job = state.jobs.get(btn.dataset.job);
  switch (btn.dataset.act) {
    case "clear":
      return api.clear_jobs().then((list) => {
        state.jobs = new Map(list.map((j) => [j.id, j]));
        render();
      });
    case "cancel": return api.cancel(job.id);
    case "open": return openResult(job.outputs[0]);
    case "reveal": return api.reveal(job.outputs[0]);
  }
}
