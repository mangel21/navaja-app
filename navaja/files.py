"""Explorador de archivos de Navaja: listados, operaciones con la Papelera y el portapapeles de
Windows, vigilancia de la carpeta abierta, búsqueda en subcarpetas y tamaños de carpeta.

Por qué es rápido:
  · un listado es un solo `os.scandir`: en Windows cada entrada trae ya tamaño, fecha y atributos,
    sin una llamada más por archivo (5 000 entradas en 11 ms, 32 000 en 134 ms);
  · la interfaz recibe listas compactas y pinta solo las filas que se ven; el orden lo calcula ella;
  · copiar, mover y borrar las hace el propio Windows (SHFileOperation): barra de progreso, conflictos
    de nombres, Papelera y deshacer son los de siempre, y no hay que reinventarlos;
  · el portapapeles usa los formatos del Explorador (CF_HDROP y «Preferred DropEffect»), así que se
    puede copiar en Navaja y pegar en cualquier otro programa, y al revés.
"""
from __future__ import annotations

import ctypes
import codecs
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import unicodedata
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable

# Atributos de archivo de Windows
ATTR_READONLY, ATTR_HIDDEN, ATTR_SYSTEM, ATTR_DIR, ATTR_REPARSE = 0x1, 0x2, 0x4, 0x10, 0x400
ATTR_OFFLINE, ATTR_RECALL_OPEN, ATTR_RECALL_DATA = 0x1000, 0x40000, 0x400000
CLOUD_ONLY = ATTR_OFFLINE | ATTR_RECALL_OPEN | ATTR_RECALL_DATA  # OneDrive «solo en la nube»

# Banderas de cada entrada del listado (la interfaz las lee con operaciones de bits)
F_DIR, F_HIDDEN, F_SYSTEM, F_LINK, F_CLOUD, F_READONLY = 1, 2, 4, 8, 16, 32

INVALID_CHARS = '<>:"/\\|?*'
RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in "123456789¹²³"), *(f"LPT{i}" for i in "123456789¹²³")}
SKIP_DIRS = {"node_modules", ".git", "__pycache__", "$recycle.bin", "system volume information"}

# Operaciones de SHFileOperation
FO_MOVE, FO_COPY, FO_DELETE = 1, 2, 3
FOF_SILENT, FOF_RENAMEONCOLLISION, FOF_NOCONFIRMATION = 0x4, 0x8, 0x10
FOF_ALLOWUNDO, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_WANTNUKEWARNING = 0x40, 0x200, 0x400, 0x4000


def flags_of(attrs: int, is_dir: bool) -> int:
    return ((F_DIR if is_dir else 0) | (F_HIDDEN if attrs & ATTR_HIDDEN else 0) | (F_SYSTEM if attrs & ATTR_SYSTEM else 0)
            | (F_LINK if attrs & ATTR_REPARSE else 0) | (F_CLOUD if attrs & CLOUD_ONLY else 0) | (F_READONLY if attrs & ATTR_READONLY else 0))


def norm(path: str, expand: bool = False, base: str = "") -> str:
    """Ruta normalizada: barras de Windows y raíz con barra final. Con `expand` (lo escrito a mano en la barra),
    también variables de entorno, ~ y rutas relativas a `base` («..», «Carpeta A»). Sin él, una carpeta
    llamada %USERNAME% es solo eso."""
    text = (path or "").strip().strip('"') if expand else (path or "")
    if expand:
        text = os.path.expandvars(os.path.expanduser(text))
        if text and base and not os.path.splitdrive(text)[0] and not text.startswith(("\\", "/")):
            text = os.path.join(base, text)
    if not text:
        return ""
    out = os.path.normpath(text)
    if re.fullmatch(r"[A-Za-z]:", out):
        out += "\\"
    return out


def parent_of(path: str) -> str | None:
    """Carpeta que contiene a `path`; en la raíz de una unidad, «Este equipo» (cadena vacía)."""
    if not path:
        return None
    drive, tail = os.path.splitdrive(os.path.normpath(path))
    if drive and not tail.strip("\\/"):
        return ""
    return os.path.dirname(os.path.normpath(path))


# Listados -------------------------------------------------------------------------------------------
def list_dir(path: str) -> dict[str, Any]:
    """Todas las entradas de una carpeta como [nombre, banderas, tamaño, fecha]. Sin ordenar."""
    path = norm(path)
    if not path:
        return {"ok": True, "path": "", "parent": None, "drives": drives(), "items": []}
    started = time.perf_counter()
    items: list[list[Any]] = []
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    st = e.stat(follow_symlinks=False)
                    attrs = getattr(st, "st_file_attributes", 0)
                    is_dir = e.is_dir(follow_symlinks=False) or bool(attrs & ATTR_DIR)
                    if not is_dir and attrs & ATTR_REPARSE and e.is_dir():  # enlace a carpeta
                        is_dir = True
                    items.append([e.name, flags_of(attrs, is_dir), 0 if is_dir else st.st_size, int(st.st_mtime)])
                except OSError:
                    items.append([e.name, 0, 0, 0])
    except FileNotFoundError:
        return {"ok": False, "error": "Esa carpeta ya no existe.", "path": path, "missing": True}
    except NotADirectoryError:
        return {"ok": False, "error": "No es una carpeta.", "path": path, "is_file": True}
    except PermissionError:
        return {"ok": False, "error": "Windows no deja entrar en esta carpeta.", "path": path}
    except OSError as e:
        return {"ok": False, "error": f"No se puede abrir la carpeta: {e.strerror or e}", "path": path}
    free = total = 0
    try:
        usage = shutil.disk_usage(path)
        free, total = usage.free, usage.total
    except OSError:
        pass
    return {"ok": True, "path": path, "parent": parent_of(path), "items": items, "free": free, "total": total,
            "ms": round((time.perf_counter() - started) * 1000, 1)}


def drives() -> list[dict[str, Any]]:
    out = []
    try:
        import win32api
        import win32file

        kinds = {2: "removable", 3: "fixed", 4: "network", 5: "optical", 6: "ram"}
        for root in win32api.GetLogicalDriveStrings().split("\0"):
            if not root:
                continue
            kind = kinds.get(win32file.GetDriveType(root), "fixed")
            label = ""
            total = free = 0
            try:
                label = win32api.GetVolumeInformation(root)[0]
                usage = shutil.disk_usage(root)
                total, free = usage.total, usage.free
            except Exception:  # noqa: BLE001 - unidad sin disco o sin permiso
                pass
            out.append({"path": root, "label": label, "kind": kind, "total": total, "free": free})
    except Exception:  # noqa: BLE001
        for letter in "CDEFGH":
            if os.path.exists(f"{letter}:\\"):
                out.append({"path": f"{letter}:\\", "label": "", "kind": "fixed", "total": 0, "free": 0})
    return out


def _sane_known(path: str | None, label: str, fid: str) -> str | None:
    """Windows a veces deja una carpeta conocida apuntando a la raíz de OneDrive o de la carpeta personal (al
    activar y desactivar la copia de seguridad de OneDrive): «Descargas» acaba abriendo OneDrive entero. En ese
    caso se busca la carpeta de verdad: OneDrive\\Descargas, OneDrive\\Downloads o la de la carpeta personal."""
    if not path:
        return path
    roots = {os.path.normcase(os.path.normpath(r)) for r in (os.environ.get("OneDrive"), str(Path.home())) if r}
    if os.path.normcase(os.path.normpath(path)) not in roots:
        return path
    for base in (os.environ.get("OneDrive"), str(Path.home())):
        for name in (label, fid):
            cand = os.path.join(base, name) if base else ""
            if cand and os.path.isdir(cand):
                return cand
    return path


def known_folders() -> list[dict[str, str]]:
    """Carpetas de siempre del usuario, tal y como las tiene Windows (el Escritorio puede estar en OneDrive)."""
    names = [("Escritorio", "Desktop", "monitor"), ("Descargas", "Downloads", "download"), ("Documentos", "Documents", "file-text"),
             ("Imágenes", "Pictures", "image"), ("Música", "Music", "music"), ("Vídeos", "Videos", "film")]
    out = [{"name": "Carpeta personal", "path": str(Path.home()), "icon": "house"}]
    try:
        from win32com.shell import shell, shellcon

        for label, fid, icon in names:
            try:
                p = _sane_known(shell.SHGetKnownFolderPath(getattr(shellcon, f"FOLDERID_{fid}"), 0, None), label, fid)
                if p and os.path.isdir(p):
                    out.append({"name": label, "path": p, "icon": icon})
            except Exception:  # noqa: BLE001
                pass
    except Exception:  # noqa: BLE001
        for label, fid, icon in names:
            p = Path.home() / ("Desktop" if fid == "Desktop" else fid)
            if p.is_dir():
                out.append({"name": label, "path": str(p), "icon": icon})
    cloud = os.environ.get("OneDrive")
    if cloud and os.path.isdir(cloud):
        out.append({"name": "OneDrive", "path": cloud, "icon": "cloud"})
    return out


# Nombres -----------------------------------------------------------------------------------------------
def check_name(name: str) -> str | None:
    """None si el nombre vale; si no, qué le pasa."""
    if not name or not name.strip():
        return "El nombre no puede estar vacío."
    if any(c in name for c in INVALID_CHARS) or any(ord(c) < 32 for c in name):
        return "Un nombre no puede llevar ninguno de estos caracteres: \\ / : * ? \" < > |"
    if name != name.rstrip(" .") or name != name.lstrip():
        return "Un nombre no puede empezar con espacios ni acabar en espacio o punto."
    if getattr(os.path, "isreserved", lambda n: False)(name) or name.split(".")[0].rstrip(" .").upper() in RESERVED:
        return "Windows reserva ese nombre."
    if len(name) > 255:
        return "El nombre es demasiado largo."
    return None


def rename(path: str, new_name: str) -> dict[str, Any]:
    src = Path(path)
    problem = check_name(new_name)
    if problem:
        return {"ok": False, "error": problem}
    dst = src.with_name(new_name)
    if str(dst) == str(src):
        return {"ok": True, "path": str(src)}
    # Solo cambiar mayúsculas (Foto → foto) es un cambio válido aunque «existan» los dos en NTFS.
    if dst.exists() and dst.name.lower() != src.name.lower():
        return {"ok": False, "error": f"Ya hay algo llamado «{new_name}» en esta carpeta."}
    try:
        os.rename(src, dst)
    except PermissionError:
        return {"ok": False, "error": "Windows no deja cambiar el nombre: puede estar abierto en otro programa."}
    except OSError as e:
        return {"ok": False, "error": f"No se ha podido cambiar el nombre: {e.strerror or e}"}
    return {"ok": True, "path": str(dst)}


def make_dir(parent: str, name: str = "") -> dict[str, Any]:
    base = Path(parent)
    if name:
        problem = check_name(name)
        if problem:
            return {"ok": False, "error": problem}
        target = base / name
        if target.exists():
            return {"ok": False, "error": f"Ya hay algo llamado «{name}» aquí."}
    else:
        target = base / "Nueva carpeta"
        n = 2
        while target.exists():
            target = base / f"Nueva carpeta ({n})"
            n += 1
    try:
        target.mkdir()
    except OSError as e:
        return {"ok": False, "error": f"No se ha podido crear la carpeta: {e.strerror or e}"}
    return {"ok": True, "path": str(target)}


def make_file(parent: str, name: str = "") -> dict[str, Any]:
    base = Path(parent)
    stem, ext = ("Nuevo documento", ".txt") if not name else (Path(name).stem, Path(name).suffix)
    target = base / f"{stem}{ext}"
    n = 2
    while target.exists():
        target = base / f"{stem} ({n}){ext}"
        n += 1
    problem = check_name(target.name)
    if problem:
        return {"ok": False, "error": problem}
    try:
        target.touch(exist_ok=False)
    except OSError as e:
        return {"ok": False, "error": f"No se ha podido crear el archivo: {e.strerror or e}"}
    return {"ok": True, "path": str(target)}


# Copiar, mover, borrar (los hace Windows) ----------------------------------------------------------------
def _hwnd() -> int:
    return int(ctypes.windll.user32.GetForegroundWindow() or 0)


def _shell_op(func: int, sources: list[str], dest: str | None, flags: int) -> dict[str, Any]:
    from win32com.shell import shell

    srcs = [os.path.normpath(s) for s in sources if s]
    if not srcs:
        return {"ok": True, "aborted": False}
    try:
        code, aborted = shell.SHFileOperation((_hwnd(), func, "\0".join(srcs) + "\0\0", (os.path.normpath(dest) + "\0\0") if dest else None, flags, None, None))
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"Windows no ha podido hacerlo: {e}"}
    if code and not aborted:
        return {"ok": False, "error": f"Windows no ha podido terminar la operación (código {code:#x})."}
    return {"ok": True, "aborted": bool(aborted)}


def trash(paths: list[str], permanent: bool = False, quiet: bool = False) -> dict[str, Any]:
    flags = (0 if permanent else FOF_ALLOWUNDO | FOF_WANTNUKEWARNING) | (FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI if quiet else 0)
    return _shell_op(FO_DELETE, paths, None, flags)


def trash_batched(paths: list[str], permanent: bool, progress: Callable[[int, int, str], None],
                  cancel: threading.Event) -> dict[str, Any]:
    """Como trash(), pero sin la ventana de progreso de Windows: por tandas (unas 40 en total), avisando del
    avance para que lo enseñe Navaja. Se mantiene FOF_WANTNUKEWARNING: si algo no cabe en la Papelera y se
    borraría para siempre, Windows lo sigue preguntando (pasa por encima de NOCONFIRMATION)."""
    flags = (0 if permanent else FOF_ALLOWUNDO | FOF_WANTNUKEWARNING) | FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI
    todo = [p for p in paths if p]
    step = max(1, -(-len(todo) // 40))
    done: list[str] = []
    for i in range(0, len(todo), step):
        if cancel.is_set():
            return {"ok": True, "aborted": True, "done": done}
        chunk = todo[i:i + step]
        progress(len(done), len(todo), os.path.basename(chunk[0].rstrip("\\/")))
        res = _shell_op(FO_DELETE, chunk, None, flags)
        if not res.get("ok") or res.get("aborted"):
            # Lo que sí se fue cuenta como hecho (para poder deshacerlo).
            done += [p for p in chunk if not os.path.lexists(p)]
            return {**res, "done": done}
        done += chunk
    progress(len(done), len(todo), "")
    return {"ok": True, "aborted": False, "done": done}


def copy_to(paths: list[str], dest: str, quiet: bool = False, duplicate: bool = False) -> dict[str, Any]:
    flags = FOF_ALLOWUNDO | (FOF_RENAMEONCOLLISION if duplicate else 0) | (FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI if quiet else 0)
    return _transfer(FO_COPY, paths, dest, flags)


def move_to(paths: list[str], dest: str, quiet: bool = False) -> dict[str, Any]:
    flags = FOF_ALLOWUNDO | (FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI if quiet else 0)
    return _transfer(FO_MOVE, paths, dest, flags)


def _inside(dest: str, paths: list[str]) -> bool:
    d = os.path.normcase(os.path.abspath(dest)).rstrip("\\")
    for p in paths:
        s = os.path.normcase(os.path.abspath(p)).rstrip("\\")
        if d == s or d.startswith(s + "\\"):
            return True
    return False


def _transfer(func: int, paths: list[str], dest: str, flags: int) -> dict[str, Any]:
    if _inside(dest, paths):
        return {"ok": False, "error": "No se puede meter una carpeta dentro de sí misma.", "created": []}
    try:
        before = {name.lower() for name in os.listdir(dest)}
        res = _shell_op(func, paths, dest, flags)
        # Solo cuenta como creado por esta operación lo que lleva el nombre exacto de un original o el que pone
        # Windows al copiar con otro nombre («x - copia», «x - copia (2)», «x (2)»). Antes bastaba con que
        # empezara igual, y deshacer podía mandar a la Papelera un archivo ajeno creado a la vez («foto» → «fotografia…»).
        pats = []
        for p in paths:
            name = Path(p.rstrip("\\/")).name
            folder = os.path.isdir(p) or os.path.isdir(os.path.join(dest, name))
            stem, ext = (name, "") if folder else (Path(name).stem, Path(name).suffix)
            pats.append(re.compile(rf"^{re.escape(name)}$|^{re.escape(stem)}( - (copia|copy))?( \(\d+\))?{re.escape(ext)}$", re.I))
        mine = lambda name: any(rx.match(name) for rx in pats)  # noqa: E731
        created = [] if res.get("aborted") else [os.path.abspath(os.path.join(dest, name)) for name in os.listdir(dest)
                                                 if name.lower() not in before and mine(name)]
        # Lo que ya existía con el mismo nombre se ha reemplazado o fusionado: deshacer no lo puede devolver.
        # Al duplicar (FOF_RENAMEONCOLLISION) Windows pone otro nombre y no pisa nada.
        replaced = 0 if res.get("aborted") or flags & FOF_RENAMEONCOLLISION else sum(
            1 for p in paths if Path(p.rstrip("\\/")).name.lower() in before)
        return {**res, "created": created, "replaced": replaced}
    except OSError as e:
        return {"ok": False, "error": f"No se puede leer la carpeta de destino: {e.strerror or e}", "created": []}


# Portapapeles en el formato del Explorador -------------------------------------------------------------------
def clip_set(paths: list[str], cut: bool = False) -> bool:
    import win32clipboard

    files = "\0".join(os.path.normpath(p) for p in paths) + "\0\0"
    data = struct.pack("<IiiII", 20, 0, 0, 0, 1) + files.encode("utf-16-le")  # DROPFILES, texto ancho
    effect = win32clipboard.RegisterClipboardFormat("Preferred DropEffect")
    for _ in range(5):  # otro programa puede tener el portapapeles un instante
        try:
            win32clipboard.OpenClipboard()
            break
        except Exception:  # noqa: BLE001
            time.sleep(0.05)
    else:
        return False
    try:
        win32clipboard.EmptyClipboard()
        win32clipboard.SetClipboardData(win32clipboard.CF_HDROP, data)
        win32clipboard.SetClipboardData(effect, struct.pack("<I", 2 if cut else 1))
    finally:
        win32clipboard.CloseClipboard()
    return True


def clip_get() -> dict[str, Any]:
    import win32clipboard

    try:
        win32clipboard.OpenClipboard()
    except Exception:  # noqa: BLE001
        return {"paths": [], "cut": False}
    try:
        if not win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_HDROP):
            return {"paths": [], "cut": False}
        paths = [str(p) for p in win32clipboard.GetClipboardData(win32clipboard.CF_HDROP)]
        cut = False
        effect = win32clipboard.RegisterClipboardFormat("Preferred DropEffect")
        if win32clipboard.IsClipboardFormatAvailable(effect):
            raw = win32clipboard.GetClipboardData(effect)
            cut = bool(struct.unpack("<I", bytes(raw)[:4])[0] & 2)
        return {"paths": paths, "cut": cut}
    finally:
        win32clipboard.CloseClipboard()


def paste(dest: str, quiet: bool = False) -> dict[str, Any]:
    clip = clip_get()
    if not clip["paths"]:
        return {"ok": False, "error": "No hay archivos copiados.", "created": [], "sources": [], "cut": clip["cut"], "count": 0}
    same = all(os.path.normcase(os.path.dirname(p.rstrip("\\/"))) == os.path.normcase(os.path.normpath(dest)) for p in clip["paths"])
    if clip["cut"] and same:
        return {"ok": True, "aborted": True, "created": [], "sources": clip["paths"], "cut": True, "count": len(clip["paths"])}
    if clip["cut"]:
        res = move_to(clip["paths"], dest, quiet)
        if res.get("ok") and not res.get("aborted"):
            clip_set([], False)
    else:
        res = copy_to(clip["paths"], dest, quiet, duplicate=same)
    return {**res, "sources": clip["paths"], "cut": clip["cut"], "count": len(clip["paths"])}


# Accesos directos y vista previa ------------------------------------------------------------------------
def link(path: str) -> dict[str, Any]:
    if Path(path).suffix.lower() != ".lnk":
        return {"ok": False, "error": "Solo se pueden resolver accesos directos .lnk."}
    try:
        import pythoncom
        from win32com.shell import shell

        pythoncom.CoInitialize()
        shortcut = persist = None
        try:
            shortcut = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
            persist = shortcut.QueryInterface(pythoncom.IID_IPersistFile)
            persist.Load(os.path.abspath(path))
            target = os.path.expandvars(shortcut.GetPath(shell.SLGP_RAWPATH)[0])
            if not target:
                return {"ok": False, "error": "El acceso directo no tiene un destino de archivo."}
            return {"ok": True, "target": target, "dir": os.path.isdir(target), "exists": os.path.exists(target)}
        finally:
            persist = shortcut = None
            pythoncom.CoUninitialize()
    except Exception:  # noqa: BLE001 - COM también falla con accesos dañados
        return {"ok": False, "error": "No se puede leer el acceso directo."}


def peek(path: str, limit: int = 262144) -> dict[str, Any]:
    try:
        limit = int(limit)
        if limit < 0:
            return {"ok": False, "error": "El límite de lectura no puede ser negativo."}
        with open(path, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            sample = f.read(max(limit, 8192))
        raw, truncated = sample[:limit], size > limit
        encoding = "utf-16" if sample.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)) else "utf-8-sig" if sample.startswith(codecs.BOM_UTF8) else ""
        # El BOM de UTF-16 tiene prioridad: sus ceros no indican un archivo binario.
        binary = not encoding and b"\0" in sample[:8192]
        if binary:
            return {"ok": True, "binary": True, "text": "", "truncated": truncated, "encoding": "", "size": size}
        for enc in ([encoding] if encoding else ["utf-8", "cp1252"]):
            try:
                decoder = codecs.getincrementaldecoder(enc)(errors="replace" if enc == "cp1252" else "strict")
                text = decoder.decode(raw, final=not truncated)
                return {"ok": True, "binary": False, "text": text, "truncated": truncated, "encoding": enc, "size": size}
            except UnicodeError:
                continue
        return {"ok": False, "error": "No se puede decodificar el texto."}
    except (OSError, ValueError, TypeError, OverflowError):
        return {"ok": False, "error": "No se puede leer el archivo."}


# Restaurar de la Papelera -------------------------------------------------------------------------------
def untrash(paths: list[str]) -> dict[str, Any]:
    restored: list[str] = []
    missing: list[str] = []
    try:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        app = recycle = item = chosen = None
        candidates: dict[str, tuple[float, Any]] = {}
        try:
            wanted = {os.path.normcase(os.path.abspath(p)): os.path.abspath(p) for p in paths}
            app = win32com.client.Dispatch("Shell.Application")
            recycle = app.NameSpace(10)
            if recycle is None:
                return {"ok": False, "error": "No se puede abrir la Papelera.", "restored": [], "missing": list(wanted.values())}

            def prop(entry: Any, name: str) -> Any:
                try:
                    return entry.ExtendedProperty(name)
                except Exception:  # noqa: BLE001 - no todas las propiedades están disponibles
                    return None

            for item in recycle.Items():
                origin = prop(item, "System.Recycle.DeletedFrom")
                if not origin:
                    continue
                # ItemNameDisplay conserva la extensión en la Papelera de Windows 11;
                # FileName puede faltar y Name/GetDetailsOf pueden ocultarla.
                names = [prop(item, "System.ItemNameDisplay"), prop(item, "System.FileName"), recycle.GetDetailsOf(item, 0), item.Name]
                deleted = prop(item, "System.Recycle.DateDeleted")
                stamp = deleted.timestamp() if hasattr(deleted, "timestamp") else 0
                for name in names:
                    if not name:
                        continue
                    key = os.path.normcase(os.path.abspath(os.path.join(str(origin), str(name))))
                    if key in wanted and (key not in candidates or stamp > candidates[key][0]):
                        candidates[key] = (stamp, item)
            for key, original in wanted.items():
                if key not in candidates:
                    missing.append(original)
                    continue
                if os.path.lexists(original):
                    return {"ok": False, "error": "Ya existe un archivo en la ruta que se quiere restaurar.", "restored": restored, "missing": missing}
                chosen = candidates[key][1]
                chosen.InvokeVerb("undelete")
                # El Shell puede terminar la restauración después de devolver el control.
                deadline = time.monotonic() + 5
                while not os.path.lexists(original) and time.monotonic() < deadline:
                    time.sleep(0.05)
                if not os.path.lexists(original):
                    return {"ok": False, "error": "Windows no ha podido restaurar el archivo.", "restored": restored, "missing": missing}
                restored.append(original)
            return {"ok": True, "restored": restored, "missing": missing}
        finally:
            candidates.clear()
            chosen = item = recycle = app = None
            pythoncom.CoUninitialize()
    except Exception:  # noqa: BLE001 - COM puede fallar por permisos
        return {"ok": False, "error": "No se puede restaurar desde la Papelera.", "restored": restored, "missing": missing}


# Renombrado en lote -------------------------------------------------------------------------------------
def rename_many(pairs: list[list[str]]) -> dict[str, Any]:
    entries: list[tuple[str, str, str]] = []
    current: list[str] = []
    history: list[tuple[int, str, str]] = []
    try:
        sources: set[str] = set()
        targets: set[str] = set()
        for path, name in pairs:
            problem = check_name(name)
            if problem:
                return {"ok": False, "done": [], "error": problem}
            src = os.path.abspath(path)
            dst = os.path.join(os.path.dirname(src), name)
            a, b = os.path.normcase(src), os.path.normcase(dst)
            if a in sources or b in targets:
                return {"ok": False, "done": [], "error": "Hay nombres repetidos en el lote."}
            if not os.path.lexists(src):
                return {"ok": False, "done": [], "error": "Uno de los archivos ya no existe."}
            sources.add(a)
            targets.add(b)
            tmp = os.path.join(os.path.dirname(src), f".navaja-{uuid.uuid4().hex}.tmp")
            entries.append((src, dst, tmp))
        for src, dst, _ in entries:
            if os.path.lexists(dst) and os.path.normcase(dst) not in sources:
                return {"ok": False, "done": [], "error": f"Ya hay algo llamado «{os.path.basename(dst)}» en esta carpeta."}
            if any(os.path.normcase(other).startswith(os.path.normcase(src) + os.sep) for other, _, _ in entries):
                return {"ok": False, "done": [], "error": "Renombra primero los archivos y después la carpeta que los contiene."}
        current = [src for src, _, _ in entries]
        for i, (src, dst, tmp) in enumerate(entries):
            if src != dst:
                os.rename(src, tmp)
                history.append((i, src, tmp))
                current[i] = tmp
        for i, (src, dst, tmp) in enumerate(entries):
            if src != dst:
                os.rename(tmp, dst)
                history.append((i, tmp, dst))
                current[i] = dst
        return {"ok": True, "done": [[src, dst] for src, dst, _ in entries]}
    except (OSError, ValueError, TypeError):
        rollback_failed = False
        for i, old, new in reversed(history):
            try:
                os.rename(new, old)
                current[i] = old
            except OSError:
                rollback_failed = True
        done = [[src, now] for (src, _, _), now in zip(entries, current) if src != now]
        error = "No se ha podido terminar el cambio de nombres."
        if rollback_failed:
            error += " No se han podido deshacer todos los cambios; revisa las rutas devueltas."
        return {"ok": False, "done": done, "error": error}


# ZIP y huellas -----------------------------------------------------------------------------------------
def _unique_path(parent: Path, stem: str, suffix: str = "") -> Path:
    target = parent / f"{stem}{suffix}"
    n = 2
    while os.path.lexists(target):
        target = parent / f"{stem} ({n}){suffix}"
        n += 1
    return target


def make_zip(paths: list[str], dest_dir: str, name: str = "") -> dict[str, Any]:
    target = None
    try:
        if not paths:
            return {"ok": False, "error": "No hay archivos para comprimir."}
        dest = Path(dest_dir).absolute()
        name = name or f"{Path(paths[0]).stem if len(paths) == 1 else dest.name}.zip"
        if not name.lower().endswith(".zip"):
            name += ".zip"
        problem = check_name(name)
        if problem:
            return {"ok": False, "error": problem}
        chosen = _unique_path(dest, Path(name).stem, Path(name).suffix)
        with chosen.open("xb") as f:
            target = chosen  # solo borrar un archivo que hayamos creado nosotros
            with zipfile.ZipFile(f, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for text in paths:
                    src = Path(text).absolute()
                    if src.is_dir():
                        def onerror(error: OSError) -> None:
                            raise error

                        for root, _, names in os.walk(src, onerror=onerror):
                            folder = Path(root)
                            archive.write(folder, folder.relative_to(src.parent).as_posix())
                            for filename in names:
                                p = folder / filename
                                if p != target:
                                    archive.write(p, p.relative_to(src.parent).as_posix())
                    else:
                        archive.write(src, src.name)
        return {"ok": True, "path": str(target)}
    except (OSError, ValueError, zipfile.BadZipFile):
        if target is not None:
            target.unlink(missing_ok=True)
        return {"ok": False, "error": "No se ha podido crear el ZIP."}


def unzip(path: str, dest_dir: str) -> dict[str, Any]:
    target = None
    try:
        stem = Path(path).stem
        problem = check_name(stem)
        if problem:
            return {"ok": False, "error": problem}
        chosen = _unique_path(Path(dest_dir).absolute(), stem)
        chosen.mkdir()
        target = chosen
        with zipfile.ZipFile(path) as archive:
            members = []
            for info in archive.infolist():
                name = info.filename.replace("\\", "/")
                parts = name.rstrip("/").split("/")
                dst = target.joinpath(*parts).resolve()
                if (name.startswith("/") or os.path.splitdrive(name)[0] or any(check_name(part) for part in parts)
                        or not dst.is_relative_to(target.resolve()) or (info.external_attr >> 16) & 0o170000 == 0o120000):
                    raise ValueError("Ruta no válida en el ZIP")
                members.append((info, dst))
            for info, dst in members:
                if info.is_dir():
                    dst.mkdir(parents=True, exist_ok=True)
                else:
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(info) as source, dst.open("wb") as out:
                        shutil.copyfileobj(source, out, 1 << 20)
        return {"ok": True, "path": str(target)}
    except (OSError, ValueError, RuntimeError, NotImplementedError, zipfile.BadZipFile):
        if target is not None:
            shutil.rmtree(target)
        return {"ok": False, "error": "No se ha podido extraer el ZIP: está dañado o contiene rutas no válidas."}


def hash_file(path: str, algo: str = "sha256") -> dict[str, Any]:
    if algo not in {"sha256", "sha1", "md5"}:
        return {"ok": False, "error": "Elige SHA-256, SHA-1 o MD5."}
    try:
        digest = hashlib.new(algo)
        with open(path, "rb") as f:
            while block := f.read(1 << 20):
                digest.update(block)
        return {"ok": True, "hash": digest.hexdigest(), "algo": algo}
    except OSError:
        return {"ok": False, "error": "No se puede leer el archivo para calcular su huella."}


# Propiedades, «Abrir con» --------------------------------------------------------------------------------------
def details(path: str) -> dict[str, Any]:
    """Lo que enseña la ventana de Propiedades de Navaja: fechas, tamaño (y en disco), atributos, con qué se abre
    y los datos del medio (resolución, duración, códec, cámara). Lo que está solo en la nube no se lee por dentro."""
    p = Path(path)
    try:
        st = os.stat(p)
    except OSError as e:
        return {"ok": False, "error": f"No se puede leer: {e.strerror or e}"}
    attrs = getattr(st, "st_file_attributes", 0)
    out: dict[str, Any] = {
        "ok": True, "path": str(p), "name": p.name or str(p), "dir": p.is_dir(), "size": st.st_size,
        "created": st.st_ctime, "modified": st.st_mtime, "accessed": st.st_atime,
        "readonly": bool(attrs & 0x1), "hidden": bool(attrs & 0x2), "system": bool(attrs & 0x4),
        "cloud": bool(attrs & CLOUD_ONLY), "pinned": bool(attrs & 0x80000), "media": {},
    }
    if not out["dir"]:
        try:
            import ctypes.wintypes as wt

            fn = ctypes.windll.kernel32.GetCompressedFileSizeW
            fn.restype, fn.argtypes = wt.DWORD, [wt.LPCWSTR, ctypes.POINTER(wt.DWORD)]
            high = wt.DWORD(0)
            ctypes.windll.kernel32.SetLastError(0)
            low = fn(str(p), ctypes.byref(high))
            failed = low == 0xFFFFFFFF and ctypes.windll.kernel32.GetLastError() != 0
            out["on_disk"] = None if failed else (high.value << 32) + low
        except Exception:  # noqa: BLE001
            out["on_disk"] = None
        try:
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.FindExecutableW(str(p), None, buf) > 32 and buf.value:
                out["opens_with"] = Path(buf.value).stem
        except Exception:  # noqa: BLE001
            pass
    if not out["dir"] and not out["cloud"]:
        ext = p.suffix.lower()
        try:
            from . import viewer

            if ext in _IMG_EXT:
                m = viewer.image_meta(p)
                out["media"] = {k: m.get(k) for k in ("width", "height", "camera", "date", "frames")}
            elif ext in _AUDIO_EXT:
                m = viewer.audio_meta(p)
                out["media"] = {k: m.get(k) for k in ("duration", "title", "artist", "album", "year", "codec", "bitrate", "sample_rate")}
            elif ext in _VIDEO_EXT:
                m = viewer.video_meta(p)
                out["media"] = {k: m.get(k) for k in ("duration", "width", "height", "fps", "codec", "hdr", "bitrate", "camera", "date")}
        except Exception:  # noqa: BLE001 - sin datos del medio, el resto se ve igual
            out["media"] = {}
    return out


_ATTRS_LOCK = threading.Lock()


def set_attrs(path: str, readonly: bool | None = None, hidden: bool | None = None) -> dict[str, Any]:
    """Solo lectura y oculto, como las casillas de las Propiedades de Windows. Con cerrojo: cada llamada lee y
    escribe todos los atributos, y dos a la vez (dos casillas seguidas) perderían una."""
    with _ATTRS_LOCK:
        return _set_attrs(path, readonly, hidden)


def _set_attrs(path: str, readonly: bool | None, hidden: bool | None) -> dict[str, Any]:
    try:
        cur = ctypes.windll.kernel32.GetFileAttributesW(str(path))
        if cur == 0xFFFFFFFF:
            return {"ok": False, "error": "Ese archivo ya no existe."}
        new = cur & ~0x80  # sin FILE_ATTRIBUTE_NORMAL: no se puede combinar con otros
        if readonly is not None:
            new = (new | 0x1) if readonly else (new & ~0x1)
        if hidden is not None:
            new = (new | 0x2) if hidden else (new & ~0x2)
        if not ctypes.windll.kernel32.SetFileAttributesW(str(path), new or 0x80):
            return {"ok": False, "error": "Windows no ha dejado cambiarlo (¿permisos?)."}
        return {"ok": True}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e)}


def properties(path: str) -> bool:
    try:
        from win32com.shell import shell, shellcon

        shell.ShellExecuteEx(fMask=shellcon.SEE_MASK_INVOKEIDLIST, lpVerb="properties", lpFile=os.path.normpath(path), nShow=1)
        return True
    except Exception:  # noqa: BLE001
        return False


def open_with(path: str) -> bool:
    try:
        subprocess.Popen(["rundll32.exe", "shell32.dll,OpenAs_RunDLL", os.path.normpath(path)])
        return True
    except OSError:
        return False


def open_terminal(path: str) -> bool:
    """Una terminal en la carpeta (Terminal de Windows si está; si no, PowerShell)."""
    folder = path if os.path.isdir(path) else os.path.dirname(path)
    try:
        if shutil.which("wt"):
            subprocess.Popen(["wt", "-d", folder.replace(";", r"\;")])
        else:
            subprocess.Popen(["powershell.exe", "-NoExit"], cwd=folder, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        return True
    except OSError:
        return False


# Tamaño de carpetas ------------------------------------------------------------------------------------------------
_MEDIA_CACHE: dict[tuple[str, int, int], str] = {}
_IMG_EXT = {".jpg", ".jpeg", ".jfif", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif", ".avif", ".ico", ".psd", ".tga"}
_AUDIO_EXT = {".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".oga", ".opus", ".wma", ".aif", ".aiff", ".alac"}
_VIDEO_EXT = {".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi", ".wmv", ".flv", ".mpg", ".mpeg", ".3gp", ".ts", ".mts", ".m2ts"}
ATTR_RECALL = 0x400000  # FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: OneDrive lo descargaría al leerlo


def _clock(seconds: float) -> str:
    s = int(round(seconds))
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def _media_line(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in _IMG_EXT:
        from PIL import Image

        if ext in (".heic", ".heif"):
            from .engines import image  # noqa: F401 - registra HEIC
        with Image.open(p) as img:
            w, h = img.size
            if img.getexif().get(0x0112) in (5, 6, 7, 8):  # girada: el EXIF manda
                w, h = h, w
        return f"{w} × {h}"
    if ext in _AUDIO_EXT or ext in _VIDEO_EXT:
        length = 0.0
        try:
            import mutagen

            f = mutagen.File(p)  # MP3, M4A, FLAC… y también MP4/MOV: lee el índice, milisegundos
            length = float(getattr(getattr(f, "info", None), "length", 0) or 0)
        except Exception:  # noqa: BLE001
            length = 0.0
        if not length and ext in _VIDEO_EXT:
            from . import viewer

            length = float(viewer.video_meta(p).get("duration") or 0)  # MKV, AVI…: FFprobe
        return _clock(length) if length else ""
    return ""


def media_info(paths: list[str]) -> dict[str, str]:
    """Duración de audios y vídeos y resolución de imágenes, para la columna del explorador. Se salta lo que
    está solo en la nube (leerlo lo descargaría entero) y recuerda lo leído mientras el archivo no cambie."""
    out: dict[str, str] = {}
    for raw in paths[:200]:
        try:
            st = os.stat(raw)
            if getattr(st, "st_file_attributes", 0) & CLOUD_ONLY:
                continue
            key = (raw.lower(), int(st.st_mtime), st.st_size)
            if key not in _MEDIA_CACHE:
                if len(_MEDIA_CACHE) > 20000:  # una sesión muy larga: se empieza de cero antes que crecer sin fin
                    _MEDIA_CACHE.clear()
                _MEDIA_CACHE[key] = _media_line(Path(raw))
            out[raw] = _MEDIA_CACHE[key]
        except Exception:  # noqa: BLE001 - dañado o sin permiso: celda vacía
            out[raw] = ""
    return out


def folder_size(path: str, cancel: threading.Event | None = None, limit_s: float = 30) -> dict[str, Any]:
    total = files = dirs = 0
    stack = [path]
    end = time.monotonic() + limit_s
    partial = False
    while stack:
        if (cancel and cancel.is_set()) or time.monotonic() > end:
            partial = True
            break
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for e in it:
                    if (cancel and cancel.is_set()) or time.monotonic() > end:
                        return {"size": total, "files": files, "dirs": dirs, "partial": True}
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if not (getattr(e.stat(follow_symlinks=False), "st_file_attributes", 0) & ATTR_REPARSE):
                                dirs += 1
                                stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
                            files += 1
                    except OSError:
                        partial = True
        except OSError:
            partial = True
    return {"size": total, "files": files, "dirs": dirs, "partial": partial}


# Búsqueda en subcarpetas ------------------------------------------------------------------------------------------------
def fold(text: str) -> str:
    """Minúsculas y sin tildes: «Canción» y «cancion» coinciden."""
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if unicodedata.category(c) != "Mn")


def compile_query(query: str) -> Callable[[str], bool]:
    """Varios términos separados por espacios (todos deben aparecer); cada uno admite * y ?."""
    terms = []
    for term in fold(query).split():
        if "*" in term or "?" in term:
            rx = re.compile(".*".join(".".join(re.escape(part) for part in piece.split("?")) for piece in term.split("*")), re.S)
            terms.append(lambda name, rx=rx: rx.fullmatch(name) is not None)
        else:
            terms.append(lambda name, t=term: t in name)
    return lambda name: all(t(name) for t in terms)


class SearchCounts:
    """Cuántas entradas hay bajo cada carpeta, según la última búsqueda completa que pasó por ella.

    Contar antes de buscar costaría lo mismo que la búsqueda (recorrer el disco es todo el trabajo: 3,5 s
    en un OneDrive de 200 000 archivos, 25-50 s en una carpeta de usuario de 1,7 millones), así que el
    total sale de lo aprendido en búsquedas anteriores: la segunda vez en una carpeta, o en cualquier
    subcarpeta de una ya recorrida, ya hay «X de N». Solo se guardan las carpetas grandes (en una pequeña
    la búsqueda termina antes de que haga falta un porcentaje)."""

    MIN = 2000

    def __init__(self, path: Path | None) -> None:
        self.path = path
        self.lock = threading.Lock()
        self.data: dict[str, int] | None = None

    @staticmethod
    def key(path: str, hidden: bool) -> str:
        return ("h|" if hidden else "|") + os.path.normcase(os.path.normpath(path))

    def _load(self) -> dict[str, int]:
        if self.data is None:
            self.data = {}
            if self.path and self.path.exists():
                try:
                    raw = json.loads(self.path.read_text(encoding="utf-8"))
                    self.data = {k: int(v) for k, v in raw.items()} if isinstance(raw, dict) else {}
                except (OSError, ValueError, TypeError):
                    self.data = {}
        return self.data

    def get(self, root: str, hidden: bool) -> int | None:
        with self.lock:
            return self._load().get(self.key(root, hidden))

    def learn(self, root: str, direct: dict[str, int], hidden: bool) -> None:
        """`direct`: entradas que tenía cada carpeta recorrida (sin contar las de dentro de sus subcarpetas)."""
        total = {os.path.normcase(os.path.normpath(d)): n for d, n in direct.items()}
        top = os.path.normcase(os.path.normpath(root))
        # De la más profunda a la raíz: cada carpeta suma lo suyo a su madre.
        for d in sorted(total, key=len, reverse=True):
            parent = os.path.dirname(d)
            if d != top and parent != d and parent in total:
                total[parent] += total[d]
        with self.lock:
            data = self._load()
            for d, n in total.items():
                k = ("h|" if hidden else "|") + d
                if n >= self.MIN:
                    data[k] = n
                else:
                    data.pop(k, None)
            if self.path:
                try:
                    self.path.parent.mkdir(parents=True, exist_ok=True)
                    tmp = self.path.with_suffix(".tmp")
                    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                    os.replace(tmp, self.path)
                except OSError:
                    pass


def search(root: str, query: str, emit: Callable[..., None], cancel: threading.Event, hidden: bool = False, limit: int = 10000,
           counts: SearchCounts | None = None) -> None:
    """Tandas con emit(items, done, scanned, limited=False, total=None); items = [nombre, banderas, tamaño, fecha,
    carpeta]. Hay tanda cada 0,1 s aunque no se encuentre nada: así el contador de revisados avanza siempre.
    `total` es lo que había la última vez (puede haber cambiado: la interfaz lo trata como aproximado)."""
    if not root:
        emit([], True, 0)
        return
    match = compile_query(query)
    total = counts.get(root, hidden) if counts else None
    batch: list[list[Any]] = []
    found = scanned = 0
    last = time.monotonic()
    stack = [root]
    direct: dict[str, int] = {}
    while stack and not cancel.is_set() and found < limit:
        cur = stack.pop()
        try:
            it = os.scandir(cur)
        except OSError:
            continue
        before = scanned
        with it:
            for e in it:
                if cancel.is_set() or found >= limit:
                    break
                if batch and len(batch) >= 300 or time.monotonic() - last >= 0.1:
                    emit(batch, False, scanned, False, total)
                    batch, last = [], time.monotonic()
                    if cancel.is_set():
                        break
                scanned += 1
                try:
                    st = e.stat(follow_symlinks=False)
                    attrs = getattr(st, "st_file_attributes", 0)
                    is_dir = e.is_dir(follow_symlinks=False)
                    if not hidden and attrs & (ATTR_HIDDEN | ATTR_SYSTEM):
                        continue
                    if is_dir and not attrs & ATTR_REPARSE and e.name.lower() not in SKIP_DIRS:
                        stack.append(e.path)
                    if match(fold(e.name)):
                        batch.append([e.name, flags_of(attrs, is_dir), 0 if is_dir else st.st_size, int(st.st_mtime), cur])
                        found += 1
                except OSError:
                    pass
        direct[cur] = scanned - before
    finished = not stack and not cancel.is_set() and found < limit
    if counts and finished:
        counts.learn(root, direct, hidden)
    emit(batch, True, scanned, found >= limit, scanned if finished else total)


# Vigilar la carpeta abierta ---------------------------------------------------------------------------------------------------
class DirWatcher:
    """Avisa (con `on_change`) cuando cambia el contenido de una carpeta: archivos que aparecen, se van, cambian de
    nombre o de tamaño. Usa ReadDirectoryChangesW sin sondear el disco y junta los avisos de 250 ms en uno."""

    def __init__(self, on_change: Callable[[str], None]) -> None:
        self.on_change = on_change
        self._stop: Any = None
        self._lock = threading.Lock()

    def watch(self, path: str) -> None:
        with self._lock:
            old, self._stop = self._stop, None
            if old is not None:
                import win32event

                win32event.SetEvent(old)
            path = norm(path)
            if not path or not os.path.isdir(path):
                return
            try:
                import win32event

                stop = win32event.CreateEvent(None, True, False, None)
            except Exception:  # noqa: BLE001 - sin pywin32 no hay vigilancia
                return
            self._stop = stop
            threading.Thread(target=self._run, args=(path, stop), name="navaja-watch", daemon=True).start()

    def stop(self) -> None:
        with self._lock:
            stop, self._stop = self._stop, None
            if stop is not None:
                import win32event

                win32event.SetEvent(stop)

    def _run(self, path: str, stop: Any) -> None:
        import pywintypes
        import win32con
        import win32event
        import win32file

        try:
            handle = win32file.CreateFile(
                path, 0x1, win32con.FILE_SHARE_READ | win32con.FILE_SHARE_WRITE | win32con.FILE_SHARE_DELETE, None,
                win32con.OPEN_EXISTING, win32con.FILE_FLAG_BACKUP_SEMANTICS | win32con.FILE_FLAG_OVERLAPPED, None)
        except pywintypes.error:
            return
        overlapped = pywintypes.OVERLAPPED()
        overlapped.hEvent = win32event.CreateEvent(None, False, False, None)
        buf = win32file.AllocateReadBuffer(65536)
        filt = 0x1 | 0x2 | 0x4 | 0x8 | 0x10  # nombre de archivo, de carpeta, atributos, tamaño, última escritura
        timer: threading.Timer | None = None
        try:
            while True:
                win32file.ReadDirectoryChangesW(handle, buf, False, filt, overlapped)
                if win32event.WaitForMultipleObjects([overlapped.hEvent, stop], False, win32event.INFINITE) != win32event.WAIT_OBJECT_0:
                    win32file.CancelIo(handle)
                    break
                if timer is not None:
                    timer.cancel()
                timer = threading.Timer(0.25, self.on_change, args=(path,))
                timer.daemon = True
                timer.start()
        except pywintypes.error:
            pass
        finally:
            if timer is not None:
                timer.cancel()
            win32file.CloseHandle(handle)
