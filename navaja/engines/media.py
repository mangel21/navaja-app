"""Vídeo y audio con FFmpeg. Usa la GPU (NVENC, QSV o AMF) si la hay."""
from __future__ import annotations

import functools
import json
import subprocess
from pathlib import Path

from .. import tools
from ..i18n import msg
from ..jobs import NO_WINDOW, JobContext, JobError, size_change
from ..registry import Option, describer, operation, thumbnailer

VIDEO_TARGETS = ["mp4", "mov", "mkv", "webm", "avi", "gif"]
AUDIO_TARGETS = ["mp3", "m4a", "wav", "flac", "ogg", "opus"]
H264_TARGETS = ["mp4", "mov", "mkv"]

QUALITY = {"alta": 18, "equilibrada": 23, "ligera": 28}
QUALITY_CHOICES = [("alta", "Alta"), ("equilibrada", "Equilibrada"), ("ligera", "Ligera")]
HEIGHT_CHOICES = [("0", "Original"), ("2160", "2160p"), ("1440", "1440p"), ("1080", "1080p"), ("720", "720p"), ("480", "480p")]
BITRATE_CHOICES = [("320", "320 kbps"), ("256", "256 kbps"), ("192", "192 kbps"), ("128", "128 kbps")]


# Información del archivo ---------------------------------------------------------
@functools.lru_cache(maxsize=256)
def _probe_cached(path: str, mtime: float) -> dict:
    cmd = [tools.require("ffprobe"), "-v", "error", "-protocol_whitelist", "file", "-print_format", "json", "-show_format",
           "-show_streams", path]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=NO_WINDOW,
                             timeout=60)
    except subprocess.TimeoutExpired as e:
        raise JobError(msg("FFmpeg tarda demasiado en leer este archivo (¿está en la red o solo en la nube?).")) from e
    if out.returncode != 0:
        raise JobError(msg("FFmpeg no reconoce este archivo como vídeo o audio."))
    return json.loads(out.stdout or "{}")


def probe(path: Path) -> dict:
    return _probe_cached(str(path), path.stat().st_mtime)


def duration_of(info: dict) -> float:
    try:
        return float(info.get("format", {}).get("duration") or 0)
    except ValueError:
        return 0.0


def stream(info: dict, kind: str) -> dict | None:
    return next((s for s in info.get("streams", []) if s.get("codec_type") == kind and not s.get("disposition", {}).get("attached_pic")), None)


def audio_streams(info: dict) -> list[dict]:
    """Descarta pistas desconocidas y el APAC de Apple, que FFmpeg identifica pero no decodifica.

    Estos MOV también incluyen una pista AAC estéreo. No basta con elegir a:0:
    la pista desconocida puede estar antes de la compatible.
    """
    tracks = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    usable = [s for s in tracks if s.get("codec_name") not in (None, "", "none", "unknown", "apple_apac")]
    if tracks and not usable:
        raise JobError(msg("FFmpeg no puede decodificar las pistas de audio de este archivo. No se ha convertido para evitar perder el sonido."))
    return usable


def audio_mapping(info: dict, first: bool = False) -> list[str]:
    tracks = audio_streams(info)
    if first:
        tracks = tracks[:1]
    return [arg for s in tracks for arg in ("-map", f"0:{s['index']}")] if tracks else ["-an"]


def fmt_time(seconds: float) -> str:
    seconds = int(round(seconds))
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def parse_time(text: str | None) -> float | None:
    """'90', '1:30', '00:01:30.5' -> segundos."""
    if text is None or str(text).strip() == "":
        return None
    parts = str(text).strip().replace(",", ".").split(":")
    try:
        value = 0.0
        for part in parts:
            value = value * 60 + float(part)
        return value
    except ValueError:
        raise JobError(msg("No entiendo el tiempo «{text}». Usa segundos (90) o minutos:segundos (1:30).", text=text)) from None


# GPU ---------------------------------------------------------------------------
@functools.cache
def gpu_encoder() -> str | None:
    """Primer codificador H.264 por hardware que funciona de verdad en este equipo."""
    ffmpeg = tools.find("ffmpeg")
    if not ffmpeg:
        return None
    for enc in ("h264_nvenc", "h264_qsv", "h264_amf"):
        cmd = [ffmpeg, "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x144:d=0.2", "-c:v", enc, "-f", "null", "-"]
        try:
            if subprocess.run(cmd, capture_output=True, timeout=15, creationflags=NO_WINDOW).returncode == 0:
                return enc
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


def h264_args(crf: int, use_gpu: bool) -> list[str]:
    enc = gpu_encoder() if use_gpu else None
    if enc == "h264_nvenc":
        return ["-c:v", enc, "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", str(crf + 1), "-b:v", "0", "-pix_fmt", "yuv420p"]
    if enc == "h264_qsv":
        return ["-c:v", enc, "-global_quality", str(crf + 2), "-pix_fmt", "nv12"]
    if enc == "h264_amf":
        return ["-c:v", enc, "-quality", "quality", "-rc", "cqp", "-qp_i", str(crf), "-qp_p", str(crf + 2), "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "medium", "-crf", str(crf), "-pix_fmt", "yuv420p"]


def audio_args(target: str, kbps: int) -> list[str]:
    return {
        "mp3": ["-c:a", "libmp3lame", "-b:a", f"{kbps}k"],
        "m4a": ["-c:a", "aac", "-b:a", f"{min(kbps, 320)}k"],
        "wav": ["-c:a", "pcm_s16le"],
        "flac": ["-c:a", "flac", "-compression_level", "5"],
        "ogg": ["-c:a", "libvorbis", "-q:a", "6" if kbps >= 192 else "4"],
        "opus": ["-c:a", "libopus", "-b:a", f"{min(kbps, 256)}k"],
    }[target]


def scale_filter(height: int, info: dict) -> list[str]:
    v = stream(info, "video")
    if not height or not v:
        return []
    src_h = int(v.get("height") or 0)
    if src_h and src_h <= height:
        return []
    return [f"scale=-2:{height}:flags=lanczos"]


# Ejecución con progreso -----------------------------------------------------------
def run_ffmpeg(ctx: JobContext, args: list[str], total: float, label: str) -> None:
    """Lanza ffmpeg con -progress y traduce out_time a fracción completada."""
    # Cada entrada solo por el protocolo file: un vídeo que en realidad es una lista de reproducción no puede tirar
    # de concat:, subfile: ni de la red.
    safe: list[str] = []
    for a in args:
        if a == "-i":
            safe += ["-protocol_whitelist", "file"]
        safe.append(a)
    cmd = [tools.require("ffmpeg"), "-hide_banner", "-v", "error", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", *safe]
    speed = ""

    def on_line(line: str) -> None:
        nonlocal speed
        key, _, value = line.partition("=")
        if key == "speed" and value.strip() not in ("N/A", ""):
            speed = value.strip()
        elif key in ("out_time_us", "out_time_ms") and value.isdigit() and total > 0:
            done = int(value) / 1_000_000
            progress = msg("{label} · {done} de {total}{speed}", label=msg(label),
                           done=fmt_time(done), total=fmt_time(total), speed=f" · {speed}" if speed else "")
            ctx.progress(min(done / total, 0.999), progress)

    ctx.progress(0.0 if total else None, msg(label))
    code, tail = ctx.run_process(cmd, on_line=on_line, stream="stdout")
    if code != 0:
        detail = tail.strip().splitlines()[-1] if tail.strip() else msg("código {code}", code=code)
        raise JobError(msg("FFmpeg ha fallado: {detail}", detail=detail))


def _encode(ctx: JobContext, src: Path, out: Path, target: str, opts: dict, info: dict, extra_vf: list[str] | None = None,
            start: float | None = None, end: float | None = None) -> None:
    total = duration_of(info)
    pre: list[str] = []
    if start:
        pre += ["-ss", f"{start:.3f}"]
    post: list[str] = []
    if end is not None:
        post += ["-t", f"{max(0.0, end - (start or 0)):.3f}"]
        total = max(0.0, end - (start or 0))
    elif start:
        total = max(0.0, total - start)

    has_video = stream(info, "video") is not None
    has_audio = stream(info, "audio") is not None
    kbps = int(opts.get("audio_kbps", 192) or 192)

    if target in AUDIO_TARGETS:
        if not has_audio:
            raise JobError(msg("Este archivo no tiene pista de audio."))
        args = [*pre, "-i", str(src), *post, "-vn", *audio_mapping(info, first=True), *audio_args(target, kbps), "-map_metadata", "0", str(out)]
        run_ffmpeg(ctx, args, total, "Extrayendo audio" if has_video else "Convirtiendo")
        return

    if not has_video:
        raise JobError(msg("Este archivo no tiene pista de vídeo."))

    if target == "gif":
        fps = int(opts.get("gif_fps", 15))
        width = int(opts.get("gif_width", 640))
        vf = f"fps={fps},scale='min({width},iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a"
        args = [*pre, "-i", str(src), *post, "-filter_complex", vf, "-loop", "0", str(out)]
        run_ffmpeg(ctx, args, total, "Creando GIF")
        return

    vf = [*(extra_vf or []), *scale_filter(int(opts.get("height", 0) or 0), info)]
    crf = QUALITY.get(opts.get("quality", "equilibrada"), 23)
    if opts.get("mode") == "copy" and target in H264_TARGETS and not vf:
        args = [*pre, "-i", str(src), *post, "-map", "0:v:0", *audio_mapping(info), "-c", "copy"]
        if target in ("mp4", "mov"):
            args += ["-movflags", "+faststart"]
            v = stream(info, "video") or {}
            if v.get("codec_name") == "hevc":
                args += ["-tag:v", "hvc1"]  # para que Windows y el iPhone lo reconozcan como HEVC
        run_ffmpeg(ctx, [*args, str(out)], total, "Copiando flujos")
        return

    if target == "webm":
        vcodec = ["-c:v", "libvpx-vp9", "-crf", str(crf + 10), "-b:v", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1"]
        acodec = ["-c:a", "libopus", "-b:a", "128k"]
    elif target == "avi":
        vcodec = ["-c:v", "mpeg4", "-q:v", "3"]
        acodec = ["-c:a", "libmp3lame", "-b:a", "192k"]
    else:
        vcodec = h264_args(crf, bool(opts.get("gpu", True)))
        acodec = ["-c:a", "aac", "-b:a", f"{kbps}k"]
    if opts.get("mute"):
        acodec = ["-an"]

    amap = ["-an"] if opts.get("mute") else audio_mapping(info)
    args = [*pre, "-i", str(src), *post, "-map", "0:v:0", *amap, *vcodec, *acodec]
    if vf:
        args += ["-vf", ",".join(vf)]
    if target in ("mp4", "mov"):
        args += ["-movflags", "+faststart"]
    args += ["-map_metadata", "0", str(out)]
    accelerated = opts.get("gpu", True) and gpu_encoder() and target in H264_TARGETS
    run_ffmpeg(ctx, args, total, "Codificando con GPU" if accelerated else "Codificando")


VIDEO_OPTIONS = [
    Option("mode", "Modo", "choice", default="auto",
           choices=[("auto", "Automático"), ("encode", "Recodificar"), ("copy", "Copiar flujos")],
           help="Automático conserva el original si ya tiene el formato elegido y no necesita reducirse. Recodificar permite cambiar el códec o la calidad y puede aumentar el tamaño. Copiar flujos mantiene el códec original.",
           targets=H264_TARGETS),
    Option("quality", "Calidad", "choice", default="alta", choices=QUALITY_CHOICES, targets=["mp4", "mov", "mkv", "webm"]),
    Option("height", "Resolución máxima", "choice", default="0", choices=HEIGHT_CHOICES, targets=["mp4", "mov", "mkv", "webm", "avi"]),
    Option("gpu", "Usar la GPU", "bool", default=True, help="Mucho más rápido. Desactívalo si el resultado da problemas.", targets=H264_TARGETS),
    Option("audio_kbps", "Calidad de audio", "choice", default="320", choices=BITRATE_CHOICES, targets=["mp3", "m4a", "opus", "ogg"]),
    Option("gif_fps", "Fotogramas por segundo", "int", default=15, min=5, max=30, step=1, targets=["gif"]),
    Option("gif_width", "Ancho máximo", "int", default=640, min=160, max=1920, step=40, unit="px", targets=["gif"]),
]


@operation(
    id="video.convert",
    kind="video",
    label="Convertir",
    description="Cambia de formato o extrae el audio. MP4 con H.264 es lo más compatible.",
    targets=VIDEO_TARGETS + AUDIO_TARGETS,
    options=VIDEO_OPTIONS,
)
def video_convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    info = probe(src)
    if (target in H264_TARGETS and src.suffix.lower() == f".{target}"
            and opts.get("mode", "auto") == "auto" and not opts.get("mute")
            and not scale_filter(int(opts.get("height", 0) or 0), info)):
        ctx.progress(1.0, msg("Ya está en {value} · Sin cambios", value=target.upper()))
        return []
    out = ctx.output_path(src, target)
    _encode(ctx, src, out, target, opts, info)
    return [out]


@operation(
    id="video.compress",
    kind="video",
    label="Comprimir",
    description="Reduce el peso del vídeo para enviarlo o subirlo. Sale en MP4.",
    options=[
        Option("level", "Compresión", "choice", default="media",
               choices=[("suave", "Suave"), ("media", "Media"), ("fuerte", "Fuerte")]),
        Option("height", "Resolución máxima", "choice", default="1080", choices=HEIGHT_CHOICES),
        Option("gpu", "Usar la GPU", "bool", default=False, help="La CPU comprime mejor a igual calidad; la GPU es más rápida."),
    ],
)
def video_compress(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    info = probe(src)
    crf = {"suave": 23, "media": 27, "fuerte": 31}.get(opts.get("level", "media"), 27)
    out = ctx.output_path(src, "mp4", suffix=" (comprimido)")
    vf = scale_filter(int(opts.get("height", 0) or 0), info)
    args = ["-i", str(src), "-map", "0:v:0", *audio_mapping(info), *h264_args(crf, bool(opts.get("gpu"))),
            "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"]
    if vf:
        args += ["-vf", ",".join(vf)]
    run_ffmpeg(ctx, [*args, str(out)], duration_of(info), "Comprimiendo")
    before, after = src.stat().st_size, out.stat().st_size
    ctx.progress(1.0, size_change(before, after))
    return [out]


TRIM_OPTIONS = [
    Option("start", "Desde", "text", default="0:00", help="Segundos o minutos:segundos"),
    Option("end", "Hasta", "text", default="", help="Vacío = hasta el final"),
    Option("exact", "Corte exacto", "bool", default=False, help="Recodifica para cortar en el fotograma exacto. Sin marcar es instantáneo."),
]


def _trim(ctx: JobContext, src: Path, opts: dict) -> list[Path]:
    info = probe(src)
    start = parse_time(opts.get("start")) or 0.0
    end = parse_time(opts.get("end"))
    total = duration_of(info)
    if end is not None and end <= start:
        raise JobError(msg("El final del recorte tiene que ser posterior al inicio."))
    if total and start >= total:
        raise JobError(msg("El archivo dura {value}: el inicio se sale.", value=fmt_time(total)))
    ext = src.suffix.lower().lstrip(".")
    ext = {"alac": "m4a", "aif": "aiff", "mts": "ts"}.get(ext, ext)  # extensiones que FFmpeg no usa como contenedor
    if opts.get("exact"):
        fallback = "mp4" if stream(info, "video") else "m4a"
        target = ext if ext in VIDEO_TARGETS + AUDIO_TARGETS else fallback
        out = ctx.output_path(src, target, suffix=" (recorte)")
        _encode(ctx, src, out, target, {"quality": "alta", "gpu": True}, info, start=start, end=end)
    else:
        args = ["-ss", f"{start:.3f}", "-i", str(src)]
        if end is not None:
            args += ["-t", f"{end - start:.3f}"]
        out = ctx.output_path(src, ext, suffix=" (recorte)")
        args += ["-map", "0", "-c", "copy", "-avoid_negative_ts", "make_zero", str(out)]
        run_ffmpeg(ctx, args, (end or total) - start, "Recortando")
    return [out]


@operation(id="video.trim", kind="video", label="Recortar", description="Guarda solo un tramo del vídeo.", options=TRIM_OPTIONS)
def video_trim(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    return _trim(ctx, src, opts)


@operation(id="video.mute", kind="video", label="Quitar audio", description="Copia el vídeo sin la pista de sonido. Instantáneo.")
def video_mute(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    info = probe(src)
    out = ctx.output_path(src, src.suffix.lstrip("."), suffix=" (sin audio)")
    run_ffmpeg(ctx, ["-i", str(src), "-map", "0:v", "-c", "copy", "-an", str(out)], duration_of(info), "Quitando audio")
    return [out]


@operation(
    id="audio.convert",
    kind="audio",
    label="Convertir",
    description="Cambia el formato del audio conservando las etiquetas.",
    targets=AUDIO_TARGETS,
    options=[Option("audio_kbps", "Calidad", "choice", default="320", choices=BITRATE_CHOICES, targets=["mp3", "m4a", "opus", "ogg"])],
)
def audio_convert(ctx: JobContext, src: Path, target: str, opts: dict) -> list[Path]:
    info = probe(src)
    out = ctx.output_path(src, target)
    _encode(ctx, src, out, target, opts, info)
    return [out]


@operation(id="audio.trim", kind="audio", label="Recortar", description="Guarda solo un tramo del audio.", options=TRIM_OPTIONS)
def audio_trim(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    return _trim(ctx, src, opts)


@operation(
    id="audio.normalize",
    kind="audio",
    label="Normalizar volumen",
    description="Iguala el volumen percibido a −14 LUFS (lo que usan Spotify y YouTube).",
)
def audio_normalize(ctx: JobContext, src: Path, target: str | None, opts: dict) -> list[Path]:
    info = probe(src)
    ext = src.suffix.lower().lstrip(".")
    target = ext if ext in AUDIO_TARGETS else "m4a"
    out = ctx.output_path(src, target, suffix=" (normalizado)")
    args = ["-i", str(src), *audio_mapping(info, first=True), "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", *audio_args(target, 320), "-map_metadata", "0", str(out)]
    run_ffmpeg(ctx, args, duration_of(info), "Normalizando")
    return [out]


# Descripción y miniaturas --------------------------------------------------------
def _describe(path: Path) -> dict:
    info = probe(path)
    out: dict[str, str] = {}
    dur = duration_of(info)
    if dur:
        out["Duración"] = fmt_time(dur)
    v = stream(info, "video")
    if v:
        out["Resolución"] = f"{v.get('width')} × {v.get('height')}"
        rate = v.get("avg_frame_rate") or v.get("r_frame_rate") or "0/1"
        num, _, den = rate.partition("/")
        if den and float(den or 0):
            out["Fotogramas"] = f"{float(num) / float(den):.3g} fps"
        out["Vídeo"] = (v.get("codec_name") or "").upper()
    a = stream(info, "audio")
    if a:
        bits = a.get("bit_rate") or info.get("format", {}).get("bit_rate")
        desc = (a.get("codec_name") or "").upper()
        if bits and not v:
            desc += f" · {int(bits) // 1000} kbps"
        out["Audio"] = desc
    return out


describer("video")(_describe)
describer("audio")(_describe)


def _grab(cmd: list[str]) -> bytes | None:
    out = subprocess.run(cmd, capture_output=True, timeout=20, creationflags=NO_WINDOW)
    return out.stdout if out.returncode == 0 and out.stdout else None


@thumbnailer("video")
def video_thumbnail(path: Path, size: int) -> bytes | None:
    info = probe(path)
    at = min(duration_of(info) * 0.1, 3.0)
    tail = ["-frames:v", "1", "-vf", f"scale='min({size},iw)':-2", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "4", "pipe:1"]
    ffmpeg = tools.require("ffmpeg")
    # En MPEG-TS el salto con -ss a veces no devuelve ningún fotograma: entonces, el primero.
    return _grab([ffmpeg, "-v", "error", "-ss", f"{at:.2f}", "-i", str(path), *tail]) or _grab([ffmpeg, "-v", "error", "-i", str(path), *tail])


@thumbnailer("audio")
def audio_thumbnail(path: Path, size: int) -> bytes | None:
    """Carátula si la tiene; si no, la forma de onda en blanco."""
    info = probe(path)
    ffmpeg = tools.require("ffmpeg")
    if any(s.get("disposition", {}).get("attached_pic") for s in info.get("streams", [])):
        cover = _grab([ffmpeg, "-v", "error", "-i", str(path), "-map", "0:v:0", "-frames:v", "1",
                       "-vf", f"scale={size}:-2", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"])
        if cover:
            return cover
    w, h = size, max(16, size // 2)
    return _grab([ffmpeg, "-v", "error", "-i", str(path), "-filter_complex",
                  f"aformat=channel_layouts=mono,showwavespic=s={w}x{h}:colors=#e8e8e6:scale=sqrt",
                  "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"])
