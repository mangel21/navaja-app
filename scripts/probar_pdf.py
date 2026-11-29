"""Prueba de punta a punta del lector de PDF en Edge sin ventana.

    python scripts/servidor_dev.py 8766
    python scripts/probar_pdf.py [puerto]

Genera un PDF de muestra, lo abre en la vista Abrir y comprueba: pintado, texto seleccionable,
zoom, búsqueda, resaltar con el ratón, comentar, guardado dentro del PDF, deshacer, páginas
dobles y tema oscuro. Guarda capturas en tests/out/shots y falla si hay errores en la consola.
"""
from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import quote

import websockets

sys.path.insert(0, str(Path(__file__).resolve().parent))
from probar_reproductor import DEBUG_PORT, EDGE, kill_stale_edge, SHOTS, Page, check, finish  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "tests" / "out" / "demo"

PARAS = [
    "El transformador ideal transfiere potencia de un devanado a otro sin pérdidas. La relación de tensiones es igual a la relación de espiras, y la de corrientes es la inversa. En la práctica hay que añadir la resistencia de los devanados, la dispersión de flujo y la corriente de excitación del núcleo.",
    "El ensayo en vacío mide las pérdidas en el hierro y la corriente de magnetización alimentando el primario a tensión nominal con el secundario abierto. El ensayo en cortocircuito, a corriente nominal y tensión reducida, da las pérdidas en el cobre y la impedancia de cortocircuito.",
    "En un motor de inducción el rotor gira a una velocidad algo menor que la del campo giratorio. Esa diferencia relativa es el deslizamiento. El par aumenta con el deslizamiento hasta un máximo y luego cae; el punto de trabajo estable está a la izquierda del par máximo.",
    "El generador síncrono entrega tensión alterna cuya frecuencia depende de la velocidad y del número de polos. La excitación del rotor controla la tensión en bornes y, conectado a una red fuerte, la potencia reactiva que intercambia con ella.",
    "Para dimensionar una protección hay que conocer la corriente de arranque, el tiempo que dura y la curva de disparo. Un motor puede tomar de cinco a ocho veces su corriente nominal durante el arranque directo, y el relé térmico no debe abrir en ese intervalo.",
    "La máquina de corriente continua con excitación independiente permite controlar la velocidad variando la tensión del inducido por debajo de la nominal y debilitando el campo por encima de ella. El par es proporcional al flujo y a la corriente del inducido.",
]
TITLES = ["Introducción", "El transformador", "Ensayos del transformador", "Motor de inducción", "Generador síncrono", "Protecciones", "Máquina de continua", "Resumen"]


def make_demo() -> Path:
    import pymupdf

    DEMO.mkdir(parents=True, exist_ok=True)
    path = DEMO / "Apuntes máquinas eléctricas.pdf"
    doc = pymupdf.open()
    toc = []
    for i in range(24):
        page = doc.new_page(width=595, height=842)
        if i == 0:
            page.insert_text((60, 240), "Máquinas eléctricas", fontsize=34, fontname="hebo")
            page.insert_text((60, 280), "Apuntes del curso · tema 3", fontsize=16)
            page.insert_text((60, 330), "Ir al resumen (página 24)", fontsize=12, color=(0, 0, 0.8))
            toc.append([1, "Máquinas eléctricas", 1])
            continue
        title = TITLES[(i - 1) % len(TITLES)]
        page.insert_text((60, 80), f"{i}. {title}", fontsize=20, fontname="hebo")
        y = 110
        for k in range(3):
            para = PARAS[(i + k) % len(PARAS)]
            rect = pymupdf.Rect(60, y, 535, y + 110)
            page.insert_textbox(rect, para, fontsize=11, align=pymupdf.TEXT_ALIGN_JUSTIFY)
            y += 118
        # un esquema vectorial sencillo
        shape = page.new_shape()
        shape.draw_rect(pymupdf.Rect(120, 490, 480, 700))
        for n in range(6):
            shape.draw_line(pymupdf.Point(120, 520 + n * 30), pymupdf.Point(480, 520 + n * 30))
        shape.draw_circle(pymupdf.Point(300, 595), 50)
        shape.finish(color=(0.1, 0.1, 0.1), width=1.2)
        shape.commit()
        page.insert_text((60, 800), f"{i + 1}", fontsize=10)
        if i % 3 == 1:
            toc.append([1, f"{i}. {title}", i + 1])
        else:
            toc.append([2, f"{i}. {title}", i + 1])
    doc[0].insert_link({"kind": pymupdf.LINK_GOTO, "from": pymupdf.Rect(60, 318, 220, 336), "page": 23, "to": pymupdf.Point(60, 60)})
    doc.set_toc(toc)
    doc.set_page_labels([{"startpage": 0, "prefix": "", "style": "D", "firstpagenum": 1}])
    doc.save(path)
    doc.close()
    return path


async def run(port: int) -> int:
    pdf = make_demo()
    kill_stale_edge()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/pdf_close_all", data=b"[]", method="POST", headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()  # sin sesiones abiertas de una prueba anterior
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/settings_set", data=json.dumps([{"pdf_last": {}, "pdf": {}}]).encode(), method="POST", headers={"Content-Type": "application/json"})
    urllib.request.urlopen(req).read()  # sin «dónde se quedó» de otra pasada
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
            await page.send("Page.navigate", url=f"http://127.0.0.1:{port}/?dev&demo=open&view=open&file={quote(str(pdf))}")

            async def state():
                return await page.js("""(() => {
                    const q = (s) => document.querySelector(s);
                    const imgs = [...document.querySelectorAll('.pv-img')];
                    return { pages: document.querySelectorAll('.pv-page').length, painted: imgs.filter(i => i.naturalWidth > 0).length,
                             spans: document.querySelectorAll('.pv-text span').length, zoom: q('.zoom-chip')?.textContent, pg: q('.pg')?.value,
                             total: q('.total')?.textContent, ann: document.querySelectorAll('.ann').length, pins: document.querySelectorAll('.pin').length,
                             saved: q('.pv-state')?.textContent, theme: q('.pv')?.dataset.theme, find: q('.find-n')?.textContent,
                             rows: document.querySelectorAll('.pv-row').length, side: q('.side-body')?.dataset.tab,
                             thumbs: document.querySelectorAll('.th-img img').length, card: !q('.pv-card')?.hidden, pop: !q('.pv-pop')?.hidden,
                             scrollTop: q('.pv-scroll')?.scrollTop, badge: q('.badge')?.textContent, tabs: document.querySelectorAll('.pv-tab').length };
                })()""")

            for _ in range(60):
                await asyncio.sleep(0.25)
                s = await state()
                if s["painted"] and s["spans"]:
                    break
            print(json.dumps(s, ensure_ascii=False))
            check(s["painted"] >= 1, f"pinta la primera página ({s['painted']} imágenes)", failures)
            check(s["spans"] > 0, f"capa de texto construida ({s['spans']} palabras)", failures)
            check(s["total"] == "24" and s["pg"] == "1", f"página 1 de 24 ({s['pg']} de {s['total']})", failures)
            check(s["tabs"] == 1, "una pestaña con el nombre del PDF", failures)
            await asyncio.sleep(0.6)
            await page.shot("pdf-1-abierto")

            # Desplazarse con la rueda hasta otra página.
            r = await page.rect(".pv-scroll")
            cx, cy = r["x"] + r["w"] / 2, r["y"] + r["h"] / 2
            for _ in range(14):
                await page.wheel(cx, cy, 300)
            await asyncio.sleep(0.8)
            s = await state()
            check(int(s["pg"]) >= 4, f"la rueda avanza de página (pág. {s['pg']})", failures)
            check(s["painted"] >= 2 and s["pages"] <= 8, f"solo hay en el DOM las hojas cercanas ({s['pages']}) y están pintadas ({s['painted']})", failures)

            # Ir a una página escribiendo el número.
            await page.key("g", "KeyG", 0x47, modifiers=2)
            await page.send("Input.insertText", text="10")
            await page.key("Enter", "Enter", 0x0D)
            await asyncio.sleep(0.8)
            s = await state()
            check(s["pg"] == "10", f"Ctrl+G, 10, Intro va a la página 10 ({s['pg']})", failures)

            # Zoom con Ctrl + rueda hacia el cursor.
            before = (await state())["zoom"]
            for _ in range(4):
                await page.send("Input.dispatchMouseEvent", type="mouseWheel", x=cx, y=cy, deltaX=0, deltaY=-100, modifiers=2)
            await asyncio.sleep(0.8)
            s = await state()
            check(s["zoom"] != before, f"Ctrl+rueda cambia el zoom ({before} → {s['zoom']})", failures)
            check(s["painted"] >= 1, "tras el zoom se vuelve a pintar", failures)
            await page.shot("pdf-2-zoom")
            await page.key("0", "Digit0", 0x30)
            await asyncio.sleep(0.5)

            # Búsqueda.
            await page.key("f", "KeyF", 0x46, modifiers=2)
            await asyncio.sleep(0.2)
            await page.send("Input.insertText", text="deslizamiento")
            for _ in range(30):
                await asyncio.sleep(0.2)
                s = await state()
                if s["find"] and "de" in s["find"] and "…" not in s["find"]:
                    break
            check(bool(s["find"]) and " de " in s["find"], f"la búsqueda encuentra resultados ({s['find']})", failures)
            check(s["side"] == "results", "los resultados salen en la barra lateral", failures)
            hits = await page.js("document.querySelectorAll('.pv-hits .hit').length")
            check(hits >= 1, f"el resultado actual se marca en la hoja ({hits})", failures)
            await page.shot("pdf-3-busqueda")
            await page.key("Escape", "Escape", 0x1B)
            await asyncio.sleep(0.3)

            # Seleccionar texto arrastrando y resaltar.
            await page.js("document.querySelector('.pv-scroll').scrollTop = 0")
            await page.key("Home", "Home", 0x24)
            await asyncio.sleep(0.3)
            await page.key("ArrowRight", "ArrowRight", 0x27)  # página 2: tiene párrafos
            await asyncio.sleep(0.9)
            pos = await page.js("""(() => { const sp = [...document.querySelectorAll('.pv-page .pv-text span')].filter(s => s.getBoundingClientRect().top > 160 && s.getBoundingClientRect().top < 600);
                const a = sp[1].getBoundingClientRect(), b = sp[9].getBoundingClientRect();
                return { x0: a.left + 2, y0: a.top + a.height / 2, x1: b.right - 2, y1: b.top + b.height / 2, words: [1,2,3,4,5,6,7,8,9].map(i => sp[i].textContent.trim()).join(' ') }; })()""")
            await page.mouse("mousePressed", pos["x0"], pos["y0"])
            for i in range(1, 8):
                await page.mouse("mouseMoved", pos["x0"] + (pos["x1"] - pos["x0"]) * i / 7, pos["y0"] + (pos["y1"] - pos["y0"]) * i / 7)
            await page.mouse("mouseReleased", pos["x1"], pos["y1"])
            await asyncio.sleep(0.4)
            s = await state()
            sel = await page.js("window.getSelection().toString()")
            check(s["pop"], "al seleccionar sale la barra de resaltado", failures)
            check(len(sel.split()) >= 5, f"el texto se selecciona de verdad ({sel[:50]!r})", failures)
            await page.shot("pdf-4-seleccion")
            # Resaltar con comentario (C)
            await page.key("c", "KeyC", 0x43)
            await asyncio.sleep(0.5)
            s = await state()
            check(s["ann"] == 1 and s["badge"] == "1", f"se crea el resaltado ({s['ann']}) y cuenta en la barra lateral ({s['badge']})", failures)
            check(s["card"], "se abre la tarjeta del comentario", failures)
            await page.send("Input.insertText", text="Esto entra en el examen")
            await asyncio.sleep(0.6)
            await page.shot("pdf-5-comentario")
            await page.key("Escape", "Escape", 0x1B)
            await asyncio.sleep(0.4)
            s = await state()
            check(s["pins"] == 1 and not s["card"], "la tarjeta se cierra y queda la marca del comentario", failures)
            for _ in range(25):
                await asyncio.sleep(0.3)
                s = await state()
                if s["saved"] and "Guardado" in s["saved"]:
                    break
            check("Guardado" in (s["saved"] or ""), f"se guarda solo dentro del PDF ({s['saved']})", failures)
            import pymupdf

            doc = pymupdf.open(str(pdf))
            found = [(a.type[1], a.info.get("content")) for p in doc for a in p.annots()]
            doc.close()
            check(found == [("Highlight", "Esto entra en el examen")], f"el PDF del disco tiene la anotación real {found}", failures)

            # Deshacer / rehacer.
            await page.js("document.querySelector('.pv-scroll').focus()")
            await page.key("z", "KeyZ", 0x5A, modifiers=2)  # primero el comentario…
            await page.key("z", "KeyZ", 0x5A, modifiers=2)  # …y luego el resaltado
            await asyncio.sleep(0.4)
            check((await state())["ann"] == 0, "Ctrl+Z (dos veces) quita el comentario y el resaltado", failures)
            await page.key("z", "KeyZ", 0x5A, modifiers=10)
            await asyncio.sleep(0.4)
            check((await state())["ann"] == 1, "Ctrl+Mayús+Z devuelve el resaltado", failures)

            # Barra lateral: anotaciones, índice y miniaturas.
            await page.js("document.querySelector('[data-side=notes]').click()")
            await asyncio.sleep(0.3)
            await page.shot("pdf-6-anotaciones")
            await page.js("document.querySelector('[data-side=outline]').click()")
            await asyncio.sleep(0.3)
            await page.shot("pdf-7-indice")
            await page.js("document.querySelector('[data-side=thumbs]').click()")
            await asyncio.sleep(1.5)
            s = await state()
            check(s["thumbs"] >= 3, f"miniaturas cargadas ({s['thumbs']})", failures)
            await page.shot("pdf-8-miniaturas")

            # Dos páginas con portada sola y página a página.
            await page.js("(async () => { const m = await import('./js/pdfview.js'); m._debug.view.setSpread('cover'); })()")
            await asyncio.sleep(0.8)
            await page.key("Home", "Home", 0x24)
            await asyncio.sleep(0.8)
            two = await page.js("[...document.querySelectorAll('.pv-row')].map(r => r.querySelectorAll('.pv-page').length)")
            check(two[:2] == [1, 2], f"con portada sola: 1, 2, … ({two[:3]})", failures)
            await page.shot("pdf-9-dos-paginas")
            await page.js("(async () => { const m = await import('./js/pdfview.js'); m._debug.view.setSpread('none'); })()")

            # Tema oscuro.
            await page.key("t", "KeyT", 0x54)
            await asyncio.sleep(0.5)
            check((await state())["theme"] == "dark", "T cambia al tema oscuro", failures)
            await page.shot("pdf-10-oscuro")
            await page.key("t", "KeyT", 0x54)
            await asyncio.sleep(0.3)
            check((await state())["theme"] == "light", "T vuelve al tema claro", failures)

            # Clics con el ratón (no atajos): el contenedor lleva data-side y antes cualquier clic dentro
            # cambiaba la pestaña lateral a una inexistente («Sin resultados») y los botones no hacían nada.
            side = "document.querySelector('.side-tabs [aria-selected=true]')?.dataset.side"
            before = await page.js(side)
            await page.js("document.querySelector('.pv-side').click()")
            await asyncio.sleep(0.3)
            check(await page.js(side) == before, f"un clic en el fondo de la barra lateral no cambia de pestaña ({before})", failures)
            z0 = await page.js("document.querySelector('[data-a=zoom-menu]').textContent")
            await page.js("document.querySelector('[data-a=zoom-in]').click()")
            await asyncio.sleep(0.6)
            z1 = await page.js("document.querySelector('[data-a=zoom-menu]').textContent")
            check(z1 != z0, f"el botón + acerca ({z0} → {z1})", failures)
            img = await page.js("(() => { const im = document.querySelector('.pv-page .pv-img'); return im ? im.getBoundingClientRect().width : 0; })()")
            check(img > 200, f"la imagen de la página ocupa la hoja ({img:.0f} px; la clase .fresh del explorador la dejaba en 6 px)", failures)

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
    return finish(failures)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8766
    sys.exit(asyncio.run(run(port)))
