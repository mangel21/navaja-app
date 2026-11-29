"""Genera la marca de Navaja (una hoja de cúter con sus líneas de corte).

Salidas: ui/navaja.ico (acceso directo, barra de tareas, clic derecho), ui/navaja.png
y los polígonos SVG que usa ui/index.html.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PAPER = (242, 242, 239, 255)
INK = (11, 11, 12, 255)

# Hoja en su propio eje: unas 5:1 como una de cúter, extremos y cortes a 45°.
CUTS = [0, 8, 13.5, 19, 24.5, 30]
GAP = 0.9
SLANT = 6
WIDTH = 6
ANGLE = -38


def segments() -> list[list[tuple[float, float]]]:
    polys = []
    for a, b in zip(CUTS, CUTS[1:]):
        b2 = b - GAP if b != CUTS[-1] else b
        polys.append([(a + SLANT, 0), (b2 + SLANT, 0), (b2, WIDTH), (a, WIDTH)])
    return polys


def placed(box: float, fill: float) -> list[list[tuple[float, float]]]:
    """Gira la hoja y la centra en un cuadrado de lado `box`, ocupando `fill` de él."""
    t = math.radians(ANGLE)
    rot = [[(x * math.cos(t) - y * math.sin(t), x * math.sin(t) + y * math.cos(t)) for x, y in p] for p in segments()]
    xs = [x for p in rot for x, _ in p]
    ys = [y for p in rot for _, y in p]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    s = box * fill / max(w, h)
    ox = (box - w * s) / 2 - min(xs) * s
    oy = (box - h * s) / 2 - min(ys) * s
    return [[(ox + x * s, oy + y * s) for x, y in p] for p in rot]


def svg(box: float = 32, fill: float = 0.94) -> str:
    return "".join(
        '<polygon points="' + " ".join(f"{x:.2f},{y:.2f}" for x, y in p) + '"/>' for p in placed(box, fill)
    )


def icon(size: int = 1024) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=INK)
    for p in placed(size, 0.66):
        d.polygon(p, fill=PAPER)
    return img


if __name__ == "__main__":
    big = icon()
    big.save(ROOT / "ui" / "navaja.ico", sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    big.resize((256, 256), Image.Resampling.LANCZOS).save(ROOT / "ui" / "navaja.png")
    print(svg())
