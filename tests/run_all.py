"""Banco de pruebas de operaciones reales, descriptores y miniaturas."""
from __future__ import annotations

import argparse
import io
import json
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from navaja.engines import FAILED, load_all
from navaja.jobs import Destination, Job, JobContext, JobError
from navaja.registry import DESCRIBERS, KINDS, REGISTRY, THUMBNAILERS, ext_of


def variants(op_id):
    if op_id == 'pdf.delete':
        return [('pages-2', {'pages': '2'})]
    if op_id == 'pdf.protect':
        return [('password', {'password': '1234'})]
    if op_id == 'pdf.unlock':
        return [('password', {'password': '1234'}), ('wrong-password', {'password': 'incorrecta'})]
    if op_id == 'pdf.split':
        return [('each', {'mode': 'each'}), ('ranges', {'mode': 'ranges', 'ranges': '1; 2-3'}), ('every', {'mode': 'every', 'every': 2})]
    if op_id == 'pdf.compose':
        pages = [{'src': 0, 'page': 0}, {'src': 1, 'page': 0, 'rotate': 90}]
        return [(mode, {'mode': mode, 'pages': pages}) for mode in ('single', 'each', 'images')]
    if op_id in {'video.trim', 'audio.trim'}:
        return [('exact' if exact else 'copy', {'start': '0:00.5', 'end': '0:01.5', 'exact': exact}) for exact in (False, True)]
    return [('default', {})]


def validate_outputs(result, inputs):
    if not result:
        raise AssertionError('No se devolvieron salidas')
    originals = {p.resolve() for p in inputs}
    for path in map(Path, result):
        if path.resolve() in originals:
            raise AssertionError('Se devolvió el original como resultado')
        valid = path.is_file() and path.stat().st_size > 0
        if path.is_dir():
            valid = any(p.is_file() and p.stat().st_size > 0 for p in path.rglob('*'))
        if not valid:
            raise AssertionError(f'Salida inexistente o vacía: {path}')


def main() -> int:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', default='', help='Prefijo de operación, por ejemplo document')
    parser.add_argument('--fast', action='store_true', help='Una muestra por familia')
    args = parser.parse_args()
    load_all()
    for engine, error in FAILED.items():
        print(f'MOTOR NO CARGADO · {engine} · {error}')
    fixtures, output = ROOT / 'tests' / 'fixtures', ROOT / 'tests' / 'out'
    output.mkdir(parents=True, exist_ok=True)
    rows = []

    def check(label, entry, target, action):
        start = time.monotonic()
        error = ''
        try:
            action()
        except Exception as e:
            error = f'{type(e).__name__}: {e}'
        office = bool(error and label.startswith('document.convert') and any(text in error for text in ('No se pudo convertir con Word.', 'No se pudo convertir con PowerPoint.', 'instala Microsoft Word o LibreOffice')))
        row = {'status': 'REQUIERE OFFICE' if office else ('FALLO' if error else 'OK'), 'operation': label, 'input': entry, 'target': target, 'seconds': round(time.monotonic() - start, 3), 'error': error}
        rows.append(row)
        print(f"{row['status']:5} · {label} · {entry} → {target} · {row['seconds']:.2f} s" + (f' · {error}' if error else ''), flush=True)

    samples = {kind: sorted(p for p in (fixtures / kind).glob('*') if p.is_file() and not p.name.startswith(('~$', '.')) and ext_of(p) in info['exts']) for kind, info in KINDS.items()}
    for op in list(REGISTRY.values()):
        if not op.id.startswith(args.only):
            continue
        if op.internet:
            print(f'SALTO · {op.id} · requiere red (banco local)')
            continue
        accepted = [p for paths in samples.values() for p in paths if op.accepts_path(p)]
        for target in op.targets or [None]:
            paths = [p for p in accepted if target not in op.target_accepts or ext_of(p) in op.target_accepts[target]]
            if args.fast:
                paths = paths[:1]
            if not paths:
                print(f'SALTO · {op.id} → {target or "original"} · sin muestras compatibles')
                continue
            groups = [[p, next((q for q in accepted if q != p and (target not in op.target_accepts or ext_of(q) in op.target_accepts[target])), p)] for p in paths] if op.batch == 'all' else [[p] for p in paths]
            if op.id == 'pdf.compose':
                groups = [[pdf, image] for pdf in samples['pdf'] for image in samples['image'] if op.accepts_path(image)]
                if args.fast:
                    groups = groups[:1]
            for group in groups:
                for variant, overrides in variants(op.id):
                    def run():
                        dest = output / op.id / (target or 'original') / variant
                        opts = {option.id: option.default for option in op.options} | overrides
                        inputs = list(group)
                        # La conversión al mismo contenedor es deliberada en este
                        # banco; el modo automático sin cambios se prueba aparte.
                        if op.id == 'video.convert' and target == ext_of(inputs[0]):
                            opts['mode'] = 'encode'
                        job = Job(str(len(rows)), op.id, [str(p) for p in inputs], target, opts, op.label)
                        ctx = JobContext(job, Destination('folder', str(dest)), lambda job: None, threading.Event())
                        if op.id == 'pdf.unlock':
                            protect = REGISTRY['pdf.protect']
                            protect_opts = {option.id: option.default for option in protect.options} | {'password': '1234'}
                            setup_job = Job(job.id + '-protect', protect.id, job.inputs, None, protect_opts, protect.label)
                            setup_ctx = JobContext(setup_job, Destination('folder', str(dest / 'protected')), lambda job: None, threading.Event())
                            protected = protect.run(setup_ctx, inputs[0], None, protect_opts)
                            validate_outputs(protected, inputs)
                            inputs = [Path(protected[0])]
                            job.inputs = [str(inputs[0])]
                            import pymupdf as fitz
                            with fitz.open(inputs[0]) as doc:
                                if not doc.needs_pass:
                                    raise AssertionError('La copia de prueba no está protegida')
                        if op.id == 'pdf.unlock' and variant == 'wrong-password':
                            try:
                                op.run(ctx, inputs[0], target, opts)
                            except JobError:
                                return
                            raise AssertionError('Una contraseña incorrecta debe producir JobError')
                        result = op.run(ctx, inputs if op.batch == 'all' else inputs[0], target, opts)
                        validate_outputs(result, inputs)
                        if op.id == 'pdf.unlock':
                            with fitz.open(result[0]) as doc:
                                if doc.needs_pass or doc.is_encrypted:
                                    raise AssertionError('La salida sigue cifrada')
                    label = op.id if variant == 'default' else f'{op.id}[{variant}]'
                    check(label, ' + '.join(p.name for p in group), target or 'original', run)

    for kind, paths in samples.items():
        if args.only and not any(op.kind == kind and op.id.startswith(args.only) for op in REGISTRY.values()):
            continue
        for path in paths[:1] if args.fast else paths:
            if kind in DESCRIBERS:
                def describe():
                    result = DESCRIBERS[kind](path)
                    if not isinstance(result, dict):
                        raise AssertionError('El descriptor no devuelve un diccionario')
                    if not all(isinstance(k, str) and isinstance(v, str) for k, v in result.items()):
                        raise AssertionError('El descriptor debe devolver claves y valores str')
                check(f'{kind}.describe', path.name, 'metadatos', describe)
            if kind in THUMBNAILERS:
                def thumbnail():
                    from PIL import Image
                    result = THUMBNAILERS[kind](path, 160)
                    if not result:
                        raise AssertionError('No se generó miniatura')
                    with Image.open(io.BytesIO(result)) as image:
                        image.load()
                        if max(image.size) > 160:
                            raise AssertionError('La miniatura supera 160 px')
                check(f'{kind}.thumbnail', path.name, '160 px', thumbnail)
    ok = sum(r['status'] == 'OK' for r in rows)
    failed = sum(r['status'] == 'FALLO' for r in rows)
    office = sum(r['status'] == 'REQUIERE OFFICE' for r in rows)
    print(f'\nRESUMEN: {ok} OK / {failed} FALLO / {office} requieren Office · {len(FAILED)} motores no cargados')
    report = output / f'report_{args.only or "all"}{"_fast" if args.fast else ""}.json'
    report.write_text(json.dumps({'ok': ok, 'failed': failed, 'requires_office': office, 'engines_failed': FAILED, 'results': rows}, ensure_ascii=False, indent=2), encoding='utf-8')
    relevant_failed = any(not args.only or name.startswith(args.only) for name in FAILED)
    return int(bool(failed or relevant_failed))


if __name__ == '__main__':
    raise SystemExit(main())
