// Vista PDF: editor de páginas. Junta varios PDF e imágenes, ordena arrastrando,
// gira, quita y guarda. Lo que se hace a un PDF entero (comprimir, dividir,
// proteger) vive en Convertir.
import { api, on } from "../api.js";
import { segmentedHTML } from "../controls.js";
import { chooseDestination, state } from "../state.js";
import { $$, html, ic, limiter, plural, raw, toast } from "../util.js";

const ACCEPT = new Set(["pdf", "png", "jpg", "jpeg", "webp", "heic", "heif", "bmp", "tif", "tiff", "gif", "avif"]);
const BOX_ASPECT = 0.72;
const MODES = [["single", "Un PDF"], ["each", "Un PDF por página"], ["images", "Imágenes PNG"]];

let root;
let docs = []; // { path, name, image }
let pages = []; // { uid, doc, page, rotate, w, h, img }
let selected = new Set();
let anchor = null;
let mode = "single";
let name = "";
let saving = null; // id del trabajo en curso
let seq = 0;
const queue = limiter(4);
let observer;

export function mount(el) {
  root = el;
  observer = new IntersectionObserver(onVisible, { root: null, rootMargin: "300px" });
  render();
  root.addEventListener("click", onClick);
  root.addEventListener("dblclick", (e) => e.preventDefault());
  root.addEventListener("input", (e) => {
    if (e.target.matches("[data-name]")) name = e.target.value;
  });
  root.addEventListener("dragstart", onDragStart);
  root.addEventListener("dragover", onDragOver);
  root.addEventListener("drop", onDrop);
  root.addEventListener("dragend", clearDrag);
  on("job", onJob);
}

export const shortcuts = { add: pickFiles, run: () => save(false) };

export async function addPaths(paths) {
  const usable = paths.filter((p) => ACCEPT.has(p.split(".").pop().toLowerCase()));
  if (usable.length < paths.length) toast("Aquí solo entran PDF e imágenes. El resto, en Convertir.");
  for (const path of usable) {
    const res = await api.pdf_pages(path);
    if (!res.ok) {
      toast(res.error, { error: true });
      continue;
    }
    const doc = docs.push({ path, name: path.split(/[\\/]/).pop(), image: res.image }) - 1;
    res.pages.forEach((p, i) => pages.push({ uid: `p${++seq}`, doc, page: i, rotate: 0, w: p.w, h: p.h, img: null }));
  }
  render();
}

// Pintado ------------------------------------------------------------------------
function defaultName() {
  if (!docs.length) return "";
  const first = docs[0].name.replace(/\.[^.]+$/, "");
  const used = new Set(pages.map((p) => p.doc));
  return used.size > 1 ? `${first} (unido)` : `${first} (editado)`;
}

function render() {
  const used = new Set(pages.map((p) => p.doc)).size;
  root.innerHTML = html`
    <header class="view-head">
      <h1>PDF</h1>
      ${pages.length ? raw(html`<span class="count">${plural(pages.length, "página", "páginas")} · ${plural(used, "documento", "documentos")}</span>`) : ""}
      <span class="spacer"></span>
      <button class="btn" data-act="add">${ic("file-plus")}Añadir PDF o imágenes</button>
    </header>
    ${raw(pages.length ? editorHTML() : emptyHTML())}`;
  for (const el of $$(".page", root)) observer.observe(el);
}

function emptyHTML() {
  return html`
    <div class="empty">
      <div class="empty-drop">
        <div>
          <h2>Arrastra PDF o imágenes</h2>
          <p style="margin-top:10px">Junta páginas de varios documentos, ordénalas arrastrando, gíralas o quítalas y guarda el resultado. Para comprimir, dividir o poner contraseña a un PDF entero, usa Convertir.</p>
        </div>
        <div class="empty-actions"><button class="btn primary" data-act="add">${ic("file-plus")}Elegir archivos</button></div>
      </div>
    </div>`;
}

function editorHTML() {
  return html`
    <div class="pdf-tools">${raw(toolsHTML())}</div>
    <div class="pages" data-grid>${raw(pages.map(pageHTML).join(""))}</div>
    <div class="pdf-foot">${raw(footHTML())}</div>`;
}

function toolsHTML() {
  const n = selected.size;
  const dis = n ? "" : "disabled";
  return html`
    <span class="sel">${n ? plural(n, "seleccionada", "seleccionadas") : "Haz clic para seleccionar; Mayús o Ctrl para varias"}</span>
    <button class="btn sm" data-act="rot-left" ${raw(dis)} title="Girar a la izquierda (Mayús+R)">${ic("rotate-ccw", 14)}Girar</button>
    <button class="btn sm" data-act="rot-right" ${raw(dis)} title="Girar a la derecha (R)">${ic("rotate-cw", 14)}Girar</button>
    <button class="btn sm danger" data-act="delete" ${raw(dis)} title="Quitar (Supr)">${ic("trash-2", 14)}Quitar</button>
    <span class="sep"></span>
    <button class="btn sm ghost" data-act="select-all">Seleccionar todo</button>
    <span class="spacer"></span>
    <button class="btn sm ghost" data-act="clear">Vaciar</button>`;
}

function footHTML() {
  const n = selected.size;
  const label = saving ? "Guardando…" : mode === "single" ? "Guardar PDF" : mode === "each" ? `Guardar ${pages.length} PDF` : `Guardar ${pages.length} imágenes`;
  return html`
    <input class="input" data-name value="${name}" placeholder="${defaultName()}" spellcheck="false" aria-label="Nombre del archivo">
    ${raw(segmentedHTML("mode", MODES, mode))}
    <span class="spacer"></span>
    ${n && n < pages.length ? raw(html`<button class="btn" data-act="save-selection" ${raw(saving ? "disabled" : "")}>Guardar solo ${plural(n, "página", "páginas")}</button>`) : ""}
    <button class="btn primary" data-act="save" ${raw(saving ? "disabled" : "")}>${label}</button>`;
}

function sheetStyle(p) {
  const a = p.w / p.h || 0.707;
  const turned = p.rotate % 180 !== 0;
  const e = turned ? 1 / a : a;
  // Medidas del dibujo ya girado, en unidades del ancho de la caja, con margen.
  let dw, dh;
  if (e >= BOX_ASPECT) { dw = 1; dh = 1 / e; } else { dh = 1 / BOX_ASPECT; dw = dh * e; }
  dw *= 0.9; dh *= 0.9;
  const [sw, sh] = turned ? [dh, dw] : [dw, dh];
  return `position:absolute;left:50%;top:50%;width:${sw * 100}%;height:${sh * BOX_ASPECT * 100}%;transform:translate(-50%,-50%) rotate(${p.rotate}deg)`;
}

function pageHTML(p, i) {
  const d = docs[p.doc];
  const src = d.image ? d.name : `${d.name} · p. ${p.page + 1}`;
  const img = p.img ? html`<img src="${p.img}" alt="">` : "";
  return html`
    <div class="page" data-uid="${p.uid}" draggable="true" aria-selected="${selected.has(p.uid)}">
      <div class="page-box">
        <div class="page-sheet${p.img ? "" : " loading"}" style="${sheetStyle(p)}">${raw(img)}</div>
        <div class="page-actions">
          <button class="btn sm icon-only" data-act="p-rot-left" title="Girar a la izquierda">${ic("rotate-ccw", 14)}</button>
          <button class="btn sm icon-only" data-act="p-rot-right" title="Girar a la derecha">${ic("rotate-cw", 14)}</button>
          <button class="btn sm icon-only danger" data-act="p-delete" title="Quitar">${ic("x", 14)}</button>
        </div>
      </div>
      <div class="page-label"><span class="num">${String(i + 1).padStart(2, "0")}</span><span class="src" title="${d.path}">${src}</span></div>
    </div>`;
}

function refreshChrome() {
  const tools = root.querySelector(".pdf-tools");
  if (tools) tools.innerHTML = toolsHTML();
  const foot = root.querySelector(".pdf-foot");
  if (foot) {
    const focused = document.activeElement?.matches?.("[data-name]");
    foot.innerHTML = footHTML();
    if (focused) foot.querySelector("[data-name]").focus();
  }
  for (const el of $$(".page", root)) el.setAttribute("aria-selected", String(selected.has(el.dataset.uid)));
}

function refreshPages() {
  const grid = root.querySelector("[data-grid]");
  if (!grid) return render();
  const scroll = grid.scrollTop;
  grid.innerHTML = pages.map(pageHTML).join("");
  grid.scrollTop = scroll;
  for (const el of $$(".page", grid)) observer.observe(el);
  const count = root.querySelector(".view-head .count");
  if (count) count.textContent = `${plural(pages.length, "página", "páginas")} · ${plural(new Set(pages.map((p) => p.doc)).size, "documento", "documentos")}`;
  refreshChrome();
}

function onVisible(entries) {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    const p = pages.find((x) => x.uid === entry.target.dataset.uid);
    if (!p || p.img) continue;
    const d = docs[p.doc];
    queue(() => api.pdf_page_image(d.path, p.page, 300)).then((url) => {
      if (!url) return;
      p.img = url;
      const sheet = root.querySelector(`[data-uid="${p.uid}"] .page-sheet`);
      if (!sheet) return;
      const img = new Image();
      img.alt = "";
      img.onload = () => {
        if (d.image) {
          p.w = img.naturalWidth;
          p.h = img.naturalHeight;
          sheet.setAttribute("style", sheetStyle(p));
        }
      };
      img.src = url;
      sheet.classList.remove("loading");
      sheet.replaceChildren(img);
    });
  }
}

// Edición ------------------------------------------------------------------------
function rotate(uids, delta) {
  for (const p of pages) if (uids.has(p.uid)) p.rotate = (p.rotate + delta + 360) % 360;
  for (const uid of uids) {
    const p = pages.find((x) => x.uid === uid);
    const sheet = root.querySelector(`[data-uid="${uid}"] .page-sheet`);
    if (p && sheet) sheet.setAttribute("style", sheetStyle(p));
  }
}

function remove(uids) {
  pages = pages.filter((p) => !uids.has(p.uid));
  for (const uid of uids) selected.delete(uid);
  if (uids.has(anchor)) anchor = null;
  if (!pages.length) {
    docs = [];
    name = "";
    return render();
  }
  refreshPages();
}

function select(uid, e) {
  const a = pages.findIndex((p) => p.uid === anchor);
  if (e.shiftKey && a >= 0) {
    const b = pages.findIndex((p) => p.uid === uid);
    const [from, to] = a < b ? [a, b] : [b, a];
    if (!(e.ctrlKey || e.metaKey)) selected.clear();
    for (let i = from; i <= to; i++) selected.add(pages[i].uid);
  } else if (e.ctrlKey || e.metaKey) {
    selected.has(uid) ? selected.delete(uid) : selected.add(uid);
    anchor = uid;
  } else {
    selected = new Set([uid]);
    anchor = uid;
  }
  refreshChrome();
}

async function pickFiles() {
  const paths = await api.pick_files(true);
  if (paths?.length) addPaths(paths);
}

function onClick(e) {
  const seg = e.target.closest("[data-seg='mode']");
  if (seg) {
    mode = seg.dataset.value;
    return refreshChrome();
  }
  const btn = e.target.closest("[data-act]");
  const card = e.target.closest(".page");
  if (btn) {
    const uid = card?.dataset.uid;
    switch (btn.dataset.act) {
      case "add": return pickFiles();
      case "rot-left": return rotate(selected, -90);
      case "rot-right": return rotate(selected, 90);
      case "delete": return remove(new Set(selected));
      case "select-all": selected = new Set(pages.map((p) => p.uid)); return refreshChrome();
      case "clear": docs = []; pages = []; selected.clear(); name = ""; return render();
      case "p-rot-left": return rotate(new Set([uid]), -90);
      case "p-rot-right": return rotate(new Set([uid]), 90);
      case "p-delete": return remove(new Set([uid]));
      case "save": return save(false);
      case "save-selection": return save(true);
    }
    return;
  }
  if (card) return select(card.dataset.uid, e);
  if (e.target.closest("[data-grid]") && selected.size) {
    selected.clear();
    refreshChrome();
  }
}

export function onKey(e) {
  if (!pages.length || e.target.matches("input, textarea, select")) return false;
  if (e.key === "Delete" || e.key === "Backspace") { if (selected.size) remove(new Set(selected)); return true; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { selected = new Set(pages.map((p) => p.uid)); refreshChrome(); return true; }
  if (e.key.toLowerCase() === "r" && !e.ctrlKey && selected.size) { rotate(selected, e.shiftKey ? -90 : 90); return true; }
  if (e.key === "Escape" && selected.size) { selected.clear(); refreshChrome(); return true; }
  return false;
}

// Arrastrar para ordenar -----------------------------------------------------------
let dragging = null;

function onDragStart(e) {
  const card = e.target.closest(".page");
  if (!card) return;
  if (!selected.has(card.dataset.uid)) {
    selected = new Set([card.dataset.uid]);
    anchor = card.dataset.uid;
    refreshChrome();
  }
  dragging = new Set(selected);
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/x-navaja-pages", [...dragging].join(","));
  for (const el of $$(".page", root)) if (dragging.has(el.dataset.uid)) el.classList.add("dragging");
}

function dropTarget(e) {
  const card = e.target.closest(".page");
  if (!card) return null;
  const rect = card.getBoundingClientRect();
  return { card, after: e.clientX > rect.left + rect.width / 2 };
}

function onDragOver(e) {
  if (!dragging) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const t = dropTarget(e);
  for (const el of $$(".drop-before, .drop-after", root)) el.classList.remove("drop-before", "drop-after");
  if (t) t.card.classList.add(t.after ? "drop-after" : "drop-before");
}

function onDrop(e) {
  if (!dragging) return;
  e.preventDefault();
  const t = dropTarget(e);
  if (t && !dragging.has(t.card.dataset.uid)) {
    const moving = pages.filter((p) => dragging.has(p.uid));
    const rest = pages.filter((p) => !dragging.has(p.uid));
    let index = rest.findIndex((p) => p.uid === t.card.dataset.uid);
    if (t.after) index++;
    rest.splice(index, 0, ...moving);
    pages = rest;
    refreshPages();
  }
  clearDrag();
}

function clearDrag() {
  dragging = null;
  for (const el of $$(".dragging, .drop-before, .drop-after", root)) el.classList.remove("dragging", "drop-before", "drop-after");
}

// Guardar --------------------------------------------------------------------------
let submitting = false;
async function save(onlySelection) {
  if (submitting) return; // mientras se elige el destino, otro clic no lanza un segundo guardado
  submitting = true;
  try {
    await saveNow(onlySelection);
  } finally {
    submitting = false;
  }
}

async function saveNow(onlySelection) {
  const list = onlySelection ? pages.filter((p) => selected.has(p.uid)) : pages;
  if (!list.length || saving) return;
  const srcIndex = new Map();
  const srcs = [];
  for (const p of list) {
    if (!srcIndex.has(p.doc)) {
      srcIndex.set(p.doc, srcs.length);
      srcs.push(docs[p.doc].path);
    }
  }
  const dest = await chooseDestination(srcs[0]);
  if (!dest) return;
  const spec = list.map((p) => ({ src: srcIndex.get(p.doc), page: p.page, rotate: p.rotate }));
  const res = await api.submit("pdf.compose", srcs, null, { pages: spec, mode, name: name || defaultName() }, dest);
  if (!res.ok) return toast(res.error, { error: true });
  saving = res.jobs[0].id;
  refreshChrome();
  const latest = state.jobs.get(saving);
  if (latest) onJob(latest); // por si terminó antes de llegar aquí
}

function onJob(job) {
  if (job.id !== saving) return;
  const button = root.querySelector('[data-act="save"]');
  if (job.status === "running" && button && job.progress != null) button.textContent = `Guardando… ${Math.round(job.progress * 100)} %`;
  if (!["done", "error", "cancelled"].includes(job.status)) return;
  saving = null;
  refreshChrome();
  if (job.status === "done") toast("Guardado", { action: "Mostrar", onAction: () => api.reveal(job.outputs[0]) });
  else if (job.status === "error") toast(job.error, { error: true });
}
