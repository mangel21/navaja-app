"""Lector de PDF de Navaja: documentos abiertos, páginas pintadas bajo demanda, texto,
búsqueda y anotaciones guardadas dentro del propio PDF.

Cómo es de rápido:
  · el PDF se lee entero a memoria (hasta 96 MB) y PyMuPDF pinta cada página solo cuando
    se ve, a la resolución de la pantalla; el JPEG sale por Pillow (libjpeg-turbo, unos
    5 ms por megapíxel; el codificador de MuPDF tarda diez veces más);
  · la interfaz pide páginas por HTTP al servidor local (viewer.MediaServer) y el
    navegador las guarda en caché: volver a una página ya vista es instantáneo;
  · el texto de cada página (palabras con su caja) se pide aparte, para la selección.

Anotaciones: resaltar, subrayar, tachar y notas. Se leen del PDF al abrirlo y se quitan
del documento en memoria (la interfaz las dibuja encima; así se pueden mover, cambiar de
color o borrar sin volver a pintar la página). Al guardar se aplica la diferencia a una
copia del archivo, se escribe de forma incremental (el contenido original no se toca) y
se sustituye el original de golpe. Antes de la primera escritura de cada sesión queda una
copia de seguridad en la carpeta de datos de Navaja.

Coordenadas: PyMuPDF da el texto y las anotaciones en el espacio sin girar de la página;
la interfaz trabaja en el espacio girado que se ve. Aquí se convierte en las dos
direcciones (rotation_matrix / derotation_matrix).
"""
from __future__ import annotations

import getpass
import base64
import copy
import hashlib
import io
import itertools
import json
import os
import re
import shutil
import threading
import time
import uuid
from collections import OrderedDict
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from . import tools

fitz = tools.LazyModule("pymupdf")

MEMORY_LIMIT = 96 * 1024 * 1024  # hasta aquí el PDF se lee a memoria; más grande, se abre por ruta
MAX_PIXELS = 64_000_000  # tope de una imagen de página (también el recorte de zoom alto)
KEEP_BACKUPS = 20
DEFAULT_COLOR = "#ffe14d"
# Tipos de anotación que dibuja la interfaz (el resto se deja en la imagen de la página).
MARKUP = {8: "highlight", 9: "underline", 10: "squiggly", 11: "strikeout"}
NOTE = 0
INK = 15  # lápiz: trazos a mano alzada
STAMP = 13  # firma: sello con imagen (solo los de Navaja; los de otros programas se quedan en la página)
_ids = itertools.count(1)


class NeedsPassword(Exception):
    def __init__(self, wrong: bool = False) -> None:
        super().__init__("PDF protegido con contraseña")
        self.wrong = wrong


def _hex(rgb: Any) -> str:
    try:
        r, g, b = (max(0, min(255, round(float(c) * 255))) for c in rgb[:3])
        return f"#{r:02x}{g:02x}{b:02x}"
    except (TypeError, ValueError):
        return DEFAULT_COLOR


def _rgb(color: str) -> tuple[float, float, float]:
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", color or "")
    if not m:
        color = DEFAULT_COLOR
        m = re.fullmatch(r"#?([0-9a-fA-F]{6})", color)
    v = m.group(1)
    return tuple(int(v[i:i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def _pdf_date(value: str) -> str:
    """D:20261029163412+01'00' -> 2026-10-29T16:34 (vacío si no se entiende)."""
    m = re.match(r"D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?", value or "")
    if not m:
        return ""
    y, mo, d, h, mi = m.groups()
    return f"{y}-{mo}-{d}T{h or '00'}:{mi or '00'}"


def _now_pdf() -> str:
    return datetime.now().strftime("D:%Y%m%d%H%M%S")


def _bbox(points: list[Any], matrix: Any | None) -> list[float]:
    pts = [(p * matrix) if matrix is not None else p for p in points]
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    return [round(min(xs), 2), round(min(ys), 2), round(max(xs), 2), round(max(ys), 2)]


class PdfSession:
    """Un PDF abierto: el documento en memoria, sus anotaciones y el guardado."""

    def __init__(self, sid: str, path: Path, password: str, manager: "PdfManager") -> None:
        self.sid = sid
        self.path = path
        self.password = password
        self.manager = manager
        self.lock = threading.RLock()  # MuPDF no es reentrante entre hilos: pintar y leer texto, de uno en uno
        self.doc: Any = None
        self.rev = 0  # cambia al recargar: las URLs de página llevan esta marca para no reusar la caché
        self.sizes: list[list[float]] = []
        self.annots: dict[str, dict[str, Any]] = {}
        self.touched: set[str] = set()
        self._versions: dict[str, int] = {}
        self.stat: tuple[int, int] = (0, 0)
        self.error = ""
        self.saving = False
        self._timer: threading.Timer | None = None
        self._save_lock = threading.Lock()
        self._backed_up = False
        self._prepared: set[int] = set()
        self._preparing: set[int] = set()
        self._metadata_sent = 0
        self._words: OrderedDict[int, bytes] = OrderedDict()

    # Carga ---------------------------------------------------------------------------
    def load(self) -> None:
        st = self.path.stat()
        if st.st_size <= MEMORY_LIMIT:
            doc = fitz.open(stream=self.path.read_bytes(), filetype="pdf")
        else:
            doc = fitz.open(str(self.path))
        if doc.needs_pass:
            if not self.password:
                doc.close()
                raise NeedsPassword()
            if not doc.authenticate(self.password):
                doc.close()
                raise NeedsPassword(wrong=True)
        with self.lock:
            if self.touched:
                doc.close()
                raise RuntimeError("Guarda las anotaciones pendientes antes de recargar.")
            old, self.doc = self.doc, doc
            self.stat = (st.st_mtime_ns, st.st_size)
            first = doc.load_page(0).rect if doc.page_count else fitz.Rect(0, 0, 612, 792)
            self.sizes = [[round(first.width, 2), round(first.height, 2)] for _ in range(doc.page_count)]
            self._prepared.clear()
            self._words.clear()
            self.rev += 1
            if doc.page_count <= 1:
                self._metadata_sent = self.rev
            self.annots = {}
            if doc.page_count:
                self._prepare_page(0)
            self.touched.clear()
            self._versions.clear()
            if old is not None:
                old.close()

    def _prepare_page(self, pno: int) -> None:
        """Lee cada página una vez, antes de pintarla o editar sus anotaciones."""
        if pno in self._prepared:
            return
        doc = self.doc
        out = self.annots
        page = doc.load_page(pno)
        self.sizes[pno] = [round(page.rect.width, 2), round(page.rect.height, 2)]
        if page.first_annot is None:
            self._prepared.add(pno)
            return
        rot = page.rotation_matrix
        found = [a for a in page.annots() if a.type[0] in MARKUP or a.type[0] in (NOTE, INK)
                 or (a.type[0] == STAMP and str(a.info.get("name", "")).startswith("nv-"))]
        for a in found:
            kind = a.type[0]
            info = a.info
            ident = info.get("name") or f"x{a.xref}"
            if ident in out:
                ident = f"x{a.xref}"
            rec: dict[str, Any] = {
                "id": ident, "page": pno, "type": {NOTE: "note", INK: "ink", STAMP: "stamp"}.get(kind) or MARKUP[kind],
                "color": _hex((a.colors or {}).get("stroke") or (a.colors or {}).get("fill") or [1, 0.88, 0.3]),
                "quads": [], "point": None, "text": "", "comment": info.get("content", "") or "",
                "author": info.get("title", "") or "", "created": _pdf_date(info.get("creationDate", "")),
                "xref": a.xref, "ext": not str(info.get("name", "")).startswith("nv-"),
            }
            if kind == NOTE:
                r = a.rect
                rec["point"] = _bbox([fitz.Point(r.x0, r.y0)], rot)[:2]
            elif kind == INK:
                width = float((a.border or {}).get("width") or 1) or 1
                strokes = []
                for line in a.vertices or []:
                    pts = [fitz.Point(*v) * rot for v in line]
                    strokes.append([[round(q.x, 1), round(q.y, 1)] for q in pts])
                rec["strokes"] = strokes
                rec["width"] = round(width, 2)
                flat = [q for line in strokes for q in line] or [[a.rect.x0, a.rect.y0]]
                h = width / 2
                rec["quads"] = [[min(q[0] for q in flat) - h, min(q[1] for q in flat) - h,
                                 max(q[0] for q in flat) + h, max(q[1] for q in flat) + h]]
            elif kind == STAMP:
                r = a.rect
                rec["quads"] = [_bbox([fitz.Point(r.x0, r.y0), fitz.Point(r.x1, r.y1)], rot)]
                try:
                    png = a.get_pixmap(dpi=200, alpha=True).tobytes("png")
                    rec["image"] = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
                except Exception:  # noqa: BLE001 - sin imagen no se puede editar: se deja en la página
                    continue
                if rec["comment"] == "Image Stamp":
                    rec["comment"] = ""
            else:
                verts = a.vertices or []
                raw_rects = []
                for i in range(0, len(verts) - 3, 4):
                    group = [fitz.Point(*v) for v in verts[i:i + 4]]
                    rec["quads"].append(_bbox(group, rot))
                    raw_rects.append(fitz.Rect(_bbox(group, None)))
                if not rec["quads"]:
                    rec["quads"].append(_bbox([fitz.Point(a.rect.x0, a.rect.y0), fitz.Point(a.rect.x1, a.rect.y1)], rot))
                    raw_rects.append(a.rect)
                if len(out) < 800:
                    try:
                        rec["text"] = re.sub(r"\s+", " ", " ".join(page.get_textbox(r) for r in raw_rects)).strip()[:600]
                    except Exception:  # noqa: BLE001 - sin texto citado se lista igual
                        pass
            out[ident] = rec
        for a in found:
            try:
                page.delete_annot(a)
            except Exception:  # noqa: BLE001
                pass
        self._prepared.add(pno)

    def prepare_all(self, revision: int | None = None) -> None:
        # Cerrojos cortos: el barrido no bloquea el renderizado de las páginas visibles.
        for pno in range(len(self.sizes)):
            with self.lock:
                if self.doc is None or (revision is not None and revision != self.rev):
                    return
                self._prepare_page(pno)

    def _defer_metadata(self) -> None:
        with self.lock:
            revision = self.rev
            if revision in self._preparing or self._metadata_sent == revision:
                return
            self._preparing.add(revision)

        def work() -> None:
            try:
                self.prepare_all(revision)
                with self.lock:
                    if self.doc is not None and self.rev == revision:
                        self.manager.emit("pdf-ready", self.info())
                        self._metadata_sent = revision
            finally:
                with self.lock:
                    self._preparing.discard(revision)
        threading.Thread(target=work, name="navaja-pdf-metadata", daemon=True).start()

    def page_count(self) -> int:
        return self.doc.page_count

    # Información para la interfaz --------------------------------------------------------
    def info(self) -> dict[str, Any]:
        with self.lock:
            doc = self.doc
            labels = None
            try:
                if len(self._prepared) == doc.page_count and doc.get_page_labels():
                    labels = [doc.load_page(i).get_label() for i in range(min(doc.page_count, 5000))]
                    if all(str(i + 1) == l for i, l in enumerate(labels)):
                        labels = None
            except Exception:  # noqa: BLE001
                labels = None
            try:
                toc = [[lvl, title, page] for lvl, title, page in doc.get_toc(simple=True)]
            except Exception:  # noqa: BLE001
                toc = []
            meta = {k: (v or "") for k, v in (doc.metadata or {}).items() if k in ("title", "author", "subject", "creator", "producer", "creationDate", "keywords")}
            meta["creationDate"] = _pdf_date(meta.get("creationDate", ""))
            return {
                "sid": self.sid, "path": str(self.path), "name": self.path.name, "size": self.stat[1],
                "pages": doc.page_count, "sizes": copy.deepcopy(self.sizes), "labels": labels, "toc": toc, "meta": meta,
                "annots": sorted(self.annots.values(), key=lambda a: (a["page"], (a["quads"] or [[0, 0]])[0][1] if a["quads"] else (a["point"] or [0, 0])[1])),
                "loading": len(self._prepared) < doc.page_count,
                "rev": self.rev, "encrypted": bool(doc.is_encrypted), "can_write": os.access(self.path, os.W_OK),
            }

    # Imagen de página ---------------------------------------------------------------------
    def render(self, pno: int, scale: float, clip: tuple[float, float, float, float] | None = None, fmt: str = "jpg") -> tuple[bytes, str]:
        from PIL import Image

        if not 0 <= pno < len(self.sizes):
            raise IndexError(pno)
        with self.lock:
            self._prepare_page(pno)
            w, h = self.sizes[pno]
            cw, ch = (clip[2] - clip[0], clip[3] - clip[1]) if clip else (w, h)
            scale = max(0.02, min(float(scale), (MAX_PIXELS / max(cw * ch, 1)) ** 0.5))
            page = self.doc.load_page(pno)
            kwargs: dict[str, Any] = {}
            if clip:
                kwargs["clip"] = fitz.Rect(clip) & page.rect
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False, **kwargs)
            width, height, stride = pix.width, pix.height, pix.stride
            samples = bytes(pix.samples_mv)  # copia corta: la codificación va fuera del cerrojo
        self._defer_metadata()
        img = Image.frombuffer("RGB", (width, height), samples, "raw", "RGB", stride, 1)
        buf = io.BytesIO()
        if fmt == "png":
            img.save(buf, "PNG", compress_level=1)
            return buf.getvalue(), "image/png"
        img.save(buf, "JPEG", quality=90, subsampling=0)
        return buf.getvalue(), "image/jpeg"

    # Texto y enlaces -----------------------------------------------------------------------
    def words_json(self, pno: int) -> bytes:
        """Palabras de la página con su caja [x0, y0, x1, y1, texto, línea] y enlaces."""
        with self.lock:
            cached = self._words.get(pno)
            if cached is not None:
                self._words.move_to_end(pno)
                return cached
            self._prepare_page(pno)
            page = self.doc.load_page(pno)
            rot = page.rotation_matrix if page.rotation else None
            lines: dict[tuple[int, int], int] = {}
            words = []
            for w in page.get_text("words"):
                r = fitz.Rect(w[:4])
                if rot is not None:
                    r = (r * rot).normalize()
                lid = lines.setdefault((w[5], w[6]), len(lines))
                words.append([round(r.x0, 1), round(r.y0, 1), round(r.x1, 1), round(r.y1, 1), w[4], lid])
            links = []
            for ln in page.get_links():
                r = fitz.Rect(ln["from"])
                if rot is not None:
                    r = (r * rot).normalize()
                box = [round(r.x0, 1), round(r.y0, 1), round(r.x1, 1), round(r.y1, 1)]
                kind = ln.get("kind")
                if kind == 1 and ln.get("page", -1) >= 0:  # LINK_GOTO
                    to = ln.get("to")
                    y = None
                    if to is not None and 0 <= ln["page"] < len(self.sizes):
                        target = self.doc.load_page(ln["page"])
                        y = round((fitz.Point(to) * target.rotation_matrix).y, 1)
                    links.append(box + ["p", ln["page"], y])
                elif kind == 2 and ln.get("uri"):  # LINK_URI
                    links.append(box + ["u", ln["uri"]])
            data = json.dumps({"w": words, "l": links}, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            self._words[pno] = data
            while len(self._words) > 160:
                self._words.popitem(last=False)
            return data

    def page_text(self, pno: int) -> str:
        with self.lock:
            return self.doc.load_page(pno).get_text("text", sort=True)

    # Búsqueda ------------------------------------------------------------------------------
    def search(self, query: str, start: int = 0, pages: int = 40, max_hits: int = 80) -> dict[str, Any]:
        """Busca desde la página `start` hasta `pages` páginas o `max_hits` resultados.
        Devuelve `next` (la página por la que seguir) o None si ya se ha llegado al final."""
        query = (query or "").strip()
        hits: list[dict[str, Any]] = []
        n = len(self.sizes)
        p = max(0, start)
        scanned = 0
        while p < n and scanned < pages and len(hits) < max_hits:
            with self.lock:
                page = self.doc.load_page(p)
                rects = page.search_for(query) if query else []
                if rects:
                    rot = page.rotation_matrix if page.rotation else None
                    words = page.get_text("words")
                    for r in rects:
                        idx = [i for i, w in enumerate(words) if fitz.Rect(w[:4]).intersects(r)]
                        before = after = hit = ""
                        if idx:
                            a, b = idx[0], idx[-1]
                            before = " ".join(w[4] for w in words[max(0, a - 6):a])
                            hit = " ".join(w[4] for w in words[a:b + 1])
                            after = " ".join(w[4] for w in words[b + 1:b + 11])
                        rr = (r * rot).normalize() if rot is not None else r
                        hits.append({"p": p, "r": [round(rr.x0, 1), round(rr.y0, 1), round(rr.x1, 1), round(rr.y1, 1)], "s": [before, hit, after]})
            p += 1
            scanned += 1
        return {"hits": hits, "next": p if p < n else None}

    # Anotaciones ----------------------------------------------------------------------------
    def apply_annots(self, items: list[dict[str, Any]]) -> None:
        """La interfaz manda la anotación completa cada vez que cambia (o {id, deleted: true})."""
        with self.lock:
            for it in items:
                ident = it.get("id")
                if not ident:
                    continue
                if self.doc is None:
                    raise RuntimeError("Documento cerrado.")
                if "page" in it:
                    self._prepare_page(int(it["page"]))
                if it.get("deleted"):
                    if ident in self.annots:
                        self.annots[ident]["deleted"] = True
                else:
                    keep = self.annots.get(ident, {})
                    self.annots[ident] = {**keep, **{k: v for k, v in it.items() if k in (
                        "id", "page", "type", "color", "quads", "point", "text", "comment", "author", "created",
                        "strokes", "width", "image")}}
                    self.annots[ident].pop("deleted", None)
                self.touched.add(ident)
                self._versions[ident] = self._versions.get(ident, 0) + 1
        self.schedule_save()

    def schedule_save(self) -> None:
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None
        if not self.manager.autosave():
            self.manager.notify(self, pending=True)
            return
        self._timer = threading.Timer(5.0 if self.stat[1] > 50 * 1024 * 1024 else 1.2, self.save)
        self._timer.daemon = True
        self._timer.start()
        self.manager.notify(self, pending=True)

    def save(self) -> bool:
        """Aplica los cambios pendientes al archivo. Devuelve True si no queda nada sin guardar."""
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None
        with self._save_lock:
            with self.lock:
                ids = set(self.touched)
                versions = {i: self._versions[i] for i in ids}
                snapshot = {i: copy.deepcopy(self.annots[i]) for i in ids if i in self.annots}
            if not ids:
                return True
            self.saving = True
            self.manager.notify(self, pending=True)
            try:
                self._write(snapshot, ids)
            except Exception as e:  # noqa: BLE001 - se le dice al usuario y se conservan los cambios
                self.error = str(e) or type(e).__name__
                self.saving = False
                self.manager.notify(self, pending=True, error=self.error)
                return False
            with self.lock:
                for i in ids:
                    if i in self.annots and snapshot.get(i, {}).get("xref"):
                        self.annots[i]["xref"] = snapshot[i]["xref"]
                    if self._versions.get(i) == versions[i]:
                        self.touched.discard(i)
                        if self.annots.get(i, {}).get("deleted"):
                            self.annots.pop(i, None)
                pending = bool(self.touched)
            self.error = ""
            self.saving = False
            self.manager.notify(self, pending=pending)
            if pending:
                self.schedule_save()
            return not pending

    def _write(self, snapshot: dict[str, dict[str, Any]], ids: set[str]) -> None:
        src = self.path
        self._check_source()
        tmp = src.with_name(f".{src.stem}.navaja-{uuid.uuid4().hex}.tmp")
        try:
            shutil.copyfile(src, tmp)
            doc = fitz.open(str(tmp))
            if doc.needs_pass:
                doc.authenticate(self.password or "")
            try:
                for ident in ids:
                    ann = snapshot.get(ident)
                    if ann is None:
                        continue
                    self._write_one(doc, ann)
                if doc.can_save_incrementally():
                    doc.saveIncr()
                    final = tmp
                else:
                    final = tmp.with_suffix(".full")
                    doc.save(str(final), garbage=0, deflate=True)
            finally:
                doc.close()
            check = fitz.open(str(final))
            ok = check.page_count == len(self.sizes)
            check.close()
            if not ok:
                raise RuntimeError("La copia guardada no coincide con el original; no se ha tocado el archivo.")
            self._backup_once()
            self._check_source()
            os.replace(final, src)
            if final != tmp:
                tmp.unlink(missing_ok=True)
            st = src.stat()
            self.stat = (st.st_mtime_ns, st.st_size)  # que el vigilante no lo tome por un cambio ajeno
        finally:
            for extra in (tmp, tmp.with_suffix(".full")):
                try:
                    extra.unlink(missing_ok=True)
                except OSError:
                    pass

    def _check_source(self) -> None:
        try:
            st = self.path.stat()
            unchanged = (st.st_mtime_ns, st.st_size) == self.stat
        except OSError:
            unchanged = False
        if not unchanged:
            target = self.path.with_name(f"{self.path.stem} - anotaciones {uuid.uuid4().hex[:8]}.pdf")
            self.save_copy(target)
            raise RuntimeError(f"El PDF ha cambiado fuera de Navaja. Se conserva el original y las anotaciones están en {target}")

    def save_copy(self, target: Path) -> None:
        """Exporta el estado de la sesión aunque el original no se pueda escribir."""
        if target.resolve() == self.path.resolve():
            raise ValueError("Elige otro nombre para la copia; el original se conserva.")
        tmp = target.with_name(f".{target.stem}.{uuid.uuid4().hex}.tmp")
        try:
            with self.lock:
                self.prepare_all()
                doc = fitz.open(stream=self.doc.tobytes(encryption=fitz.PDF_ENCRYPT_KEEP), filetype="pdf")
                try:
                    if doc.needs_pass and not doc.authenticate(self.password):
                        raise RuntimeError("No se ha podido desbloquear la copia.")
                    for ann in self.annots.values():
                        if not ann.get("deleted"):
                            exported = copy.deepcopy(ann)
                            exported.pop("xref", None)
                            self._write_one(doc, exported)
                    doc.save(str(tmp), encryption=fitz.PDF_ENCRYPT_KEEP)
                finally:
                    doc.close()
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)

    def _write_one(self, doc: Any, ann: dict[str, Any]) -> None:
        pno = int(ann["page"])
        if not 0 <= pno < doc.page_count:
            return
        page = doc.load_page(pno)
        existing = None
        want = ann["id"]
        xref = ann.get("xref")
        for a in page.annots() or []:
            name = a.info.get("name", "")
            if (xref and a.xref == xref) or name == want or f"x{a.xref}" == want:
                existing = a
                break
        if ann.get("deleted"):
            if existing is not None:
                page.delete_annot(existing)
            return
        color = _rgb(ann.get("color", DEFAULT_COLOR))
        derot = page.derotation_matrix
        kind = ann.get("type", "highlight")
        if kind in ("ink", "stamp") and existing is not None:
            # Trazos e imagen no se pueden cambiar en una anotación existente: se rehace con el mismo nombre.
            page.delete_annot(existing)
            existing = None
        if existing is None:
            if kind == "ink":
                strokes = [[fitz.Point(x, y) * derot for x, y in line] for line in ann.get("strokes") or [] if line]
                if not strokes:
                    return
                existing = page.add_ink_annot([[(q.x, q.y) for q in line] for line in strokes])
                existing.set_border(width=float(ann.get("width") or 1.5))
            elif kind == "stamp":
                data = str(ann.get("image") or "")
                quads = ann.get("quads") or []
                if not data.startswith("data:image/") or not quads:
                    return
                r = fitz.Rect(quads[0]) * derot
                r.normalize()
                existing = page.add_stamp_annot(r, stamp=base64.b64decode(data.split(",", 1)[1]))
            elif kind == "note":
                x, y = ann.get("point") or [20, 20]
                existing = page.add_text_annot(fitz.Point(x, y) * derot, ann.get("comment", "") or " ", icon="Comment")
            else:
                quads = []
                for q in ann.get("quads") or []:
                    r = fitz.Rect(q) * derot
                    r.normalize()
                    quads.append(r.quad)
                if not quads:
                    return
                add = {"highlight": page.add_highlight_annot, "underline": page.add_underline_annot,
                       "strikeout": page.add_strikeout_annot, "squiggly": page.add_squiggly_annot}.get(kind, page.add_highlight_annot)
                existing = add(quads=quads)
            existing.set_name(want)
            when = _now_pdf()
            existing.set_info(title=ann.get("author") or getpass.getuser(), creationDate=when, modDate=when)
        if kind != "stamp":
            existing.set_colors(stroke=color)
        existing.set_info(content=ann.get("comment", "") or "", modDate=_now_pdf())
        if kind != "stamp":  # update() rehace la apariencia: en un sello borraría la imagen
            existing.update()
        ann["xref"] = existing.xref

    def _backup_once(self) -> None:
        if self._backed_up:
            return
        folder = self.manager.backup_dir
        if folder is None:
            return
        folder.mkdir(parents=True, exist_ok=True)
        key = hashlib.sha1(str(self.path).lower().encode()).hexdigest()[:8]
        shutil.copyfile(self.path, folder / f"{datetime.now():%Y%m%d-%H%M%S}-{key}-{self.path.name}")
        self._backed_up = True
        old = sorted(folder.glob("*.pdf"), key=lambda p: p.stat().st_mtime)
        for p in old[:-KEEP_BACKUPS]:
            p.unlink(missing_ok=True)

    def close(self) -> bool:
        if not self.save():
            return False
        with self._save_lock, self.lock:
            if self.touched:
                return False
            if self.doc is not None:
                self.doc.close()
                self.doc = None
        return True


class PdfManager:
    """Los PDF abiertos. Vigila el disco para recargar cuando otro programa los cambia."""

    def __init__(self, emit: Callable[[str, Any], None], backup_dir: Path | None, autosave: Callable[[], bool]) -> None:
        self.emit = emit
        self.backup_dir = backup_dir
        self.autosave = autosave
        self.sessions: dict[str, PdfSession] = {}
        self._lock = threading.Lock()
        self._watcher: threading.Thread | None = None

    def open(self, path: str, password: str = "") -> dict[str, Any]:
        p = Path(path)
        if not p.is_file():
            return {"ok": False, "error": "El archivo ya no está en su sitio."}
        with self._lock:
            sess = next((s for s in self.sessions.values() if s.path == p and s.doc is not None), None)
            if sess is None:
                sess = PdfSession(f"d{next(_ids)}", p, password, self)
        try:
            if sess.doc is None:
                sess.load()
        except NeedsPassword as e:
            return {"ok": False, "needs_password": True, "wrong": e.wrong}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": f"No se puede abrir el PDF: {e}"}
        with self._lock:
            self.sessions[sess.sid] = sess
            if self._watcher is None:
                self._watcher = threading.Thread(target=self._watch, name="navaja-pdf-watch", daemon=True)
                self._watcher.start()
        return {"ok": True, **sess.info()}

    def get(self, sid: str) -> PdfSession | None:
        return self.sessions.get(sid)

    def close(self, sid: str) -> bool:
        with self._lock:
            sess = self.sessions.get(sid)
            if sess and not sess.close():
                return False
            self.sessions.pop(sid, None)
        return True

    def close_all(self) -> None:
        for sid in list(self.sessions):
            self.close(sid)

    def reload(self, sid: str) -> dict[str, Any]:
        sess = self.get(sid)
        if sess is None:
            return {"ok": False, "error": "Documento cerrado."}
        try:
            if sess.touched:
                return {"ok": False, "error": "Guarda las anotaciones pendientes antes de recargar."}
            sess.load()
        except NeedsPassword:
            return {"ok": False, "error": "El PDF ha cambiado y ahora pide contraseña."}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": f"No se puede volver a leer el PDF: {e}"}
        return {"ok": True, **sess.info()}

    def notify(self, sess: PdfSession, pending: bool, error: str = "") -> None:
        self.emit("pdf-saved", {"sid": sess.sid, "pending": pending, "saving": sess.saving, "error": error or sess.error})

    def _watch(self) -> None:
        """Cada segundo mira si el archivo ha cambiado en el disco (p. ej. LaTeX acaba de compilar).
        Avisa cuando lleva dos mediciones iguales, para no leer un PDF a medio escribir."""
        waiting: dict[str, tuple[int, int]] = {}
        while True:
            time.sleep(1.0)
            for sid, sess in list(self.sessions.items()):
                if sess.doc is None or sess.touched or sess.saving:
                    continue
                try:
                    st = sess.path.stat()
                except OSError:
                    continue
                now = (st.st_mtime_ns, st.st_size)
                if now == sess.stat:
                    waiting.pop(sid, None)
                elif waiting.get(sid) == now:
                    waiting.pop(sid, None)
                    self.emit("pdf-changed", {"sid": sid})
                else:
                    waiting[sid] = now
