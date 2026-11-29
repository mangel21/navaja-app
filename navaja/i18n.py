"""Mensajes de Navaja y selección de idioma por cliente."""
from __future__ import annotations

import ctypes
import json
import locale
import re
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from functools import cache, wraps
from inspect import signature
from typing import Any

from .brand import ROOT

_LANG: ContextVar[str | None] = ContextVar("navaja_lang", default=None)


def language(default: str = "es") -> str:
    return _LANG.get() or default


@contextmanager
def using_language(lang: str):
    token = _LANG.set(lang)
    try:
        yield
    finally:
        _LANG.reset(token)


def in_language(choose):
    """El idioma dura lo que dura la llamada, también en servidores con varios hilos."""
    def decorate(fn):
        @wraps(fn)
        def localized(self, *args, **kwargs):
            with using_language(choose(self)):
                return fn(self, *args, **kwargs)
        # pywebview obtiene los argumentos públicos con getfullargspec().
        localized.__signature__ = signature(fn)
        return localized
    return decorate


@cache
def system_language() -> str:
    """En Windows cuenta el idioma de interfaz, que puede diferir del formato regional."""
    try:
        primary = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3ff
        return "es" if primary == 0x0a else "en"
    except (AttributeError, OSError):
        name = locale.getlocale()[0] or ""
        return "es" if name.lower().startswith("es") else "en"


def desktop_language(setting: str) -> str:
    return setting if setting in ("es", "en") else system_language()


def browser_language(header: str | None) -> str:
    """Usa el idioma principal del navegador. Sin cabecera se conserva el español de la API."""
    if not header:
        return "es"
    primary = re.split(r"[-;,]", header, maxsplit=1)[0].strip().lower()
    return "es" if primary == "es" else "en"


@cache
def _english() -> dict[str, str]:
    # PyInstaller ya incluye todo ui/, también en la distribución de la CLI.
    try:
        return json.loads((ROOT / "ui" / "i18n" / "python-en.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _(text: str, /, **values: Any) -> str:
    template = _english().get(text, text) if language() == "en" else text
    if not values:
        return template
    values = {name: render(value) for name, value in values.items()}
    return template.format(**values)


@dataclass(frozen=True)
class Message:
    text: str
    values: dict[str, Any]

    def __str__(self) -> str:
        return _(self.text, **self.values)


def msg(text: str, /, **values: Any) -> Message:
    """Conserva la plantilla y los argumentos hasta que alguien lee el mensaje."""
    # Los trabajos guardan el mensaje, no los tracebacks ni los objetos que estos retienen.
    for name, value in values.items():
        if isinstance(value, Exception):
            values[name] = value.args[0] if len(value.args) == 1 and isinstance(value.args[0], Message) else str(value)
    return Message(text, values)


def render(value: Any) -> Any:
    if isinstance(value, Message):
        return str(value)
    return value
