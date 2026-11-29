"""Vista Abrir: servidor local de archivos, forma de onda, metadatos y cola de la carpeta."""
import shutil
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

from navaja import api as backend
from navaja import tools, viewer

FIXTURES = Path(__file__).parent / "fixtures" / "audio"


def get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=20) as res:
        return res.status, dict(res.headers), res.read()


def make_mp3(path: Path, seconds: float, title: str = "", cover: bool = False) -> Path:
    """MP3 de prueba con un tono que sube de volumen; opcionalmente con etiquetas y carátula."""
    ffmpeg = tools.require("ffmpeg")
    cmd = [ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}"]
    if cover:
        cmd += ["-f", "lavfi", "-i", "color=c=white:s=64x64:d=1", "-map", "0:a", "-map", "1:v", "-frames:v", "1",
                "-c:v", "mjpeg", "-disposition:v", "attached_pic"]
    # El tono de lavfi sale a -18 dB: se sube hasta casi el máximo al final.
    cmd += ["-af", f"volume='7.5*t/{seconds}':eval=frame"]
    if title:
        cmd += ["-metadata", f"title={title}", "-metadata", "artist=Prueba", "-metadata", "album=Banco"]
    subprocess.run([*cmd, "-c:a", "libmp3lame", "-b:a", "128k", str(path)], check=True)
    return path


class ViewerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="navaja-viewer-")
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.addCleanup(patch.stopall)
        patch.object(backend, "APP_DIR", self.folder / "app").start()
        patch.object(backend, "SETTINGS_FILE", self.folder / "app" / "settings.json").start()
        self.api = backend.Api()
        self.addCleanup(self.api.shutdown)
        self.music = self.folder / "musica"
        self.music.mkdir()

    def test_open_lists_folder_in_explorer_order_and_remembers(self):
        for name in ("10 final.mp3", "2 segunda.mp3", "1 primera.mp3"):
            make_mp3(self.music / name, 1)
        (self.music / "notas.txt").write_text("no es audio")
        result = self.api.media_open([str(self.music / "2 segunda.mp3")])
        self.assertTrue(result["ok"], result)
        self.assertEqual([i["name"] for i in result["items"]], ["1 primera.mp3", "2 segunda.mp3", "10 final.mp3"])
        self.assertEqual(result["start"], 1)
        self.assertEqual(self.api.recent_files()[0]["name"], "2 segunda.mp3")
        self.assertFalse(self.api.media_open([str(self.music / "notas.txt")])["ok"])

    def test_ranges_for_seeking(self):
        song = make_mp3(self.music / "cancion.mp3", 3)
        item = self.api.media_open([str(song)])["items"][0]
        data = song.read_bytes()
        status, headers, body = get(item["src"])
        self.assertEqual((status, body), (200, data))
        self.assertEqual(headers["Content-Type"], "audio/mpeg")
        status, headers, body = get(item["src"], {"Range": "bytes=100-199"})
        self.assertEqual((status, body), (206, data[100:200]))
        self.assertEqual(headers["Content-Range"], f"bytes 100-199/{len(data)}")
        status, _, body = get(item["src"], {"Range": "bytes=-50"})
        self.assertEqual((status, body), (206, data[-50:]))
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            get(item["src"], {"Range": f"bytes={len(data) + 10}-"})
        self.assertEqual(ctx.exception.code, 416)

    def test_only_registered_files_with_token(self):
        song = make_mp3(self.music / "cancion.mp3", 1)
        item = self.api.media_open([str(song)])["items"][0]
        wrong_token = item["src"].replace(self.api._media.token, "x" * len(self.api._media.token))
        unknown_file = item["src"].replace(item["id"], "0" * 16)
        for url in (wrong_token, unknown_file):
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                get(url)
            self.assertEqual(ctx.exception.code, 404)

    def test_peaks_stream_then_come_from_cache(self):
        song = make_mp3(self.music / "rampa.mp3", 6)
        item = self.api.media_open([str(song)])["items"][0]
        started = time.perf_counter()
        status, headers, first = get(item["peaks"])
        cold = time.perf_counter() - started
        self.assertEqual(status, 200)
        self.assertEqual(headers["X-Peaks-Rate"], "50")
        self.assertAlmostEqual(len(first), 6 * 50, delta=10)
        quarter = len(first) // 4
        # El tono sube de volumen: el final pesa más que el principio.
        self.assertLess(max(first[:quarter]), min(first[-quarter:]))
        self.assertGreater(max(first), 200)
        started = time.perf_counter()
        _, _, second = get(item["peaks"])
        self.assertEqual(second, first)
        self.assertLess(time.perf_counter() - started, cold)
        self.assertEqual(len(list((self.api._media.cache / "peaks").glob("*.u8"))), 1)

    def test_meta_and_cover(self):
        song = make_mp3(self.music / "pista.mp3", 2, title="Planetario", cover=True)
        plain = make_mp3(self.music / "sin.mp3", 2)
        meta = self.api.media_meta(str(song))
        self.assertEqual((meta["title"], meta["artist"], meta["album"]), ("Planetario", "Prueba", "Banco"))
        self.assertAlmostEqual(meta["duration"], 2, delta=0.2)
        self.assertEqual(meta["codec"], "MP3")
        self.assertTrue(meta["cover"])
        self.assertFalse(self.api.media_meta(str(plain))["cover"])
        items = self.api.media_open([str(song)])["items"]
        status, headers, body = get(next(i for i in items if i["name"] == "pista.mp3")["cover"])
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "image/jpeg")
        self.assertEqual(body[:2], b"\xff\xd8")
        with self.assertRaises(urllib.error.HTTPError):
            get(next(i for i in items if i["name"] == "sin.mp3")["cover"])

    @unittest.skipUnless((FIXTURES / "muestra.wma").exists(), "falta tests/fixtures (python tests/make_fixtures.py)")
    def test_fixture_formats(self):
        for path in sorted(FIXTURES.iterdir()):
            with self.subTest(path.name):
                copy = self.music / path.name
                shutil.copyfile(path, copy)
                self.assertGreater(self.api.media_meta(str(copy))["duration"], 0.5)
                _, _, peaks = get(self.api.media_open([str(copy)])["items"][0]["peaks"])
                self.assertGreater(len(peaks), 20)

    @unittest.skipUnless((FIXTURES / "muestra.wma").exists(), "falta tests/fixtures (python tests/make_fixtures.py)")
    def test_playable_copy_for_unsupported_formats(self):
        copy = self.music / "muestra.wma"
        shutil.copyfile(FIXTURES / "muestra.wma", copy)
        result = self.api.media_playable(str(copy))
        self.assertTrue(result["ok"], result)
        status, headers, body = get(result["src"])
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "audio/flac")
        self.assertEqual(body[:4], b"fLaC")
        self.assertEqual(copy.read_bytes(), (FIXTURES / "muestra.wma").read_bytes())

    def test_images_native_served_as_is_others_converted_once(self):
        from PIL import Image

        photos = self.folder / "fotos"
        photos.mkdir()
        Image.new("RGB", (40, 30), "red").save(photos / "a.jpg")
        Image.new("RGBA", (20, 10), (0, 0, 255, 128)).save(photos / "b.tiff")
        jpg = (photos / "a.jpg").read_bytes()
        result = self.api.media_open([str(photos / "b.tiff")])
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["kind"], "image")
        self.assertEqual([i["name"] for i in result["items"]], ["a.jpg", "b.tiff"])
        self.assertEqual(result["start"], 1)
        a, b = result["items"]
        self.assertIn("/v/", a["src"])
        status, headers, body = get(a["src"])
        self.assertEqual((status, headers["Content-Type"], body), (200, "image/jpeg", jpg))
        status, headers, body = get(b["src"])  # TIFF con transparencia -> PNG
        self.assertEqual((status, headers["Content-Type"], body[:4]), (200, "image/png", b"\x89PNG"))
        get(b["src"])
        self.assertEqual(len(list((self.api._media.cache / "view").glob("*.png"))), 1)
        meta = self.api.media_meta(str(photos / "b.tiff"))
        self.assertEqual((meta["width"], meta["height"], meta["format"]), (20, 10, "TIFF"))

    @unittest.skipUnless((Path(__file__).parent / "fixtures" / "image" / "color.heic").exists(), "falta tests/fixtures")
    def test_heic_and_exif_orientation(self):
        fixtures = Path(__file__).parent / "fixtures" / "image"
        for name in ("color.heic", "orientacion6.jpg"):
            shutil.copyfile(fixtures / name, self.music / name)
        items = self.api.media_open([str(self.music / "color.heic")])["items"]
        heic = next(i for i in items if i["name"] == "color.heic")
        status, headers, body = get(heic["src"])
        self.assertEqual((status, headers["Content-Type"], body[:2]), (200, "image/jpeg", b"\xff\xd8"))
        from PIL import Image

        with Image.open(self.music / "orientacion6.jpg") as img:
            stored = img.size
        meta = self.api.media_meta(str(self.music / "orientacion6.jpg"))
        self.assertEqual((meta["width"], meta["height"]), (stored[1], stored[0]))  # girada 90° por el EXIF

    def test_initial_files_mode(self):
        self.api.queue_initial(["a.mp3"], True)
        self.assertEqual(self.api.initial_files(), {"paths": ["a.mp3"], "open": True})
        self.assertEqual(self.api.initial_files(), {"paths": [], "open": True})


if __name__ == "__main__":
    unittest.main()
