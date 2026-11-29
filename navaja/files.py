"""Carpetas y archivos del PC para el acceso desde el móvil: listados rápidos, unidades, carpetas del usuario y
la Papelera de Windows.

Un listado es un solo `os.scandir`: en Windows cada entrada trae ya tamaño, fecha y atributos, sin una llamada más
por archivo (5 000 entradas en 11 ms). Borrar lo hace el propio Windows (SHFileOperation), con su Papelera.
"""
from __future__ import annotations

import ctypes
import os
import re
import shutil
import time
from pathlib import Path
from typing import Any

from .i18n import _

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
        return {"ok": False, "error": _("Esa carpeta ya no existe."), "path": path, "missing": True}
    except NotADirectoryError:
        return {"ok": False, "error": _("No es una carpeta."), "path": path, "is_file": True}
    except PermissionError:
        return {"ok": False, "error": _("Windows no deja entrar en esta carpeta."), "path": path}
    except OSError as e:
        return {"ok": False, "error": _("No se puede abrir la carpeta: {value}", value=e.strerror or e), "path": path}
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



# Papelera ------------------------------------------------------------------------------------------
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
        return {"ok": False, "error": _("Windows no ha podido hacerlo: {e}", e=e)}
    if code and not aborted:
        return {"ok": False, "error": _("Windows no ha podido terminar la operación (código {code:#x}).", code=code)}
    return {"ok": True, "aborted": bool(aborted)}


def trash(paths: list[str], permanent: bool = False, quiet: bool = False) -> dict[str, Any]:
    flags = (0 if permanent else FOF_ALLOWUNDO | FOF_WANTNUKEWARNING) | (FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI if quiet else 0)
    return _shell_op(FO_DELETE, paths, None, flags)
