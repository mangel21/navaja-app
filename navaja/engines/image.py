"""Imágenes con Pillow (+ pillow-heif para las fotos HEIC del iPhone; PyMuPDF para SVG)."""
from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, ImageOps

from ..i18n import _, msg
from ..jobs import JobContext, JobError, size_change
from ..registry import Option, describer, operation, thumbnailer

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    HEIF = True
except ImportError:  # pragma: no cover
    HEIF = False

TARGETS = ["jpg", "png", "webp", "avif", "heic", "tiff", "bmp", "gif", "ico", "pdf"]
PIL_FORMAT = {
    "jpg": "JPEG",
    "png": "PNG",
    "webp": "WEBP",
    "avif": "AVIF",
    "heic": "HEIF",
    "tiff": "TIFF",
    "bmp": "BMP",
    "gif": "GIF",
    "ico": "ICO",
    "pdf": "PDF",
}
LOSSY = ["jpg", "webp", "avif", "heic"]
NO_ALPHA = {"jpg", "bmp", "pdf"}
ORIENTATION = 0x0112


def open_image(path: Path) -> Image.Image:
    """Abre cualquier imagen admitida, ya girada según su EXIF."""
    if path.suffix.lower() == ".svg":
        import pymupdf as fitz

        with fitz.open(path) as doc:
            page = doc[0]
            zoom = max(1.0, 2048 / max(page.rect.width, page.rect.height))
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=True)
            return Image.open(io.BytesIO(pix.tobytes("png"))).copy()
    try:
        img = Image.open(path)
        img.load()
    except Exception as e:  # noqa: BLE001
        raise JobError(msg("No se puede abrir la imagen ({e}).", e=e)) from e
    return ImageOps.exif_transpose(img) or img


def flatten(img: Image.Image, background: str) -> Image.Image:
    """Quita la transparencia sobre un fondo de color (para JPG, BMP, PDF)."""
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, background)
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return img.convert("RGB")


def resize_to(img: Image.Image, max_side: int | None) -> Image.Image:
    if max_side and max(img.size) > max_side:
        img = img.copy()
        img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    return img


def save_image(img: Image.Image, out: Path, target: str, opts: dict, exif: Image.Exif | None) -> None:
    fmt = PIL_FORMAT[target]
    quality = int(opts.get("quality", 90))
    kwargs: dict = {}
    if target in NO_ALPHA:
        img = flatten(img, opts.get("background", "white"))
    elif target == "gif":
        img = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
    elif img.mode not in ("RGB", "RGBA", "L", "LA", "I;16"):
        img = img.convert("RGBA" if "A" in img.getbands() else "RGB")

    if target == "jpg":
        kwargs.update(quality=quality, optimize=True, progressive=True, subsampling=0 if quality >= 90 else 2)
    elif target == "webp":
        kwargs.update(quality=quality, method=6)
        if opts.get("lossless"):
            kwargs.update(lossless=True)
    elif target in ("avif", "heic"):
        kwargs.update(quality=quality)
    elif target == "png":
        kwargs.update(optimize=True)
    elif target == "tiff":
        kwargs.update(compression="tiff_lzw")
    elif target == "ico":
        sizes = [s for s in (16, 24, 32, 48, 64, 128, 256) if s <= max(img.size)] or [max(img.size)]
        side = max(img.size)
        square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        square.paste(img, ((side - img.width) // 2, (side - img.height) // 2))
        img = square
        kwargs.update(sizes=[(s, s) for s in sizes])
    elif target == "pdf":
        kwargs.update(resolution=float(opts.get("dpi", 300)))

    if exif is not None and opts.get("keep_metadata", True) and target in ("jpg", "webp", "png", "tiff", "avif", "heic"):
        exif[ORIENTATION] = 1  # la imagen ya está girada
        kwargs["exif"] = exif.tobytes()

    img.save(out, fmt, **kwargs)


@operation(
    id="image.convert",
    kind="image",
    label="Convertir",
    description="Cambia el formato. Gira las fotos según su orientación y puede reducir el tamaño.",
    targets=TARGETS,
    options=[
        Option("quality", "Calidad", "int", default=90, min=40, max=100, step=1, unit="%", targets=LOSSY),
        Option("lossless", "Sin pérdida", "bool", default=False, targets=["webp"]),
        Option(
            "max_side",
            "Lado máximo",
            "choice",
            default="0",
            choices=[("0", "Original"), ("3840", "3840 px"), ("2560", "2560 px"), ("1920", "1920 px"), ("1280", "1280 px"), ("800", "800 px")],
        ),
        Option("background", "Fondo para transparencias", "choice", default="white", choices=[("white", "Blanco"), ("black", "Negro")], targets=["jpg", "bmp", "pdf"]),
        Option("keep_metadata", "Conservar metadatos (fecha, cámara, GPS)", "bool", default=True),
    ],
)
def convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    ctx.progress(None, msg("Leyendo"))
    img = open_image(src)
    exif = img.getexif() if hasattr(img, "getexif") else None
    img = resize_to(img, int(opts.get("max_side") or 0))
    out = ctx.output_path(src, target)
    ctx.progress(0.5, msg("Guardando"))
    save_image(img, out, target, opts, exif)
    return [out]


@operation(
    id="image.compress",
    kind="image",
    label="Comprimir",
    description="Reduce el peso manteniendo el formato (JPG, WEBP, PNG, AVIF, HEIC).",
    options=[
        Option("quality", "Calidad", "int", default=75, min=30, max=95, step=1, unit="%"),
        Option(
            "max_side",
            "Lado máximo",
            "choice",
            default="2560",
            choices=[("0", "Original"), ("3840", "3840 px"), ("2560", "2560 px"), ("1920", "1920 px"), ("1280", "1280 px")],
        ),
        Option("keep_metadata", "Conservar metadatos", "bool", default=False),
    ],
    accepts=["jpg", "jpeg", "jfif", "png", "webp", "avif", "heic", "heif"],
)
def compress(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    ext = src.suffix.lower().lstrip(".")
    target = {"jpeg": "jpg", "jfif": "jpg", "heif": "heic"}.get(ext, ext)
    img = open_image(src)
    exif = img.getexif()
    img = resize_to(img, int(opts.get("max_side") or 0))
    out = ctx.output_path(src, target, suffix=" (comprimida)")
    if target == "png":
        # PNG no tiene calidad: se reduce a 256 colores, que suele bajar el peso a la mitad.
        img = img.convert("RGBA").quantize(colors=256, method=Image.Quantize.FASTOCTREE)
        img.save(out, "PNG", optimize=True)
    else:
        save_image(img, out, target, opts, exif)
    before, after = src.stat().st_size, out.stat().st_size
    ctx.progress(1.0, size_change(before, after))
    return [out]


@operation(
    id="image.to_pdf",
    kind="image",
    label="Unir en PDF",
    description="Una página por imagen, en el orden de la lista.",
    batch="all",
    options=[
        Option("page", "Página", "choice", default="fit", choices=[("fit", "Tamaño de la imagen"), ("a4", "A4")]),
    ],
)
def to_pdf(ctx: JobContext, srcs: list[Path], target: str | None, opts: dict) -> list[Path]:
    import pymupdf as fitz

    out = ctx.output_path(srcs[0], "pdf", suffix=" y más" if len(srcs) > 1 else "")
    doc = fitz.open()
    for i, src in enumerate(srcs):
        ctx.progress(i / len(srcs), src.name)
        img = flatten(open_image(src), "white")
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=92)
        w, h = img.size
        if opts.get("page") == "a4":
            page = doc.new_page(width=595, height=842)
            margin = 24
            box = fitz.Rect(margin, margin, 595 - margin, 842 - margin)
            page.insert_image(box, stream=buf.getvalue(), keep_proportion=True)
        else:
            # 150 ppp: tamaño de página razonable para fotos de móvil.
            page = doc.new_page(width=w * 72 / 150, height=h * 72 / 150)
            page.insert_image(page.rect, stream=buf.getvalue())
    doc.save(out, deflate=True, garbage=3)
    doc.close()
    return [out]


@describer("image")
def describe(path: Path) -> dict:
    if path.suffix.lower() == ".svg":
        return {"Tipo": _("Vectorial (SVG)")}
    with Image.open(path) as img:
        info = {"Resolución": f"{img.width} × {img.height}"}
        frames = getattr(img, "n_frames", 1)
        if frames > 1:
            info["Fotogramas"] = str(frames)
        return info


@thumbnailer("image")
def thumbnail(path: Path, size: int) -> bytes:
    img = open_image(path)
    img.thumbnail((size, size), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    if img.mode in ("RGBA", "LA", "P"):
        img.convert("RGBA").save(buf, "PNG")
    else:
        img.convert("RGB").save(buf, "JPEG", quality=82)
    return buf.getvalue()
