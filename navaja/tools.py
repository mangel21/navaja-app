"""Localiza los programas externos (FFmpeg, Pandoc, Word) y comprueba qué hay disponible."""
from __future__ import annotations

import functools
import importlib
import os
import shutil
import subprocess
from pathlib import Path

from . import brand
from .i18n import _, msg
from .jobs import NO_WINDOW, JobError

_CANDIDATES = {
    "ffmpeg": [r"C:\ffmpeg\ffmpeg.exe", r"C:\ffmpeg\bin\ffmpeg.exe"],
    "ffprobe": [r"C:\ffmpeg\ffprobe.exe", r"C:\ffmpeg\bin\ffprobe.exe"],
    "pandoc": [
        r"C:\Program Files\Pandoc\pandoc.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Pandoc\pandoc.exe"),
    ],
    "soffice": [r"C:\Program Files\LibreOffice\program\soffice.exe"],
}

_INSTALL_HINT = {
    "ffmpeg": "Instala FFmpeg (winget install Gyan.FFmpeg) o déjalo en C:\\ffmpeg.",
    "ffprobe": "Instala FFmpeg (winget install Gyan.FFmpeg) o déjalo en C:\\ffmpeg.",
    "pandoc": "Instala Pandoc (winget install JohnMacFarlane.Pandoc).",
    "soffice": "Instala LibreOffice (winget install TheDocumentFoundation.LibreOffice).",
}


class LazyModule:
    """Un módulo que se importa la primera vez que se usa.

    PyMuPDF, trimesh y pandas tardan unos 2 s en importarse entre los tres: así no retrasan
    la apertura de Navaja. Api los precarga en segundo plano cuando la ventana ya está lista.
    """

    def __init__(self, name: str) -> None:
        self._name = name
        self._module = None

    def __getattr__(self, attr: str):
        if self._module is None:
            self._module = importlib.import_module(self._name)
        return getattr(self._module, attr)


HEAVY_MODULES = ["pymupdf", "pandas", "trimesh"]


@functools.cache
def find(name: str) -> str | None:
    # Primero lo que viaja con la app (el instalador deja FFmpeg en tools/), luego el PATH y las rutas típicas.
    for folder in brand.TOOLS_DIRS:
        for candidate in (folder / f"{name}.exe", folder / name / f"{name}.exe", folder / "bin" / f"{name}.exe"):
            if candidate.is_file():
                return str(candidate)
    found = shutil.which(name)
    if found:
        return found
    for candidate in _CANDIDATES.get(name, []):
        if Path(candidate).is_file():
            return candidate
    return None


def require(name: str) -> str:
    path = find(name)
    if not path:
        hint = _INSTALL_HINT.get(name)
        raise JobError(msg("Falta {name}. {hint}", name=name, hint=msg(hint)) if hint else msg("Falta {name}.", name=name))
    return path


@functools.cache
def word_available() -> bool:
    """Microsoft Word por COM (para DOCX/DOC/RTF -> PDF con la máxima fidelidad)."""
    try:
        import winreg

        winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, "Word.Application").Close()
        return True
    except OSError:
        return False


KNOWN_MANAGERS = {"fpilot.exe": "File Pilot"}


@functools.cache
def file_manager() -> tuple[str, str] | None:
    """Explorador de archivos por defecto si no es el de Windows: (ejecutable, nombre).

    Se lee de la orden con la que Windows abre carpetas (Directory\\shell\\open), que es lo
    que cambian File Pilot, Directory Opus y compañía al ponerse como predeterminados.
    """
    import shlex
    import winreg

    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, r"Software\Classes\Directory\shell\open\command") as k:
                command = str(winreg.QueryValue(k, None) or "")
        except OSError:
            continue
        parts = shlex.split(command, posix=False)
        if not parts:
            continue
        exe = parts[0].strip('"')
        name = Path(exe).name.lower()
        if name == "explorer.exe" or not Path(exe).is_file():
            return None
        return exe, KNOWN_MANAGERS.get(name, Path(exe).stem)
    return None


def _version(cmd: list[str]) -> str | None:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=8, creationflags=NO_WINDOW)
        line = (out.stdout or out.stderr).strip().splitlines()[0]
        return line
    except Exception:  # noqa: BLE001
        return None


def status() -> list[dict[str, str | bool | None]]:
    """Estado de cada motor para la pantalla de ajustes."""
    rows: list[dict[str, str | bool | None]] = []

    def add(name: str, ok: bool, detail: str | None, role: str) -> None:
        rows.append({"name": _(name), "ok": ok, "detail": _(detail or ""), "role": _(role)})

    ffmpeg = find("ffmpeg")
    ver = _version([ffmpeg, "-hide_banner", "-version"]) if ffmpeg else None
    add("FFmpeg", bool(ffmpeg), (ver or "").replace("ffmpeg version ", "")[:40] if ffmpeg else _INSTALL_HINT["ffmpeg"], "Vídeo y audio")

    pandoc = find("pandoc")
    add("Pandoc", bool(pandoc), _version([pandoc, "--version"]) if pandoc else _INSTALL_HINT["pandoc"], "Documentos")

    add("Microsoft Word", word_available(), "Conversión de Word a PDF" if word_available() else "No instalado: se usará LibreOffice si está", "Word a PDF")

    try:
        import pymupdf as fitz

        add("PyMuPDF", True, fitz.VersionBind, "PDF")
    except ImportError:
        add("PyMuPDF", False, "pip install pymupdf", "PDF")

    try:
        import PIL

        add("Pillow", True, PIL.__version__, "Imágenes")
    except ImportError:
        add("Pillow", False, "pip install pillow", "Imágenes")

    try:
        import trimesh

        add("trimesh", True, trimesh.__version__, "3D")
    except ImportError:
        add("trimesh", False, "pip install trimesh", "3D")

    return rows
