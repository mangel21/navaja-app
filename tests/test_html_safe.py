"""El texto que viene de fuera (etiquetas de página de un PDF, títulos del índice, notas) no debe entrar en la
interfaz como HTML sin escapar: un PDF preparado a propósito ejecutaría JavaScript dentro de Navaja.

    python -m unittest tests.test_html_safe
"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

PDFVIEW = Path(__file__).resolve().parent.parent / "ui" / "js" / "pdfview.js"


def function_source(text: str, name: str) -> str:
    m = re.search(rf"^function {name}\(.*?^}}", text, re.S | re.M)
    assert m, f"no encuentro la función {name}"
    return m.group(0)


class HtmlSafeTests(unittest.TestCase):
    def test_thumbnail_label_is_escaped(self) -> None:
        # La etiqueta de página sale del /PageLabels del PDF. Con una plantilla normal, una etiqueta
        # «<img src=x onerror=…>» llegaba a innerHTML; la plantilla html`…` la escapa.
        src = function_source(PDFVIEW.read_text(encoding="utf-8"), "renderThumbs")
        self.assertIn("doc.label(p)", src)
        self.assertIn("parts.push(html`", src)
        self.assertNotIn("parts.push(`", src)


if __name__ == "__main__":
    unittest.main()
