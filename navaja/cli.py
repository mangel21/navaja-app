"""Navaja sin ventana: los mismos motores desde la línea de comandos.

    python cli.py formatos [familia|operación]
    python cli.py info ARCHIVO...
    python cli.py convertir ARCHIVO... -a jpg [-o CARPETA] [--opt calidad=80]
    python cli.py op OPERACIÓN ARCHIVO... [-a FORMATO] [-o CARPETA] [--opt clave=valor]

Los archivos admiten comodines (*.heic) y carpetas. Por defecto el resultado va junto
al original; nunca se sobrescribe nada (foto (1).jpg). Con --json la salida es JSON.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any

from .engines import FAILED, load_all
from .i18n import _, using_language
from .jobs import JobManager
from .registry import DESCRIBERS, KINDS, REGISTRY, URL_KIND, Operation, kind_of

TRUE = {"1", "true", "si", "sí", "yes", "y", "on"}
FALSE = {"0", "false", "no", "n", "off"}


def fail(msg: str) -> None:
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(2)


def native(path: str) -> str:
    """Rutas de Git Bash (/c/Users/...) a rutas de Windows (C:/Users/...)."""
    m = re.match(r"^/([a-zA-Z])(/|$)", path)
    return f"{m.group(1).upper()}:/{path[3:]}" if m and sys.platform == "win32" else path


def expand(items: list[str]) -> list[Path]:
    """Rutas, comodines y carpetas (recursivas) -> archivos, sin repetir y en orden."""
    out: list[Path] = []
    for item in map(native, items):
        matches = glob.glob(item, recursive=True) if any(c in item for c in "*?[") else [item]
        if not matches:
            fail(_("no hay archivos que coincidan con «{item}»", item=item))
        for m in matches:
            p = Path(m)
            if p.is_dir():
                out += sorted(f for f in p.rglob("*") if f.is_file() and not f.name.startswith(("~$", ".")))
            elif p.is_file():
                out.append(p)
            else:
                fail(_("no existe «{m}»", m=m))
    seen: set[Path] = set()
    out = [p.resolve() for p in out]
    return [p for p in out if not (p in seen or seen.add(p))]


def parse_opts(op: Operation, pairs: list[str]) -> dict[str, Any]:
    known = {o.id: o for o in op.options}
    opts: dict[str, Any] = {o.id: o.default for o in op.options}
    for pair in pairs:
        key, sep, value = pair.partition("=")
        if not sep:
            fail(_("--opt necesita clave=valor (recibido «{pair}»)", pair=pair))
        o = known.get(key)
        if o is None:
            valid = ", ".join(known) or _("ninguna")
            fail(_("{id} no tiene la opción «{key}». Opciones: {valid}", id=op.id, key=key, valid=valid))
        if value.startswith(("[", "{")):
            opts[key] = json.loads(value)
        elif o.type == "bool":
            if value.lower() not in TRUE | FALSE:
                fail(_("{key} es sí/no (recibido «{value}»)", key=key, value=value))
            opts[key] = value.lower() in TRUE
        elif o.type in ("int", "float"):
            opts[key] = (int if o.type == "int" else float)(value)
        elif o.type == "choice" and o.choices and value not in [c for c, _ in o.choices]:
            fail(_("{key} admite: {value2}", key=key, value2=', '.join(c for c, _ in o.choices)))
        else:
            opts[key] = value
    return opts


def destination(folder: str | None) -> dict[str, Any]:
    if folder:
        folder = native(folder)
        Path(folder).mkdir(parents=True, exist_ok=True)
        return {"mode": "folder", "folder": str(Path(folder).resolve())}
    return {"mode": "same"}


def run_jobs(batches: list[tuple[Operation, list[str], str | None, dict]], dest: dict, as_json: bool, workers: int | None) -> int:
    """Lanza los trabajos en la cola paralela y espera. Devuelve el código de salida."""
    lock = threading.Lock()
    results: dict[str, dict] = {}  # trabajos terminados, por id
    expected: set[str] = set()
    all_done = threading.Event()
    live = sys.stderr.isatty() and not as_json
    last_line = [0.0]

    def check() -> None:
        if expected and expected <= results.keys():
            all_done.set()

    def emit(event: str, job: dict) -> None:
        if event != "job":
            return
        with lock:
            if job["status"] in ("done", "error", "cancelled"):
                if job["id"] not in results:
                    results[job["id"]] = job
                    if not as_json:
                        report(job)
                check()
            elif live and job["status"] == "running" and time.monotonic() - last_line[0] > 1.5:
                last_line[0] = time.monotonic()
                pct = f"{job['progress'] * 100:.0f} %" if job["progress"] is not None else "…"
                print(f"  {pct:>5} {Path(job['inputs'][0]).name} {job['message']}", file=sys.stderr)

    if not any(inputs for _, inputs, _, _ in batches):
        fail(_("no hay archivos que procesar"))
    manager = JobManager(emit, workers=workers)
    t0 = time.monotonic()
    try:
        ids = [job["id"] for op, inputs, target, opts in batches for job in manager.submit(op.id, inputs, target, opts, dest)]
        with lock:
            expected.update(ids)
            check()
        while not all_done.wait(0.2):
            pass
    except KeyboardInterrupt:
        print(_("Cancelando…"), file=sys.stderr)
        for job_id in expected - results.keys():
            manager.cancel(job_id)
        all_done.wait(10)
    finally:
        manager.shutdown()

    jobs = [results[i] for i in sorted(results, key=lambda i: int(i[1:]))]
    ok = bool(jobs) and all(j["status"] == "done" for j in jobs)
    if as_json:
        print(json.dumps({"ok": ok, "seconds": round(time.monotonic() - t0, 2), "jobs": [
            {k: j[k] for k in ("op", "inputs", "target", "status", "outputs", "error", "message")} for j in jobs
        ]}, ensure_ascii=False, indent=2))
    else:
        good = sum(j["status"] == "done" for j in jobs)
        print(_("{good}/{value2} correctos en {value3:.1f} s", good=good, value2=len(jobs), value3=time.monotonic() - t0))
    return 0 if ok else 1


def report(job: dict) -> None:
    src = Path(job["inputs"][0]).name if len(job["inputs"]) == 1 else _("{count} archivos", count=len(job["inputs"]))
    took = (job["finished"] or 0) - (job["started"] or job["finished"] or 0)
    if job["status"] == "done":
        outs = ", ".join(job["outputs"]) or _("(sin salida)")
        extra = f"  [{job['message']}]" if job["message"] not in ("", _("Listo")) else ""
        print(f"OK     {src} -> {outs}  ({took:.1f} s){extra}")
    elif job["status"] == "error":
        print(f"ERROR  {src}: {job['error']}")
    else:
        print(_("CANCELADO  {src}", src=src))


# Órdenes --------------------------------------------------------------------------
def cmd_formatos(args) -> int:
    target = args.que
    ops = [op for op in REGISTRY.values() if not target or op.kind == target or op.id == target]
    if target and not ops:
        fail(_("no conozco «{target}». Familias: {value2}, url", target=target, value2=', '.join(KINDS)))
    if args.json:
        print(json.dumps([op.to_dict() for op in ops], ensure_ascii=False, indent=2))
        return 0
    for kind in [*KINDS, URL_KIND]:
        group = [op for op in ops if op.kind == kind]
        if not group:
            continue
        exts = " ".join(KINDS[kind]["exts"]) if kind in KINDS else _("enlaces https://")
        print(f"\n{kind}  ({exts})")
        for op in group:
            targets = f"  -> {' '.join(op.targets)}" if op.targets else ""
            print(f"  {op.id:18} {_(op.label)}{targets}{_("  [interna]") if op.hidden else ''}")
            if target:
                for o in op.options:
                    choices = f" [{'|'.join(c for c, _ in o.choices)}]" if o.choices else ""
                    print(f"      {o.id}={o.default!r}{choices}  {_(o.label)} ({o.type})")
    if FAILED:
        print(_("\nMotores sin cargar: ") + "; ".join(f"{k}: {v}" for k, v in FAILED.items()))
    if not target:
        print(_("\nDetalle de opciones: python cli.py formatos <familia u operación>"))
    return 0


def cmd_info(args) -> int:
    rows = []
    for p in expand(args.archivos):
        kind = kind_of(p)
        meta = {}
        if kind in DESCRIBERS:
            try:
                meta = {_(str(key)): value for key, value in DESCRIBERS[kind](p).items()}
            except Exception as e:  # noqa: BLE001
                meta = {"error": str(e)}
        rows.append({"path": str(p), "kind": kind, "size": p.stat().st_size, "meta": meta})
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    else:
        for r in rows:
            meta = " · ".join(f"{k}: {v}" for k, v in r["meta"].items())
            print(f"{Path(r['path']).name}  [{r['kind'] or _("no compatible")}, {r['size'] / 1e6:.2f} MB]  {meta}")
    return 0


def cmd_convertir(args) -> int:
    target = args.a.lower().lstrip(".")
    groups: dict[str, list[str]] = {}
    for p in expand(args.archivos):
        kind = kind_of(p)
        op = REGISTRY.get(f"{kind}.convert") if kind else None
        if op is None:
            fail(_("«{name}» no tiene un formato compatible", name=p.name))
        if target not in op.targets:
            fail(_("{kind} no se convierte a {target}. Posibles: {value3}", kind=kind, target=target, value3=' '.join(op.targets)))
        allowed = op.target_accepts.get(target)
        if allowed and p.suffix.lower().lstrip(".") not in allowed:
            fail(_("«{name}» no se puede pasar a {target}", name=p.name, target=target))
        groups.setdefault(op.id, []).append(str(p))
    batches = [(REGISTRY[op_id], files, target, parse_opts(REGISTRY[op_id], args.opt)) for op_id, files in groups.items()]
    return run_jobs(batches, destination(args.o), args.json, args.j)


def cmd_op(args) -> int:
    op = REGISTRY.get(args.operacion)
    if op is None:
        fail(_("no existe la operación «{operacion}». Lista: python cli.py formatos", operacion=args.operacion))
    target = args.a.lower().lstrip(".") if args.a else None
    if op.targets and not target:
        fail(_("{id} necesita -a FORMATO ({value2})", id=op.id, value2=' '.join(op.targets)))
    if target and target not in op.targets:
        fail(_("{id} admite: {value2}", id=op.id, value2=' '.join(op.targets) or _("ningún formato")))
    files = args.archivos if op.kind == URL_KIND else [str(p) for p in expand(args.archivos)]
    if op.kind != URL_KIND:
        bad = [Path(f).name for f in files if not op.accepts_path(f)]
        if bad:
            fail(_("{id} no admite: {value2}", id=op.id, value2=', '.join(bad)))
    return run_jobs([(op, files, target, parse_opts(op, args.opt))], destination(args.o), args.json, args.j)


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    early = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    early.add_argument("--lang")
    lang = early.parse_known_args(argv)[0].lang or os.environ.get("NAVAJA_LANG", "es")
    with using_language("en" if lang.lower() == "en" else "es"):
        return _main(argv)


def _main(argv: list[str] | None) -> int:
    parser = argparse.ArgumentParser(prog="navaja", description=_("Convierte archivos en local sin abrir la ventana."))
    parser.add_argument("--lang", choices=("es", "en"), help=_("idioma de salida (por defecto: es o NAVAJA_LANG)"))
    sub = parser.add_subparsers(dest="cmd", required=True)
    base = argparse.ArgumentParser(add_help=False)
    base.add_argument("--json", action="store_true", help=_("salida en JSON"))
    base.add_argument("--lang", choices=("es", "en"), default=argparse.SUPPRESS, help=argparse.SUPPRESS)

    p = sub.add_parser("formatos", parents=[base], help=_("qué entra, qué sale y con qué opciones"))
    p.add_argument("que", nargs="?", help=_("familia (image, video...) u operación (pdf.compress)"))
    p.set_defaults(fn=cmd_formatos)

    p = sub.add_parser("info", parents=[base], help=_("metadatos de archivos"))
    p.add_argument("archivos", nargs="+")
    p.set_defaults(fn=cmd_info)

    def common(p):
        p.add_argument("-o", metavar=_("CARPETA"), help=_("carpeta de salida (por defecto, junto al original)"))
        p.add_argument("--opt", action="append", default=[], metavar=_("CLAVE=VALOR"), help=_("opción de la operación (repetible)"))
        p.add_argument("-j", type=int, metavar="N", help=_("trabajos en paralelo"))

    p = sub.add_parser("convertir", parents=[base], help=_("cambia el formato; elige el motor según el tipo de archivo"))
    p.add_argument("archivos", nargs="+")
    p.add_argument("-a", required=True, metavar=_("FORMATO"), help=_("formato de salida: jpg, mp4, pdf, xlsx..."))
    common(p)
    p.set_defaults(fn=cmd_convertir)

    p = sub.add_parser("op", parents=[base], help=_("cualquier operación del catálogo (pdf.merge, video.compress...)"))
    p.add_argument("operacion")
    p.add_argument("archivos", nargs="+")
    p.add_argument("-a", metavar=_("FORMATO"))
    common(p)
    p.set_defaults(fn=cmd_op)

    args = parser.parse_args(argv)
    load_all()
    return args.fn(args)
