import { t } from "./i18n.js";
// Marcador grande del porcentaje, detrás de la barra de la conversión: un panel luminoso con los
// elementos apagados apenas visibles (como un marcador de verdad) y los encendidos en el color del texto.
// Tres estilos: «paneles» (matriz de 5 × 7 casillas cuadradas), «segmentos» (siete segmentos) y «puntos»
// (matriz de LED redondos). Formato fijo 88,88 %: las cifras no bailan al cambiar (al llegar a 100 se
// rehace con una cifra más).
const NS = "http://www.w3.org/2000/svg";
export const PCT_STYLES = [["paneles", t("progress.panels")], ["segmentos", t("progress.segments")], ["puntos", t("progress.dots")], ["ninguno", t("progress.noNumber")]];

// Matriz de 5 × 7, filas de arriba abajo.
const DOTS = {
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "%": ["11000", "11001", "00010", "00100", "01000", "10011", "00011"],
  ",": ["00", "00", "00", "00", "11", "01", "10"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};
// Siete segmentos: a arriba, b arriba dcha., c abajo dcha., d abajo, e abajo izq., f arriba izq., g centro.
const SEGS = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg", " ": "" };

/** Texto del marcador por posiciones: «7», «3», «,», «8», «5», «%». Las decenas, apagadas por debajo de 10. */
function slots(fraction) {
  const v = Math.round(Math.max(0, Math.min(1, fraction || 0)) * 10000); // centésimas de punto
  const int = Math.floor(v / 100);
  const dec = String(v % 100).padStart(2, "0");
  if (int >= 100) return ["1", "0", "0", ",", "0", "0", "%"];
  return [int >= 10 ? String(Math.floor(int / 10)) : " ", String(int % 10), ",", dec[0], dec[1], "%"];
}

/**
 * Monta el marcador en el grupo SVG `g`, centrado en (cx, cy) y de alto `height` (unidades del SVG).
 * Devuelve set(fraction). Solo toca el DOM cuando cambia lo que se ve (cada centésima).
 */
export function createReadout(g, { style = "paneles", cx, cy, height, maxWidth = Infinity }) {
  g.replaceChildren();
  if (style === "ninguno") return () => {};
  g.classList.add("bp", `bp-${style}`);
  let cells = []; // por posición: lista de [elemento, encendido(carácter)]
  let built = 0;
  const build = (n) => {
    g.replaceChildren();
    cells = [];
    built = n;
    const glyphs = n === 7 ? [" ", " ", " ", ",", " ", " ", "%"] : [" ", " ", ",", " ", " ", "%"];
    if (style === "segmentos") buildSegments(g, cells, glyphs, cx, cy, height);
    else buildMatrix(g, cells, glyphs, cx, cy, height, style === "puntos");
    // Si no cabe (100,00 % es más ancho), se encoge desde el centro.
    let w = 0;
    try { w = g.getBBox().width; } catch { /* aún sin pintar */ }
    const k = w > maxWidth ? maxWidth / w : 1;
    if (k < 1) g.setAttribute("transform", `translate(${cx} ${cy}) scale(${k.toFixed(4)}) translate(${-cx} ${-cy})`);
    else g.removeAttribute("transform");
  };
  let last = "";
  return (fraction) => {
    const now = slots(fraction);
    const key = now.join("");
    if (key === last) return;
    last = key;
    if (now.length !== built) build(now.length);
    now.forEach((ch, i) => {
      for (const [el, on] of cells[i]) {
        const lit = on(ch);
        if (el.classList.contains("on") !== lit) el.classList.toggle("on", lit);
      }
    });
  };
}

function el(name, attrs) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function buildMatrix(g, cells, glyphs, cx, cy, height, round) {
  const pitch = height / 7; // casilla + hueco
  const size = pitch * (round ? 0.72 : 0.84);
  const widths = glyphs.map((ch) => DOTS[ch === "," ? "," : "8"][0].length);
  const gap = pitch; // entre caracteres, una columna como en un letrero de LED
  const total = widths.reduce((n, w) => n + w * pitch, 0) + gap * (glyphs.length - 1);
  let x = cx - total / 2;
  glyphs.forEach((fixed, i) => {
    const list = [];
    const cols = widths[i];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < cols; c++) {
        const px = x + c * pitch + (pitch - size) / 2;
        const py = cy - height / 2 + r * pitch + (pitch - size) / 2;
        const node = round
          ? el("circle", { cx: px + size / 2, cy: py + size / 2, r: size / 2 })
          : el("rect", { x: px, y: py, width: size, height: size, rx: size * 0.18 });
        g.append(node);
        // Coma y % no cambian: se encienden siempre. Las cifras, según el carácter.
        const on = fixed === "," || fixed === "%" ? () => DOTS[fixed][r][c] === "1" : (ch) => (DOTS[ch] ?? DOTS[" "])[r][c] === "1";
        list.push([node, on]);
      }
    }
    cells.push(list);
    x += cols * pitch + gap;
  });
}

function buildSegments(g, cells, glyphs, cx, cy, height) {
  const h = height;
  const w = h * 0.52;
  const t = h * 0.105; // grosor
  const gap = t * 0.18;
  const adv = w + h * 0.16;
  const narrow = t * 2.4; // la coma
  const pctW = w * 1.05;
  const widths = glyphs.map((ch) => (ch === "," ? narrow : ch === "%" ? pctW : w));
  const total = widths.reduce((a, b) => a + b, 0) + (adv - w) * (glyphs.length - 1);
  let x = cx - total / 2;
  const top = cy - h / 2;
  const hseg = (x0, x1, y) => `${x0},${y} ${x0 + t / 2},${y - t / 2} ${x1 - t / 2},${y - t / 2} ${x1},${y} ${x1 - t / 2},${y + t / 2} ${x0 + t / 2},${y + t / 2}`;
  const vseg = (x, y0, y1) => `${x},${y0} ${x + t / 2},${y0 + t / 2} ${x + t / 2},${y1 - t / 2} ${x},${y1} ${x - t / 2},${y1 - t / 2} ${x - t / 2},${y0 + t / 2}`;
  glyphs.forEach((fixed, i) => {
    const list = [];
    const L = x + t / 2, R = x + w - t / 2;
    const yA = top + t / 2, yG = top + h / 2, yD = top + h - t / 2;
    if (fixed === ",") {
      // Punto cuadrado en la línea de base con su rabito.
      const s = t * 1.15;
      const px = x + (narrow - s) / 2;
      const dot = el("polygon", { points: `${px},${yD - s / 2} ${px + s},${yD - s / 2} ${px + s},${yD + s / 2} ${px + s * 0.4},${yD + s * 1.35} ${px + s * 0.15},${yD + s * 1.2} ${px + s * 0.35},${yD + s / 2} ${px},${yD + s / 2}` });
      g.append(dot);
      list.push([dot, () => true]);
    } else if (fixed === "%") {
      const s = t * 1.5;
      const parts = [
        el("rect", { x: x + t * 0.2, y: top + t * 0.6, width: s, height: s, rx: t * 0.25 }),
        el("rect", { x: x + pctW - s - t * 0.2, y: top + h - s - t * 0.6, width: s, height: s, rx: t * 0.25 }),
        el("polygon", { points: `${x + pctW - t * 1.2},${top + t * 0.2} ${x + pctW - t * 0.1},${top + t * 0.2} ${x + t * 1.2},${top + h - t * 0.2} ${x + t * 0.1},${top + h - t * 0.2}` }),
      ];
      for (const p of parts) {
        g.append(p);
        list.push([p, () => true]);
      }
    } else {
      const geo = {
        a: hseg(L + gap, R - gap, yA), g: hseg(L + gap, R - gap, yG), d: hseg(L + gap, R - gap, yD),
        f: vseg(L, yA + gap, yG - gap), b: vseg(R, yA + gap, yG - gap),
        e: vseg(L, yG + gap, yD - gap), c: vseg(R, yG + gap, yD - gap),
      };
      for (const [k, pts] of Object.entries(geo)) {
        const node = el("polygon", { points: pts });
        g.append(node);
        list.push([node, (ch) => (SEGS[ch] ?? "").includes(k)]);
      }
    }
    cells.push(list);
    x += widths[i] + (adv - w);
  });
}
