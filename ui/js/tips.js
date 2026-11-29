// Ayudas al pasar el ratón. El recuadro blanco de Windows (el «title» nativo) no sale nunca: cada «title»
// que aparece en la página se pasa a data-tip en cuanto se inserta, y si el elemento no tiene texto propio
// (un botón con solo un icono) se queda como aria-label para los lectores de pantalla. Si el usuario las
// activa en Ajustes, data-tip se enseña en un globo con la estética de Navaja; por defecto, nada.
const DELAY = 600;

let enabled = false;
let tipEl = null;
let timer = 0;
let over = null;

function strip(el) {
  const text = el.getAttribute("title");
  if (text == null) return;
  el.removeAttribute("title"); // dispara otra mutación, que ya no encuentra «title»
  if (!text) return;
  el.dataset.tip = text;
  if (!el.hasAttribute("aria-label") && !el.textContent.trim()) el.setAttribute("aria-label", text);
  if (over === el && tipEl && !tipEl.hidden) tipEl.textContent = text;
}

function sweep(node) {
  if (node.nodeType !== 1) return;
  if (node.hasAttribute("title")) strip(node);
  if (node.firstElementChild) for (const el of node.querySelectorAll("[title]")) strip(el);
}

export function initTips(on = false) {
  enabled = Boolean(on);
  sweep(document.documentElement);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "attributes") strip(m.target);
      else for (const n of m.addedNodes) sweep(n);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
  document.addEventListener("pointerover", onOver, true);
  for (const ev of ["pointerdown", "keydown", "wheel", "blur"]) window.addEventListener(ev, hide, true);
  document.addEventListener("scroll", hide, true);
}

export function setTipsEnabled(on) {
  enabled = Boolean(on);
  if (!enabled) hide();
}

function onOver(e) {
  if (!enabled || e.pointerType === "touch") return;
  const el = e.target.closest?.("[data-tip]");
  if (el === over) return;
  hide();
  over = el;
  if (!el) return;
  timer = setTimeout(() => show(el), DELAY);
}

function show(el) {
  if (!el.isConnected || over !== el || !el.matches(":hover")) return;
  if (!tipEl) {
    tipEl = document.createElement("div");
    tipEl.className = "tip";
    tipEl.setAttribute("role", "tooltip");
    document.body.append(tipEl);
  }
  tipEl.textContent = el.dataset.tip;
  tipEl.hidden = false;
  tipEl.style.left = "0px";
  tipEl.style.top = "0px";
  const r = el.getBoundingClientRect();
  const w = tipEl.offsetWidth;
  const h = tipEl.offsetHeight;
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const x = Math.round(Math.max(6, Math.min(vw - w - 6, r.left + r.width / 2 - w / 2)));
  let y = Math.round(r.bottom + 8);
  if (y + h > vh - 6) y = Math.round(r.top - h - 8);
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${Math.max(6, y)}px`;
  tipEl.classList.remove("on");
  void tipEl.offsetWidth;
  tipEl.classList.add("on");
}

function hide() {
  clearTimeout(timer);
  timer = 0;
  over = null;
  if (tipEl) {
    tipEl.hidden = true;
    tipEl.classList.remove("on");
  }
}
