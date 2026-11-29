"""Integración con Windows: accesos directos, «Abrir con Navaja» en el clic derecho y
Navaja como reproductor de audio («Abrir con» y Aplicaciones predeterminadas).

Todo va en el registro del usuario (HKCU) y en sus carpetas; `uninstall` lo deja como estaba.
Windows no deja que un programa se ponga solo como predeterminado: lo elige el usuario.
"""
from __future__ import annotations

import ctypes
import os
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
MENU_TEXT = f"Abrir con {NAME}"
MENU_KEYS = [rf"Software\Classes\*\shell\{SLUG}", rf"Software\Classes\Directory\shell\{SLUG}"]
# Tipos que Navaja abre con doble clic (si el usuario la elige): ProgID -> (nombre, verbo, extensiones).
PROGIDS = {
    f"{SLUG}.Audio": ("Audio", f"Reproducir con {NAME}", ["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "wma", "aiff", "aif"]),
    f"{SLUG}.Imagen": ("Imagen", f"Ver con {NAME}", ["jpg", "jpeg", "jfif", "png", "webp", "avif", "heic", "heif", "bmp",
                                                  "gif", "tif", "tiff", "psd", "tga"]),
    f"{SLUG}.Video": ("Vídeo", f"Ver con {NAME}", ["mp4", "mov", "m4v", "mkv", "webm", "avi", "wmv", "mpg", "mpeg", "ts", "mts",
                                                "3gp", "flv"]),
}
# Colores de cada tema para las ventanas antes de que cargue la interfaz (oscuro, fondo, barra de título y su
# texto), así no hay un destello negro al abrir en un tema claro. Son los --bg, --rail y --fg de ui/css/app.css:
# si cambian allí, cámbialos aquí. Luego la interfaz vuelve a pintar la barra (theme.js) al cambiar de tema.
THEME_COLORS = {
    "negro": (True, "#0b0b0c", "#0e0e0f", "#ededeb"),
    "grafito": (True, "#1c2128", "#1e232a", "#cdd9e5"),
    "claro": (False, "#ffffff", "#f6f8fa", "#1f2328"),
    "crema": (False, "#fffcf0", "#f2f0e5", "#100f0f"),
}
PROGID = f"{SLUG}.Audio"
PROGID_KEY = rf"Software\Classes\{PROGID}"
CAPABILITIES = rf"Software\{SLUG}\Capabilities"
REGISTERED = r"Software\RegisteredApplications"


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
    link.SetDescription("Convertir archivos en local")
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
    """Identidad, icono y orden de apertura para anclar una ventana de Navaja."""
    import pythoncom
    from win32com.propsys import propsys

    pythoncom.CoInitialize()
    try:
        _set_app_identity(propsys.SHGetPropertyStoreForWindow(hwnd, propsys.IID_IPropertyStore))
    finally:
        pythoncom.CoUninitialize()


def install() -> None:
    for path in _shortcut_paths():
        path.parent.mkdir(parents=True, exist_ok=True)
        _create_shortcut(path)
    open_cmd = command("%1")
    for key in MENU_KEYS:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, MENU_TEXT)
            winreg.SetValueEx(k, "Icon", 0, winreg.REG_SZ, str(ICON))
            # Con varios archivos seleccionados, Windows lanza una instancia por archivo
            # y Navaja los junta en la ventana abierta (ver main.py).
            winreg.SetValueEx(k, "MultiSelectModel", 0, winreg.REG_SZ, "Player")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key + r"\command") as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, open_cmd)
    install_player()


def _values(key: str, values: dict) -> None:
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as k:
        for name, value in values.items():
            winreg.SetValueEx(k, name, 0, winreg.REG_SZ, value)


def install_player() -> None:
    """Navaja en «Abrir con» de audios e imágenes y en Configuración > Aplicaciones predeterminadas."""
    icon = f"{ICON},0"
    about = "Reproduce, muestra y convierte archivos en local"
    associations = {}
    for progid, (name, verb, exts) in PROGIDS.items():
        key = rf"Software\Classes\{progid}"
        _values(key, {None: name, "FriendlyTypeName": name})
        _values(key + r"\DefaultIcon", {None: icon})
        _values(key + r"\Application", {"ApplicationName": NAME, "ApplicationIcon": icon,
                                       "ApplicationDescription": about, "AppUserModelID": APP_ID})
        # MultiSelectModel Player: con más de 15 seleccionados el verbo no desaparece.
        _values(key + r"\shell\open", {None: verb, "FriendlyAppName": NAME, "MultiSelectModel": "Player"})
        _values(key + r"\shell\open\command", {None: command("--abrir", "%1")})
        for ext in exts:
            associations[f".{ext}"] = progid
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\.{ext}\OpenWithProgids") as k:
                winreg.SetValueEx(k, progid, 0, winreg.REG_NONE, b"")
    _values(CAPABILITIES, {"ApplicationName": NAME, "ApplicationIcon": icon, "ApplicationDescription": about})
    _values(CAPABILITIES + r"\FileAssociations", associations)
    _values(REGISTERED, {SLUG: CAPABILITIES})
    _associations_changed()


def _delete_tree(key: str) -> None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as k:
            children = []
            while True:
                try:
                    children.append(winreg.EnumKey(k, len(children)))
                except OSError:
                    break
    except FileNotFoundError:
        return
    for child in children:
        _delete_tree(rf"{key}\{child}")
    winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key)


def _delete_value(key: str, name: str) -> None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key, 0, winreg.KEY_SET_VALUE) as k:
            winreg.DeleteValue(k, name)
    except FileNotFoundError:
        pass


def _associations_changed() -> None:
    ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)  # SHCNE_ASSOCCHANGED


def uninstall() -> None:
    for path in _shortcut_paths():
        path.unlink(missing_ok=True)
    for key in MENU_KEYS:
        for sub in (key + r"\command", key):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, sub)
            except FileNotFoundError:
                pass
    for progid, (_, _, exts) in PROGIDS.items():
        for ext in exts:
            _delete_value(rf"Software\Classes\.{ext}\OpenWithProgids", progid)
        _delete_tree(rf"Software\Classes\{progid}")
    _delete_value(REGISTERED, SLUG)
    _delete_tree(CAPABILITIES)
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, rf"Software\{SLUG}")  # solo si ha quedado vacía
    except OSError:
        pass
    _associations_changed()


def status() -> dict[str, bool]:
    shortcuts = all(p.exists() for p in _shortcut_paths())
    found = {}
    for name, key in (("menu", MENU_KEYS[0] + r"\command"), ("player", PROGID_KEY + r"\shell\open\command")):
        try:
            winreg.OpenKey(winreg.HKEY_CURRENT_USER, key).Close()
            found[name] = True
        except FileNotFoundError:
            found[name] = False
    return {"shortcuts": shortcuts, **found, "default_player": default_command(".mp3").find("--abrir") >= 0}


def default_command(ext: str) -> str:
    """Orden con la que Windows abre ese tipo de archivo al hacer doble clic."""
    size = ctypes.c_uint(0)
    shlwapi = ctypes.windll.shlwapi
    # ASSOCSTR_COMMAND = 1; primero pide el tamaño, luego el texto.
    if shlwapi.AssocQueryStringW(0, 1, ext, "open", None, ctypes.byref(size)) not in (0, 1) or not size.value:
        return ""
    buf = ctypes.create_unicode_buffer(size.value)
    if shlwapi.AssocQueryStringW(0, 1, ext, "open", buf, ctypes.byref(size)) != 0:
        return ""
    return buf.value


def default_apps() -> None:
    """Abre la página de Navaja en Aplicaciones predeterminadas para elegirla como reproductor."""
    os.startfile(f"ms-settings:defaultapps?registeredAppUser={SLUG}")  # noqa: S606


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "status"
    if action == "install":
        install()
    elif action == "uninstall":
        uninstall()
    print(status())
