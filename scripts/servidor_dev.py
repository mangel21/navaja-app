"""Servidor de desarrollo: la interfaz en un navegador normal, con el backend real.

    python scripts/servidor_dev.py            ->  http://127.0.0.1:8765/?dev
    http://127.0.0.1:8765/?dev&demo=convert   ->  con archivos de muestra cargados
    http://127.0.0.1:8765/?dev&demo=pdf&view=pdf

Sirve para revisar el diseño (también en Edge sin ventana, para capturas) y probar
conversiones reales. Los diálogos de archivo/carpeta se sustituyen por carpetas fijas.
"""
from __future__ import annotations

import json
import os
import queue
import shutil
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from navaja.api import Api  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures"
DEV_OUT = ROOT / "tests" / "out" / "dev"
DEMO = ROOT / "tests" / "out" / "demo"

# Muestras con nombres realistas para que las capturas se parezcan al uso real.
DEMO_FILES = {
    "convert": [
        ("image/orientacion6.jpg", "IMG_2041.jpg"),
        ("image/color.heic", "IMG_2043.heic"),
        ("image/transparencia.png", "logo_equipo.png"),
        ("video/muestra.mov", "Subida Mont Blanc.mov"),
        ("audio/muestra.wav", "nota de voz 14.wav"),
        ("pdf/tres_paginas.pdf", "Apuntes tema 3.pdf"),
        ("document/muestra.docx", "Informe ensayo vibración.docx"),
        ("data/muestra.csv", "Cuentas gasto coche.csv"),
        ("model3d/caja.stl", "soporte_pcb.stl"),
    ],
    "open": [
        ("audio/muestra.mp3", "nota de voz 14.mp3"),
        ("audio/muestra.flac", "nota de voz 15.flac"),
    ],
    "pdf": [
        ("pdf/tres_paginas.pdf", "Apuntes tema 3.pdf"),
        ("pdf/tres_paginas.pdf", "Ejercicios resueltos.pdf"),
        ("image/orientacion6.jpg", "pizarra.jpg"),
    ],
}


class DevApi(Api):
    def __init__(self) -> None:
        super().__init__()
        self.clients: list[queue.Queue] = []

    def emit(self, event, payload, to: str = "main") -> None:
        msg = json.dumps({"type": event, "payload": payload, "to": to}, ensure_ascii=False)
        for q in list(self.clients):
            q.put(msg)

    # Ventanas flotantes: en el navegador son ventanas emergentes (window.open) con la misma página.
    def float_open(self, kind, state, width=0, height=0):
        import secrets

        fid = secrets.token_hex(4)
        self._floats[fid] = {"kind": kind, "state": state, "pin": "top", "window": None}
        return {"ok": True, "fid": fid, "url": f"/float.html?dev&fid={fid}&kind={kind}", "width": width, "height": height}

    def win_send(self, to, event, payload=None):
        if to != "main" and to not in self._floats:
            return False
        self.emit(event, payload, to)
        return True

    def float_close(self, fid):
        entry = self._floats.pop(fid, None)
        if entry:
            self.emit("float-closed", {"fid": fid, "kind": entry["kind"]})
            self.emit("close-self", None, fid)
        return bool(entry)

    def float_drag(self, fid):
        return False

    def float_pin(self, fid, mode):
        if fid in self._floats:
            self._floats[fid]["pin"] = mode
        return mode

    def float_sink(self, fid):
        return None

    def float_size(self, fid, width, height):
        self.emit("dev-resize", {"width": width, "height": height}, fid)
        return True

    def window_fullscreen(self, fid=""):
        return False

    def pick_files(self, multiple: bool = True) -> list[str]:
        return self.dev_files("convert")

    def pick_folder(self, initial: str = "") -> str | None:
        DEV_OUT.mkdir(parents=True, exist_ok=True)
        return str(DEV_OUT)

    def dev_files(self, view: str) -> list[str]:
        # ?demo=open: el audio de NAVAJA_DEMO_OPEN (para revisar el reproductor con música real).
        if view == "open" and os.environ.get("NAVAJA_DEMO_OPEN"):
            return [os.environ["NAVAJA_DEMO_OPEN"]]
        DEMO.mkdir(parents=True, exist_ok=True)
        out = []
        for src, name in DEMO_FILES.get(view, DEMO_FILES["convert"]):
            target = DEMO / name
            if not target.exists() and (FIXTURES / src).exists():
                shutil.copyfile(FIXTURES / src, target)
            if target.exists():
                out.append(str(target))
        return out


API = DevApi()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "ui"), **kwargs)

    def log_message(self, *args) -> None:
        pass

    def end_headers(self) -> None:
        # Sin caché: cada cambio en ui/ se ve al recargar.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        if self.path == "/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            q: queue.Queue = queue.Queue()
            API.clients.append(q)
            try:
                # Algo enseguida y de más de 1 KB: mientras el canal no ha soltado su primer bloque, Edge sin ventana
                # da la página por «cargando» y solo entrega los movimientos del ratón cada 5 s (las pruebas de
                # arrastre se eternizan).
                self.wfile.write(b":" + b" " * 2048 + b"\n\n")
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                        self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
            except OSError:
                pass
            finally:
                API.clients.remove(q)
            return
        super().do_GET()

    def do_POST(self) -> None:
        if not self.path.startswith("/api/"):
            self.send_error(404)
            return
        name = self.path[5:]
        length = int(self.headers.get("Content-Length") or 0)
        args = json.loads(self.rfile.read(length) or b"[]")
        method = getattr(API, name, None)
        if name.startswith("_") or not callable(method):
            self.send_error(404, f"No existe {name}")
            return
        try:
            body = json.dumps(method(*args), ensure_ascii=False).encode("utf-8")
        except Exception as e:  # noqa: BLE001
            self.send_error(500, f"{type(e).__name__}: {e}")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    print(f"Navaja (desarrollo) en http://127.0.0.1:{port}/?dev", flush=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
