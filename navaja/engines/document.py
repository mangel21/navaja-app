"""Documentos con Pandoc, Office y MarkItDown, sin servicios externos."""
from __future__ import annotations

import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from .. import tools
from ..i18n import msg
from ..jobs import Cancelled, JobContext, JobError
from ..registry import describer, operation

INPUTS = ["docx", "doc", "odt", "rtf", "md", "markdown", "html", "htm", "txt", "epub", "pptx", "tex"]
TARGETS = ["pdf", "docx", "odt", "md", "html", "txt", "epub", "rtf"]


def office_convert(ctx: JobContext, src: Path, out: Path, powerpoint: bool = False) -> None:
    app = doc = None
    initialized = False
    try:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        initialized = True
        ctx.check_cancel()
        app = win32com.client.DispatchEx("PowerPoint.Application" if powerpoint else "Word.Application")
        try:
            app.AutomationSecurity = 3  # msoAutomationSecurityForceDisable: las macros del documento no se ejecutan
        except Exception:  # noqa: BLE001 - versiones de Office sin la propiedad
            pass
        if powerpoint:
            doc = app.Presentations.Open(str(src.resolve()), ReadOnly=1, Untitled=0, WithWindow=0)
            doc.SaveAs(str(out.resolve()), 32)
        else:
            app.Visible = False
            app.DisplayAlerts = 0
            doc = app.Documents.Open(str(src.resolve()), ReadOnly=True, AddToRecentFiles=False)
            doc.SaveAs2(str(out.resolve()), FileFormat=17 if out.suffix == ".pdf" else 16)
        ctx.check_cancel()
    except Cancelled:
        raise
    except Exception as e:
        name = "PowerPoint" if powerpoint else "Word"
        raise JobError(msg("No se pudo convertir con {name}. Comprueba que esté instalado y que el documento se abra sin avisos. Detalle: {e}", name=name, e=e)) from e
    finally:
        if doc is not None:
            try:
                doc.Close() if powerpoint else doc.Close(SaveChanges=0)
            except Exception:
                pass
        if app is not None:
            try:
                app.Quit()
            except Exception:
                pass
        if initialized:
            pythoncom.CoUninitialize()


def office_pdf(ctx: JobContext, src: Path, out: Path) -> None:
    if tools.word_available():
        office_convert(ctx, src, out)
        return
    soffice = tools.find("soffice")
    if not soffice:
        raise JobError(msg("Para crear este PDF instala Microsoft Word o LibreOffice."))
    with tempfile.TemporaryDirectory(prefix="navaja-office-") as folder:
        root = Path(folder)
        profile = (root / "profile").as_uri()
        code, detail = ctx.run_process([soffice, f"-env:UserInstallation={profile}", "--headless", "--convert-to", "pdf", "--outdir", folder, str(src.resolve())], stream="stdout")
        result = root / (src.stem + ".pdf")
        if code or not result.is_file():
            raise JobError(msg("LibreOffice no pudo crear el PDF. Comprueba el documento. {detail}", detail=detail))
        shutil.copyfile(result, out)


def pandoc_convert(ctx: JobContext, src: Path, out: Path) -> None:
    cmd = [tools.require("pandoc"), str(src.resolve()), "--standalone", "-o", str(out.resolve())]
    # Desde el móvil, --sandbox: Pandoc no lee más archivo que el de entrada (un \\input{} de LaTeX o una imagen
    # de Markdown con una ruta de fuera sacarían ese archivo al resultado). Por lo mismo, sin incrustar ni extraer.
    remote = bool(ctx.job.opts.get("_remote"))
    if remote:
        cmd.insert(1, "--sandbox")
    reader = {"md": "gfm", "markdown": "gfm", "txt": "markdown", "htm": "html", "tex": "latex"}.get(src.suffix[1:].lower())
    if reader:
        cmd += ["-f", reader]
    if out.suffix == ".md":
        cmd += ["-t", "gfm"]
        if src.suffix.lower() in {".docx", ".odt", ".epub", ".html", ".htm"} and not remote:
            cmd += ["--extract-media", str(out.with_name(out.stem + "_media").resolve())]
    elif out.suffix == ".txt":
        cmd += ["-t", "plain"]
    elif out.suffix == ".html" and not remote:
        cmd += ["--embed-resources"]
    code, detail = ctx.run_process(cmd, cwd=str(src.parent.resolve()))
    if code:
        raise JobError(msg("Pandoc no pudo convertir el documento. Comprueba el formato de entrada. {detail}", detail=detail))


def markdown_convert(src: Path, out: Path) -> None:
    try:
        from markitdown import MarkItDown

        result = MarkItDown(enable_plugins=False).convert(str(src))
        out.write_text(result.text_content, encoding="utf-8")
    except Exception as e:
        raise JobError(msg("No se pudo extraer el texto. Comprueba el documento y la instalación de MarkItDown. {e}", e=e)) from e


@operation("document.convert", "document", "Convertir", "Convierte documentos con las herramientas instaladas.",
           targets=TARGETS,
           target_accepts={t: [e for e in INPUTS if e != "pptx"] for t in TARGETS if t not in {"pdf", "md"}})
def convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    ext = src.suffix[1:].lower()
    if target not in TARGETS or (ext == "pptx" and target not in {"pdf", "md"}):
        raise JobError(msg("Esta combinación de formatos no está disponible. Elige otra salida."))
    ctx.progress(None, msg("Convirtiendo documento"))
    out = ctx.output_path(src, target)
    if ext == "pptx":
        office_convert(ctx, src, out, powerpoint=True) if target == "pdf" else markdown_convert(src, out)
    elif target == "pdf" and ext in {"docx", "doc", "odt", "rtf"}:
        office_pdf(ctx, src, out)
    elif ext == "doc" or (ext == "rtf" and target == "docx"):
        if target == "docx":
            office_convert(ctx, src, out)
        else:
            with tempfile.TemporaryDirectory(prefix="navaja-doc-") as folder:
                intermediate = Path(folder) / "document.docx"
                office_convert(ctx, src, intermediate)
                pandoc_convert(ctx, intermediate, out)
    elif target == "pdf":
        with tempfile.TemporaryDirectory(prefix="navaja-pdf-") as folder:
            intermediate = Path(folder) / "document.docx"
            pandoc_convert(ctx, src, intermediate)
            office_pdf(ctx, intermediate, out)
    else:
        try:
            pandoc_convert(ctx, src, out)
        except JobError:
            if target == "md" and ext in {"docx", "html", "htm", "epub"}:
                markdown_convert(src, out)
            else:
                raise
    ctx.check_cancel()
    if not out.is_file() or not out.stat().st_size:
        raise JobError(msg("La conversión no produjo contenido. Comprueba el documento original."))
    return [out]


@describer("document")
def describe(path: Path) -> dict:
    try:
        ext = path.suffix.lower()
        if ext in {".txt", ".md", ".markdown"}:
            text = path.read_text(encoding="utf-8-sig")
            return {"Palabras": str(len(text.split())), "Líneas": str(len(text.splitlines()))}
        if ext == ".pptx":
            with zipfile.ZipFile(path) as archive:
                return {"Diapositivas": str(sum(bool(re.fullmatch(r"ppt/slides/slide\d+\.xml", n)) for n in archive.namelist()))}
        if ext == ".docx":
            with zipfile.ZipFile(path) as archive:
                root = ElementTree.fromstring(archive.read("word/document.xml"))
            ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
            paragraphs = root.findall(".//w:p", ns)
            words = sum(len("".join(t.text or "" for t in p.findall(".//w:t", ns)).split()) for p in paragraphs)
            return {"Párrafos": str(len(paragraphs)), "Palabras": str(words)}
    except Exception:
        pass
    return {}
