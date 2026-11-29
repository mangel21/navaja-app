"""Tablas locales con pandas."""
from __future__ import annotations

import re
from pathlib import Path

from .. import tools
from ..i18n import msg
from ..jobs import Cancelled, JobContext, JobError
from ..registry import Option, describer, operation

pd = tools.LazyModule("pandas")  # se importa al usarlo: ver tools.LazyModule

EXCEL = {".xlsx", ".xls", ".ods"}
TARGETS = ["xlsx", "csv", "tsv", "json", "jsonl", "md", "html"]


def read_tables(path: Path, all_sheets: bool = True) -> dict[str, pd.DataFrame]:
    ext = path.suffix.lower()
    if ext in EXCEL:
        tables = pd.read_excel(path, sheet_name=None if all_sheets else 0)
        return tables if isinstance(tables, dict) else {"Hoja1": tables}
    if ext in {".csv", ".tsv"}:
        for encoding in ["utf-8", "utf-8-sig", "cp1252"]:
            try:
                table = pd.read_csv(path, sep="\t" if ext == ".tsv" else None, engine="python", encoding=encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError(msg("Codificación de texto desconocida"))
    elif ext in {".json", ".jsonl"}:
        table = pd.read_json(path, lines=ext == ".jsonl")
    elif ext == ".xml":
        table = pd.read_xml(path, parser="etree")
    else:
        raise ValueError(msg("Formato de tabla desconocido"))
    return {"Tabla": table}


def markdown_table(table: pd.DataFrame) -> str:
    try:
        return table.to_markdown(index=False)
    except ImportError:
        def cell(value):
            return str(value).replace("|", r"\|").replace("\r", "").replace("\n", "<br>")
        rows = ["| " + " | ".join(map(cell, table.columns)) + " |", "| " + " | ".join(["---"] * len(table.columns)) + " |"]
        rows.extend("| " + " | ".join(map(cell, row)) + " |" for row in table.itertuples(index=False, name=None))
        return "\n".join(rows) + "\n"


def write_table(table: pd.DataFrame, out: Path, target: str, opts: dict) -> None:
    if target == "xlsx":
        with pd.ExcelWriter(out, engine="openpyxl") as writer:
            table.to_excel(writer, index=False, sheet_name="Datos")
            sheet = writer.sheets["Datos"]
            sheet.freeze_panes = "A2"
            for column in sheet.columns:
                width = max(len(str(c.value)) if c.value is not None else 0 for c in column)
                sheet.column_dimensions[column[0].column_letter].width = min(60, max(10, width + 2))
    elif target in {"csv", "tsv"}:
        table.to_csv(out, index=False, sep="\t" if target == "tsv" else opts.get("delimiter", ";"), encoding=opts.get("encoding", "utf-8-sig"))
    elif target in {"json", "jsonl"}:
        table.to_json(out, orient="records", lines=target == "jsonl", force_ascii=False, date_format="iso")
    elif target == "md":
        out.write_text(markdown_table(table), encoding="utf-8")
    elif target == "html":
        out.write_text("<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><title>Datos</title><body>" + table.to_html(index=False) + "</body></html>", encoding="utf-8")


@operation("data.convert", "data", "Convertir", "Convierte tablas y hojas de cálculo.", targets=TARGETS,
           options=[Option("delimiter", "Separador CSV", "choice", default=";", choices=[(";", "Punto y coma (Excel)"), (",", "Coma")], targets=["csv"]),
                    Option("encoding", "Codificación CSV", "choice", default="utf-8-sig", choices=[("utf-8-sig", "UTF-8 para Excel"), ("utf-8", "UTF-8")], targets=["csv", "tsv"]),
                    Option("sheets", "Hojas de cálculo", "choice", default="todas", choices=[("todas", "Todas (un archivo por hoja)"), ("primera", "Primera")])])
def convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    if target not in TARGETS:
        raise JobError(msg("Formato de salida desconocido. Elige otro formato de tabla."))
    ctx.progress(None, msg("Leyendo tablas"))
    try:
        tables = read_tables(src, opts.get("sheets", "todas") == "todas")
        folder = ctx.output_dir(src, src.stem + "_hojas") if len(tables) > 1 else None
        outputs = []
        for i, (name, table) in enumerate(tables.items()):
            ctx.progress(i / len(tables), msg("Guardando {name}", name=name))
            safe = re.sub(r"""[<>:"/\\|?*\x00-\x1f]""", "_", str(name)).strip(" .") or "Hoja"
            out = folder / f"{i + 1:02d}_{safe[:100]}.{target}" if folder else ctx.output_path(src, target)
            write_table(table, out, target, opts)
            outputs.append(out)
        return outputs
    except (Cancelled, JobError):
        raise
    except ImportError as e:
        raise JobError(msg("Falta un lector de hojas de cálculo. Instala la dependencia indicada: {e}", e=e)) from e
    except Exception as e:
        raise JobError(msg("No se pudo convertir la tabla. Comprueba el formato y los encabezados. {e}", e=e)) from e


def _quick_counts(path: Path) -> dict | None:
    """Filas y columnas sin cargar la tabla: CSV contando saltos de línea (por bloques) y XLSX con openpyxl en
    modo lectura (las dimensiones de cada hoja). None si no se puede así."""
    ext = path.suffix.lower()
    if ext in {".csv", ".tsv"}:
        import csv

        with open(path, "rb") as f:
            head = f.readline()
            rows = 0
            while chunk := f.read(1 << 20):
                rows += chunk.count(b"\n")
        text = head.decode("utf-8", "replace")
        try:
            sep = "\t" if ext == ".tsv" else csv.Sniffer().sniff(text, ",;\t|").delimiter
        except csv.Error:
            sep = ","
        return {"Filas": f"{rows:,}".replace(",", "."), "Columnas": str(len(text.split(sep)))}
    if ext == ".xlsx":
        from openpyxl import load_workbook

        wb = load_workbook(path, read_only=True)
        try:
            ws = wb.worksheets[0]
            return {"Filas": f"{max(0, (ws.max_row or 1) - 1):,}".replace(",", "."), "Columnas": str(ws.max_column or 0),
                    "Hojas": str(len(wb.worksheets))}
        finally:
            wb.close()
    return None


@describer("data")
def describe(path: Path) -> dict:
    try:
        # Solo en la nube: leerlo lo descargaría entero. Y nada de cargar tablas grandes solo para describirlas.
        if getattr(path.stat(), "st_file_attributes", 0) & (0x400000 | 0x40000 | 0x1000):
            return {}
        quick = _quick_counts(path)
        if quick is not None:
            return quick
        if path.stat().st_size > 20 * 1024 * 1024:
            return {}
        tables = read_tables(path)
        first = next(iter(tables.values()))
        info = {"Filas": f"{len(first):,}".replace(",", "."), "Columnas": str(len(first.columns))}
        if path.suffix.lower() in EXCEL:
            info["Hojas"] = str(len(tables))
        return info
    except Exception:
        return {}
