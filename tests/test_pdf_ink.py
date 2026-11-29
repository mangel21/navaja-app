"""Lápiz y firma del lector de PDF: trazos (Ink) y firmas (Stamp con imagen) se guardan dentro del PDF y vuelven
a leerse como anotaciones editables.

    python -m unittest tests.test_pdf_ink
"""
from __future__ import annotations

import base64
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pymupdf  # noqa: E402
from PIL import Image  # noqa: E402

from navaja import signatures  # noqa: E402
from navaja.pdfview import PdfManager  # noqa: E402
from tests.test_pdfview import make_pdf  # noqa: E402


def png_url(w=120, h=40) -> str:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for x in range(10, w - 10):
        img.putpixel((x, h // 2), (10, 10, 10, 255))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


class InkTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.pdf = self.dir / "prueba.pdf"
        make_pdf(self.pdf, rotations=(0, 0))
        self.manager = PdfManager(lambda e, p: None, self.dir / "backups", lambda: False)

    def tearDown(self) -> None:
        self.manager.close_all()
        self.tmp.cleanup()

    def reopen(self):
        self.manager.close_all()
        res = self.manager.open(str(self.pdf))
        sess = self.manager.get(res["sid"])
        sess.prepare_all()
        return sess

    def test_ink_and_stamp_round_trip(self) -> None:
        sess = self.reopen()
        sess.apply_annots([
            {"id": "nv-ink1", "page": 0, "type": "ink", "color": "#d92b2b", "width": 2,
             "strokes": [[[50, 50], [80, 70], [120, 60]], [[60, 100], [90, 110]]], "quads": [[49, 49, 121, 111]],
             "comment": "", "text": ""},
            {"id": "nv-sig1", "page": 1, "type": "stamp", "color": "#000000", "image": png_url(),
             "quads": [[100, 150, 220, 190]], "comment": "", "text": ""},
        ])
        self.assertTrue(sess.save())
        with pymupdf.open(self.pdf) as doc:
            types0 = [a.type[1] for a in doc[0].annots()]
            types1 = [a.type[1] for a in doc[1].annots()]
        self.assertIn("Ink", types0)
        self.assertIn("Stamp", types1)
        sess = self.reopen()
        ink, sig = sess.annots["nv-ink1"], sess.annots["nv-sig1"]
        self.assertEqual(ink["type"], "ink")
        self.assertEqual(len(ink["strokes"]), 2)
        self.assertAlmostEqual(ink["strokes"][0][0][0], 50, delta=0.5)
        self.assertAlmostEqual(ink["width"], 2, delta=0.01)
        self.assertEqual(sig["type"], "stamp")
        self.assertTrue(sig["image"].startswith("data:image/png;base64,"))
        self.assertEqual(sig["comment"], "")
        # Mover la firma: se rehace en su sitio nuevo, sin duplicarse.
        sess.apply_annots([{**sig, "quads": [[200, 50, 320, 90]]}])
        self.assertTrue(sess.save())
        with pymupdf.open(self.pdf) as doc:
            page = doc[1]  # que la página siga viva mientras se leen sus anotaciones (si no, PyMuPDF se cae)
            stamps = [a for a in page.annots() if a.type[1] == "Stamp"]
            self.assertEqual(len(stamps), 1)
            self.assertAlmostEqual(stamps[0].rect.x0, 200, delta=2)
        # Borrar el trazo.
        sess = self.reopen()
        sess.apply_annots([{"id": "nv-ink1", "page": 0, "deleted": True}])
        self.assertTrue(sess.save())
        with pymupdf.open(self.pdf) as doc:
            self.assertFalse([a for a in doc[0].annots() if a.type[1] == "Ink"])

    def test_signature_store(self) -> None:
        store = signatures.Store(self.dir / "firmas")
        # Imagen escaneada: fondo blanco que se vuelve transparente y se recorta al trazo.
        scan = Image.new("RGB", (600, 300), "white")
        for x in range(100, 500):
            for y in range(140, 146):
                scan.putpixel((x, y), (20, 20, 30))
        path = self.dir / "firma.jpg"
        scan.save(path)
        entry = store.add_image(str(path))
        self.assertTrue(entry["ok"], entry)
        img = Image.open(store.dir / entry["name"])
        self.assertEqual(img.mode, "RGBA")
        self.assertLess(img.width, 450)
        self.assertEqual(img.getpixel((0, 0))[3], 0)
        drawn = store.add_data_url(png_url())
        self.assertTrue(drawn["ok"])
        self.assertEqual(len(store.list()), 2)
        self.assertTrue(store.delete(entry["name"]))
        self.assertEqual(len(store.list()), 1)
        self.assertFalse(store.delete("../fuera.png"))


if __name__ == "__main__":
    unittest.main()
