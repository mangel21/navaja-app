// Geometría del lector de PDF: sin DOM, así se prueba con node (tests/test_pdf_layout.mjs).
//
// Unidades: las páginas se miden en puntos del PDF (1/72 de pulgada). `s` son píxeles CSS por
// punto. El zoom «100 %» es tamaño real a 96 ppp: s = zoom · 96/72.

export const PX_PER_PT = 96 / 72;
export const PAD = 28; // margen alrededor de las hojas
export const GAP = 12; // entre las dos hojas de un pliego
export const ROW_GAP = 16; // entre filas

/** Filas de lectura. spread: «none» una hoja por fila · «plain» (1-2, 3-4…) · «cover» (1, 2-3, 4-5…). */
export function buildRows(count, spread = "none") {
  const rows = [];
  if (spread === "none") {
    for (let i = 0; i < count; i++) rows.push({ pages: [i], ghost: false });
    return rows;
  }
  let i = 0;
  if (spread === "cover" && count > 0) {
    rows.push({ pages: [0], ghost: true }); // la portada va sola, a la derecha del pliego
    i = 1;
  }
  for (; i < count; i += 2) rows.push({ pages: i + 1 < count ? [i, i + 1] : [i], ghost: false });
  return rows;
}

/** Medidas de cada fila a escala `s`. */
export function layoutRows(rows, sizes, s, viewW) {
  const n = rows.length;
  const tops = new Float64Array(n);
  const heights = new Float64Array(n);
  const widths = new Float64Array(n);
  const slots = []; // por fila: [{page, x, w, h}] con x relativa al inicio de la fila
  let y = PAD;
  let maxW = 0;
  for (let r = 0; r < n; r++) {
    const row = rows[r];
    const list = [];
    let x = 0;
    let h = 0;
    if (row.ghost && row.pages.length === 1) {
      const [pw] = sizes[row.pages[0]];
      x = pw * s + GAP; // hueco del lado izquierdo, del tamaño de la hoja
    }
    row.pages.forEach((p, k) => {
      const [pw, ph] = sizes[p];
      const w = pw * s;
      const hh = ph * s;
      list.push({ page: p, x, w, h: hh });
      x += w + (k < row.pages.length - 1 ? GAP : 0);
      h = Math.max(h, hh);
    });
    // Las hojas de un pliego se alinean por arriba.
    tops[r] = y;
    heights[r] = h;
    widths[r] = x;
    slots.push(list);
    y += h + ROW_GAP;
    if (x > maxW) maxW = x;
  }
  const totalH = Math.max(0, y - ROW_GAP) + PAD;
  const totalW = Math.max(viewW, maxW + PAD * 2);
  return { tops, heights, widths, slots, totalH, totalW, maxW };
}

/** Índice de la fila que contiene la coordenada y (o la más cercana). */
export function rowAt(layout, y) {
  const { tops, heights } = layout;
  let lo = 0;
  let hi = tops.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  // Entre dos filas (en el hueco), gana la que esté más cerca.
  if (lo + 1 < tops.length && y > tops[lo] + heights[lo]) {
    return y - (tops[lo] + heights[lo]) < tops[lo + 1] - y ? lo : lo + 1;
  }
  return lo;
}

/** Filas visibles entre dos coordenadas y (ambas incluidas). */
export function rowRange(layout, y0, y1) {
  if (!layout.tops.length) return [0, -1];
  const a = rowAt(layout, y0);
  let b = a;
  while (b + 1 < layout.tops.length && layout.tops[b + 1] <= y1) b++;
  // Si y0 cae en el hueco bajo la fila a, la fila a ya no se ve: se queda por si acaso (cuesta poco).
  return [a, b];
}

/** Fila de cada página. */
export function rowIndex(rows, count) {
  const out = new Int32Array(count).fill(-1);
  rows.forEach((row, r) => row.pages.forEach((p) => { out[p] = r; }));
  return out;
}

/** Zoom (múltiplo de 96 ppp) para que la fila más ancha ocupe el ancho disponible. */
export function fitWidthZoom(rows, sizes, viewW) {
  let units = 1;
  let cols = 1;
  for (const row of rows) {
    let w = row.pages.reduce((sum, p) => sum + sizes[p][0], 0);
    if (row.ghost && row.pages.length === 1) w += sizes[row.pages[0]][0];
    const c = row.ghost && row.pages.length === 1 ? 2 : row.pages.length;
    // La fila más ancha en puntos manda; el hueco entre hojas pesa poco.
    if (w + (c - 1) * (GAP / PX_PER_PT) > units + (cols - 1) * (GAP / PX_PER_PT)) {
      units = w;
      cols = c;
    }
  }
  const room = Math.max(120, viewW - PAD * 2 - (cols - 1) * GAP);
  return room / units / PX_PER_PT;
}

/** Zoom para ver entera la fila `r` en la ventana. */
export function fitPageZoom(rows, sizes, r, viewW, viewH) {
  const row = rows[Math.max(0, Math.min(rows.length - 1, r))];
  let w = row.pages.reduce((sum, p) => sum + sizes[p][0], 0);
  if (row.ghost && row.pages.length === 1) w += sizes[row.pages[0]][0];
  const cols = row.ghost && row.pages.length === 1 ? 2 : row.pages.length;
  const h = Math.max(...row.pages.map((p) => sizes[p][1]));
  const byW = Math.max(60, viewW - PAD * 2 - (cols - 1) * GAP) / w;
  const byH = Math.max(60, viewH - PAD * 2) / h;
  return Math.min(byW, byH) / PX_PER_PT;
}

export const ZOOM_STEPS = [0.1, 0.15, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8];
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 16;

export function stepZoom(zoom, dir) {
  if (dir > 0) return ZOOM_STEPS.find((z) => z > zoom * 1.015) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom / 1.015) ?? MIN_ZOOM;
}

/** Escala de la imagen que se pide al servidor (píxeles por punto): el peldaño de la escalera por
 *  encima de lo que pide la pantalla, para que la misma URL sirva a zooms cercanos. */
const LADDER = (() => {
  const out = [];
  for (let v = 0.25; v < 24; v *= 1.2599) out.push(Math.round(v * 1000) / 1000); // 3 peldaños por octava
  return out;
})();
export function renderScale(s, dpr) {
  const want = s * dpr;
  return LADDER.find((v) => v >= want * 0.985) ?? LADDER[LADDER.length - 1];
}

/** Etiqueta del zoom: 125 %, 8× a partir de 800 %. */
export function zoomLabel(zoom) {
  const p = zoom * 100;
  return p >= 1000 ? `${(p / 100).toFixed(0)}×` : `${p >= 100 ? Math.round(p) : Math.round(p * 10) / 10} %`;
}
