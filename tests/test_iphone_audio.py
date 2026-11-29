"""Regresión MOV con HEVC, AAC y una pista APAC de Apple sin decodificador.

Ejecutar: python -m unittest discover -s tests -p test_iphone_audio.py -v
"""
from __future__ import annotations

import subprocess
import tempfile
import threading
import unittest
from pathlib import Path

from navaja import tools
from navaja.engines import media
from navaja.jobs import Destination, Job, JobContext, JobError, NO_WINDOW


class AudioSelectionTests(unittest.TestCase):
    def test_unknown_audio_before_aac(self):
        info = {"streams": [
            {"index": 1, "codec_type": "audio", "codec_tag_string": "apac"},
            {"index": 2, "codec_type": "audio", "codec_name": "aac"},
        ]}
        self.assertEqual(media.audio_mapping(info, first=True), ["-map", "0:2"])

    def test_apple_apac_is_filtered_when_ffprobe_names_it(self):
        info = {"streams": [
            {"index": 1, "codec_type": "audio", "codec_tag_string": "apac", "codec_name": "apple_apac"},
            {"index": 2, "codec_type": "audio", "codec_name": "aac"},
        ]}
        self.assertEqual(media.audio_mapping(info), ["-map", "0:2"])

    def test_preserves_multiple_known_tracks(self):
        info = {"streams": [
            {"index": 1, "codec_type": "audio", "codec_name": "aac"},
            {"index": 2, "codec_type": "audio", "codec_name": "none"},
            {"index": 4, "codec_type": "audio", "codec_name": "ac3"},
        ]}
        self.assertEqual(media.audio_mapping(info), ["-map", "0:1", "-map", "0:4"])

    def test_silent_video(self):
        self.assertEqual(media.audio_mapping({"streams": []}), ["-an"])

    def test_does_not_silently_drop_all_audio(self):
        for codec in (None, "", "none", "unknown", "apple_apac"):
            with self.subTest(codec=codec), self.assertRaises(JobError):
                media.audio_mapping({"streams": [{"index": 1, "codec_type": "audio", "codec_name": codec}]})


@unittest.skipUnless(tools.find("ffmpeg") and tools.find("ffprobe"), "Requiere FFmpeg y FFprobe")
class IphoneConversionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="navaja-iphone-")
        cls.addClassCleanup(cls.temp.cleanup)
        cls.folder = Path(cls.temp.name)
        original = cls.folder / "two-audio.mov"
        cmd = [tools.require("ffmpeg"), "-v", "error", "-nostdin", "-y",
               "-f", "lavfi", "-i", "testsrc2=s=160x96:r=10:d=0.6",
               "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.6",
               "-map", "0:v", "-map", "1:a", "-map", "1:a",
               "-c:v", "libx265", "-pix_fmt", "yuv420p10le",
               "-x265-params", "log-level=error:pools=1", "-tag:v", "hvc1",
               "-c:a", "aac", "-ac", "2", str(original)]
        subprocess.run(cmd, check=True, capture_output=True, timeout=30, creationflags=NO_WINDOW)
        data = original.read_bytes()
        # Cambia solo la etiqueta de una entrada de audio del MOV; conserva las
        # tablas, paquetes y tamaños. FFprobe recientes nombran la pista apple_apac.
        def audio_entries(start, end):
            offsets = []
            while start + 8 <= end:
                size = int.from_bytes(data[start:start + 4], "big")
                kind = data[start + 4:start + 8]
                if size < 8:
                    raise AssertionError("Caja MOV inválida en la muestra")
                if kind in (b"moov", b"trak", b"mdia", b"minf", b"stbl"):
                    offsets.extend(audio_entries(start + 8, start + size))
                elif kind == b"stsd" and data[start + 20:start + 24] == b"mp4a":
                    offsets.append(start + 20)
                start += size
            return offsets

        offsets = audio_entries(0, len(data))
        if len(offsets) != 2:
            raise AssertionError(f"Se esperaban dos entradas mp4a, encontradas {offsets}")
        cls.sources = []
        for name, offset in zip(("apac-first.mov", "apac-last.mov"), offsets):
            path = cls.folder / name
            patched = bytearray(data)
            patched[offset:offset + 4] = b"apac"
            entry_end = offset - 4 + int.from_bytes(data[offset - 4:offset], "big")
            esds = data.index(b"esds", offset + 4, entry_end)
            patched[esds:esds + 4] = b"free"  # quita la identificación AAC del descriptor
            path.write_bytes(patched)
            info = media.probe(path)
            audio = [s for s in info["streams"] if s["codec_type"] == "audio"]
            assert sum(s.get("codec_name") == "aac" for s in audio) == 1
            assert sum(s.get("codec_tag_string") == "apac" for s in audio) == 1
            assert any(s.get("codec_name") in (None, "apple_apac") for s in audio)
            assert media.stream(info, "video")["codec_name"] == "hevc"
            cls.sources.append(path)

    def run_operation(self, source, operation, target, opts):
        job = Job("test", operation.__name__, [str(source)], target, opts, "Regresión iPhone")
        ctx = JobContext(job, Destination("folder", str(self.folder / "out")), lambda _: None, threading.Event())
        outputs = operation(ctx, source, target, opts)
        self.assertEqual(len(outputs), 1)
        info = media.probe(outputs[0])
        self.assertGreater(media.duration_of(info), 0.3)
        tracks = info["streams"]
        audio = [s for s in tracks if s["codec_type"] == "audio"]
        self.assertEqual(len(audio), 1)
        self.assertIn(audio[0]["codec_name"], ("aac", "mp3"))
        self.assertEqual(audio[0]["channels"], 2)
        subprocess.run([tools.require("ffmpeg"), "-v", "error", "-nostdin", "-i", str(outputs[0]),
                        "-f", "null", "-"], check=True, capture_output=True, timeout=30, creationflags=NO_WINDOW)
        return info

    def test_mp4_cpu_gpu_and_copy(self):
        modes = [("cpu", {"gpu": False}), ("copy", {"mode": "copy"})]
        if media.gpu_encoder():
            modes.append(("gpu", {"gpu": True}))
        for source in self.sources:
            for mode, opts in modes:
                with self.subTest(source=source.name, mode=mode):
                    info = self.run_operation(source, media.video_convert, "mp4", opts)
                    video = media.stream(info, "video")
                    self.assertEqual(video["codec_name"], "hevc" if mode == "copy" else "h264")
                    if mode == "copy":
                        self.assertEqual(video["codec_tag_string"], "hvc1")

    def test_compression_and_audio_extraction(self):
        for source in self.sources:
            with self.subTest(source=source.name, operation="compress"):
                self.run_operation(source, media.video_compress, None, {"gpu": False})
            with self.subTest(source=source.name, operation="extract"):
                info = self.run_operation(source, media.video_convert, "m4a", {})
                self.assertIsNone(media.stream(info, "video"))

    def test_conversion_without_audio(self):
        source = self.folder / "silent.mov"
        subprocess.run([tools.require("ffmpeg"), "-v", "error", "-nostdin", "-y", "-i", str(self.sources[0]),
                        "-map", "0:v:0", "-c", "copy", str(source)],
                       check=True, capture_output=True, timeout=30, creationflags=NO_WINDOW)
        job = Job("silent", "video.convert", [str(source)], "mp4", {}, "Sin audio")
        ctx = JobContext(job, Destination("folder", str(self.folder / "out")), lambda _: None, threading.Event())
        output = media.video_convert(ctx, source, "mp4", {"gpu": False})[0]
        info = media.probe(output)
        self.assertEqual(media.stream(info, "video")["codec_name"], "h264")
        self.assertIsNone(media.stream(info, "audio"))


if __name__ == "__main__":
    unittest.main()
