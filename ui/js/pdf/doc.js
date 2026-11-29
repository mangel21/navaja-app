// Un PDF abierto en el lector: los datos que devuelve Python, las anotaciones con su historial
// (deshacer/rehacer) y el aviso de guardado. No toca el DOM.
import { api, on } from "../api.js";

const rid = () => `nv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PUBLIC = ["id", "page", "type", "color", "quads", "point", "text", "comment", "author", "created", "xref", "strokes", "width", "image"];
const clean = (a) => Object.fromEntries(PUBLIC.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

export class PdfDoc {
  constructor(info) {
    this.apply(info);
    this.annots = new Map(info.annots.map((a) => [a.id, a]));
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    this.save = { pending: false, saving: false, error: "" };
    this._unsent = [];
    this._writing = null;
    this.localIds = new Set();
    this.words = new Map(); // página -> Promise<{w, l}>
    this.wordCache = new Map(); // página -> {w, l} ya resuelto
  }

  /** Datos de pdf_open / pdf_reload. */
  apply(info) {
    this.sid = info.sid;
    this.path = info.path;
    this.name = info.name;
    this.size = info.size;
    this.pages = info.pages;
    this.sizes = info.sizes;
    this.labels = info.labels;
    this.toc = info.toc;
    this.meta = info.meta;
    this.base = info.base;
    this.rev = info.rev;
    this.canWrite = info.can_write;
    this.encrypted = info.encrypted;
    this.resume = info.resume ?? this.resume ?? null;
    this.words = new Map();
    this.wordCache = new Map();
  }

  reloaded(info) {
    this.apply(info);
    this.localIds.clear();
    this.annots = new Map(info.annots.map((a) => [a.id, a]));
    this.undoStack = [];
    this.redoStack = [];
    this.emit("reload");
  }

  // URLs -----------------------------------------------------------------------------------
  pageURL(page, scale, clip, fmt = "jpg") {
    const q = new URLSearchParams({ s: String(scale), r: String(this.rev), fmt });
    if (clip) for (const [k, v] of Object.entries({ x0: clip[0], y0: clip[1], x1: clip[2], y1: clip[3] })) q.set(k, v.toFixed(1));
    return `${this.base}/pdfpage/${this.sid}/${page}?${q}`;
  }

  wordsFor(page, signal) {
    let p = this.words.get(page);
    if (!p) {
      const cache = this.words;
      const rev = this.rev;
      p = fetch(`${this.base}/pdftext/${this.sid}/${page}?r=${rev}`, { signal })
        .then((r) => { if (!r.ok) throw new Error(`Texto PDF: HTTP ${r.status}`); return r.json(); })
        .then((d) => {
          if (this.rev !== rev || signal?.aborted) throw new Error("Carga de texto cancelada");
          this.wordCache.set(page, d);
          if (this.wordCache.size > 80) {
            const old = this.wordCache.keys().next().value;
            this.wordCache.delete(old);
            this.words.delete(old);
          }
          return d;
        }).catch((error) => {
          if (cache.get(page) === p) cache.delete(page);
          throw error;
        });
      this.words.set(page, p);
    }
    return p;
  }

  label(page) {
    return this.labels?.[page] ?? String(page + 1);
  }

  // Eventos -----------------------------------------------------------------------------------
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(kind, data) {
    for (const fn of this.listeners) {
      try { fn(kind, data); } catch (e) { console.error(e); }
    }
  }

  // Anotaciones ---------------------------------------------------------------------------------
  list() {
    return [...this.annots.values()].sort((a, b) => a.page - b.page || firstY(a) - firstY(b) || firstX(a) - firstX(b));
  }

  onPage(page) {
    return [...this.annots.values()].filter((a) => a.page === page);
  }

  get(id) {
    return this.annots.get(id);
  }

  create(fields) {
    const ann = {
      id: rid(), page: 0, type: "highlight", color: "#ffe14d", quads: [], point: null, text: "", comment: "",
      author: "", created: new Date().toISOString().slice(0, 16), ...fields,
    };
    this._push({ kind: "add", ann: structuredClone(ann) });
    this._put(ann);
    return ann;
  }

  update(id, patch, { merge = "" } = {}) {
    const cur = this.annots.get(id);
    if (!cur) return;
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, structuredClone(cur[k])]));
    const last = this.undoStack.at(-1);
    if (merge && last?.kind === "upd" && last.id === id && last.merge === merge && Date.now() - last.at < 8000) {
      Object.assign(last.after, patch);
      last.at = Date.now();
      this.redoStack = [];
    } else {
      this._push({ kind: "upd", id, before, after: { ...patch }, merge, at: Date.now() });
    }
    this._put({ ...cur, ...patch });
  }

  remove(id) {
    const cur = this.annots.get(id);
    if (!cur) return;
    this._push({ kind: "del", ann: structuredClone(cur) });
    this._drop(id);
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return false;
    this.redoStack.push(step);
    if (step.kind === "add") this._drop(step.ann.id);
    else if (step.kind === "del") this._put(structuredClone(step.ann));
    else this._put({ ...this.annots.get(step.id), ...step.before });
    return true;
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return false;
    this.undoStack.push(step);
    if (step.kind === "add") this._put(structuredClone(step.ann));
    else if (step.kind === "del") this._drop(step.ann.id);
    else this._put({ ...this.annots.get(step.id), ...step.after });
    return true;
  }

  _push(step) {
    this.undoStack.push(step);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  _put(ann) {
    const isNew = !this.annots.has(ann.id);
    this.annots.set(ann.id, ann);
    this._enqueue(clean(ann));
    this.save = { ...this.save, pending: true };
    this.emit(isNew ? "added" : "changed", ann);
  }

  _drop(id) {
    const ann = this.annots.get(id);
    this.annots.delete(id);
    this._enqueue({ id, deleted: true, page: ann?.page ?? 0 });
    this.save = { ...this.save, pending: true };
    this.emit("removed", ann);
  }

  _enqueue(item) {
    this.localIds.add(item.id);
    this._unsent.push(item);
    this.flushWrites();
  }

  async flushWrites() {
    if (!this._writing) {
      this._writing = (async () => {
        while (this._unsent.length) {
          if (await api.pdf_annots(this.sid, [this._unsent[0]]) !== true) throw new Error("No se ha podido enviar la anotación.");
          this._unsent.shift();
        }
      })().finally(() => { this._writing = null; });
    }
    try {
      await this._writing;
      return true;
    } catch (error) {
      this.save = { pending: true, saving: false, error: String(error) };
      this.emit("save-error");
      return false;
    }
  }

  metadata(info) {
    if (info.rev !== this.rev) return;
    this.sizes = info.sizes;
    this.labels = info.labels;
    this.toc = info.toc;
    for (const ann of info.annots) if (!this.localIds.has(ann.id)) this.annots.set(ann.id, ann);
    this.emit("metadata");
  }

  /** Resumen en Markdown: una cita por resaltado, con su comentario, por página. */
  markdown() {
    const out = [`# Anotaciones de «${this.name.replace(/\.pdf$/i, "")}»`, ""];
    let page = -1;
    for (const a of this.list()) {
      if (a.page !== page) {
        page = a.page;
        out.push(`## Página ${this.label(page)}`, "");
      }
      if ((a.type === "ink" || a.type === "stamp") && !a.comment) continue; // dibujos y firmas: solo si llevan comentario
      if (a.text) out.push(...a.text.split("\n").map((l) => `> ${l}`), "");
      if (a.comment) out.push(a.comment.trim(), "");
      else if (!a.text) out.push("(nota sin texto)", "");
    }
    return out.join("\n").trim() + "\n";
  }
}

const firstY = (a) => a.quads?.[0]?.[1] ?? a.point?.[1] ?? 0;
const firstX = (a) => a.quads?.[0]?.[0] ?? a.point?.[0] ?? 0;

// Aviso de Python cuando termina de guardar (o falla).
export function onSaved(fn) {
  return on("pdf-saved", fn);
}
export function onChangedOnDisk(fn) {
  return on("pdf-changed", fn);
}
