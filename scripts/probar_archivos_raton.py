"""Explorador con ratón y teclado reales (protocolo de DevTools en Edge sin ventana).

    NAVAJA_HOME=<carpeta temporal> python scripts/servidor_dev.py 8767
    python scripts/probar_archivos_raton.py [puerto]

Comprueba lo que las pruebas con eventos sintéticos no ven: doble clic de verdad en carpetas y en un
MP3 (abre el reproductor), selección por recuadro (con Ctrl alterna), arrastrar el borde de una columna
y doble clic para ajustarla, rejilla, «Este equipo», vista rápida (Espacio), Ir a carpeta (Ctrl+P),
atajos (F1), cambio de nombre en lote (F2 con varios), tecla Menú y Ctrl+Mayús+F.

Ojo con Edge sin ventana: mientras la página tiene abierto el canal de avisos (SSE) del servidor de
desarrollo, solo entrega los movimientos del ratón cada ~5 s y las capturas pueden no llegar. Por eso casi
todo se prueba con ?shot (sin canal) y solo la búsqueda, que necesita los avisos, va en una segunda carga.
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import websockets

sys.path.insert(0, str(Path(__file__).resolve().parent))
from probar_reproductor import DEBUG_PORT, EDGE, SHOTS, Page, check, finish, kill_stale_edge  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"
# Lo que abriría ventanas en el escritorio se intercepta y se anota en window.__calls.
# Otro puerto de depuración (NAVAJA_DEBUG_PORT) para no chocar con un Edge de otra prueba.
PORT_DEBUG = int(os.environ.get("NAVAJA_DEBUG_PORT") or DEBUG_PORT)
STUB = """(() => { const real = window.fetch; window.__calls = [];
  const block = new Set(['open_path','reveal','fs_props','fs_open_with','fs_terminal','pick_folder']);
  window.fetch = (url, opts) => { const m = String(url).match(/\\/api\\/(\\w+)/);
    if (m && block.has(m[1])) { window.__calls.push(m[1]); return Promise.resolve(new Response('true')); }
    return real(url, opts); }; })();"""


def make_tree() -> Path:
    base = Path(tempfile.mkdtemp(prefix="navaja-raton-"))
    (base / "musica").mkdir()
    shutil.copyfile(FIXTURES / "audio" / "muestra.mp3", base / "musica" / "01 Canción de prueba.mp3")
    shutil.copyfile(FIXTURES / "audio" / "muestra.wav", base / "musica" / "02 Otra.wav")
    (base / "fotos").mkdir()
    for name in ("color.jpeg", "color.gif"):
        shutil.copyfile(FIXTURES / "image" / name, base / "fotos" / name)
    shutil.copyfile(FIXTURES / "data" / "muestra.csv", base / "cuentas.csv")
    for i in range(12):
        (base / f"nota {i:02d}.txt").write_text(f"nota {i}\n" * 3, encoding="utf-8")
    return base


async def run(port: int) -> int:
    tree = make_tree()
    if PORT_DEBUG == DEBUG_PORT:
        kill_stale_edge()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/settings_set", data=json.dumps([{"files": {}}]).encode(), method="POST", headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()  # ajustes del explorador de fábrica
    profile = tempfile.mkdtemp(prefix="navaja-edge-")
    edge = subprocess.Popen([str(EDGE), "--headless", "--disable-gpu", "--mute-audio", f"--user-data-dir={profile}",
                             f"--remote-debugging-port={PORT_DEBUG}", "--window-size=1320,840", "about:blank"])
    failures: list[str] = []
    try:
        for _ in range(50):
            try:
                target = next(t for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT_DEBUG}/json")) if t["type"] == "page")
                break
            except (OSError, StopIteration):
                await asyncio.sleep(0.2)
        async with websockets.connect(target["webSocketDebuggerUrl"], max_size=None) as ws:
            page = Page(ws)
            await page.send("Runtime.enable")
            await page.send("Page.enable")
            await page.send("Page.addScriptToEvaluateOnNewDocument", source=STUB)
            await page.send("Emulation.setDeviceMetricsOverride", width=1320, height=840, deviceScaleFactor=1, mobile=False)

            async def load(shot_mode: bool) -> None:
                await page.send("Page.navigate", url=f"http://127.0.0.1:{port}/?dev&view=files{'&shot' if shot_mode else ''}")
                await asyncio.sleep(2.5)

            async def shot(name: str) -> None:
                try:
                    data = (await asyncio.wait_for(page.send("Page.captureScreenshot", format="png"), 8))["data"]
                    SHOTS.mkdir(parents=True, exist_ok=True)
                    (SHOTS / f"{name}.png").write_bytes(base64.b64decode(data))
                except Exception:  # noqa: BLE001 - sin fotograma en Edge sin ventana: la captura es opcional
                    print("  (sin captura)", name)

            async def go_to(path: str) -> None:
                await page.js("document.querySelector('.fx-list').focus()")
                await page.key("l", "KeyL", 0x4C, modifiers=2)
                await asyncio.sleep(0.15)
                await page.send("Input.insertText", text=path)
                await page.key("Enter", "Enter", 0x0D)
                await asyncio.sleep(0.9)

            async def row_xy(name: str, dx: float = 60):
                return await page.js(f"""(() => {{ const row = [...document.querySelectorAll('.fx-row')].find(r => (r.querySelector('.nm,.tile-name')?.textContent) === {json.dumps(name)});
                    if (!row) return null; const b = row.getBoundingClientRect(); return {{x: b.x + {dx}, y: b.y + b.height / 2}}; }})()""")

            async def click(x: float, y: float, count: int = 1, mods: int = 0, button: str = "left") -> None:
                await page.send("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y)
                for cc in range(1, count + 1):
                    await page.send("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y, button=button, buttons=1 if button == "left" else 2, clickCount=cc, modifiers=mods)
                    await page.send("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y, button=button, buttons=0, clickCount=cc, modifiers=mods)
                    await asyncio.sleep(0.04)

            async def drag(x0: float, y0: float, x1: float, y1: float, steps: int = 6, mods: int = 0) -> None:
                await page.send("Input.dispatchMouseEvent", type="mouseMoved", x=x0, y=y0)
                await page.send("Input.dispatchMouseEvent", type="mousePressed", x=x0, y=y0, button="left", buttons=1, clickCount=1, modifiers=mods)
                for i in range(1, steps + 1):
                    await page.send("Input.dispatchMouseEvent", type="mouseMoved", x=x0 + (x1 - x0) * i / steps, y=y0 + (y1 - y0) * i / steps, button="left", buttons=1, modifiers=mods)
                await page.send("Input.dispatchMouseEvent", type="mouseReleased", x=x1, y=y1, button="left", buttons=0, clickCount=1, modifiers=mods)
                await asyncio.sleep(0.2)
                await page.send("Page.bringToFront")  # tras un arrastre, Edge sin ventana a veces deja de dar fotogramas

            crumbs = "[...document.querySelectorAll('.crumb')].map(c => c.textContent).join('>')"
            nsel = "document.querySelectorAll('.fx-row.sel').length"

            # Primera carga, sin canal de avisos ------------------------------------------------------
            await load(True)
            await go_to(str(tree))
            await shot("raton-1-carpeta")
            xy = await row_xy("musica")
            await click(xy["x"], xy["y"], 2)
            await asyncio.sleep(0.8)
            check((await page.js(crumbs)).endswith("musica"), "doble clic en una carpeta la abre", failures)
            await go_to(str(tree))

            first = await row_xy("fotos")
            last = await row_xy("nota 07.txt")
            x_empty = await page.js("document.querySelector('.fx-row').getBoundingClientRect().right + 40")
            await drag(x_empty, first["y"] - 6, x_empty - 400, last["y"] + 4)
            n = await page.js(nsel)
            check(n == 11, f"el recuadro desde el hueco selecciona 11 filas ({n})", failures)
            await shot("raton-2-recuadro")
            await drag(x_empty, first["y"] - 6, x_empty - 300, first["y"] + 30, mods=2)
            n2 = await page.js(nsel)
            check(n2 == n - 2, f"Ctrl+recuadro quita las dos primeras ({n} → {n2})", failures)
            await click(x_empty, last["y"] + 150)
            check(await page.js(nsel) == 0, "clic en un hueco deselecciona", failures)

            rz = await page.js("(() => { const b = document.querySelector('[data-rz=name]').getBoundingClientRect(); return {x: b.x + b.width / 2, y: b.y + b.height / 2}; })()")
            w0 = await page.js("document.querySelector('.hc[data-col=name]').getBoundingClientRect().width")
            await drag(rz["x"], rz["y"], rz["x"] - 100, rz["y"], steps=4)
            w1 = await page.js("document.querySelector('.hc[data-col=name]').getBoundingClientRect().width")
            rw = await page.js("document.querySelector('.fx-row .c-name').getBoundingClientRect().width")
            check(abs(w0 - 100 - w1) < 3 and abs(rw - w1) < 2, f"arrastrar el borde estrecha Nombre en cabecera y filas ({w0:.0f} → {w1:.0f}, fila {rw:.0f})", failures)
            check(await page.js("document.querySelector('.hc [aria-sort]')?.dataset.sort") == "name", "arrastrar el borde no cambia el orden", failures)
            rz = await page.js("(() => { const b = document.querySelector('[data-rz=name]').getBoundingClientRect(); return {x: b.x + b.width / 2, y: b.y + b.height / 2}; })()")
            await click(rz["x"], rz["y"], 2)
            await asyncio.sleep(0.3)
            w2 = await page.js("document.querySelector('.hc[data-col=name]').getBoundingClientRect().width")
            check(w2 != w1, f"doble clic en el borde ajusta la columna ({w1:.0f} → {w2:.0f})", failures)
            await shot("raton-3-columnas")

            # Tecla Menú sobre un archivo: el menú del archivo, sin perder la selección
            await click(*(lambda p: (p["x"], p["y"]))(await row_xy("cuentas.csv")))
            await page.key("ContextMenu", "ContextMenu", 0x5D)
            await asyncio.sleep(0.4)
            labels = await page.js("[...document.querySelectorAll('.fx-menu:not([hidden]) .mi .ml')].map(x => x.textContent)")
            check("Cortar" in labels and await page.js(nsel) == 1, f"la tecla Menú abre el menú del archivo ({labels[:3]})", failures)
            await page.key("Escape", "Escape", 0x1B)
            check(await page.js(nsel) == 1, "Esc cierra el menú sin deseleccionar", failures)

            # Vista rápida, Ir a carpeta, atajos, cambio de nombre en lote
            await page.key(" ", "Space", 0x20)
            await asyncio.sleep(1.2)
            q1 = await page.js("document.querySelector('.ql-name')?.textContent")
            await shot("raton-4-vista-rapida")
            await page.key("ArrowDown", "ArrowDown", 0x28)
            await asyncio.sleep(0.6)
            q2 = await page.js("document.querySelector('.ql-name')?.textContent")
            await page.key(" ", "Space", 0x20)
            await asyncio.sleep(0.3)
            check(q1 == "cuentas.csv" and q2 and q2 != q1 and await page.js("!document.querySelector('.ql')"), f"Espacio abre y cierra la vista rápida; ↓ pasa al siguiente ({q1} → {q2})", failures)
            await page.key("p", "KeyP", 0x50, modifiers=2)
            await asyncio.sleep(0.3)
            await page.send("Input.insertText", text="foto")
            await asyncio.sleep(0.4)
            await shot("raton-5-ir-a")
            await page.key("Enter", "Enter", 0x0D)
            await asyncio.sleep(0.8)
            check((await page.js(crumbs)).endswith("fotos"), "Ctrl+P y unas letras saltan a la carpeta", failures)
            await page.key("Backspace", "Backspace", 0x08)
            await asyncio.sleep(0.8)
            await page.key("F1", "F1", 0x70)
            await asyncio.sleep(0.3)
            check(await page.js("!!document.querySelector('.fx-help')"), "F1 muestra los atajos", failures)
            await page.key("Escape", "Escape", 0x1B)
            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("a", "KeyA", 0x41, modifiers=2)
            await page.key("F2", "F2", 0x71)
            await asyncio.sleep(1.0)
            check(await page.js("!!document.querySelector('.br .br-sheet')"), "F2 con varios abre el cambio de nombre en lote", failures)
            await shot("raton-6-lote")
            await page.key("Escape", "Escape", 0x1B)
            await asyncio.sleep(0.3)

            # Rejilla y «Este equipo»
            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("V", "KeyV", 0x56, modifiers=10)
            await asyncio.sleep(1.2)
            xy = await row_xy("fotos", dx=66)
            await click(xy["x"], xy["y"] - 20, 2)
            await asyncio.sleep(0.8)
            check((await page.js(crumbs)).endswith("fotos"), "doble clic en la rejilla abre la carpeta", failures)
            await page.key("V", "KeyV", 0x56, modifiers=10)
            await go_to("")
            drives = await page.js("document.querySelectorAll('.fx-row.drive').length")
            await page.key("F5", "F5", 0x74)
            await asyncio.sleep(0.6)
            check(drives >= 1 and await page.js("document.querySelectorAll('.fx-row.drive').length") == drives, f"«Este equipo» muestra las unidades y F5 las conserva ({drives})", failures)

            # Doble clic en un MP3: se abre en el reproductor de Navaja
            await go_to(str(tree / "musica"))
            xy = await row_xy("01 Canción de prueba.mp3")
            await click(xy["x"], xy["y"], 2)
            await asyncio.sleep(2.0)
            view = await page.js("[...document.querySelectorAll('.view')].find(v => !v.hidden)?.dataset.view")
            title = await page.js("document.querySelector('.np-title')?.textContent ?? ''")
            check(view == "open" and bool(title), f"doble clic en un MP3 abre el reproductor ({view}, «{title}»)", failures)
            await page.js("(async () => { const P = await import('./js/player.js'); P.player.audio.pause(); })()")

            # Segunda carga, con canal de avisos: Ctrl+Mayús+F busca en subcarpetas al escribir --------------
            await load(False)
            await go_to(str(tree))
            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("F", "KeyF", 0x46, modifiers=10)
            await asyncio.sleep(0.2)
            await page.send("Input.insertText", text="cancion")
            found: list = []
            for _ in range(40):
                await asyncio.sleep(0.15)
                found = await page.js("[...document.querySelectorAll('.fx-row .nm')].map(n => n.textContent)")
                if any("Canción" in f for f in found):
                    break
            where = await page.js("document.querySelector('.fx-row .c-where')?.textContent")
            check(any("Canción" in f for f in found) and where == "musica", f"Ctrl+Mayús+F busca en subcarpetas sin tildes ({found[:2]}, carpeta {where})", failures)

            errors = [e for e in page.errors if "favicon" not in e and "DEFAULT root logger" not in e]
            print("llamadas interceptadas:", await page.js("window.__calls"))
            print("consola:", errors)
            check(not errors, f"sin errores en la consola {errors[:3]}", failures)
            page.reader.cancel()
    finally:
        edge.terminate()
        try:
            edge.wait(10)
        except subprocess.TimeoutExpired:
            edge.kill()
        shutil.rmtree(profile, ignore_errors=True)
        shutil.rmtree(tree, ignore_errors=True)
    return finish(failures)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8767
    sys.exit(asyncio.run(run(port)))
