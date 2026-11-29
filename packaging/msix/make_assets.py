"""Genera los iconos del paquete MSIX a partir de la marca de Navaja (la hoja de cúter de navaja/remote.py).

Uso (con el Python del entorno de compilación, que trae Pillow y las dependencias de navaja):

    python packaging/msix/make_assets.py <carpeta_assets> [--listing <carpeta>]

<carpeta_assets> recibe los PNG que el manifiesto referencia (Assets\\...). Con --listing también se escriben las
imágenes de la ficha de la Store (icono de 300 x 300 y arte de 1920 x 1080), que no van dentro del paquete.

La marca no se copia: se importa de navaja.remote (_MARK), la misma que dibuja app_icon().
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from navaja.remote import _MARK  # noqa: E402

BG = (11, 11, 12)  # mismo fondo que app_icon() y BackgroundColor del manifiesto (#0b0b0c)
INK = (237, 237, 235)
SS = 4  # supermuestreo: se dibuja al cuádruple y se reduce con LANCZOS


def render(width: int, height: int, mark: float, *, rounded: bool = False, background: bool = True) -> Image.Image:
    """Lienzo width x height con la marca centrada. `mark` es el lado de su caja como fracción del lado corto.

    rounded: esquinas redondeadas con el exterior transparente (iconos «unplated» de la barra de tareas).
    """
    w, h = width * SS, height * SS
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)
    if background:
        if rounded:
            radius = min(w, h) * 0.22
            draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=radius, fill=BG + (255,))
        else:
            draw.rectangle((0, 0, w, h), fill=BG + (255,))
    scale = min(w, h) * mark / 32
    ox, oy = (w - 32 * scale) / 2, (h - 32 * scale) / 2
    for poly in _MARK:
        draw.polygon([(ox + x * scale, oy + y * scale) for x, y in poly], fill=INK + (255,))
    return im.resize((width, height), Image.LANCZOS)


def save(im: Image.Image, path: Path, *, opaque: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if opaque:
        im = im.convert("RGB")
    im.save(path, "PNG", optimize=True)


def build_assets(out: Path) -> list[Path]:
    written: list[Path] = []

    def put(name: str, im: Image.Image, opaque: bool = False) -> None:
        path = out / name
        save(im, path, opaque=opaque)
        written.append(path)

    scales = {100: 1, 200: 2, 400: 4}

    # Icono de la lista de aplicaciones: escalas y tamaños exactos. Los «unplated» son los de la barra de tareas,
    # Alt+Tab y el menú Inicio; sin ellos Windows reduce el icono y le pone una placa detrás.
    for scale, k in scales.items():
        put(f"Square44x44Logo.scale-{scale}.png", render(44 * k, 44 * k, 0.62), opaque=True)
    for size in (16, 24, 32, 48, 256):
        put(f"Square44x44Logo.targetsize-{size}.png", render(size, size, 0.62), opaque=True)
        # Con tamaños pequeños la marca ocupa más para que se distinga.
        put(f"Square44x44Logo.targetsize-{size}_altform-unplated.png",
            render(size, size, 0.78 if size <= 32 else 0.7, rounded=True))
    put("Square44x44Logo.png", render(44, 44, 0.62), opaque=True)

    for scale, k in scales.items():
        put(f"Square150x150Logo.scale-{scale}.png", render(150 * k, 150 * k, 0.56), opaque=True)
        put(f"Wide310x150Logo.scale-{scale}.png", render(310 * k, 150 * k, 0.56), opaque=True)
        put(f"StoreLogo.scale-{scale}.png", render(50 * k, 50 * k, 0.62), opaque=True)
        put(f"SplashScreen.scale-{scale}.png", render(620 * k, 300 * k, 0.4), opaque=True)
    # Copias sin calificador: así el manifiesto encuentra el archivo aunque algo ignore resources.pri.
    put("Square150x150Logo.png", render(150, 150, 0.56), opaque=True)
    put("Wide310x150Logo.png", render(310, 150, 0.56), opaque=True)
    put("StoreLogo.png", render(50, 50, 0.62), opaque=True)
    put("SplashScreen.png", render(620, 300, 0.4), opaque=True)
    return written


def build_listing(out: Path) -> list[Path]:
    """Imágenes de la ficha de Partner Center: icono de app 1:1 (300 x 300) y arte 16:9 (1920 x 1080, sin texto)."""
    icon, hero = out / "icono-300x300.png", out / "arte-1920x1080.png"
    save(render(300, 300, 0.56), icon, opaque=True)
    save(render(1920, 1080, 0.34), hero, opaque=True)
    return [icon, hero]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("assets", type=Path, help="carpeta de salida de los iconos del paquete (Assets)")
    parser.add_argument("--listing", type=Path, help="carpeta para las imágenes de la ficha de la Store")
    args = parser.parse_args()
    files = build_assets(args.assets)
    if args.listing:
        files += build_listing(args.listing)
    print(f"{len(files)} imágenes en {args.assets}" + (f" y {args.listing}" if args.listing else ""))


if __name__ == "__main__":
    main()
