"""Prueba el ajuste de colisiones mediante conversiones reales de la API."""
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from navaja import api as backend


class OverwriteTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="navaja-overwrite-")
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.addCleanup(patch.stopall)
        patch.object(backend, "APP_DIR", self.folder / "settings").start()
        patch.object(backend, "SETTINGS_FILE", self.folder / "settings" / "settings.json").start()
        self.api = backend.Api()
        self.addCleanup(self.api.shutdown)
        self.source = self.folder / "foto.png"
        Image.new("RGB", (32, 24), "red").save(self.source)

    def convert(self, target="jpg", dest=None):
        result = self.api.submit("image.convert", [str(self.source)], target, {}, dest or {"mode": "same"})
        self.assertTrue(result["ok"], result)
        job_id = result["jobs"][0]["id"]
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            job = next(j for j in self.api.jobs() if j["id"] == job_id)
            if job["status"] in ("done", "error", "cancelled"):
                self.assertEqual(job["status"], "done", job)
                return Path(job["outputs"][0])
            time.sleep(0.01)
        self.fail("La conversión no terminó")

    def test_disabled_keeps_existing_and_numbers_result(self):
        existing = self.folder / "foto.jpg"
        existing.write_bytes(b"resultado anterior")
        result = self.convert()
        self.assertEqual(result.name, "foto (1).jpg")
        self.assertEqual(existing.read_bytes(), b"resultado anterior")

    def test_enabled_replaces_existing_in_selected_folder(self):
        output = self.folder / "destino"
        output.mkdir()
        existing = output / "foto.jpg"
        existing.write_bytes(b"resultado anterior")
        original = self.source.read_bytes()
        self.api.settings_set({"overwrite": True})
        result = self.convert(dest={"mode": "folder", "folder": str(output)})
        self.assertEqual(result, existing)
        with Image.open(result) as image:
            self.assertEqual(image.size, (32, 24))
            self.assertGreater(image.getpixel((0, 0))[0], 200)
        self.assertEqual(self.source.read_bytes(), original)
        self.assertFalse((output / "foto (1).jpg").exists())

    def test_same_format_never_replaces_source(self):
        original = self.source.read_bytes()
        self.api.settings_set({"overwrite": True})
        first = self.convert(target="png")
        second = self.convert(target="png")
        self.assertEqual(first, self.folder / "foto (navaja).png")
        self.assertEqual(second, first)
        self.assertEqual(self.source.read_bytes(), original)

    def test_setting_persists_and_can_be_disabled(self):
        self.api.settings_set({"overwrite": True})
        reopened = backend.Api()
        self.addCleanup(reopened.shutdown)
        self.assertIs(reopened.settings_get()["overwrite"], True)
        self.convert()
        self.api.settings_set({"overwrite": False})
        self.assertEqual(self.convert().name, "foto (1).jpg")

    def test_explicit_destination_can_override_setting(self):
        self.api.settings_set({"overwrite": True})
        self.convert()
        result = self.convert(dest={"mode": "same", "overwrite": False})
        self.assertEqual(result.name, "foto (1).jpg")


if __name__ == "__main__":
    unittest.main()
