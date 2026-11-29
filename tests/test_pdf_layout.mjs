// Geometría del lector de PDF. Ejecutar: node tests/test_pdf_layout.mjs
import assert from "node:assert/strict";
import { PAD, GAP, ROW_GAP, PX_PER_PT, buildRows, layoutRows, rowAt, rowRange, rowIndex, fitWidthZoom, fitPageZoom, stepZoom, renderScale, zoomLabel } from "../ui/js/pdf/layout.js";

const sizes = Array.from({ length: 7 }, () => [400, 600]);

// Filas
assert.deepEqual(buildRows(3, "none").map((r) => r.pages), [[0], [1], [2]]);
assert.deepEqual(buildRows(5, "plain").map((r) => r.pages), [[0, 1], [2, 3], [4]]);
const cover = buildRows(5, "cover");
assert.deepEqual(cover.map((r) => r.pages), [[0], [1, 2], [3, 4]]);
assert.equal(cover[0].ghost, true);
assert.deepEqual(buildRows(0, "cover"), []);
assert.deepEqual(buildRows(1, "cover").map((r) => r.pages), [[0]]);

// Medidas
const rows = buildRows(7, "plain");
const s = 1;
const lay = layoutRows(rows, sizes, s, 500);
assert.equal(lay.tops[0], PAD);
assert.equal(lay.heights[0], 600);
assert.equal(lay.widths[0], 400 * 2 + GAP);
assert.equal(lay.tops[1], PAD + 600 + ROW_GAP);
assert.equal(lay.totalH, PAD + 4 * 600 + 3 * ROW_GAP + PAD);
assert.equal(lay.totalW, Math.max(500, 800 + GAP + PAD * 2));
assert.equal(lay.slots[0][1].x, 400 + GAP);
// portada sola a la derecha
const lc = layoutRows(cover, sizes.slice(0, 5), 1, 500);
assert.equal(lc.slots[0][0].x, 400 + GAP);
assert.equal(lc.widths[0], 400 + GAP + 400);

// Búsqueda de filas
assert.equal(rowAt(lay, 0), 0);
assert.equal(rowAt(lay, lay.tops[2] + 5), 2);
assert.equal(rowAt(lay, lay.tops[0] + 600 + 2), 0); // en el hueco: la más cercana
assert.equal(rowAt(lay, lay.tops[0] + 600 + ROW_GAP - 2), 1);
assert.equal(rowAt(lay, 1e9), rows.length - 1);
const [a, b] = rowRange(lay, lay.tops[1] + 10, lay.tops[3] + 10);
assert.deepEqual([a, b], [1, 3]);
assert.deepEqual(Array.from(rowIndex(rows, 7)), [0, 0, 1, 1, 2, 2, 3]);

// Ajustes
const single = buildRows(7, "none");
const zw = fitWidthZoom(single, sizes, 1000);
assert.ok(Math.abs(400 * zw * PX_PER_PT - (1000 - PAD * 2)) < 1e-6);
const zp = fitPageZoom(single, sizes, 0, 1000, 700);
assert.ok(Math.abs(600 * zp * PX_PER_PT - (700 - PAD * 2)) < 1e-6, "ajustar página manda la altura");
const zd = fitWidthZoom(rows, sizes, 1000);
assert.ok(Math.abs((800 * zd * PX_PER_PT + GAP) - (1000 - PAD * 2)) < 1e-6, "dos hojas caben en el ancho");

// Zoom
assert.equal(stepZoom(1, 1), 1.1);
assert.equal(stepZoom(1, -1), 0.9);
assert.equal(stepZoom(0.1, -1), 0.1);
assert.equal(stepZoom(16, 1), 16);
assert.equal(stepZoom(1.05, 1), 1.1);
assert.ok(renderScale(1.333, 1.5) >= 2 * 0.985);
assert.ok(renderScale(1.333, 1.5) < 2 * 1.3);
assert.equal(renderScale(1.333, 1.5), renderScale(1.34, 1.5), "zooms cercanos comparten imagen");
assert.equal(zoomLabel(1.25), "125 %");
assert.equal(zoomLabel(0.125), "12.5 %");
assert.equal(zoomLabel(12), "12×");
console.log("layout OK");
