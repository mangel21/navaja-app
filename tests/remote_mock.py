"""Servidor de prueba de la interfaz móvil de Navaja (ui/remote/).

Solo biblioteca estándar. Sirve ui/remote/ y ui/fonts/ e implementa el contrato de docs/REMOTE_API.md
con datos falsos: un catálogo con imagen, vídeo, audio, PDF y documento; carpetas del «PC» con fotos,
PDF, subcarpetas y un archivo en la nube; trabajos que avanzan solos de 0 a 1 y uno que falla;
y una subida que se guarda en una carpeta temporal.

    python tests/remote_mock.py 8791            # http://127.0.0.1:8791
    python tests/remote_mock.py 8791 --job-seconds 12

Para vincular: código 123456 o token demo-token-abc (valen varias veces; cinco fallos seguidos dan 429).
Un archivo cuyo nombre contenga «corrupto» hace fallar el trabajo.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import io
import json
import math
import os
import re
import secrets
import struct
import sys
import tempfile
import threading
import time
import wave
import zlib
from functools import lru_cache
from copy import deepcopy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from navaja.i18n import _, browser_language, in_language, language  # noqa: E402
from navaja.registry import translate_operation  # noqa: E402

UI = ROOT / "ui" / "remote"
FONTS = ROOT / "ui" / "fonts"
ICON = ROOT / "ui" / "navaja.png"
SAMPLE_MP4 = ROOT / "tests" / "out" / "remote" / "sample.mp4"

PORT = 8791
JOB_SECONDS = 8.0
UPLOAD_MAX = 4 * 1024 ** 3
SECRET = secrets.token_bytes(16)
UPLOAD_DIR = Path(tempfile.mkdtemp(prefix="navaja_mock_"))
LOCK = threading.RLock()

# ------------------------------------------------------------------ el «PC» falso
HOME = r"C:\Users\ana"
PICS = HOME + r"\Pictures"
DOCS = HOME + r"\Documents"
DESK = HOME + r"\Desktop"
DOWN = HOME + r"\Downloads"
NAV = DOWN + r"\Navaja"
INBOX = NAV + r"\Desde el móvil"
OUTBOX = NAV + r"\Para el móvil"
DATA = "D:\\"

PLACES = [
    {"name": "Descargas", "path": DOWN, "icon": "download"},
    {"name": "Imágenes", "path": PICS, "icon": "pictures"},
    {"name": "Documentos", "path": DOCS, "icon": "documents"},
    {"name": "Escritorio", "path": DESK, "icon": "desktop"},
    {"name": "Datos (D:)", "path": DATA, "icon": "drive"},
]

T0 = time.time()
DAY = 86400


def norm(p: str) -> str:
    p = p.replace("/", "\\")
    if len(p) > 3:
        p = p.rstrip("\\")
    return p.lower()


def dirname(p: str) -> str:
    q = p.rstrip("\\")
    i = q.rfind("\\")
    return q[: i + 1] if i == 2 else q[:i]


def sig(path: str) -> str:
    return hmac.new(SECRET, norm(path).encode(), hashlib.sha1).hexdigest()[:16]


def spec(name, size, days, cloud=False):
    return {"name": name, "dir": False, "size": size, "mtime": T0 - days * DAY - 3600 * (hash(name) % 23), "cloud": cloud}


def folder(name, days):
    return {"name": name, "dir": True, "size": 0, "mtime": T0 - days * DAY, "cloud": False}


MB = 1024 * 1024
LONG = "Una_foto_con_un_nombre_larguísimo_que_se_tiene_que_cortar_sin_romper_la_pantalla_verano_2025_final_v3.jpg"
FS: dict[str, list[dict]] = {
    norm(PICS): [
        folder("Vacaciones 2025", 40), folder("Capturas de pantalla", 3),
        spec("IMG_0001.HEIC", int(2.8 * MB), 1), spec("IMG_0002.HEIC", int(3.1 * MB), 1), spec("IMG_0003.HEIC", int(2.2 * MB), 2),
        spec("IMG_0004.HEIC", int(4.0 * MB), 2), spec("IMG_0005.HEIC", int(3.4 * MB), 5), spec("IMG_corrupto.HEIC", 9000, 6),
        spec("foto_playa.jpg", int(1.6 * MB), 9), spec("retrato.png", int(5.2 * MB), 11), spec("logo.webp", 48_000, 20),
        spec(LONG, int(2.1 * MB), 30),
        spec("Factura_octubre.pdf", 310_000, 4), spec("Informe_final.docx", 88_000, 8),
        spec("Escaneo_antiguo.pdf", int(14.5 * MB), 400, cloud=True),
        spec("clip_cumple.mp4", 67_682, 12), spec("nota_de_voz.m4a", 410_000, 7),
    ],
    norm(PICS + r"\Vacaciones 2025"): [
        spec("DSC_%04d.jpg" % i, int((1.2 + i / 10) * MB), 40 + i) for i in range(1, 7)
    ] + [folder("Sevilla", 41)],
    norm(PICS + r"\Vacaciones 2025\Sevilla"): [spec("catedral.jpg", int(2.2 * MB), 41), spec("giralda.jpg", int(2.5 * MB), 41)],
    norm(PICS + r"\Capturas de pantalla"): [spec("Captura %d.png" % i, 400_000 + i * 20_000, 3) for i in range(1, 5)],
    norm(DOCS): [folder("Trabajos", 10), spec("CV.docx", 52_000, 15), spec("Presupuesto.pdf", 220_000, 22), spec("notas.txt", 1_200, 3)],
    norm(DOCS + r"\Trabajos"): [spec("Memoria_TFG.docx", 1_900_000, 10), spec("Memoria_TFG.pdf", 2_400_000, 9)],
    norm(DESK): [spec("Acceso directo.txt", 200, 60), spec("planos.pdf", 3_100_000, 18)],
    norm(DOWN): [folder("Navaja", 1), spec("instalador.pdf", 640_000, 14), spec("audio_reunion.mp3", 5_300_000, 2)],
    norm(NAV): [folder("Desde el móvil", 0), folder("Para el móvil", 0)],
    norm(DATA): [folder("Proyectos", 100), spec("copia_seguridad.pdf", 9_800_000, 90)],
    norm(DATA + "Proyectos"): [spec("presentacion.pdf", 1_000_000, 100)],
}
PLACE_ROOTS = {norm(p["path"]) for p in PLACES}

# archivos que existen «de verdad»: subidas (ruta falsa -> ruta real) y resultados de los trabajos
UPLOADS: dict[str, dict] = {}
GENERATED: dict[str, dict] = {}
TRASHED: set[str] = set()

# ------------------------------------------------------------------ catálogo
KINDS = {
    "image": {"label": "Imagen", "exts": ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tiff", "avif"]},
    "video": {"label": "Vídeo", "exts": ["mp4", "mov", "mkv", "webm", "avi", "m4v"]},
    "audio": {"label": "Audio", "exts": ["mp3", "m4a", "wav", "flac", "ogg", "aac"]},
    "pdf": {"label": "PDF", "exts": ["pdf"]},
    "document": {"label": "Documento", "exts": ["docx", "doc", "odt", "rtf", "txt", "md"]},
}
KIND_BY_EXT = {e: k for k, v in KINDS.items() for e in v["exts"]}
THUMB_EXTS = set(KINDS["image"]["exts"]) | {"mp4", "mov", "mkv", "webm", "avi", "m4v", "pdf"}


def opt(id_, label, type_, default, **kw):
    o = {"id": id_, "label": label, "type": type_, "default": default, "min": None, "max": None, "step": None,
         "unit": "", "help": "", "choices": None, "targets": None}
    o.update(kw)
    return o


def op(id_, kind, label, description, targets=(), batch="each", accepts=None, target_accepts=None, options=()):
    return {"id": id_, "kind": kind, "label": label, "description": description, "targets": list(targets),
            "batch": batch, "accepts": accepts, "target_accepts": target_accepts or {}, "options": list(options)}


OPS = [
    op("image.convert", "image", "Convertir", "Cambia el formato de la imagen.", ["jpg", "png", "webp", "avif"], options=[
        opt("quality", "Calidad", "int", 85, min=1, max=100, step=1, unit="%", help="Más calidad pesa más.", targets=["jpg", "webp", "avif"]),
        opt("lossless", "Sin pérdida", "bool", False, help="El archivo pesa bastante más.", targets=["webp"]),
        opt("background", "Fondo de las transparencias", "choice", "white", choices=[["white", "Blanco"], ["black", "Negro"]], targets=["jpg"]),
        opt("strip", "Quitar los datos EXIF", "bool", True, help="Ubicación, cámara y fecha."),
    ]),
    op("image.resize", "image", "Cambiar tamaño", "Reduce o amplía la imagen.", [], options=[
        opt("mode", "Medir por", "choice", "width", choices=[["width", "Ancho"], ["height", "Alto"], ["percent", "Porcentaje"]]),
        opt("px", "Tamaño", "int", 1920, min=1, unit="px"),
        opt("scale", "Escala", "float", 1.0, min=0.1, max=4.0, step=0.1, unit="×"),
    ]),
    op("pdf.fromimages", "pdf", "Imágenes a PDF", "Junta las imágenes en un solo PDF.", [], batch="all", accepts=["jpg", "jpeg", "png", "webp"]),
    op("video.convert", "video", "Convertir", "Cambia el formato o el códec del vídeo.", ["mp4", "webm", "gif", "mkv"],
       target_accepts={"mkv": ["mov", "avi"]}, options=[
        opt("quality", "Calidad", "choice", "medium", choices=[["high", "Alta"], ["medium", "Media"], ["low", "Baja"]], targets=["mp4", "webm", "mkv"]),
        opt("audio", "Conservar el audio", "bool", True, targets=["mp4", "webm", "mkv"]),
        opt("fps", "Fotogramas por segundo", "int", 12, min=5, max=30, step=1, unit="fps", targets=["gif"]),
    ]),
    op("video.audio", "video", "Extraer el audio", "Saca la pista de sonido del vídeo.", ["mp3", "m4a", "wav"], options=[
        opt("bitrate", "Tasa de bits", "choice", "192", choices=[["128", "128"], ["192", "192"], ["256", "256"], ["320", "320"]], unit="kbps", targets=["mp3", "m4a"]),
        opt("normalize", "Igualar el volumen", "bool", False),
    ]),
    op("pdf.merge", "pdf", "Unir PDF", "Junta varios PDF en uno.", [], batch="all"),
    op("pdf.images", "pdf", "PDF a imágenes", "Una imagen por página.", ["png", "jpg"], options=[
        opt("dpi", "Resolución", "choice", "150", unit="ppp", choices=[[x, x] for x in ["72", "96", "150", "200", "300", "600"]]),
        opt("pages", "Páginas", "pages", "", help="Vacío: todas. Ejemplo: 1-3,5"),
    ]),
    op("pdf.compress", "pdf", "Comprimir", "Reduce el peso del PDF.", [], options=[
        opt("level", "Nivel", "choice", "medium", choices=[["low", "Suave"], ["medium", "Normal"], ["high", "Fuerte"]]),
    ]),
    op("doc.convert", "document", "Convertir", "Pasa el documento a otro formato.", ["pdf", "txt", "md"],
       target_accepts={"md": ["docx", "odt"], "txt": ["docx", "doc", "odt", "rtf"]}, options=[
        opt("page", "Tamaño de página", "choice", "a4", choices=[["a4", "A4"], ["letter", "Carta"]], targets=["pdf"]),
        opt("title", "Título del documento", "text", "", targets=["pdf"]),
    ]),
    op("audio.convert", "audio", "Convertir", "Cambia el formato del audio.", ["mp3", "m4a", "wav", "flac"], options=[
        opt("bitrate", "Tasa de bits", "choice", "192", choices=[["128", "128"], ["192", "192"], ["320", "320"]], unit="kbps", targets=["mp3", "m4a"]),
    ]),
]
OPS_BY_ID = {o["id"]: o for o in OPS}
OUT_EXT = {"image.resize": None, "pdf.fromimages": "pdf", "pdf.merge": "pdf", "pdf.compress": "pdf"}

# ------------------------------------------------------------------ entradas
def entry(path: str, name: str, is_dir: bool, size: int, mtime: float, cloud: bool = False) -> dict:
    ext = "" if is_dir or "." not in name[1:] else name.rsplit(".", 1)[-1].lower()
    e = {"name": name, "path": path, "dir": is_dir, "size": size, "mtime": mtime, "ext": ext,
         "kind": None if is_dir else KIND_BY_EXT.get(ext), "cloud": cloud}
    if not is_dir:
        q = f"p={quote(path, safe='')}&k={sig(path)}"
        e["url"] = f"/f?{q}"
        e["dl"] = f"/f?{q}&dl=1"
        if ext in THUMB_EXTS and not cloud:
            e["thumb"] = f"/thumb?{q}"
    return e


def join(base: str, name: str) -> str:
    return base.rstrip("\\") + "\\" + name


def static_entries(path: str) -> list[dict]:
    return [entry(join(path, s["name"]), s["name"], s["dir"], s["size"], s["mtime"], s["cloud"]) for s in FS.get(norm(path), [])]


def list_dir(path: str) -> list[dict] | None:
    key = norm(path)
    if key not in FS and key not in (norm(INBOX), norm(OUTBOX)) and not any(norm(dirname(p)) == key for p in GENERATED):
        return None
    out = {norm(e["path"]): e for e in static_entries(path)}
    with LOCK:
        if key == norm(INBOX):
            for p, u in UPLOADS.items():
                out[norm(p)] = entry(p, baseline(p), False, u["size"], u["mtime"])
        for p, g in GENERATED.items():
            if norm(dirname(p)) == key:
                out[norm(p)] = entry(p, baseline(p), False, g["size"], g["mtime"])
        for t in TRASHED:
            out.pop(t, None)
    return sorted(out.values(), key=lambda e: (not e["dir"], e["name"].casefold()))


def baseline(p: str) -> str:
    return p.rstrip("\\").rsplit("\\", 1)[-1]


def find_entry(path: str) -> dict | None:
    key = norm(path)
    with LOCK:
        if key in {norm(p) for p in TRASHED}:
            return None
        for p, u in UPLOADS.items():
            if norm(p) == key:
                return entry(p, baseline(p), False, u["size"], u["mtime"])
        for p, g in GENERATED.items():
            if norm(p) == key:
                return entry(p, baseline(p), False, g["size"], g["mtime"])
    for e in static_entries(dirname(path)):
        if norm(e["path"]) == key:
            return e
    return None


def allowed(path: str) -> bool:
    key = norm(path)
    return any(key == r or key.startswith(r.rstrip("\\") + "\\") for r in PLACE_ROOTS)


# ------------------------------------------------------------------ contenido falso
def png(w: int, h: int, pixels: bytes) -> bytes:
    def chunk(t: bytes, d: bytes) -> bytes:
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + pixels[y * w:(y + 1) * w] for y in range(h))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


@lru_cache(maxsize=256)
def fake_image(seed: int, side: int) -> bytes:
    cx, cy = (seed * 37 % 60 + 20) * side // 100, (seed * 53 % 50 + 25) * side // 100
    r2 = (side * (18 + seed % 14) // 100) ** 2
    px = bytearray(side * side)
    for y in range(side):
        for x in range(side):
            v = 38 + ((x * 3 + y * 2 + seed * 41) % 150)
            if (x - cx) ** 2 + (y - cy) ** 2 < r2:
                v = 255 - v
            px[y * side + x] = v
    return png(side, side, bytes(px))


def fake_pdf(title: str) -> bytes:
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"]
    stream = f"BT /F1 18 Tf 24 100 Td ({title[:30].replace('(', '').replace(')', '')}) Tj ET".encode("latin-1", "replace")
    objs += [b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream", b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out = io.BytesIO(); out.write(b"%PDF-1.4\n"); offs = []
    for i, o in enumerate(objs, 1):
        offs.append(out.tell()); out.write(b"%d 0 obj\n" % i + o + b"\nendobj\n")
    x = out.tell(); out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1))
    for o in offs:
        out.write(b"%010d 00000 n \n" % o)
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x))
    return out.getvalue()


def fake_wav() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 440 * i / 8000))) for i in range(16000)))
    return buf.getvalue()


CT = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif", "heic": "image/heic",
      "mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm", "mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav",
      "pdf": "application/pdf", "txt": "text/plain; charset=utf-8", "md": "text/markdown; charset=utf-8"}


def content_for(path: str) -> tuple[bytes, str]:
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    with LOCK:
        for p, u in UPLOADS.items():
            if norm(p) == norm(path):
                return Path(u["real"]).read_bytes(), CT.get(ext, "application/octet-stream")
    seed = int(hashlib.md5(norm(path).encode()).hexdigest()[:6], 16)
    if ext in KINDS["image"]["exts"] and ext not in ("heic", "heif", "tiff", "avif", "bmp"):
        return fake_image(seed % 97, 512), "image/png"
    if ext == "heic":
        return fake_image(seed % 97, 512), "image/png"  # el navegador lo sniffea como PNG
    if ext == "pdf":
        return fake_pdf(baseline(path)), "application/pdf"
    if ext in ("mp4", "mov", "m4v") and SAMPLE_MP4.exists():
        return SAMPLE_MP4.read_bytes(), "video/mp4"
    if ext in ("mp3", "m4a", "wav", "flac", "ogg", "aac"):
        return fake_wav(), "audio/wav"
    return ("Contenido de prueba de " + baseline(path) + "\n").encode(), CT.get(ext, "application/octet-stream")


# ------------------------------------------------------------------ trabajos
JOBS: list[dict] = []
NEXT_JOB = [0]


MOCK_ENGLISH = {
    "Cambia el formato de la imagen.": "Convert the image to another format.",
    "Más calidad pesa más.": "Higher quality makes larger files.",
    "El archivo pesa bastante más.": "Produces a much larger file.",
    "Fondo de las transparencias": "Background for transparent areas",
    "Quitar los datos EXIF": "Remove EXIF metadata",
    "Ubicación, cámara y fecha.": "Location, camera, and date.",
    "Cambiar tamaño": "Resize",
    "Reduce o amplía la imagen.": "Make the image smaller or larger.",
    "Medir por": "Resize by",
    "Ancho": "Width",
    "Alto": "Height",
    "Porcentaje": "Percentage",
    "Imágenes a PDF": "Images to PDF",
    "Junta las imágenes en un solo PDF.": "Combine images into one PDF.",
    "Cambia el formato o el códec del vídeo.": "Change the video format or codec.",
    "Baja": "Low",
    "Conservar el audio": "Keep audio",
    "Extraer el audio": "Extract audio",
    "Saca la pista de sonido del vídeo.": "Save the audio track from the video.",
    "Tasa de bits": "Bitrate",
    "Igualar el volumen": "Normalize volume",
    "Unir PDF": "Merge PDFs",
    "Junta varios PDF en uno.": "Combine multiple PDFs into one.",
    "PDF a imágenes": "PDF to images",
    "Una imagen por página.": "One image per page.",
    "ppp": "dpi",
    "Vacío: todas. Ejemplo: 1-3,5": "Leave blank for all pages. Example: 1-3,5",
    "Reduce el peso del PDF.": "Make the PDF smaller.",
    "Nivel": "Level",
    "Normal": "Standard",
    "Pasa el documento a otro formato.": "Convert the document to another format.",
    "Tamaño de página": "Page size",
    "Título del documento": "Document title",
    "Cambia el formato del audio.": "Convert the audio to another format.",
    "FFmpeg no pudo abrir el vídeo: formato no reconocido.": "FFmpeg couldn’t open the video: unrecognized format."
}


def mock_text(text: str) -> str:
    return MOCK_ENGLISH.get(text, _(text)) if language() == "en" else text


def op_label(o: dict, target: str) -> str:
    label = mock_text(o["label"])
    return _("{operation} a {target}", operation=label, target=target.upper()) if target else label


def out_names(o: dict, inputs: list[dict], target: str, opts: dict) -> list[str]:
    stem = lambda n: n.rsplit(".", 1)[0]
    if o["id"] in ("pdf.merge", "pdf.fromimages"):
        return [stem(inputs[0]["name"]) + ("_unido" if len(inputs) > 1 else "") + ".pdf"]
    if o["id"] == "pdf.images":
        return [f"{stem(i['name'])}_p{n}.{target}" for i in inputs for n in range(1, 7)]
    if o["id"] == "image.resize":
        return [stem(i["name"]) + "_redim." + i["ext"] for i in inputs]
    if o["id"] == "pdf.compress":
        return [stem(i["name"]) + "_comprimido.pdf" for i in inputs]
    return [stem(i["name"]) + "." + target for i in inputs]


def make_jobs(o: dict, inputs: list[dict], target: str, opts: dict, dest: str) -> list[dict]:
    groups = [inputs] if o["batch"] == "all" else [[i] for i in inputs]
    jobs = []
    for g in groups:
        NEXT_JOB[0] += 1
        names = out_names(o, g, target, opts)
        base = OUTBOX if dest == "inbox" else dirname(g[0]["path"])
        jobs.append({
            "id": f"j{NEXT_JOB[0]}", "op": o["id"], "target": target, "t0": time.time(), "dur": JOB_SECONDS + len(g) * 0.5,
            "fail": any("corrupto" in i["name"] for i in g), "cancelled": False, "materialized": False,
            "inputs": [{"name": i["name"], "path": i["path"]} for i in g], "out_paths": [join(base, n) for n in names],
            "created": time.time(), "finished": None, "message": "",
        })
    with LOCK:
        JOBS[:0] = reversed(jobs)
    return jobs


def job_view(j: dict) -> dict:
    t = time.time() - j["t0"]
    st, prog, err, msg, outputs = "queued", 0.0, "", "", []
    if j["cancelled"]:
        st = "cancelled"; prog = min(1.0, max(0.0, (t - 0.6) / (j["dur"] - 0.6)))
    elif j.get("seed_status"):
        st = j["seed_status"]; prog = 1.0 if st == "done" else 0.55; err = mock_text(j.get("seed_error", ""))
    elif t < 0.6:
        st = "queued"
    elif j["fail"] and t >= j["dur"] * 0.55:
        st = "error"; prog = 0.55
        err = "No se pudo leer «%s»: el archivo está dañado." % next(i["name"] for i in j["inputs"] if "corrupto" in i["name"])
    elif t < j["dur"]:
        st = "running"; prog = (t - 0.6) / (j["dur"] - 0.6)
        n = len(j["inputs"]); msg = f"{min(n, int(prog * n) + 1)} de {n}" if n > 1 else ""
    else:
        st = "done"; prog = 1.0
    if st == "done":
        materialize(j)
        with LOCK:
            outputs = [find_entry(p) for p in j["out_paths"]]
        outputs = [e for e in outputs if e]
    if st in ("done", "error", "cancelled") and j["finished"] is None:
        j["finished"] = time.time()
    return {"id": j["id"], "op": j["op"], "label": op_label(OPS_BY_ID[j["op"]], j["target"]), "status": st, "progress": None if st == "queued" else prog,
            "message": msg, "error": err, "remote": True, "inputs": j["inputs"], "outputs": outputs,
            "created": j["created"], "finished": j["finished"]}


def materialize(j: dict) -> None:
    with LOCK:
        if j["materialized"]:
            return
        j["materialized"] = True
        for i, p in enumerate(j["out_paths"]):
            GENERATED[p] = {"size": 150_000 + 37_000 * i, "mtime": time.time()}


def seed_jobs() -> None:
    now = time.time()
    done = {"id": "j-seed1", "op": "image.convert", "target": "jpg", "t0": now - 400, "dur": 5, "fail": False, "cancelled": False,
            "materialized": False, "inputs": [{"name": "IMG_0003.HEIC", "path": join(PICS, "IMG_0003.HEIC")}],
            "out_paths": [join(OUTBOX, "IMG_0003.jpg")], "created": now - 400, "finished": now - 394, "message": "", "seed_status": "done"}
    bad = {"id": "j-seed2", "op": "video.convert", "target": "mp4", "t0": now - 900, "dur": 5, "fail": True, "cancelled": False,
           "materialized": False, "inputs": [{"name": "grabacion_vieja.avi", "path": join(PICS, "grabacion_vieja.avi")}], "out_paths": [],
           "created": now - 900, "finished": now - 893, "message": "", "seed_status": "error",
           "seed_error": "FFmpeg no pudo abrir el vídeo: formato no reconocido."}
    JOBS.extend([done, bad])


# ------------------------------------------------------------------ servidor
SESSIONS: dict[str, dict] = {}
PAIR = {"fails": 0, "block_until": 0.0}
STATIC = {
    "/app.js": ("app.js", "text/javascript; charset=utf-8"), "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/pair.js": ("pair.js", "text/javascript; charset=utf-8"),
    "/i18n.js": ("../js/i18n.js", "text/javascript; charset=utf-8"),
    "/i18n/es.json": ("../i18n/es.json", "application/json; charset=utf-8"),
    "/i18n/en.json": ("../i18n/en.json", "application/json; charset=utf-8"),
    "/sw.js": ("sw.js", "text/javascript; charset=utf-8"), "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
    "/pair.html": ("pair.html", "text/html; charset=utf-8"), "/index.html": ("index.html", "text/html; charset=utf-8"),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "NavajaMock/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # silencio
        if os.environ.get("MOCK_LOG"):
            sys.stderr.write("%s %s\n" % (self.command, self.path))

    # ---- utilidades
    def session(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "nv_s" and v in SESSIONS:
                return SESSIONS[v]
        return None

    def send_json(self, code: int, data, headers=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def err(self, code: int, text: str):
        self.send_json(code, {"error": text})

    def send_bytes(self, data: bytes, ctype: str, name: str | None = None, download=False, cache="no-cache"):
        total = len(data)
        rng = self.headers.get("Range")
        start, end, code = 0, total - 1, 200
        m = re.match(r"bytes=(\d*)-(\d*)", rng or "")
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1)); end = int(m.group(2)) if m.group(2) else total - 1
            else:
                start = max(0, total - int(m.group(2)))
            end = min(end, total - 1)
            if start > end:
                self.send_response(416); self.send_header("Content-Range", f"bytes */{total}"); self.send_header("Content-Length", "0"); self.end_headers(); return
            code = 206
        chunk = data[start:end + 1]
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(chunk)))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", cache)
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        if download and name:
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(chunk)

    def host_ok(self) -> bool:
        host = (self.headers.get("Host") or "").lower()
        return host in (f"127.0.0.1:{PORT}", f"localhost:{PORT}") or host.endswith(".ts.net") or ".ts.net:" in host

    def need_session(self):
        s = self.session()
        if not s:
            self.err(401, "Sin sesión")
        return s

    def post_ok(self) -> bool:
        if self.headers.get("X-Navaja") != "1":
            self.err(403, "Petición no permitida"); return False
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).netloc != self.headers.get("Host"):
            self.err(403, "Origen no permitido"); return False
        return True

    def read_json(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return {}

    # ---- GET
    def do_HEAD(self):
        self.do_GET()

    def request_language(self):
        return browser_language(self.headers.get("Accept-Language"))

    @in_language(request_language)
    def do_GET(self):
        if not self.host_ok():
            return self.err(421, "Host no permitido")
        u = urlparse(self.path)
        path, q = u.path, parse_qs(u.query)
        if path == "/":
            name = "index.html" if self.session() else "pair.html"
            return self.send_bytes((UI / name).read_bytes(), "text/html; charset=utf-8")
        if path in STATIC:
            f, ct = STATIC[path]
            return self.send_bytes((UI / f).read_bytes(), ct)
        if path.startswith("/fonts/"):
            f = FONTS / Path(path).name
            return self.send_bytes(f.read_bytes(), "font/woff2", cache="max-age=3600") if f.is_file() else self.err(404, "No existe")
        if path in ("/icon-192.png", "/icon-512.png", "/icon.png"):
            return self.send_bytes(ICON.read_bytes(), "image/png", cache="max-age=3600")
        if path in ("/f", "/thumb"):
            return self.file_or_thumb(path, q)
        if path.startswith("/api/"):
            s = self.need_session()
            if not s:
                return
            return self.api_get(path, q, s)
        self.err(404, "No existe")

    def file_or_thumb(self, path, q):
        p = (q.get("p") or [""])[0]
        k = (q.get("k") or [""])[0]
        if not p or not hmac.compare_digest(k, sig(p)):
            return self.err(403, "Firma no válida")
        if not find_entry(p):
            return self.err(404, "No existe")
        if path == "/thumb":
            ext = p.rsplit(".", 1)[-1].lower()
            if ext not in THUMB_EXTS:
                return self.err(404, "Sin miniatura")
            side = max(64, min(512, int((q.get("s") or ["128"])[0] or 128)))
            seed = int(hashlib.md5(norm(p).encode()).hexdigest()[:6], 16) % 97
            return self.send_bytes(fake_image(seed, side), "image/png", cache="max-age=60")
        data, ct = content_for(p)
        self.send_bytes(data, ct, baseline(p), download=(q.get("dl") or [""])[0] == "1")

    def api_get(self, path, q, s):
        if path == "/api/info":
            return self.send_json(200, {"name": "Navaja", "version": "1.0.0", "pc": "ORDENADOR-DE-ANA", "device": s["device"],
                                        "upload_max": UPLOAD_MAX, "licensed": True})
        if path == "/api/catalog":
            return self.send_json(200, {
                "kinds": {k: {**v, "label": _(v["label"])} for k, v in KINDS.items()},
                "operations": [translate_operation(deepcopy(op), mock_text) for op in OPS],
            })
        if path == "/api/places":
            return self.send_json(200, {"places": [{**p, "name": _(p["name"])} for p in PLACES], "inbox": INBOX})
        if path == "/api/list":
            p = (q.get("path") or [""])[0]
            if not allowed(p):
                return self.err(403, "Esa carpeta no está permitida")
            entries = list_dir(p)
            if entries is None:
                return self.err(404, "No existe esa carpeta")
            root = norm(p) in PLACE_ROOTS
            name = next((pl["name"] for pl in PLACES if norm(pl["path"]) == norm(p)), baseline(p))
            time.sleep(float(os.environ.get("MOCK_LIST_DELAY", "0")))
            return self.send_json(200, {"path": p, "name": name, "parent": None if root else dirname(p), "entries": entries, "truncated": False})
        if path == "/api/jobs":
            with LOCK:
                views = [job_view(j) for j in JOBS][:50]
            return self.send_json(200, {"jobs": views})
        self.err(404, "No existe")

    # ---- POST
    @in_language(request_language)
    def do_POST(self):
        if not self.host_ok():
            return self.err(421, "Host no permitido")
        if not self.post_ok():
            return
        u = urlparse(self.path)
        path, q = u.path, parse_qs(u.query)
        if path == "/api/pair":
            return self.pair()
        s = self.need_session()
        if not s:
            return
        if path == "/api/logout":
            for k, v in list(SESSIONS.items()):
                if v is s:
                    del SESSIONS[k]
            return self.send_json(200, {"ok": True}, {"Set-Cookie": "nv_s=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"})
        if path == "/api/upload":
            return self.upload(q)
        if path == "/api/jobs":
            return self.new_jobs(self.read_json())
        m = re.fullmatch(r"/api/jobs/([^/]+)/cancel", path)
        if m:
            with LOCK:
                for j in JOBS:
                    if j["id"] == m.group(1):
                        j["cancelled"] = True
            return self.send_json(200, {"ok": True})
        if path == "/api/trash":
            p = self.read_json().get("path", "")
            if not norm(p).startswith(norm(NAV) + "\\") or not find_entry(p):
                return self.err(403, "Solo se pueden borrar archivos de la bandeja")
            with LOCK:
                TRASHED.add(norm(p))
            return self.send_json(200, {"ok": True})
        self.err(404, "No existe")

    def pair(self):
        body = self.read_json()
        now = time.time()
        if now < PAIR["block_until"]:
            return self.err(429, "Demasiados intentos. Espera unos minutos.")
        if body.get("code") == "123456" or body.get("token") == "demo-token-abc":
            PAIR["fails"] = 0
            sid = secrets.token_hex(16)
            device = {"id": "d_" + sid[:4], "name": (body.get("name") or "Móvil")[:40]}
            SESSIONS[sid] = {"device": device}
            return self.send_json(200, {"ok": True, "device": device},
                                  {"Set-Cookie": f"nv_s={sid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax"})
        PAIR["fails"] += 1
        if PAIR["fails"] >= 5:
            PAIR["block_until"] = now + 20; PAIR["fails"] = 0
        self.err(401, "Código incorrecto o caducado")

    def upload(self, q):
        name = (q.get("name") or [""])[0].replace("\\", "_").replace("/", "_").strip()
        if not name:
            return self.err(400, "Falta el nombre")
        if self.headers.get("Content-Length") is None:
            return self.err(411, "Falta Content-Length")
        n = int(self.headers["Content-Length"])
        if n > UPLOAD_MAX:
            return self.err(413, "Es demasiado grande")
        stem, _, ext = name.rpartition(".") if "." in name[1:] else (name, "", "")
        final, i = name, 0
        with LOCK:
            while norm(join(INBOX, final)) in {norm(p) for p in UPLOADS}:
                i += 1
                final = f"{stem} ({i}).{ext}" if ext else f"{stem} ({i})"
        real = UPLOAD_DIR / (secrets.token_hex(4) + "_" + final)
        left = n
        with open(real, "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(65536, left))
                if not chunk:
                    break
                f.write(chunk); left -= len(chunk)
                time.sleep(0.012)  # que se vea el progreso
        if left:
            return
        p = join(INBOX, final)
        with LOCK:
            UPLOADS[p] = {"real": str(real), "size": n, "mtime": time.time()}
        self.send_json(200, {"file": find_entry(p)})

    def new_jobs(self, b: dict):
        o = OPS_BY_ID.get(b.get("op"))
        if not o:
            return self.err(400, "Esa operación no existe")
        inputs = []
        for p in b.get("inputs") or []:
            e = find_entry(p)
            if not e or e["dir"]:
                return self.err(400, f"No encuentro «{baseline(p)}» en el PC")
            inputs.append(e)
        if o["accepts"] is not None:
            ok = [e for e in inputs if e["ext"] in o["accepts"]]
        else:
            ok = [e for e in inputs if e["kind"] == o["kind"]]
        if not inputs or len(ok) != len(inputs):
            return self.err(400, "Esta operación no admite esos archivos.")
        target = b.get("target") or ""
        if o["targets"] and target not in o["targets"]:
            return self.err(400, "Ese formato no está disponible para esta operación.")
        if b.get("dest") not in ("inbox", "same"):
            return self.err(400, "Falta el destino.")
        jobs = make_jobs(o, inputs, target, b.get("opts") or {}, b["dest"])
        with LOCK:
            self.send_json(200, {"jobs": [job_view(j) for j in jobs]})


def main() -> None:
    global PORT, JOB_SECONDS
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("port", nargs="?", type=int, default=8791)
    ap.add_argument("--job-seconds", type=float, default=8.0)
    a = ap.parse_args()
    PORT, JOB_SECONDS = a.port, a.job_seconds
    seed_jobs()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    srv.daemon_threads = True
    print(f"Navaja mock en http://127.0.0.1:{PORT}  (pid {os.getpid()}, subidas en {UPLOAD_DIR})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
