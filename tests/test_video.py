"""Vídeo en la vista Abrir: qué se reproduce tal cual, la conversión al vuelo y las miniaturas de la barra.

    python -m unittest tests.test_video
"""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from navaja import viewer  # noqa: E402
from navaja.engines import media  # noqa: E402

FIX = ROOT / "tests" / "fixtures" / "video"


class VideoMetaTest(unittest.TestCase):
    def test_plans(self) -> None:
        # Lo que su WebView2 reproduce tal cual (medido) va directo; el resto, al vuelo.
        expected = {"mp4": "direct", "mov": "direct", "mkv": "direct", "webm": "direct", "m4v": "direct",
                    "avi": "stream", "wmv": "stream", "ts": "stream", "mpg": "stream", "flv": "stream", "3gp": "stream"}
        for ext, plan in expected.items():
            with self.subTest(ext=ext):
                meta = viewer.video_meta(FIX / f"muestra.{ext}")
                self.assertEqual(meta["plan"], plan)
                self.assertGreater(meta["duration"], 1)
                self.assertEqual((meta["width"], meta["height"]), (160, 120))

    def test_rotation(self) -> None:
        self.assertEqual(viewer._turn({"side_data_list": [{"rotation": -90}]}), 90)
        self.assertEqual(viewer._turn({"side_data_list": [{"rotation": 90}]}), 270)
        self.assertEqual(viewer._turn({"tags": {"rotate": "180"}}), 180)
        self.assertEqual(viewer._turn({}), 0)

    def test_stream_cmd_turns_and_scales(self) -> None:
        meta = {"vcodec": "hevc", "pix": "yuv420p10le", "coded_h": 2160, "fps": 30, "turn": 90, "audio_index": 1,
                "acodec": "aac", "color": ["bt2020", "arib-std-b67", "bt2020nc"]}
        cmd = viewer.stream_cmd(Path("x.mov"), meta, 12.5, gpu=True)
        vf = cmd[cmd.index("-vf") + 1]
        self.assertIn("scale_cuda=-2:1080", vf)
        self.assertTrue(vf.endswith("transpose=clock"))
        self.assertEqual(cmd[cmd.index("-ss") + 1], "12.500")
        self.assertLess(cmd.index("-ss"), cmd.index("-i"))  # salto rápido, antes de abrir
        self.assertIn("arib-std-b67", cmd)  # el color del original: WebView2 ajusta el HLG
        self.assertEqual(cmd[cmd.index("-c:a") + 1], "aac")  # nunca copiado: tras un salto se descuadraría
        cpu = viewer.stream_cmd(Path("x.avi"), {**meta, "vcodec": "mpeg4", "turn": 0, "acodec": "mp2"}, 0, gpu=False)
        self.assertNotIn("-hwaccel", cpu)
        self.assertIn("libx264", cpu)
        self.assertEqual(cpu[cpu.index("-c:a") + 1], "aac")


class VideoServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="navaja-video-"))
        cls.server = viewer.MediaServer(cls.tmp / "cache")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, url: str) -> bytes:
        with urllib.request.urlopen(url, timeout=60) as r:
            return r.read()

    def test_stream_is_fragmented_mp4(self) -> None:
        for name in ("muestra.wmv", "muestra.avi", "muestra.mpg"):
            with self.subTest(name=name):
                item = self.server.item(FIX / name)
                self.assertTrue(item["stream"].endswith(item["id"]))
                data = self.get(item["stream"] + "?t=0.5")
                self.assertEqual(data[4:8], b"ftyp")
                self.assertIn(b"moof", data)  # fragmentado: se puede ver mientras llega
                out = self.tmp / f"{name}.mp4"
                out.write_bytes(data)
                info = media.probe(out)
                self.assertEqual(media.stream(info, "video")["codec_name"], "h264")
                if name != "muestra.avi":  # H.264 en AVI sin marcas de tiempo: FFmpeg no recorta al saltar
                    self.assertLess(media.duration_of(info), 2.0)  # empieza en el segundo pedido

    def test_storyboard(self) -> None:
        item = self.server.item(FIX / "muestra.mp4")
        data = json.loads(self.get(item["story"]))
        self.assertGreaterEqual(len(data["times"]), 1)
        self.assertEqual(data["h"], 90)
        img = self.get(item["story"].replace("/story/", "/storyimg/"))
        self.assertEqual(img[:2], b"\xff\xd8")


if __name__ == "__main__":
    unittest.main()
