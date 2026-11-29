"""Lo que la interfaz puede pedirle a Python (window.pywebview.api.*).

Cada método público se llama desde JavaScript y devuelve datos serializables a JSON.
Los avisos de Python a la interfaz (progreso, archivos arrastrados) van por `emit`.
"""
from __future__ import annotations

import base64
import ctypes
import importlib
import json
import os
import secrets
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from . import brand, files, pdfview, signatures, tools, viewer, winshell
from .engines import FAILED, load_all
from .jobs import JobError, JobManager
from .registry import DESCRIBERS, THUMBNAILERS, catalog, kind_of

# NAVAJA_HOME: otra carpeta de ajustes y caché (para probar sin tocar la instancia del usuario).
APP_DIR = brand.DATA_DIR
SETTINGS_FILE = APP_DIR / "settings.json"
DEFAULT_SETTINGS: dict[str, Any] = {
    "dest_mode": "ask",  # ask · same · folder
    "dest_folder": "",
    "last_folder": "",
    "download_folder": str(Path.home() / "Downloads"),
    "open_when_done": False,
    "overwrite": False,
    "theme": "negro",  # negro · grafito · claro · crema (css/app.css)
    "tips": False,  # ayudas al pasar el ratón (con la estética de Navaja; nunca el recuadro de Windows)
    "pct_style": "paneles",  # marcador grande de Convertir: paneles · segmentos · puntos · ninguno (js/bigpct.js)
    "flow_layout": "ramas",  # ramas: las miniaturas viajan por detrás del panel · limpio: solo el panel
    "flow_sweep": "glow",  # glow: las cifras se encienden al pasar la banda · invert: la banda se rellena e invierte
    "quicklook": "panel",  # Espacio en el explorador: panel a la derecha (panel) u hoja encima (window)
    "prefs": {},  # última operación, formato y opciones por familia
    "player": {"volume": 0.9, "muted": False, "repeat": "off", "shuffle": False, "rate": 1},
    "recent": [],  # últimos archivos abiertos en Navaja (vista Abrir)
    "pdf": {"theme": "light", "sidebar": True, "side": "thumbs", "view": "continuous", "spread": "none", "mark": "#ffe14d"},
    "pdf_autosave": True,  # las anotaciones se escriben solas dentro del PDF
    "pdf_last": {},  # por archivo: página y zoom donde se quedó
    "files": {"view": "list", "preview": False, "hidden": False, "sort": ["name", 1], "pins": [], "tabs": [], "tab": 0, "sizes": False},
}
MAX_FOLDER_FILES = 2000
MAX_RECENT = 12
UI_DIR = Path(__file__).resolve().parent.parent / "ui"
FLOAT_SIZE = {"audio": (400, 176), "video": (520, 330), "image": (440, 340), "pdf": (560, 720)}  # px lógicos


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
        self._initial_open = False
        self._settings = self._load_settings()
        # Los motores (PyMuPDF, trimesh, pandas…) tardan unos 2 s en importarse: se cargan
        # mientras se abre la ventana. Lo que los necesita espera a _engines; el reproductor no.
        self._engines = threading.Event()
        threading.Thread(target=self._load_engines, name="navaja-engines", daemon=True).start()
        self._media = viewer.MediaServer(APP_DIR / "cache")
        self._pdf = pdfview.PdfManager(self.emit, APP_DIR / "backups", lambda: bool(self._settings.get("pdf_autosave", True)))
        self._media.pdf = self._pdf
        self._media.engines = self._engines
        self._watcher = files.DirWatcher(lambda path: self.emit("fs-changed", {"path": path}))
        self._searches: dict[str, threading.Event] = {}
        self._search_counts = files.SearchCounts(APP_DIR / "cache" / "busqueda-totales.json")
        self._jobs = JobManager(self.emit)
        self._floats: dict[str, dict[str, Any]] = {}  # fid -> {kind, state, pin, window, viewer}
        self._closing = False
        # Ventana principal bajo demanda: con doble clic en una foto desde fuera, Navaja abre solo el visor y la
        # principal no existe hasta que hace falta («Mostrar en la carpeta», «Abrir en Navaja», acceso directo).
        self._make_main = None  # lo pone main.py: crea la ventana principal
        self._main_ready = False  # su interfaz ya escucha avisos (main_hello)
        self._main_creating = False
        self._main_queue: list[dict[str, Any]] = []  # avisos que esperan a que la principal esté lista
        self._shell_last: dict[str, Any] = {"at": 0.0, "dir": "", "paths": [], "fid": ""}

    def _load_engines(self) -> None:
        try:
            load_all()
        finally:
            self._engines.set()
        # Con la ventana ya abierta se precarga PyMuPDF (lector de PDF y miniaturas). pandas y trimesh (83 MB y
        # más de 1 s de procesador entre los dos) solo cuando llega a Convertir una tabla o un modelo 3D (inspect).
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
        self._main_ready = False
        self._main_creating = False

    def set_main_factory(self, make) -> None:
        self._make_main = make

    def main_hello(self) -> list[dict[str, Any]]:
        """La interfaz principal ya escucha: recibe lo que esperaba a que se abriera."""
        with self._lock:
            self._main_ready = True
            queued, self._main_queue = self._main_queue, []
        return queued

    def to_main(self, event: str, payload: Any = None, front: bool = True) -> bool:
        """Aviso para la ventana principal. Si no está abierta (Navaja se abrió solo como visor), la abre y el
        aviso le llega en cuanto cargue."""
        with self._lock:
            waiting = self._window is None or not self._main_ready
            if waiting:
                self._main_queue.append({"type": event, "payload": payload})
                create = (self._window is None and not self._main_creating and self._make_main is not None
                          and not self._closing)
                self._main_creating |= create  # otro aviso mientras se crea no abre otra
        if waiting:
            if create:
                self._make_main()
            return True
        self.emit(event, payload)
        if front:
            self.main_front()
        return True

    def main_front(self) -> None:
        """Trae la principal delante (con ctypes, sin tocar el formulario desde otro hilo)."""
        try:
            hwnd = int(self._window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001 - aún no tiene ventana nativa
            return
        user32 = ctypes.windll.user32
        if user32.IsIconic(hwnd):
            user32.ShowWindowAsync(hwnd, 9)  # SW_RESTORE
        user32.SetForegroundWindow(hwnd)

    @staticmethod
    def viewer_kind(paths: list[str]) -> str | None:
        """Familia que se abre en un visor aparte (audio, vídeo, fotos o PDF), o None."""
        kinds = {kind_of(p) for p in paths if Path(p).is_file()}
        kind = kind_of(paths[0]) if paths else None
        return kind if kind in viewer.OPENABLE and kind in kinds and kind in FLOAT_SIZE else None

    def shell_open(self, paths: list[str], open_: bool) -> None:
        """Llega algo de fuera (doble clic en el Explorador, «Abrir con», acceso directo).
        Abrir un archivo que Navaja sabe ver: solo el visor, en su ventana. Lo demás (convertir, carpetas o el
        acceso directo sin archivos): la ventana principal."""
        if open_ and self.viewer_kind(paths):
            self.viewer_open(paths)
        elif paths:
            self.to_main("files", {"paths": paths, "source": "shell", "open": open_})
        else:
            self.to_main("show-main", None)

    def viewer_open(self, paths: list[str]) -> dict[str, Any]:
        """Abre archivos en un visor aparte: el que ya haya de ese tipo, o uno nuevo. Varios seleccionados en el
        Explorador llegan como procesos casi simultáneos de la misma carpeta: se juntan en el mismo visor."""
        kind = self.viewer_kind(paths)
        if kind is None:
            return {"ok": False}
        paths = [p for p in paths if kind_of(p) == kind]
        now, folder = time.monotonic(), str(Path(paths[0]).parent).lower()
        last = self._shell_last
        if now - last["at"] < 0.6 and folder == last["dir"] and last["fid"] in self._floats:
            paths = list(dict.fromkeys([*last["paths"], *paths]))
        fid = last["fid"] if last["fid"] in self._floats and self._floats[last["fid"]]["kind"] == kind else ""
        fid = fid or next((f for f, e in self._floats.items() if e["kind"] == kind), "")
        if kind in ("audio", "video") and self._main_ready:
            self.emit("pause-media", None)  # no dos cosas sonando a la vez
        if fid:
            entry = self._floats[fid]
            if not entry.get("booted"):
                entry["state"] = {**entry["state"], "paths": paths}  # aún cargando: lo leerá al arrancar
            else:
                self.win_send(fid, "float-open-paths", {"paths": paths})
                self.float_front(fid)
                self.win_send(fid, "float-focus")
        else:
            res = self._float_create(kind, {"paths": paths}, viewer=True)
            fid = res.get("fid", "")
        self._shell_last = {"at": now, "dir": folder, "paths": paths, "fid": fid}
        return {"ok": bool(fid), "fid": fid}

    def main_closing(self) -> None:
        """Se cierra la ventana principal. Sus ventanitas aparte se van con ella, pero los visores abiertos desde
        fuera siguen: Navaja solo se apaga del todo si no queda ninguno."""
        viewers = [e for e in self._floats.values() if e.get("viewer")]
        if not viewers:
            self.shutdown()
            return
        self._window = None
        self._main_ready = False
        self._main_queue = []
        minis = {f: e for f, e in self._floats.items() if not e.get("viewer")}
        for fid in minis:
            self._floats.pop(fid, None)
        for entry in minis.values():
            if entry["window"] is not None:
                threading.Thread(target=entry["window"].destroy, daemon=True).start()
        self._watcher.stop()

    def _any_window(self):
        """Ventana para los diálogos de Windows: la principal o, si no está, un visor."""
        if self._window is not None:
            return self._window
        return next((e["window"] for e in self._floats.values() if e["window"] is not None), None)

    def window_theme(self, dark: bool, bg: str, fg: str) -> None:
        """La barra de título de Windows sigue al tema elegido en Ajustes."""
        try:
            hwnd = int(self._window.native.Handle.ToInt64())
        except Exception:  # noqa: BLE001 - sin ventana nativa (servidor de desarrollo, pruebas)
            return
        winshell.title_bar(hwnd, bool(dark), str(bg), str(fg))
        for fid in list(self._floats):
            self.win_send(fid, "theme", None)

    def emit(self, event: str, payload: Any) -> None:
        if self._closing:
            return
        # 9. Lo del lector de PDF también a las ventanas aparte de PDF (guardado, cambios en el disco), aunque la
        # principal no esté abierta.
        if event.startswith("pdf") and self._floats:
            for fid, entry in list(self._floats.items()):
                if entry["kind"] == "pdf":
                    self.win_send(fid, event, payload)
        if self._window is None:
            return
        data = json.dumps({"type": event, "payload": payload}, ensure_ascii=False)
        try:
            self._window.evaluate_js(f"window.navaja && window.navaja.receive({data})")
        except Exception:  # noqa: BLE001 - la ventana puede estar cerrándose
            pass

    def mark(self, label: str) -> None:
        """Con NAVAJA_TIMING=1 apunta en arranque.log cuándo pasa cada cosa (hora absoluta),
        para medir desde fuera lo que tarda en abrir y sonar."""
        if os.environ.get("NAVAJA_TIMING"):
            APP_DIR.mkdir(parents=True, exist_ok=True)
            with (APP_DIR / "arranque.log").open("a", encoding="utf-8") as f:
                f.write(f"{time.time():.3f}\t{label}\n")

    def queue_initial(self, paths: list[str], open_: bool = False) -> None:
        self._initial = [p for p in paths if p]
        self._initial_open = open_
        if open_ and any(p.lower().endswith(".pdf") for p in self._initial):
            # Doble clic en un PDF: PyMuPDF y Pillow se cargan ya, mientras se abre la ventana.
            threading.Thread(target=self._warm_pdf, name="navaja-pdf-warm", daemon=True).start()

    @staticmethod
    def _warm_pdf() -> None:
        for name in ("pymupdf", "PIL.Image"):
            try:
                importlib.import_module(name)
            except Exception:  # noqa: BLE001 - si falta, se verá al abrir
                pass

    def initial_files(self) -> dict[str, Any]:
        """Archivos con los que se lanzó la ventana. open: abrirlos (doble clic), no convertirlos."""
        paths, self._initial = self._initial, []
        return {"paths": paths, "open": self._initial_open}

    def shutdown(self) -> None:
        if self._closing:
            return
        self._closing = True
        self.close_floats()
        self._watcher.stop()
        self._pdf.close_all()
        self._jobs.shutdown()
        self._media.shutdown()

    # Catálogo y ajustes -----------------------------------------------------------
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
        return {**DEFAULT_SETTINGS, **stored}

    def settings_get(self) -> dict[str, Any]:
        return self._settings

    def settings_set(self, changes: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._settings.update(changes or {})
            APP_DIR.mkdir(parents=True, exist_ok=True)
            tmp = SETTINGS_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._settings, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(SETTINGS_FILE)
        return self._settings

    def tools_status(self) -> list[dict[str, Any]]:
        rows = tools.status()
        gpu = self.gpu()
        rows.insert(1, {"name": "Codificación por GPU", "ok": bool(gpu), "detail": gpu or "No disponible: se usa la CPU", "role": "Vídeo"})
        return rows

    # Archivos ---------------------------------------------------------------------
    def pick_files(self, multiple: bool = True) -> list[str]:
        import webview

        start = self._settings.get("last_folder") or str(Path.home())
        result = self._any_window().create_file_dialog(webview.FileDialog.OPEN, directory=start, allow_multiple=multiple)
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

    def describe(self, path: str) -> dict[str, str]:
        self._engines.wait()
        p = Path(path)
        fn = DESCRIBERS.get(kind_of(p) or "")
        if not fn:
            return {}
        try:
            return {str(k): str(v) for k, v in (fn(p) or {}).items()}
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
            return {"ok": False, "error": f"No se puede abrir: {e}"}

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

    def clipboard_text(self) -> str:
        try:
            import win32clipboard

            win32clipboard.OpenClipboard()
            try:
                if win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_UNICODETEXT):
                    return str(win32clipboard.GetClipboardData(win32clipboard.CF_UNICODETEXT))[:2000]
            finally:
                win32clipboard.CloseClipboard()
        except Exception:  # noqa: BLE001
            pass
        return ""

    # Abrir: reproductor (y, más adelante, visor de imágenes, vídeo y PDF) ---------------
    def media_open(self, paths: list[str]) -> dict[str, Any]:
        """Prepara archivos para abrirlos en Navaja. Con uno solo, la cola es su carpeta."""
        files = [Path(p) for p in paths if Path(p).is_file() and kind_of(p) in viewer.OPENABLE]
        if not files:
            return {"ok": False, "error": "Navaja aún no abre este tipo de archivo. De momento, audio, vídeo, imágenes y PDF."}
        kind = kind_of(files[0])
        files = [p for p in files if kind_of(p) == kind]  # una cola por familia: audio, vídeo, imágenes o PDF
        if kind == "pdf":  # los PDF no hacen cola: cada uno es una pestaña y se abre con pdf_open
            self._remember(files[0])
            return {"ok": True, "kind": "pdf", "items": [{"path": str(p), "name": p.name} for p in files], "start": 0}
        queue = viewer.siblings(files[0]) if len(files) == 1 else files[: viewer.MAX_QUEUE]
        start = next((i for i, p in enumerate(queue) if p == files[0]), 0)
        self._remember(files[0])
        return {"ok": True, "kind": kind, "items": [self._media.item(p) for p in queue], "start": start}

    def media_meta(self, path: str) -> dict[str, Any]:
        p = Path(path)
        kind = kind_of(p)
        if kind == "video":
            try:
                return {"ok": True, **viewer.video_meta(p)}
            except (JobError, OSError, ValueError) as e:
                return {"ok": False, "error": str(e) or "No se puede leer este vídeo.", "plan": "stream", "duration": 0}
        return viewer.image_meta(p) if kind == "image" else viewer.audio_meta(p)

    def media_playable(self, path: str) -> dict[str, Any]:
        """URL de una copia que WebView2 sí sabe reproducir (para WMA, AIFF, ALAC…)."""
        try:
            return {"ok": True, "src": self._media.url_for(viewer.playable(Path(path), self._media.cache))}
        except JobError as e:
            return {"ok": False, "error": str(e)}
        except OSError as e:
            return {"ok": False, "error": f"No se puede leer el archivo: {e}"}

    # Lector de PDF --------------------------------------------------------------------
    def pdf_open(self, path: str, password: str = "") -> dict[str, Any]:
        res = self._pdf.open(path, password)
        if res.get("ok"):
            res["base"] = self._media.base()
            res["resume"] = (self._settings.get("pdf_last") or {}).get(str(Path(path)).lower())
            self._remember(Path(path))
        return res

    def pdf_close(self, sid: str) -> bool:
        return self._pdf.close(sid)

    def pdf_close_all(self) -> bool:
        """Cierra todos los PDF abiertos (las pruebas empiezan así, sin sesiones de antes)."""
        self._pdf.close_all()
        return True

    def pdf_reload(self, sid: str) -> dict[str, Any]:
        res = self._pdf.reload(sid)
        if res.get("ok"):
            res["base"] = self._media.base()
        return res

    def pdf_annots(self, sid: str, items: list[dict[str, Any]]) -> bool:
        sess = self._pdf.get(sid)
        if sess is None:
            return False
        sess.apply_annots(items or [])
        return True

    def pdf_save(self, sid: str) -> bool:
        sess = self._pdf.get(sid)
        return sess.save() if sess else True

    def pdf_search(self, sid: str, query: str, start: int = 0) -> dict[str, Any]:
        sess = self._pdf.get(sid)
        if sess is None:
            return {"hits": [], "next": None}
        return sess.search(query, int(start))

    def pdf_page_text(self, sid: str, page: int) -> str:
        sess = self._pdf.get(sid)
        return sess.page_text(int(page)) if sess else ""

    def pdf_remember(self, path: str, state: dict[str, Any]) -> None:
        last = dict(self._settings.get("pdf_last") or {})
        key = str(Path(path)).lower()
        last.pop(key, None)
        last[key] = state
        while len(last) > 300:
            last.pop(next(iter(last)))
        self.settings_set({"pdf_last": last})

    def pdf_save_copy(self, sid: str) -> dict[str, Any]:
        """«Guardar una copia…»: el PDF tal como está, con sus anotaciones, en otro sitio."""
        import webview

        sess = self._pdf.get(sid)
        parent = self._any_window()
        if sess is None or parent is None:
            return {"ok": False, "error": "No se puede guardar ahora."}
        result = parent.create_file_dialog(
            webview.FileDialog.SAVE, directory=str(sess.path.parent), save_filename=sess.path.name)
        if not result:
            return {"ok": False, "cancelled": True}
        target = Path(result if isinstance(result, str) else result[0])
        if target.suffix.lower() != ".pdf":
            target = target.with_suffix(".pdf")
        try:
            sess.save_copy(target)
        except Exception as e:  # la copia también puede fallar al aplicar las anotaciones
            return {"ok": False, "error": f"No se ha podido guardar: {e}"}
        return {"ok": True, "path": str(target)}

    def pdf_export_image(self, sid: str, page: int, dpi: int = 200) -> dict[str, Any]:
        """Guarda una página como PNG (para pegarla en un documento)."""
        import webview

        sess = self._pdf.get(sid)
        parent = self._any_window()
        if sess is None or parent is None:
            return {"ok": False, "error": "No se puede exportar ahora."}
        result = parent.create_file_dialog(
            webview.FileDialog.SAVE, directory=str(sess.path.parent), save_filename=f"{sess.path.stem} - página {int(page) + 1}.png")
        if not result:
            return {"ok": False, "cancelled": True}
        target = Path(result if isinstance(result, str) else result[0])
        data, _ = sess.render(int(page), int(dpi) / 72, None, "png")
        try:
            target.write_bytes(data)
        except OSError as e:
            return {"ok": False, "error": f"No se ha podido guardar: {e}"}
        return {"ok": True, "path": str(target)}

    # Firmas del lector de PDF (navaja/signatures.py) ----------------------------------------------
    def _signatures(self) -> signatures.Store:
        return signatures.Store(APP_DIR / "firmas")

    def pdf_signatures(self) -> list[dict[str, Any]]:
        return self._signatures().list()

    def pdf_signature_draw(self, url: str) -> dict[str, Any]:
        """Firma dibujada en Navaja (data URL del lienzo)."""
        return self._signatures().add_data_url(url)

    def pdf_signature_import(self) -> dict[str, Any]:
        """Firma desde una imagen (foto o escáner): se elige el archivo y se le quita el fondo."""
        import webview

        parent = self._any_window()
        if parent is None:
            return {"ok": False, "error": "No se puede abrir el selector ahora."}
        result = parent.create_file_dialog(webview.FileDialog.OPEN, directory=str(Path.home() / "Pictures"),
                                           file_types=("Imágenes (*.png;*.jpg;*.jpeg;*.webp;*.bmp)", "Todos los archivos (*.*)"))
        if not result:
            return {"ok": False, "cancelled": True}
        return self._signatures().add_image(str(result[0] if isinstance(result, (list, tuple)) else result))

    def pdf_signature_delete(self, name: str) -> bool:
        return self._signatures().delete(name)

    def recent_files(self) -> list[dict[str, Any]]:
        out = []
        for raw in self._settings.get("recent", []):
            p = Path(raw)
            if p.is_file():
                out.append({"path": raw, "name": p.name, "folder": p.parent.name, "ext": p.suffix.lower().lstrip("."),
                            "kind": kind_of(p), "size": p.stat().st_size})
        return out

    def _remember(self, path: Path) -> None:
        recent = [str(path)] + [p for p in self._settings.get("recent", []) if Path(p) != path]
        self.settings_set({"recent": recent[:MAX_RECENT]})

    # Explorador de archivos ---------------------------------------------------------------
    def fs_list(self, path: str) -> dict[str, Any]:
        return files.list_dir(path)

    def fs_places(self) -> dict[str, Any]:
        return {"known": files.known_folders(), "drives": files.drives(), "home": str(Path.home())}

    def fs_watch(self, path: str) -> None:
        self._watcher.watch(path)

    def fs_resolve(self, text: str, base: str = "") -> dict[str, Any]:
        """Lo que se escribe en la barra de dirección: una carpeta, un archivo (se abre su carpeta) o nada.
        Las rutas relativas («..», «Carpeta A») se entienden desde `base`, la carpeta abierta."""
        p = files.norm(text, expand=True, base=base)
        if not p:
            return {"ok": True, "kind": "root", "path": ""}
        if os.path.isdir(p):
            return {"ok": True, "kind": "dir", "path": p}
        if os.path.isfile(p):
            return {"ok": True, "kind": "file", "path": p, "dir": os.path.dirname(p)}
        return {"ok": False, "error": "No existe esa ruta."}

    def fs_rename(self, path: str, name: str) -> dict[str, Any]:
        return files.rename(path, name)

    def fs_mkdir(self, parent: str, name: str = "") -> dict[str, Any]:
        return files.make_dir(parent, name)

    def fs_newfile(self, parent: str, name: str = "") -> dict[str, Any]:
        return files.make_file(parent, name)

    def fs_trash(self, paths: list[str], permanent: bool = False) -> dict[str, Any]:
        return files.trash(paths, permanent)

    def fs_copy(self, paths: list[str], dest: str) -> dict[str, Any]:
        return files.copy_to(paths, dest)

    def fs_move(self, paths: list[str], dest: str) -> dict[str, Any]:
        return files.move_to(paths, dest)

    def fs_drag_out(self, paths: list[str]) -> str:
        """Arrastra archivos con el arrastre de Windows: así se pueden soltar en otras apps (un chat, el correo,
        el Explorador). Dentro de Navaja también llegan, y el explorador los trata como un arrastre suyo.
        Devuelve lo que hizo el destino: «copy», «move» o «none»."""
        try:
            form = self._window.native
        except Exception:  # noqa: BLE001 - sin ventana nativa (servidor de desarrollo, pruebas)
            return "none"
        ok = [str(Path(p)) for p in paths if os.path.exists(p)]
        if not ok:
            return "none"
        from System import Action, Array, String
        from System.Windows.Forms import DataFormats, DataObject, DragDropEffects

        out = {"effect": "none"}
        done = threading.Event()

        def go() -> None:
            try:
                data = DataObject(DataFormats.FileDrop, Array[String](ok))
                self._drag_out = (ok, None)
                effect = form.DoDragDrop(data, DragDropEffects.Copy | DragDropEffects.Move)
                out["effect"] = "move" if effect == DragDropEffects.Move else "copy" if effect == DragDropEffects.Copy else "none"
            finally:
                self._drag_out = (ok, time.monotonic())
                done.set()

        form.BeginInvoke(Action(go))
        done.wait(600)
        return out["effect"]

    def dropped_by_us(self, paths: list[str]) -> bool:
        """¿Estos archivos soltados en la ventana son los que Navaja está arrastrando (o acaba de arrastrar)?
        Entonces ya los trató el explorador y no hay que añadirlos otra vez."""
        sent, ended = getattr(self, "_drag_out", (None, None))
        if not sent or (ended is not None and time.monotonic() - ended > 2):
            return False
        return {p.lower() for p in paths} <= {p.lower() for p in sent}

    def fs_clip_set(self, paths: list[str], cut: bool = False) -> bool:
        return files.clip_set(paths, cut)

    def fs_clip(self) -> dict[str, Any]:
        return files.clip_get()

    def fs_paste(self, dest: str) -> dict[str, Any]:
        return files.paste(dest)

    def fs_props(self, path: str) -> bool:
        """Las Propiedades de Windows (seguridad, versiones anteriores…): desde la ventana propia de Navaja."""
        return files.properties(path)

    def fs_total(self, paths: list[str]) -> dict[str, Any]:
        """Tamaño y número de archivos de una selección (carpetas incluidas, con tope de tiempo)."""
        size = nfiles = ndirs = 0
        partial = False
        end = time.monotonic() + 30
        for p in paths:
            left = end - time.monotonic()
            if left <= 0:
                partial = True
                break
            try:
                if os.path.isdir(p):
                    r = files.folder_size(p, limit_s=left)
                    size, nfiles, ndirs, partial = size + r["size"], nfiles + r["files"], ndirs + r["dirs"] + 1, partial or r["partial"]
                else:
                    size, nfiles = size + os.stat(p).st_size, nfiles + 1
            except OSError:
                partial = True
        return {"size": size, "files": nfiles, "dirs": ndirs, "partial": partial}

    def fs_details(self, path: str) -> dict[str, Any]:
        return files.details(path)

    def fs_set_attrs(self, path: str, readonly: bool | None = None, hidden: bool | None = None) -> dict[str, Any]:
        return files.set_attrs(path, readonly, hidden)

    def fs_open_with(self, path: str) -> bool:
        return files.open_with(path)

    def fs_terminal(self, path: str) -> bool:
        return files.open_terminal(path)

    def fs_size(self, path: str, limit: float = 30) -> dict[str, Any]:
        return files.folder_size(path, limit_s=max(1.0, min(60.0, float(limit))))

    def fs_media_info(self, paths: list[str]) -> dict[str, str]:
        """Duración (audio, vídeo) o resolución (imagen) para la columna del explorador."""
        return files.media_info(paths)

    def fs_duplicate(self, paths: list[str]) -> dict[str, Any]:
        """Copia junto al original («nombre - copia»), cada uno en su carpeta."""
        created: list[str] = []
        groups: dict[str, list[str]] = {}
        for p in paths:
            groups.setdefault(os.path.dirname(os.path.normpath(p)), []).append(p)
        for folder, group in groups.items():
            res = files.copy_to(group, folder, duplicate=True)
            if not res.get("ok") or res.get("aborted"):
                return {**res, "created": created + res.get("created", [])}
            created += res.get("created", [])
        return {"ok": True, "aborted": False, "created": created}

    def fs_link(self, path: str) -> dict[str, Any]:
        return files.link(path)

    def fs_peek(self, path: str, limit: int = 262144) -> dict[str, Any]:
        return files.peek(path, limit)

    def fs_media_url(self, path: str) -> dict[str, Any]:
        """URL del servidor local para mostrar un archivo cualquiera (vista rápida del explorador)."""
        p = Path(path)
        if not p.is_file():
            return {"ok": False, "error": "Ese archivo ya no existe."}
        out = {"ok": True, "src": self._media.url_for(p)}
        if kind_of(p) == "video":
            # HEVC del iPhone y compañía: si WebView2 no lo decodifica, la vista rápida usa la conversión al vuelo.
            it = self._media.item(p)
            out.update(stream=it["stream"], cloud=it["cloud"])
        return out

    def fs_untrash(self, paths: list[str]) -> dict[str, Any]:
        return files.untrash(paths)

    def fs_rename_many(self, pairs: list[list[str]]) -> dict[str, Any]:
        return files.rename_many(pairs)

    def fs_zip(self, paths: list[str], dest_dir: str, name: str = "") -> dict[str, Any]:
        return files.make_zip(paths, files.norm(dest_dir), name)  # norm: «C:» es «C:\», no la carpeta actual de C

    def fs_unzip(self, path: str, dest_dir: str) -> dict[str, Any]:
        return files.unzip(path, files.norm(dest_dir))

    def fs_hash(self, path: str, algo: str = "sha256") -> dict[str, Any]:
        return files.hash_file(path, algo)

    def fs_search(self, sid: str, root: str, query: str, hidden: bool = False) -> None:
        """Busca en `root` y subcarpetas; los resultados llegan por el aviso «fs-search» en tandas."""
        self.fs_search_cancel(sid)
        cancel = threading.Event()
        self._searches[sid] = cancel

        def emit(items: list[list[Any]], done: bool, scanned: int, limited: bool = False, total: int | None = None) -> None:
            if not cancel.is_set():
                self.emit("fs-search", {"sid": sid, "items": items, "done": done, "scanned": scanned, "limited": limited, "total": total})

        def run() -> None:
            try:
                files.search(files.norm(root), query, emit, cancel, hidden, counts=self._search_counts)
            finally:
                if self._searches.get(sid) is cancel:
                    self._searches.pop(sid, None)

        threading.Thread(target=run, name="navaja-search", daemon=True).start()

    def fs_trash_start(self, job: str, paths: list[str], permanent: bool = False) -> None:
        """Papelera (o borrado) con el progreso en Navaja: avisos «fs-op» {job, done, total, name} y al final
        {job, finished, ok, aborted, error, done: [rutas]}. Se cancela con fs_search_cancel(job)."""
        cancel = threading.Event()
        self._searches[job] = cancel

        def run() -> None:
            try:
                res = files.trash_batched(paths, permanent, lambda d, t, n: self.emit("fs-op", {"job": job, "done": d, "total": t, "name": n}), cancel)
            except Exception as e:  # noqa: BLE001
                res = {"ok": False, "error": str(e), "done": []}
            finally:
                self._searches.pop(job, None)
            self.emit("fs-op", {"job": job, "finished": True, **res})

        threading.Thread(target=run, name="navaja-trash", daemon=True).start()

    def fs_search_cancel(self, sid: str) -> None:
        stop = self._searches.pop(sid, None)
        if stop is not None:
            stop.set()

    def fs_thumb_base(self) -> str:
        return self._media.base()

    # Trabajos -----------------------------------------------------------------------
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

    def jobs(self) -> list[dict[str, Any]]:
        return self._jobs.list()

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
        """Muestra el archivo en el explorador que use el usuario (File Pilot si es el predeterminado)."""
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

    def windows_integration(self, action: str = "status") -> dict[str, Any]:
        if action == "install":
            winshell.install()
        elif action == "uninstall":
            winshell.uninstall()
        elif action == "player":
            winshell.install_player()
        elif action == "default_apps":
            winshell.install_player()
            winshell.default_apps()
        manager = tools.file_manager()
        return {**winshell.status(), "file_manager": manager[1] if manager else None}

    # Ventanas flotantes ---------------------------------------------------------------------
    # Reproductor, vídeo, fotos o PDF fuera de la ventana principal, en una ventanita sin barra de título (con
    # borde para redimensionar, sombra y esquinas de Windows 11) que puede quedarse siempre delante o detrás.
    # Comparte esta Api: cada ventana se identifica con su fid, y win_send lleva avisos de una a otra.
    def float_open(self, kind: str, state: dict[str, Any], width: int = 0, height: int = 0) -> dict[str, Any]:
        if kind not in FLOAT_SIZE or self._window is None:
            return {"ok": False, "error": "Esto no se puede sacar a una ventana aparte."}
        return self._float_create(kind, state, width, height)

    def _float_create(self, kind: str, state: dict[str, Any], width: int = 0, height: int = 0,
                      viewer: bool = False) -> dict[str, Any]:
        """viewer: visor abierto desde fuera (doble clic en el Explorador, un adjunto de WhatsApp…). Es una ventana
        normal, centrada y más grande, independiente de la principal: cerrarlo no cierra Navaja."""
        import webview

        fid = secrets.token_hex(4)
        work = self._work_area()
        if viewer:
            w, h = self._viewer_size(kind, work)
            pin = self._settings.get("viewer_pin") or "normal"
        else:
            w, h = (int(width), int(height)) if width and height else FLOAT_SIZE[kind]
            pin = "top"
        if work is None:
            x = y = None
        elif viewer and kind != "audio":
            x, y = int(work[0] + (work[2] - work[0] - w) / 2), int(work[1] + (work[3] - work[1] - h) / 2)
        else:
            x, y = int(work[2] - w - 24), int(work[3] - h - 24)  # abajo a la derecha, como un mini reproductor
        _, back, _, _ = winshell.THEME_COLORS.get(self._settings.get("theme"), winshell.THEME_COLORS["negro"])
        self._floats[fid] = {"kind": kind, "state": state, "pin": pin, "window": None, "size": (w, h),
                             "anchor": (x + w, y + h) if x is not None else None, "viewer": viewer}
        # Nace fuera de la pantalla y se trae a su sitio ya sin la barra de título de Windows (antes se veía la
        # franja blanca encima de la nuestra). No se puede quitar antes: pywebview la enseña enseguida, oculta
        # WebView2 no arranca, y cambiar el borde rehace la ventana y aborta WebView2 si aún está arrancando
        # («Clase no registrada»). Así que se hace al cargar la página, en el hilo de la ventana.
        win = webview.create_window(
            "Navaja", url=str(UI_DIR / "float.html") + f"?fid={fid}&kind={kind}" + ("&viewer=1" if viewer else ""),
            js_api=self, width=w, height=h, x=-32000 if x is not None else None, y=-32000 if x is not None else None,
            min_size=(220, 120), on_top=pin == "top", background_color=back.upper(), text_select=False)
        self._floats[fid]["window"] = win
        win.events.loaded += lambda: self._on_form(fid, lambda: self._float_present(fid))
        win.events.closed += lambda: self._float_gone(fid)
        return {"ok": True, "fid": fid}

    def _work_area(self) -> tuple[float, float, float, float] | None:
        """Zona útil (sin la barra de tareas), en px lógicos, del monitor de la ventana principal o, si no está
        abierta, del monitor donde está el ratón (donde se acaba de hacer doble clic)."""
        import ctypes.wintypes as wt

        try:
            user32 = ctypes.windll.user32

            class MonitorInfo(ctypes.Structure):
                _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD)]

            info = MonitorInfo()
            info.cbSize = ctypes.sizeof(MonitorInfo)
            hwnd = 0
            if self._window is not None:
                try:
                    hwnd = int(self._window.native.Handle.ToInt64())
                except Exception:  # noqa: BLE001 - aún sin ventana nativa
                    hwnd = 0
            if hwnd:
                monitor = user32.MonitorFromWindow(hwnd, 2)
                scale = (user32.GetDpiForWindow(hwnd) or 96) / 96
            else:
                pt = wt.POINT()
                user32.GetCursorPos(ctypes.byref(pt))
                monitor = user32.MonitorFromPoint(pt, 2)
                scale = (user32.GetDpiForSystem() or 96) / 96
            user32.GetMonitorInfoW(monitor, ctypes.byref(info))
            r = info.rcWork
            return r.left / scale, r.top / scale, r.right / scale, r.bottom / scale
        except Exception:  # noqa: BLE001 - sin datos del monitor, Windows elige
            return None

    @staticmethod
    def _viewer_size(kind: str, work: tuple[float, float, float, float] | None) -> tuple[int, int]:
        """Tamaño de un visor abierto desde fuera: cómodo para ver, sin tapar toda la pantalla."""
        W, H = (work[2] - work[0], work[3] - work[1]) if work else (1600, 860)
        if kind == "audio":
            return FLOAT_SIZE["audio"]
        if kind == "pdf":
            return int(min(1000, W * 0.62)), int(H * 0.9)
        if kind == "video":
            w = int(min(1280, W * 0.62))
            return w, int(w * 9 / 16)
        return int(min(1400, W * 0.66)), int(min(980, H * 0.8))

    def _float_present(self, fid: str) -> None:
        if self._floats.get(fid, {}).get("shown"):
            return
        self._float_style(fid)
        self._float_fit(fid)
        form, entry = self._float_form(fid), self._floats.get(fid)
        if form is None or entry is None:
            return
        entry["shown"] = True
        if entry["anchor"]:
            from System.Drawing import Point

            scale = (ctypes.windll.user32.GetDpiForWindow(int(form.Handle.ToInt64())) or 96) / 96
            right, bottom = entry["anchor"]
            form.Location = Point(round(right * scale) - form.Width, round(bottom * scale) - form.Height)
        self._float_topmost(fid)
        form.Activate()

    def _float_style(self, fid: str) -> None:
        """Antes de enseñarla (en el hilo de la ventana): sin barra de título pero con borde, esquinas redondeadas
        y la identidad de Navaja en la barra de tareas."""
        entry = self._floats.get(fid)
        if not entry:
            return
        try:
            import System.Windows.Forms as WinForms

            form = entry["window"].native
            form.ControlBox = False
            form.Text = ""
            form.FormBorderStyle = WinForms.FormBorderStyle.Sizable
            hwnd = int(form.Handle.ToInt64())
            corner = ctypes.c_int(2)  # DWMWCP_ROUND
            ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(corner), 4)
            dark, _, bar, ink = winshell.THEME_COLORS.get(self._settings.get("theme"), winshell.THEME_COLORS["negro"])
            winshell.title_bar(hwnd, dark, bar, ink)
            winshell.configure_taskbar(hwnd)
        except Exception:  # noqa: BLE001 - es estético: si falla, queda con su barra de Windows
            import traceback

            traceback.print_exc()

    def _float_fit(self, fid: str) -> None:
        """El tamaño pedido es el de la página: el borde de Windows (invisible, pero cuenta) va aparte. Se ajusta
        ya enseñada (antes, WinForms lo vuelve a cambiar) sin mover la esquina inferior derecha."""
        entry = self._floats.get(fid)
        form = self._float_form(fid)
        if not entry or form is None:
            return
        from System.Drawing import Point, Size

        scale = (ctypes.windll.user32.GetDpiForWindow(int(form.Handle.ToInt64())) or 96) / 96
        right, bottom = form.Left + form.Width, form.Top + form.Height
        w, h = entry["size"]
        form.ClientSize = Size(round(w * scale), round(h * scale))
        form.Location = Point(right - form.Width, bottom - form.Height)

    def _float_gone(self, fid: str) -> None:
        entry = self._floats.pop(fid, None)
        if entry:
            self.emit("float-closed", {"fid": fid, "kind": entry["kind"]})

    def _float_form(self, fid: str):
        entry = self._floats.get(fid)
        return entry["window"].native if entry and entry["window"] is not None else None

    def float_state(self, fid: str) -> dict[str, Any] | None:
        """Lo que la ventana flotante tiene que abrir al cargar (cola, posición, si sonaba…)."""
        entry = self._floats.get(fid)
        if not entry:
            return None
        entry["booted"] = True
        return {"kind": entry["kind"], "state": entry["state"], "pin": entry["pin"], "viewer": entry.get("viewer", False)}

    def float_list(self) -> list[dict[str, str]]:
        return [{"fid": fid, "kind": e["kind"]} for fid, e in self._floats.items()]

    def win_send(self, to: str, event: str, payload: Any = None) -> bool:
        """Aviso de una ventana a otra: to es «main» o el fid de una flotante."""
        if to == "main":
            if event.startswith("handoff"):  # traspaso de audio o vídeo: la principal ya está abierta
                self.emit(event, payload)
                return True
            return self.to_main(event, payload)  # si no está abierta (visor desde fuera), se abre
        entry = self._floats.get(to)
        if not entry or entry["window"] is None:
            return False
        data = json.dumps({"type": event, "payload": payload, "to": to}, ensure_ascii=False)
        try:
            entry["window"].evaluate_js(f"window.navaja && window.navaja.receive({data})")
            return True
        except Exception:  # noqa: BLE001 - se está cerrando
            return False

    def float_minimize(self, fid: str) -> bool:
        def go() -> None:
            import System.Windows.Forms as WinForms

            self._float_form(fid).WindowState = WinForms.FormWindowState.Minimized

        return self._on_form(fid, go)

    def float_maximize(self, fid: str) -> bool:
        """Maximiza o devuelve a su tamaño un visor. Devuelve si queda maximizado."""
        form = self._float_form(fid)
        if form is None:
            return False
        import System.Windows.Forms as WinForms

        big = form.WindowState != WinForms.FormWindowState.Maximized

        def go() -> None:
            form.WindowState = WinForms.FormWindowState.Maximized if big else WinForms.FormWindowState.Normal

        self._on_form(fid, go)
        return big

    def float_close(self, fid: str) -> bool:
        entry = self._floats.get(fid)
        if entry and entry["window"] is not None:
            threading.Thread(target=entry["window"].destroy, daemon=True).start()
        return bool(entry)

    def _on_form(self, fid: str, fn) -> bool:
        """Ejecuta fn en el hilo de la ventana (las llamadas de JavaScript llegan por otro hilo)."""
        form = self._float_form(fid)
        if form is None:
            return False
        from System import Action

        form.BeginInvoke(Action(fn))
        return True

    def float_drag(self, fid: str) -> bool:
        """Arrastre nativo desde la barra HTML: Windows mueve la ventana (y la encaja en los bordes)."""
        def go() -> None:
            hwnd = int(self._float_form(fid).Handle.ToInt64())
            ctypes.windll.user32.ReleaseCapture()
            ctypes.windll.user32.SendMessageW(hwnd, 0x00A1, 2, 0)  # WM_NCLBUTTONDOWN, HTCAPTION

        return self._on_form(fid, go)

    def float_front(self, fid: str) -> bool:
        """Trae la flotante delante (y la deja «siempre delante» si lo está). False si ya no existe."""
        if fid not in self._floats:
            return False

        def go() -> None:
            form = self._float_form(fid)
            if form is None:
                return
            import System.Windows.Forms as WinForms

            if form.WindowState == WinForms.FormWindowState.Minimized:
                form.WindowState = WinForms.FormWindowState.Normal
            self._float_topmost(fid)
            form.Activate()

        return self._on_form(fid, go)

    def _float_topmost(self, fid: str) -> None:
        """Al quitar la barra de título, WinForms rehace la ventana: se vuelve a poner encima de todo con
        SetWindowPos (HWND_TOPMOST), que es lo que de verdad la deja delante de la principal."""
        entry, form = self._floats.get(fid), self._float_form(fid)
        if not entry or form is None or entry["pin"] != "top":
            return
        form.TopMost = True
        ctypes.windll.user32.SetWindowPos(int(form.Handle.ToInt64()), -1, 0, 0, 0, 0, 0x0001 | 0x0002)

    def float_pin(self, fid: str, mode: str) -> str:
        """top: siempre delante · normal · bottom: detrás de las demás ventanas (vuelve atrás al perder el foco)."""
        entry = self._floats.get(fid)
        if not entry or mode not in ("top", "normal", "bottom"):
            return ""
        entry["pin"] = mode

        def go() -> None:
            form = self._float_form(fid)
            form.TopMost = mode == "top"
            if mode == "bottom":
                self._sink(form)

        self._on_form(fid, go)
        return mode

    @staticmethod
    def _sink(form) -> None:
        # Detrás de todas (HWND_BOTTOM = 1) sin mover, redimensionar ni activar.
        ctypes.windll.user32.SetWindowPos(int(form.Handle.ToInt64()), 1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)

    def float_sink(self, fid: str) -> None:
        """La flotante en modo «detrás» ha perdido el foco: vuelve detrás de las demás ventanas."""
        entry = self._floats.get(fid)
        if entry and entry["pin"] == "bottom":
            self._on_form(fid, lambda: self._sink(self._float_form(fid)))

    def float_size(self, fid: str, width: int, height: int) -> bool:
        """Ajusta la flotante al vídeo sin mover su esquina inferior derecha."""
        entry = self._floats.get(fid)
        if not entry or entry["window"] is None:
            return False
        from webview.window import FixPoint

        # width y height son el área de la página; la ventana suma su borde (invisible, pero cuenta).
        try:
            form = entry["window"].native
            scale = (ctypes.windll.user32.GetDpiForWindow(int(form.Handle.ToInt64())) or 96) / 96
            extra_w = (form.Width - form.ClientSize.Width) / scale
            extra_h = (form.Height - form.ClientSize.Height) / scale
        except Exception:  # noqa: BLE001
            extra_w = extra_h = 0
        entry["window"].resize(max(220, round(width + extra_w)), max(120, round(height + extra_h)),
                               fix_point=FixPoint.SOUTH | FixPoint.EAST)
        return True

    def window_fullscreen(self, fid: str = "") -> bool:
        win = self._window if not fid else (self._floats.get(fid) or {}).get("window")
        if win is None:
            return False
        win.toggle_fullscreen()
        return True

    def close_floats(self) -> None:
        """Al cerrar Navaja. Se vacía antes la lista para que _float_gone no avise a la ventana que se cierra
        (evaluate_js esperaría su respuesta en el mismo hilo y se quedaría colgada)."""
        entries, self._floats = list(self._floats.values()), {}
        for entry in entries:
            if entry["window"] is not None:
                try:
                    entry["window"].destroy()
                except Exception:  # noqa: BLE001
                    pass
