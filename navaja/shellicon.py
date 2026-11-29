"""Icono de Windows de un archivo (accesos directos, programas), como PNG con transparencia.

Un acceso directo dice poco con un icono genérico: lo útil es ver el de la aplicación o carpeta a la que lleva.
Se pide a Windows con IShellItemImageFactory (solo icono, sin la flecha de acceso directo).
"""
from __future__ import annotations

import ctypes
import io
from ctypes import wintypes
from pathlib import Path

ICON_EXT = {".lnk", ".url", ".exe", ".msi", ".appref-ms", ".scr"}

_ole32 = ctypes.windll.ole32
_shell32 = ctypes.windll.shell32
_gdi32 = ctypes.windll.gdi32


class _GUID(ctypes.Structure):
    _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]


def _guid(s: str) -> _GUID:
    g = _GUID()
    _ole32.CLSIDFromString(ctypes.c_wchar_p(s), ctypes.byref(g))
    return g


_IID_FACTORY = _guid("{bcc18b79-ba16-442f-80c4-8a59c30c463b}")  # IShellItemImageFactory


class _SIZE(ctypes.Structure):
    _fields_ = [("cx", ctypes.c_long), ("cy", ctypes.c_long)]


class _BITMAP(ctypes.Structure):
    _fields_ = [("bmType", ctypes.c_long), ("bmWidth", ctypes.c_long), ("bmHeight", ctypes.c_long),
                ("bmWidthBytes", ctypes.c_long), ("bmPlanes", wintypes.WORD), ("bmBitsPixel", wintypes.WORD),
                ("bmBits", ctypes.c_void_p)]


_shell32.SHCreateItemFromParsingName.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.POINTER(_GUID), ctypes.POINTER(ctypes.c_void_p)]
_gdi32.GetObjectW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
_gdi32.GetBitmapBits.argtypes = [ctypes.c_void_p, ctypes.c_long, ctypes.c_void_p]
_gdi32.DeleteObject.argtypes = [ctypes.c_void_p]

_GET_IMAGE = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, _SIZE, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p))
_RELEASE = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)
_SIIGBF_BIGGERSIZEOK, _SIIGBF_ICONONLY = 0x1, 0x4


def icon_png(path: Path, size: int = 64) -> bytes | None:
    """PNG del icono que Windows enseña para `path` (o None si no se puede)."""
    from PIL import Image

    _ole32.CoInitializeEx(None, 0x2)  # cada hilo del servidor necesita COM; repetirlo no hace daño
    factory = ctypes.c_void_p()
    if _shell32.SHCreateItemFromParsingName(str(path), None, ctypes.byref(_IID_FACTORY), ctypes.byref(factory)) != 0:
        return None
    vtbl = ctypes.cast(ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
    hbmp = ctypes.c_void_p()
    try:
        side = max(16, min(256, size))
        hr = _GET_IMAGE(vtbl[3])(factory, _SIZE(side, side), _SIIGBF_ICONONLY | _SIIGBF_BIGGERSIZEOK, ctypes.byref(hbmp))
        if hr != 0 or not hbmp:
            return None
        bm = _BITMAP()
        _gdi32.GetObjectW(hbmp, ctypes.sizeof(bm), ctypes.byref(bm))
        if bm.bmBitsPixel != 32 or bm.bmWidth <= 0:
            return None
        h = abs(bm.bmHeight)
        buf = ctypes.create_string_buffer(bm.bmWidthBytes * h)
        _gdi32.GetBitmapBits(hbmp, len(buf), buf)
        # BGRA premultiplicado, de abajo arriba
        img = Image.frombuffer("RGBA", (bm.bmWidth, h), buf.raw, "raw", "BGRa", bm.bmWidthBytes, -1)
        if img.getchannel("A").getextrema()[1] == 0:  # iconos viejos sin canal alfa
            img = img.convert("RGB").convert("RGBA")
        bbox = img.getchannel("A").getbbox()
        if bbox is None:
            return None
        out = io.BytesIO()
        img.save(out, "PNG", optimize=False)
        return out.getvalue()
    finally:
        if hbmp:
            _gdi32.DeleteObject(hbmp)
        _RELEASE(vtbl[2])(factory)
