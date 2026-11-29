"""USA EL RATÓN DE VERDAD unos dos minutos (no toques nada). python scripts/probar_arrastre.py

Arrastre con ratón real (SendInput) en una Navaja aislada: pestañas, carpetas con muelle, Esc, soltar en vacío,
sacar al Explorador. Tras cada caso comprueba que la ventana no se queda pillada."""
import asyncio, ctypes, json, os, shutil, subprocess, sys, tempfile, time, urllib.request
import ctypes.wintypes as W
from pathlib import Path

import websockets

NAV = Path(r"C:\Users\migue\OneDrive\Escritorio\Navaja")
sys.path.insert(0, str(NAV / "scripts"))
from probar_reproductor import Page  # noqa: E402

CDP = 9350
ctypes.windll.shcore.SetProcessDpiAwareness(2)
u32 = ctypes.windll.user32
HERE = Path(tempfile.gettempdir()) / "navaja-dnd"
HERE.mkdir(exist_ok=True)
FAILS: list[str] = []


def ok(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg, flush=True)
    if not cond:
        FAILS.append(msg)


# ---------- ratón y teclado de verdad ----------
SW, SH = u32.GetSystemMetrics(0), u32.GetSystemMetrics(1)


def mv(x, y):
    # Movimiento de ratón de verdad (como la mano), no SetCursorPos: los bucles de arrastre de Windows lo necesitan.
    u32.mouse_event(0x8001, int(x * 65535 / (SW - 1)), int(y * 65535 / (SH - 1)), 0, 0)


def btn(down):
    u32.mouse_event(0x0002 if down else 0x0004, 0, 0, 0, 0)


def kb(vk, up=False):
    u32.keybd_event(vk, 0, 2 if up else 0, 0)


def drag(src, dst, hold=0.3, via=None, esc=False, ctrl=False, after_hover=None):
    """Arrastra de src a dst (coordenadas de pantalla). via: lista de (punto, segundos) donde quedarse por el camino."""
    time.sleep(0.65)  # que no cuente como doble clic con el clic anterior
    mv(*src); time.sleep(0.08)
    btn(True); time.sleep(0.08)
    x, y = src
    for i in range(1, 8):  # umbral de arrastre
        mv(x + i * 3, y + i); time.sleep(0.02)
    if ctrl:
        kb(0x11)
    pts = (via or []) + [(dst, hold)]
    cx, cy = x + 21, y + 7
    for (tx, ty), wait in pts:
        for i in range(1, 16):
            mv(cx + (tx - cx) * i / 15, cy + (ty - cy) * i / 15); time.sleep(0.015)
        cx, cy = tx, ty
        t0 = time.time(); j = 0
        while time.time() - t0 < wait:
            j ^= 1
            mv(tx + j, ty); time.sleep(0.05)
    if esc:
        kb(0x1B); time.sleep(0.03); kb(0x1B, True); time.sleep(0.1)
    global RELEASE
    RELEASE = time.time() * 1000
    btn(False)
    if ctrl:
        kb(0x11, True)
    time.sleep(0.2)


def click(p, ctrl=False):
    if ctrl:
        kb(0x11)
    mv(*p); time.sleep(0.05); btn(True); time.sleep(0.04); btn(False)
    if ctrl:
        kb(0x11, True)
    time.sleep(0.15)


def find_window(pid, title_part=None):
    found = []

    @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def cb(h, _):
        p = W.DWORD()
        u32.GetWindowThreadProcessId(h, ctypes.byref(p))
        if u32.IsWindowVisible(h) and (pid is None or p.value == pid):
            buf = ctypes.create_unicode_buffer(256)
            u32.GetWindowTextW(h, buf, 256)
            if title_part is None or title_part in buf.value:
                found.append((h, buf.value))
        return True
    u32.EnumWindows(cb, 0)
    return found


def front(h):
    u32.ShowWindow(h, 9)
    kb(0x12); kb(0x12, True)  # Alt: Windows deja cambiar el primer plano
    u32.SetForegroundWindow(h)
    time.sleep(0.3)


def client_origin(h):
    pt = W.POINT(0, 0)
    u32.ClientToScreen(h, ctypes.byref(pt))
    return pt.x, pt.y


async def main():
    run = Path(tempfile.mkdtemp(prefix="dnd-", dir=HERE))
    base = run / "base"
    for d in ("A", "B", "C"):
        (base / d).mkdir(parents=True)
    for i in range(1, 8):
        (base / f"f{i}.txt").write_text(str(i))
    out = run / "fuera"
    out.mkdir()
    home = run / "home"
    home.mkdir()
    (home / "settings.json").write_text(json.dumps({"player": {"muted": True}, "video": {"muted": True}}))
    env = dict(os.environ, NAVAJA_HOME=str(home), NAVAJA_PORT="47699",
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={CDP}")
    app = subprocess.Popen([sys.executable, "main.py"], cwd=NAV, env=env)
    explorer_h = None
    try:
        target = None
        for _ in range(100):
            try:
                ts = json.load(urllib.request.urlopen(f"http://127.0.0.1:{CDP}/json"))
                target = next(t for t in ts if t["type"] == "page" and "index.html" in t["url"])
                break
            except (OSError, StopIteration):
                await asyncio.sleep(0.2)
        hw = None
        for _ in range(50):
            ws_ = find_window(app.pid, "Navaja")
            if ws_:
                hw = ws_[0][0]; break
            await asyncio.sleep(0.2)
        u32.MoveWindow(hw, 40, 40, 1400, 900, True)
        await asyncio.sleep(1.0)
        async with websockets.connect(target["webSocketDebuggerUrl"], max_size=None) as ws:
            page = Page(ws)
            await page.send("Runtime.enable")
            front(hw)
            ox, oy = client_origin(hw)
            dpr = await page.js("devicePixelRatio")

            async def pt(sel_js):
                r = await page.js(f"(() => {{ const e = {sel_js}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; }})()")
                assert r, sel_js
                return (ox + r[0] * dpr, oy + r[1] * dpr)

            def row(name, col=".nm"):
                return f"[...document.querySelectorAll('.fx-row')].find(r => r.querySelector('.nm')?.textContent === {json.dumps(name)})?.querySelector({json.dumps(col)})"

            async def go_to(path):
                await page.key("5", "Digit5", 0x35, modifiers=2)
                await asyncio.sleep(0.4)
                await page.js("document.querySelector('.fx-list').focus()")
                await page.key("l", "KeyL", 0x4C, modifiers=2)
                await asyncio.sleep(0.15)
                await page.send("Input.insertText", text=str(path))
                await page.key("Enter", "Enter", 0x0D)
                await asyncio.sleep(0.8)

            async def healthy(label):
                t0 = time.perf_counter()
                s = await page.js("""(() => ({ drop: document.querySelectorAll('.drop, .spring').length, zone: !document.getElementById('dropzone').hidden,
                    fx: document.documentElement.dataset.fxdrag || '', crumbs: [...document.querySelectorAll('.crumb')].map(c => c.textContent).slice(-1)[0] }))()""")
                dt = time.perf_counter() - t0
                ok(not s["drop"] and not s["zone"] and not s["fx"] and dt < 0.5,
                   f"{label}: sin restos (resaltes {s['drop']}, capa {s['zone']}, arrastre activo {s['fx']!r}, JS {dt*1000:.0f} ms)")
                return s

            async def responds(label):
                # Un clic real en una fila tiene que seleccionarla: la ventana no está pillada.
                name = await page.js("[...document.querySelectorAll('.fx-row .nm')].map(e=>e.textContent).find(n=>n.endsWith('.txt'))")
                if not name:
                    return
                await asyncio.to_thread(click, await pt(row(name)))
                sel = await page.js("[...document.querySelectorAll('.fx-row.sel .nm')].map(e=>e.textContent)")
                ok(sel == [name], f"{label}: un clic después selecciona la fila ({sel})")

            await asyncio.sleep(1.5)
            # dos pestañas: base y base\B
            await go_to(base)
            await page.js("document.querySelector('.tadd')?.click()")
            await asyncio.sleep(0.5)
            await go_to(base / "B")
            await page.js("document.querySelectorAll('.fx-tab')[0].click()")
            await asyncio.sleep(0.6)
            ntabs = await page.js("document.querySelectorAll('.fx-tab').length")
            ok(ntabs == 2, f"dos pestañas abiertas ({ntabs})")

            await page.js("""(() => { window.__log = []; const t0 = 0;
              for (const ev of ['pointermove','pointerdown','dragstart','dragenter','dragover','dragleave','drop','dragend','pointerup','mouseup']) {
                window.addEventListener(ev, (e) => { const L = window.__log; const last = L[L.length-1];
                  const tag = ev + ':' + (e.target.className?.baseVal ?? e.target.className ?? '').toString().slice(0,20) + (e.defaultPrevented ? '!' : '') + (ev==='pointermove' ? ' b'+e.buttons : '');
                  if (last && last[1] === tag) last[2]++; else L.push([Date.now(), tag, 1]); }, true); }
              const orig = window.pywebview.api.fs_drag_out; window.pywebview.api.fs_drag_out = (...a) => { window.__log.push([Date.now(),'CALL fs_drag_out',1]);
                return orig(...a).then(r => { window.__log.push([Date.now(),'RET '+r,1]); return r; }); };
            })()""")
            if os.environ.get("ONLY8"):
                await go_to(base)
            if not os.environ.get("ONLY8"):
                # 1. archivo -> carpeta A (soltar sobre la fila)
                if os.environ.get("ONLY8"): lst = await pt("document.querySelector('.fx-list')")
                if not os.environ.get("NOSEL") and not os.environ.get("ONLY8"): await asyncio.to_thread(click, await pt(row("f1.txt")))
                await asyncio.to_thread(drag, await pt(row("f1.txt")), await pt(row("A")), 0.3)
                await asyncio.sleep(0.8)
                ok((base / "A" / "f1.txt").exists(), "1. f1 soltado sobre la carpeta A se mueve")
                await asyncio.sleep(1)
                L = await page.js("window.__log")
                drops = [l[0] for l in L if l[1].startswith('drop')]
                evs = [l for l in L if l[1].startswith('drag')]
                print(f"    RETRASO soltar->drop: {drops[-1] - RELEASE:.0f} ms" if drops else "    sin drop", "| eventos drag:", sum(l[2] for l in evs), "en", (evs[-1][0]-evs[0][0]) if evs else 0, "ms")
                print(await page.js("""(() => { const g = document.querySelector('.fx-row .grab'); const cs = getComputedStyle(g);
                   return { drag: g.getAttribute('draggable'), ud: cs.webkitUserDrag, us: cs.userSelect, body: getComputedStyle(document.body).webkitUserDrag,
                            styles: [...document.querySelectorAll('style')].map(x => x.textContent).filter(t => /drag|user-select/.test(t)).map(t => t.slice(0, 300)) }; })()"""))
                if os.environ.get("ONLY1"): raise SystemExit
                await healthy("1"); await responds("1")

                # 2. dos seleccionados, cogidos desde la columna de fecha -> pestaña 2 (muelle) -> soltar en la lista
                await asyncio.to_thread(click, await pt(row("f2.txt")))
                await asyncio.to_thread(click, await pt(row("f3.txt")), True)
                src = await pt(row("f3.txt", ".c-date") if False else f"[...document.querySelectorAll('.fx-row')].find(r => r.querySelector('.nm')?.textContent === 'f3.txt')?.querySelector('.c-date')")
                tab2 = await pt("document.querySelectorAll('.fx-tab')[1]")
                lst = await pt("document.querySelector('.fx-list')")
                await asyncio.to_thread(drag, src, lst, 0.4, [(tab2, 0.9)])
                await asyncio.sleep(0.8)
                ok((base / "B" / "f2.txt").exists() and (base / "B" / "f3.txt").exists(), "2. dos archivos desde la columna fecha, muelle en la pestaña y soltar en la lista: van a B")
                s = await healthy("2")
                await page.js("window.__log.push([0,'---- tras caso 2',1])")
                await asyncio.sleep(2.5)
                for l in (await page.js("window.__log"))[-45:]: print("   ", l)
                if os.environ.get("ONLY2"): raise SystemExit
                ok(s["crumbs"] == "B", f"2. la pestaña de B quedó delante ({s['crumbs']})")
                await page.js("document.querySelectorAll('.fx-tab')[0].click()")
                await asyncio.sleep(0.6)

                # 3. muelle sobre la carpeta C -> entra -> soltar en la lista
                await asyncio.to_thread(click, await pt(row("f4.txt")))
                src = await pt(row("f4.txt")); c = await pt(row("C"))
                await asyncio.to_thread(drag, src, lst, 0.4, [(c, 1.4)])
                await asyncio.sleep(0.8)
                ok((base / "C" / "f4.txt").exists(), "3. muelle sobre la carpeta C, entrar y soltar: va a C")
                s = await healthy("3")
                ok(s["crumbs"] == "C", f"3. se quedó dentro de C ({s['crumbs']})")
                await responds("3")
                await go_to(base)

                # 4. Esc a mitad: no se mueve nada
                await asyncio.to_thread(click, await pt(row("f5.txt")))
                await asyncio.to_thread(drag, await pt(row("f5.txt")), await pt(row("A")), 0.3, None, True)
                await asyncio.sleep(0.8)
                ok((base / "f5.txt").exists() and not (base / "A" / "f5.txt").exists(), "4. Esc a mitad cancela")
                await healthy("4"); await responds("4")

                # 5. soltar en la barra lateral vacía y en la misma carpeta: nada cambia, nada se copia
                await asyncio.to_thread(click, await pt(row("f5.txt")))
                side = await pt("document.querySelector('.fx-side, .fx-places, aside')")
                await asyncio.to_thread(drag, await pt(row("f5.txt")), (side[0], side[1] + 300 * dpr), 0.3)
                await asyncio.to_thread(drag, await pt(row("f5.txt")), (lst[0], lst[1] + 200 * dpr), 0.3)
                await asyncio.sleep(1.0)
                names = sorted(p.name for p in base.iterdir())
                ok(names == ["A", "B", "C", "f5.txt", "f6.txt", "f7.txt"], f"5. soltar en vacío o en la misma carpeta no hace nada ({names})")
                await healthy("5"); await responds("5")

                # 6. sacar al Explorador
                before = {h for h, _ in find_window(None)}
                subprocess.Popen(["explorer.exe", str(out)])
                for _ in range(40):
                    await asyncio.sleep(0.25)
                    new = [(h, t) for h, t in find_window(None, "fuera") if h not in before]
                    if new:
                        explorer_h = new[0][0]; break
                if explorer_h:
                    u32.MoveWindow(explorer_h, 1460, 80, 700, 600, True)
                    await asyncio.sleep(1.0)
                    front(hw)
                    await asyncio.to_thread(click, await pt(row("f6.txt")))
                    await asyncio.to_thread(drag, await pt(row("f6.txt")), (1460 + 350, 80 + 350), 0.6)
                    await asyncio.sleep(1.5)
                    ok((out / "f6.txt").exists(), f"6. arrastrar al Explorador lo deja allí (movido: {not (base / 'f6.txt').exists()})")
                    front(hw)
                    await healthy("6"); await responds("6")
                else:
                    ok(False, "6. no se abrió el Explorador")

                # 7. ida y vuelta rápida diez veces entre pestañas (lo que más se usa): sin quedarse pillada
                for i in range(6):  # ida y vuelta: del que esté delante a la otra pestaña
                    name = await page.js("[...document.querySelectorAll('.fx-row .nm')].map(e=>e.textContent).find(n=>n.endsWith('.txt'))")
                    if not name:
                        ok(False, f"7.{i}: no queda ningún .txt delante"); break
                    await asyncio.to_thread(click, await pt(row(name)))
                    cur_i = await page.js("[...document.querySelectorAll('.fx-tab')].findIndex(t => t.classList.contains('on') || t.getAttribute('aria-selected') === 'true')")
                    other = await pt(f"document.querySelectorAll('.fx-tab')[{1 if cur_i == 0 else 0}]")
                    await asyncio.to_thread(drag, await pt(row(name)), lst, 0.3, [(other, 0.7)])
                    await asyncio.sleep(0.5)
                    s7 = await healthy(f"7.{i} ({name})")
            # 8. desde otra app (ventanita con arrastre de Windows) a la carpeta abierta: se copia
            await page.js("document.querySelectorAll('.fx-tab')[0].click()")
            await asyncio.sleep(0.5)
            ext = run / "externo.txt"; ext.write_text("x")
            src_app = subprocess.Popen([sys.executable, str(Path(__file__).with_name("arrastre_origen.py")), str(ext)])
            sh = None
            for _ in range(60):
                await asyncio.sleep(0.25)
                w = find_window(src_app.pid, "origen-arrastre")
                if w: sh = w[0][0]; break
            if sh:
                u32.MoveWindow(sh, 1460, 650, 360, 260, True)
                await asyncio.sleep(0.5)
                front(sh)
                rc = W.RECT(); u32.GetWindowRect(sh, ctypes.byref(rc))
                await asyncio.to_thread(drag, ((rc.left + rc.right) // 2, (rc.top + rc.bottom) // 2 + 20), lst, 0.5)
                await asyncio.sleep(1.5)
                ok((base / "externo.txt").exists(), "8. soltar un archivo de otra app en la carpeta abierta lo copia")
                L = await page.js("window.__log")
                print("   ult. eventos:", [l[1] + 'x' + str(l[2]) for l in L if not l[1].startswith('pointermove')][-14:])
                print("   toast:", await page.js("[...document.querySelectorAll('.toast, [class*=toast]')].map(t=>t.textContent).join(' | ')"))
                front(hw)
                await healthy("8")
                u32.PostMessageW(sh, 0x0010, 0, 0)
            else:
                ok(False, "8. no se abrió la ventanita de origen")
            src_app.kill()
            b_has = sorted(p.name for p in (base / "B").iterdir())
            print("B:", b_has, " base:", sorted(p.name for p in base.iterdir()))
            errs = await page.js("window.__errs || []")
    finally:
        if explorer_h:
            u32.PostMessageW(explorer_h, 0x0010, 0, 0)
        for h, _ in find_window(app.pid):
            u32.PostMessageW(h, 0x0010, 0, 0)
        try:
            app.wait(10)
        except subprocess.TimeoutExpired:
            app.kill()
    print("\nFALLOS:", len(FAILS))
    for f in FAILS:
        print(" -", f)


if __name__ == "__main__":
    asyncio.run(main())
