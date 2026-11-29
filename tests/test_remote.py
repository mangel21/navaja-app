"""Servidor del móvil (navaja/remote.py) con peticiones HTTP de verdad y una Api falsa.

    python -m unittest tests.test_remote
"""
from __future__ import annotations

import http.client
import json
import os
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from navaja import remote  # noqa: E402


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeHost:
    def __init__(self) -> None:
        self.submitted: list[tuple] = []
        self.cancelled: list[str] = []

    def catalog(self):
        return {"kinds": {"image": {"label": "Imagen", "exts": ["png", "jpg"]}},
                "operations": [
                    {"id": "image.convert", "kind": "image", "label": "Convertir", "targets": ["jpg"], "batch": "each",
                     "accepts": None, "target_accepts": {}, "hidden": False, "internet": False,
                     "options": [{"id": "quality", "type": "int", "default": 80},
                                 {"id": "out", "type": "folder", "default": ""}]},
                    {"id": "pdf.secret", "kind": "pdf", "label": "Oculta", "targets": [], "batch": "all",
                     "accepts": None, "target_accepts": {}, "hidden": True, "internet": False, "options": []}]}

    def submit(self, op, inputs, target, opts, dest):
        self.submitted.append((op, inputs, target, opts, dest))
        return {"ok": True, "jobs": [{"id": "j1", "op": op, "label": "Convertir", "status": "queued", "progress": 0,
                                      "inputs": inputs, "outputs": [], "created": 1.0}]}

    def jobs(self):
        return [{"id": "j1", "op": "image.convert", "status": "done", "inputs": [], "outputs": [], "created": 1.0}]

    def cancel(self, job_id):
        self.cancelled.append(job_id)

    def thumbnail(self, path, size):
        return None


class RemoteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        os.environ["NAVAJA_REMOTE_DIR"] = str(base / "descargas")
        self.port = free_port()
        self.host = FakeHost()
        self.r = remote.Remote(self.host, base / "datos", self.port)
        self.assertTrue(self.r.start())
        self.cookie = ""

    def tearDown(self) -> None:
        self.r.stop()
        os.environ.pop("NAVAJA_REMOTE_DIR", None)
        self.tmp.cleanup()

    def req(self, method: str, path: str, body: bytes | dict | None = None, headers: dict | None = None,
            host: str | None = None, navaja: bool = True):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": host or f"127.0.0.1:{self.port}"}
        if self.cookie:
            h["Cookie"] = self.cookie
        if method == "POST" and navaja:
            h["X-Navaja"] = "1"
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        c.request(method, path, body=body, headers=h)
        res = c.getresponse()
        data = res.read()
        c.close()
        return res, data

    def pair(self) -> None:
        code = self.r.pair_start()["code"]
        res, data = self.req("POST", "/api/pair", {"code": code, "name": "Prueba"})
        self.assertEqual(res.status, 200, data)
        self.cookie = res.getheader("Set-Cookie").split(";")[0]

    def test_host_and_session(self) -> None:
        res, _ = self.req("GET", "/api/info", host="evil.example.com")
        self.assertEqual(res.status, 421)
        res, _ = self.req("GET", "/api/info")
        self.assertEqual(res.status, 401)
        res, _ = self.req("GET", "/api/info", host="pc.tail1234.ts.net")
        self.assertEqual(res.status, 401)  # host válido, pero sin sesión

    def test_pairing(self) -> None:
        res, _ = self.req("POST", "/api/pair", {"code": "000000"})
        self.assertEqual(res.status, 401)
        p = self.r.pair_start()
        res, _ = self.req("POST", "/api/pair", {"code": p["code"]}, navaja=False)
        self.assertEqual(res.status, 403)  # falta X-Navaja
        res, _ = self.req("POST", "/api/pair", {"token": p["token"]}, headers={"Origin": "https://evil.example.com"})
        self.assertEqual(res.status, 403)  # otro origen
        res, data = self.req("POST", "/api/pair", {"token": p["token"], "name": "iPhone"})
        self.assertEqual(res.status, 200, data)
        self.assertIn("HttpOnly", res.getheader("Set-Cookie"))
        res, _ = self.req("POST", "/api/pair", {"token": p["token"]})
        self.assertEqual(res.status, 401)  # un solo uso
        stored = json.loads(self.r.file.read_text(encoding="utf-8"))
        self.assertNotIn(p["token"], json.dumps(stored))
        self.assertEqual(len(stored["devices"]), 1)

    def test_rate_limit(self) -> None:
        code = self.r.pair_start()["code"]
        for _ in range(remote.MAX_FAILS):
            self.req("POST", "/api/pair", {"code": "123"})
        res, _ = self.req("POST", "/api/pair", {"code": code})
        self.assertEqual(res.status, 429)  # agotados los intentos, ni el código bueno entra
        code = self.r.pair_start()["code"]  # un código nuevo desde el PC empieza de cero
        res, _ = self.req("POST", "/api/pair", {"code": code})
        self.assertEqual(res.status, 200)

    def test_links_expire_and_die_with_revoke(self) -> None:
        f = self.r.inbox() / "foto.png"
        f.write_bytes(b"x" * 10)
        url = self.r.file_url(str(f))
        res, _ = self.req("GET", url)
        self.assertEqual(res.status, 200)
        old = int(remote.time.time()) - 5
        res, _ = self.req("GET", f"/f?p={quote(str(f))}&e={old}&k={self.r.sign(str(f), old)}")
        self.assertEqual(res.status, 403)  # caducado, aunque la firma sea buena
        self.pair()
        self.r.revoke(next(iter(self.r.devices)))
        self.cookie = ""
        res, _ = self.req("GET", url)
        self.assertEqual(res.status, 403)  # quitar un móvil invalida los enlaces que ya tenía

    def test_upload_list_and_files(self) -> None:
        self.pair()
        payload = b"0123456789" * 1000
        res, data = self.req("POST", "/api/upload?name=" + quote("../../malo<>.png"), payload,
                             {"Content-Type": "application/octet-stream"})
        self.assertEqual(res.status, 200, data)
        f = json.loads(data)["file"]
        self.assertEqual(f["name"], "malo__.png")
        self.assertTrue(Path(f["path"]).is_relative_to(self.r.inbox()))
        self.assertEqual(Path(f["path"]).read_bytes(), payload)
        res, data = self.req("GET", "/api/list?path=" + quote(str(self.r.inbox())))
        self.assertEqual(res.status, 200, data)
        entries = json.loads(data)["entries"]
        self.assertEqual([e["name"] for e in entries], ["malo__.png"])
        url = entries[0]["url"]
        self.cookie = ""  # los enlaces firmados no necesitan sesión
        res, data = self.req("GET", url)
        self.assertEqual((res.status, data), (200, payload))
        res, data = self.req("GET", url, headers={"Range": "bytes=10-19"})
        self.assertEqual((res.status, data), (206, payload[10:20]))
        res, _ = self.req("GET", url.replace("&k=", "&k=0"))
        self.assertEqual(res.status, 403)
        res, _ = self.req("GET", "/f?" + self.r.signed("C:\\Windows\\win.ini"))
        self.assertEqual(res.status, 403)  # firmado, pero fuera de las carpetas permitidas

    def test_active_types_download(self) -> None:
        page = self.r.inbox() / "pagina.html"
        page.write_text("<script>alert(1)</script>", encoding="utf-8")
        res, _ = self.req("GET", self.r.file_url(str(page)))
        self.assertEqual(res.getheader("Content-Type"), "application/octet-stream")
        self.assertTrue(res.getheader("Content-Disposition").startswith("attachment"))

    def test_list_outside(self) -> None:
        self.pair()
        res, _ = self.req("GET", "/api/list?path=" + quote("C:\\Windows\\System32"))
        self.assertEqual(res.status, 403)

    def test_jobs(self) -> None:
        self.pair()
        src = self.r.inbox() / "foto.png"
        src.write_bytes(b"x")
        res, data = self.req("GET", "/api/catalog")
        ops = [o["id"] for o in json.loads(data)["operations"]]
        self.assertEqual(ops, ["image.convert"])  # sin las ocultas
        self.assertEqual([o["id"] for o in json.loads(data)["operations"][0]["options"]], ["quality"])
        res, data = self.req("POST", "/api/jobs", {"op": "image.convert", "inputs": [str(src)], "target": "jpg",
                                                   "opts": {"quality": 50, "out": "C:\\Windows"}, "dest": "inbox"})
        self.assertEqual(res.status, 200, data)
        op, inputs, target, opts, dest = self.host.submitted[-1]
        self.assertEqual(opts, {"quality": 50})  # la opción de carpeta no pasa
        self.assertEqual(dest, {"mode": "folder", "folder": str(self.r.outbox())})
        self.assertTrue(json.loads(data)["jobs"][0]["remote"])
        res, _ = self.req("POST", "/api/jobs", {"op": "image.convert", "inputs": ["C:\\Windows\\win.ini"]})
        self.assertEqual(res.status, 403)
        res, _ = self.req("POST", "/api/jobs", {"op": "pdf.secret", "inputs": [str(src)]})
        self.assertEqual(res.status, 400)
        res, _ = self.req("POST", "/api/jobs/j1/cancel", {})
        self.assertEqual((res.status, self.host.cancelled), (200, ["j1"]))

    def test_trash_only_ours_and_revoke(self) -> None:
        self.pair()
        res, _ = self.req("POST", "/api/trash", {"path": "C:\\Windows\\win.ini"})
        self.assertEqual(res.status, 403)
        res, _ = self.req("POST", "/api/logout", {})
        self.assertEqual(res.status, 200)
        res, _ = self.req("GET", "/api/info")
        self.assertEqual(res.status, 401)

    def test_icon(self) -> None:
        res, data = self.req("GET", "/icon-192.png")
        self.assertEqual(res.status, 200)
        self.assertEqual(data[:4], b"\x89PNG")


if __name__ == "__main__":
    unittest.main()
