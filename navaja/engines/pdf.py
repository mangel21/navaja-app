"""PDF con PyMuPDF: convertir, unir, dividir, extraer, rotar, comprimir y proteger."""
from __future__ import annotations

import functools
import re
from pathlib import Path

from .. import tools
from ..i18n import _, msg
from ..jobs import JobContext, JobError, size_change
from ..registry import Option, describer, operation, thumbnailer

fitz = tools.LazyModule("pymupdf")  # se importa al usarlo: ver tools.LazyModule

PAGES_HELP = "Ejemplos: 1-3, 5, 8-  (vacío = todas)"


def parse_pages(text: str | None, count: int) -> list[int]:
    """'1-3, 5, 8-' -> índices 0-based en orden y sin repetir. Vacío = todas."""
    text = (text or "").strip().lower()
    if not text or text in ("todas", "todo", "all"):
        return list(range(count))
    pages: list[int] = []
    for part in re.split(r"[,;\s]+", text):
        if not part:
            continue
        if part in ("impares", "pares"):
            pages += [i for i in range(count) if (i % 2 == 0) == (part == "impares")]
            continue
        m = re.fullmatch(r"(\d*)-(\d*)", part)
        if m:
            a = int(m.group(1) or 1)
            b = int(m.group(2) or count)
        elif part.isdigit():
            a = b = int(part)
        else:
            raise JobError(msg("No entiendo «{part}» en las páginas. {help}", part=part, help=msg(PAGES_HELP)))
        if a < 1 or b > count or a > b:
            raise JobError(msg("Las páginas «{part}» no existen: el PDF tiene {count}.", part=part, count=count))
        pages += range(a - 1, b)
    seen: set[int] = set()
    return [p for p in pages if not (p in seen or seen.add(p))]


def open_pdf(path: Path, password: str | None = None) -> fitz.Document:
    try:
        doc = fitz.open(path)
    except Exception as e:  # noqa: BLE001
        raise JobError(msg("No se puede abrir el PDF ({e}).", e=e)) from e
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise JobError(msg("El PDF está protegido con contraseña. Usa «Quitar contraseña» primero."))
    return doc


def save_pdf(doc: fitz.Document, out: Path) -> None:
    doc.save(out, garbage=3, deflate=True, clean=True)


PAGES_OPTION = Option("pages", "Páginas", "pages", default="", help=PAGES_HELP)


@operation(
    id="pdf.convert",
    kind="pdf",
    label="Convertir",
    description="Páginas a imagen, texto o Word.",
    targets=["png", "jpg", "webp", "txt", "md", "docx", "html"],
    options=[
        PAGES_OPTION,
        Option("dpi", "Resolución", "choice", default="300",
               choices=[("72", "72 ppp"), ("150", "150 ppp"), ("300", "300 ppp"), ("600", "600 ppp")],
               targets=["png", "jpg", "webp"]),
        Option("quality", "Calidad", "int", default=92, min=50, max=100, step=1, unit="%", targets=["jpg", "webp"]),
    ],
)
def convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    if target in ("png", "jpg", "webp"):
        return _to_images(ctx, src, target, opts)
    if target == "docx":
        return _to_docx(ctx, src, opts)
    if target == "md":
        import tempfile

        from markitdown import MarkItDown

        ctx.progress(None, msg("Extrayendo texto"))
        with open_pdf(src) as doc, tempfile.TemporaryDirectory(prefix="navaja-md-") as tmp:
            pages = parse_pages(opts.get("pages"), doc.page_count)
            source = src
            if len(pages) < doc.page_count:
                doc.select(pages)
                source = Path(tmp) / src.name
                doc.save(source)
            text = MarkItDown().convert(str(source)).text_content
        out = ctx.output_path(src, "md")
        out.write_text(text, encoding="utf-8")
        return [out]

    with open_pdf(src) as doc:
        pages = parse_pages(opts.get("pages"), doc.page_count)
        out = ctx.output_path(src, target)
        if target == "txt":
            parts = []
            for n, i in enumerate(pages):
                ctx.progress(n / len(pages), msg("Página {value}", value=i + 1))
                parts.append(doc[i].get_text("text", sort=True))
            out.write_text("\n\f".join(parts), encoding="utf-8")
        else:  # html
            body = []
            for n, i in enumerate(pages):
                ctx.progress(n / len(pages), msg("Página {value}", value=i + 1))
                body.append(doc[i].get_text("html"))
            out.write_text(f"<!doctype html><meta charset='utf-8'><title>{src.stem}</title>\n" + "\n".join(body), encoding="utf-8")
    return [out]


def _to_docx(ctx: JobContext, src: Path, opts: dict) -> list[Path]:
    """Reconstruye párrafos, tablas e imágenes con pdf2docx (sin Word: su aviso de conversión bloquea el modo automático)."""
    from pdf2docx import Converter

    with open_pdf(src) as doc:
        pages = parse_pages(opts.get("pages"), doc.page_count)
    out = ctx.output_path(src, "docx")
    ctx.progress(None, msg("Reconstruyendo el documento"))
    conv = Converter(str(src))
    try:
        conv.convert(str(out), pages=pages, multi_processing=False)
    except Exception as e:  # noqa: BLE001
        raise JobError(msg("No se ha podido reconstruir el documento ({e}). Si es un escaneo, no tiene texto que extraer.", e=e)) from e
    finally:
        conv.close()
    return [out]


def _to_images(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    dpi = int(opts.get("dpi", 300))
    quality = int(opts.get("quality", 92))
    outputs: list[Path] = []
    with open_pdf(src) as doc:
        pages = parse_pages(opts.get("pages"), doc.page_count)
        single = len(pages) == 1
        folder = None if single else ctx.output_dir(src, f"{src.stem} ({target.upper()})")
        digits = max(3, len(str(doc.page_count)))
        for n, i in enumerate(pages):
            ctx.progress(n / len(pages), msg("Página {value} de {page_count}", value=i + 1, page_count=doc.page_count))
            pix = doc[i].get_pixmap(dpi=dpi, alpha=False)
            if single:
                out = ctx.output_path(src, target, suffix=f" (página {i + 1})")
            else:
                out = folder / f"pagina_{str(i + 1).zfill(digits)}.{target}"
            if target == "png":
                pix.save(out)
            else:
                from PIL import Image

                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                img.save(out, "JPEG" if target == "jpg" else "WEBP", quality=quality, dpi=(dpi, dpi))
            outputs.append(out)
    return outputs if single else [folder]


@operation(id="pdf.merge", kind="pdf", label="Unir", description="Un solo PDF con todos, en el orden de la lista.", batch="all")
def merge(ctx: JobContext, srcs: list[Path], target: str | None, opts: dict) -> list[Path]:
    if len(srcs) < 2:
        raise JobError(msg("Para unir hacen falta al menos dos PDF."))
    out = ctx.output_path(srcs[0], "pdf", suffix=" (unido)")
    result = fitz.open()
    for n, src in enumerate(srcs):
        ctx.progress(n / len(srcs), src.name)
        with open_pdf(src) as doc:
            result.insert_pdf(doc)
    save_pdf(result, out)
    result.close()
    return [out]


@operation(
    id="pdf.split",
    kind="pdf",
    label="Dividir",
    description="Separa el PDF en varios archivos.",
    options=[
        Option("mode", "Cómo", "choice", default="each",
               choices=[("each", "Una página por archivo"), ("ranges", "Por rangos"), ("every", "Cada N páginas")]),
        Option("ranges", "Rangos", "text", default="", help="Cada rango, un archivo: 1-3; 4-10; 11-"),
        Option("every", "N", "int", default=2, min=1, max=500, step=1),
    ],
)
def split(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    with open_pdf(src) as doc:
        count = doc.page_count
        mode = opts.get("mode", "each")
        if mode == "ranges":
            chunks = [parse_pages(r, count) for r in re.split(r";", opts.get("ranges") or "") if r.strip()]
            if not chunks:
                raise JobError(msg("Escribe los rangos separados por punto y coma, p. ej. 1-3; 4-10."))
        elif mode == "every":
            step = max(1, int(opts.get("every", 2)))
            chunks = [list(range(i, min(i + step, count))) for i in range(0, count, step)]
        else:
            chunks = [[i] for i in range(count)]
        folder = ctx.output_dir(src, f"{src.stem} (dividido)")
        digits = max(2, len(str(count)))
        for n, pages in enumerate(chunks):
            ctx.progress(n / len(chunks), msg("Archivo {value} de {value2}", value=n + 1, value2=len(chunks)))
            part = fitz.open()
            for p in pages:
                part.insert_pdf(doc, from_page=p, to_page=p)
            label = msg("Archivo {value} de {value2}") if len(pages) == 1 else f"{pages[0] + 1:0{digits}d}-{pages[-1] + 1:0{digits}d}"
            # El índice del fragmento va delante: dos rangos con los mismos extremos no chocan.
            save_pdf(part, folder / f"{src.stem} {n + 1:0{len(str(len(chunks)))}d} (p{label}).pdf")
            part.close()
    return [folder]


@operation(id="pdf.extract", kind="pdf", label="Extraer páginas", description="Un PDF nuevo solo con las páginas elegidas.",
           options=[Option("pages", "Páginas", "pages", default="1", help=PAGES_HELP)])
def extract(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    with open_pdf(src) as doc:
        pages = parse_pages(opts.get("pages"), doc.page_count)
        doc.select(pages)
        out = ctx.output_path(src, "pdf", suffix=" (extracto)")
        save_pdf(doc, out)
    return [out]


@operation(id="pdf.delete", kind="pdf", label="Eliminar páginas", description="Quita las páginas elegidas.",
           options=[Option("pages", "Páginas a quitar", "pages", default="", help=PAGES_HELP)])
def delete(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    with open_pdf(src) as doc:
        if not (opts.get("pages") or "").strip():
            raise JobError(msg("Indica qué páginas quieres quitar."))
        drop = set(parse_pages(opts.get("pages"), doc.page_count))
        keep = [i for i in range(doc.page_count) if i not in drop]
        if not keep:
            raise JobError(msg("No puedes quitar todas las páginas."))
        doc.select(keep)
        out = ctx.output_path(src, "pdf", suffix=" (editado)")
        save_pdf(doc, out)
    return [out]


@operation(
    id="pdf.rotate",
    kind="pdf",
    label="Rotar",
    description="Gira páginas sin perder calidad.",
    options=[
        Option("angle", "Giro", "choice", default="90", choices=[("90", "90° derecha"), ("270", "90° izquierda"), ("180", "180°")]),
        PAGES_OPTION,
    ],
)
def rotate(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    angle = int(opts.get("angle", 90))
    with open_pdf(src) as doc:
        for i in parse_pages(opts.get("pages"), doc.page_count):
            page = doc[i]
            page.set_rotation((page.rotation + angle) % 360)
        out = ctx.output_path(src, "pdf", suffix=" (rotado)")
        save_pdf(doc, out)
    return [out]


@operation(
    id="pdf.compress",
    kind="pdf",
    label="Comprimir",
    description="Reduce las imágenes internas y limpia el archivo.",
    options=[
        Option("level", "Compresión", "choice", default="media",
               choices=[("suave", "Suave · 200 ppp"), ("media", "Media · 150 ppp"), ("fuerte", "Fuerte · 96 ppp")]),
        Option("gray", "Pasar a escala de grises", "bool", default=False),
    ],
)
def compress(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    dpi, quality = {"suave": (200, 85), "media": (150, 75), "fuerte": (96, 60)}.get(opts.get("level", "media"), (150, 75))
    out = ctx.output_path(src, "pdf", suffix=" (comprimido)")
    with open_pdf(src) as doc:
        ctx.progress(None, msg("Recomprimiendo imágenes"))
        doc.rewrite_images(dpi_threshold=int(dpi * 1.2), dpi_target=dpi, quality=quality,
                           set_to_gray=bool(opts.get("gray")), lossy=True, lossless=True, bitonal=True, color=True, gray=True)
        ctx.progress(0.8, msg("Limpiando"))
        doc.subset_fonts()
        doc.save(out, garbage=4, deflate=True, deflate_images=True, deflate_fonts=True, clean=True, use_objstms=1)
    before, after = src.stat().st_size, out.stat().st_size
    if after >= before:
        out.unlink()
        raise JobError(msg("Este PDF ya está optimizado: comprimirlo no reduce su peso."))
    ctx.progress(1.0, size_change(before, after))
    return [out]


@operation(id="pdf.protect", kind="pdf", label="Poner contraseña", description="Cifra el PDF con AES-256.",
           options=[Option("password", "Contraseña", "text", default="")])
def protect(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    password = opts.get("password") or ""
    if len(password) < 4:
        raise JobError(msg("La contraseña tiene que tener al menos 4 caracteres."))
    with open_pdf(src) as doc:
        out = ctx.output_path(src, "pdf", suffix=" (protegido)")
        doc.save(out, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw=password, owner_pw=password,
                 permissions=fitz.PDF_PERM_PRINT | fitz.PDF_PERM_COPY | fitz.PDF_PERM_ACCESSIBILITY, garbage=3, deflate=True)
    return [out]


@operation(id="pdf.unlock", kind="pdf", label="Quitar contraseña", description="Guarda una copia sin cifrar (necesitas la contraseña).",
           options=[Option("password", "Contraseña", "text", default="")])
def unlock(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    doc = fitz.open(src)
    try:
        if doc.needs_pass and not doc.authenticate(opts.get("password") or ""):
            raise JobError(msg("La contraseña no es correcta."))
        out = ctx.output_path(src, "pdf", suffix=" (sin contraseña)")
        doc.save(out, encryption=fitz.PDF_ENCRYPT_NONE, garbage=3, deflate=True)
    finally:
        doc.close()
    return [out]


@operation(
    id="pdf.compose",
    kind="pdf",
    label="Guardar",
    description="Crea un PDF con las páginas del editor, en su orden y con sus giros.",
    batch="all",
    hidden=True,
    accepts=["pdf", "png", "jpg", "jpeg", "webp", "heic", "heif", "bmp", "tif", "tiff", "gif", "avif"],
)
def compose(ctx: JobContext, srcs: list[Path], target: str | None, opts: dict) -> list[Path]:
    """opts["pages"] = [{"src": índice en srcs, "page": nº 0-based, "rotate": grados}, ...]
    opts["mode"] = "single" (un PDF) · "each" (un PDF por página) · "images" (una PNG por página)
    opts["name"] = nombre del archivo sin extensión (opcional)."""
    spec = opts.get("pages") or []
    if not spec:
        raise JobError(msg("No hay páginas que guardar."))
    mode = opts.get("mode", "single")
    sources: dict[int, fitz.Document] = {}

    def source(i: int) -> fitz.Document:
        if i not in sources:
            path = srcs[i]
            if path.suffix.lower() == ".pdf":
                sources[i] = open_pdf(path)
            else:
                from .image import flatten, open_image
                import io

                img = flatten(open_image(path), "white")
                buf = io.BytesIO()
                img.save(buf, "JPEG", quality=92)
                doc = fitz.open()
                page = doc.new_page(width=img.width * 72 / 150, height=img.height * 72 / 150)
                page.insert_image(page.rect, stream=buf.getvalue())
                sources[i] = doc
        return sources[i]

    name = (opts.get("name") or "").strip() or srcs[0].stem + " (editado)"
    name = re.sub(r'[<>:"/\\|?*]', "", name)
    first = srcs[0]
    try:
        result = fitz.open()
        for n, item in enumerate(spec):
            ctx.progress(n / len(spec) * 0.8, msg("Página {value} de {value2}", value=n + 1, value2=len(spec)))
            doc = source(int(item["src"]))
            p = int(item.get("page", 0))
            result.insert_pdf(doc, from_page=p, to_page=p)
            rot = int(item.get("rotate", 0)) % 360
            if rot:
                page = result[-1]
                page.set_rotation((page.rotation + rot) % 360)
        if mode == "single":
            out = ctx.named_output(first, name + ".pdf", srcs)
            save_pdf(result, out)
            return [out]
        folder = ctx.output_dir(first, name)
        digits = max(2, len(str(result.page_count)))
        for i in range(result.page_count):
            ctx.progress(0.8 + 0.2 * i / result.page_count, msg("Guardando {value}", value=i + 1))
            if mode == "images":
                result[i].get_pixmap(dpi=int(opts.get("dpi", 200)), alpha=False).save(folder / f"{name} {i + 1:0{digits}d}.png")
            else:
                part = fitz.open()
                part.insert_pdf(result, from_page=i, to_page=i)
                save_pdf(part, folder / f"{name} {i + 1:0{digits}d}.pdf")
                part.close()
        return [folder]
    finally:
        for doc in sources.values():
            doc.close()


# Información, miniaturas y páginas para el editor -----------------------------------
PAPER = {(595, 842): "A4", (842, 1191): "A3", (420, 595): "A5", (612, 792): "Carta", (612, 1008): "Legal"}


def paper_name(w: float, h: float) -> str:
    key = (round(min(w, h)), round(max(w, h)))
    for (pw, ph), name in PAPER.items():
        if abs(key[0] - pw) <= 3 and abs(key[1] - ph) <= 3:
            return _(name) + (_(" apaisado") if w > h else "")
    return f"{w * 25.4 / 72:.0f} × {h * 25.4 / 72:.0f} mm"


@describer("pdf")
def describe(path: Path) -> dict:
    with fitz.open(path) as doc:
        if doc.needs_pass:
            return {"Protección": _("Con contraseña")}
        info = {"Páginas": str(doc.page_count)}
        if doc.page_count:
            r = doc[0].rect
            info["Tamaño"] = paper_name(r.width, r.height)
        title = (doc.metadata or {}).get("title")
        if title:
            info["Título"] = title[:60]
        if doc.is_encrypted:
            info["Protección"] = _("Cifrado")
        return info


@functools.lru_cache(maxsize=64)
def page_sizes(path: str, mtime: float) -> list[tuple[float, float, int]]:
    with fitz.open(path) as doc:
        if doc.needs_pass:
            raise JobError(msg("El PDF está protegido con contraseña. Quítasela antes de editarlo."))
        return [(p.rect.width, p.rect.height, p.rotation) for p in doc]


def page_png(path: Path, index: int, width: int) -> bytes:
    with fitz.open(path) as doc:
        page = doc[index]
        zoom = width / max(1.0, page.rect.width)
        return page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False).tobytes("jpeg", jpg_quality=80)


@thumbnailer("pdf")
def thumbnail(path: Path, size: int) -> bytes | None:
    with fitz.open(path) as doc:
        if doc.needs_pass or not doc.page_count:
            return None
        page = doc[0]
        zoom = size / max(page.rect.width, page.rect.height)
        return page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False).tobytes("jpeg", jpg_quality=82)
