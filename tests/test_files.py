"""Explorador (navaja/files.py): listados, nombres, operaciones, búsqueda y vigilancia.

    python -m unittest tests.test_files
"""
from __future__ import annotations

import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from navaja import files  # noqa: E402


class FilesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        (self.dir / "Carpeta").mkdir()
        (self.dir / "Canción final.txt").write_text("hola")
        (self.dir / "Carpeta" / "dentro.md").write_text("x" * 10)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_list(self) -> None:
        res = files.list_dir(str(self.dir))
        self.assertTrue(res["ok"])
        by = {i[0]: i for i in res["items"]}
        self.assertTrue(by["Carpeta"][1] & files.F_DIR)
        self.assertEqual(by["Canción final.txt"][2], 4)
        self.assertFalse(files.list_dir(str(self.dir / "nada"))["ok"])
        self.assertTrue(files.list_dir(str(self.dir / "Canción final.txt")).get("is_file"))
        self.assertEqual(files.list_dir("")["items"], [])

    def test_names(self) -> None:
        self.assertIsNotNone(files.check_name("a:b"))
        self.assertIsNotNone(files.check_name("con"))
        self.assertIsNotNone(files.check_name("fin."))
        self.assertIsNone(files.check_name("bien hecho.pdf"))

    def test_rename_make(self) -> None:
        a = str(self.dir / "Canción final.txt")
        self.assertTrue(files.rename(a, "otra.txt")["ok"])
        self.assertFalse(files.rename(str(self.dir / "otra.txt"), "Carpeta")["ok"])
        self.assertTrue(files.rename(str(self.dir / "otra.txt"), "OTRA.txt")["ok"])  # solo mayúsculas
        n1 = files.make_dir(str(self.dir))["path"]
        n2 = files.make_dir(str(self.dir))["path"]
        self.assertNotEqual(n1, n2)
        self.assertTrue(files.make_file(str(self.dir))["ok"])

    def test_search(self) -> None:
        out: list = []
        done = threading.Event()

        def emit(items, finished, scanned, limited=False, total=None):
            out.extend(items)
            if finished:
                done.set()

        files.search(str(self.dir), "cancion", emit, threading.Event())
        self.assertTrue(done.is_set())
        self.assertEqual([i[0] for i in out], ["Canción final.txt"])
        out.clear()
        files.search(str(self.dir), "*.md", emit, threading.Event())
        self.assertEqual([i[0] for i in out], ["dentro.md"])

    def test_search_totals(self) -> None:
        """La segunda búsqueda en una carpeta (o en una subcarpeta) ya sabe cuántas entradas va a revisar."""
        for i in range(3):
            sub = self.dir / "Carpeta" / f"sub{i}"
            sub.mkdir()
            for k in range(5):
                (sub / f"f{k}.txt").write_text("x")
        counts = files.SearchCounts(self.dir / "totales.json")
        counts.MIN = 1
        seen: list = []

        def emit(items, finished, scanned, limited=False, total=None):
            seen.append((finished, scanned, total))

        self.assertIsNone(counts.get(str(self.dir), False))  # la primera vez no se sabe
        files.search(str(self.dir), "nada", emit, threading.Event(), counts=counts)
        first_total = seen[-1][1]
        self.assertEqual(seen[-1][2], first_total)  # al terminar, el total es lo revisado
        self.assertEqual(counts.get(str(self.dir), False), first_total)
        self.assertEqual(counts.get(str(self.dir / "Carpeta"), False), 1 + 3 + 15)  # dentro.md, 3 subcarpetas, 15 archivos
        self.assertEqual(counts.get(str(self.dir / "Carpeta" / "sub1"), False), 5)
        self.assertIsNone(counts.get(str(self.dir), True))  # con ocultos es otra cuenta
        # Con tandas intermedias, la segunda búsqueda las manda ya con el total aprendido.
        seen.clear()
        real = files.time.monotonic
        tick = iter(range(10**6))
        files.time.monotonic = lambda: next(tick) * 0.2
        try:
            files.search(str(self.dir / "Carpeta"), "nada", emit, threading.Event(), counts=counts)
        finally:
            files.time.monotonic = real
        self.assertGreater(len(seen), 2)
        self.assertTrue(all(total == 19 for _, _, total in seen))
        # Persiste: otra instancia lo lee del disco.
        self.assertEqual(files.SearchCounts(self.dir / "totales.json").get(str(self.dir / "Carpeta"), False), 19)
        # Una búsqueda cancelada no enseña nada.
        stop = threading.Event()
        stop.set()
        counts2 = files.SearchCounts(None)
        files.search(str(self.dir), "nada", emit, stop, counts=counts2)
        self.assertIsNone(counts2.get(str(self.dir), False))

    def test_search_progress_without_matches(self) -> None:
        """El contador de revisados avanza aunque no se encuentre nada (antes solo se avisaba con resultados)."""
        for i in range(40):
            (self.dir / f"x{i}.txt").write_text("x")
        calls: list = []
        real = files.time.monotonic
        tick = iter(range(10**6))
        files.time.monotonic = lambda: next(tick) * 0.2  # cada entrada «tarda» 0,2 s
        try:
            files.search(str(self.dir), "nada", lambda *a: calls.append(a), threading.Event())
        finally:
            files.time.monotonic = real
        partial = [c for c in calls if not c[1]]
        self.assertGreater(len(partial), 10)
        self.assertEqual([c[0] for c in partial], [[]] * len(partial))
        self.assertTrue(all(b[2] >= a[2] for a, b in zip(partial, partial[1:])))

    def test_clipboard_roundtrip(self) -> None:
        paths = [str(self.dir / "Canción final.txt"), str(self.dir / "Carpeta")]
        self.assertTrue(files.clip_set(paths, cut=True))
        got = files.clip_get()
        self.assertEqual([p.lower() for p in got["paths"]], [p.lower() for p in paths])
        self.assertTrue(got["cut"])
        files.clip_set(paths, cut=False)
        self.assertFalse(files.clip_get()["cut"])

    def test_copy_move_trash(self) -> None:
        dest = self.dir / "destino"
        dest.mkdir()
        src = str(self.dir / "Canción final.txt")
        self.assertTrue(files.copy_to([src], str(dest), quiet=True)["ok"])
        self.assertTrue((dest / "Canción final.txt").exists())
        self.assertTrue(files.move_to([src], str(self.dir / "Carpeta"), quiet=True)["ok"])
        self.assertFalse(Path(src).exists())
        self.assertTrue(files.trash([str(dest)], quiet=True)["ok"])
        self.assertFalse(dest.exists())

    def test_watcher(self) -> None:
        hits: list[str] = []
        w = files.DirWatcher(hits.append)
        w.watch(str(self.dir))
        time.sleep(0.3)
        (self.dir / "nuevo.txt").write_text("a")
        for _ in range(30):
            if hits:
                break
            time.sleep(0.1)
        w.stop()
        self.assertTrue(hits)


if __name__ == "__main__":
    unittest.main()
