"""Catálogo de operaciones: qué se puede hacer con cada tipo de archivo.

Cada motor (navaja/engines/*.py) registra sus operaciones con el decorador
@operation y, si quiere, un descriptor (@describer) que devuelve metadatos y
miniatura de un archivo de su tipo. La interfaz solo conoce este catálogo.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Literal

from .i18n import _

# Familias de archivo. El color es el código de tuberías (DIN 2403) que usa la interfaz.
KINDS: dict[str, dict[str, Any]] = {
    "video": {
        "label": "Vídeo",
        "exts": ["mp4", "mov", "mkv", "avi", "webm", "m4v", "wmv", "flv", "mpg", "mpeg", "3gp", "ts", "mts"],
    },
    "audio": {
        "label": "Audio",
        "exts": ["mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "wma", "aiff", "aif", "alac"],
    },
    "image": {
        "label": "Imagen",
        "exts": ["jpg", "jpeg", "jfif", "png", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff", "gif", "ico", "svg", "psd", "tga"],
    },
    "pdf": {"label": "PDF", "exts": ["pdf"]},
    "document": {
        "label": "Documento",
        "exts": ["docx", "doc", "odt", "rtf", "md", "markdown", "html", "htm", "txt", "epub", "pptx", "tex"],
    },
    "data": {"label": "Datos", "exts": ["csv", "tsv", "xlsx", "xls", "ods", "json", "jsonl", "xml"]},
    "model3d": {"label": "3D", "exts": ["stl", "obj", "ply", "glb", "gltf", "off", "3mf", "dae"]},
}
# Familia especial para enlaces (descargas): no tiene extensiones.
URL_KIND = "url"

EXT_TO_KIND: dict[str, str] = {ext: kind for kind, info in KINDS.items() for ext in info["exts"]}


def ext_of(path: str | Path) -> str:
    return Path(path).suffix.lower().lstrip(".")


def kind_of(path: str | Path) -> str | None:
    return EXT_TO_KIND.get(ext_of(path))


OptionType = Literal["choice", "int", "float", "bool", "text", "pages", "folder"]


@dataclass
class Option:
    """Un ajuste que la interfaz pinta como control."""

    id: str
    label: str
    type: OptionType
    default: Any = None
    choices: list[tuple[str, str]] | None = None  # (valor, etiqueta)
    min: float | None = None
    max: float | None = None
    step: float | None = None
    unit: str = ""
    help: str = ""
    # Solo se muestra si el formato de salida está en esta lista (None = siempre).
    targets: list[str] | None = None


RunFn = Callable[..., list[Path]]


@dataclass
class Operation:
    id: str  # "image.convert"
    kind: str  # familia de entrada
    label: str  # "Convertir"
    description: str
    run: RunFn = field(repr=False)
    targets: list[str] = field(default_factory=list)  # formatos de salida; vacío si no se elige
    options: list[Option] = field(default_factory=list)
    # "each": un trabajo por archivo, run(ctx, src: Path, target, opts)
    # "all": un solo trabajo con todos, run(ctx, srcs: list[Path], target, opts)
    batch: Literal["each", "all"] = "each"
    accepts: list[str] | None = None  # extensiones admitidas si no son todas las de la familia
    # Formatos de salida que solo tienen sentido para ciertas entradas: {"target": ["ext", ...]}
    target_accepts: dict[str, list[str]] = field(default_factory=dict)
    internet: bool = False
    hidden: bool = False  # solo la usa una vista concreta (p. ej. el editor de PDF)

    def to_dict(self) -> dict[str, Any]:
        d = {k: v for k, v in asdict(self).items() if k != "run"}
        return translate_operation(d)

    def check_target(self, target: str | None, inputs: list[str]) -> str | None:
        """El formato de salida tiene que ser uno de los declarados (y admitido para esas entradas). Sin formatos
        declarados no se usa ninguno. Si no, ValueError: un «x\\..\\..\\a.bat» acabaría como nombre de archivo."""
        if not self.targets:
            return None
        if target not in self.targets:
            raise ValueError(_("Ese formato de salida no existe para esta operación."))
        only = self.target_accepts.get(target)
        if only is not None and any(ext_of(p) not in only for p in inputs):
            raise ValueError(_("No se puede pasar ese tipo de archivo a {value}.", value=target.upper()))
        return target

    def clean_opts(self, sent: dict[str, Any]) -> dict[str, Any]:
        """Opciones que llegan de fuera (el móvil): solo las declaradas, con su tipo y dentro de sus límites. Las de
        tipo carpeta nunca (escribirían donde quisieran). ValueError con un texto para el usuario si algo no vale."""
        out: dict[str, Any] = {}
        for o in self.options:
            if o.type == "folder":
                continue
            v = sent.get(o.id, o.default)
            if o.type == "bool":
                v = v if isinstance(v, bool) else str(v).strip().lower() in ("1", "true", "on", "si", "sí")
            elif o.type in ("int", "float"):
                try:
                    num = float(v)
                except (TypeError, ValueError):
                    raise ValueError(_("«{label}» tiene que ser un número.", label=_(o.label))) from None
                if not math.isfinite(num):
                    raise ValueError(_("«{label}» tiene que ser un número.", label=_(o.label)))
                lo = o.min if o.min is not None else -1e6
                hi = o.max if o.max is not None else 1e6
                num = min(max(num, lo), hi)
                v = int(round(num)) if o.type == "int" else num
            elif o.type == "choice":
                match = next((c[0] for c in o.choices or [] if str(c[0]) == str(v)), None)
                if match is None:
                    raise ValueError(_("Ese valor no vale para «{label}».", label=_(o.label)))
                v = match
            else:  # text, pages
                v = "" if v is None else str(v)
                if len(v) > 200 or any(ord(c) < 32 for c in v):
                    raise ValueError(_("«{label}» es demasiado largo o tiene caracteres no válidos.", label=_(o.label)))
            out[o.id] = v
        return out

    def accepts_path(self, path: str | Path) -> bool:
        ext = ext_of(path)
        if self.accepts is not None:
            return ext in self.accepts
        return EXT_TO_KIND.get(ext) == self.kind


def translate_operation(d: dict[str, Any], translate: Callable[[str], str] = _) -> dict[str, Any]:
    d["label"] = translate(d["label"])
    d["description"] = translate(d["description"])
    for option in d["options"]:
        for key in ("label", "help", "unit"):
            option[key] = translate(option.get(key, ""))
        if option.get("choices"):
            option["choices"] = [(value, translate(label)) for value, label in option["choices"]]
    return d


REGISTRY: dict[str, Operation] = {}
DESCRIBERS: dict[str, Callable[[Path], dict[str, Any]]] = {}
THUMBNAILERS: dict[str, Callable[[Path, int], bytes | None]] = {}


def operation(
    id: str,
    kind: str,
    label: str,
    description: str = "",
    targets: list[str] | None = None,
    options: list[Option] | None = None,
    batch: Literal["each", "all"] = "each",
    accepts: list[str] | None = None,
    target_accepts: dict[str, list[str]] | None = None,
    internet: bool = False,
    hidden: bool = False,
) -> Callable[[RunFn], RunFn]:
    def deco(fn: RunFn) -> RunFn:
        REGISTRY[id] = Operation(
            id=id,
            kind=kind,
            label=label,
            description=description,
            run=fn,
            targets=list(targets or []),
            options=list(options or []),
            batch=batch,
            accepts=accepts,
            target_accepts=dict(target_accepts or {}),
            internet=internet,
            hidden=hidden,
        )
        return fn

    return deco


def describer(kind: str):
    """Registra la función que devuelve metadatos legibles de un archivo: {"Resolución": "1920 × 1080", ...}."""

    def deco(fn):
        DESCRIBERS[kind] = fn
        return fn

    return deco


def thumbnailer(kind: str):
    """Registra la función que devuelve una miniatura PNG/JPEG (bytes) de lado máximo `size`."""

    def deco(fn):
        THUMBNAILERS[kind] = fn
        return fn

    return deco


def operations_for(kind: str) -> list[Operation]:
    return [op for op in REGISTRY.values() if op.kind == kind]


def catalog() -> dict[str, Any]:
    """Todo lo que la interfaz necesita para pintar operaciones y opciones."""
    return {
        "kinds": {k: {"label": _(v["label"]), "exts": v["exts"]} for k, v in KINDS.items()},
        "operations": [op.to_dict() for op in REGISTRY.values()],
    }
