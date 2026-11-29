"""Integración con Windows: «Convertir con Navaja» en el clic derecho, accesos directos e identidad en la
barra de tareas.

Todo va en el registro del usuario (HKCU) y en sus carpetas; `uninstall` lo deja como estaba. El instalador crea sus
propios accesos directos y llama a `install(shortcuts=False)` (main.py --integrar).
"""
from __future__ import annotations

import ctypes
import subprocess
import sys
import winreg
from pathlib import Path

from . import brand

ROOT = brand.ROOT
ICON = ROOT / "ui" / "navaja.ico"
APP_ID = brand.APP_ID
NAME = brand.NAME
SLUG = brand.SLUG
MENU_TEXT = f"Convertir con {NAME}"
MENU_KEYS = [rf"Software\Classes\*\shell\{SLUG}", rf"Software\Classes\Directory\shell\{SLUG}"]
# Colores de cada tema para la ventana antes de que cargue la interfaz (oscuro, fondo, barra de título y su
# texto), así no hay un destello negro al abrir en un tema claro. Son los --bg, --rail y --fg de ui/css/app.css:
# si cambian allí, cámbialos aquí. Luego la interfaz vuelve a pintar la barra (theme.js) al cambiar de tema.
THEME_COLORS = {
    "negro": (True, "#0b0b0c", "#0e0e0f", "#ededeb"),
    "grafito": (True, "#1c2128", "#1e232a", "#cdd9e5"),
    "claro": (False, "#ffffff", "#f6f8fa", "#1f2328"),
    "crema": (False, "#fffcf0", "#f2f0e5", "#100f0f"),
}


def command(*args: str) -> str:
    """Línea de órdenes para el registro: comillas en cada parte."""
    return " ".join(f'"{a}"' for a in brand.launch_command(*args))


def _shell():
    import win32com.client

    return win32com.client.Dispatch("WScript.Shell")


def _shortcut_paths() -> list[Path]:
    shell = _shell()
    desktop = Path(shell.SpecialFolders("Desktop"))
    programs = Path(shell.SpecialFolders("Programs"))
    return [desktop / f"{NAME}.lnk", programs / f"{NAME}.lnk"]


def _create_shortcut(path: Path) -> None:
    import pythoncom
    from win32com.propsys import propsys
    from win32com.shell import shell

    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
    exe, *args = brand.launch_command()
    link.SetPath(exe)
    link.SetArguments(subprocess.list2cmdline(args))
    link.SetWorkingDirectory(str(brand.INSTALL_DIR))
    link.SetIconLocation(str(ICON), 0)
    link.SetDescription("Convertir archivos y editar PDF en local")
    _set_app_identity(link.QueryInterface(propsys.IID_IPropertyStore))
    link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(path), 0)


def _set_app_identity(store) -> None:
    import pythoncom
    from win32com.propsys import propsys, pscon

    # Windows crea el acceso anclado con estos datos, en vez de usar pythonw.exe.
    values = [
        (pscon.PKEY_AppUserModel_RelaunchCommand, subprocess.list2cmdline(brand.launch_command())),
        (pscon.PKEY_AppUserModel_RelaunchDisplayNameResource, NAME),
        (pscon.PKEY_AppUserModel_RelaunchIconResource, f"{ICON},0"),
        (pscon.PKEY_AppUserModel_ID, APP_ID),
    ]
    for key, value in values:
        store.SetValue(key, propsys.PROPVARIANTType(value, pythoncom.VT_LPWSTR))
    store.Commit()


def title_bar(hwnd: int, dark: bool = True, bg: str = "#0b0b0c", fg: str = "#ededeb") -> None:
    """Barra de título del color del tema (Windows 11): modo claro u oscuro, fondo, borde y texto."""
    def colorref(hex_color: str) -> ctypes.c_int:
        h = hex_color.strip().lstrip("#")
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        return ctypes.c_int(r | (g << 8) | (b << 16))  # COLORREF es 0x00BBGGRR

    try:
        dwm = ctypes.windll.dwmapi
        mode = ctypes.c_int(1 if dark else 0)
        dwm.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(mode), ctypes.sizeof(mode))  # modo oscuro
        back, text = colorref(bg), colorref(fg)
        dwm.DwmSetWindowAttribute(hwnd, 35, ctypes.byref(back), ctypes.sizeof(back))  # fondo
        dwm.DwmSetWindowAttribute(hwnd, 34, ctypes.byref(back), ctypes.sizeof(back))  # borde
        dwm.DwmSetWindowAttribute(hwnd, 36, ctypes.byref(text), ctypes.sizeof(text))  # texto
    except (OSError, ValueError, AttributeError):  # es estético: si falla, se queda la barra que hubiera
        pass


def configure_taskbar(hwnd: int) -> None:
    """Identidad, icono y orden de apertura para anclar la ventana de Navaja."""
    import pythoncom
    from win32com.propsys import propsys

    pythoncom.CoInitialize()
    try:
        _set_app_identity(propsys.SHGetPropertyStoreForWindow(hwnd, propsys.IID_IPropertyStore))
    finally:
        pythoncom.CoUninitialize()


def install(*, shortcuts: bool = True, menu_text: str = MENU_TEXT) -> None:
    """shortcuts=False: el instalador crea sus propios accesos directos (y el del Escritorio es opcional)."""
    for path in _shortcut_paths() if shortcuts else []:
        path.parent.mkdir(parents=True, exist_ok=True)
        _create_shortcut(path)
    open_cmd = command("%1")
    for key in MENU_KEYS:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, menu_text)
            winreg.SetValueEx(k, "Icon", 0, winreg.REG_SZ, str(ICON))
            # Con varios archivos seleccionados, Windows lanza una instancia por archivo
            # y Navaja los junta en la ventana abierta (ver main.py).
            winreg.SetValueEx(k, "MultiSelectModel", 0, winreg.REG_SZ, "Player")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key + r"\command") as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, open_cmd)


def uninstall(*, shortcuts: bool = True) -> None:
    for path in _shortcut_paths() if shortcuts else []:
        path.unlink(missing_ok=True)
    for key in MENU_KEYS:
        for sub in (key + r"\command", key):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, sub)
            except FileNotFoundError:
                pass


def status() -> dict[str, bool]:
    try:
        winreg.OpenKey(winreg.HKEY_CURRENT_USER, MENU_KEYS[0] + r"\command").Close()
        menu = True
    except FileNotFoundError:
        menu = False
    return {"menu": menu}


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "status"
    if action == "install":
        install()
    elif action == "uninstall":
        uninstall()
    print(status())
