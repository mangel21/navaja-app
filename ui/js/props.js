// Propiedades con la estética de Navaja (Alt+Intro en el explorador), en vez de la ventana de Windows. Lo que
// solo tiene Windows (seguridad, versiones anteriores) sigue a un clic: «Más en Windows».
import { api } from "./api.js";
import { basename, fmtDuration, fmtSize, html, ic, raw, toast } from "./util.js";

const dateFmt = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const nf = new Intl.NumberFormat("es-ES");
const when = (t) => (t ? dateFmt.format(new Date(t * 1000)) : "");
const bytes = (n) => `${fmtSize(n)}${n >= 1024 ? ` (${nf.format(n)} bytes)` : ""}`;

let root = null;
let back = null;
let seq = 0;

export function closeProps() {
  if (!root) return;
  root.remove();
  root = null;
  seq++;
  back?.focus?.({ preventScroll: true });
}

/** Pregunta con la estética de Navaja (en vez de confirm() o la de Windows). Resuelve true o false. */
export function confirmBox({ title, text = "", ok = "Aceptar", cancel = "Cancelar" }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const box = document.createElement("div");
    box.className = "pp";
    box.innerHTML = html`<div class="pp-sheet pp-ask" role="alertdialog" aria-modal="true" aria-label="${title}" tabindex="-1">
        <div class="pp-body"><h2 class="pp-q">${title}</h2>${raw(text ? html`<p class="pp-qt">${text}</p>` : "")}</div>
        <footer class="pp-foot"><span class="pp-spacer"></span><button class="btn sm ghost" data-ask="no">${cancel}</button><button class="btn sm danger" data-ask="yes">${ok}</button></footer>
      </div>`;
    const done = (v) => {
      box.remove();
      prev?.focus?.({ preventScroll: true });
      resolve(v);
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ask]");
      if (b) done(b.dataset.ask === "yes");
    });
    box.addEventListener("pointerdown", (e) => { if (e.target === box) done(false); });
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") done(false);
      else if (e.key === "Enter" && !e.target.closest("[data-ask='no']")) done(true);
    });
    document.body.append(box);
    box.querySelector('[data-ask="no"]').focus(); // lo seguro, por defecto
  });
}

/** paths: uno o varios. kindLabel: el tipo como lo dice el explorador («Vídeo», «Carpeta»…). */
export async function openProps(paths, { kindLabel = "", onChange } = {}) {
  closeProps();
  if (!paths?.length) return;
  back = document.activeElement;
  const mine = ++seq;
  root = document.createElement("div");
  root.className = "pp";
  root.innerHTML = html`<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="Propiedades" tabindex="-1">
      <header class="pp-head"><span class="pp-ico">${ic(paths.length > 1 ? "files" : "info", 17)}</span>
        <h2>${paths.length > 1 ? `${nf.format(paths.length)} elementos` : basename(paths[0].replace(/\\$/, "")) || paths[0]}</h2>
        <span class="pp-spacer"></span>
        <button class="btn sm ghost icon-only" data-pp="close" aria-label="Cerrar">${ic("x", 16)}</button></header>
      <div class="pp-body"><p class="pp-wait">Leyendo…</p></div>
      <footer class="pp-foot">${raw(paths.length === 1 ? html`<button class="btn ghost sm" data-pp="windows">${ic("app-window", 14)}Más en Windows</button>` : "")}
        <span class="pp-spacer"></span><button class="btn sm" data-pp="close">Cerrar</button></footer>
    </div>`;
  document.body.append(root);
  const sheet = root.firstElementChild;
  sheet.focus();
  root.addEventListener("pointerdown", (e) => { if (e.target === root) closeProps(); });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeProps(); }
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-pp]");
    if (!b) return;
    if (b.dataset.pp === "close") return closeProps();
    if (b.dataset.pp === "windows") return api.fs_props(paths[0]);
  });
  root.addEventListener("change", async (e) => {
    const box = e.target.closest("[data-attr]");
    if (!box) return;
    const res = await api.fs_set_attrs(paths[0], box.dataset.attr === "readonly" ? box.checked : null, box.dataset.attr === "hidden" ? box.checked : null);
    if (!res.ok) {
      box.checked = !box.checked;
      toast(res.error, { error: true });
    } else onChange?.();
  });
  const body = sheet.querySelector(".pp-body");
  if (paths.length > 1) return many(paths, body, mine);
  const d = await api.fs_details(paths[0]);
  if (mine !== seq) return;
  if (!d?.ok) return void (body.innerHTML = html`<p class="pp-wait">${d?.error || "No se puede leer."}</p>`);
  const rows = [
    ["Tipo", kindLabel || (d.dir ? "Carpeta" : "Archivo")],
    ["Ubicación", raw(html`<span class="mono">${d.path.replace(/[\\/][^\\/]*$/, "") || d.path}</span>`)],
    d.dir ? ["Contenido", raw('<span class="pp-dirsize">Calculando…</span>')] : ["Tamaño", bytes(d.size)],
    !d.dir && d.on_disk != null && d.on_disk !== d.size ? ["En disco", bytes(d.on_disk)] : null,
    d.opens_with ? ["Se abre con", d.opens_with] : null,
  ];
  const m = d.media ?? {};
  const media = [
    m.width ? ["Medidas", `${nf.format(m.width)} × ${nf.format(m.height)} px${m.frames > 1 ? ` · ${m.frames} fotogramas` : ""}`] : null,
    m.duration ? ["Duración", fmtDuration(m.duration)] : null,
    m.fps ? ["Fotogramas", `${String(m.fps).replace(".", ",")} por segundo`] : null,
    m.codec ? ["Códec", [m.codec, m.hdr].filter(Boolean).join(" · ")] : null,
    m.bitrate ? ["Calidad", `${nf.format(Math.round(m.bitrate / 1000))} kbps${m.sample_rate ? ` · ${(m.sample_rate / 1000).toLocaleString("es-ES")} kHz` : ""}`] : null,
    m.title || m.artist ? ["Pista", [m.title, m.artist, m.album, m.year].filter(Boolean).join(" · ")] : null,
    m.camera ? ["Cámara", m.camera] : null,
    m.date ? ["Tomado", m.date] : null,
  ];
  const dates = [["Creado", when(d.created)], ["Modificado", when(d.modified)], ["Último acceso", when(d.accessed)]];
  const dl = (list) => html`<dl class="pp-dl">${raw(list.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`).join(""))}</dl>`;
  body.innerHTML = html`${raw(dl(rows))}
    ${raw(media.some(Boolean) ? html`<h3>${d.cloud ? "" : "Contenido"}</h3>${raw(dl(media))}` : d.cloud ? html`<p class="pp-note">${ic("cloud", 13)}Solo en la nube: los datos del contenido se ven al descargarlo.</p>` : "")}
    <h3>Fechas</h3>${raw(dl(dates))}
    <h3>Atributos</h3>
    <div class="pp-attrs">
      <label class="switch"><span>Solo lectura</span><input type="checkbox" data-attr="readonly" ${raw(d.readonly ? "checked" : "")}></label>
      <label class="switch"><span>Oculto</span><input type="checkbox" data-attr="hidden" ${raw(d.hidden ? "checked" : "")}></label>
    </div>`;
  if (d.dir) {
    const r = await api.fs_size(d.path, 30);
    if (mine !== seq) return;
    const el = body.querySelector(".pp-dirsize");
    if (el) el.textContent = `${bytes(r.size)} · ${nf.format(r.files)} ${r.files === 1 ? "archivo" : "archivos"} · ${nf.format(r.dirs)} ${r.dirs === 1 ? "carpeta" : "carpetas"}${r.partial ? " (parcial)" : ""}`;
  }
}

async function many(paths, body, mine) {
  const draw = (r) => {
    body.innerHTML = html`<dl class="pp-dl">
      <div><dt>Elementos</dt><dd>${nf.format(paths.length)}</dd></div>
      <div><dt>Contenido</dt><dd>${r ? `${bytes(r.size)} · ${nf.format(r.files)} ${r.files === 1 ? "archivo" : "archivos"}${r.dirs ? ` · ${nf.format(r.dirs)} ${r.dirs === 1 ? "carpeta" : "carpetas"}` : ""}${r.partial ? " (parcial)" : ""}` : "Calculando…"}</dd></div>
      <div><dt>Ubicación</dt><dd class="mono">${paths[0].replace(/[\\/][^\\/]*$/, "")}</dd></div></dl>`;
  };
  draw(null);
  const r = await api.fs_total(paths);
  if (mine === seq) draw(r);
}
