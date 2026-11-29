// Forma de onda. Python manda los picos por partes (uno cada 20 ms, 0-255) mientras FFmpeg
// decodifica; aquí se guardan por pista y se pintan en <canvas>, en dos modos:
//   scroll    la pista pasa bajo un cabezal fijo en el centro (la grande y la del panel)
//   overview  la pista entera en una tira, para ver dónde estás y saltar
// Un solo bucle de animación pinta todas las vistas y se para cuando no hay nada que mover.

const tracks = new Map(); // url de picos -> Peaks
const views = new Set();
const hooks = new Set();
let raf = 0;
let clock = () => 0;
let running = () => false;
let colors = null;

const GROW_MS = 320; // las barras crecen al llegar

class Peaks {
  constructor(url) {
    this.controller = new AbortController();
    this.data = new Uint8Array(1 << 14);
    this.length = 0;
    this.rate = 50;
    this.max = 0;
    this.done = false;
    this.arrivals = []; // [fin del trozo, instante]: cuándo llegó cada pico
    this.load(url);
  }

  async load(url) {
    try {
      const res = await fetch(url, { signal: this.controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.rate = Number(res.headers.get("X-Peaks-Rate")) || 50;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.append(value);
      }
    } catch (e) {
      if (e.name === "AbortError") return; // al cortar la conexión, Python para FFmpeg
      console.warn("Forma de onda:", e);
    }
    this.done = true;
    kick();
  }

  append(chunk) {
    if (this.length + chunk.length > this.data.length) {
      const bigger = new Uint8Array(Math.max(this.data.length * 2, this.length + chunk.length));
      bigger.set(this.data.subarray(0, this.length));
      this.data = bigger;
    }
    this.data.set(chunk, this.length);
    this.length += chunk.length;
    for (let i = 0; i < chunk.length; i++) if (chunk[i] > this.max) this.max = chunk[i];
    this.arrivals.push([this.length, performance.now()]);
    kick();
  }

  arrivedAt(i) {
    const a = this.arrivals;
    let lo = 0;
    let hi = a.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid][0] > i) hi = mid;
      else lo = mid + 1;
    }
    return a[lo]?.[1] ?? 0;
  }
}

/** Picos de una pista: se piden una vez y se comparten entre vistas. */
export function peaksFor(url) {
  let p = tracks.get(url);
  if (!p) {
    p = new Peaks(url);
    tracks.set(url, p);
    if (tracks.size > 60) tracks.delete(tracks.keys().next().value);
  }
  return p;
}

/** Cancela las formas de onda a medio llegar que no estén en `urls` (pistas que ya no suenan).
 *  Las terminadas se quedan: volver a una pista ya escuchada es instantáneo. */
export function keepPeaks(urls) {
  const keep = new Set(urls.filter(Boolean));
  for (const [url, p] of tracks) {
    if (!p.done && !keep.has(url)) {
      p.controller.abort();
      tracks.delete(url);
    }
  }
}

/** Reloj común: qué segundo suena y si hay que seguir animando. */
export function setClock(now, isRunning) {
  clock = now;
  running = isRunning;
}

/** Función que se llama en cada fotograma (relojes de texto, etc.). */
export function onFrame(fn) {
  hooks.add(fn);
  return () => hooks.delete(fn);
}

export function kick() {
  if (!raf) raf = requestAnimationFrame(frame);
}

function frame(now) {
  raf = 0;
  const t = clock();
  let again = running();
  // Un fallo en un enganche (un reloj de texto) no puede parar las formas de onda de los demás.
  for (const fn of hooks) {
    try { fn(t); } catch (e) { console.error(e); }
  }
  for (const v of views) {
    if (v.canvas.isConnected && v.canvas.offsetParent !== null) again = v.draw(v.override ?? t, now) || again;
  }
  if (again) kick();
}

/** Al cambiar de tema: las ondas vuelven a leer sus colores de las variables CSS. */
export function refreshColors() {
  colors = null;
  kick();
}

function readColors() {
  const css = getComputedStyle(document.documentElement);
  const get = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return {
    played: get("--wave-played", "#ededeb"),
    rest: get("--wave-rest", "#4a4a4f"),
    pending: get("--wave-pending", "#29292d"),
    window: get("--wave-window", "rgba(255,255,255,0.05)"),
    head: get("--paper", "#f2f2ef"),
  };
}

const ease = (x) => 1 - Math.pow(1 - x, 3);

export class Wave {
  constructor(canvas, { mode = "scroll", pxPerSec = 40, bar = 2, gap = 2, curve = 0.8 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.mode = mode;
    this.pxPerSec = pxPerSec;
    this.bar = bar;
    this.gap = gap;
    this.curve = curve;
    this.peaks = null;
    this.duration = 0;
    this.override = null; // tiempo mientras se arrastra
    this.windowSec = 0; // overview: tramo que enseña la vista grande
    this.norm = 0;
    this.w = 0;
    this.h = 0;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    views.add(this);
  }

  destroy() {
    this.ro.disconnect();
    views.delete(this);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    kick();
  }

  set(peaks, duration) {
    if (peaks !== this.peaks) this.norm = 0;
    this.peaks = peaks;
    this.duration = duration || 0;
    kick();
  }

  get length() {
    const p = this.peaks;
    return this.duration || (p?.done ? p.length / p.rate : 0);
  }

  /** Segundo de la pista bajo la coordenada x (px CSS dentro del canvas). */
  timeAt(x, t) {
    const len = this.length;
    const at = this.mode === "overview" ? (x / this.w) * len : t + (x - this.w / 2) / this.pxPerSec;
    return Math.max(0, Math.min(len || 0, at));
  }

  /** Altura (0-1) del tramo [t0, t1). null si aún no ha llegado; marca si sigue creciendo. */
  amp(t0, t1, now, state) {
    const p = this.peaks;
    if (!p || !p.length) return null;
    const i0 = Math.floor(t0 * p.rate);
    const i1 = Math.max(i0 + 1, Math.floor(t1 * p.rate));
    if (i0 >= p.length) return p.done ? 0 : null;
    let max = 0;
    let sum = 0;
    const end = Math.min(i1, p.length);
    for (let i = i0; i < end; i++) {
      const v = p.data[i];
      if (v > max) max = v;
      sum += v;
    }
    const v = 0.7 * max + 0.3 * (sum / (end - i0));
    let a = Math.pow(v / this.norm, this.curve);
    const age = now - p.arrivedAt(i0);
    if (age < GROW_MS) {
      a *= ease(age / GROW_MS);
      state.growing = true;
    }
    return Math.min(1, a);
  }

  draw(t, now) {
    const { ctx, w, h } = this;
    if (!w || !h) return false;
    colors ??= readColors();
    const dpr = this.canvas.width / w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const p = this.peaks;
    // La escala sigue al pico más alto que ha llegado, sin saltos.
    const target = Math.max(p?.max ?? 0, 24);
    let state = { growing: false };
    if (!this.norm) this.norm = target;
    else if (Math.abs(this.norm - target) > 0.5) {
      this.norm += (target - this.norm) * 0.2;
      state.growing = true;
    }
    if (this.mode === "overview") this.drawOverview(t, now, state);
    else this.drawScroll(t, now, state);
    return state.growing || Boolean(p && !p.done);
  }

  drawScroll(t, now, state) {
    const { ctx, w, h, bar, gap } = this;
    const step = bar + gap;
    const spb = step / this.pxPerSec; // segundos por barra
    const len = this.length;
    const half = w / 2;
    const mid = h / 2;
    const first = Math.max(0, Math.floor((t - half / this.pxPerSec) / spb) - 1);
    const total = len ? Math.ceil(len / spb) : 0;
    const last = Math.min(total - 1, Math.ceil((t + half / this.pxPerSec) / spb) + 1);
    const played = new Path2D();
    const rest = new Path2D();
    const pending = new Path2D();
    const r = bar / 2;
    for (let k = first; k <= last; k++) {
      const t0 = k * spb;
      const x = half + (t0 - t) * this.pxPerSec;
      const a = this.amp(t0, t0 + spb, now, state);
      if (a == null) {
        pending.roundRect(x, mid - 1, bar, 2, 1);
        continue;
      }
      const bh = Math.max(2, a * (h - 2));
      (t0 + spb / 2 <= t ? played : rest).roundRect(x, mid - bh / 2, bar, bh, r);
    }
    ctx.fillStyle = colors.pending;
    ctx.fill(pending);
    ctx.fillStyle = colors.rest;
    ctx.fill(rest);
    ctx.fillStyle = colors.played;
    ctx.fill(played);
  }

  drawOverview(t, now, state) {
    const { ctx, w, h, bar, gap } = this;
    const len = this.length;
    if (!len) return;
    const step = bar + gap;
    const n = Math.max(1, Math.floor((w + gap) / step));
    const spb = len / n;
    const mid = h / 2;
    if (this.windowSec) {
      const x0 = ((t - this.windowSec / 2) / len) * w;
      const x1 = ((t + this.windowSec / 2) / len) * w;
      ctx.fillStyle = colors.window;
      ctx.beginPath();
      ctx.roundRect(Math.max(0, x0), 0, Math.min(w, x1) - Math.max(0, x0), h, 3);
      ctx.fill();
    }
    const key = `${this.peaks?.length}|${this.peaks?.done}|${n}|${len}|${Math.round(this.norm)}`;
    if (this.barsKey !== key) {
      const quiet = { growing: false };
      this.bars = Array.from({ length: n }, (_, k) => this.amp(k * spb, (k + 1) * spb, Infinity, quiet));
      this.barsKey = key;
    }
    const played = new Path2D();
    const rest = new Path2D();
    const pending = new Path2D();
    for (let k = 0; k < n; k++) {
      const t0 = k * spb;
      const x = k * step;
      const a = this.bars[k];
      if (a == null) {
        pending.rect(x, mid - 0.5, bar, 1);
        continue;
      }
      const bh = Math.max(1, a * (h - 4));
      (t0 + spb / 2 <= t ? played : rest).rect(x, mid - bh / 2, bar, bh);
    }
    ctx.fillStyle = colors.pending;
    ctx.fill(pending);
    ctx.fillStyle = colors.rest;
    ctx.fill(rest);
    ctx.fillStyle = colors.played;
    ctx.fill(played);
    ctx.fillStyle = colors.head;
    ctx.fillRect(Math.round((t / len) * w) - 1, 0, 2, h);
  }
}
