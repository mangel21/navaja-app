"""Explorador, segunda tanda (navaja/files.py): rutas, nombres, vista previa de texto, renombrado en lote,
ZIP, huellas, búsqueda con límite, accesos directos y Papelera.

    python -m unittest tests.test_files_extra
"""
from __future__ import annotations

import codecs
import hashlib
import os
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from navaja import files  # noqa: E402


class ExtraTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_parent_of_roots(self) -> None:
        self.assertEqual(files.parent_of("C:\\"), "")
        self.assertEqual(files.parent_of("C:\\Users"), "C:\\")
        self.assertEqual(files.parent_of("C:\\Users\\migue"), "C:\\Users")
        self.assertEqual(files.parent_of(r"\\servidor\recurso"), "")
        self.assertEqual(files.parent_of("\\\\servidor\\recurso\\"), "")
        self.assertIsNone(files.parent_of(""))

    def test_norm_expand_only_when_typed(self) -> None:
        odd = self.dir / "%USERNAME%"
        odd.mkdir()
        self.assertTrue(files.list_dir(str(odd))["ok"])  # una carpeta con ese nombre se abre tal cual
        self.assertNotIn("%", files.norm("%USERNAME%", expand=True))
        self.assertEqual(files.norm("..", expand=True, base=r"C:\Users\migue"), r"C:\Users")
        self.assertEqual(files.norm("Carpeta A", expand=True, base=r"C:\x"), r"C:\x\Carpeta A")
        self.assertEqual(files.norm("C:", expand=True), "C:\\")
        self.assertTrue(files.list_dir(str(self.dir / "nada")).get("missing"))

    def test_wildcards_are_anchored(self) -> None:
        q = files.compile_query("*.mp3")
        self.assertTrue(q("a.mp3"))
        self.assertFalse(q("x.mp3.bak"))
        self.assertTrue(files.compile_query("foto*")("foto 1.jpg"))
        self.assertTrue(files.compile_query("cancion")("mi cancion.mp3"))

    def test_no_copy_into_itself(self) -> None:
        src = self.dir / "a"
        (src / "b").mkdir(parents=True)
        res = files.copy_to([str(src)], str(src / "b"), quiet=True)
        self.assertFalse(res["ok"])
        self.assertFalse(files._inside(str(self.dir / "ab"), [str(src)]))

    def test_rename_case_only(self) -> None:
        (self.dir / "Foto.JPG").write_text("x")
        res = files.rename(str(self.dir / "Foto.JPG"), "foto.jpg")
        self.assertTrue(res["ok"])
        self.assertEqual(os.listdir(self.dir), ["foto.jpg"])

    def test_reserved_names(self) -> None:
        for bad in ("CON", "con.txt", "CON .txt", "LPT1.log", "nombre.", "a:b"):
            self.assertIsNotNone(files.check_name(bad), bad)
        for good in ("Concierto.txt", "conexión", "LPT10.txt"):
            self.assertIsNone(files.check_name(good), good)

    def test_peek(self) -> None:
        p = self.dir / "texto.txt"
        p.write_text("año ñandú\n" * 3, encoding="utf-8")
        res = files.peek(str(p))
        self.assertTrue(res["ok"] and not res["binary"] and not res["truncated"])
        self.assertIn("ñandú", res["text"])
        p.write_bytes(codecs.BOM_UTF16_LE + "hola €".encode("utf-16-le"))
        self.assertEqual(files.peek(str(p))["text"], "hola €")
        p.write_bytes("canción".encode("cp1252"))
        self.assertEqual(files.peek(str(p))["text"], "canción")
        p.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00")
        self.assertTrue(files.peek(str(p))["binary"])
        # Cortar a mitad de un carácter de dos bytes no rompe la decodificación.
        p.write_bytes(("a" + "ñ" * 10).encode("utf-8"))
        res = files.peek(str(p), limit=4)
        self.assertTrue(res["ok"] and res["truncated"])
        self.assertTrue(res["text"].startswith("añ"))

    def test_rename_many(self) -> None:
        a, b, c = self.dir / "a.txt", self.dir / "b.txt", self.dir / "c.txt"
        a.write_text("A")
        b.write_text("B")
        c.write_text("C")
        res = files.rename_many([[str(a), "b.txt"], [str(b), "a.txt"]])  # ciclo
        self.assertTrue(res["ok"], res)
        self.assertEqual((self.dir / "a.txt").read_text(), "B")
        self.assertEqual((self.dir / "b.txt").read_text(), "A")
        bad = files.rename_many([[str(a), "c.txt"]])  # choca con uno que no está en el lote
        self.assertFalse(bad["ok"])
        dup = files.rename_many([[str(a), "x.txt"], [str(b), "x.txt"]])
        self.assertFalse(dup["ok"])
        self.assertEqual(sorted(os.listdir(self.dir)), ["a.txt", "b.txt", "c.txt"])
        case = files.rename_many([[str(c), "C.TXT"]])
        self.assertTrue(case["ok"], case)
        self.assertIn("C.TXT", os.listdir(self.dir))

    def test_zip_roundtrip_and_slip(self) -> None:
        src = self.dir / "Proyecto"
        (src / "sub").mkdir(parents=True)
        (src / "sub" / "nota.txt").write_text("hola")
        (self.dir / "suelto.txt").write_text("x")
        res = files.make_zip([str(src), str(self.dir / "suelto.txt")], str(self.dir))
        self.assertTrue(res["ok"], res)
        with zipfile.ZipFile(res["path"]) as z:
            names = set(z.namelist())
        self.assertIn("Proyecto/sub/nota.txt", names)
        self.assertIn("suelto.txt", names)
        again = files.make_zip([str(self.dir / "suelto.txt")], str(self.dir))
        self.assertTrue(again["path"].endswith("suelto.zip"))
        out = files.unzip(res["path"], str(self.dir))
        self.assertTrue(out["ok"], out)
        self.assertEqual((Path(out["path"]) / "Proyecto" / "sub" / "nota.txt").read_text(), "hola")
        evil = self.dir / "malo.zip"
        with zipfile.ZipFile(evil, "w") as z:
            z.writestr("../fuera.txt", "x")
        self.assertFalse(files.unzip(str(evil), str(self.dir))["ok"])
        self.assertFalse((self.dir.parent / "fuera.txt").exists())
        self.assertFalse((self.dir / "malo").exists())

    def test_hash(self) -> None:
        p = self.dir / "datos.bin"
        p.write_bytes(b"navaja" * 1000)
        self.assertEqual(files.hash_file(str(p))["hash"], hashlib.sha256(b"navaja" * 1000).hexdigest())
        self.assertEqual(files.hash_file(str(p), "md5")["hash"], hashlib.md5(b"navaja" * 1000).hexdigest())  # noqa: S324
        self.assertFalse(files.hash_file(str(p), "crc")["ok"])

    def test_search_limit_and_root(self) -> None:
        for i in range(60):
            (self.dir / f"foto {i}.jpg").write_text("x")
        got: list = []
        flags: list = []

        def emit(items, done, scanned, limited=False, total=None):
            got.extend(items)
            if done:
                flags.append(limited)

        files.search(str(self.dir), "foto", emit, threading.Event(), limit=25)
        self.assertEqual(len(got), 25)
        self.assertEqual(flags, [True])
        flags.clear()
        files.search("", "foto", emit, threading.Event())
        self.assertEqual(flags, [False])

    def test_copy_created(self) -> None:
        (self.dir / "a.txt").write_text("a")
        dest = self.dir / "destino"
        dest.mkdir()
        res = files.copy_to([str(self.dir / "a.txt")], str(dest), quiet=True)
        self.assertTrue(res["ok"])
        self.assertEqual([Path(p).name for p in res["created"]], ["a.txt"])
        dup = files.copy_to([str(self.dir / "a.txt")], str(self.dir), quiet=True, duplicate=True)
        self.assertEqual(len(dup["created"]), 1)
        self.assertNotEqual(Path(dup["created"][0]).name, "a.txt")

    def test_duplicate_replaces_nothing(self) -> None:
        # Ctrl+C y Ctrl+V en la misma carpeta crea «a - copia.txt»: no se reemplaza ningún original.
        (self.dir / "a.txt").write_text("a")
        dup = files.copy_to([str(self.dir / "a.txt")], str(self.dir), quiet=True, duplicate=True)
        self.assertEqual(dup["replaced"], 0)

    def test_link(self) -> None:
        import pythoncom
        from win32com.shell import shell

        target = self.dir / "Carpeta destino"
        target.mkdir()
        lnk = self.dir / "atajo.lnk"
        pythoncom.CoInitialize()
        try:
            sl = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
            sl.SetPath(str(target))
            sl.QueryInterface(pythoncom.IID_IPersistFile).Save(str(lnk), 0)
        finally:
            pythoncom.CoUninitialize()
        res = files.link(str(lnk))
        self.assertTrue(res["ok"], res)
        self.assertTrue(res["dir"] and res["exists"])
        self.assertEqual(os.path.normcase(res["target"]), os.path.normcase(str(target)))
        self.assertFalse(files.link(str(self.dir / "nada.url"))["ok"])

    def test_untrash(self) -> None:
        p = self.dir / f"navaja-papelera-{os.getpid()}.txt"
        p.write_text("vuelve")
        self.assertTrue(files.trash([str(p)], quiet=True)["ok"])
        self.assertFalse(p.exists())
        res = files.untrash([str(p)])
        self.assertTrue(res["ok"], res)
        self.assertTrue(p.exists())
        self.assertEqual(p.read_text(), "vuelve")


if __name__ == "__main__":
    unittest.main()
