"""Lector de PDF (navaja/pdfview.py): abrir, pintar, texto, búsqueda y anotaciones con guardado.

    python -m unittest tests.test_pdfview
"""
from __future__ import annotations

import io
import ast
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pymupdf  # noqa: E402
from PIL import Image  # noqa: E402

from navaja.pdfview import NeedsPassword, PdfManager  # noqa: E402


def make_pdf(path: Path, rotations=(0, 90)) -> None:
    doc = pymupdf.open()
    for i, rot in enumerate(rotations):
        page = doc.new_page(width=400, height=300)
        page.insert_text((40, 80), f"Hola mundo esto es la pagina {i + 1}", fontsize=14)
        page.insert_text((40, 120), "Segunda linea con otro texto de prueba", fontsize=14)
        page.set_rotation(rot)
    doc.set_toc([[1, "Inicio", 1], [2, "Segunda", 2]])
    doc.save(path)
    doc.close()


class PdfViewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.pdf = self.dir / "prueba.pdf"
        make_pdf(self.pdf)
        self.events: list[tuple[str, object]] = []
        self.manager = PdfManager(lambda e, p: self.events.append((e, p)), self.dir / "backups", lambda: False)
        res = self.manager.open(str(self.pdf))
        self.assertTrue(res["ok"], res)
        self.info = res
        self.sess = self.manager.get(res["sid"])

    def tearDown(self) -> None:
        self.manager.close_all()
        self.tmp.cleanup()

    def test_info(self) -> None:
        self.assertTrue(self.info["loading"])
        self.assertEqual(self.sess._prepared, {0})
        self.sess.prepare_all()
        self.info = self.sess.info()
        self.assertEqual(self.info["pages"], 2)
        self.assertEqual(self.info["sizes"], [[400, 300], [300, 400]])  # la segunda va girada 90°
        self.assertEqual(self.info["toc"], [[1, "Inicio", 1], [2, "Segunda", 2]])
        self.assertIsNone(self.info["labels"])

    def test_render_sizes_and_clip(self) -> None:
        data, mime = self.sess.render(0, 1.5)
        self.assertEqual(mime, "image/jpeg")
        self.assertEqual(Image.open(io.BytesIO(data)).size, (600, 450))
        data, _ = self.sess.render(1, 2, None, "png")
        self.assertEqual(Image.open(io.BytesIO(data)).size, (600, 800))
        # un recorte de la página girada coincide con el mismo trozo de la página entera
        full = Image.open(io.BytesIO(self.sess.render(1, 2, None, "png")[0])).convert("L")
        part = Image.open(io.BytesIO(self.sess.render(1, 2, (50, 60, 150, 160), "png")[0])).convert("L")
        self.assertEqual(part.size, (200, 200))
        crop = full.crop((100, 120, 300, 320))
        diff = sum(abs(a - b) for a, b in zip(part.getdata(), crop.getdata())) / (200 * 200)
        self.assertLess(diff, 3, "el recorte no cae donde debe en una página girada")

    def test_words_follow_what_is_drawn(self) -> None:
        for pno in (0, 1):
            words = json.loads(self.sess.words_json(pno))["w"]
            self.assertGreater(len(words), 8)
            img = Image.open(io.BytesIO(self.sess.render(pno, 2, None, "png")[0])).convert("L")
            x0, y0, x1, y1 = (round(c * 2) for c in words[0][:4])
            box = img.crop((x0, y0, x1, y1))
            dark = sum(1 for v in box.getdata() if v < 128)
            self.assertGreater(dark, 20, f"la primera palabra de la página {pno + 1} no está donde dice su caja")
            # y una zona lejos del texto está en blanco
            far = img.crop((img.width - 60, img.height - 60, img.width - 10, img.height - 10))
            self.assertEqual(sum(1 for v in far.getdata() if v < 128), 0)

    def test_search(self) -> None:
        res = self.sess.search("segunda")
        self.assertIsNone(res["next"])
        self.assertEqual([h["p"] for h in res["hits"]], [0, 1])
        hit = res["hits"][1]
        words = json.loads(self.sess.words_json(1))["w"]
        near = [w for w in words if w[0] <= hit["r"][2] and w[2] >= hit["r"][0] and w[1] <= hit["r"][3] and w[3] >= hit["r"][1]]
        self.assertTrue(any(w[4].lower() == "segunda" for w in near), "el resultado no cae sobre la palabra en la página girada")
        self.assertEqual(hit["s"][1].lower(), "segunda")
        self.assertEqual(self.sess.search("zzzzqq")["hits"], [])

    def test_annotations_roundtrip(self) -> None:
        words = {p: json.loads(self.sess.words_json(p))["w"] for p in (0, 1)}
        items = []
        for pno in (0, 1):
            w = words[pno][:3]
            quad = [min(x[0] for x in w), min(x[1] for x in w), max(x[2] for x in w), max(x[3] for x in w)]
            items.append({"id": f"nv-a{pno}", "page": pno, "type": "highlight", "color": "#8fe388", "quads": [quad],
                          "text": " ".join(x[4] for x in w), "comment": f"comentario {pno}"})
        items.append({"id": "nv-u", "page": 0, "type": "underline", "color": "#7ec8ff", "quads": [words[0][3][:4]], "text": "x", "comment": ""})
        items.append({"id": "nv-n", "page": 0, "type": "note", "color": "#ffe14d", "point": [300, 40], "comment": "una nota"})
        before = self.pdf.read_bytes()
        self.sess.apply_annots(items)
        self.assertTrue(self.sess.save())
        after = self.pdf.read_bytes()
        self.assertTrue(after.startswith(before[:2000]), "el contenido original debe quedar intacto (guardado incremental)")
        self.assertGreater(len(after), len(before))
        self.assertTrue(list((self.dir / "backups").glob("*.pdf")), "debe haber copia de seguridad")
        self.assertFalse([p for p in self.dir.iterdir() if p.name.startswith(".")], "no deben quedar temporales")

        # otro lector (PyMuPDF directo) ve las anotaciones reales
        doc = pymupdf.open(self.pdf)
        kinds = sorted(a.type[1] for p in doc for a in p.annots())
        self.assertEqual(kinds, ["Highlight", "Highlight", "Text", "Underline"])
        doc.close()

        # y al volver a abrir llegan en las mismas coordenadas de lo que se ve
        self.manager.close(self.info["sid"])
        again = self.manager.open(str(self.pdf))
        self.manager.get(again["sid"]).prepare_all()
        again = self.manager.get(again["sid"]).info()
        got = {a["id"]: a for a in again["annots"]}
        for pno in (0, 1):
            a = got[f"nv-a{pno}"]
            self.assertEqual((a["type"], a["color"], a["comment"]), ("highlight", "#8fe388", f"comentario {pno}"))
            for have, want in zip(a["quads"][0], items[pno]["quads"][0]):
                self.assertAlmostEqual(have, want, delta=1.5, msg=f"página {pno + 1}: la anotación se movió al guardarla")
            self.assertTrue(a["text"].lower().startswith("hola"), a["text"])
        self.assertEqual(got["nv-n"]["comment"], "una nota")
        # lo que dibuja la interfaz no sale también en la imagen de la página
        sess = self.manager.get(again["sid"])
        with_ann = Image.open(io.BytesIO(sess.render(0, 1, None, "png")[0])).convert("RGB")
        self.assertEqual(with_ann.getpixel((42, 66)), (255, 255, 255), "las anotaciones no deben pintarse en la página")

        # editar y borrar
        sess.apply_annots([{**got["nv-a0"], "comment": "cambiado", "color": "#ff9ec4"}, {"id": "nv-u", "deleted": True}])
        self.assertTrue(sess.save())
        doc = pymupdf.open(self.pdf)
        notes = {a.info["name"]: a for p in doc for a in p.annots()}
        self.assertEqual(notes["nv-a0"].info["content"], "cambiado")
        self.assertNotIn("nv-u", notes)
        doc.close()

    def test_password(self) -> None:
        locked = self.dir / "secreto.pdf"
        doc = pymupdf.open(self.pdf)
        doc.save(locked, encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="abc", owner_pw="abc")
        doc.close()
        res = self.manager.open(str(locked))
        self.assertEqual((res["ok"], res.get("needs_password")), (False, True))
        res = self.manager.open(str(locked), "mal")
        self.assertTrue(res.get("wrong"))
        res = self.manager.open(str(locked), "abc")
        self.assertTrue(res["ok"])
        self.assertEqual(res["pages"], 2)

    def test_reload_after_external_change(self) -> None:
        make_pdf(self.pdf, rotations=(0, 0, 0))
        res = self.manager.reload(self.info["sid"])
        self.assertTrue(res["ok"])
        self.assertEqual(res["pages"], 3)
        self.assertGreater(res["rev"], self.info["rev"])

    def note(self, comment="primera") -> dict:
        return {"id": "nv-race", "page": 0, "type": "note", "point": [30, 30], "comment": comment}

    def test_concurrent_edit_remains_pending(self) -> None:
        self.sess.apply_annots([self.note()])
        entered, resume = threading.Event(), threading.Event()
        write = self.sess._write
        def delayed(snapshot, ids):
            entered.set()
            if not resume.wait(5):
                raise RuntimeError("La prueba no liberó el guardado")
            write(snapshot, ids)
        result = []
        with patch.object(self.sess, "_write", side_effect=delayed):
            worker = threading.Thread(target=lambda: result.append(self.sess.save()))
            worker.start()
            self.assertTrue(entered.wait(5))
            self.sess.apply_annots([self.note("segunda")])
            resume.set()
            worker.join(5)
        self.assertEqual(result, [False])
        self.assertIn("nv-race", self.sess.touched)
        self.assertTrue(self.sess.save())
        with pymupdf.open(self.pdf) as doc:
            self.assertEqual(doc[0].first_annot.info["content"], "segunda")
            self.assertEqual(len(list(doc[0].annots())), 1)

    def test_concurrent_delete_is_not_cleaned_early(self) -> None:
        self.sess.apply_annots([self.note()])
        write = self.sess._write
        def delayed(snapshot, ids):
            self.sess.apply_annots([{"id": "nv-race", "deleted": True}])
            write(snapshot, ids)
        with patch.object(self.sess, "_write", side_effect=delayed):
            self.assertFalse(self.sess.save())
        self.assertIn("nv-race", self.sess.annots)
        self.assertTrue(self.sess.save())
        with pymupdf.open(self.pdf) as doc:
            self.assertIsNone(doc[0].first_annot)

    def test_failed_close_retains_document_and_session(self) -> None:
        self.sess.apply_annots([self.note()])
        with patch.object(self.sess, "_write", side_effect=OSError("solo lectura")):
            self.assertFalse(self.manager.close(self.sess.sid))
        self.assertIs(self.manager.get(self.sess.sid), self.sess)
        self.assertIsNotNone(self.sess.doc)
        self.assertTrue(self.sess.touched)
        self.assertTrue(self.manager.close(self.sess.sid))

    def test_reload_preserves_pending_annotations(self) -> None:
        self.sess.apply_annots([self.note()])
        result = self.manager.reload(self.sess.sid)
        self.assertFalse(result["ok"])
        self.assertEqual(self.sess.annots["nv-race"]["comment"], "primera")
        with self.assertRaises(RuntimeError):
            self.sess.load()
        self.assertTrue(self.sess.touched)

    def test_external_change_creates_annotated_copy(self) -> None:
        self.sess.apply_annots([self.note()])
        make_pdf(self.pdf, rotations=(0, 0, 0))
        changed = self.pdf.read_bytes()
        self.assertFalse(self.sess.save())
        self.assertEqual(self.pdf.read_bytes(), changed)
        copies = list(self.dir.glob("prueba - anotaciones *.pdf"))
        self.assertEqual(len(copies), 1)
        with pymupdf.open(copies[0]) as doc:
            self.assertEqual(doc.page_count, 2)
            self.assertEqual(doc[0].first_annot.info["content"], "primera")
        self.assertIn(str(copies[0]), self.sess.error)
        # Restaurar el original permite terminar sin generar más copias en tearDown.
        self.sess.stat = (self.pdf.stat().st_mtime_ns, self.pdf.stat().st_size)

    def test_external_change_during_write_is_preserved(self) -> None:
        self.sess.apply_annots([self.note()])
        changed = []
        def external_change():
            make_pdf(self.pdf, rotations=(0, 0, 0))
            changed.append(self.pdf.read_bytes())
        with patch.object(self.sess, "_backup_once", side_effect=external_change):
            self.assertFalse(self.sess.save())
        self.assertEqual(self.pdf.read_bytes(), changed[0])
        self.assertTrue(list(self.dir.glob("prueba - anotaciones *.pdf")))
        self.sess.stat = (self.pdf.stat().st_mtime_ns, self.pdf.stat().st_size)

    def test_backup_failure_is_visible_and_retryable(self) -> None:
        self.sess.apply_annots([self.note()])
        original = self.pdf.read_bytes()
        with patch("navaja.pdfview.shutil.copyfile", side_effect=OSError("sin espacio")):
            with self.assertRaises(OSError):
                self.sess._backup_once()
        self.assertFalse(self.sess._backed_up)
        with patch.object(self.sess, "_backup_once", side_effect=OSError("sin espacio")):
            self.assertFalse(self.sess.save())
        self.assertEqual(self.pdf.read_bytes(), original)
        self.assertTrue(self.sess.save())
        self.assertTrue(self.sess._backed_up)

    def test_copy_includes_unsaved_edits_and_deletions(self) -> None:
        self.sess.apply_annots([self.note()])
        self.assertTrue(self.sess.save())
        self.sess.apply_annots([self.note("última"), {**self.note("otra"), "id": "nv-extra", "page": 1}])
        original = self.pdf.read_bytes()
        target = self.dir / "copia.pdf"
        self.sess.save_copy(target)
        self.assertEqual(self.pdf.read_bytes(), original)
        with pymupdf.open(target) as doc:
            self.assertEqual(doc[0].first_annot.info["content"], "última")
            self.assertEqual(doc[1].first_annot.info["content"], "otra")
        self.sess.apply_annots([{"id": "nv-race", "deleted": True}])
        self.sess.save_copy(target)
        with pymupdf.open(target) as doc:
            self.assertIsNone(doc[0].first_annot)
        with self.assertRaises(ValueError):
            self.sess.save_copy(self.pdf)

    def test_copy_api_does_not_require_saving_original(self) -> None:
        # Probar el método real sin arrancar ventanas ni cargar motores ajenos al PDF.
        source = ast.parse((Path(__file__).resolve().parent.parent / "navaja/api.py").read_text(encoding="utf-8"))
        api_class = next(node for node in source.body if isinstance(node, ast.ClassDef) and node.name == "Api")
        method = next(node for node in api_class.body if isinstance(node, ast.FunctionDef) and node.name == "pdf_save_copy")
        namespace = {"Path": Path, "Any": object}
        exec(compile(ast.Module(body=[method], type_ignores=[]), "pdf_save_copy", "exec"), namespace)
        target = self.dir / "desde-api.pdf"
        win = SimpleNamespace(create_file_dialog=lambda *args, **kwargs: str(target))
        api = SimpleNamespace(_pdf=self.manager, _window=win, _any_window=lambda: win)
        self.sess.apply_annots([self.note("sin guardar")])
        with patch.dict(sys.modules, {"webview": SimpleNamespace(FileDialog=SimpleNamespace(SAVE=1))}), patch.object(self.sess, "save", side_effect=OSError("solo lectura")):
            res = namespace["pdf_save_copy"](api, self.sess.sid)
            self.assertTrue(res["ok"], res)
            with pymupdf.open(target) as doc:
                self.assertEqual(doc[0].first_annot.info["content"], "sin guardar")
            with patch.object(self.sess, "save_copy", side_effect=RuntimeError("error al anotar")):
                res = namespace["pdf_save_copy"](api, self.sess.sid)
                self.assertFalse(res["ok"])
                self.assertIn("error al anotar", res["error"])

    def test_password_copy_keeps_annotations_and_encryption(self) -> None:
        locked = self.dir / "protegido.pdf"
        with pymupdf.open(self.pdf) as doc:
            doc.save(locked, encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="abc", owner_pw="abc")
        info = self.manager.open(str(locked), "abc")
        sess = self.manager.get(info["sid"])
        sess.apply_annots([self.note("privada")])
        target = self.dir / "copia-protegida.pdf"
        sess.save_copy(target)
        with pymupdf.open(target) as doc:
            self.assertTrue(doc.needs_pass)
            self.assertTrue(doc.authenticate("abc"))
            self.assertEqual(doc[0].first_annot.info["content"], "privada")

    def test_large_pdf_autosave_batches_for_five_seconds(self) -> None:
        self.sess.stat = (self.sess.stat[0], 51 * 1024 * 1024)
        with patch.object(self.manager, "autosave", return_value=True), patch("navaja.pdfview.threading.Timer") as timer:
            self.sess.schedule_save()
            timer.assert_called_once_with(5.0, self.sess.save)
        self.sess._timer = None
        st = self.pdf.stat()
        self.sess.stat = (st.st_mtime_ns, st.st_size)

    def test_first_render_completes_metadata_in_background(self) -> None:
        done = threading.Event()
        original_emit = self.manager.emit
        def emit(event, data):
            original_emit(event, data)
            if event == "pdf-ready":
                done.set()
        self.manager.emit = emit
        self.sess.render(0, 1)
        self.assertTrue(done.wait(5))
        info = next(data for event, data in self.events if event == "pdf-ready")
        self.assertFalse(info["loading"])
        self.assertEqual(info["sizes"], [[400, 300], [300, 400]])

    def test_restoring_last_page_still_publishes_metadata(self) -> None:
        done = threading.Event()
        self.manager.emit = lambda event, info: done.set() if event == "pdf-ready" else None
        # La segunda página completa el barrido por sí sola: aun así debe avisar.
        self.sess.render(1, 1)
        self.assertTrue(done.wait(5))
        self.assertEqual(self.sess.info()["sizes"], [[400, 300], [300, 400]])


if __name__ == "__main__":
    unittest.main()
