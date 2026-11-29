// Paletas del explorador: «Ir a carpeta» (Ctrl+P, como el GoTo de File Pilot) y la chuleta de atajos (F1).
// Se pintan dentro de la vista Archivos y no saben nada de ella: reciben candidatos y devuelven la elección.
import { $, html, ic, raw } from "./util.js";

const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Puntuación de `q` (ya plegada, sin espacios) como subsecuencia de `text`. -1 si no casa.
 *  Premia letras seguidas y comienzos de palabra, para que «prfi» encuentre «Program Files». */
function score(q, text) {
  const s = fold(text);
  let pos = 0, total = 0, run = 0;
  for (const ch of q) {
    const i = s.indexOf(ch, pos);
    if (i < 0) return -1;
    const start = i === 0 || /[\s\\/_\-.()]/.test(s[i - 1]);
    run = i === pos ? run + 1 : 0;
    total += 1 + run * 2 + (start ? 3 : 0) - Math.min(3, (i - pos) * 0.1);
    pos = i + 1;
  }
  return total;
}

/** Cada término (separado por espacios) debe casar con el nombre o con la ruta; el nombre pesa más. */
function rank(query, item) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return item.weight;
  let total = 0;
  for (const term of terms) {
    const a = score(term, item.name);
    const b = score(term, item.path);
    if (a < 0 && b < 0) return -1;
    total += Math.max(a * 1.6, b);
  }
  return total + item.weight * 0.4;
}

let closer = null;

export function closePalette() {
  closer?.();
}

export const paletteOpen = () => Boolean(closer);

/** items: [{ path, name, hint, icon, weight }]. resolve(text) → candidato extra para rutas escritas a mano. */
export function openGoto(host, { items, resolve, onPick }) {
  closePalette();
  const box = document.createElement("div");
  box.className = "fx-pal";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Ir a una carpeta");
  box.innerHTML = html`<div class="pal-in">${ic("folder-search", 16)}<input type="text" spellcheck="false" placeholder="Ir a una carpeta: escribe parte del nombre o una ruta" aria-label="Carpeta"></div><div class="pal-list" role="listbox"></div><div class="pal-foot"><span><kbd>Intro</kbd> abrir</span><span><kbd>Ctrl+Intro</kbd> en pestaña nueva</span><span><kbd>Esc</kbd> cerrar</span></div>`;
  host.append(box);
  const input = $("input", box);
  const list = $(".pal-list", box);
  let shown = [];
  let at = 0;
  let extra = null;
  let seq = 0;

  const paint = () => {
    list.innerHTML = shown.length ? shown.map((it, i) => html`<button class="pal-row${raw(i === at ? " on" : "")}" data-i="${i}" role="option" aria-selected="${i === at}">${ic(it.icon || "folder", 16)}<span class="pal-name">${it.name}</span><span class="pal-path">${it.hint ?? it.path}</span></button>`).join("")
      : '<div class="pal-none">Ninguna carpeta coincide.</div>';
    list.querySelector(".pal-row.on")?.scrollIntoView({ block: "nearest" });
  };
  const update = () => {
    const q = input.value.trim();
    extra = null;
    const scored = [];
    for (const it of items) {
      const r = rank(q, it);
      if (r >= 0) scored.push([r, it]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    shown = scored.slice(0, 60).map(([, it]) => it);
    at = 0;
    paint();
    // Algo que parece una ruta (C:\…, \\servidor, %VARIABLE%, ~): se comprueba y sale el primero.
    const mine = ++seq;
    if (/^([A-Za-z]:|\\\\|%|~)/.test(q) && resolve) {
      resolve(q).then((cand) => {
        if (mine !== seq) return;
        extra = cand;
        if (cand) {
          shown = [cand].concat(shown.filter((it) => it.path !== cand.path));
          at = 0;
          paint();
        }
      });
    }
  };
  const pick = (i, newTab) => {
    const it = shown[i];
    if (!it) return;
    close();
    onPick(it, newTab);
  };
  const close = () => {
    if (!closer) return;
    closer = null;
    document.removeEventListener("pointerdown", outside, true);
    box.remove();
  };
  const outside = (e) => { if (!box.contains(e.target)) close(); };
  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) at = (at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
      paint();
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      at = Math.max(0, Math.min(shown.length - 1, at + (e.key === "PageDown" ? 8 : -8)));
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(at, e.ctrlKey || e.metaKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      host.querySelector(".fx-list")?.focus({ preventScroll: true });
    }
    e.stopPropagation();
  });
  list.addEventListener("click", (e) => {
    const row = e.target.closest(".pal-row");
    if (row) pick(Number(row.dataset.i), e.ctrlKey || e.metaKey);
  });
  list.addEventListener("auxclick", (e) => {
    const row = e.target.closest(".pal-row");
    if (row && e.button === 1) pick(Number(row.dataset.i), true);
  });
  closer = close;
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  update();
  input.focus();
}

/** groups: [[título, [[teclas, qué hace], …]], …] */
export function openHelp(host, groups) {
  closePalette();
  const box = document.createElement("div");
  box.className = "fx-pal fx-help";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Atajos del explorador");
  box.tabIndex = -1;
  box.innerHTML = html`<div class="help-head"><h2>Atajos del explorador</h2><button class="fb sm" data-close aria-label="Cerrar">${ic("x", 14)}</button></div>
    <div class="help-cols">${raw(groups.map(([title, rows]) => html`<section><h3>${title}</h3><dl>${raw(rows.map(([k, what]) => html`<dt>${raw(k.split(" / ").map((x) => html`<kbd>${x}</kbd>`).join('<span class="or">o</span>'))}</dt><dd>${what}</dd>`).join(""))}</dl></section>`).join(""))}</div>`;
  host.append(box);
  const close = () => {
    if (!closer) return;
    closer = null;
    document.removeEventListener("pointerdown", outside, true);
    box.remove();
    host.querySelector(".fx-list")?.focus({ preventScroll: true });
  };
  const outside = (e) => { if (!box.contains(e.target)) close(); };
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "F1") {
      e.preventDefault();
      close();
    }
    e.stopPropagation();
  });
  box.querySelector("[data-close]").addEventListener("click", close);
  closer = close;
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
  box.focus();
}
