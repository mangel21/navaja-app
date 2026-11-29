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

from navaja import brand, registry, remote  # noqa: E402
from navaja.engines import load_all  # noqa: E402

load_all()  # el servidor valida contra el catálogo real de operaciones


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeHost:
    """Lo que el servidor pide a la Api, sin motores: apunta lo que se lanza."""

    def __init__(self) -> None:
        self.submitted: list[tuple] = []
        self.cancelled: list[str] = []
        self.extra_jobs: list[dict] = []

    def catalog(self):
        return registry.catalog()

    def submit(self, op, inputs, target, opts, dest):
        self.submitted.append((op, inputs, target, opts, dest))
        return {"ok": True, "jobs": [{"id": "j1", "op": op, "label": "Convertir", "status": "queued", "progress": 0,
                                      "inputs": inputs, "outputs": [], "created": 1.0}]}

    def jobs(self):
        return [{"id": "j1", "op": "image.convert", "status": "done", "inputs": [], "outputs": [], "created": 1.0},
                *self.extra_jobs]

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

    def test_language_applies_per_request(self) -> None:
        self.pair()
        for accept, label, error in (
            ("en-GB", "Image", "Select at least one file."),
            ("es-ES", "Imagen", "No has elegido ningún archivo."),
        ):
            headers = {"Accept-Language": accept}
            res, body = self.req("GET", "/api/catalog", headers=headers)
            self.assertEqual(res.status, 200)
            self.assertEqual(json.loads(body)["kinds"]["image"]["label"], label)
            res, body = self.req("POST", "/api/jobs", {}, headers=headers)
            self.assertEqual(res.status, 400)
            self.assertEqual(json.loads(body)["error"], error)
        res, body = self.req("GET", "/i18n/en.json")
        self.assertEqual(res.status, 200)
        self.assertEqual(json.loads(body)["convert"], "Convert")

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
        ops = json.loads(data)["operations"]
        self.assertNotIn("pdf.compose", [o["id"] for o in ops])  # sin las ocultas
        self.assertFalse([o for op in ops for o in op["options"] if o["type"] == "folder"])
        res, data = self.req("POST", "/api/jobs", {"op": "image.convert", "inputs": [str(src)], "target": "jpg",
                                                   "opts": {"quality": 50, "out": "C:\\Windows"}, "dest": "inbox"})
        self.assertEqual(res.status, 200, data)
        op, inputs, target, opts, dest = self.host.submitted[-1]
        self.assertEqual(opts["quality"], 50)
        self.assertNotIn("out", opts)  # lo que no declara la operación no pasa
        self.assertTrue(opts["_remote"])
        self.assertEqual(dest, {"mode": "folder", "folder": str(self.r.outbox()), "overwrite": False})
        self.assertTrue(json.loads(data)["jobs"][0]["remote"])
        res, _ = self.req("POST", "/api/jobs", {"op": "image.convert", "inputs": ["C:\\Windows\\win.ini"]})
        self.assertEqual(res.status, 403)
        res, _ = self.req("POST", "/api/jobs", {"op": "pdf.compose", "inputs": [str(src)]})
        self.assertEqual(res.status, 400)  # oculta: no se lanza desde el móvil
        res, _ = self.req("POST", "/api/jobs/j1/cancel", {})
        self.assertEqual((res.status, self.host.cancelled), (200, ["j1"]))

    def test_jobs_reject_bad_target_and_options(self) -> None:
        """A1 de la revisión: un formato de salida con ruta escribía un .bat fuera de la carpeta."""
        self.pair()
        src = self.r.inbox() / "apuntes.pdf"
        src.write_bytes(b"%PDF-1.4")
        txt = self.r.inbox() / "nota.txt"
        txt.write_text("hola", encoding="utf-8")
        cases = [
            ({"op": "pdf.convert", "inputs": [str(src)], "target": "x\\..\\..\\..\\fuera\\escapado.bat"}, 400),
            ({"op": "pdf.convert", "inputs": [str(src)], "target": "bat"}, 400),
            ({"op": "pdf.convert", "inputs": [str(src)], "target": "png", "opts": {"dpi": "99999"}}, 400),
            ({"op": "image.convert", "inputs": [str(txt)], "target": "jpg"}, 400),  # no es una imagen
            ({"op": "image.convert", "inputs": [str(src)], "target": "jpg", "opts": {"quality": "abc"}}, 400),
        ]
        for body, code in cases:
            res, data = self.req("POST", "/api/jobs", body)
            self.assertEqual(res.status, code, (body, data))
        self.assertEqual(self.host.submitted, [])
        res, data = self.req("POST", "/api/jobs", {"op": "pdf.merge", "inputs": [str(src)], "target": "exe"})
        self.assertEqual(res.status, 200, data)
        self.assertIsNone(self.host.submitted[-1][2])  # sin formatos declarados no se pasa ninguno
        res, data = self.req("POST", "/api/jobs", {"op": "pdf.convert", "inputs": [str(src)], "target": "png",
                                                   "opts": {"quality": 9999}})
        self.assertEqual(self.host.submitted[-1][3]["quality"], 100)  # dentro de sus límites

    def test_jobs_listing_hides_pc_jobs_outside(self) -> None:
        self.pair()
        self.host.extra_jobs = [{"id": "j9", "op": "image.convert", "status": "done",
                                 "inputs": ["C:\\Windows\\secreto.png"], "outputs": [], "created": 2.0}]
        res, data = self.req("GET", "/api/jobs")
        self.assertEqual([j["id"] for j in json.loads(data)["jobs"]], ["j1"])

    def test_revoke_cancels_device_jobs(self) -> None:
        self.pair()
        src = self.r.inbox() / "foto.png"
        src.write_bytes(b"x")
        self.req("POST", "/api/jobs", {"op": "image.convert", "inputs": [str(src)], "target": "jpg"})
        self.r.revoke(next(iter(self.r.devices)))
        self.assertIn("j1", self.host.cancelled)

    def test_uploads_blocked_and_names(self) -> None:
        self.pair()
        res, _ = self.req("POST", "/api/upload?name=" + quote("factura.exe"), b"MZ", {"Content-Type": "application/octet-stream"})
        self.assertEqual(res.status, 415)
        res, data = self.req("POST", "/api/upload?name=" + quote("foto\u202egpj.exe"), b"x",
                             {"Content-Type": "application/octet-stream"})
        self.assertEqual(res.status, 415)  # sin el carácter de inversión se ve que es .exe
        res, data = self.req("POST", "/api/upload?name=" + quote("a%41b.png"), b"x", {"Content-Type": "application/octet-stream"})
        name = json.loads(data)["file"]["name"]
        self.assertEqual(name, "a%41b.png")
        res, _ = self.req("GET", json.loads(data)["file"]["url"])
        self.assertEqual(res.status, 200)  # un % en el nombre ya no rompe el enlace

    def test_served_types_and_fonts(self) -> None:
        for name, inline in (("pagina.xht", False), ("datos.rdf", False), ("dibujo.svg", False), ("foto.png", True)):
            f = self.r.inbox() / name
            f.write_bytes(b"<x/>")
            res, _ = self.req("GET", self.r.file_url(str(f)))
            disposition = res.getheader("Content-Disposition")
            self.assertEqual(disposition.startswith("inline"), inline, name)
            if not inline:
                self.assertEqual(res.getheader("Content-Type"), "application/octet-stream", name)
            self.assertIn("sandbox", res.getheader("Content-Security-Policy") or "", name)
        res, _ = self.req("GET", "/fonts/X:enraiz.txt")
        self.assertEqual(res.status, 404)
        font = next(brand.ROOT.joinpath("ui", "fonts").glob("*.woff2")).name
        res, _ = self.req("GET", "/fonts/" + font)
        self.assertEqual(res.status, 200)
        self.assertNotIn("Python", res.getheader("Server"))

    def test_denied_folders_and_funnel(self) -> None:
        self.assertFalse(self.r.allowed(str(Path.home() / "AppData" / "Roaming" / "x.txt")))
        self.assertFalse(self.r.allowed(str(Path.home() / ".ssh" / "id_ed25519")))
        self.assertFalse(self.r.allowed(str(brand.DATA_DIR / "remoto.json")))
        self.assertNotIn("Carpeta personal", [p["name"] for p in self.r.places()])
        res, _ = self.req("GET", "/api/info", headers={"Tailscale-Funnel-Request": "?1"}, host="pc.tail1234.ts.net")
        self.assertEqual(res.status, 421)

    def test_session_idle_and_secure_cookie(self) -> None:
        code = self.r.pair_start()["code"]
        res, _ = self.req("POST", "/api/pair", {"code": code}, host="pc.tail1234.ts.net",
                          headers={"Origin": "https://pc.tail1234.ts.net"})
        cookie = res.getheader("Set-Cookie")
        self.assertIn("Secure", cookie)
        self.cookie = cookie.split(";")[0]
        res, _ = self.req("GET", "/api/info")
        self.assertEqual(res.status, 200)
        for d in self.r.devices.values():
            d["last_seen"] = d["created"] = remote.time.time() - remote.SESSION_IDLE - 10
        res, _ = self.req("GET", "/api/info")
        self.assertEqual(res.status, 401)  # 90 días sin entrar: se olvida solo
        res, _ = self.req("POST", "/api/pair", {"code": "é12345"})
        self.assertEqual(res.status, 401)  # texto no ASCII: respuesta normal, no conexión cortada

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
