import { icon } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** Plantillas HTML con escape automático: html`<b>${nombre}</b>`. Usa raw() para HTML ya seguro. */
export function html(strings, ...values) {
  return strings.reduce((out, s, i) => {
    if (i === 0) return s;
    const v = values[i - 1];
    const text = v?.__raw ?? (Array.isArray(v) ? v.map((x) => x?.__raw ?? esc(x)).join("") : esc(v));
    return out + text + s;
  }, "");
}
export const raw = (s) => ({ __raw: String(s ?? "") });
export const ic = (name, size) => raw(icon(name, size));

/** Pone en `el` el HTML `markup` cambiando solo lo que difiere (atributos, textos), sin sustituir los nodos que
 *  siguen ahí. Para lo que se repinta varias veces por segundo (las pestañas de Convertir con el porcentaje):
 *  con innerHTML, el botón bajo el ratón se sustituía, perdía el :hover (parpadeo) y un clic cuyo botón
 *  cambiaba entre pulsar y soltar no llegaba a ningún sitio. */
export function morph(el, markup) {
  const t = document.createElement("template");
  t.innerHTML = markup;
  morphChildren(el, t.content);
}

function morphChildren(cur, next) {
  const want = [...next.childNodes];
  let have = [...cur.childNodes];
  for (let i = 0; i < want.length; i++) {
    const a = have[i];
    const b = want[i];
    if (!a) cur.append(b);
    else if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) a.replaceWith(b);
    else if (a.nodeType === 3 || a.nodeType === 8) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; }
    else if (a.nodeType === 1) {
      // Un «title» del HTML nuevo ya está en la página como data-tip (lo cambia tips.js): se compara con ese.
      if (b.hasAttribute("title")) {
        const tip = b.getAttribute("title");
        b.removeAttribute("title");
        if (tip) b.dataset.tip = tip;
        if (tip && !b.hasAttribute("aria-label") && a.hasAttribute("aria-label") && !b.textContent.trim()) b.setAttribute("aria-label", a.getAttribute("aria-label"));
      }
      for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
      for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
      if (a.innerHTML !== b.innerHTML) morphChildren(a, b);
    }
  }
  have = [...cur.childNodes];
  for (let i = want.length; i < have.length; i++) have[i].remove();
}

/** Brazo del tocadiscos (va dentro de `.platter`, junto al `.disc`). En unidades del disco (100 = diámetro):
 *  el eje queda en (0, 0) y la aguja a unos 78 por debajo; el CSS lo gira sobre el eje. */
export const tonearm = () => raw(`<span class="arm" aria-hidden="true"><svg viewBox="-12 -14 24 96">
  <rect class="a-weight" x="-3.6" y="-13" width="7.2" height="7" rx="1.6"/>
  <circle class="a-base" r="6.2"/><circle class="a-hub" r="2.2"/>
  <path class="a-rod" d="M0 0V63L-2.6 70.5"/>
  <rect class="a-head" x="-6.2" y="69.5" width="6" height="9" rx="1.2" transform="rotate(18 -3.2 74)"/>
</svg></span>`);

export function fmtSize(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString("es-ES", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

export function fmtDuration(seconds) {
  if (!seconds && seconds !== 0) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export function fmtTime(epoch) {
  const d = new Date(epoch * 1000);
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

export const plural = (n, one, many) => `${n.toLocaleString("es-ES")} ${n === 1 ? one : many}`;

export const basename = (p) => String(p).split(/[\\/]/).pop();
export const dirname = (p) => String(p).replace(/[\\/][^\\/]*$/, "");

/** Sustituye los <span data-icon="nombre"> por su SVG. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]")) {
    el.outerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16);
  }
}

/** Ejecuta tareas asíncronas con un máximo de `limit` a la vez. */
export function limiter(limit) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= limit || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

/** Etiqueta de formato: la firma de la interfaz. */
export function tagHTML(from, to, state = "idle", progress = 0) {
  const p = state === "done" ? 1 : Math.max(0, Math.min(1, progress || 0));
  const arrow = to ? html`${ic("arrow-right", 12)}<span>${to}</span>` : "";
  return html`<span class="tag" data-state="${state}" style="--p:${p}"><span class="tag-fill"></span><span class="tag-text"><span class="from">${from}</span>${raw(arrow)}</span></span>`;
}

let toastId = 0;
export function toast(message, { action, onAction, error = false, timeout = 6000 } = {}) {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = `toast${error ? " err" : ""}`;
  el.dataset.id = String(++toastId);
  el.innerHTML = html`<p>${message}</p>${action ? raw(html`<button class="btn sm">${action}</button>`) : ""}<button class="btn sm ghost icon-only" aria-label="Cerrar">${ic("x", 14)}</button>`;
  const close = () => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 220);
  };
  el.querySelector(".ghost").onclick = close;
  if (action) el.querySelector(".btn:not(.ghost)").onclick = () => { onAction?.(); close(); };
  box.append(el);
  while (box.children.length > 3) box.firstElementChild.remove();
  if (timeout) setTimeout(close, timeout);
  return close;
}
