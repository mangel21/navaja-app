"""Añade iconos de Lucide (ISC) a ui/js/icons.js sin tocar los que ya hay.

    python scripts/anadir_iconos.py underline strikethrough search ...

Descarga cada SVG de lucide-static (misma versión que el resto), se queda con el contenido
interior y lo mete en el objeto PATHS. Avisa de los nombres que no existen.
"""
from __future__ import annotations

import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

VERSION = "1.64.0"
TARGET = Path(__file__).resolve().parent.parent / "ui" / "js" / "icons.js"


def fetch(name: str) -> str | None:
    url = f"https://unpkg.com/lucide-static@{VERSION}/icons/{name}.svg"
    try:
        with urllib.request.urlopen(url, timeout=20) as r:
            svg = r.read().decode("utf-8")
    except urllib.error.HTTPError:
        return None
    inner = svg.split(">", 2)[-1] if False else re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1)
    inner = re.sub(r"\s*/>", "/>", inner)
    return " ".join(line.strip() for line in inner.strip().splitlines() if line.strip())


def main(names: list[str]) -> None:
    text = TARGET.read_text(encoding="utf-8")
    have = set(re.findall(r'^\s*"([a-z0-9-]+)":', text, re.M))
    added, missing = [], []
    lines = []
    for name in names:
        if name in have:
            continue
        body = fetch(name)
        if body is None:
            missing.append(name)
            continue
        escaped = body.replace("\\", "\\\\").replace('"', '\\"')
        lines.append(f'  "{name}": "{escaped}",')
        added.append(name)
    if lines:
        text = text.replace("\n};\n", "\n" + "\n".join(lines) + "\n};\n", 1)
        TARGET.write_text(text, encoding="utf-8")
    print("añadidos:", " ".join(added) or "ninguno")
    if missing:
        print("no existen:", " ".join(missing))


if __name__ == "__main__":
    main(sys.argv[1:])
