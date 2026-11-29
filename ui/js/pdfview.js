// Lector de PDF de la vista Abrir: pestañas, barra de herramientas, barra lateral (miniaturas,
// índice, anotaciones, resultados), búsqueda, resaltar y comentar, y atajos de teclado.
// Las hojas en sí (desplazamiento, zoom, texto) están en pdf/pages.js; los datos y las anotaciones
// con su historial, en pdf/doc.js.
import { api, emit, on, WINDOW } from "./api.js";
import { PdfDoc, onChangedOnDisk, onSaved } from "./pdf/doc.js";
import { ZOOM_STEPS, zoomLabel } from "./pdf/layout.js";
import { PageView } from "./pdf/pages.js";
import { reveal, saveSettings, state as app } from "./state.js";
import { $, $$, fmtSize, html, ic, raw, toast } from "./util.js";

const MARKS = [["#ffe14d", "Amarillo"], ["#8fe388", "Verde"], ["#7ec8ff", "Azul"], ["#ff9ec4", "Rosa"], ["#ffb86b", "Naranja"]];
const TYPE_NAME = { highlight: "Resaltado", underline: "Subrayado", strikeout: "Tachado", squiggly: "Subrayado ondulado", note: "Nota", ink: "Dibujo", stamp: "Firma" };
// Lápiz: tintas de bolígrafo (los colores del resaltador son demasiado claros para escribir).
const PENS = [["#1f1f1f", "Negro"], ["#1c4fd6", "Azul"], ["#d92b2b", "Rojo"], ["#178a3e", "Verde"]];
const PEN_WIDTHS = [[0.8, "Fino"], [1.5, "Medio"], [3, "Grueso"]];
const DEFAULTS = { theme: "light", sidebar: true, side: "thumbs", view: "continuous", spread: "none", mark: "#ffe14d", auto: false, pen: "#1f1f1f", penw: 1.5 };
const SIGN_WIDTH = 150; // ancho inicial de una firma en la hoja (puntos, ~5 cm)
const THUMB_W = 148;

let root = null;
let box = null; // .pv
const docs = []; // { doc, vs (estado de vista guardado), outline: Set de nodos plegados }
let active = null;
let view = null;
let prefs = { ...DEFAULTS };
let curSel = null; // selección de texto vigente
let card = null; // { id, timer }
let searchState = { q: "", seq: 0, hits: [], cur: -1, done: true };
let tool = "select"; // select · note · pen · place
let placing = null; // firma elegida, esperando el clic en la hoja: { url, w, h }
let lastInk = { id: "", at: 0, page: -1 }; // trazos seguidos se juntan en el mismo dibujo
let thumbObserver = null;
let thumbQueue = [];
let thumbBusy = 0;
let rememberTimer = 0;
let stateTimer = 0;
let backStack = [];
let fwdStack = [];
let sideTab = "thumbs";
const SIDE_TABS = new Set(["thumbs", "outline", "notes", "results"]);
let notesFilter = "all";
let docSub = null;
let resizeBound = false;

export const isOpen = () => docs.length > 0;
export const current = () => active?.doc ?? null;

function loadPrefs() {
  prefs = { ...DEFAULTS, ...(app.settings?.pdf ?? {}) };
  // Una versión anterior podía guardar una pestaña que no existe («open»): se vuelve a las miniaturas.
  sideTab = SIDE_TABS.has(prefs.side) && prefs.side !== "results" ? prefs.side : "thumbs";
  prefs.side = sideTab; // y no se vuelve a guardar el valor malo con el siguiente cambio de ajustes
}

function savePrefs(patch) {
  Object.assign(prefs, patch);
  saveSettings({ pdf: prefs });
}

// Abrir y cerrar ------------------------------------------------------------------------------
export async function openFiles(paths) {
  loadPrefs();
  let last = null;
  for (const path of paths) {
    const hit = docs.find((e) => e.doc.path.toLowerCase() === path.toLowerCase());
    if (hit) {
      last = hit;
      continue;
    }
    let res = await api.pdf_open(path);
    while (!res.ok && res.needs_password) {
      const pw = await askPassword(path, res.wrong);
      if (pw === null) break;
      res = await api.pdf_open(path, pw);
    }
    if (!res.ok) {
      if (!res.needs_password) toast(res.error, { error: true });
      continue;
    }
    last = { doc: new PdfDoc(res), vs: null, folded: new Set() };
    docs.push(last);
  }
  if (!last) return false;
  if (root) await activate(last);
  else active = last;
  return true;
}

export function mount(el) {
  if (root === el && box?.isConnected) return;
  root = el;
  loadPrefs();
  root.innerHTML = skeleton();
  box = $(".pv", root);
  bind();
  if (active) activate(active, { fresh: true });
  else renderTabs();
}

/** La vista cambia de contenido (audio, fotos): se guarda dónde estaba cada PDF y se suelta la interfaz. */
export function detach() {
  closeCard();
  hidePop();
  closeMenu();
  if (active && view) active.vs = view.state();
  view?.destroy();
  view = null;
  thumbObserver?.disconnect();
  thumbObserver = null;
  root = null;
  box = null;
}

export function hide() {
  closeCard();
  hidePop();
  closeMenu();
  if (active && view) rememberNow();
}

async function activate(entry, { fresh = false } = {}) {
  if (!box) return;
  if (active && active !== entry && view) active.vs = view.state();
  closeCard();
  hidePop();
  view?.destroy();
  view = null;
  docSub?.();
  active = entry;
  docSub = entry.doc.subscribe(onDocEvent);
  searchState = { q: "", seq: searchState.seq + 1, hits: [], cur: -1, done: true };
  backStack = [];
  fwdStack = [];
  $(".pv-find", box).hidden = true;
  const doc = entry.doc;
  const vs = entry.vs ?? doc.resume ?? {};
  const host = $(".pv-host", box);
  view = new PageView(host, doc, {
    onPage: onPage, onZoom: onZoom, onSelection: onSelection, onPin: (id) => openCard(id),
    // Un dibujo o una firma se seleccionan sin poner el cursor en el comentario: así se pueden mover o borrar con Supr.
    onAnnot: (id) => openCard(id, { focus: !["ink", "stamp"].includes(doc.get(id)?.type) }),
    onBlank: onBlank, onLink: onLink, onScroll: onScroll, onPaint: () => markPainted(doc),
    onInk: onInk, onMoveAnn: onMoveAnn, onResizeAnn: onResizeAnn,
  }, {
    zoom: vs.zoom, fit: vs.fit === undefined ? "width" : vs.fit, spread: vs.spread ?? prefs.spread, view: vs.view ?? prefs.view,
  });
  syncLayoutButtons();
  view.goTo(vs.page ?? 0, vs.frac && doc.sizes[vs.page ?? 0] ? vs.frac * doc.sizes[vs.page ?? 0][1] : null, { align: "exact" });
  renderTabs();
  patchPager();
  renderSide();
  patchSaved();
  document.title = `${doc.name} · Navaja`;
  if (fresh) view.scroll.focus({ preventScroll: true });
}

function onDocEvent(kind, ann) {
  if (!box) return;
  if (kind === "removed" && card?.id === ann?.id) closeCardKeep();
  if (kind === "reload") closeCardKeep();
  syncNotes();
  patchSaved();
}

const painted = new Set();
function markPainted(doc) {
  if (painted.has(doc.sid)) return;
  painted.add(doc.sid);
  api.mark(`se ve ${doc.name}`); // con NAVAJA_TIMING=1, scripts/probar_arranque.py lo mide
}

async function closeTab(i) {
  const entry = docs[i];
  if (!entry || entry.closing) return;
  entry.closing = true;
  const closingBox = entry === active ? box : null;
  if (closingBox) closingBox.inert = true;
  try {
    if (entry === active) flushCard();
    if (!await entry.doc.flushWrites()) throw new Error("Hay anotaciones pendientes de enviar.");
    if (entry === active && view) await rememberNow();
    const ok = await api.pdf_close(entry.doc.sid);
    if (ok !== true) throw new Error("No se han podido guardar las últimas anotaciones.");
  } catch (error) {
    entry.closing = false;
    if (closingBox) closingBox.inert = false;
    toast(`${error.message} El PDF sigue abierto; puedes reintentar o guardar una copia.`, { error: true, timeout: 9000 });
    return;
  }
  if (closingBox) closingBox.inert = false;
  i = docs.indexOf(entry);
  docs.splice(i, 1);
  if (entry === active) {
    closeCardKeep();
    view?.destroy();
    view = null;
    active = null;
    if (docs.length) await activate(docs[Math.min(i, docs.length - 1)]);
    else {
      detach();
      emit("pdf-empty");
    }
  } else renderTabs();
  return true;
}

function rememberSoon() {
  clearTimeout(rememberTimer);
  rememberTimer = setTimeout(rememberNow, 900);
}

async function rememberNow() {
  clearTimeout(rememberTimer);
  if (!active || !view) return;
  const st = view.state();
  active.vs = st;
  await api.pdf_remember(active.doc.path, st);
}

function askPassword(path, wrong) {
  return new Promise((resolve) => {
    const host = box ? $(".pv-host", box) : null;
    if (!host) return resolve(null);
    const gate = document.createElement("form");
    gate.className = "pv-gate";
    gate.innerHTML = html`<div class="gate-box">${ic("lock", 22)}
      <h2>Este PDF tiene contraseña</h2>
      <p class="gate-file">${path.split(/[\\/]/).pop()}</p>
      <input type="password" class="gate-input" placeholder="Contraseña" autocomplete="off" spellcheck="false">
      <p class="gate-err" ${raw(wrong ? "" : "hidden")}>Esa contraseña no es correcta.</p>
      <div class="gate-actions"><button type="button" class="pvb" data-x>Cancelar</button><button type="submit" class="pvb primary">Abrir</button></div></div>`;
    host.append(gate);
    const input = $("input", gate);
    input.focus();
    const done = (v) => { gate.remove(); resolve(v); };
    gate.addEventListener("submit", (e) => { e.preventDefault(); done(input.value); });
    $("[data-x]", gate).addEventListener("click", () => done(null));
    gate.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
  });
}

// Estructura --------------------------------------------------------------------------------------
function skeleton() {
  return html`<div class="pv" data-theme="${prefs.theme}" data-side="${prefs.sidebar ? "open" : "closed"}">
    <div class="pv-tabs" role="tablist"></div>
    <div class="pv-bar">
      <div class="grp pager"><input class="pg" inputmode="numeric" spellcheck="false" aria-label="Número de página" title="Ir a la página (Ctrl+G)"><span class="of">de <b class="total"></b></span></div>
      <div class="grp">
        <button class="tb" data-a="zoom-out" title="Alejar (−)">${ic("minus", 16)}</button>
        <button class="zoom-chip" data-a="zoom-menu" title="Zoom">100 %</button>
        <button class="tb" data-a="zoom-in" title="Acercar (+)">${ic("plus", 16)}</button>
        <button class="tb" data-a="fit-width" title="Ajustar al ancho (0)">${ic("arrow-left-right", 17)}</button>
        <button class="tb" data-a="fit-page" title="Página entera (9)">${ic("maximize", 16)}</button>
        <button class="tb" data-a="layout-menu" title="Disposición de las páginas">${ic("columns-2", 17)}</button>
      </div>
      <span class="spacer"></span>
      <span class="pv-state" aria-live="polite"></span>
      <div class="grp">
        <span class="split"><button class="tb" data-a="auto" title="Resaltador: resalta al seleccionar (M)" aria-pressed="${prefs.auto}">${ic("highlighter", 17)}<i class="mk" style="--c:${prefs.mark}"></i></button><button class="tb tiny" data-a="mark-menu" title="Color del resaltador">${ic("chevron-down", 12)}</button></span>
        <span class="split"><button class="tb" data-a="pen" title="Lápiz: dibuja o escribe a mano (L)" aria-pressed="false">${ic("pencil", 17)}<i class="mk" style="--c:${prefs.pen}"></i></button><button class="tb tiny" data-a="pen-menu" title="Color y grosor del lápiz">${ic("chevron-down", 12)}</button></span>
        <button class="tb" data-a="sign" title="Firmar: dibuja tu firma o usa una imagen" aria-pressed="false">${ic("signature", 17)}</button>
        <button class="tb" data-a="note-tool" title="Añadir una nota (N)" aria-pressed="false">${ic("sticky-note", 17)}</button>
        <button class="tb" data-a="find" title="Buscar en el documento (Ctrl+F)">${ic("search", 17)}</button>
        <button class="tb pv-float" data-a="float" title="Ventana aparte">${ic("picture-in-picture-2", 17)}</button>
        <button class="tb" data-a="theme" title="Tema claro u oscuro (T)">${ic(prefs.theme === "dark" ? "sun" : "moon", 17)}</button>
        <button class="tb" data-a="more" title="Más">${ic("ellipsis", 17)}</button>
      </div>
      <div class="grp"><button class="tb" data-a="side" title="Barra lateral (S)" aria-pressed="${prefs.sidebar}">${ic("panel-right", 17)}</button></div>
    </div>
    <div class="pv-find" hidden>
      <input class="find-q" placeholder="Buscar en el documento" spellcheck="false" aria-label="Buscar">
      <span class="find-n"></span>
      <button class="tb sm" data-a="find-prev" title="Anterior (Mayús+Intro)">${ic("chevron-up", 16)}</button>
      <button class="tb sm" data-a="find-next" title="Siguiente (Intro)">${ic("chevron-down", 16)}</button>
      <button class="tb sm" data-a="find-close" title="Cerrar (Esc)">${ic("x", 15)}</button>
    </div>
    <div class="pv-body">
      <aside class="pv-side" aria-label="Barra lateral">
        <div class="side-tabs" role="tablist">
          <button data-side="thumbs" title="Miniaturas" role="tab">${ic("layout-grid", 16)}</button>
          <button data-side="outline" title="Índice" role="tab">${ic("list-tree", 16)}</button>
          <button data-side="notes" title="Anotaciones" role="tab">${ic("message-square", 16)}<b class="badge" hidden></b></button>
          <button data-side="results" title="Resultados de la búsqueda" role="tab" hidden>${ic("search", 16)}</button>
        </div>
        <div class="side-body"></div>
      </aside>
      <div class="pv-main"><div class="pv-host"></div></div>
    </div>
    <div class="pv-pop" hidden></div>
    <div class="pv-card" hidden></div>
    <div class="pv-menu" hidden></div>
    <div class="pv-sign" hidden></div>
  </div>`;
}

function renderTabs() {
  if (!box) return;
  const bar = $(".pv-tabs", box);
  bar.innerHTML = docs.map((e, i) => html`<div class="pv-tab" role="tab" data-i="${i}" ${raw(e === active ? 'aria-selected="true"' : "")} title="${e.doc.path}">
    <span class="tab-name">${e.doc.name}</span><button class="tab-x" data-close="${i}" aria-label="Cerrar">${ic("x", 13)}</button></div>`).join("")
    + html`<button class="tab-add" data-a="open" title="Abrir un PDF (Ctrl+O)">${ic("plus", 15)}</button>`;
}

function patchPager() {
  if (!box || !active) return;
  const doc = active.doc;
  const pg = $(".pg", box);
  if (document.activeElement !== pg) pg.value = doc.label(view?.cur ?? 0);
  $(".total", box).textContent = String(doc.pages);
  pg.size = Math.max(2, String(doc.pages).length + 1);
}

function syncLayoutButtons() {
  if (!box || !view) return;
  const b = $('[data-a="layout-menu"]', box);
  b.innerHTML = ic(view.spread !== "none" ? "book-open" : view.view === "paged" ? "rectangle-vertical" : "gallery-vertical", 17).__raw;
  $('[data-a="note-tool"]', box).setAttribute("aria-pressed", String(tool === "note"));
  $('[data-a="pen"]', box).setAttribute("aria-pressed", String(tool === "pen"));
  $('[data-a="sign"]', box).setAttribute("aria-pressed", String(tool === "place"));
  view.tool = tool;
  view.pen = { color: prefs.pen, width: prefs.penw };
  box.classList.toggle("tool-note", tool === "note");
  box.classList.toggle("tool-pen", tool === "pen");
  box.classList.toggle("tool-place", tool === "place");
  if (tool !== "place") placing = null;
}

// Eventos de las hojas ----------------------------------------------------------------------------
function onPage(p) {
  patchPager();
  markThumb(p);
  markOutline(p);
  rememberSoon();
}

function onZoom(zoom, fit) {
  if (!box) return;
  const chip = $(".zoom-chip", box);
  chip.textContent = zoomLabel(zoom);
  chip.dataset.fit = fit ?? "";
  $('[data-a="fit-width"]', box).setAttribute("aria-pressed", String(fit === "width"));
  $('[data-a="fit-page"]', box).setAttribute("aria-pressed", String(fit === "page"));
  rememberSoon();
  positionCard();
  positionPop();
}

function onScroll() {
  positionCard();
  positionPop();
  rememberSoon();
}

function onSelection(sel) {
  curSel = sel;
  if (prefs.auto) return applyMark("highlight", prefs.mark);
  showPop();
}

function onBlank(p, x, y) {
  if (card) closeCard();
  if (tool === "place" && placing && p != null) return placeSignature(p, x, y);
  if (tool === "pen") return;
  if (tool === "note" && p != null) {
    const ann = active.doc.create({ page: p, type: "note", color: prefs.mark, point: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], quads: [] });
    tool = "select";
    syncLayoutButtons();
    requestAnimationFrame(() => openCard(ann.id, { focus: true }));
    return;
  }
  hidePop();
}

// Lápiz y firma -------------------------------------------------------------------------------------------------
const bboxOf = (strokes, width) => {
  const pts = strokes.flat();
  const h = width / 2;
  return [Math.min(...pts.map((q) => q[0])) - h, Math.min(...pts.map((q) => q[1])) - h,
    Math.max(...pts.map((q) => q[0])) + h, Math.max(...pts.map((q) => q[1])) + h].map((v) => Math.round(v * 10) / 10);
};

/** Un trazo nuevo. Si sigue a otro en la misma página (menos de 1,5 s), va al mismo dibujo: una palabra escrita a
 *  mano es una anotación, no una por letra (y se deshace de una vez). */
function onInk(p, pts) {
  const doc = active.doc;
  const prev = doc.get(lastInk.id);
  const now = Date.now();
  if (prev && lastInk.page === p && now - lastInk.at < 1500 && prev.color === prefs.pen && prev.width === prefs.penw) {
    const strokes = [...prev.strokes, pts];
    doc.update(prev.id, { strokes, quads: [bboxOf(strokes, prev.width)] }, { merge: `pen-${prev.id}` });
  } else {
    const ann = doc.create({ page: p, type: "ink", color: prefs.pen, width: prefs.penw, strokes: [pts], quads: [bboxOf([pts], prefs.penw)] });
    lastInk.id = ann.id;
  }
  lastInk = { ...lastInk, at: now, page: p };
}

function onMoveAnn(id, dx, dy) {
  const a = active.doc.get(id);
  if (!a) return;
  const r = (v) => Math.round(v * 10) / 10;
  const patch = { quads: a.quads.map((q) => [r(q[0] + dx), r(q[1] + dy), r(q[2] + dx), r(q[3] + dy)]) };
  if (a.type === "ink") patch.strokes = a.strokes.map((line) => line.map(([x, y]) => [r(x + dx), r(y + dy)]));
  active.doc.update(id, patch);
  positionCard();
}

function onResizeAnn(id, rect) {
  active.doc.update(id, { quads: [rect] });
  positionCard();
}

function penMenu(anchor) {
  openMenu(anchor, [
    { head: "Color" },
    ...PENS.map(([c, n]) => ({ label: n, swatch: c, checked: c === prefs.pen, run: () => setPen({ pen: c }) })),
    { head: "Grosor" },
    ...PEN_WIDTHS.map(([w, n]) => ({ label: n, checked: w === prefs.penw, run: () => setPen({ penw: w }) })),
  ], { align: "right" });
}

function setPen(patch) {
  savePrefs(patch);
  $('[data-a="pen"] .mk', box).style.setProperty("--c", prefs.pen);
  if (tool !== "pen") tool = "pen";
  syncLayoutButtons();
}

function togglePen() {
  tool = tool === "pen" ? "select" : "pen";
  if (tool === "pen") {
    closeCard();
    hidePop();
  }
  syncLayoutButtons();
}

/** Menú de firmas: las guardadas (clic para colocarla), dibujar una nueva o sacarla de una imagen. */
async function signMenu(anchor) {
  if (tool === "place") {
    tool = "select";
    return syncLayoutButtons();
  }
  const saved = await api.pdf_signatures();
  openMenu(anchor, [
    ...(saved.length ? [{ head: "Tus firmas" }, ...saved.map((s) => ({ sig: s, run: () => startPlacing(s) }))] : []),
    ...(saved.length ? [{ sep: true }] : []),
    { label: "Dibujar una firma…", run: () => openSignPad() },
    { label: "Usar una imagen de la firma…", run: () => importSignature() },
  ], { align: "right" });
}

function startPlacing(sig) {
  placing = sig;
  tool = "place";
  syncLayoutButtons();
  placing = sig; // syncLayoutButtons lo vacía si no es «place»: aquí ya lo es
  toast("Haz clic en la página donde quieras la firma. Luego puedes moverla o cambiar su tamaño.", { timeout: 4000 });
}

function placeSignature(p, x, y) {
  const [pw, ph] = active.doc.sizes[p];
  const w = Math.min(SIGN_WIDTH, pw * 0.6);
  const h = w * (placing.h / placing.w);
  const x0 = Math.max(0, Math.min(pw - w, x - w / 2));
  const y0 = Math.max(0, Math.min(ph - h, y - h / 2));
  const r = (v) => Math.round(v * 10) / 10;
  const ann = active.doc.create({ page: p, type: "stamp", color: "#000000", image: placing.url, quads: [[r(x0), r(y0), r(x0 + w), r(y0 + h)]] });
  tool = "select";
  syncLayoutButtons();
  view.select(ann.id);
}

async function importSignature() {
  const res = await api.pdf_signature_import();
  if (res.cancelled) return;
  if (!res.ok) return toast(res.error, { error: true });
  startPlacing(res);
}

async function deleteSignature(name) {
  await api.pdf_signature_delete(name);
  toast("Firma borrada de tus firmas guardadas.", { timeout: 2500 });
}

/** Lienzo para dibujar la firma con el ratón, el panel táctil o un lápiz. Se guarda para la próxima vez. */
function openSignPad() {
  const pad = $(".pv-sign", box);
  pad.innerHTML = html`<div class="sign-box" role="dialog" aria-label="Dibujar una firma">
      <p class="sign-title">Dibuja tu firma</p>
      <canvas class="sign-canvas" width="1200" height="440"></canvas>
      <div class="sign-foot">
        <button class="pvb" data-sg="clear">${ic("eraser", 14)}Borrar</button>
        <span class="spacer"></span>
        <button class="pvb" data-sg="cancel">Cancelar</button>
        <button class="pvb primary" data-sg="save" disabled>Guardar y colocar</button>
      </div></div>`;
  pad.hidden = false;
  const canvas = $(".sign-canvas", pad);
  const ctx = canvas.getContext("2d");
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#141414";
  let drawn = false;
  let last = null;
  let lastW = 4;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height), e.timeStamp];
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    last = at(e);
    lastW = 4;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    for (const ce of e.getCoalescedEvents?.() ?? [e]) {
      const q = at(ce);
      // Más rápido, más fino: como una pluma (con lápiz táctil, la presión manda).
      const speed = Math.hypot(q[0] - last[0], q[1] - last[1]) / Math.max(1, q[2] - last[2]);
      const target = ce.pressure && ce.pointerType === "pen" ? 2 + ce.pressure * 6 : Math.max(2.2, Math.min(6, 6.5 - speed * 1.6));
      lastW += (target - lastW) * 0.35;
      ctx.lineWidth = lastW;
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(q[0], q[1]);
      ctx.stroke();
      last = q;
    }
    if (!drawn) {
      drawn = true;
      $('[data-sg="save"]', pad).disabled = false;
    }
  });
  const end = () => { last = null; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  pad.onclick = async (e) => {
    const act = e.target.closest("[data-sg]")?.dataset.sg;
    if (act === "clear") {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = false;
      $('[data-sg="save"]', pad).disabled = true;
    } else if (act === "cancel" || e.target === pad) {
      closeSignPad();
    } else if (act === "save" && drawn) {
      const res = await api.pdf_signature_draw(canvas.toDataURL("image/png"));
      closeSignPad();
      if (!res.ok) return toast(res.error, { error: true });
      startPlacing(res);
    }
  };
}

function closeSignPad() {
  const pad = box && $(".pv-sign", box);
  if (!pad || pad.hidden) return false;
  pad.hidden = true;
  pad.innerHTML = "";
  pad.onclick = null;
  return true;
}

function onLink(l) {
  if (l.uri) {
    if (/^(https?:|mailto:)/i.test(l.uri)) api.open_path(l.uri);
    else toast("Este enlace no se abre desde Navaja.", { timeout: 3000 });
    return;
  }
  backStack.push(view.state());
  fwdStack = [];
  view.goTo(l.page, l.y);
}

// Selección: barra flotante -------------------------------------------------------------------------
function showPop() {
  const pop = $(".pv-pop", box);
  pop.innerHTML = MARKS.map(([c, n]) => html`<button class="pv-dot${c === prefs.mark ? " on" : ""}" data-mark="${c}" title="Resaltar en ${n.toLowerCase()} (H)" style="--c:${c}"></button>`).join("")
    + html`<span class="sep"></span>
      <button class="pb" data-mk="underline" title="Subrayar (U)">${ic("underline", 16)}</button>
      <button class="pb" data-mk="strikeout" title="Tachar">${ic("strikethrough", 16)}</button>
      <span class="sep"></span>
      <button class="pb" data-mk="comment" title="Resaltar y comentar (C)">${ic("message-square-plus", 16)}</button>
      <button class="pb" data-mk="copy" title="Copiar texto (Ctrl+C)">${ic("copy", 16)}</button>`;
  pop.hidden = false;
  positionPop();
}

function positionPop() {
  const pop = $(".pv-pop", box);
  if (!pop || pop.hidden || !curSel || !view) return;
  const r = view.selectionRect(curSel);
  const host = $(".pv-main", box).getBoundingClientRect();
  if (!r || r.bottom < host.top + 8 || r.top > host.bottom - 8) {
    pop.style.visibility = "hidden";
    return;
  }
  pop.style.visibility = "";
  const b = box.getBoundingClientRect();
  const w = pop.offsetWidth || 260;
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(host.left + 8, Math.min(host.right - w - 8, left));
  let top = r.top - 46;
  if (top < host.top + 6) top = r.bottom + 10;
  pop.style.left = `${left - b.left}px`;
  pop.style.top = `${top - b.top}px`;
}

function hidePop() {
  if (!box) return;
  const pop = $(".pv-pop", box);
  if (pop) pop.hidden = true;
  curSel = null;
}

function applyMark(type, color, { comment = false } = {}) {
  if (!curSel || !active) return;
  const doc = active.doc;
  if (!doc.canWrite && !doc.warned) {
    doc.warned = true;
    toast("Este PDF es de solo lectura: las anotaciones no se guardarán en el archivo. Usa «Guardar una copia…» en el menú.", { timeout: 9000 });
  }
  const made = [];
  for (const s of curSel) {
    made.push(doc.create({ page: s.page, type, color, quads: s.quads, text: s.text }));
  }
  window.getSelection()?.removeAllRanges();
  hidePop();
  if (comment && made[0]) requestAnimationFrame(() => openCard(made[0].id, { focus: true }));
}

async function copySelection() {
  if (!curSel) return;
  const text = curSel.map((s) => s.lines.join("\n")).join("\n\n");
  await copyText(text);
  window.getSelection()?.removeAllRanges();
  hidePop();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

// Tarjeta de comentario ---------------------------------------------------------------------------------
function openCard(id, { focus = true } = {}) {
  const doc = active?.doc;
  const ann = doc?.get(id);
  if (!ann || !view) return;
  flushCard();
  hidePop();
  view.select(id);
  const el = $(".pv-card", box);
  el.innerHTML = html`
    <div class="card-top">
      <span class="card-dots">${raw(ann.type === "stamp" ? "" : (ann.type === "ink" ? PENS : MARKS).map(([c, n]) => html`<button class="pv-dot${c.toLowerCase() === ann.color.toLowerCase() ? " on" : ""}" data-cc="${c}" title="${n}" style="--c:${c}"></button>`).join(""))}</span>
      <span class="spacer"></span>
      ${raw(ann.text ? html`<button class="tb sm" data-card="copy" title="Copiar el texto citado">${ic("copy", 15)}</button>` : "")}
      <button class="tb sm" data-card="del" title="Eliminar">${ic("trash-2", 15)}</button>
    </div>
    ${raw(ann.text ? html`<p class="card-quote">${ann.text}</p>` : "")}
    <textarea class="card-text" rows="3" data-gramm="false" placeholder="${ann.type === "note" ? "Escribe la nota" : "Añade un comentario"}" spellcheck="true">${ann.comment}</textarea>
    <p class="card-foot">${TYPE_NAME[ann.type] ?? "Anotación"} · pág. ${doc.label(ann.page)}${ann.created ? ` · ${ann.created.slice(0, 10)}` : ""}${ann.ext ? " · de otro programa" : ""}</p>`;
  el.hidden = false;
  el.dataset.id = id;
  card = { id, timer: 0 };
  positionCard();
  const ta = $("textarea", el);
  autosize(ta);
  if (focus) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  syncNotes();
}

function autosize(ta) {
  ta.style.height = "auto";
  ta.style.height = `${Math.min(220, Math.max(64, ta.scrollHeight))}px`;
}

function flushCard() {
  if (!card) return;
  clearTimeout(card.timer);
  const el = $(".pv-card", box);
  const ta = el && $("textarea", el);
  const ann = active?.doc.get(card.id);
  if (ta && ann && ta.value !== ann.comment) active.doc.update(card.id, { comment: ta.value }, { merge: `c-${card.id}` });
  card.timer = 0;
}

function closeCard() {
  if (!card || !box) return;
  flushCard();
  const ann = active?.doc.get(card.id);
  // Una nota sin texto no sirve de nada: se retira al cerrarla.
  if (ann && ann.type === "note" && !ann.comment.trim()) active.doc.remove(ann.id);
  card = null;
  const el = $(".pv-card", box);
  el.hidden = true;
  el.innerHTML = "";
  view?.select(null);
  syncNotes();
}

function positionCard() {
  if (!card || !view || !box) return;
  const el = $(".pv-card", box);
  const ann = active.doc.get(card.id);
  const r = ann && view.annotRect(ann);
  const host = $(".pv-main", box).getBoundingClientRect();
  if (!r) {
    el.style.visibility = "hidden";
    return;
  }
  if (r.bottom < host.top + 4 || r.top > host.bottom - 20) {
    el.style.visibility = "hidden";
    return;
  }
  el.style.visibility = "";
  const b = box.getBoundingClientRect();
  const w = el.offsetWidth || 292;
  const h = el.offsetHeight || 170;
  let left = Math.max(host.left + 10, Math.min(host.right - w - 10, r.left - 8));
  let top = r.bottom + 8;
  if (top + h > host.bottom - 8) top = Math.max(host.top + 8, r.top - h - 8);
  el.style.left = `${left - b.left}px`;
  el.style.top = `${top - b.top}px`;
}

// Búsqueda ------------------------------------------------------------------------------------------------
function openFind() {
  const bar = $(".pv-find", box);
  bar.hidden = false;
  const q = $(".find-q", box);
  const sel = window.getSelection()?.toString().trim();
  if (sel && sel.length < 80 && !sel.includes("\n")) q.value = sel;
  q.focus();
  q.select();
  if (q.value && q.value !== searchState.q) runSearch(q.value);
}

function closeFind() {
  const bar = $(".pv-find", box);
  if (bar.hidden) return false;
  bar.hidden = true;
  searchState = { q: "", seq: searchState.seq + 1, hits: [], cur: -1, done: true };
  view?.setFind([], -1);
  $('[data-side="results"]', box).hidden = true;
  if (sideTab === "results") setSide("thumbs");
  view?.scroll.focus({ preventScroll: true });
  return true;
}

async function runSearch(q) {
  const seq = searchState.seq + 1;
  q = q.trim();
  searchState = { q, seq, hits: [], cur: -1, done: !q };
  view.setFind([], -1);
  patchFind();
  if (!q) {
    $('[data-side="results"]', box).hidden = true;
    if (sideTab === "results") setSide("thumbs");
    return;
  }
  const sid = active.doc.sid;
  const start = view.cur;
  let next = 0;
  let wrapped = false;
  while (next !== null && seq === searchState.seq) {
    const res = await api.pdf_search(sid, q, next);
    if (seq !== searchState.seq) return;
    searchState.hits.push(...res.hits);
    next = res.next;
    if (searchState.cur < 0 && searchState.hits.length) {
      // El primer resultado que sigue a la página en la que se está.
      const idx = searchState.hits.findIndex((h) => h.p >= start);
      if (idx >= 0) searchState.cur = idx;
      else if (next === null) searchState.cur = 0;
    }
    view.setFind(searchState.hits, searchState.cur);
    if (searchState.cur >= 0 && !wrapped) {
      wrapped = true;
      view.setFindCurrent(searchState.cur);
    }
    patchFind();
  }
  if (seq !== searchState.seq) return; // se cerró la búsqueda o se empezó otra
  searchState.done = true;
  if (searchState.cur < 0 && searchState.hits.length) searchState.cur = 0;
  view.setFind(searchState.hits, searchState.cur);
  if (searchState.cur >= 0 && !wrapped) view.setFindCurrent(searchState.cur);
  patchFind();
}

function stepFind(dir) {
  const n = searchState.hits.length;
  if (!n) return;
  searchState.cur = (searchState.cur + dir + n) % n;
  view.setFindCurrent(searchState.cur);
  patchFind();
}

function patchFind() {
  if (!box) return;
  const n = searchState.hits.length;
  const label = $(".find-n", box);
  if (!searchState.q) label.textContent = "";
  else if (!n) label.textContent = searchState.done ? "Sin resultados" : "Buscando…";
  else label.textContent = `${searchState.cur + 1} de ${n}${searchState.done ? "" : "…"}`;
  label.dataset.empty = String(searchState.q !== "" && !n && searchState.done);
  const tab = $('[data-side="results"]', box);
  tab.hidden = !searchState.q;
  if (searchState.q && sideTab !== "results" && searchState.hits.length && !searchState.shown) {
    searchState.shown = true;
    if (prefs.sidebar) setSide("results");
  }
  if (sideTab === "results") renderResults();
}

// Barra lateral -----------------------------------------------------------------------------------------------
function setSide(tab) {
  if (!SIDE_TABS.has(tab)) return;
  sideTab = tab;
  if (tab !== "results") savePrefs({ side: tab });
  renderSide();
}

function toggleSide(force) {
  const open = force ?? box.dataset.side !== "open";
  box.dataset.side = open ? "open" : "closed";
  $('[data-a="side"]', box).setAttribute("aria-pressed", String(open));
  savePrefs({ sidebar: open });
  if (open) renderSide();
}

function renderSide() {
  if (!box || !active) return;
  const doc = active.doc;
  const hasToc = doc.toc.length > 0;
  if (sideTab === "outline" && !hasToc) sideTab = "thumbs";
  if (sideTab === "results" && !searchState.q) sideTab = "thumbs";
  for (const b of $$(".side-tabs [data-side]", box)) b.setAttribute("aria-selected", String(b.dataset.side === sideTab));
  $('[data-side="outline"]', box).disabled = !hasToc;
  const body = $(".side-body", box);
  body.dataset.tab = sideTab;
  thumbObserver?.disconnect();
  thumbQueue = [];
  if (sideTab === "thumbs") renderThumbs(body);
  else if (sideTab === "outline") renderOutline(body);
  else if (sideTab === "notes") renderNotes(body);
  else renderResults(body);
  syncNotes();
}

function renderThumbs(body) {
  const doc = active.doc;
  const parts = [];
  for (let p = 0; p < doc.pages; p++) {
    const [w, h] = doc.sizes[p];
    const tw = THUMB_W;
    const th = Math.round((tw * h) / w);
    parts.push(html`<button class="th" data-p="${p}" aria-label="Página ${p + 1}"><span class="th-img" style="width:${tw}px;height:${th}px"></span><span class="th-n">${doc.label(p)}</span></button>`);
  }
  body.innerHTML = `<div class="thumbs">${parts.join("")}</div>`;
  thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      thumbObserver.unobserve(en.target);
      queueThumb(en.target);
    }
  }, { root: body, rootMargin: "300px 0px" });
  for (const th of $$(".th", body)) thumbObserver.observe(th);
  markThumb(view?.cur ?? 0, true);
}

function queueThumb(btn) {
  thumbQueue.push(btn);
  pumpThumbs();
}

function pumpThumbs() {
  while (thumbBusy < 1 && thumbQueue.length) {
    const btn = thumbQueue.shift();
    const doc = active?.doc;
    if (!btn.isConnected || !doc) continue;
    const p = Number(btn.dataset.p);
    const scale = Math.round(((THUMB_W * (window.devicePixelRatio || 1)) / doc.sizes[p][0]) * 100) / 100;
    thumbBusy++;
    // Las miniaturas esperan a que las hojas grandes hayan pintado: no compiten con lo que se lee.
    const go = () => {
      if (view && view.loader.active + view.loader.queue.length > 0) return setTimeout(go, 120);
      const img = new Image();
      img.decoding = "async";
      img.alt = "";
      img.src = doc.pageURL(p, scale);
      img.decode().then(() => {
        if (btn.isConnected) $(".th-img", btn).replaceChildren(img);
      }, () => {}).finally(() => { thumbBusy--; pumpThumbs(); });
    };
    go();
  }
}

function markThumb(p, scroll = false) {
  if (!box || sideTab !== "thumbs") return;
  const body = $(".side-body", box);
  const old = body.querySelector(".th[aria-current]");
  const now = body.querySelector(`.th[data-p="${p}"]`);
  if (old === now && !scroll) return;
  old?.removeAttribute("aria-current");
  now?.setAttribute("aria-current", "true");
  if (now && (scroll || box.dataset.side === "open")) now.scrollIntoView({ block: "nearest" });
}

function renderOutline(body) {
  const doc = active.doc;
  const toc = doc.toc;
  // Árbol a partir de la lista con niveles; un nodo se pliega si tiene hijos.
  const nodes = toc.map(([lvl, title, page], i) => ({ i, lvl, title, page: page - 1, kids: 0 }));
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length && nodes[j].lvl > nodes[i].lvl; j++) if (nodes[j].lvl === nodes[i].lvl + 1) nodes[i].kids++;
  }
  if (!active.folded.size && !active.foldedInit) {
    active.foldedInit = true;
    if (nodes.length > 60) for (const n of nodes) if (n.kids && n.lvl >= 2) active.folded.add(n.i);
  }
  const rows = [];
  let hideBelow = Infinity;
  for (const n of nodes) {
    if (n.lvl > hideBelow) continue;
    hideBelow = Infinity;
    const closed = active.folded.has(n.i);
    rows.push(html`<div class="ol" data-i="${n.i}" data-p="${n.page}" style="--d:${n.lvl - 1}">
      ${raw(n.kids ? html`<button class="ol-t" data-fold="${n.i}" aria-expanded="${!closed}" aria-label="Plegar o desplegar">${ic("chevron-right", 13)}</button>` : '<span class="ol-t"></span>')}
      <button class="ol-b" data-goto="${n.page}"><span class="ol-name">${n.title}</span><span class="ol-p">${doc.label(Math.max(0, Math.min(doc.pages - 1, n.page)))}</span></button></div>`);
    if (closed) hideBelow = n.lvl;
  }
  body.innerHTML = `<div class="outline">${rows.join("")}</div>`;
  markOutline(view?.cur ?? 0);
}

function markOutline(p) {
  if (!box || sideTab !== "outline") return;
  const body = $(".side-body", box);
  let best = null;
  for (const row of $$(".ol", body)) if (Number(row.dataset.p) <= p) best = row;
  const old = body.querySelector(".ol[aria-current]");
  if (old === best) return;
  old?.removeAttribute("aria-current");
  best?.setAttribute("aria-current", "true");
  best?.scrollIntoView({ block: "nearest" });
}

function renderNotes(body) {
  const doc = active.doc;
  const all = doc.list();
  const list = notesFilter === "comments" ? all.filter((a) => a.comment || a.type === "note") : all;
  const items = list.map((a) => html`<div class="an${card?.id === a.id ? " on" : ""}" role="button" tabindex="0" data-an="${a.id}">
      <span class="an-head"><i class="pv-chip" style="--c:${a.color}" data-kind="${a.type}"></i><span class="an-pg">Pág. ${doc.label(a.page)}</span><span class="an-kind">${TYPE_NAME[a.type] ?? ""}</span></span>
      ${raw(a.text ? html`<span class="an-quote">${a.text}</span>` : "")}
      ${raw(a.comment ? html`<span class="an-comment">${a.comment}</span>` : "")}</div>`).join("");
  body.innerHTML = html`<div class="notes">
    <div class="notes-head"><div class="seg" role="group"><button data-nf="all" aria-pressed="${notesFilter === "all"}">Todas</button><button data-nf="comments" aria-pressed="${notesFilter === "comments"}">Con comentario</button></div></div>
    <div class="notes-list">${raw(items || html`<div class="side-empty"><p><b>Aún no hay anotaciones.</b></p><p>Selecciona texto del PDF para resaltarlo, subrayarlo o comentarlo. Se guardan dentro del propio PDF y se ven en cualquier lector.</p></div>`)}</div>
    <div class="notes-foot"><button class="pvb" data-a="copy-md" ${raw(all.length ? "" : "disabled")}>${ic("copy", 14)}Copiar como Markdown</button></div></div>`;
}

/** Contador en la pestaña y lista al día cuando cambian las anotaciones. */
function syncNotes() {
  if (!box || !active) return;
  const n = active.doc.annots.size;
  const badge = $(".badge", box);
  badge.hidden = n === 0;
  badge.textContent = String(n);
  if (sideTab === "notes") renderNotes($(".side-body", box));
}

function renderResults(body = $(".side-body", box)) {
  const doc = active.doc;
  const hits = searchState.hits;
  if (!hits.length) {
    body.innerHTML = `<div class="side-empty"><p>${searchState.done ? "Sin resultados." : "Buscando…"}</p></div>`;
    return;
  }
  let page = -1;
  const rows = [];
  hits.forEach((h, i) => {
    if (h.p !== page) {
      page = h.p;
      rows.push(html`<div class="rs-page">Página ${doc.label(page)}</div>`);
    }
    rows.push(html`<button class="rs${i === searchState.cur ? " on" : ""}" data-hit="${i}"><span>${h.s[0]} </span><mark>${h.s[1]}</mark><span> ${h.s[2]}</span></button>`);
  });
  body.innerHTML = `<div class="results">${rows.join("")}</div>`;
  body.querySelector(".rs.on")?.scrollIntoView({ block: "nearest" });
}

// Menús -------------------------------------------------------------------------------------------------------------
function openMenu(anchor, items, { align = "left" } = {}) {
  closeMenu();
  const menu = $(".pv-menu", box);
  menu.innerHTML = items.map((it, i) => {
    if (it.sep) return '<div class="msep"></div>';
    if (it.head) return html`<div class="mhead">${it.head}</div>`;
    if (it.sig) return html`<div class="msig"><button class="mi" data-mi="${i}" title="Colocar esta firma"><img src="${it.sig.url}" alt="Firma guardada"></button><button class="msig-x" data-sig-del="${it.sig.name}" title="Borrar esta firma">${ic("x", 13)}</button></div>`;
    if (it.info) return html`<div class="minfo"><span>${it.info[0]}</span><b>${it.info[1]}</b></div>`;
    if (it.swatch) return html`<button class="mi" data-mi="${i}"><i class="msw" style="--c:${it.swatch}"></i><span>${it.label}</span>${raw(it.checked ? ic("check", 14).__raw : "")}</button>`;
    return html`<button class="mi" data-mi="${i}" ${raw(it.disabled ? "disabled" : "")}><span class="mic">${raw(it.checked ? ic("check", 14).__raw : "")}</span><span>${it.label}</span>${raw(it.hint ? html`<kbd>${it.hint}</kbd>` : "")}</button>`;
  }).join("");
  menu.hidden = false;
  menu._items = items;
  const a = anchor.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const w = menu.offsetWidth;
  let left = align === "right" ? a.right - w : a.left;
  left = Math.max(b.left + 8, Math.min(b.right - w - 8, left));
  menu.style.left = `${left - b.left}px`;
  menu.style.top = `${a.bottom - b.top + 6}px`;
  menu.dataset.anchor = anchor.dataset.a ?? "";
}

function closeMenu() {
  const menu = box && $(".pv-menu", box);
  if (menu && !menu.hidden) {
    menu.hidden = true;
    menu.innerHTML = "";
    menu._items = null;
  }
}

function zoomMenu(anchor) {
  const cur = view.zoom;
  const presets = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  openMenu(anchor, [
    { label: "Ajustar al ancho", hint: "0", checked: view.fitMode === "width", run: () => view.fit("width") },
    { label: "Página entera", hint: "9", checked: view.fitMode === "page", run: () => view.fit("page") },
    { label: "Tamaño real", hint: "1", run: () => view.setZoom(1) },
    { sep: true },
    ...presets.map((z) => ({ label: zoomLabel(z), checked: view.fitMode === null && Math.abs(cur - z) < 0.005, run: () => view.setZoom(z) })),
  ]);
}

function layoutMenu(anchor) {
  openMenu(anchor, [
    { head: "Desplazamiento" },
    { label: "Continuo", checked: view.view === "continuous", run: () => setLayout({ view: "continuous" }) },
    { label: "Página a página", checked: view.view === "paged", run: () => setLayout({ view: "paged" }) },
    { head: "Páginas" },
    { label: "Una página", checked: view.spread === "none", run: () => setLayout({ spread: "none" }) },
    { label: "Dos páginas (1-2, 3-4…)", checked: view.spread === "plain", run: () => setLayout({ spread: "plain" }) },
    { label: "Dos páginas con portada sola (1, 2-3…)", checked: view.spread === "cover", run: () => setLayout({ spread: "cover" }) },
  ]);
}

function setLayout(patch) {
  if (patch.view) view.setView(patch.view);
  if (patch.spread) view.setSpread(patch.spread);
  savePrefs({ view: view.view, spread: view.spread });
  syncLayoutButtons();
}

function markMenu(anchor) {
  openMenu(anchor, MARKS.map(([c, n]) => ({ label: n, swatch: c, checked: c === prefs.mark, run: () => setMark(c) })), { align: "right" });
}

function setMark(c) {
  savePrefs({ mark: c });
  $(".mk", box).style.setProperty("--c", c);
}

function moreMenu(anchor) {
  const doc = active.doc;
  openMenu(anchor, [
    { label: "Guardar una copia…", run: saveCopy },
    { label: "Exportar esta página como imagen…", run: exportPage },
    { label: "Copiar anotaciones como Markdown", disabled: !doc.annots.size, run: copyMarkdown },
    { sep: true },
    { label: "Convertir…", run: () => readerAction("convert-files", { paths: [doc.path] }) },
    { label: "Editar páginas…", run: () => readerAction("pdf-edit", { paths: [doc.path] }) },
    { label: "Mostrar en la carpeta", run: () => WINDOW === "main" ? reveal(doc.path) : readerAction("files-reveal", { path: doc.path }) },
    { sep: true },
    { label: "Guardar anotaciones solas en el PDF", checked: app.settings.pdf_autosave !== false, run: toggleAutosave },
    { label: "Propiedades del documento", run: () => docInfo(anchor) },
  ], { align: "right" });
}

async function toggleAutosave() {
  const on = app.settings.pdf_autosave === false;
  await saveSettings({ pdf_autosave: on });
  toast(on ? "Las anotaciones se guardan solas dentro del PDF." : "Las anotaciones se guardarán al pulsar Ctrl+S.", { timeout: 3500 });
  if (on) await saveActive();
}

function docInfo(anchor) {
  const d = active.doc;
  const m = d.meta;
  const rows = [
    ["Título", m.title || d.name], ["Autor", m.author], ["Asunto", m.subject], ["Creado con", m.creator], ["Convertido por", m.producer],
    ["Fecha", m.creationDate?.slice(0, 10)], ["Páginas", String(d.pages)], ["Tamaño", fmtSize(d.size)], ["Carpeta", d.path.replace(/[\\/][^\\/]*$/, "")],
  ].filter(([, v]) => v);
  openMenu($('[data-a="more"]', box), [{ head: "Propiedades" }, ...rows.map((r) => ({ info: r }))], { align: "right" });
}

async function saveCopy() {
  const doc = active.doc;
  flushCard();
  if (!await doc.flushWrites()) return toast("No se han podido enviar las anotaciones. Reintenta antes de guardar la copia.", { error: true });
  await rememberNow();
  const res = await api.pdf_save_copy(doc.sid);
  if (res.ok) toast("Copia guardada.", { action: "Mostrar", onAction: () => api.reveal(res.path), timeout: 5000 });
  else if (!res.cancelled) toast(res.error, { error: true });
}

async function exportPage() {
  const res = await api.pdf_export_image(active.doc.sid, view.cur, 200);
  if (res.ok) toast("Página guardada como imagen.", { action: "Mostrar", onAction: () => api.reveal(res.path), timeout: 5000 });
  else if (!res.cancelled) toast(res.error, { error: true });
}

async function copyMarkdown() {
  await copyText(active.doc.markdown());
  toast("Anotaciones copiadas como Markdown.", { timeout: 2500 });
}

// Estado de guardado ---------------------------------------------------------------------------------------------------
onSaved(({ sid, pending, saving, error }) => {
  const doc = docs.find((e) => e.doc.sid === sid)?.doc;
  if (!doc) return;
  doc.save = { pending: pending || doc._unsent.length > 0, saving, error, at: Date.now() };
  if (active?.doc === doc) patchSaved();
  if (error && active?.doc === doc && !doc.errShown) {
    doc.errShown = true;
    toast(`No se han podido guardar las anotaciones en el PDF: ${error}`, { error: true, timeout: 9000, action: "Guardar copia", onAction: saveCopy });
  }
  if (!error) doc.errShown = false;
});

on("pdf-ready", (info) => {
  const entry = docs.find((e) => e.doc.sid === info.sid);
  if (!entry) return;
  entry.doc.metadata(info);
  if (entry === active && box) { renderSide(); patchPager(); }
});

function readerAction(event, data) {
  return WINDOW === "main" ? emit(event, data) : api.win_send("main", event, data);
}

async function saveActive() {
  const doc = active?.doc;
  if (!doc) return;
  flushCard();
  if (!await doc.flushWrites()) return toast("No se han podido enviar las anotaciones; el PDF sigue abierto.", { error: true });
  try {
    if (!await api.pdf_save(doc.sid)) toast("Quedan anotaciones sin guardar. Puedes reintentar o guardar una copia.", { error: true });
    await rememberNow();
  } catch (error) {
    toast(`No se ha podido guardar: ${error.message}`, { error: true });
  }
}

function patchSaved() {
  if (!box || !active) return;
  const el = $(".pv-state", box);
  const s = active.doc.save;
  clearTimeout(stateTimer);
  el.dataset.kind = "";
  if (s.error) {
    el.dataset.kind = "err";
    el.textContent = "No guardado";
  } else if (s.pending && app.settings.pdf_autosave === false) {
    el.dataset.kind = "warn";
    el.textContent = "Sin guardar · Ctrl+S";
  } else if (s.pending || s.saving) {
    el.textContent = "Guardando…";
  } else if (s.at) {
    el.dataset.kind = "ok";
    el.textContent = "Guardado en el PDF";
    stateTimer = setTimeout(() => { el.textContent = ""; el.dataset.kind = ""; }, 2600);
  } else {
    el.textContent = "";
  }
}

onChangedOnDisk(async ({ sid }) => {
  const entry = docs.find((e) => e.doc.sid === sid);
  if (!entry) return;
  if (entry === active) flushCard();
  if (!await entry.doc.flushWrites()) return;
  const res = await api.pdf_reload(sid);
  if (!res.ok) return toast(res.error, { error: true });
  entry.doc.reloaded(res);
  if (entry === active && box) {
    renderSide();
    patchPager();
    toast("El PDF ha cambiado en el disco: actualizado.", { timeout: 2200 });
  }
});

// Interacción --------------------------------------------------------------------------------------------------------------
function bind() {
  box.addEventListener("click", onClick);
  box.addEventListener("pointerdown", (e) => {
    // Los botones de las barras no se llevan el foco: así las teclas siguen siendo del lector.
    if (e.target.closest(".pv-bar button, .pv-pop button, .tab-add, .side-tabs button, .pv-menu button")) e.preventDefault();
    if (!e.target.closest(".pv-menu, [data-a$='-menu'], [data-a='more']")) closeMenu();
    if (card && !e.target.closest(".pv-card, .pin, .pv-page, .an")) closeCard();
  });
  $(".pg", box).addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const v = e.target.value.trim();
      const doc = active.doc;
      let idx = doc.labels ? doc.labels.findIndex((l) => l.toLowerCase() === v.toLowerCase()) : -1;
      if (idx < 0 && /^\d+$/.test(v)) idx = Number(v) - 1;
      if (idx >= 0) {
        backStack.push(view.state());
        view.goTo(idx);
      }
      e.target.blur();
      view.scroll.focus({ preventScroll: true });
    } else if (e.key === "Escape") {
      e.target.blur();
      patchPager();
    }
    e.stopPropagation();
  });
  $(".pg", box).addEventListener("focus", (e) => e.target.select());
  $(".pg", box).addEventListener("blur", patchPager);
  const q = $(".find-q", box);
  let t = 0;
  q.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => runSearch(q.value), 180);
  });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (q.value.trim() !== searchState.q) {
        clearTimeout(t);
        runSearch(q.value);
      } else stepFind(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    }
    e.stopPropagation();
  });
  box.addEventListener("input", (e) => {
    if (e.target.matches(".card-text") && card) {
      autosize(e.target);
      clearTimeout(card.timer);
      card.timer = setTimeout(flushCard, 350);
    }
  });
  box.addEventListener("keydown", (e) => {
    if (e.target.matches(".card-text")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCard();
        view?.scroll.focus({ preventScroll: true });
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        closeCard();
        view?.scroll.focus({ preventScroll: true });
      }
      e.stopPropagation();
    } else if (e.target.matches(".an") && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.target.click();
    }
  });
  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener("resize", () => { positionCard(); positionPop(); });
  }
}

function onClick(e) {
  const t = e.target;
  const tab = t.closest(".pv-tab");
  if (t.closest(".tab-x")) return closeTab(Number(t.closest(".tab-x").dataset.close));
  if (tab) {
    const entry = docs[Number(tab.dataset.i)];
    return entry && entry !== active ? activate(entry) : undefined;
  }
  const sigDel = t.closest("[data-sig-del]");
  if (sigDel) {
    sigDel.closest(".msig").remove();
    return deleteSignature(sigDel.dataset.sigDel);
  }
  const mi = t.closest(".mi");
  if (mi) {
    const menu = $(".pv-menu", box);
    const item = menu._items?.[Number(mi.dataset.mi)];
    closeMenu();
    return item?.run?.();
  }
  // Solo las pestañas de la barra: el contenedor del lector también lleva data-side (abierta o cerrada) y,
  // sin acotar, cualquier clic dentro (zoom, índice, comentarios, el fondo de la barra) cambiaba de pestaña.
  const side = t.closest(".side-tabs [data-side]");
  if (side) return setSide(side.dataset.side);
  const dot = t.closest("[data-mark]");
  if (dot) return applyMark("highlight", dot.dataset.mark), setMark(dot.dataset.mark);
  const mk = t.closest("[data-mk]");
  if (mk) {
    if (mk.dataset.mk === "copy") return copySelection();
    if (mk.dataset.mk === "comment") return applyMark("highlight", prefs.mark, { comment: true });
    return applyMark(mk.dataset.mk, prefs.mark);
  }
  const cc = t.closest("[data-cc]");
  if (cc && card) {
    active.doc.update(card.id, { color: cc.dataset.cc });
    $$(".card-dots .pv-dot", box).forEach((d) => d.classList.toggle("on", d === cc));
    return;
  }
  const cd = t.closest("[data-card]");
  if (cd && card) {
    const id = card.id;
    if (cd.dataset.card === "del") {
      closeCardKeep();
      active.doc.remove(id);
      toast("Anotación eliminada.", { action: "Deshacer", onAction: () => active.doc.undo(), timeout: 5000 });
    } else if (cd.dataset.card === "copy") {
      copyText(active.doc.get(id)?.text ?? "");
    }
    return;
  }
  const th = t.closest(".th");
  if (th) {
    backStack.push(view.state());
    return view.goTo(Number(th.dataset.p));
  }
  const fold = t.closest("[data-fold]");
  if (fold) {
    const i = Number(fold.dataset.fold);
    if (active.folded.has(i)) active.folded.delete(i);
    else active.folded.add(i);
    return renderOutline($(".side-body", box));
  }
  const go = t.closest("[data-goto]");
  if (go) {
    backStack.push(view.state());
    return view.goTo(Number(go.dataset.goto));
  }
  const an = t.closest("[data-an]");
  if (an) {
    const ann = active.doc.get(an.dataset.an);
    if (ann) {
      backStack.push(view.state());
      view.reveal(ann);
      setTimeout(() => openCard(ann.id, { focus: false }), 60);
    }
    return;
  }
  const nf = t.closest("[data-nf]");
  if (nf) {
    notesFilter = nf.dataset.nf;
    return renderNotes($(".side-body", box));
  }
  const hit = t.closest("[data-hit]");
  if (hit) {
    searchState.cur = Number(hit.dataset.hit);
    view.setFindCurrent(searchState.cur);
    patchFind();
    return;
  }
  const act = t.closest("[data-a]")?.dataset.a;
  if (act) return action(act, t.closest("[data-a]"));
}

function closeCardKeep() {
  if (!card) return;
  clearTimeout(card.timer);
  card = null;
  const el = $(".pv-card", box);
  el.hidden = true;
  el.innerHTML = "";
  view?.select(null);
}

function action(act, el) {
  switch (act) {
    case "side": return toggleSide();
    case "zoom-in": return view.zoomStep(1);
    case "zoom-out": return view.zoomStep(-1);
    case "zoom-menu": return zoomMenu(el);
    case "fit-width": return view.fit("width");
    case "fit-page": return view.fit("page");
    case "layout-menu": return layoutMenu(el);
    case "find": return openFind();
    case "find-next": return stepFind(1);
    case "find-prev": return stepFind(-1);
    case "find-close": return closeFind();
    case "theme": return toggleTheme();
    case "float": return readerAction("float-out", { kind: "pdf" });
    case "more": return moreMenu(el);
    case "mark-menu": return markMenu(el);
    case "auto": {
      savePrefs({ auto: !prefs.auto });
      el.setAttribute("aria-pressed", String(prefs.auto));
      toast(prefs.auto ? "Resaltador activado: lo que selecciones se resalta solo." : "Resaltador desactivado.", { timeout: 2200 });
      return undefined;
    }
    case "note-tool": tool = tool === "note" ? "select" : "note"; return syncLayoutButtons();
    case "pen": return togglePen();
    case "pen-menu": return penMenu(el);
    case "sign": return signMenu(el);
    case "open": return readerAction("open-pick");
    case "copy-md": return copyMarkdown();
    default: return undefined;
  }
}

function toggleTheme() {
  const theme = prefs.theme === "dark" ? "light" : "dark";
  savePrefs({ theme });
  box.dataset.theme = theme;
  $('[data-a="theme"]', box).innerHTML = ic(theme === "dark" ? "sun" : "moon", 17).__raw;
}

// Teclado ---------------------------------------------------------------------------------------------------------------------
/** Devuelve true si la tecla era del lector. Lo llama la vista Abrir con cada pulsación. */
export function key(e) {
  if (!box || !active || !view) return false;
  if (active.closing) return true;
  const tag = e.target.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (mod && k === "f") { openFind(); return true; }
  if (mod && k === "g") { $(".pg", box).focus(); return true; }
  if (mod && k === "w") { closeTab(docs.indexOf(active)); return true; }
  if (mod && k === "s") { saveActive(); return true; }
  if (mod && e.key === "Tab") {
    const i = docs.indexOf(active);
    activate(docs[(i + (e.shiftKey ? docs.length - 1 : 1)) % docs.length]);
    return true;
  }
  if (typing) return false;
  if (mod && k === "z") { (e.shiftKey ? active.doc.redo() : active.doc.undo()); return true; }
  if (mod && k === "y") { active.doc.redo(); return true; }
  if (mod && (k === "+" || k === "=")) { view.zoomStep(1); return true; }
  if (mod && k === "-") { view.zoomStep(-1); return true; }
  if (mod && k === "0") { view.fit("width"); return true; }
  if (mod) return false;
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    const from = e.key === "ArrowLeft" ? backStack : fwdStack;
    const to = e.key === "ArrowLeft" ? fwdStack : backStack;
    const st = from.pop();
    if (st) {
      to.push(view.state());
      view.goTo(st.page, st.frac ? st.frac * active.doc.sizes[st.page][1] : null, { align: "exact" });
    }
    return true;
  }
  switch (k) {
    case "Escape":
      if (closeSignPad()) return true;
      if (card) { closeCard(); return true; }
      if (tool === "pen" || tool === "place") { tool = "select"; syncLayoutButtons(); return true; }
      if (curSel || !$(".pv-pop", box).hidden) { window.getSelection()?.removeAllRanges(); hidePop(); return true; }
      if (tool === "note") { tool = "select"; syncLayoutButtons(); return true; }
      if (closeFind()) return true;
      if (document.querySelector(".app.focus")) { document.querySelector(".app")?.classList.remove("focus"); return true; }
      closeMenu();
      return false;
    case "ArrowDown": view.scroll.scrollBy({ top: 70 }); return true;
    case "ArrowUp": view.scroll.scrollBy({ top: -70 }); return true;
    case "ArrowRight": case "PageDown":
      if (k === "PageDown") view.scrollPage(1); else view.page(1);
      return true;
    case "ArrowLeft": case "PageUp":
      if (k === "PageUp") view.scrollPage(-1); else view.page(-1);
      return true;
    case " ": view.scrollPage(e.shiftKey ? -1 : 1); return true;
    case "Home": view.goTo(0); return true;
    case "End": view.goTo(active.doc.pages - 1); return true;
    case "+": case "=": view.zoomStep(1); return true;
    case "-": view.zoomStep(-1); return true;
    case "0": view.fit("width"); return true;
    case "9": view.fit("page"); return true;
    case "1": view.setZoom(1); return true;
    case "s": toggleSide(); return true;
    case "t": toggleTheme(); return true;
    case "f": if (!document.querySelector(".app")) return false; document.querySelector(".app").classList.toggle("focus"); return true;
    case "n": tool = tool === "note" ? "select" : "note"; syncLayoutButtons(); return true;
    case "l": togglePen(); return true;
    case "Delete": case "Backspace":
      // Supr con un dibujo o una firma seleccionados (la tarjeta abierta, sin escribir en ella): se borra.
      if (card && ["ink", "stamp"].includes(active.doc.get(card.id)?.type)) {
        const id = card.id;
        closeCardKeep();
        active.doc.remove(id);
        toast("Anotación eliminada.", { action: "Deshacer", onAction: () => active.doc.undo(), timeout: 5000 });
        return true;
      }
      return false;
    case "m": $('[data-a="auto"]', box).click(); return true;
    case "F3": searchState.q && stepFind(e.shiftKey ? -1 : 1); return true;
    case "h": if (curSel) { applyMark("highlight", prefs.mark); return true; } return false;
    case "u": if (curSel) { applyMark("underline", prefs.mark); return true; } return false;
    case "c": if (curSel) { applyMark("highlight", prefs.mark, { comment: true }); return true; } return false;
    default: return false;
  }
}

export const _debug = { get view() { return view; }, get active() { return active; }, prefs: () => prefs, docs };

/** Para sacar el PDF activo a otra ventana: guarda dónde estaba, lo cierra aquí (con sus anotaciones ya
 *  escritas en el archivo) y devuelve su ruta. */
export async function release() {
  if (!active) return null;
  const path = active.doc.path;
  return await closeTab(docs.indexOf(active)) ? path : null;
}
