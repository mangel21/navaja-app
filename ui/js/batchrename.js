// Cambiar el nombre a varios elementos a la vez (F2 con varios seleccionados), como el
// renombrado múltiple de Total Commander: plantilla con marcadores, contador, buscar y
// reemplazar, mayúsculas y una vista previa en vivo que marca los nombres imposibles.
// Python (fs_rename_many) vuelve a validarlo todo y no deja nada a medias si algo falla.
import { api } from "./api.js";
import { basename, dirname, html, ic, plural, raw } from "./util.js";

const BAD_CHAR = /[\\/:*?"<>|\x00-\x1f]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i;
const TOKEN = /\[([NECFD])\]/gi;
const TOKENS = [["N", "Nombre"], ["E", "Extensión"], ["C", "Contador"], ["F", "Carpeta"], ["D", "Fecha"]];
const CASES = [["keep", "Sin cambios"], ["lower", "minúsculas"], ["upper", "MAYÚSCULAS"], ["title", "Primera De Cada Palabra"]];
const ROW_H = 28; // la vista previa se pinta virtualizada: solo las filas que se ven
const OVERSCAN = 12;
const F_DIR = 1;

let D = null; // el diálogo abierto

const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lower = (s) => s.toLocaleLowerCase("es");
const pad = (n, digits) => (n < 0 ? "-" : "") + String(Math.abs(n)).padStart(digits, "0");
const ymd = (t) => {
  if (!t) return "";
  const d = new Date(t > 1e12 ? t : t * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function split(name, isDir) {
  const i = name.lastIndexOf(".");
  if (isDir || i <= 0) return { stem: name, ext: "" };
  return { stem: name.slice(0, i), ext: name.slice(i + 1) };
}

function titleCase(s) {
  return s.toLocaleLowerCase("es").replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase("es"));
}

function applyCase(s, mode) {
  if (mode === "lower") return s.toLocaleLowerCase("es");
  if (mode === "upper") return s.toLocaleUpperCase("es");
  if (mode === "title") return titleCase(s);
  return s;
}

/** Abre el diálogo para `paths` (rutas completas). onDone(done) recibe [[vieja, nueva], ...]. */
export function openBatchRename(paths, { onDone } = {}) {
  if (D) close();
  const items = [...new Set(paths)].map((path) => {
    const name = basename(path);
    return { path, name, dir: dirname(path), isDir: false, mtime: null, ...split(name, false) };
  });
  if (!items.length) return { close };

  const root = document.createElement("div");
  root.className = "br";
  root.innerHTML = html`<div class="br-sheet" role="dialog" aria-modal="true" aria-labelledby="br-title" tabindex="-1">
      <header class="br-head">
        <h2 id="br-title">Cambiar nombres</h2><span class="br-count">${plural(items.length, "elemento", "elementos")}</span>
        <span class="br-spacer"></span>
        <button class="btn sm ghost icon-only" data-br="cancel" title="Cancelar (Esc)" aria-label="Cancelar">${ic("x", 16)}</button>
      </header>
      <div class="br-form">
        <label class="br-lab" for="br-tpl">Plantilla</label>
        <div class="br-ctl">
          <input id="br-tpl" class="input mono" data-k="tpl" value="[N]" spellcheck="false" autocomplete="off" aria-describedby="br-tpl-help">
          <div class="br-tokens" role="group" aria-label="Insertar marcador">
            ${raw(TOKENS.map(([k, label]) => html`<button type="button" class="br-tok" data-tok="[${k}]" title="Insertar [${k}]"><b>[${k}]</b>${label}</button>`).join(""))}
          </div>
          <p class="br-help" id="br-tpl-help">La extensión se conserva salvo que la plantilla use <b>[E]</b>. <b>[D]</b> es la fecha de modificación.</p>
        </div>

        <span class="br-lab" id="br-cnt-l">Contador</span>
        <div class="br-ctl br-row" role="group" aria-labelledby="br-cnt-l">
          <label class="br-num">Inicio<input class="input mono" type="number" data-k="start" value="1" step="1"></label>
          <label class="br-num">Paso<input class="input mono" type="number" data-k="step" value="1" step="1"></label>
          <label class="br-num">Dígitos<input class="input mono" type="number" data-k="digits" value="3" min="1" max="10" step="1"></label>
          <span class="br-eg"></span>
        </div>

        <label class="br-lab" for="br-find">Buscar</label>
        <div class="br-ctl">
          <div class="br-row br-find">
            <input id="br-find" class="input mono" data-k="find" spellcheck="false" autocomplete="off" placeholder="Texto que buscar">
            <span class="br-arrow">${ic("arrow-right", 14)}</span>
            <input class="input mono" data-k="repl" spellcheck="false" autocomplete="off" placeholder="Reemplazar por" aria-label="Reemplazar por">
          </div>
          <div class="br-row br-checks">
            <label class="br-check"><input type="checkbox" class="check" data-k="regex">Expresión regular</label>
            <label class="br-check"><input type="checkbox" class="check" data-k="cs">Distinguir mayúsculas</label>
            <p class="br-rx" role="alert" hidden></p>
          </div>
        </div>

        <span class="br-lab" id="br-case-l">Mayúsculas</span>
        <div class="br-ctl">
          <div class="segmented br-case" role="group" aria-labelledby="br-case-l">
            ${raw(CASES.map(([k, label]) => html`<button type="button" data-case="${k}" aria-pressed="${k === "keep"}">${label}</button>`).join(""))}
          </div>
          <label class="br-check"><input type="checkbox" class="check" data-k="ext">Cambiar también la extensión</label>
        </div>
      </div>
      <div class="br-prev">
        <div class="br-thead" aria-hidden="true"><span>Nombre actual</span><span></span><span>Nombre nuevo</span><span></span></div>
        <div class="br-rows" role="list" aria-label="Vista previa"><div class="br-spacer"><div class="br-win"></div></div></div>
      </div>
      <footer class="br-foot">
        <span class="br-sum" aria-live="polite"></span>
        <p class="br-fail" role="alert" hidden></p>
        <span class="br-spacer"></span>
        <button class="btn" data-br="cancel">Cancelar</button>
        <button class="btn primary" data-br="apply" disabled>Cambiar nombres</button>
      </footer>
    </div>`;

  D = {
    root, items, onDone, busy: false, last: null, timer: 0, loaded: false,
    sheet: root.firstElementChild,
    opts: { case: "keep" },
    existing: new Map(), // carpeta (minúsculas) -> nombres (minúsculas) que ya hay y no se tocan
    focus: document.activeElement,
  };
  root.addEventListener("input", schedule);
  root.addEventListener("change", schedule);
  root.addEventListener("click", onClick);
  root.addEventListener("mousedown", onBackdrop);
  D.sheet.addEventListener("keydown", onKey);
  D.list = root.querySelector(".br-rows");
  D.list.addEventListener("scroll", paintRows, { passive: true });
  D.ro = new ResizeObserver(paintRows);
  D.ro.observe(D.list);
  window.addEventListener("keydown", onStrayKey, true);
  document.addEventListener("focusin", onFocusIn);
  document.body.append(root);

  const tpl = root.querySelector("#br-tpl");
  tpl.focus();
  tpl.setSelectionRange(tpl.value.length, tpl.value.length);
  compute();
  loadDirs(D);
  return { close };
}

function close() {
  if (!D) return;
  const d = D;
  D = null;
  clearTimeout(d.timer);
  d.root.removeEventListener("input", schedule);
  d.root.removeEventListener("change", schedule);
  d.root.removeEventListener("click", onClick);
  d.root.removeEventListener("mousedown", onBackdrop);
  d.sheet.removeEventListener("keydown", onKey);
  d.list.removeEventListener("scroll", paintRows);
  d.ro.disconnect();
  window.removeEventListener("keydown", onStrayKey, true);
  document.removeEventListener("focusin", onFocusIn);
  d.root.replaceChildren();
  d.root.remove();
  if (d.focus?.isConnected) d.focus.focus({ preventScroll: true });
}

/** Tipo (carpeta o archivo), fecha y nombres vecinos: un fs_list por carpeta. */
async function loadDirs(d) {
  const dirs = [...new Set(d.items.map((it) => it.dir))];
  await Promise.all(dirs.map(async (dir) => {
    let res = null;
    try { res = await api.fs_list(dir); } catch { res = null; }
    if (D !== d || !res?.ok) return;
    const byName = new Map((res.items ?? []).map((x) => [lower(x[0]), x]));
    const mine = new Set(d.items.filter((it) => it.dir === dir).map((it) => lower(it.name)));
    for (const it of d.items) {
      if (it.dir !== dir) continue;
      const x = byName.get(lower(it.name));
      if (!x) continue;
      it.isDir = Boolean(x[1] & F_DIR);
      it.mtime = x[3] || null;
      Object.assign(it, split(it.name, it.isDir));
    }
    d.existing.set(lower(dir), new Set([...byName.keys()].filter((n) => !mine.has(n))));
  }));
  if (D !== d) return;
  d.loaded = true; // también si alguna carpeta no se pudo leer: Python vuelve a comprobar los choques
  compute();
}

// Cálculo -----------------------------------------------------------------------------------------
function readOpts() {
  const v = (k) => D.root.querySelector(`[data-k="${k}"]`);
  const int = (k, def) => {
    const n = Number.parseInt(v(k).value, 10);
    return Number.isFinite(n) ? n : def;
  };
  return {
    tpl: v("tpl").value,
    start: int("start", 1),
    step: int("step", 1),
    digits: Math.max(1, Math.min(10, int("digits", 1))),
    find: v("find").value,
    repl: v("repl").value,
    regex: v("regex").checked,
    cs: v("cs").checked,
    ext: v("ext").checked,
    case: D.opts.case,
  };
}

function compute() {
  if (!D) return;
  const o = readOpts();
  let rx = null;
  let rxError = "";
  if (o.find) {
    try {
      // Sin la bandera u: con ella, escapes habituales como \- o \_ dan error.
      rx = new RegExp(o.regex ? o.find : escRx(o.find), o.cs ? "g" : "gi");
    } catch (e) {
      rxError = `Expresión regular no válida: ${String(e.message).replace(/^Invalid regular expression: /, "")}`;
    }
  }
  // En modo texto, el reemplazo es literal (un $ no es especial).
  const replace = (s) => (rx ? s.replace(rx, o.regex ? o.repl : () => o.repl) : s);
  const usesE = /\[E\]/i.test(o.tpl);
  const usesD = /\[D\]/i.test(o.tpl);

  const rows = D.items.map((it, i) => {
    const tokens = { N: it.stem, E: it.ext, C: pad(o.start + i * o.step, o.digits), F: basename(it.dir), D: ymd(it.mtime) };
    const out = o.tpl.replace(TOKEN, (_, k) => tokens[k.toUpperCase()]);
    let base = out;
    let ext = it.ext;
    let dot = Boolean(it.ext);
    if (usesE) {
      // La plantilla da el nombre entero: lo que va tras el último punto es la extensión.
      const j = out.lastIndexOf(".");
      dot = !it.isDir && j > 0;
      base = dot ? out.slice(0, j) : out;
      ext = dot ? out.slice(j + 1) : "";
    }
    let name;
    if (o.ext) name = applyCase(replace(dot ? `${base}.${ext}` : base), o.case);
    else {
      base = applyCase(replace(base), o.case);
      name = dot ? `${base}.${ext}` : base;
    }
    const same = name === it.name;
    // Lo que no cambia no se valida: un nombre raro que ya existe no debe bloquear a los demás.
    return { it, name, same, why: same ? "" : whyBad(name) || (usesD && D.loaded && !it.mtime ? "Sin fecha" : "") };
  });

  // Repetidos entre sí (Windows no distingue mayúsculas) y choques con lo que ya hay en la carpeta.
  const seen = new Map();
  for (const r of rows) {
    const key = `${lower(r.it.dir)}\\${lower(r.name)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const r of rows) {
    if (r.why) continue;
    if (seen.get(`${lower(r.it.dir)}\\${lower(r.name)}`) > 1) r.why = "Repetido";
    else if (!r.same && D.existing.get(lower(r.it.dir))?.has(lower(r.name))) r.why = "Ya existe";
  }
  const errors = rows.filter((r) => r.why).length;
  const changed = rows.filter((r) => !r.same).length;
  D.last = { rows, errors, changed, rxError, pairs: rows.filter((r) => !r.same).map((r) => [r.it.path, r.name]) };
  paint(o);
}

function whyBad(name) {
  if (!name) return "Vacío";
  const bad = name.match(BAD_CHAR);
  if (bad) return bad[0] < " " ? "Carácter de control" : `Lleva ${bad[0]}`;
  if (name.endsWith(".")) return "Acaba en punto";
  if (name.endsWith(" ")) return "Acaba en espacio";
  if (name === "." || name === "..") return "No válido";
  if (RESERVED.test(name)) return "Reservado por Windows";
  if (name.length > 255) return "Demasiado largo";
  return "";
}

function paint(o) {
  const { root, last } = D;
  const { rows, errors, changed, rxError } = last;
  paintRows();

  const rx = root.querySelector(".br-rx");
  rx.hidden = !rxError;
  rx.textContent = rxError;
  root.querySelector('[data-k="find"]').classList.toggle("bad", Boolean(rxError));

  const eg = [0, 1, 2].map((i) => pad(o.start + i * o.step, o.digits)).join(", ");
  root.querySelector(".br-eg").textContent = `${eg}…`;

  const same = rows.length - changed;
  const bits = [changed ? plural(changed, "cambia", "cambian") : "Ningún nombre cambia"];
  if (same && changed) bits.push(`${same.toLocaleString("es-ES")} sin cambios`);
  const sum = root.querySelector(".br-sum");
  sum.innerHTML = html`${bits.join(" · ")}${raw(errors ? html` · <b>${plural(errors, "error", "errores")}</b>` : "")}`;

  const btn = root.querySelector('[data-br="apply"]');
  // Hasta leer las carpetas no se sabe qué es carpeta (sin extensión) ni qué nombres ya existen.
  btn.disabled = D.busy || D.stale || !D.loaded || Boolean(errors) || Boolean(rxError) || !changed;
  btn.textContent = D.busy ? "Cambiando…" : !D.loaded ? "Leyendo la carpeta…" : changed ? `Cambiar ${plural(changed, "nombre", "nombres")}` : "Cambiar nombres";
  // Mientras Python trabaja no se puede cerrar: su resultado tiene que llegar al explorador.
  for (const b of root.querySelectorAll('[data-br="cancel"]')) b.disabled = D.busy;
}

/** Solo las filas visibles (más un margen): con miles de elementos, cada tecla sigue siendo inmediata. */
function paintRows() {
  if (!D?.last) return;
  const { rows } = D.last;
  const list = D.root.querySelector(".br-rows");
  const spacer = list.firstElementChild;
  const win = spacer.firstElementChild;
  spacer.style.height = `${rows.length * ROW_H}px`;
  const first = Math.max(0, Math.floor(list.scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW_H) + OVERSCAN);
  win.style.transform = `translateY(${first * ROW_H}px)`;
  win.innerHTML = rows.slice(first, last).map((r) => html`<div class="br-r${r.why ? " bad" : r.same ? " same" : ""}" role="listitem"><span class="old" title="${r.it.name}">${r.it.name}</span><span class="arr">→</span><span class="new" title="${r.name}">${r.name || "(vacío)"}</span><span class="why">${r.why}</span></div>`).join("");
}

function schedule(e) {
  if (!D) return;
  if (e?.target?.closest?.("[data-k]")) D.root.querySelector(".br-fail").hidden = true;
  clearTimeout(D.timer);
  D.timer = setTimeout(compute, 0); // junta las teclas de una ráfaga en un solo cálculo
}

// Aplicar -----------------------------------------------------------------------------------------
async function apply() {
  if (!D || D.busy || D.stale || !D.loaded) return;
  compute();
  const { errors, changed, rxError, pairs } = D.last;
  if (errors || rxError || !changed) return;
  const d = D;
  d.busy = true;
  paint(readOpts());
  let res;
  try {
    res = await api.fs_rename_many(pairs);
  } catch (e) {
    res = { ok: false, error: e?.message || String(e) };
  }
  if (D !== d) return;
  d.busy = false;
  if (res?.ok) {
    const cb = d.onDone;
    close();
    cb?.(res.done ?? []);
    return;
  }
  const fail = d.root.querySelector(".br-fail");
  fail.hidden = false;
  fail.textContent = res?.error || "No se han podido cambiar los nombres. No se ha tocado nada.";
  // Si Python no pudo deshacerlo todo, algunos nombres sí cambiaron: el explorador tiene que saberlo
  // y este diálogo ya no vale (sus rutas son las de antes).
  const partial = Array.isArray(res?.done) && res.done.length ? res.done : null;
  if (partial) {
    d.stale = true;
    fail.textContent += ` Han quedado cambiados: ${partial.map(([a, b]) => `${basename(a)} → ${basename(b)}`).join(", ")}.`;
    try { d.onDone?.(partial); } catch (e) { console.error(e); }
  }
  paint(readOpts());
  // El botón se desactivó mientras tanto y el foco se fue al documento: vuelve al diálogo.
  const btn = d.root.querySelector('[data-br="apply"]');
  (btn.disabled ? d.root.querySelector("#br-tpl") : btn).focus();
}

// Eventos -----------------------------------------------------------------------------------------
function onClick(e) {
  if (!D) return;
  const tok = e.target.closest("[data-tok]");
  if (tok) {
    const input = D.root.querySelector("#br-tpl");
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? input.value.length;
    input.focus();
    input.setRangeText(tok.dataset.tok, a, b, "end");
    return schedule();
  }
  const cs = e.target.closest("[data-case]");
  if (cs) {
    D.opts.case = cs.dataset.case;
    for (const b of D.root.querySelectorAll("[data-case]")) b.setAttribute("aria-pressed", String(b === cs));
    return schedule();
  }
  const act = e.target.closest("[data-br]");
  if (act?.dataset.br === "cancel") return D.busy ? undefined : close();
  if (act?.dataset.br === "apply") return apply();
}

function onBackdrop(e) {
  // Clic fuera de la hoja: no se cierra (se perdería lo escrito) ni se pierde el foco.
  if (e.target === D?.root) e.preventDefault();
}

function focusables() {
  return [...D.sheet.querySelectorAll("button, input, select, textarea, [tabindex]:not([tabindex='-1'])")]
    .filter((el) => !el.disabled && !el.hidden && el.offsetParent !== null);
}

function onKey(e) {
  if (!D) return;
  // Nada de lo que se teclea aquí llega a los atajos de la app (Supr, Ctrl+1…).
  e.stopPropagation();
  if (e.key === "Escape") {
    e.preventDefault();
    if (!D.busy) close();
    return;
  }
  if (e.key === "Enter" && !e.altKey && !e.shiftKey && (e.ctrlKey || !e.target.closest("button"))) {
    e.preventDefault();
    return apply();
  }
  if (e.key === "Tab") {
    const list = focusables();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i < 0 || i === list.length - 1 ? 0 : i + 1);
    e.preventDefault();
    list[next].focus();
    return;
  }
  // Flechas en los botones de mayúsculas: se mueven como un grupo de opciones.
  const seg = e.target.closest("[data-case]");
  if (seg && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const all = [...D.root.querySelectorAll("[data-case]")];
    const i = (all.indexOf(seg) + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length;
    e.preventDefault();
    all[i].focus();
    all[i].click();
  }
}

/** Teclas con el foco fuera de la hoja (p. ej. tras un clic en el fondo): no se escapan a la app. */
function onStrayKey(e) {
  if (!D || D.sheet.contains(e.target)) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if (e.key === "Escape" && !D.busy) return close();
  D.root.querySelector("#br-tpl").focus();
}

function onFocusIn(e) {
  if (D && !D.sheet.contains(e.target)) D.root.querySelector("#br-tpl").focus();
}
