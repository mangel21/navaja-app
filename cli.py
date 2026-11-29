"""Navaja sin ventana. Ejemplos:

    python cli.py convertir "C:/fotos/*.heic" -a jpg
    python cli.py op pdf.merge a.pdf b.pdf -o C:/salida
    python cli.py formatos video

Ayuda completa: python cli.py -h  ·  Detalle: navaja/cli.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from navaja.cli import main  # noqa: E402

sys.exit(main())
