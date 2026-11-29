"""Mide lo que tarda la app real en abrir un audio o una foto con doble clic y en cambiar a otro.

    python scripts/probar_arranque.py <audio o foto> [otro]

Lanza una Navaja de pruebas aislada (NAVAJA_HOME temporal, otro puerto, sin sonido), así que
no toca la ventana ni los ajustes del usuario. Simula el doble clic (main.py --abrir), apunta
cuándo aparece la interfaz y cuándo suena, prueba el traspaso a la ventana abierta con el
segundo audio, guarda una captura de la ventana real y la cierra.
"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "out" / "shots"
PORT = "47699"
user32 = ctypes.windll.user32


def pythonw() -> str:
    exe = Path(sys.executable)
    return str(exe.with_name("pythonw.exe") if exe.with_name("pythonw.exe").exists() else exe)


def ready_label(path: Path) -> str:
    """Lo que apunta la interfaz cuando el archivo ya está: suena (audio) o se ve (imagen, vídeo, PDF)."""
    return "suena" if path.suffix.lower() in {".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus", ".wma", ".aif", ".aiff"} else "se ve"


def wait_for(log: Path, text: str, since: int, timeout: float = 25) -> float | None:
    end = time.time() + timeout
    while time.time() < end:
        if log.exists():
            for line in log.read_text(encoding="utf-8").splitlines()[since:]:
                stamp, _, label = line.partition("\t")
                if label.startswith(text):
                    return float(stamp)
        time.sleep(0.02)
    return None


def window_of(pid: int) -> int:
    found = []

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def each(hwnd, _):
        owner = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(each, 0)
    return found[0] if found else 0


def capture(hwnd: int, out: Path) -> None:
    from PIL import Image

    rect = wt.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    w, h = rect.right - rect.left, rect.bottom - rect.top
    gdi = ctypes.windll.gdi32
    hdc = user32.GetWindowDC(hwnd)
    mem = gdi.CreateCompatibleDC(hdc)
    bmp = gdi.CreateCompatibleBitmap(hdc, w, h)
    gdi.SelectObject(mem, bmp)
    user32.PrintWindow(hwnd, mem, 2)  # PW_RENDERFULLCONTENT: también lo que pinta WebView2
    buf = ctypes.create_string_buffer(w * h * 4)
    header = (ctypes.c_uint32 * 10)(40, w, ctypes.c_uint32(-h).value, 1 | (32 << 16), 0, 0, 0, 0, 0, 0)
    gdi.GetDIBits(mem, bmp, 0, h, buf, header, 0)
    Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB").save(out)
    gdi.DeleteObject(bmp)
    gdi.DeleteDC(mem)
    user32.ReleaseDC(hwnd, hdc)


def main() -> int:
    first = Path(sys.argv[1]).resolve()
    second = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else None
    home = Path(tempfile.mkdtemp(prefix="navaja-prueba-"))
    (home / "settings.json").write_text(json.dumps({"player": {"volume": 0.9, "muted": True, "repeat": "off", "shuffle": False, "rate": 1},
                                                          "video": {"volume": 0.9, "muted": True}}), encoding="utf-8")
    env = {**__import__("os").environ, "NAVAJA_HOME": str(home), "NAVAJA_PORT": PORT, "NAVAJA_TIMING": "1"}
    log = home / "arranque.log"
    proc = None
    results = []
    try:
        # Dos pasadas: la primera crea el perfil de WebView2 (solo pasa una vez en la vida
        # de la app); la segunda es lo que se nota en el día a día.
        for label in ("Primera vez (perfil nuevo)", "Con Navaja cerrada"):
            since = len(log.read_text(encoding="utf-8").splitlines()) if log.exists() else 0
            t0 = time.time()
            proc = subprocess.Popen([pythonw(), str(ROOT / "main.py"), "--abrir", str(first)], env=env, cwd=str(ROOT))
            ui = wait_for(log, "interfaz", since)
            sound = wait_for(log, f"{ready_label(first)} {first.name}", since)
            mounted = wait_for(log, "todo montado", since)
            print(f"{label} · doble clic en {first.name}:")
            for name, at in (("interfaz", ui), (ready_label(first), sound), ("resto listo", mounted)):
                print(f"  {name:<12} {at - t0:5.2f} s" if at else f"  {name:<12} no llegó")
            results.append(bool(ui and sound))
            last = label == "Con Navaja cerrada"
            if last and second:
                time.sleep(1.5)
                lines = len(log.read_text(encoding="utf-8").splitlines())
                t1 = time.time()
                helper = subprocess.Popen([pythonw(), str(ROOT / "main.py"), "--abrir", str(second)], env=env, cwd=str(ROOT))
                sound2 = wait_for(log, f"{ready_label(second)} {second.name}", lines)
                helper.wait(10)
                print(f"Con Navaja abierta · doble clic en {second.name}:")
                print(f"  {ready_label(second):<12} {sound2 - t1:5.2f} s" if sound2 else f"  {ready_label(second):<12} no llegó")
                results.append(bool(sound2))
            time.sleep(1.2)
            hwnd = window_of(proc.pid)
            if hwnd and last:
                SHOTS.mkdir(parents=True, exist_ok=True)
                capture(hwnd, SHOTS / "app-real.png")
                print(f"Captura: {SHOTS / 'app-real.png'}")
            if hwnd:
                user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
            proc.wait(15)
            time.sleep(1)
        return 0 if all(results) else 1
    finally:
        if proc and proc.poll() is None:
            proc.kill()
        time.sleep(1)
        shutil.rmtree(home, ignore_errors=True)

if __name__ == "__main__":
    sys.exit(main())
