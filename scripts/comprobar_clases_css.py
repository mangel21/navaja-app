"""Busca clases CSS que dos hojas definen sin ámbito (selectores que empiezan por esa clase).

    python scripts/comprobar_clases_css.py

Todas las hojas se cargan a la vez en index.html: una `.chip` en pdfview.css pisaba los botones de formato de
Convertir y una `.dot` los puntos de Ajustes. Prefija las clases de cada vista (`pv-`, `fx-`…). Las que salgan
aquí y sean ampliaciones a propósito (`.app.focus …`, `.input.bad`) se pueden dejar.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "ui" / "css"


def leading_classes(text: str) -> set[str]:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    found = set()
    for m in re.finditer(r"([^{}]+)\{", text):
        sel = m.group(1).strip()
        if sel.startswith("@") or re.match(r"^(from|to|\d+%)", sel):
            continue
        for part in sel.split(","):
            first = re.match(r"^\.([\w-]+)", part.strip())
            if first:
                found.add(first.group(1))
    return found


def main() -> int:
    sheets = {p.name: leading_classes(p.read_text(encoding="utf-8")) for p in sorted(CSS.glob("*.css"))}
    names = list(sheets)
    clashes = 0
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            common = sorted(sheets[a] & sheets[b])
            if common:
                clashes += 1
                print(f"{a} y {b}: {', '.join(common)}")
    if not clashes:
        print("Sin clases compartidas entre hojas.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
