"""Firmas guardadas para el lector de PDF: PNG con fondo transparente en %APPDATA%/Navaja/firmas.

Una firma se dibuja en Navaja (llega como data URL desde un lienzo) o sale de una imagen (foto o escáner de una
firma en papel): el fondo claro se vuelve transparente y se recorta al trazo, para que encaje en cualquier documento.
"""
from __future__ import annotations

import base64
import io
import time
from pathlib import Path
from typing import Any

MAX_SIDE = 1400  # px: de sobra para imprimir y sin hinchar el PDF
MAX_KEEP = 12


class Store:
    def __init__(self, folder: Path) -> None:
        self.dir = Path(folder)

    def list(self) -> list[dict[str, Any]]:
        if not self.dir.is_dir():
            return []
        files = sorted(self.dir.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True)
        return [self._entry(p) for p in files[:MAX_KEEP]]

    def add_data_url(self, url: str) -> dict[str, Any]:
        if not isinstance(url, str) or not url.startswith("data:image/") or "," not in url:
            return {"ok": False, "error": "La firma no es una imagen."}
        try:
            raw = base64.b64decode(url.split(",", 1)[1])
        except ValueError:
            return {"ok": False, "error": "La firma no es una imagen."}
        return self._store(raw)

    def add_image(self, path: str) -> dict[str, Any]:
        try:
            raw = Path(path).read_bytes()
        except OSError as e:
            return {"ok": False, "error": f"No se ha podido leer la imagen: {e}"}
        return self._store(raw, knock_out=True)

    def delete(self, name: str) -> bool:
        target = (self.dir / str(name)).resolve()
        if target.parent != self.dir.resolve() or target.suffix.lower() != ".png" or not target.is_file():
            return False
        target.unlink()
        return True

    # ------------------------------------------------------------------------------------------------
    def _store(self, raw: bytes, knock_out: bool = False) -> dict[str, Any]:
        from PIL import Image, ImageOps

        try:
            img = Image.open(io.BytesIO(raw))
            img = ImageOps.exif_transpose(img).convert("RGBA")
        except Exception as e:  # noqa: BLE001 - cualquier formato que Pillow no entienda
            return {"ok": False, "error": f"No se ha podido abrir la imagen: {e}"}
        if knock_out:
            img = _knock_out(img)
        box = img.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
        if not box:
            return {"ok": False, "error": "La imagen está vacía: no se ve ningún trazo."}
        pad = 6
        img = img.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(img.width, box[2] + pad), min(img.height, box[3] + pad)))
        img.thumbnail((MAX_SIDE, MAX_SIDE))
        self.dir.mkdir(parents=True, exist_ok=True)
        target = self.dir / f"firma-{int(time.time() * 1000)}.png"
        img.save(target, "PNG", optimize=True)
        for old in sorted(self.dir.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True)[MAX_KEEP:]:
            old.unlink(missing_ok=True)
        return {"ok": True, **self._entry(target)}

    @staticmethod
    def _entry(path: Path) -> dict[str, Any]:
        data = base64.b64encode(path.read_bytes()).decode("ascii")
        from PIL import Image

        with Image.open(path) as im:
            w, h = im.size
        return {"name": path.name, "url": f"data:image/png;base64,{data}", "w": w, "h": h}


def _knock_out(img):
    """Papel claro → transparente; el trazo conserva su color y sus bordes suaves. El umbral sale del propio papel
    (la mediana de luminosidad), para que una foto con el papel algo gris también quede limpia."""
    from PIL import ImageOps, ImageStat

    gray = ImageOps.grayscale(img)
    paper = ImageStat.Stat(gray).median[0]
    hi = max(90, min(250, paper - 18))  # a partir de aquí, papel
    lo = max(0, hi - 70)  # por debajo, tinta del todo
    span = max(1, hi - lo)
    alpha = gray.point(lambda v: 255 if v <= lo else 0 if v >= hi else int(255 * (hi - v) / span))
    old = img.getchannel("A")
    from PIL import ImageChops

    img.putalpha(ImageChops.multiply(alpha, old))
    return img
