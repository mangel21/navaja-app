"""Prueba de punta a punta de la vista Abrir en Edge sin ventana y sin sonido.

    python scripts/servidor_dev.py 8766       (con NAVAJA_DEMO_OPEN=<ruta a un audio>)
    python scripts/probar_reproductor.py [puerto]                  reproductor
    python scripts/probar_reproductor.py [puerto] --fotos <imagen>  visor de imágenes

Maneja la interfaz por el protocolo de DevTools: espera a que suene, salta con el teclado,
arrastra la forma de onda, cambia de pista desde la cola, va a Convertir para ver el mini
reproductor y guarda capturas en tests/out/shots. Falla si hay errores en la consola.
"""
from __future__ import annotations

import asyncio
import base64
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import websockets

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "out" / "shots"
EDGE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
DEBUG_PORT = 9333


class Page:
    def __init__(self, ws) -> None:
        self.ws = ws
        self.seq = 0
        self.pending: dict[int, asyncio.Future] = {}
        self.errors: list[str] = []
        self.reader = asyncio.create_task(self._read())

    async def _read(self) -> None:
        async for raw in self.ws:
            msg = json.loads(raw)
            if "id" in msg and msg["id"] in self.pending:
                self.pending.pop(msg["id"]).set_result(msg)
            elif msg.get("method") == "Runtime.exceptionThrown":
                self.errors.append(msg["params"]["exceptionDetails"].get("exception", {}).get("description", "excepción"))
            elif msg.get("method") == "Runtime.consoleAPICalled" and msg["params"]["type"] in ("error", "warning"):
                self.errors.append(" ".join(str(a.get("value", a.get("description", ""))) for a in msg["params"]["args"]))

    async def send(self, method: str, **params):
        self.seq += 1
        fut = asyncio.get_running_loop().create_future()
        self.pending[self.seq] = fut
        await self.ws.send(json.dumps({"id": self.seq, "method": method, "params": params}))
        msg = await asyncio.wait_for(fut, 20)
        if "error" in msg:
            raise RuntimeError(f"{method}: {msg['error']}")
        return msg.get("result", {})

    async def js(self, expr: str):
        res = await self.send("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True)
        if res.get("exceptionDetails"):
            raise RuntimeError(res["exceptionDetails"])
        return res["result"].get("value")

    async def state(self) -> dict:
        return await self.js("""(async () => {
            const P = await import('./js/player.js');
            const it = P.current();
            const a = P.player.audio;
            return { name: it?.name, index: P.player.index, queue: P.player.queue.length, t: a.currentTime,
                     d: a.duration, paused: a.paused, status: P.player.status, rate: a.playbackRate,
                     volume: a.volume, title: document.querySelector('.np-title')?.textContent,
                     clock: document.querySelector('.t-now')?.textContent,
                     mini: !document.getElementById('mini').hidden };
        })()""")

    async def key(self, key: str, code: str, vk: int, modifiers: int = 0) -> None:
        for kind in ("rawKeyDown", "keyUp"):
            await self.send("Input.dispatchKeyEvent", type=kind, key=key, code=code, windowsVirtualKeyCode=vk, modifiers=modifiers)
        if len(key) == 1:
            pass

    async def wheel(self, x: float, y: float, dy: float) -> None:
        await self.send("Input.dispatchMouseEvent", type="mouseWheel", x=x, y=y, deltaX=0, deltaY=dy)

    async def mouse(self, kind: str, x: float, y: float) -> None:
        await self.send("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", buttons=1 if kind != "mouseReleased" else 0, clickCount=1)

    async def rect(self, selector: str) -> dict:
        return await self.js(f"(() => {{ const r = document.querySelector({json.dumps(selector)}).getBoundingClientRect(); return {{x: r.x, y: r.y, w: r.width, h: r.height}}; }})()")

    async def kick(self) -> None:
        """Edge sin ventana a veces deja de dar fotogramas (sobre todo con el canal de avisos abierto): sin
        fotogramas no hay capturas ni se ejecuta requestAnimationFrame. Traer la página al frente los reanuda."""
        await self.send("Page.bringToFront")

    async def shot(self, name: str) -> Path:
        await self.kick()
        data = (await self.send("Page.captureScreenshot", format="png"))["data"]
        SHOTS.mkdir(parents=True, exist_ok=True)
        out = SHOTS / f"{name}.png"
        out.write_bytes(base64.b64decode(data))
        return out


def kill_stale_edge() -> None:
    """Un Edge de una prueba anterior que se quedó vivo seguiría ocupando el puerto de depuración."""
    subprocess.run(["powershell.exe", "-NoProfile", "-Command",
                    "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match 'navaja-edge' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
                   capture_output=True)


def check(cond: bool, what: str, failures: list[str]) -> None:
    print(("OK   " if cond else "FALLA") + " " + what)
    if not cond:
        failures.append(what)


VIEWER_STATE = """(() => { const pic = document.querySelector('.iv-pic'); const g = document.querySelector('.iv-grid');
    return { count: document.querySelector('.iv-count')?.textContent ?? '', name: document.querySelector('.iv-name')?.textContent,
             w: pic?.naturalWidth ?? 0, zoom: document.querySelector('.iv-zoom')?.textContent ?? '',
             grid: g ? !g.hidden : false, pixel: document.querySelector('.iv-pixel')?.textContent ?? '',
             render: pic?.style.imageRendering, focus: document.querySelector('.app').classList.contains('focus') }; })()"""


async def images(page: Page, port: int, first: str, failures: list[str]) -> None:
    from urllib.parse import quote

    await page.send("Page.navigate", url=f"http://127.0.0.1:{port}/?dev&demo=open&view=open&file={quote(first)}")
    await asyncio.sleep(3)
    v = await page.js(VIEWER_STATE)
    print(json.dumps(v, ensure_ascii=False))
    check(v["w"] > 0 and v["count"].startswith("1 /"), f"abre la foto y su carpeta ({v['count']})", failures)
    check("Ajustada" in v["zoom"], f"entra ajustada a la ventana ({v['zoom']})", failures)
    await page.shot("visor-1-ajustada")

    r = await page.rect(".iv-stage")
    cx, cy = r["x"] + r["w"] * 0.42, r["y"] + r["h"] * 0.48
    await page.mouse("mouseMoved", cx, cy)
    for _ in range(26):
        await page.wheel(cx, cy, -100)
    await asyncio.sleep(0.4)
    await page.mouse("mouseMoved", cx + 3, cy + 2)
    await asyncio.sleep(0.2)
    v = await page.js(VIEWER_STATE)
    check(v["grid"] and v["render"] == "pixelated", f"con mucho zoom: píxeles nítidos y rejilla ({v['zoom']})", failures)
    check("x " in v["pixel"] and "#" in v["pixel"], f"lee el píxel bajo el cursor ({v['pixel']})", failures)
    await page.shot("visor-2-pixeles")

    await page.key("0", "Digit0", 0x30)
    await asyncio.sleep(0.4)
    check("Ajustada" in (await page.js(VIEWER_STATE))["zoom"], "0 vuelve a ajustar", failures)
    # La siguiente ya estaba precargada: tiene que verse casi al instante.
    await page.key("ArrowRight", "ArrowRight", 0x27)
    await asyncio.sleep(0.12)
    v = await page.js(VIEWER_STATE)
    check(v["w"] > 0 and v["count"].startswith("2 /"), f"→ pasa a la siguiente al instante ({v['name']}, {v['w']} px)", failures)
    await page.shot("visor-3-siguiente")
    # Recorre la carpeta: todas se tienen que poder ver (HEIC y TIFF pasan por una copia).
    total = int(v["count"].split(" / ")[1].split(" ")[0])
    for _ in range(total - 2):
        await page.key("ArrowRight", "ArrowRight", 0x27)
        await asyncio.sleep(0.6)
        v = await page.js(VIEWER_STATE)
        check(v["w"] > 0, f"se ve {v['name']} ({v['w']} px)", failures)
    for i in range(12):
        try:
            await asyncio.wait_for(page.wheel(r["x"] + r["w"] / 2, r["y"] + r["h"] / 2, -100), 8)
        except asyncio.TimeoutError:
            check(False, f"la rueda responde con mucho zoom (se quedó en el paso {i}: {(await page.js(VIEWER_STATE))['zoom']})", failures)
            break
    await asyncio.sleep(0.3)
    await page.shot("visor-4-ultima-zoom")
    await page.key("f", "KeyF", 0x46)
    await asyncio.sleep(0.4)
    check((await page.js(VIEWER_STATE))["focus"], "F deja solo la foto", failures)
    await page.shot("visor-5-foco")
    await page.key("Escape", "Escape", 0x1B)
    await asyncio.sleep(0.2)
    check(not (await page.js(VIEWER_STATE))["focus"], "Esc sale del modo foco", failures)


async def run(port: int) -> int:
    profile = tempfile.mkdtemp(prefix="navaja-edge-")
    edge = subprocess.Popen([str(EDGE), "--headless", "--disable-gpu", "--mute-audio", f"--user-data-dir={profile}",
                             "--autoplay-policy=no-user-gesture-required", f"--remote-debugging-port={DEBUG_PORT}",
                             "--window-size=1320,840", "about:blank"])
    failures: list[str] = []
    try:
        for _ in range(50):
            try:
                targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{DEBUG_PORT}/json"))
                page_target = next(t for t in targets if t["type"] == "page")
                break
            except (OSError, StopIteration):
                await asyncio.sleep(0.2)
        async with websockets.connect(page_target["webSocketDebuggerUrl"], max_size=None) as ws:
            page = Page(ws)
            await page.send("Runtime.enable")
            await page.send("Page.enable")
            await page.send("Emulation.setDeviceMetricsOverride", width=1320, height=840, deviceScaleFactor=1, mobile=False)
            if "--fotos" in sys.argv:
                await images(page, port, sys.argv[sys.argv.index("--fotos") + 1], failures)
                errors = [e for e in page.errors if "favicon" not in e]
                check(not errors, f"sin errores en la consola {errors[:3]}", failures)
                page.reader.cancel()
                return finish(failures)
            await page.send("Page.navigate", url=f"http://127.0.0.1:{port}/?dev&demo=open&view=open")
            await asyncio.sleep(3.5)
            s = await page.state()
            print(json.dumps(s, ensure_ascii=False))
            check(bool(s["name"]) and s["queue"] >= 1, "abre el audio y su carpeta", failures)
            check(not s["paused"] and s["t"] > 0.5, f"suena solo al abrir ({s['t']:.2f} s)", failures)
            peaks = await page.js("(async () => { const W = await import('./js/wave.js'); const P = await import('./js/player.js'); const p = W.peaksFor(P.current().peaks); return {n: p.length, done: p.done, max: p.max}; })()")
            check(peaks["done"] and peaks["n"] > s["d"] * 45, f"forma de onda completa ({peaks['n']} picos)", failures)
            await page.shot("reproductor-1-sonando")

            # Teclado: 5 → al 50 %; flecha derecha → +5 s.
            await page.key("5", "Digit5", 0x35)
            await asyncio.sleep(0.4)
            s = await page.state()
            check(abs(s["t"] - s["d"] / 2) < 2, f"tecla 5 salta a la mitad ({s['t']:.1f} de {s['d']:.1f})", failures)
            before = s["t"]
            await page.key("ArrowRight", "ArrowRight", 0x27)
            await asyncio.sleep(0.3)
            s = await page.state()
            check(4 < s["t"] - before < 6.5, f"flecha derecha avanza 5 s ({s['t'] - before:.2f})", failures)

            # Arrastrar la cinta 210 px a la izquierda = avanzar 210 / 42 = 5 s.
            r = await page.rect(".scrub")
            cx, cy = r["x"] + r["w"] / 2, r["y"] + r["h"] / 2
            before = (await page.state())["t"]
            await page.mouse("mousePressed", cx, cy)
            for i in range(1, 8):
                await page.mouse("mouseMoved", cx - 30 * i, cy)
                await asyncio.sleep(0.03)
            await page.shot("reproductor-2-arrastrando")
            await page.mouse("mouseReleased", cx - 210, cy)
            await asyncio.sleep(0.4)
            s = await page.state()
            check(3.5 < s["t"] - before < 7.5, f"arrastrar la forma de onda avanza ~5 s ({s['t'] - before:.2f})", failures)

            # Espacio pausa; otra vez, sigue.
            await page.key(" ", "Space", 0x20)
            await asyncio.sleep(0.3)
            check((await page.state())["paused"], "Espacio pausa", failures)
            await page.key(" ", "Space", 0x20)
            await asyncio.sleep(0.3)
            check(not (await page.state())["paused"], "Espacio vuelve a reproducir", failures)

            # Velocidad: ] sube.
            await page.key("]", "BracketRight", 0xDD)
            await asyncio.sleep(0.2)
            check(abs((await page.state())["rate"] - 1.05) < 0.001, "] sube la velocidad a 1,05×", failures)
            await page.key("\\", "Backslash", 0xDC)

            # Otra pista desde la cola.
            s = await page.state()
            if s["queue"] > 1:
                target = 0 if s["index"] != 0 else 1
                rr = await page.rect(f'.q-row[data-i="{target}"]')
                await page.mouse("mousePressed", rr["x"] + 40, rr["y"] + rr["h"] / 2)
                await page.mouse("mouseReleased", rr["x"] + 40, rr["y"] + rr["h"] / 2)
                await asyncio.sleep(1.5)
                s2 = await page.state()
                check(s2["index"] == target and not s2["paused"], f"clic en la cola cambia de pista ({s2['name']})", failures)
                await page.shot("reproductor-3-otra-pista")

            # Ctrl+1 → Convertir: aparece el mini reproductor y sigue sonando.
            await page.key("1", "Digit1", 0x31, modifiers=2)
            await asyncio.sleep(0.8)
            s = await page.state()
            check(s["mini"] and not s["paused"], "en Convertir sigue sonando con el mini reproductor", failures)
            await page.shot("reproductor-4-mini")
            await page.key("4", "Digit4", 0x34, modifiers=2)
            await asyncio.sleep(0.3)
            check(not (await page.state())["mini"], "de vuelta en Abrir, el mini se oculta", failures)

            errors = [e for e in page.errors if "favicon" not in e]
            check(not errors, f"sin errores en la consola {errors[:3]}", failures)
            page.reader.cancel()
    finally:
        edge.terminate()
        try:
            edge.wait(10)
        except subprocess.TimeoutExpired:
            edge.kill()
        shutil.rmtree(profile, ignore_errors=True)
    return finish(failures)


def finish(failures: list[str]) -> int:
    print(f"\n{'Todo bien' if not failures else f'{len(failures)} fallos'} · capturas en {SHOTS}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # la consola de Windows usa cp1252
    port =int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8766
    sys.exit(asyncio.run(run(port)))
