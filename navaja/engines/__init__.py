"""Motores de conversión. Cada módulo registra sus operaciones al importarse."""
from __future__ import annotations

import importlib
import traceback

ENGINES = ["image", "media", "pdf", "document", "data", "model3d"]

# Motores que no se han podido cargar (falta una dependencia, etc.) y por qué.
FAILED: dict[str, str] = {}


def load_all() -> None:
    for name in ENGINES:
        try:
            importlib.import_module(f"{__name__}.{name}")
        except Exception as e:  # noqa: BLE001 - un motor roto no debe tumbar la app
            FAILED[name] = f"{type(e).__name__}: {e}"
            traceback.print_exc()
