"""Identidad de la app: nombre, versión, carpetas, puertos e identificadores de Windows.

Todo lo que distingue esta edición de otra copia de Navaja instalada en el mismo ordenador vive aquí, para que
dos instalaciones no se pisen los ajustes, el puerto de instancia única ni las claves del registro.
Las variables de entorno NAVAJA_* lo cambian para pruebas.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

NAME = "Navaja"
VERSION = "1.0.0"
PUBLISHER = "Navaja"
# Identificador interno: carpeta de ajustes, claves del registro y nombre del instalador. No lo cambies tras publicar:
# los usuarios perderían sus ajustes.
SLUG = "NavajaApp"
APP_ID = "Navaja.App"  # AppUserModelID (barra de tareas)

# Enlaces públicos. Se rellenan al publicar (ver docs/LANZAMIENTO.md).
WEBSITE = os.environ.get("NAVAJA_WEBSITE", "https://navajaapp.com")
STORE_URL = os.environ.get("NAVAJA_STORE_URL", "https://navajaapp.com/#comprar")
REPO = os.environ.get("NAVAJA_REPO", "mangel21/navaja-app")  # GitHub: código y versiones publicadas
SUPPORT_EMAIL = os.environ.get("NAVAJA_SUPPORT", "")
# Tienda y licencias: Polar (navaja/license.py). El número de organización no es secreto: va dentro de la app.
# Vacío = esta copia no está conectada a ninguna tienda (la app funciona igual, sin poder activar claves).
POLAR_ORG_ID = os.environ.get("NAVAJA_POLAR_ORG", "")
POLAR_BENEFIT_ID = os.environ.get("NAVAJA_POLAR_BENEFIT", "")  # si se fija, solo valen las claves de ese beneficio
POLAR_API = os.environ.get("NAVAJA_POLAR_API", "https://api.polar.sh")  # pruebas: https://sandbox-api.polar.sh

FROZEN = bool(getattr(sys, "frozen", False))  # empaquetada con PyInstaller


def _packaged() -> bool:
    """¿Corre como paquete MSIX (Microsoft Store)? GetCurrentPackageFullName da 15700 si no hay paquete."""
    if os.environ.get("NAVAJA_STORE"):  # pruebas
        return os.environ["NAVAJA_STORE"] == "1"
    try:
        import ctypes

        length = ctypes.c_uint32(0)
        return ctypes.windll.kernel32.GetCurrentPackageFullName(ctypes.byref(length), None) != 15700
    except (AttributeError, OSError):
        return False


# Edición de la Microsoft Store: la compra, las actualizaciones y la firma las lleva Microsoft (docs/STORE.md).
IS_STORE = _packaged()
# Donde están ui/, el icono y demás recursos. Empaquetada, PyInstaller los deja en sys._MEIPASS.
ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
# Carpeta del ejecutable (o del proyecto) y programas externos que se distribuyen con la app (FFmpeg).
INSTALL_DIR = Path(sys.executable).resolve().parent if FROZEN else ROOT
TOOLS_DIRS = [INSTALL_DIR / "tools", ROOT / "vendor" / "tools"]

DATA_DIR = Path(os.environ.get("NAVAJA_HOME") or Path(os.environ.get("APPDATA", Path.home())) / SLUG)

INSTANCE_PORT = int(os.environ.get("NAVAJA_PORT", 47623))  # instancia única (127.0.0.1)
UI_PORT = int(os.environ.get("NAVAJA_UI_PORT", 42027))  # servidor de la interfaz de pywebview
REMOTE_PORT = int(os.environ.get("NAVAJA_REMOTE_PORT", 47630))  # acceso desde el móvil (127.0.0.1)


def launch_command(*args: str) -> list[str]:
    """Orden para abrir Navaja (accesos directos, clic derecho, «Abrir con»)."""
    if FROZEN:
        return [sys.executable, *args]
    exe = Path(sys.executable)
    pythonw = exe.with_name("pythonw.exe")
    return [str(pythonw if pythonw.exists() else exe), str(ROOT / "main.py"), *args]
