"""Contratos de idioma de la interfaz y los motores."""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from string import Formatter
from unittest.mock import patch

from navaja.engines import load_all
from navaja.i18n import _, browser_language, desktop_language, msg, using_language
from navaja.jobs import Job, size_change
from navaja.registry import catalog

UI = Path(__file__).resolve().parents[1] / "ui"


class LanguageTest(unittest.TestCase):
    def test_translation_and_spanish_fallback(self):
        self.assertEqual(_("Convertir"), "Convertir")
        with using_language("en"):
            self.assertEqual(_("Convertir"), "Convert")
            self.assertEqual(_("Mensaje nuevo para {name}", name="Ana"), "Mensaje nuevo para Ana")
            self.assertEqual(str(msg("Operación desconocida: {op_id}", op_id="test")), "Unknown operation: test")
        self.assertEqual(_("Convertir"), "Convertir")

    def test_language_selection(self):
        for system in ("en", "es"):
            with patch("navaja.i18n.system_language", return_value=system):
                self.assertEqual(desktop_language("auto"), system)
                self.assertEqual(desktop_language("es"), "es")
                self.assertEqual(desktop_language("en"), "en")
        self.assertEqual(browser_language("es-MX,en;q=0.9"), "es")
        self.assertEqual(browser_language("fr-FR,es;q=0.9"), "en")

    def test_same_job_in_two_languages(self):
        job = Job("j1", "image.compress", ["Imagen.jpg"], None, {}, msg("Comprimir"))
        job._message = size_change(2048, 1536)
        job.error = msg("No se puede abrir la imagen ({e}).", e="Imagen.jpg")
        with using_language("en"):
            public = job.public()
            self.assertEqual(public["label"], "Compress")
            self.assertIn("1.5 KB", public["message"])
            self.assertIn("Can’t open the image (Imagen.jpg)", public["error"])
        self.assertIn("1,5 KB", job.public()["message"])
        self.assertEqual(job.public()["label"], "Comprimir")

    def test_catalog_changes_labels_and_preserves_data(self):
        load_all()
        original = catalog()
        with using_language("en"):
            english = catalog()
        self.assertEqual(english["kinds"]["video"]["label"], "Video")
        ops = {op["id"]: op for op in english["operations"]}
        self.assertEqual(ops["pdf.unlock"]["label"], "Remove password")
        self.assertEqual(ops["pdf.unlock"]["options"][0]["label"], "Password")
        mode = next(o for o in ops["video.convert"]["options"] if o["id"] == "mode")
        self.assertIn(("copy", "Copy streams"), mode["choices"])
        self.assertEqual(catalog(), original)

    def test_ui_catalogs_have_same_keys_forms_and_variables(self):
        es, en = (json.loads((UI / "i18n" / f"{lang}.json").read_text(encoding="utf-8")) for lang in ("es", "en"))
        self.assertEqual(es.keys(), en.keys())
        fields = lambda value: set(re.findall(r"\{(\w+)\}", value))
        for key, value in es.items():
            with self.subTest(key=key):
                self.assertIs(type(value), type(en[key]))
                if isinstance(value, dict):
                    self.assertEqual(value.keys(), en[key].keys())
                    for form, text in value.items():
                        self.assertEqual(fields(text), fields(en[key][form]))
                else:
                    self.assertEqual(fields(value), fields(en[key]))
        for path in [*(UI / "js").rglob("*.js"), *(UI / "remote").glob("*.js"), *UI.glob("*.html"), *(UI / "remote").glob("*.html")]:
            source = path.read_text(encoding="utf-8")
            used = re.findall(r'\b(?:t|plural)\("([\w.]+)"|data-i18n(?:-[\w-]+)?="([\w.]+)"', source)
            self.assertEqual({call or attr for call, attr in used} - es.keys(), set(), str(path))

    def test_python_catalog_keeps_placeholders(self):
        table = json.loads((UI / "i18n" / "python-en.json").read_text(encoding="utf-8"))
        fields = lambda value: {field for _, field, _, _ in Formatter().parse(value) if field is not None}
        for source, translation in table.items():
            with self.subTest(source=source):
                self.assertEqual(fields(source), fields(translation))

    def test_js_has_no_untranslated_spanish_literals(self):
        # Aviso simple para acentos y frases frecuentes. Los identificadores y comentarios quedan fuera.
        spanish = re.compile(r"[áéíóúüñ¿¡]|\b(?:archivos|páginas|carpeta|guardar|quitar|añadir|listo|ajustes)\b", re.I)
        for path in [*(UI / "js").rglob("*.js"), *(UI / "remote").glob("*.js")]:
            source = path.read_text(encoding="utf-8")
            source = re.sub(r"/\*[\s\S]*?\*/|(?:^|\s)//[^\n]*", "", source)
            for index, line in enumerate(source.splitlines(), 1):
                self.assertIsNone(spanish.search(line), f"{path}:{index}: {line.strip()}")
