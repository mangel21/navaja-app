"""Navaja: abre la ventana. Uso: pythonw main.py [archivos...]

Si Navaja ya está abierta, le pasa los archivos y se cierra (así funciona el clic derecho
«Convertir con Navaja» con varios archivos seleccionados: Windows lanza una instancia por archivo).

    --integrar / --desintegrar   añade o quita «Convertir con Navaja» del clic derecho (lo usa el instalador)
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


def hand_over(paths: list[str]) -> bool:
    """True si ya había una Navaja abierta y ha recibido los archivos."""
    # Este proceso viene de un clic del usuario: le cede el permiso de pasar al frente.
    ctypes.windll.user32.AllowSetForegroundWindow(-1)
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=1.5) as s:
            s.sendall(json.dumps({"paths": paths}).encode("utf-8"))
        return True
    except OSError:
        return False


def claim_instance() -> socket.socket | None:
    """El primer proceso que consigue el puerto es la instancia principal."""
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):  # que otro programa no pueda escuchar en el mismo puerto
        server.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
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
        except (OSError, ValueError):
            continue  # conexión rota o mensaje que no es nuestro: se ignora
        api.shell_open(paths)


def webview2_installed() -> bool:
    """El runtime de WebView2 deja su versión (`pv`) en el registro de EdgeUpdate, del equipo o del usuario."""
    import winreg

    guid = r"{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    for root, key in ((winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{guid}"),
                      (winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{guid}"),
                      (winreg.HKEY_CURRENT_USER, rf"Software\Microsoft\EdgeUpdate\Clients\{guid}")):
        try:
            with winreg.OpenKey(root, key) as k:
                if str(winreg.QueryValueEx(k, "pv")[0]) not in ("", "0.0.0.0"):
                    return True
        except OSError:
            continue
    return False


def no_stale_ui() -> None:
    """pywebview quiere mandar «no-cache» con la interfaz, pero bottle.static_file descarta esa cabecera: WebView2
    guardaba los CSS y JS a ojo y, tras actualizar Navaja, podía seguir usando una versión vieja. Con «no-cache» el
    navegador pregunta cada vez y, si el archivo no ha cambiado, recibe un 304 sin contenido."""
    import bottle

    static_file = bottle.static_file

    def fresh(*args, **kwargs):
        res = static_file(*args, **kwargs)
        res.set_header("Cache-Control", "no-cache")
        return res

    bottle.static_file = fresh


def main() -> None:
    # El instalador lleva sus propios accesos. Solo registra la integración con el Explorador.
    if sys.argv[1:] in (["--integrar"], ["--desintegrar"]):
        from navaja import winshell

        action = winshell.install if sys.argv[1] == "--integrar" else winshell.uninstall
        action(shortcuts=False)
        return

    from navaja.winshell import APP_ID, THEME_COLORS, configure_taskbar, title_bar

    paths = [str(Path(p).resolve()) for p in sys.argv[1:] if not p.startswith("--") and Path(p).exists()]
    if brand.IS_STORE and not webview2_installed():
        # El paquete de la Store no instala WebView2 (algunos Windows 10 no lo traen): aviso propio y fuera.
        ctypes.windll.user32.MessageBoxW(
            None, "Navaja necesita Microsoft Edge WebView2, que no está en este equipo.\n\n"
                  "Descárgalo gratis de Microsoft (busca «WebView2 Runtime») y vuelve a abrir Navaja.", brand.NAME, 0x30)
        os.startfile("https://developer.microsoft.com/microsoft-edge/webview2/")  # noqa: S606 - página oficial fija
        return
    # Identidad propia en la barra de tareas, separada de otros programas de Python. Un paquete MSIX ya la trae.
    if not brand.IS_STORE:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    server = claim_instance()
    if server is None:
        if hand_over(paths):
            return
        # El puerto lo tiene otro programa: arrancamos igualmente, sin instancia única.

    os.environ.setdefault("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-features=ElasticOverscroll")
    import webview
    from webview.dom import DOMEventHandler

    no_stale_ui()
    from navaja.api import APP_DIR, Api

    api = Api()
    api.queue_initial(paths)

    def on_drop(event: dict) -> None:
        files = (event.get("dataTransfer") or {}).get("files") or []
        dropped = [f["pywebviewFullPath"] for f in files if f.get("pywebviewFullPath")]
        if dropped:
            api.emit("files", {"paths": dropped, "source": "drop"})

    dark, back, bar, ink = THEME_COLORS.get(api.settings_get().get("theme"), THEME_COLORS["negro"])
    window = webview.create_window(
        brand.NAME,
        url=str(ROOT / "ui" / "index.html"),
        js_api=api,
        width=1240,
        height=800,
        min_size=(980, 640),
        background_color=back.upper(),
        text_select=False,
    )
    api.attach(window)

    def setup() -> None:
        window.events.shown.wait(15)
        try:
            hwnd = int(window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001
            hwnd = 0
        if hwnd:
            if not brand.IS_STORE:  # una app empaquetada no puede fijar su propio AppUserModelID
                configure_taskbar(hwnd)
            title_bar(hwnd, dark, bar, ink)
            ctypes.windll.user32.SetForegroundWindow(hwnd)
        # Solo «drop» (para la ruta completa de lo soltado). Escuchar también dragenter/dragover desde Python
        # mandaba el evento entero, serializado, en cada movimiento, y el arrastre iba con retraso.
        window.dom.document.events.drop += DOMEventHandler(on_drop, True, False)

    threading.Thread(target=setup, daemon=True).start()

    def on_start() -> None:
        if server is not None:
            threading.Thread(target=serve_instance, args=(server, api), daemon=True).start()

    webview.start(
        on_start,
        http_server=True,  # los módulos JS no cargan desde file://
        http_port=brand.UI_PORT,  # siempre el mismo origen: los ajustes de WebView2 se conservan
        icon=str(ROOT / "ui" / "navaja.ico"),
        private_mode=False,
        storage_path=str(APP_DIR / "webview"),
        debug="--debug" in sys.argv,
    )
    api.shutdown()  # se ha cerrado la ventana
    if server is not None:
        server.close()
    # Salida directa: al apagarse Python, algún hilo en segundo plano aún podía hablar con una ventana ya cerrada
    # y .NET terminaba con «Excepción no controlada» (InvalidAsynchronousStateException).
    sys.stdout.flush() if sys.stdout else None
    os._exit(0)


if __name__ == "__main__":
    main()
