"""Conversión de mallas y miniaturas isométricas sin OpenGL."""
from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from .. import tools
from ..i18n import _, language, msg
from ..jobs import Cancelled, JobContext, JobError
from ..registry import Option, describer, operation, thumbnailer

trimesh = tools.LazyModule("trimesh")  # se importa al usarlo: ver tools.LazyModule


def export_type(target: str, encoding: str) -> str:
    return "stl_ascii" if target == "stl" and encoding == "ascii" else target


def working_targets() -> list[str]:
    mesh = trimesh.creation.box()
    targets = []
    for target in ["stl", "obj", "ply", "glb", "off", "3mf"]:
        try:
            result = mesh.export(file_type=target)
            if isinstance(result, (bytes, str)) and len(result):
                targets.append(target)
        except Exception:
            pass
    return targets


# Formatos que trimesh sabe escribir. Antes se comprobaban exportando un cubo al cargar el
# motor, pero eso importaba trimesh (1,5 s) en cada arranque de Navaja. Si a un formato le
# falta una dependencia, el fallo sale al convertir; working_targets() sirve para comprobarlo.
TARGETS = ["stl", "obj", "ply", "glb", "off", "3mf"]


def load_mesh(path: Path):
    mesh = trimesh.load(str(path), force="mesh")
    if isinstance(mesh, trimesh.Scene):
        mesh = mesh.to_mesh()
    if not isinstance(mesh, trimesh.Trimesh) or not len(mesh.faces):
        raise ValueError(msg("El archivo no contiene caras de una malla"))
    if not np.isfinite(mesh.vertices).all():
        raise ValueError(msg("La malla contiene coordenadas no válidas"))
    return mesh


@operation("model3d.convert", "model3d", "Convertir", "Convierte y cambia la escala de mallas 3D.", targets=TARGETS,
           options=[Option("encoding", "Codificación", "choice", default="binary", choices=[("binary", "Binaria"), ("ascii", "Texto ASCII")], targets=["stl", "ply"]),
                    Option("scale", "Escala", "choice", default="1", choices=[("1", "Sin cambio"), ("0.001", "Milímetros a metros"), ("1000", "Metros a milímetros"), ("25.4", "Pulgadas a milímetros")])])
def convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    if target not in TARGETS:
        raise JobError(msg("El exportador de este formato no está disponible. Elige otro formato 3D."))
    ctx.progress(None, msg("Leyendo malla"))
    try:
        mesh = load_mesh(src)
        ctx.check_cancel()
        scale = float(opts.get("scale", 1))
        if not np.isfinite(scale) or scale <= 0:
            raise ValueError(msg("La escala debe ser positiva y finita"))
        mesh.apply_scale(scale)
        if target == "obj" and getattr(mesh.visual, "kind", None) == "texture":
            # El OBJ con texturas escribe además material.mtl y sus imágenes con nombres fijos.
            folder = ctx.output_dir(src, f"{src.stem} (OBJ)")
            mesh.export(str(folder / f"{src.stem}.obj"), file_type="obj")
            return [folder]
        out = ctx.output_path(src, target)
        ctx.progress(0.5, msg("Exportando malla"))
        kwargs = {"encoding": "ascii" if opts.get("encoding") == "ascii" else "binary_little_endian"} if target == "ply" else {}
        mesh.export(str(out), file_type=export_type(target, opts.get("encoding", "binary")), **kwargs)
        return [out]
    except Cancelled:
        raise
    except Exception as e:
        raise JobError(msg("No se pudo convertir la malla. Comprueba el archivo y sus dependencias. {e}", e=e)) from e


@describer("model3d")
def describe(path: Path) -> dict:
    try:
        mesh = load_mesh(path)
        english = language() == "en"
        counts = [f"{count:,}" for count in (len(mesh.vertices), len(mesh.faces))]
        vertices, faces = counts if english else [count.replace(",", ".") for count in counts]
        dimensions = " × ".join(f"{v:.2f}" for v in mesh.extents)
        return {"Vértices": vertices, "Caras": faces, "Dimensiones": dimensions if english else dimensions.replace(".", ","),
                "Estanco": _("Sí") if mesh.is_watertight else _("No")}
    except Exception:
        return {}


@thumbnailer("model3d")
def thumbnail(path: Path, size: int) -> bytes | None:
    try:
        if size < 1:
            return None
        mesh = load_mesh(path)
        indices = np.linspace(0, len(mesh.faces) - 1, min(40000, len(mesh.faces)), dtype=int)
        triangles = mesh.triangles[indices] - mesh.bounds.mean(axis=0)
        # Base ortonormal: eje vertical de la malla hacia arriba en la imagen.
        view = np.array([[1 / np.sqrt(2), -1 / np.sqrt(6), 1 / np.sqrt(3)],
                         [-1 / np.sqrt(2), -1 / np.sqrt(6), 1 / np.sqrt(3)],
                         [0, 2 / np.sqrt(6), 1 / np.sqrt(3)]])
        projected = triangles @ view
        xy = projected[:, :, :2].copy()
        xy[:, :, 1] *= -1
        low, high = xy.min(axis=(0, 1)), xy.max(axis=(0, 1))
        factor = size * 3 * 0.86 / max(float((high - low).max()), 1e-12)
        xy = (xy - (high + low) / 2) * factor + size * 3 / 2
        light = np.array([0.4, -0.5, 0.8])
        light /= np.linalg.norm(light)
        intensity = np.clip(mesh.face_normals[indices] @ light, 0, 1) * 0.8 + 0.2
        dark, pale = np.array([58, 59, 62]), np.array([217, 217, 214])
        colors = (dark + intensity[:, None] * (pale - dark)).astype(int)
        img = Image.new("RGBA", (size * 3, size * 3))
        draw = ImageDraw.Draw(img)
        for i in np.argsort(projected[:, :, 2].mean(axis=1)):
            draw.polygon([tuple(p) for p in xy[i]], fill=tuple(colors[i]) + (255,))
        img = img.resize((size, size), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "PNG")
        return buf.getvalue()
    except Exception:
        return None
