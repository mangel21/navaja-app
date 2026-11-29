"""Lo que la interfaz puede pedir a Python (window.pywebview.api.*).

Cada método público se llama desde JavaScript y devuelve datos serializables a JSON.
Los avisos de Python a la interfaz (progreso, archivos arrastrados) van por `emit`.
"""
from __future__ import annotations

import base64
import ctypes
import importlib
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from . import brand, remote, tools, updates, winshell
from . import license as licensing
from .engines import FAILED, load_all
from .i18n import _, desktop_language, in_language, language
from .jobs import JobError, JobManager
from .registry import DESCRIBERS, THUMBNAILERS, catalog, kind_of

# NAVAJA_HOME: otra carpeta de ajustes y caché (para probar sin tocar una instalación).
APP_DIR = brand.DATA_DIR
SETTINGS_FILE = APP_DIR / "settings.json"
DEFAULT_SETTINGS: dict[str, Any] = {
    "dest_mode": "ask",  # ask · same · folder
    "dest_folder": "",
    "last_folder": "",
    "open_when_done": False,
    "overwrite": False,
    "theme": "negro",  # negro · grafito · claro · crema (css/app.css)
    "lang": "auto",
    "tips": True,  # ayudas al pasar el ratón (con la estética de Navaja; nunca el recuadro de Windows)
    "pct_style": "paneles",  # marcador grande de Convertir (js/bigpct.js)
    "flow_layout": "ramas",  # las miniaturas viajan por detrás del panel
    "flow_sweep": "glow",  # las cifras se encienden al pasar la banda
    "check_updates": True,  # mirar una vez al día si hay versión nueva (navaja/updates.py)
    "prefs": {},  # última operación, formato y opciones por familia
}
MAX_FOLDER_FILES = 2000


def _skip(path: Path) -> bool:
    """Archivos que nunca se añaden: bloqueos de Office, ocultos, temporales."""
    name = path.name
    return name.startswith(("~$", ".")) or name.lower() in ("desktop.ini", "thumbs.db")


class Api:
    def __init__(self) -> None:
        self._window = None
        self._lock = threading.Lock()
        self._thumbs: dict[tuple[str, float, int], str | None] = {}
        self._initial: list[str] = []
        self._settings = self._load_settings()
        # Los motores (PyMuPDF, trimesh, pandas…) tardan en importarse: se cargan mientras se abre la ventana.
        self._engines = threading.Event()
        threading.Thread(target=self._load_engines, name="navaja-engines", daemon=True).start()
        self._jobs = JobManager(self.emit, event_language=self._desktop_language)
        self._closing = False
        # Móvil, licencia y actualizaciones: nada de red ni de servidores hasta que la ventana ya está abierta.
        self._remote = remote.Remote(self, APP_DIR)
        self._license = licensing.License(APP_DIR)
        self._updates = updates.Updates(APP_DIR)
        threading.Thread(target=self._background_start, name="navaja-background", daemon=True).start()

    def _background_start(self) -> None:
        time.sleep(3)
        if self._closing:
            return
        if self._remote.enabled:
            self._remote.start()
        self._license.recheck()
        if self._settings.get("check_updates", True) and not brand.IS_STORE:  # en la Store actualiza Microsoft
            try:
                info = self._updates.check()
            except Exception:  # noqa: BLE001 - un aviso de versión nunca rompe nada
                return
            if info.get("available"):
                self.emit("update", info)

    def _load_engines(self) -> None:
        try:
            load_all()
        finally:
            self._engines.set()
        # Con la ventana ya abierta se precarga PyMuPDF (miniaturas de PDF). pandas y trimesh solo cuando llega a
        # Convertir una tabla o un modelo 3D (inspect).
        time.sleep(2)
        self._preload(["pymupdf"])

    @staticmethod
    def _preload(names: list[str]) -> None:
        for name in names:
            try:
                importlib.import_module(name)
            except Exception:  # noqa: BLE001 - si falta, ya lo dirá el motor al usarlo
                pass

    # Conexión con la ventana ---------------------------------------------------
    def attach(self, window) -> None:
        self._window = window

    def window_theme(self, dark: bool, bg: str, fg: str) -> None:
        """La barra de título de Windows sigue al tema elegido en Ajustes."""
        try:
            hwnd = int(self._window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001 - sin ventana nativa (servidor de desarrollo, pruebas)
            return
        winshell.title_bar(hwnd, bool(dark), str(bg), str(fg))

    def emit(self, event: str, payload: Any) -> None:
        if self._closing or self._window is None:
            return
        data = json.dumps({"type": event, "payload": payload}, ensure_ascii=False)
        try:
            self._window.evaluate_js(f"window.navaja && window.navaja.receive({data})")
        except Exception:  # noqa: BLE001 - la ventana puede estar cerrándose
            pass

    def mark(self, label: str) -> None:
        """Con NAVAJA_TIMING=1 apunta en arranque.log cuándo pasa cada cosa (hora absoluta)."""
        if os.environ.get("NAVAJA_TIMING"):
            APP_DIR.mkdir(parents=True, exist_ok=True)
            with (APP_DIR / "arranque.log").open("a", encoding="utf-8") as f:
                f.write(f"{time.time():.3f}\t{label}\n")

    def queue_initial(self, paths: list[str]) -> None:
        self._initial = [p for p in paths if p]

    def shell_open(self, paths: list[str]) -> None:
        """Archivos que llegan de otra instancia (clic derecho con Navaja ya abierta): a Convertir, y al frente."""
        if paths:
            self.emit("files", {"paths": paths, "source": "shell"})
        try:
            hwnd = int(self._window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001 - sin ventana nativa (servidor de desarrollo)
            return
        user32 = ctypes.windll.user32
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        user32.SetForegroundWindow(hwnd)

    def initial_files(self) -> dict[str, Any]:
        """Archivos con los que se lanzó la ventana (clic derecho → «Convertir con Navaja»)."""
        paths, self._initial = self._initial, []
        return {"paths": paths}

    def shutdown(self) -> None:
        if self._closing:
            return
        self._closing = True
        self._jobs.shutdown()
        self._remote.stop()

    def _desktop_language(self) -> str:
        return desktop_language(self._settings["lang"])

    def _request_language(self) -> str:
        return language(self._desktop_language())

    # Móvil (navaja/remote.py) -------------------------------------------------------
    @in_language(_request_language)
    def remote_status(self) -> dict[str, Any]:
        return self._remote.status()

    @in_language(_request_language)
    def remote_enable(self, on: bool) -> dict[str, Any]:
        self._remote.set_enabled(bool(on))
        return self._remote.status()

    @in_language(_request_language)
    def remote_scope(self, scope: str) -> dict[str, Any]:
        self._remote.set_scope(scope)
        return self._remote.status()

    @in_language(_request_language)
    def remote_pair(self) -> dict[str, Any]:
        self._remote.pair_start()
        return self._remote.status()

    @in_language(_request_language)
    def remote_pair_cancel(self) -> dict[str, Any]:
        self._remote.pair_cancel()
        return self._remote.status()

    @in_language(_request_language)
    def remote_revoke(self, device_id: str) -> dict[str, Any]:
        self._remote.revoke(device_id)
        return self._remote.status()

    @in_language(_request_language)
    def remote_tailscale(self, on: bool) -> dict[str, Any]:
        res = remote.tailscale_serve(self._remote.port, bool(on))
        return {**res, "status": self._remote.status()}

    # Licencia y actualizaciones ------------------------------------------------------
    @in_language(_request_language)
    def license_status(self) -> dict[str, Any]:
        return self._license.status()

    @in_language(_request_language)
    def license_activate(self, key: str) -> dict[str, Any]:
        return self._license.activate(key)

    @in_language(_request_language)
    def license_deactivate(self) -> dict[str, Any]:
        return self._license.deactivate()

    def update_check(self, force: bool = False) -> dict[str, Any]:
        if brand.IS_STORE:
            return {"current": brand.VERSION, "available": False, "reachable": False, "store_edition": True}
        return self._updates.check(force=bool(force))

    def app_info(self) -> dict[str, Any]:
        return {"name": brand.NAME, "version": brand.VERSION, "website": brand.WEBSITE, "store": brand.STORE_URL,
                "repo": f"https://github.com/{brand.REPO}", "support": brand.SUPPORT_EMAIL,
                "store_edition": brand.IS_STORE}

    def open_url(self, url: str) -> bool:
        """Solo enlaces web (tienda, versiones, guía): nunca rutas ni otros protocolos."""
        if not str(url).startswith("https://"):
            return False
        import webbrowser

        return webbrowser.open(url)

    # Catálogo y ajustes -----------------------------------------------------------
    @in_language(_request_language)
    def catalog(self) -> dict[str, Any]:
        self._engines.wait()
        data = catalog()
        data["failed"] = FAILED
        return data

    def gpu(self) -> str | None:
        self._engines.wait()
        from .engines import media

        return {"h264_nvenc": "NVIDIA NVENC", "h264_qsv": "Intel Quick Sync", "h264_amf": "AMD AMF"}.get(media.gpu_encoder() or "")

    def _load_settings(self) -> dict[str, Any]:
        try:
            stored = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            stored = {}
        settings = {**DEFAULT_SETTINGS, **stored}
        if settings["lang"] not in ("auto", "es", "en"):
            settings["lang"] = "auto"
        return settings

    def settings_get(self) -> dict[str, Any]:
        return {**self._settings, "resolved_lang": self._desktop_language()}

    def settings_set(self, changes: dict[str, Any]) -> dict[str, Any]:
        changes = dict(changes or {})
        if "lang" in changes and changes["lang"] not in ("auto", "es", "en"):
            changes.pop("lang")
        with self._lock:
            self._settings.update(changes)
            APP_DIR.mkdir(parents=True, exist_ok=True)
            tmp = SETTINGS_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._settings, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(SETTINGS_FILE)
        return self.settings_get()

    @in_language(_request_language)
    def tools_status(self) -> list[dict[str, Any]]:
        rows = tools.status()
        gpu = self.gpu()
        rows.insert(1, {"name": _("Codificación por GPU"), "ok": bool(gpu), "detail": gpu or _("No disponible: se usa la CPU"), "role": _("Vídeo")})
        return rows

    # Archivos ---------------------------------------------------------------------
    def pick_files(self, multiple: bool = True) -> list[str]:
        import webview

        start = self._settings.get("last_folder") or str(Path.home())
        result = self._window.create_file_dialog(webview.FileDialog.OPEN, directory=start, allow_multiple=multiple)
        paths = list(result or [])
        if paths:
            self.settings_set({"last_folder": str(Path(paths[0]).parent)})
        return paths

    def pick_folder(self, initial: str = "") -> str | None:
        import webview

        start = initial if initial and Path(initial).is_dir() else self._settings.get("last_folder") or str(Path.home())
        result = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=start)
        if not result:
            return None
        folder = result[0] if isinstance(result, (list, tuple)) else result
        return str(folder)

    def inspect(self, paths: list[str]) -> list[dict[str, Any]]:
        """Datos básicos de cada archivo (rápido). Las carpetas se expanden."""
        files: list[Path] = []
        for raw in paths:
            p = Path(raw)
            if p.is_dir():
                for root, dirs, names in os.walk(p):
                    dirs.sort(key=str.lower)
                    dirs[:] = [d for d in dirs if not d.startswith((".", "$"))]
                    for name in sorted(names, key=str.lower):
                        child = Path(root) / name
                        if not _skip(child):
                            files.append(child)
                        if len(files) >= MAX_FOLDER_FILES:
                            break
                    if len(files) >= MAX_FOLDER_FILES:
                        break
            elif p.is_file() and not _skip(p):
                files.append(p)
        kinds = {kind_of(p) for p in files}
        heavy = [m for k, m in (("data", "pandas"), ("model3d", "trimesh")) if k in kinds and m not in sys.modules]
        if heavy:
            threading.Thread(target=self._preload, args=(heavy,), daemon=True).start()
        out = []
        for p in files:
            st = p.stat()
            out.append({
                "path": str(p),
                "name": p.name,
                "ext": p.suffix.lower().lstrip("."),
                "kind": kind_of(p),
                "size": st.st_size,
                "folder": p.parent.name,
                "dir": str(p.parent),
            })
        return out

    @in_language(_request_language)
    def describe(self, path: str) -> dict[str, str]:
        self._engines.wait()
        p = Path(path)
        fn = DESCRIBERS.get(kind_of(p) or "")
        if not fn:
            return {}
        try:
            return {_(str(k)): str(v) for k, v in (fn(p) or {}).items()}
        except Exception:  # noqa: BLE001 - los metadatos son un extra: nunca rompen la lista
            return {}

    def thumbnail(self, path: str, size: int = 96) -> str | None:
        self._engines.wait()
        p = Path(path)
        try:
            key = (str(p), p.stat().st_mtime, int(size))
        except OSError:
            return None
        if key in self._thumbs:
            return self._thumbs[key]
        fn = THUMBNAILERS.get(kind_of(p) or "")
        url = None
        if fn:
            try:
                data = fn(p, int(size))
                if data:
                    mime = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
                    url = f"data:{mime};base64,{base64.b64encode(data).decode()}"
            except Exception:  # noqa: BLE001
                url = None
        if len(self._thumbs) > 400:  # son imágenes en base64 en memoria: sin tope crecían toda la sesión
            self._thumbs.clear()
        self._thumbs[key] = url
        return url

    # PDF (editor de páginas) --------------------------------------------------------
    @in_language(_request_language)
    def pdf_pages(self, path: str) -> dict[str, Any]:
        self._engines.wait()
        from .engines import pdf

        p = Path(path)
        try:
            if p.suffix.lower() != ".pdf":
                # Una imagen entra en el editor como una página.
                return {"ok": True, "pages": [{"w": 1, "h": 1, "rotation": 0}], "image": True}
            sizes = pdf.page_sizes(str(p), p.stat().st_mtime)
            return {"ok": True, "pages": [{"w": w, "h": h, "rotation": r} for w, h, r in sizes], "image": False}
        except JobError as e:
            return {"ok": False, "error": str(e)}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": _("No se puede abrir: {e}", e=e)}

    def pdf_page_image(self, path: str, index: int, width: int = 220) -> str | None:
        self._engines.wait()
        from .engines import pdf

        p = Path(path)
        try:
            if p.suffix.lower() != ".pdf":
                return self.thumbnail(path, int(width * 1.4))
            data = pdf.page_png(p, int(index), int(width))
            return "data:image/jpeg;base64," + base64.b64encode(data).decode()
        except Exception:  # noqa: BLE001
            return None

    # Trabajos -----------------------------------------------------------------------
    @in_language(_request_language)
    def submit(self, op_id: str, inputs: list[str], target: str | None, opts: dict, dest: dict) -> dict[str, Any]:
        self._engines.wait()
        try:
            destination = {"overwrite": bool(self._settings.get("overwrite", False)), **(dest or {})}
            jobs = self._jobs.submit(op_id, inputs, target, opts or {}, destination)
            return {"ok": True, "jobs": jobs}
        except JobError as e:
            return {"ok": False, "error": str(e)}

    def cancel(self, job_id: str) -> None:
        self._jobs.cancel(job_id)

    @in_language(_request_language)
    def jobs(self) -> list[dict[str, Any]]:
        return self._jobs.list()

    @in_language(_request_language)
    def clear_jobs(self) -> list[dict[str, Any]]:
        self._jobs.clear_finished()
        return self._jobs.list()

    # Sistema ------------------------------------------------------------------------
    def open_path(self, path: str) -> bool:
        try:
            os.startfile(path)  # noqa: S606 - abrir con el programa predeterminado es justo lo que se pide
            return True
        except OSError:
            return False

    def reveal(self, path: str) -> bool:
        """Muestra el archivo en el explorador que use el usuario (File Pilot, Directory Opus… o el de Windows)."""
        p = Path(path)
        if not p.exists():
            return False
        if p.is_dir():
            os.startfile(p)  # noqa: S606 - las carpetas ya se abren con el explorador predeterminado
            return True
        manager = tools.file_manager()
        if manager and manager[1] == "File Pilot":
            subprocess.Popen([manager[0], str(p)])  # con la ruta de un archivo, abre su carpeta y lo selecciona
        elif manager:
            subprocess.Popen([manager[0], str(p.parent)])
        else:
            subprocess.Popen(["explorer", "/select,", str(p)])
        return True

    @in_language(_request_language)
    def windows_integration(self, action: str = "status") -> dict[str, Any]:
        """«Convertir con Navaja» en el clic derecho. Los accesos directos los pone el instalador."""
        if brand.IS_STORE:
            # En un paquete MSIX el HKCU que escribe la app es privado: el Explorador no lo vería (docs/STORE.md).
            return {"menu": False, "unavailable": True}
        if action == "install":
            winshell.install(shortcuts=False, menu_text=_("Convertir con Navaja"))
        elif action == "uninstall":
            winshell.uninstall(shortcuts=False)
        return winshell.status()
