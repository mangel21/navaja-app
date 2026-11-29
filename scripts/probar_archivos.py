"""Prueba de punta a punta del explorador (vista Archivos) en Edge sin ventana.

    python scripts/servidor_dev.py 8767       (mejor con NAVAJA_HOME temporal)
    python scripts/probar_archivos.py [puerto]

Crea una carpeta con 20 000 archivos y subcarpetas, la abre escribiendo la ruta, y comprueba:
tiempo de listado, lista virtualizada, teclado, filtro, búsqueda en subcarpetas, nueva carpeta,
cambiar nombre, copiar y pegar, eliminar a la Papelera, iconos con miniaturas y pestañas.
"""
from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import websockets

sys.path.insert(0, str(Path(__file__).resolve().parent))
from probar_reproductor import DEBUG_PORT, EDGE, kill_stale_edge, Page, check, finish  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"


def make_tree() -> Path:
    base = Path(tempfile.mkdtemp(prefix="navaja-fx-"))
    big = base / "grande"
    big.mkdir()
    for i in range(20000):
        (big / f"archivo {i:05d}.txt").write_bytes(b"x" * (i % 300))
    pics = base / "fotos"
    pics.mkdir()
    for name in ("image/orientacion6.jpg", "image/transparencia.png"):
        if (FIXTURES / name).exists():
            shutil.copyfile(FIXTURES / name, pics / Path(name).name)
    (base / "Carpeta A" / "dentro" / "profunda").mkdir(parents=True)
    (base / "Carpeta A" / "dentro" / "profunda" / "Canción secreta.mp3").write_bytes(b"0")
    (base / "notas.md").write_text("hola")
    (base / ".oculto.txt").write_text("x")
    import ctypes

    ctypes.windll.kernel32.SetFileAttributesW(str(base / ".oculto.txt"), 0x2)  # oculto de verdad (un punto no basta en Windows)
    return base


async def run(port: int) -> int:
    tree = make_tree()
    kill_stale_edge()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/settings_set", data=json.dumps([{"files": {}}]).encode(), method="POST", headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()  # ajustes del explorador de fábrica
    profile = tempfile.mkdtemp(prefix="navaja-edge-")
    edge = subprocess.Popen([str(EDGE), "--headless", "--disable-gpu", f"--user-data-dir={profile}",
                             f"--remote-debugging-port={DEBUG_PORT}", "--window-size=1320,840", "about:blank"])
    failures: list[str] = []
    try:
        for _ in range(50):
            try:
                targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{DEBUG_PORT}/json"))
                target = next(t for t in targets if t["type"] == "page")
                break
            except (OSError, StopIteration):
                await asyncio.sleep(0.2)
        async with websockets.connect(target["webSocketDebuggerUrl"], max_size=None) as ws:
            page = Page(ws)
            await page.send("Runtime.enable")
            await page.send("Page.enable")
            await page.send("Emulation.setDeviceMetricsOverride", width=1320, height=840, deviceScaleFactor=1, mobile=False)
            await page.send("Page.navigate", url=f"http://127.0.0.1:{port}/?dev&view=files")
            await asyncio.sleep(2.5)

            async def st():
                got = await page.js("""(() => { const q = (s) => document.querySelector(s);
                    return { rows: document.querySelectorAll('.fx-row').length, status: q('.fx-status')?.innerText ?? '', crumbs: [...document.querySelectorAll('.crumb')].map(c => c.textContent).join('>'),
                             sel: document.querySelectorAll('.fx-row.sel').length, first: q('.fx-row .nm')?.textContent, tabs: document.querySelectorAll('.fx-tab').length,
                             cur: q('.fx-row.cur .nm')?.textContent, empty: q('.fx-empty')?.hidden === false ? q('.fx-empty').textContent : '', scroll: q('.fx-list')?.scrollTop,
                             view: q('.fx')?.dataset.view, imgs: document.querySelectorAll('.tile-art img.ok').length }; })()""")
                return {"first": None, "cur": None, **got}

            async def go_to(path: str):
                await page.js("document.querySelector('.fx-list').focus()")
                await page.key("l", "KeyL", 0x4C, modifiers=2)
                await asyncio.sleep(0.15)
                await page.send("Input.insertText", text=path)
                await page.key("Enter", "Enter", 0x0D)

            s = await st()
            check(s["rows"] > 0 and "Carpeta personal" not in s["status"], f"arranca en la carpeta personal ({s['crumbs']})", failures)
            await page.shot("archivos-1-inicio")

            t0 = time.perf_counter()
            await go_to(str(tree / "grande"))
            for _ in range(80):
                await asyncio.sleep(0.05)
                s = await st()
                if "20.000" in s["status"]:
                    break
            dt = time.perf_counter() - t0
            check("20.000" in s["status"], f"lista 20 000 archivos ({s['status'][:30]!r}) en {dt:.2f} s", failures)
            check(dt < 1.2, f"…y es rápido (< 1,2 s con la escritura de la ruta): {dt:.2f} s", failures)
            check(s["rows"] < 60, f"solo hay {s['rows']} filas en el DOM (virtualizada)", failures)
            check(s["first"] == "archivo 00000.txt", f"orden natural ({s['first']})", failures)

            # Teclado: abajo, fin, inicio, Mayús+abajo.
            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("ArrowDown", "ArrowDown", 0x28)
            await page.key("ArrowDown", "ArrowDown", 0x28)
            s = await st()
            check(s["cur"] == "archivo 00002.txt" and s["sel"] == 1, f"flechas mueven la selección ({s['cur']})", failures)
            await page.key("End", "End", 0x23)
            await asyncio.sleep(0.2)
            s = await st()
            check(s["cur"] == "archivo 19999.txt", f"Fin va al último ({s['cur']})", failures)
            await page.key("Home", "Home", 0x24)
            await asyncio.sleep(0.2)
            await page.key("ArrowDown", "ArrowDown", 0x28, modifiers=8)
            await page.key("ArrowDown", "ArrowDown", 0x28, modifiers=8)
            s = await st()
            check(s["sel"] == 3, f"Mayús+flechas amplían la selección ({s['sel']})", failures)
            await page.key("a", "KeyA", 0x41, modifiers=2)
            await asyncio.sleep(0.2)
            s = await st()
            check("20.000 seleccionados" in s["status"], f"Ctrl+A selecciona todo ({s['status'][:60]!r})", failures)

            # Rueda: la lista se mueve y se repinta.
            # (la rueda es del navegador; aquí se mueve con scrollTop para no depender de la entrada sintética)
            for i in range(1, 9):
                await page.js(f"document.querySelector('.fx-list').scrollTop = {i * 400}")
                await asyncio.sleep(0.03)
            await asyncio.sleep(0.4)
            s = await st()
            check(s["scroll"] > 1000 and s["rows"] < 60, f"la rueda desplaza ({s['scroll']} px, {s['rows']} filas)", failures)
            await page.shot("archivos-2-grande")

            # Filtro.
            await page.key("f", "KeyF", 0x46, modifiers=2)
            await asyncio.sleep(0.25)
            await page.send("Input.insertText", text="1999")
            for _ in range(40):
                await asyncio.sleep(0.1)
                s = await st()
                if "12 elementos" in s["status"]:
                    break
            check("12 elementos" in s["status"], f"el filtro deja 12 (1999 suelto y 19990-19999) ({s['status'][:30]!r})", failures)
            await page.key("Escape", "Escape", 0x1B)
            await asyncio.sleep(0.4)

            # Carpeta de prueba: búsqueda en subcarpetas, nueva carpeta, renombrar.
            await go_to(str(tree))
            await asyncio.sleep(0.8)
            s = await st()
            check(s["first"] == "Carpeta A", f"las carpetas van primero ({s['first']})", failures)
            check(".oculto.txt" not in await page.js("document.querySelector('.fx-win').innerText"), "los ocultos no se ven", failures)
            await page.key("h", "KeyH", 0x48, modifiers=2)
            await asyncio.sleep(0.4)
            check(".oculto.txt" in await page.js("document.querySelector('.fx-win').innerText"), "Ctrl+H los muestra", failures)
            await page.key("h", "KeyH", 0x48, modifiers=2)
            await page.shot("archivos-3-carpeta")

            await page.key("f", "KeyF", 0x46, modifiers=2)
            await asyncio.sleep(0.25)
            await page.send("Input.insertText", text="cancion")
            await page.key("Enter", "Enter", 0x0D)
            for _ in range(40):
                await asyncio.sleep(0.15)
                await page.kick()  # los resultados se pintan en el siguiente fotograma
                s = await st()
                if "secreta" in (s["first"] or ""):
                    break
            check("secreta" in (s["first"] or ""), f"Intro busca en subcarpetas ({s['first']}); sin tildes", failures)
            await page.shot("archivos-4-busqueda")
            await page.key("Escape", "Escape", 0x1B)
            await asyncio.sleep(0.4)
            s = await st()
            check(s["first"] == "Carpeta A", "Esc sale de la búsqueda", failures)

            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("n", "KeyN", 0x4E, modifiers=10)
            await asyncio.sleep(0.8)
            check((tree / "Nueva carpeta").is_dir(), "Ctrl+Mayús+N crea «Nueva carpeta»", failures)
            await page.shot("archivos-3b-renombrando")
            check(await page.js("!!document.querySelector('.rename')"), "tras crearla aparece el campo para ponerle nombre", failures)
            await page.send("Input.insertText", text="Mi carpeta")
            await page.key("Enter", "Enter", 0x0D)
            await asyncio.sleep(0.8)
            check((tree / "Mi carpeta").is_dir() and not (tree / "Nueva carpeta").exists(), "se cambia el nombre al crearla", failures)

            # Copiar notas.md y pegarlo (duplica con otro nombre).
            await page.js("""(() => { const rows = [...document.querySelectorAll('.fx-row')]; rows.find(r => r.querySelector('.nm')?.textContent === 'notas.md').click(); })()""")
            await page.key("c", "KeyC", 0x43, modifiers=2)
            await page.key("v", "KeyV", 0x56, modifiers=2)
            await asyncio.sleep(1.2)
            copies = [p.name for p in tree.glob("notas*")]
            check(len(copies) == 2, f"Ctrl+C y Ctrl+V duplican el archivo ({copies})", failures)

            # F2 y Supr.
            await page.js("""(() => { [...document.querySelectorAll('.fx-row')].find(r => r.querySelector('.nm')?.textContent === 'notas.md').click(); })()""")
            await page.key("F2", "F2", 0x71)
            await asyncio.sleep(0.3)
            await page.key("a", "KeyA", 0x41, modifiers=2)
            await page.send("Input.insertText", text="renombrado.md")
            await page.key("Enter", "Enter", 0x0D)
            await asyncio.sleep(0.8)
            check((tree / "renombrado.md").exists() and not (tree / "notas.md").exists(), "F2 cambia el nombre", failures)
            await page.js("document.querySelector('.fx-list').focus()")
            await page.key("Delete", "Delete", 0x2E)
            await asyncio.sleep(1.5)
            check(not (tree / "renombrado.md").exists(), "Supr lo manda a la Papelera", failures)

            # Iconos con miniaturas.
            await go_to(str(tree / "fotos"))
            await asyncio.sleep(0.6)
            await page.key("V", "KeyV", 0x56, modifiers=10)
            await asyncio.sleep(1.8)
            s = await st()
            check(s["view"] == "grid", "Ctrl+Mayús+V cambia a iconos", failures)
            check(s["imgs"] >= 1, f"las miniaturas cargan ({s['imgs']})", failures)
            await page.shot("archivos-5-iconos")
            await page.key("V", "KeyV", 0x56, modifiers=10)

            # Pestañas y panel de detalles.
            await page.key("t", "KeyT", 0x54, modifiers=2)
            await asyncio.sleep(0.8)
            check((await st())["tabs"] == 2, "Ctrl+T abre otra pestaña", failures)
            await page.key("w", "KeyW", 0x57, modifiers=2)
            await asyncio.sleep(0.5)
            check((await st())["tabs"] == 1, "Ctrl+W la cierra", failures)
            await page.key("p", "KeyP", 0x50, modifiers=1)
            await page.js("document.querySelector('.fx-row')?.click()")
            await asyncio.sleep(0.8)
            await page.shot("archivos-6-detalles")

            errors = [e for e in page.errors if "favicon" not in e and "DEFAULT root logger" not in e]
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
