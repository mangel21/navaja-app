"""MP4→MP4 automático conserva el archivo; recodificar sigue siendo explícito."""
import hashlib
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from navaja import tools
from navaja.engines import media
from navaja.jobs import Destination, Job, JobContext, NO_WINDOW


@unittest.skipUnless(tools.find("ffmpeg") and tools.find("ffprobe"), "Requiere FFmpeg")
class SameFormatTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="navaja-same-format-")
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.source = self.folder / "original.MP4"
        subprocess.run([tools.require("ffmpeg"), "-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i",
                        "testsrc2=s=320x240:r=10:d=0.5", "-c:v", "libx264", str(self.source)],
                       check=True, capture_output=True, timeout=30, creationflags=NO_WINDOW)

    def context(self, opts):
        job = Job("same", "video.convert", [str(self.source)], "mp4", opts, "MP4")
        return JobContext(job, Destination("folder", str(self.folder / "out"), True), lambda _: None, threading.Event())

    def test_auto_creates_nothing_and_keeps_original_bytes_and_date(self):
        before = (hashlib.sha256(self.source.read_bytes()).hexdigest(), self.source.stat().st_mtime_ns)
        for opts in ({}, {"mode": "auto", "quality": "alta", "gpu": True}, {"mode": "auto", "height": "1080"}):
            with self.subTest(opts=opts), patch.object(media, "_encode") as encode:
                ctx = self.context(opts)
                self.assertEqual(media.video_convert(ctx, self.source, "mp4", opts), [])
                encode.assert_not_called()
                self.assertEqual(ctx.reserved, [])
                self.assertEqual(ctx.job.progress, 1.0)
                self.assertIn("Sin cambios", ctx.job.message)
        self.assertFalse((self.folder / "out").exists())
        self.assertEqual(before, (hashlib.sha256(self.source.read_bytes()).hexdigest(), self.source.stat().st_mtime_ns))

    def test_explicit_reencoding_and_copy_are_still_available(self):
        for mode in ("encode", "copy"):
            with self.subTest(mode=mode):
                opts = {"mode": mode, "gpu": False}
                output = media.video_convert(self.context(opts), self.source, "mp4", opts)[0]
                self.assertNotEqual(output.resolve(), self.source.resolve())
                self.assertEqual(media.stream(media.probe(output), "video")["codec_name"], "h264")

    def test_auto_applies_requested_resize(self):
        opts = {"mode": "auto", "height": "120", "gpu": False}
        output = media.video_convert(self.context(opts), self.source, "mp4", opts)[0]
        self.assertEqual(media.stream(media.probe(output), "video")["height"], 120)

    def test_different_format_still_converts(self):
        opts = {"mode": "auto", "gpu": False}
        output = media.video_convert(self.context(opts), self.source, "mov", opts)[0]
        self.assertEqual(output.suffix, ".mov")
        self.assertTrue(output.stat().st_size > 0)


if __name__ == "__main__":
    unittest.main()
