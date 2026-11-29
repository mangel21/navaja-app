"""Navaja: abre la ventana. Uso: pythonw main.py [--abrir] [archivos...]

Si Navaja ya está abierta, le pasa los archivos y se cierra (así funciona el clic
derecho con varios archivos seleccionados). Con --abrir (doble clic en un archivo cuando
Navaja es el programa para abrirlo) audio, vídeo, fotos y PDF se abren solo en su visor, una
ventana aparte e independiente: la ventana principal (explorador, convertir…) no se carga
hasta que se pide («Abrir en Navaja», «Mostrar en la carpeta» o el acceso directo).
"""
from __future__ import annotations

import ctypes
import json
import os
import socket
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from navaja import brand  # noqa: E402

ROOT = brand.ROOT
PORT = brand.INSTANCE_PORT  # puerto local para la instancia única (otro para pruebas)


def hand_over(paths: list[str], open_: bool) -> bool:
    """True si ya había una Navaja abierta y ha recibido los archivos."""
    # Este proceso viene de un clic del usuario: le cede el permiso de pasar al frente.
    ctypes.windll.user32.AllowSetForegroundWindow(-1)
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=1.5) as s:
            s.sendall(json.dumps({"paths": paths, "open": open_}).encode("utf-8"))
        return True
    except OSError:
        return False


def claim_instance() -> socket.socket | None:
    """El primer proceso que consigue el puerto es la instancia principal."""
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        server.bind(("127.0.0.1", PORT))
    except OSError:
        server.close()
        return None
    server.listen(16)
    return server


def serve_instance(server: socket.socket, api) -> None:
    while True:
        try:
            conn, _ = server.accept()
        except OSError:
            return
        try:
            with conn:
                conn.settimeout(5)
                chunks = []
                while data := conn.recv(65536):
                    chunks.append(data)
            message = json.loads(b"".join(chunks).decode("utf-8"))
            raw = message.get("paths", []) if isinstance(message, dict) else []
            paths = [p for p in raw if isinstance(p, str) and Path(p).exists()]
            open_ = bool(message.get("open")) if isinstance(message, dict) else False
        except (OSError, ValueError):
            continue  # conexión rota o mensaje que no es nuestro: se ignora
        api.shell_open(paths, open_)  # visor aparte, o la principal (que se abre si hace falta)


def no_stale_ui() -> None:
    """pywebview sirve la interfaz siempre en el mismo puerto (42001) y quiere mandar «no-cache», pero
    bottle.static_file descarta esa cabecera: WebView2 guardaba los CSS y JS a ojo y, tras actualizar
    Navaja, podía seguir usando una versión vieja (pasó con pdfview.css). Con «no-cache» el navegador
    pregunta cada vez y, si el archivo no ha cambiado, recibe un 304 sin contenido."""
    import bottle

    static_file = bottle.static_file

    def fresh(*args, **kwargs):
        res = static_file(*args, **kwargs)
        res.set_header("Cache-Control", "no-cache")
        return res

    bottle.static_file = fresh


def main() -> None:
    from navaja.winshell import APP_ID, THEME_COLORS, configure_taskbar, title_bar

    open_ = "--abrir" in sys.argv[1:]
    paths = [str(Path(p).resolve()) for p in sys.argv[1:] if not p.startswith("--") and Path(p).exists()]
    # Identidad propia en la barra de tareas, separada de otros programas de Python.
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    server = claim_instance()
    if server is None:
        if hand_over(paths, open_):
            return
        # El puerto lo tiene otro programa: arrancamos igualmente, sin instancia única.

    # Reproductor: que suene al abrir con doble clic (sin pulsar antes en la ventana) y que
    # respondan las teclas multimedia y el panel de Windows. La variable sustituye a los
    # argumentos que pone pywebview, así que se repite el suyo.
    os.environ.setdefault("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", " ".join([
        "--disable-features=ElasticOverscroll",
        "--autoplay-policy=no-user-gesture-required",
        "--enable-features=HardwareMediaKeyHandling",
    ]))
    import webview
    from webview.dom import DOMEventHandler

    no_stale_ui()
    from navaja.api import APP_DIR, Api

    api = Api()
    viewer_first = open_ and api.viewer_kind(paths) is not None
    api.queue_initial([] if viewer_first else paths, open_)

    def on_drop(event: dict) -> None:
        files = (event.get("dataTransfer") or {}).get("files") or []
        dropped = [f["pywebviewFullPath"] for f in files if f.get("pywebviewFullPath")]
        if dropped and not api.dropped_by_us(dropped):  # lo que arrastra el propio explorador ya lo trata él
            api.emit("files", {"paths": dropped, "source": "drop"})

    def make_main() -> None:
        """La ventana principal. Al arrancar, o más tarde si Navaja se abrió solo como visor."""
        dark, back, bar, ink = THEME_COLORS.get(api.settings_get().get("theme"), THEME_COLORS["negro"])
        window = webview.create_window(
            brand.NAME,
            url=str(ROOT / "ui" / "index.html"),
            js_api=api,
            width=1320,
            height=840,
            min_size=(1080, 680),
            background_color=back.upper(),
            text_select=False,
        )
        api.attach(window)
        window.events.closing += api.main_closing

        def setup() -> None:
            window.events.shown.wait(15)
            try:
                hwnd = int(window.native.Handle.ToInt64())
            except Exception:  # noqa: BLE001
                hwnd = 0
            if hwnd:
                configure_taskbar(hwnd)
                title_bar(hwnd, dark, bar, ink)
                ctypes.windll.user32.SetForegroundWindow(hwnd)
            # Solo «drop» (para la ruta completa de lo soltado). Escuchar también dragenter/dragover desde Python
            # mandaba el evento entero, serializado, en cada movimiento: el arrastre iba con medio segundo de
            # retraso y la ventana parecía pillada. Permitir soltar ya lo hace app.js.
            window.dom.document.events.drop += DOMEventHandler(on_drop, True, False)

        threading.Thread(target=setup, daemon=True).start()

    api.set_main_factory(make_main)
    if viewer_first:
        api.viewer_open(paths)  # doble clic desde fuera: solo el visor
    else:
        make_main()

    def on_start() -> None:
        if server is not None:
            threading.Thread(target=serve_instance, args=(server, api), daemon=True).start()

    webview.start(
        on_start,
        http_server=True,  # los módulos JS no cargan desde file://
        # No el 42001 de pywebview: allí quedaron en caché CSS viejos (ver no_stale_ui). Otro puerto es otro
        # origen y la interfaz no guarda nada en el navegador, así que se empieza limpio.
        http_port=brand.UI_PORT,
        icon=str(ROOT / "ui" / "navaja.ico"),
        private_mode=False,
        storage_path=str(APP_DIR / "webview"),
        debug="--debug" in sys.argv,
    )
    api.shutdown()  # se ha cerrado la última ventana
    if server is not None:
        server.close()
    # Salida directa: al apagarse Python, algún hilo en segundo plano aún podía hablar con una ventana ya cerrada
    # y .NET terminaba con «Excepción no controlada» (InvalidAsynchronousStateException).
    sys.stdout.flush() if sys.stdout else None
    os._exit(0)


if __name__ == "__main__":
    main()
