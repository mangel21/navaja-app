import { t } from "./i18n.js";
// Visual de una tanda de conversión: vistas previas de algunos archivos salen de las
// ramas de la izquierda, cruzan por la barra central y llegan a las ramas de la derecha
// con su nuevo formato. El viaje es un bucle decorativo; la barra sí es el progreso real.
import { createReadout } from "./bigpct.js";
import { esc } from "./util.js";

const W = 1000;
const H = 260;
const MID = H / 2;
const CARD = 64;
const HALF = CARD / 2;
const SLOTS = [MID - 84, MID, MID + 84];
const LX = 78; // centro de las tarjetas de la izquierda
const RX = W - LX;
const JL = 262; // donde las ramas se juntan con la barra
const JR = W - JL;
const TRIP = 2300; // ms de un viaje completo
const EVERY = 1150; // ms entre salidas
const NS = "http://www.w3.org/2000/svg";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function branch(x0, y, x1) {
  const mx = (x0 + x1) / 2;
  return `M${x0} ${y} C${mx} ${y} ${mx} ${MID} ${x1} ${MID}`;
}

function route(from, to) {
  const yl = SLOTS[from];
  const yr = SLOTS[to];
  const a = LX + HALF + 8;
  const b = RX - HALF - 8;
  return `M${LX} ${yl} L${a} ${yl} C${(a + JL) / 2} ${yl} ${(a + JL) / 2} ${MID} ${JL} ${MID} L${JR} ${MID} C${(JR + b) / 2} ${MID} ${(JR + b) / 2} ${yr} ${b} ${yr} L${RX} ${yr}`;
}

function chip(text, filled) {
  if (!text) return "";
  const label = String(text).toUpperCase().slice(0, 5);
  const w = label.length * 7 + 12;
  return `<g class="fl-chip${filled ? " in" : ""}" transform="translate(${HALF + 6 - w} ${HALF - 8})"><rect width="${w}" height="16" rx="3"/><text x="${w / 2}" y="11.5">${esc(label)}</text></g>`;
}

/** Tarjeta centrada en (0, 0): miniatura, o el código del formato si no hay. */
function card(p, side, clip) {
  if (!p) return `<rect class="fl-empty" x="${-HALF}" y="${-HALF}" width="${CARD}" height="${CARD}" rx="5"/>`;
  const fit = p.contain ? "xMidYMid meet" : "xMidYMid slice";
  const pad = p.contain ? 6 : 0;
  const body = p.url
    ? `<image href="${esc(p.url)}" x="${-HALF + pad}" y="${-HALF + pad}" width="${CARD - pad * 2}" height="${CARD - pad * 2}" preserveAspectRatio="${fit}" clip-path="url(#${clip})"/>`
    : `<text class="fl-ext" y="5">${esc(String(p.from || "").toUpperCase().slice(0, 5))}</text>`;
  return `<rect class="fl-card" x="${-HALF}" y="${-HALF}" width="${CARD}" height="${CARD}" rx="5"/>${body}<rect class="fl-edge" x="${-HALF}" y="${-HALF}" width="${CARD}" height="${CARD}" rx="5"/>${side === "out" ? chip(p.to, true) : chip(p.from, false)}`;
}

let flowId = 0;

/**
 * Monta el visual en `el` para la tanda `batch` ({ previews: [{url, contain, from, to}], flow? }).
 * Devuelve { update({fraction, status}), destroy() }; status: queued · running · done · stopped. El estado de las ramas se guarda en
 * batch.flow para que no se vacíen al cambiar de pestaña.
 */
export function createFlow(el, batch, { pctStyle = "paneles", layout = "ramas", sweep = "glow" } = {}) {
  // Con número: en vez de la barra fina (que cruzaba las cifras), un panel opaco del alto del número que se va
  // llenando de izquierda a derecha y enciende las cifras a su paso. Las miniaturas viajan por detrás del panel:
  // entran por un lado y salen por el otro ya convertidas, como una caja que las transforma a escondidas.
  // «limpio»: sin ramas ni tarjetas, solo el panel.
  const banded = pctStyle !== "ninguno";
  const clean = banded && layout === "limpio";
  const band = clean ? { x: 140, w: W - 280, y: MID - 82, h: 164, num: 122 } : { x: JL, w: JR - JL, y: MID - 54, h: 108, num: 80 };
  const id = `fl${++flowId}`;
  const mem = (batch.flow ??= { next: 0, left: [null, null, null], right: [null, null, null], from: 0, to: 0 });
  const pool = () => batch.previews.filter(Boolean);
  const slotsUsed = Math.min(3, Math.max(1, batch.previews.length));
  const order = slotsUsed === 1 ? [1] : slotsUsed === 2 ? [0, 2] : [0, 1, 2];

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t("conversion.progress")}" data-banded="${banded}" data-clean="${clean}" data-sweep="${sweep}">
      <defs>
        <filter id="${id}-glow" x="-20%" y="-400%" width="140%" height="900%"><feGaussianBlur stdDeviation="5"/></filter>
        <filter id="${id}-halo" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>
        <clipPath id="${id}-clip" clipPathUnits="objectBoundingBox"><rect width="1" height="1" rx="0.08"/></clipPath>
        <clipPath id="${id}-sweep"><rect class="fl-sweep-clip" x="${band.x}" y="${band.y}" width="0" height="${band.h}"/></clipPath>
      </defs>
      <g class="fl-branches">
        ${order.map((i) => `<path d="${branch(LX + HALF + 8, SLOTS[i], JL)}"/><path d="${branch(RX - HALF - 8, SLOTS[i], JR)}"/>`).join("")}
      </g>
      ${banded ? `<g class="fl-travel"></g>
      <rect class="fl-box" x="${band.x}" y="${band.y}" width="${band.w}" height="${band.h}" rx="10"/>
      <rect class="fl-band" x="${band.x}" y="${band.y}" width="${band.w}" height="${band.h}" rx="10"/>
      <g clip-path="url(#${id}-sweep)"><rect class="fl-sweep" x="${band.x}" y="${band.y}" width="${band.w}" height="${band.h}" rx="10"/></g>` : ""}
      <g class="fl-pct" aria-hidden="true"></g>
      <g class="fl-pct fl-pct-lit" aria-hidden="true" clip-path="url(#${id}-sweep)"></g>
      ${banded ? `<rect class="fl-front" x="${band.x}" y="${band.y + 8}" width="2" height="${band.h - 16}" rx="1"/>` : ""}
      <rect class="fl-track" x="${JL}" y="${MID - 2}" width="${JR - JL}" height="4" rx="2"/>
      <rect class="fl-glow" x="${JL}" y="${MID - 3}" width="0" height="6" rx="3" filter="url(#${id}-glow)"/>
      <rect class="fl-fill" x="${JL}" y="${MID - 2}" width="0" height="4" rx="2"/>
      <circle class="fl-head" cx="${JL}" cy="${MID}" r="4"/>
      <circle class="fl-node" cx="${JL}" cy="${MID}" r="3.5"/>
      <circle class="fl-node" cx="${JR}" cy="${MID}" r="3.5"/>
      <g class="fl-slots-in">${order.map((i) => `<g class="fl-slot" data-in="${i}" transform="translate(${LX} ${SLOTS[i]})"></g>`).join("")}</g>
      <g class="fl-slots-out">${order.map((i) => `<g class="fl-slot" data-out="${i}" transform="translate(${RX} ${SLOTS[i]})"></g>`).join("")}</g>
      ${banded ? "" : `<g class="fl-travel"></g>`}
    </svg>`;

  const svg = el.querySelector("svg");
  const glow = svg.querySelector(".fl-glow");
  const fill = svg.querySelector(".fl-fill");
  const head = svg.querySelector(".fl-head");
  const travel = svg.querySelector(".fl-travel");
  // El porcentaje en grande (sigue al relleno animado, con dos decimales): una copia apagada y otra encendida
  // que solo se ve donde ya ha pasado la banda.
  const [pctBase, pctLit] = svg.querySelectorAll(".fl-pct");
  const geo = { style: pctStyle, cx: band.x + band.w / 2, cy: MID, height: band.num, maxWidth: band.w - 36 };
  const readBase = createReadout(pctBase, geo);
  const readLit = createReadout(pctLit, geo);
  const readout = (v) => { readBase(v); readLit(v); };
  const sweepClip = svg.querySelector(".fl-sweep-clip");
  const front = svg.querySelector(".fl-front");
  readout(0);
  const slotIn = (i) => svg.querySelector(`[data-in="${i}"]`);
  const slotOut = (i) => svg.querySelector(`[data-out="${i}"]`);

  const take = () => {
    const list = pool();
    if (!list.length) return null;
    const p = list[mem.next % list.length];
    mem.next = (mem.next + 1) % list.length;
    return p;
  };
  const paint = (g, p, side, pop = false) => {
    g.innerHTML = `<g class="fl-inner${pop ? " pop" : ""}">${card(p, side, `${id}-clip`)}</g>`;
  };

  for (const i of order) {
    mem.left[i] ??= take();
    paint(slotIn(i), mem.left[i], "in");
    paint(slotOut(i), mem.right[i], "out");
  }

  let target = 0;
  let shown = 0;
  let status = "queued";
  let raf = 0;
  let lastStart = -Infinity;
  const trips = [];

  function launch(now) {
    const from = order[mem.from++ % order.length];
    const to = order[mem.to++ % order.length];
    const p = mem.left[from];
    if (!p) return;
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", route(from, to));
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "fl-traveller");
    g.innerHTML = `<rect class="fl-halo" x="${-HALF}" y="${-HALF}" width="${CARD}" height="${CARD}" rx="6" filter="url(#${id}-halo)"/>${card(p, "in", `${id}-clip`)}`;
    travel.append(g);
    trips.push({ g, path, len: path.getTotalLength(), t0: now, to, p, landed: false });
    // La rama que se queda vacía se rellena con la siguiente vista previa.
    mem.left[from] = null;
    paint(slotIn(from), null, "in");
    setTimeout(() => {
      if (!svg.isConnected) return;
      mem.left[from] = take();
      paint(slotIn(from), mem.left[from], "in", true);
    }, TRIP * 0.4);
  }

  function step(now) {
    raf = 0;
    shown += (target - shown) * 0.12;
    if (Math.abs(target - shown) < 0.0005) shown = target;
    const w = (JR - JL) * shown;
    fill.setAttribute("width", String(w));
    glow.setAttribute("width", String(w));
    head.setAttribute("cx", String(JL + w));
    head.style.opacity = status === "running" && w > 1 ? "1" : "0";
    readout(shown === target ? target : shown);
    if (banded) {
      const bw = band.w * shown;
      sweepClip.setAttribute("width", String(bw));
      front.setAttribute("x", String(band.x + Math.max(0, bw - 1)));
      front.style.opacity = status === "running" && bw > 2 && bw < band.w - 2 ? "1" : "0";
    }

    if (status === "running" && !clean && !reduced() && now - lastStart > EVERY) {
      lastStart = now;
      launch(now);
    }
    for (const t of [...trips]) {
      const k = Math.min(1, (now - t.t0) / TRIP);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const pt = t.path.getPointAtLength(e * t.len);
      // Se encoge al entrar en la barra y recupera su tamaño al llegar a la otra rama.
      const edge = pt.x < JL ? (pt.x - LX) / (JL - LX) : pt.x > JR ? (RX - pt.x) / (RX - JR) : 1;
      const s = 1 - 0.5 * Math.min(1, Math.max(0, edge)) ** 0.8;
      t.g.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)}) scale(${s.toFixed(3)})`);
      if (k >= 1) {
        t.g.remove();
        trips.splice(trips.indexOf(t), 1);
        mem.right[t.to] = t.p;
        paint(slotOut(t.to), t.p, "out", true);
      }
    }
    // Con viajes, el bucle sigue; sin ellos (solo el marcador o movimiento reducido), se para al llegar al valor y lo
    // vuelve a arrancar update() con el siguiente aviso de progreso.
    const travelling = status === "running" && !clean && !reduced();
    if (trips.length || travelling || shown !== target) raf = requestAnimationFrame(step);
  }

  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };

  function finishSlots() {
    // Al terminar, las ramas de la derecha quedan llenas.
    for (const i of order) {
      if (mem.right[i]) continue;
      mem.right[i] = mem.left[i] ?? take();
      paint(slotOut(i), mem.right[i], "out", true);
    }
  }

  return {
    update({ fraction, status: next }) {
      target = Math.max(0, Math.min(1, fraction || 0));
      if (next !== status) {
        status = next;
        if (status === "done") finishSlots();
        if (status === "stopped") for (const t of trips.splice(0)) t.g.remove(); // cancelada: nada llega
      }
      kick();
    },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
      status = "gone";
      for (const t of trips) mem.right[t.to] ??= t.p;
    },
  };
}
