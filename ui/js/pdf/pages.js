// Las hojas del lector de PDF: desplazamiento continuo virtualizado, zoom hacia el cursor, imágenes
// pedidas al servidor local solo para lo que se ve, capa de texto para seleccionar, anotaciones,
// resultados de búsqueda y enlaces.
//
// El lienzo (`.pv-sheet`) tiene el tamaño de todo el documento; solo existen en el DOM las filas
// cercanas a la pantalla. Cada hoja lleva encima capas medidas en puntos del PDF y escaladas
// con `--s` (texto, anotaciones, búsqueda, enlaces): al hacer zoom basta cambiar esa variable.
import {
  MAX_ZOOM, MIN_ZOOM, PAD, PX_PER_PT, buildRows, fitPageZoom, fitWidthZoom, layoutRows, renderScale, rowAt, rowIndex,
  rowRange, stepZoom,
} from "./layout.js";

const MAX_FULL_PIXELS = 26e6; // una hoja con más píxeles se pinta a menos resolución y el trozo visible, aparte
const measureCtx = document.createElement("canvas").getContext("2d");
measureCtx.font = "100px sans-serif";
const textWidth = (t) => measureCtx.measureText(t).width / 100;

/** Peticiones de imagen: pocas a la vez, las más cercanas a la pantalla primero. */
class Loader {
  constructor(max) {
    this.max = max;
    this.active = 0;
    this.queue = [];
    this.controllers = new Set();
  }

  add(job) {
    this.queue.push(job);
    this.pump();
  }

  pump() {
    while (this.active < this.max && this.queue.length) {
      let best = 0;
      for (let i = 1; i < this.queue.length; i++) if (this.queue[i].prio < this.queue[best].prio) best = i;
      const [job] = this.queue.splice(best, 1);
      if (job.stale?.()) continue;
      this.active++;
      const controller = new AbortController();
      this.controllers.add(controller);
      const run = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (controller.signal.aborted || job.stale?.()) return;
          try { await job.run(controller.signal); return; }
          catch (error) {
            if (controller.signal.aborted || job.stale?.()) return;
            if (attempt === 2) { job.failed?.(error); return; }
            await new Promise((resolve) => {
              const done = () => { clearTimeout(timer); controller.signal.removeEventListener("abort", done); resolve(); };
              const timer = setTimeout(done, 250 * (attempt + 1));
              controller.signal.addEventListener("abort", done, { once: true });
            });
          }
        }
      };
      run().finally(() => {
        this.controllers.delete(controller);
        this.active--;
        this.pump();
      });
    }
  }

  clear() {
    this.queue = [];
    for (const controller of this.controllers) controller.abort();
  }
}

async function loadImage(url, signal) {
  const img = new Image();
  img.decoding = "async";
  img.draggable = false;
  img.alt = "";
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Página PDF: HTTP ${response.status}`);
  const objectURL = URL.createObjectURL(await response.blob());
  const cancel = () => { img.src = ""; };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    img.src = objectURL;
    await img.decode();
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener("abort", cancel);
    URL.revokeObjectURL(objectURL);
  }
  return img;
}

export class PageView {
  /** cb: { onPage(p), onZoom(zoom, fit), onSelection(sel|null), onPin(id), onLink(link), onBlank(p, x, y, e), onAnnot(id),
   *        onInk(p, points), onMoveAnn(id, dx, dy), onResizeAnn(id, rect) } */
  constructor(host, doc, cb, state = {}) {
    this.doc = doc;
    this.cb = cb;
    host.innerHTML = '<div class="pv-scroll" tabindex="-1"><div class="pv-sheet"></div></div>';
    this.scroll = host.firstElementChild;
    this.sheet = this.scroll.firstElementChild;
    this.zoom = state.zoom ?? 1;
    this.fitMode = state.fit === undefined ? "width" : state.fit;
    this.spread = state.spread ?? "none";
    this.view = state.view ?? "continuous";
    this.cur = 0;
    this.s = this.zoom * PX_PER_PT;
    this.loader = new Loader(2);
    this.pages = new Map();
    this.rowEls = new Map();
    this.layout = null;
    this.find = { byPage: new Map(), current: -1, hits: [] };
    this.selectedId = null;
    this.tool = "select"; // select · note · pen (lápiz) · place (colocar una firma)
    this.rows = buildRows(doc.pages, this.spread);
    this.rowOf = rowIndex(this.rows, doc.pages);
    this.idleTimer = 0;
    this.raf = 0;
    this.flipAt = 0;
    this._bind();
    this.ro = new ResizeObserver(() => this.relayout(this.centerAnchor()));
    this.ro.observe(this.scroll);
    this.unsub = doc.subscribe((kind, ann) => this._onDoc(kind, ann));
    this.dead = false;
  }

  destroy() {
    this.dead = true;
    this.ro.disconnect();
    this.unsub();
    this.loader.clear();
    for (const [, ps] of this.pages) ps.alive = false;
    this.pages.clear();
    clearTimeout(this.idleTimer);
    cancelAnimationFrame(this.raf);
    document.removeEventListener("copy", this._copy);
  }

  // Estado -------------------------------------------------------------------------------------
  state() {
    const a = this.captureAnchor(0, 0);
    return {
      page: this.cur, frac: a ? Math.round(a.fy * 1000) / 1000 : 0, zoom: Math.round(this.zoom * 1000) / 1000,
      fit: this.fitMode, spread: this.spread, view: this.view,
    };
  }

  // Geometría ------------------------------------------------------------------------------------
  get viewW() { return this.scroll.clientWidth; }
  get viewH() { return this.scroll.clientHeight; }

  rowLeft(r) { return Math.max(0, (this.layout.totalW - this.layout.widths[r]) / 2); }

  pageRect(p) {
    const r = this.rowOf[p];
    const slot = this.layout.slots[r].find((q) => q.page === p);
    return { x: this.rowLeft(r) + slot.x, y: this.layout.tops[r], w: slot.w, h: slot.h, row: r };
  }

  /** Punto de la hoja que está bajo (cx, cy) de la ventana, en fracciones de su página. */
  captureAnchor(cx, cy) {
    if (!this.layout || !this.layout.tops.length) return null;
    const y = this.scroll.scrollTop + cy;
    const x = this.scroll.scrollLeft + cx;
    const r = this.view === "paged" ? this.rowOf[this.cur] : rowAt(this.layout, y);
    const slots = this.layout.slots[r];
    const left = this.rowLeft(r);
    let slot = slots[0];
    for (const q of slots) if (x >= left + q.x) slot = q;
    return {
      page: slot.page, cx, cy,
      fx: (x - left - slot.x) / (slot.w || 1), fy: (y - this.layout.tops[r]) / (slot.h || 1),
    };
  }

  centerAnchor() {
    return this.captureAnchor(this.viewW / 2, this.viewH * 0.35);
  }

  restoreAnchor(a) {
    if (!a) return;
    const r = this.pageRect(a.page);
    this.scroll.scrollTop = Math.round(r.y + a.fy * r.h - a.cy);
    this.scroll.scrollLeft = Math.round(r.x + a.fx * r.w - a.cx);
  }

  relayout(anchor = null, { keepScroll = false, remount = false } = {}) {
    if (this.dead) return;
    const vw = this.viewW;
    const vh = this.viewH;
    if (vw < 50 || vh < 50) return; // oculto: se hará al volver a mostrarse
    const sizes = this.doc.sizes;
    if (this.fitMode === "width") this.zoom = fitWidthZoom(this.rows, sizes, vw);
    else if (this.fitMode === "page") this.zoom = fitPageZoom(this.rows, sizes, this.rowOf[this.cur], vw, vh);
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom));
    this.s = this.zoom * PX_PER_PT;
    const before = anchor ?? (keepScroll ? null : this.centerAnchor());
    this.layout = layoutRows(this.rows, sizes, this.s, vw);
    if (this.view === "paged") {
      const r = this.rowOf[this.cur];
      const h = this.layout.heights[r];
      const top = Math.max(PAD, (vh - h) / 2);
      this.layout.tops.fill(top);
      this.layout.totalH = Math.max(vh, top + h + PAD);
    }
    this.sheet.style.width = `${this.layout.totalW}px`;
    this.sheet.style.height = `${this.layout.totalH}px`;
    // Con zoom o al cambiar el tamaño de la ventana las filas se recolocan (las imágenes siguen, estiradas,
    // hasta que llegue la nueva); si cambia qué hay en cada fila, se rehacen.
    if (remount) for (const r of [...this.rowEls.keys()]) this.unmountRow(r);
    else for (const r of this.rowEls.keys()) this.placeRow(r);
    if (before) this.restoreAnchor(before);
    this.update(true);
    this.cb.onZoom?.(this.zoom, this.fitMode);
  }

  // Zoom --------------------------------------------------------------------------------------
  setZoom(zoom, cx = this.viewW / 2, cy = this.viewH * 0.4, fit = null) {
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    if (!fit && Math.abs(z - this.zoom) < 1e-4 && this.fitMode === null) return;
    const anchor = this.captureAnchor(cx, cy);
    this.fitMode = fit;
    this.zoom = z;
    this.relayout(anchor);
  }

  zoomBy(factor, cx, cy) {
    this.setZoom(this.zoom * factor, cx, cy, null);
  }

  zoomStep(dir) {
    this.setZoom(stepZoom(this.zoom, dir));
  }

  fit(mode) {
    this.fitMode = mode;
    const anchor = this.captureAnchor(this.viewW / 2, 0);
    this.relayout(mode === "page" ? { ...anchor, fy: 0, cy: 0 } : anchor);
  }

  setSpread(spread) {
    if (spread === this.spread) return;
    const anchor = this.captureAnchor(this.viewW / 2, this.viewH * 0.35);
    this.spread = spread;
    this.rows = buildRows(this.doc.pages, spread);
    this.rowOf = rowIndex(this.rows, this.doc.pages);
    this.relayout(anchor, { remount: true });
  }

  setView(view) {
    if (view === this.view) return;
    const anchor = this.centerAnchor();
    this.view = view;
    this.relayout(view === "paged" ? { ...anchor, fy: 0, cy: 0 } : anchor, { remount: true });
  }

  /** El documento se ha vuelto a leer (otro programa lo cambió): se rehace todo en el sitio donde se estaba. */
  reload() {
    const anchor = this.captureAnchor(0, 0);
    for (const ps of this.pages.values()) ps.alive = false;
    this.loader.clear();
    this.pages.clear();
    for (const r of [...this.rowEls.keys()]) this.unmountRow(r);
    this.rows = buildRows(this.doc.pages, this.spread);
    this.rowOf = rowIndex(this.rows, this.doc.pages);
    this.cur = Math.min(this.cur, this.doc.pages - 1);
    const a = anchor && anchor.page < this.doc.pages ? anchor : null;
    this.layout = null;
    this.relayout(a, { keepScroll: !a, remount: true });
  }

  // Navegación -----------------------------------------------------------------------------------
  goTo(page, yPt = null, { align = "top" } = {}) {
    page = Math.max(0, Math.min(this.doc.pages - 1, page));
    if (!this.layout) {
      this.cur = page;
      this.pendingGo = { page, yPt };
      return;
    }
    const prev = this.cur;
    this.cur = page;
    if (prev !== page) this.cb.onPage?.(page);
    if (this.view === "paged" && this.rowOf[prev] !== this.rowOf[page]) this.relayout(null, { keepScroll: true, remount: true });
    const rect = this.pageRect(page);
    let top = rect.y - (this.view === "paged" ? 0 : PAD * 0.4);
    if (yPt != null) top = rect.y + yPt * this.s - (align === "exact" ? 0 : this.viewH * (align === "center" ? 0.4 : 0.12));
    this.scroll.scrollTop = Math.max(0, Math.round(top));
    if (rect.w + PAD * 2 > this.viewW) this.scroll.scrollLeft = Math.max(0, Math.round(rect.x - PAD));
    this.update(true);
  }

  page(dir) {
    const r = this.rowOf[this.cur] + dir;
    if (r < 0 || r >= this.rows.length) return;
    this.goTo(this.rows[r].pages[0]);
  }

  scrollPage(dir) {
    const el = this.scroll;
    const max = el.scrollHeight - el.clientHeight;
    if (this.view === "paged") {
      if (dir > 0 && el.scrollTop >= max - 2) return this.page(1);
      if (dir < 0 && el.scrollTop <= 2) return this.page(-1);
    }
    el.scrollBy({ top: dir * el.clientHeight * 0.88 });
  }

  // Filas y hojas ----------------------------------------------------------------------------------
  unmountRow(r) {
    const el = this.rowEls.get(r);
    if (!el) return;
    for (const p of el._pages ?? []) {
      const ps = this.pages.get(p);
      if (ps) {
        ps.alive = false; // sus peticiones pendientes se descartan solas (stale)
        this.pages.delete(p);
      }
    }
    el.remove();
    this.rowEls.delete(r);
  }

  mountRow(r) {
    const el = document.createElement("div");
    el.className = "pv-row";
    el._pages = this.layout.slots[r].map((q) => q.page);
    for (const slot of this.layout.slots[r]) el.append(this.makePage(slot.page));
    this.sheet.append(el);
    this.rowEls.set(r, el);
    this.placeRow(r);
  }

  makePage(p) {
    const [w, h] = this.doc.sizes[p];
    const el = document.createElement("div");
    el.className = "pv-page";
    el.dataset.p = String(p);
    el.style.setProperty("--w", String(w));
    el.style.setProperty("--h", String(h));
    el.innerHTML = '<div class="pv-hits"></div><div class="pv-ann"></div><div class="pv-ink"></div><div class="pv-text"></div><div class="pv-links"></div><div class="pv-pins"></div>';
    const ps = { p, el, img: null, detail: null, rs: 0, rev: -1, want: 0, big: false, spans: [], data: null, text: 0, alive: true, detailKey: "" };
    this.pages.set(p, ps);
    return el;
  }

  placeRow(r) {
    const el = this.rowEls.get(r);
    const lay = this.layout;
    el.style.transform = `translate(${this.rowLeft(r)}px, ${lay.tops[r]}px)`;
    el.style.width = `${lay.widths[r]}px`;
    el.style.height = `${lay.heights[r]}px`;
    for (const slot of lay.slots[r]) {
      const ps = this.pages.get(slot.page);
      if (!ps) continue;
      const [w, h] = this.doc.sizes[slot.page];
      ps.el.style.setProperty("--w", String(w));
      ps.el.style.setProperty("--h", String(h));
      ps.el.style.cssText += `;left:${slot.x}px;width:${slot.w}px;height:${slot.h}px;--s:${this.s}`;
      this.layoutPins(ps);
    }
  }

  /** Qué filas hay en el DOM y qué hay que pedir. */
  update(force = false) {
    if (this.dead || !this.layout) return;
    const top = this.scroll.scrollTop;
    const vh = this.viewH;
    let a;
    let b;
    if (this.view === "paged") a = b = this.rowOf[this.cur];
    else [a, b] = rowRange(this.layout, top - vh * 0.5, top + vh * 1.5);
    for (const r of [...this.rowEls.keys()]) if (r < a || r > b) this.unmountRow(r);
    for (let r = a; r <= b; r++) if (!this.rowEls.has(r)) this.mountRow(r);

    if (this.view !== "paged") {
      const mid = rowAt(this.layout, top + vh * 0.35);
      const page = this.rows[mid]?.pages[0] ?? 0;
      if (page !== this.cur) {
        this.cur = page;
        this.cb.onPage?.(page);
      }
    }
    const [va, vb] = this.view === "paged" ? [a, b] : rowRange(this.layout, top, top + vh);
    const center = top + vh / 2;
    for (const ps of this.pages.values()) {
      const r = this.rowOf[ps.p];
      const inView = r >= va && r <= vb;
      const dist = Math.abs(this.layout.tops[r] + this.layout.heights[r] / 2 - center) / vh;
      this.request(ps, inView ? dist : 3 + dist, force);
    }
    if (this.pendingGo) {
      const g = this.pendingGo;
      this.pendingGo = null;
      this.goTo(g.page, g.yPt);
    }
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.settle(), 130);
  }

  settle() {
    for (const ps of this.pages.values()) this.requestDetail(ps);
  }

  request(ps, prio) {
    this.requestImage(ps, prio);
    if (!ps.text) {
      ps.text = 1;
      this.loader.add({
        prio: prio + 0.2, stale: () => !ps.alive,
        failed: () => { ps.text = 0; },
        run: async (signal) => {
          const data = await this.doc.wordsFor(ps.p, signal);
          if (!ps.alive) return;
          ps.data = data;
          this.buildText(ps, data);
          this.buildLinks(ps, data.l);
          this.renderAnn(ps);
          this.renderFind(ps);
          ps.text = 2;
        },
      });
    }
  }

  requestImage(ps, prio) {
    const [w, h] = this.doc.sizes[ps.p];
    const dpr = window.devicePixelRatio || 1;
    const full = renderScale(this.s, dpr);
    const big = w * h * full * full > MAX_FULL_PIXELS;
    const rs = big ? Math.sqrt(MAX_FULL_PIXELS / (w * h)) : full;
    ps.big = big;
    if (!big && ps.detail) {
      ps.detail.remove();
      ps.detail = null;
    }
    if (ps.rev === this.doc.rev && Math.abs(ps.rs - rs) < 1e-6) return;
    if (ps.want === rs && ps.wantRev === this.doc.rev) return;
    ps.want = rs;
    ps.wantRev = this.doc.rev;
    const rev = this.doc.rev;
    this.loader.add({
      prio, stale: () => !ps.alive || ps.want !== rs || rev !== this.doc.rev,
      failed: () => { if (ps.want === rs && ps.wantRev === rev) ps.want = 0; },
      run: async (signal) => {
        const img = await loadImage(this.doc.pageURL(ps.p, rs), signal);
        if (!ps.alive || ps.want !== rs || rev !== this.doc.rev) return;
        img.className = `pv-img${ps.img ? "" : " fresh"}`;
        ps.el.prepend(img);
        ps.img?.remove();
        ps.img = img;
        ps.rs = rs;
        ps.rev = rev;
        this.cb.onPaint?.(ps.p);
      },
    });
  }

  /** A mucho zoom, la hoja entera no cabe en una imagen: el trozo que se ve se pide aparte. */
  requestDetail(ps) {
    if (!ps.big || !ps.alive) return;
    const pr = ps.el.getBoundingClientRect();
    const vr = this.scroll.getBoundingClientRect();
    const m = 0.25;
    const x0 = Math.max(pr.left, vr.left - vr.width * m);
    const y0 = Math.max(pr.top, vr.top - vr.height * m);
    const x1 = Math.min(pr.right, vr.right + vr.width * m);
    const y1 = Math.min(pr.bottom, vr.bottom + vr.height * m);
    if (x1 - x0 < 8 || y1 - y0 < 8) return;
    const grid = 40; // los recortes se ajustan a una rejilla para repetir URL al moverse poco
    const [w, h] = this.doc.sizes[ps.p];
    const clip = [
      Math.max(0, Math.floor((x0 - pr.left) / this.s / grid) * grid), Math.max(0, Math.floor((y0 - pr.top) / this.s / grid) * grid),
      Math.min(w, Math.ceil((x1 - pr.left) / this.s / grid) * grid), Math.min(h, Math.ceil((y1 - pr.top) / this.s / grid) * grid),
    ];
    const rs = renderScale(this.s, window.devicePixelRatio || 1);
    const key = `${rs}|${clip.join(",")}|${this.doc.rev}`;
    if (ps.detailKey === key) return;
    ps.detailKey = key;
    this.loader.add({
      prio: -1, stale: () => !ps.alive || ps.detailKey !== key,
      failed: () => { if (ps.detailKey === key) ps.detailKey = ""; },
      run: async (signal) => {
        const img = await loadImage(this.doc.pageURL(ps.p, rs, clip), signal);
        if (!ps.alive || ps.detailKey !== key) return;
        img.className = "pv-detail";
        img.style.cssText = `left:${clip[0] * this.s}px;top:${clip[1] * this.s}px;width:${(clip[2] - clip[0]) * this.s}px;height:${(clip[3] - clip[1]) * this.s}px`;
        ps.el.querySelector(".pv-hits").before(img);
        ps.detail?.remove();
        ps.detail = img;
      },
    });
  }

  // Capa de texto ----------------------------------------------------------------------------------
  buildText(ps, data) {
    const layer = ps.el.querySelector(".pv-text");
    layer.textContent = "";
    const frag = document.createDocumentFragment();
    const spans = [];
    for (let i = 0; i < data.w.length; i++) {
      const [x0, y0, x1, y1, t, lid] = data.w[i];
      const next = data.w[i + 1];
      // Si sigue otra palabra en la misma línea, el espacio hasta ella entra en la caja: la selección
      // queda continua y las cajas no se solapan (donde se solapan, la selección translúcida se oscurece).
      const joined = next && next[5] === lid && next[0] > x1 && next[0] - x0 < (x1 - x0) * 3 + 12;
      const bw = joined ? next[0] - x0 : x1 - x0;
      const bh = Math.max(1, y1 - y0);
      const fs = Math.max(1, bh * 0.85);
      const label = joined ? `${t} ` : t;
      const mw = textWidth(label) * fs;
      const k = mw > 0 ? bw / mw : 1;
      const sp = document.createElement("span");
      sp.textContent = label;
      sp.style.cssText = `left:${x0}px;top:${y0}px;font-size:${fs.toFixed(2)}px;line-height:${bh.toFixed(2)}px;transform:scaleX(${k.toFixed(3)})`;
      sp._i = i;
      spans.push(sp);
      frag.append(sp);
    }
    layer.append(frag);
    ps.spans = spans;
  }

  buildLinks(ps, links) {
    const layer = ps.el.querySelector(".pv-links");
    layer.textContent = "";
    for (const l of links ?? []) {
      const a = document.createElement("a");
      a.className = "lk";
      a.style.cssText = `left:${l[0]}px;top:${l[1]}px;width:${l[2] - l[0]}px;height:${l[3] - l[1]}px`;
      if (l[4] === "p") {
        a.dataset.page = l[5];
        if (l[6] != null) a.dataset.y = l[6];
        a.title = `Ir a la página ${this.doc.label(l[5])}`;
      } else {
        a.dataset.uri = l[5];
        a.title = l[5];
      }
      layer.append(a);
    }
  }

  // Anotaciones ----------------------------------------------------------------------------------
  renderAnn(ps) {
    const layer = ps.el.querySelector(".pv-ann");
    layer.textContent = "";
    const frag = document.createDocumentFragment();
    const ink = ps.el.querySelector(".pv-ink");
    ink.textContent = "";
    for (const a of this.doc.onPage(ps.p)) {
      if (a.type === "note") continue;
      if (a.type === "ink" || a.type === "stamp") {
        ink.append(this.inkEl(a, ps));
        continue;
      }
      const g = document.createElement("div");
      g.className = `ann ${a.type}${a.id === this.selectedId ? " sel" : ""}`;
      g.dataset.id = a.id;
      g.style.setProperty("--c", a.color);
      for (const q of a.quads) {
        const i = document.createElement("i");
        i.style.cssText = `left:${q[0]}px;top:${q[1]}px;width:${q[2] - q[0]}px;height:${q[3] - q[1]}px`;
        g.append(i);
      }
      frag.append(g);
    }
    layer.append(frag);
    this.layoutPins(ps);
  }

  /** Trazo del lápiz (SVG en puntos de la página) o firma (imagen con un tirador para cambiar el tamaño). */
  inkEl(a, ps) {
    const sel = a.id === this.selectedId ? " sel" : "";
    if (a.type === "stamp") {
      const [x0, y0, x1, y1] = a.quads[0];
      const d = document.createElement("div");
      d.className = `ann stamp${sel}`;
      d.dataset.id = a.id;
      d.style.cssText = `left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
      d.innerHTML = '<img alt="" draggable="false"><i class="grip"></i>';
      d.firstChild.src = a.image;
      return d;
    }
    const [w, h] = this.doc.sizes[ps.p];
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", `ann ink${sel}`);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    svg.dataset.id = a.id;
    svg.style.setProperty("--c", a.color);
    svg.style.setProperty("--iw", a.width ?? 1.5);
    for (const line of a.strokes ?? []) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", strokePath(line));
      svg.append(path);
    }
    return svg;
  }

  layoutPins(ps) {
    const layer = ps.el.querySelector(".pv-pins");
    layer.textContent = "";
    for (const a of this.doc.onPage(ps.p)) {
      if (a.type !== "note" && !a.comment) continue;
      let x;
      let y;
      if (a.type === "note") [x, y] = a.point ?? [10, 10];
      else {
        const q = a.quads.at(-1);
        x = q[2] + 3 / this.s;
        y = q[1] - 4 / this.s;
      }
      const b = document.createElement("button");
      b.className = `pin${a.type === "note" ? " note" : ""}${a.id === this.selectedId ? " sel" : ""}`;
      b.dataset.id = a.id;
      b.style.cssText = `left:${x * this.s}px;top:${y * this.s}px;--c:${a.color}`;
      b.setAttribute("aria-label", a.type === "note" ? "Nota" : "Comentario");
      b.title = a.comment || (a.type === "note" ? "Nota" : "Comentario");
      b.tabIndex = -1;
      layer.append(b);
    }
  }

  refreshAnnots(page = null) {
    for (const ps of this.pages.values()) if (page === null || ps.p === page) this.renderAnn(ps);
  }

  select(id) {
    this.selectedId = id;
    for (const el of this.sheet.querySelectorAll(".ann.sel, .pin.sel")) el.classList.remove("sel");
    if (id) for (const el of this.sheet.querySelectorAll(`[data-id="${id}"]`)) el.classList.add("sel");
  }

  _onDoc(kind, ann) {
    if (kind === "reload") return this.reload();
    if (kind === "metadata") {
      this.relayout(this.centerAnchor());
      for (const ps of this.pages.values()) this.renderAnn(ps);
      return;
    }
    if (ann) this.refreshAnnots(ann.page);
  }

  /** Rectángulo (en la ventana) de una anotación, para colocar su tarjeta. */
  annotRect(a) {
    const ps = this.pages.get(a.page);
    if (!ps) return null;
    const pr = ps.el.getBoundingClientRect();
    if (a.type === "note") {
      const [x, y] = a.point;
      return new DOMRect(pr.left + x * this.s, pr.top + y * this.s, 18, 18);
    }
    const q = a.quads.at(-1);
    return new DOMRect(pr.left + q[0] * this.s, pr.top + q[1] * this.s, (q[2] - q[0]) * this.s, (q[3] - q[1]) * this.s);
  }

  reveal(a) {
    if (!this.pages.has(a.page)) this.goTo(a.page, (a.quads?.[0]?.[1] ?? a.point?.[1] ?? 0), { align: "center" });
    else {
      const r = this.annotRect(a);
      const vr = this.scroll.getBoundingClientRect();
      if (r && (r.top < vr.top + 40 || r.bottom > vr.bottom - 80)) {
        this.scroll.scrollTop += r.top - (vr.top + vr.height * 0.35);
      }
    }
    requestAnimationFrame(() => {
      for (const el of this.sheet.querySelectorAll(`.ann[data-id="${a.id}"]`)) {
        el.classList.remove("flash");
        void el.offsetWidth;
        el.classList.add("flash");
      }
    });
  }

  annotAt(page, x, y) {
    const tol = 1.5;
    let best = null;
    let bestArea = Infinity;
    for (const a of this.doc.onPage(page)) {
      if (a.type === "note") continue;
      // Un dibujo grande no tapa el texto de debajo: solo cuenta cerca del trazo.
      if (a.type === "ink" && !nearStroke(a, x, y, Math.max(3, 4 / this.s))) continue;
      for (const q of a.quads) {
        if (x >= q[0] - tol && x <= q[2] + tol && y >= q[1] - tol && y <= q[3] + tol) {
          const area = (q[2] - q[0]) * (q[3] - q[1]);
          if (area < bestArea) {
            best = a;
            bestArea = area;
          }
        }
      }
    }
    return best;
  }

  // Búsqueda --------------------------------------------------------------------------------------
  setFind(hits, current = -1) {
    this.find.hits = hits;
    this.find.current = current;
    this.find.byPage = new Map();
    hits.forEach((h, i) => {
      if (!this.find.byPage.has(h.p)) this.find.byPage.set(h.p, []);
      this.find.byPage.get(h.p).push({ r: h.r, i });
    });
    for (const ps of this.pages.values()) this.renderFind(ps);
  }

  setFindCurrent(i) {
    this.find.current = i;
    for (const ps of this.pages.values()) this.renderFind(ps);
    const h = this.find.hits[i];
    if (!h) return;
    const ps = this.pages.get(h.p);
    const rect = ps ? this.annotRectOf(ps, h.r) : null;
    const vr = this.scroll.getBoundingClientRect();
    if (!rect || rect.top < vr.top + 60 || rect.bottom > vr.bottom - 60 || rect.left < vr.left || rect.right > vr.right) {
      this.goTo(h.p, h.r[1], { align: "center" });
      const rr = this.pages.get(h.p) && this.annotRectOf(this.pages.get(h.p), h.r);
      if (rr) this.scroll.scrollLeft += rr.left - (vr.left + vr.width * 0.3) > 0 && rr.right > vr.right ? rr.left - (vr.left + vr.width * 0.3) : 0;
    }
  }

  annotRectOf(ps, r) {
    const pr = ps.el.getBoundingClientRect();
    return new DOMRect(pr.left + r[0] * this.s, pr.top + r[1] * this.s, (r[2] - r[0]) * this.s, (r[3] - r[1]) * this.s);
  }

  renderFind(ps) {
    const layer = ps.el.querySelector(".pv-hits");
    layer.textContent = "";
    const list = this.find.byPage.get(ps.p);
    if (!list) return;
    const frag = document.createDocumentFragment();
    for (const { r, i } of list) {
      const el = document.createElement("i");
      el.className = i === this.find.current ? "hit cur" : "hit";
      el.style.cssText = `left:${r[0] - 1}px;top:${r[1]}px;width:${r[2] - r[0] + 2}px;height:${r[3] - r[1]}px`;
      frag.append(el);
    }
    layer.append(frag);
  }

  // Selección de texto -------------------------------------------------------------------------------
  /** Palabras seleccionadas, por página: { page, idx, quads (una por línea), text, lines }. */
  selectedWords() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!this.sheet.contains(range.commonAncestorContainer) && !range.intersectsNode(this.sheet)) return null;
    const out = [];
    for (const ps of [...this.pages.values()].sort((a, b) => a.p - b.p)) {
      if (!ps.spans.length || !range.intersectsNode(ps.el)) continue;
      const idx = [];
      for (let i = 0; i < ps.spans.length; i++) if (range.intersectsNode(ps.spans[i])) idx.push(i);
      if (idx.length) out.push(this.describe(ps, idx));
    }
    return out.length ? out : null;
  }

  describe(ps, idx) {
    const words = ps.data.w;
    const lines = [];
    for (const i of idx) {
      const [x0, y0, x1, y1, t, lid] = words[i];
      const last = lines.at(-1);
      if (last && last.lid === lid) {
        last.q[0] = Math.min(last.q[0], x0);
        last.q[1] = Math.min(last.q[1], y0);
        last.q[2] = Math.max(last.q[2], x1);
        last.q[3] = Math.max(last.q[3], y1);
        last.words.push(t);
      } else {
        lines.push({ lid, q: [x0, y0, x1, y1], words: [t] });
      }
    }
    return {
      page: ps.p, idx,
      quads: lines.map((l) => l.q.map((v) => Math.round(v * 100) / 100)),
      lines: lines.map((l) => l.words.join(" ")),
      text: lines.map((l) => l.words.join(" ")).join(" ").replace(/\s+/g, " ").trim(),
    };
  }

  selectionRect(sel) {
    const first = sel[0];
    const ps = this.pages.get(first.page);
    if (!ps) return null;
    return this.annotRectOf(ps, first.quads[0]);
  }

  // Eventos -----------------------------------------------------------------------------------------
  _bind() {
    const el = this.scroll;
    el.addEventListener("scroll", () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        this.update();
        this.cb.onScroll?.();
      });
    }, { passive: true });

    el.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        this.zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.04 : 0.0011)), e.clientX - r.left, e.clientY - r.top);
        return;
      }
      if (this.view === "paged") this.wheelPaged(e);
    }, { passive: false });

    this._copy = (e) => {
      const sel = this.selectedWords();
      if (!sel || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", sel.map((s) => s.lines.join("\n")).join("\n\n"));
      e.preventDefault();
    };
    document.addEventListener("copy", this._copy);

    // Arrastrar la hoja donde no hay texto la mueve (como la mano de otros lectores).
    let pan = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.button === 0 && this.tool === "pen" && this._penDown(e)) return;
      if (e.button === 0 && this.tool === "select" && this._grabDown(e)) return;
      if (e.button === 1 || (e.button === 0 && !e.target.closest("span, .lk, .pin, button, a, input, textarea"))) {
        if ((this.tool === "note" || this.tool === "place" || this.tool === "pen") && e.button === 0) return;
        pan = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop, moved: false, id: e.pointerId, button: e.button };
        if (e.button === 1) e.preventDefault();
      }
    });
    el.addEventListener("pointermove", (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) > 4) {
        pan.moved = true;
        el.setPointerCapture(e.pointerId);
        el.classList.add("panning");
        window.getSelection()?.removeAllRanges();
      }
      if (pan.moved) {
        el.scrollLeft = pan.l - dx;
        el.scrollTop = pan.t - dy;
      }
    });
    const endPan = (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      el.classList.remove("panning");
      pan.wasPan = pan.moved;
      this.justPanned = pan.moved;
      pan = null;
      setTimeout(() => { this.justPanned = false; }, 0);
    };
    el.addEventListener("pointerup", endPan);
    el.addEventListener("pointercancel", endPan);

    el.addEventListener("pointerup", (e) => {
      if (e.button !== 0) return;
      // Esperar a que el navegador cierre la selección.
      setTimeout(() => {
        if (this.dead) return;
        const sel = this.selectedWords();
        if (sel) this.cb.onSelection?.(sel, e);
      }, 0);
    });

    el.addEventListener("click", (e) => {
      if (this.justPanned) return;
      const pin = e.target.closest(".pin");
      if (pin) return this.cb.onPin?.(pin.dataset.id, e);
      const lk = e.target.closest(".lk");
      if (lk && window.getSelection().isCollapsed) {
        if (lk.dataset.uri) return this.cb.onLink?.({ uri: lk.dataset.uri });
        return this.cb.onLink?.({ page: Number(lk.dataset.page), y: lk.dataset.y != null ? Number(lk.dataset.y) : null });
      }
      const pageEl = e.target.closest(".pv-page");
      if (!pageEl) return this.cb.onBlank?.(null, 0, 0, e);
      if (!window.getSelection().isCollapsed) return;
      const p = Number(pageEl.dataset.p);
      const pr = pageEl.getBoundingClientRect();
      const x = (e.clientX - pr.left) / this.s;
      const y = (e.clientY - pr.top) / this.s;
      // Con el lápiz o colocando una firma, el clic es para la herramienta, no para abrir lo que haya debajo.
      const hit = this.tool === "select" || this.tool === "note" ? this.annotAt(p, x, y) : null;
      if (hit) return this.cb.onAnnot?.(hit.id, e);
      this.cb.onBlank?.(p, x, y, e);
    });

    // El puntero cambia sobre un resaltado (se puede abrir).
    let hoverRaf = 0;
    el.addEventListener("pointermove", (e) => {
      if (hoverRaf || e.buttons) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const pageEl = e.target.closest?.(".pv-page");
        let over = false;
        if (pageEl && e.target.closest("span")) {
          const pr = pageEl.getBoundingClientRect();
          over = !!this.annotAt(Number(pageEl.dataset.p), (e.clientX - pr.left) / this.s, (e.clientY - pr.top) / this.s);
        }
        el.classList.toggle("over-ann", over);
      });
    });
  }

  /** Punto de la página bajo el puntero (en puntos PDF). */
  _pagePoint(e, pageEl) {
    const pr = pageEl.getBoundingClientRect();
    return [(e.clientX - pr.left) / this.s, (e.clientY - pr.top) / this.s];
  }

  /** Lápiz: el trazo se dibuja mientras se arrastra y al soltar se entrega a cb.onInk. */
  _penDown(e) {
    const pageEl = e.target.closest(".pv-page");
    if (!pageEl) return false;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const p = Number(pageEl.dataset.p);
    const [w, h] = this.doc.sizes[p];
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ann ink live");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    svg.style.setProperty("--c", this.pen?.color ?? "#1f1f1f");
    svg.style.setProperty("--iw", this.pen?.width ?? 1.5);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.append(path);
    pageEl.querySelector(".pv-ink").append(svg);
    const clampPt = ([x, y]) => [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(h, y))];
    const pts = [clampPt(this._pagePoint(e, pageEl))];
    const minStep = 0.35 / Math.max(0.3, this.s); // ~0,35 px en pantalla: suave sin miles de puntos
    const el = this.scroll;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      for (const ce of ev.getCoalescedEvents?.() ?? [ev]) {
        const q = clampPt(this._pagePoint(ce, pageEl));
        const last = pts.at(-1);
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= minStep) pts.push(q);
      }
      path.setAttribute("d", strokePath(pts));
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      svg.remove();
      if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1] + 0.1]); // un punto también deja marca
      this.cb.onInk?.(p, simplify(pts, 0.12).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return true;
  }

  /** Arrastrar un dibujo o una firma lo mueve; el tirador de la esquina de una firma cambia su tamaño. */
  _grabDown(e) {
    const pageEl = e.target.closest(".pv-page");
    if (!pageEl) return false;
    const p = Number(pageEl.dataset.p);
    const [x, y] = this._pagePoint(e, pageEl);
    // El tirador está debajo de la capa de texto (que recibe el puntero): se mira la distancia a la esquina.
    const cur = this.selectedId ? this.doc.get(this.selectedId) : null;
    const grip = cur?.type === "stamp" && cur.page === p && Math.hypot((x - cur.quads[0][2]) * this.s, (y - cur.quads[0][3]) * this.s) < 11;
    const a = grip ? cur : this.annotAt(p, x, y);
    if (!a || (a.type !== "ink" && a.type !== "stamp")) return false;
    const node = pageEl.querySelector(`.pv-ink [data-id="${a.id}"]`);
    if (!node) return false;
    e.preventDefault();
    const el = this.scroll;
    const [w, h] = this.doc.sizes[p];
    const q = a.quads[0];
    let moved = false;
    let dx = 0;
    let dy = 0;
    let rect = null;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const [mx, my] = this._pagePoint(ev, pageEl);
      if (!moved && Math.hypot((mx - x) * this.s, (my - y) * this.s) < 4) return;
      if (!moved) {
        moved = true;
        el.setPointerCapture(e.pointerId);
        el.classList.add("grabbing");
      }
      if (grip) {
        // Tamaño con la proporción de la imagen, desde la esquina superior izquierda.
        const ratio = (q[3] - q[1]) / (q[2] - q[0]);
        const nw = Math.max(16, Math.min(w - q[0], mx - q[0]));
        const nh = Math.min(h - q[1], nw * ratio);
        rect = [q[0], q[1], q[0] + nh / ratio, q[1] + nh];
        Object.assign(node.style, { width: `${rect[2] - rect[0]}px`, height: `${rect[3] - rect[1]}px` });
      } else {
        // Sin salirse de la hoja.
        dx = Math.max(-q[0], Math.min(w - q[2], mx - x));
        dy = Math.max(-q[1], Math.min(h - q[3], my - y));
        node.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.classList.remove("grabbing");
      if (!moved) return; // un clic: lo trata «click» (selecciona y abre la tarjeta)
      this.justPanned = true;
      setTimeout(() => { this.justPanned = false; }, 0);
      if (rect) this.cb.onResizeAnn?.(a.id, rect.map((v) => Math.round(v * 10) / 10));
      else if (dx || dy) this.cb.onMoveAnn?.(a.id, Math.round(dx * 10) / 10, Math.round(dy * 10) / 10);
      else node.style.transform = "";
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return true;
  }

  wheelPaged(e) {
    const el = this.scroll;
    const now = performance.now();
    if (now - this.flipAt < 320) return;
    const atBottom = el.scrollTop >= el.scrollHeight - el.clientHeight - 2;
    const atTop = el.scrollTop <= 2;
    this._wheelAcc = (this._wheelAcc ?? 0) + e.deltaY;
    clearTimeout(this._wheelReset);
    this._wheelReset = setTimeout(() => { this._wheelAcc = 0; }, 180);
    if (e.deltaY > 0 && atBottom && this._wheelAcc > 80) {
      this.flipAt = now;
      this._wheelAcc = 0;
      this.page(1);
    } else if (e.deltaY < 0 && atTop && this._wheelAcc < -80) {
      this.flipAt = now;
      this._wheelAcc = 0;
      this.page(-1);
      this.scroll.scrollTop = this.scroll.scrollHeight;
    }
  }
}

// Lápiz ---------------------------------------------------------------------------------------------------
/** Trazo suave: curvas entre los puntos medios (sin esquinas aunque el ratón dé saltos). */
export function strokePath(pts) {
  if (!pts.length) return "";
  if (pts.length < 3) return `M${pts[0][0]} ${pts[0][1]}` + pts.slice(1).map(([x, y]) => `L${x} ${y}`).join("");
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    d += `Q${x} ${y} ${((x + nx) / 2).toFixed(2)} ${((y + ny) / 2).toFixed(2)}`;
  }
  const [lx, ly] = pts.at(-1);
  return `${d}L${lx} ${ly}`;
}

/** Quita puntos que no cambian la forma (Ramer-Douglas-Peucker): el PDF guarda menos y se ve igual. */
export function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1;
    let dmax = eps;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > dmax) { dmax = d; far = i; }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function segDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function nearStroke(a, x, y, tol) {
  const q = a.quads?.[0];
  if (q && (x < q[0] - tol || x > q[2] + tol || y < q[1] - tol || y > q[3] + tol)) return false;
  const lim = tol + (a.width ?? 1.5) / 2;
  for (const line of a.strokes ?? []) {
    for (let i = 0; i < line.length; i++) {
      if (segDist([x, y], line[i], line[Math.min(i + 1, line.length - 1)]) <= lim) return true;
    }
  }
  return false;
}
