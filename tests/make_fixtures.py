"""Genera muestras pequeñas locales; informa de formatos sin generador disponible."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from navaja import tools
from navaja.jobs import NO_WINDOW
from navaja.registry import KINDS

FIXTURES = ROOT / 'tests' / 'fixtures'


def main() -> None:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    import pymupdf as fitz
    import pandas as pd
    import trimesh
    from PIL import Image, ImageDraw

    failures = {}

    def attempt(path, action):
        try:
            action()
            if not path.is_file() or not path.stat().st_size:
                raise ValueError('No se creó contenido')
            print(f'OK {path.relative_to(FIXTURES)}')
        except Exception as e:
            if path.exists():
                try:
                    path.unlink()
                except OSError:
                    pass
            failures[str(path)] = str(e)
            print(f'SALTO {path.name}: {e}')

    def command(cmd):
        result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', creationflags=NO_WINDOW, timeout=60)
        if result.returncode:
            raise RuntimeError(result.stderr[-700:])

    for kind in KINDS:
        (FIXTURES / kind).mkdir(parents=True, exist_ok=True)
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
    except ImportError:
        pass
    img = Image.new('RGB', (320, 200), '#e8a45a')
    draw = ImageDraw.Draw(img)
    draw.rectangle((30, 30, 200, 140), fill='#305f86')
    formats = {'jpg': 'JPEG', 'jpeg': 'JPEG', 'jfif': 'JPEG', 'tif': 'TIFF', 'heic': 'HEIF', 'heif': 'HEIF'}
    for ext in KINDS['image']['exts']:
        out = FIXTURES / 'image' / f'color.{ext}'
        if ext == 'svg':
            attempt(out, lambda: out.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#305f86"/><circle cx="160" cy="100" r="70" fill="#e8a45a"/></svg>', encoding='utf-8'))
        else:
            attempt(out, lambda: img.save(out, format=formats.get(ext, ext.upper())))
    out = FIXTURES / 'image' / 'transparencia.png'
    alpha = Image.new('RGBA', (240, 180))
    ImageDraw.Draw(alpha).ellipse((20, 20, 220, 160), fill=(40, 120, 200, 140))
    attempt(out, lambda: alpha.save(out))
    out = FIXTURES / 'image' / 'orientacion6.jpg'
    exif = Image.Exif()
    exif[274] = 6
    attempt(out, lambda: img.save(out, exif=exif))

    ffmpeg = tools.find('ffmpeg')
    audio_args = {'alac': ['-c:a', 'alac', '-f', 'ipod'], 'opus': ['-c:a', 'libopus'], 'aac': ['-c:a', 'aac'], 'wma': ['-c:a', 'wmav2']}
    video_args = {'webm': ['-c:v', 'libvpx-vp9'], 'wmv': ['-c:v', 'wmv2'], 'flv': ['-c:v', 'flv'], 'mpg': ['-c:v', 'mpeg2video'], 'mpeg': ['-c:v', 'mpeg2video'], '3gp': ['-c:v', 'mpeg4'], 'mts': ['-c:v', 'libx264', '-f', 'mpegts']}
    for kind in ['audio', 'video']:
        for ext in KINDS[kind]['exts']:
            out = FIXTURES / kind / f'muestra.{ext}'
            def generate_media():
                if not ffmpeg:
                    raise RuntimeError('FFmpeg no instalado')
                source = 'sine=frequency=440:sample_rate=44100' if kind == 'audio' else 'testsrc2=size=160x120:rate=15'
                args = audio_args.get(ext, []) if kind == 'audio' else video_args.get(ext, ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
                inputs = ['-f', 'lavfi', '-i', source]
                if kind == 'video':
                    audio_codec = {'webm': 'libopus', 'wmv': 'wmav2', 'flv': 'libmp3lame', 'mpg': 'mp2', 'mpeg': 'mp2'}.get(ext, 'aac')
                    inputs += ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
                               '-map', '0:v:0', '-map', '1:a:0', '-c:a', audio_codec]
                command([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', *inputs, '-t', '2', *args, str(out)])
            attempt(out, generate_media)

    out = FIXTURES / 'pdf' / 'tres_paginas.pdf'
    def pdf():
        with fitz.open() as doc:
            for i in range(3):
                page = doc.new_page()
                page.insert_text((60, 80), f'Pagina {i + 1} - Navaja')
            doc.save(out)
    attempt(out, pdf)
    docs = FIXTURES / 'document'
    shutil.copyfile(FIXTURES / 'image' / 'color.png', docs / 'ilustracion.png')
    md = docs / 'muestra.md'
    md.write_text('# Prueba de conversión\n\nTexto con tildes: canción, árbol y ñ.\n\n| Nombre | Valor |\n| --- | --- |\n| Café | 12 |\n\n![Figura](ilustracion.png)\n', encoding='utf-8')
    pandoc = tools.find('pandoc')
    for ext in KINDS['document']['exts']:
        out = docs / f'muestra.{ext}'
        if ext == 'md':
            continue
        def document():
            if ext in {'markdown', 'txt'}:
                shutil.copyfile(md, out)
            elif ext == 'pptx':
                from pptx import Presentation
                deck = Presentation()
                slide = deck.slides.add_slide(deck.slide_layouts[1])
                slide.shapes.title.text = 'Prueba Navaja'
                slide.placeholders[1].text = 'Canción, árbol y trabajo local'
                deck.save(out)
            elif ext == 'doc':
                import pythoncom
                import win32com.client
                app = doc = None
                pythoncom.CoInitialize()
                try:
                    app = win32com.client.DispatchEx('Word.Application')
                    app.Visible = False
                    app.DisplayAlerts = 0
                    doc = app.Documents.Open(str((docs / 'muestra.docx').resolve()), ReadOnly=True, AddToRecentFiles=False)
                    doc.SaveAs2(str(out.resolve()), FileFormat=0)
                finally:
                    try:
                        if doc is not None:
                            doc.Close(SaveChanges=0)
                    finally:
                        try:
                            if app is not None:
                                app.Quit()
                        finally:
                            pythoncom.CoUninitialize()
            else:
                if not pandoc:
                    raise RuntimeError('Pandoc no instalado')
                writer = {'tex': 'latex', 'htm': 'html'}.get(ext, ext)
                command([pandoc, str(md), '--standalone', '-t', writer, '--resource-path', str(docs), '-o', str(out)])
        attempt(out, document)

    data = FIXTURES / 'data'
    table = pd.DataFrame({'Nombre': ['José', 'María'], 'Ciudad': ['Málaga', 'León'], 'Valor': [12.5, 23.0]})
    for ext in KINDS['data']['exts']:
        out = data / f'muestra.{ext}'
        def dataset():
            if ext in {'csv', 'tsv'}:
                table.to_csv(out, sep=';' if ext == 'csv' else '\t', index=False, encoding='utf-8-sig')
            elif ext in {'json', 'jsonl'}:
                table.to_json(out, orient='records', force_ascii=False, lines=ext == 'jsonl')
            elif ext == 'xml':
                table.to_xml(out, index=False, parser='etree')
            elif ext == 'xlsx':
                with pd.ExcelWriter(out, engine='openpyxl') as writer:
                    table.to_excel(writer, sheet_name='Personas', index=False)
                    table.iloc[:1].to_excel(writer, sheet_name='Resumen', index=False)
            elif ext == 'ods':
                table.to_excel(out, engine='odf', index=False)
            else:
                import xlwt
                book = xlwt.Workbook()
                sheet = book.add_sheet('Datos')
                for r, row in enumerate([list(table.columns), *table.values.tolist()]):
                    for c, value in enumerate(row):
                        sheet.write(r, c, value)
                book.save(str(out))
        attempt(out, dataset)

    for name, mesh in [('caja', trimesh.creation.box()), ('esfera', trimesh.creation.icosphere(subdivisions=2))]:
        for ext in KINDS['model3d']['exts']:
            out = FIXTURES / 'model3d' / f'{name}.{ext}'
            def model():
                if ext == 'gltf':
                    result = mesh.export(file_type='gltf', merge_buffers=True)
                    import base64
                    manifest_name = next(n for n in result if n.endswith('.gltf'))
                    manifest = json.loads(result[manifest_name])
                    for buffer in manifest.get('buffers', []):
                        buffer['uri'] = 'data:application/octet-stream;base64,' + base64.b64encode(result[buffer['uri']]).decode('ascii')
                    out.write_text(json.dumps(manifest), encoding='utf-8')
                else:
                    result = mesh.export(file_type=ext)
                    out.write_text(result, encoding='utf-8') if isinstance(result, str) else out.write_bytes(result)
            attempt(out, model)

    print('\nExtensiones sin muestra:')
    for kind, info in KINDS.items():
        for ext in info['exts']:
            if not list((FIXTURES / kind).glob(f'*.{ext}')):
                print(f'  {kind}: .{ext}')
    (FIXTURES / 'generation.json').write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
