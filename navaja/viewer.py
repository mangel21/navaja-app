"""Abrir archivos dentro de Navaja: servidor local, forma de onda, carátulas y metadatos.

La interfaz reproduce con <audio> desde un servidor HTTP propio en 127.0.0.1. Admite
peticiones por rangos (saltar a cualquier punto sin leer el archivo entero), exige un
token aleatorio por sesión y solo sirve archivos registrados al abrirlos.

La forma de onda se calcula con FFmpeg (mono a 8 kHz, un pico cada 20 ms) y sale por
partes mientras se decodifica: la interfaz la dibuja según llega. Al terminar se guarda
en caché, así que la segunda vez aparece entera al instante.
"""
from __future__ import annotations

import ctypes
import functools
import hashlib
import json
import mimetypes
import re
import secrets
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import parse_qs, quote

from . import tools
from .jobs import NO_WINDOW, JobError
from .registry import THUMBNAILERS, kind_of
from .shellicon import ICON_EXT, icon_png

PEAKS_PER_SECOND = 50
_RATE = 8000  # Hz a los que FFmpeg baja el audio para medir picos
_WINDOW = _RATE // PEAKS_PER_SECOND  # muestras por pico
_BLOCK = _WINDOW * 2 * PEAKS_PER_SECOND // 2  # medio segundo de audio en bytes (s16)

OPENABLE = {"audio", "image", "pdf", "video"}  # familias que se abren dentro de Navaja
MAX_QUEUE = 2000
MIME = {
    "mp3": "audio/mpeg", "m4a": "audio/mp4", "aac": "audio/aac", "wav": "audio/wav", "flac": "audio/flac",
    "ogg": "audio/ogg", "opus": "audio/ogg", "weba": "audio/webm",
    "mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/mp4", "3gp": "video/mp4", "webm": "video/webm", "mkv": "video/x-matroska",
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "jfif": "image/jpeg", "png": "image/png", "webp": "image/webp",
    "pdf": "application/pdf", "avif": "image/avif", "gif": "image/gif", "bmp": "image/bmp", "ico": "image/x-icon", "svg": "image/svg+xml",
}
# Imágenes que WebView2 pinta sin ayuda; el resto (HEIC, TIFF, PSD, TGA) se convierte una vez.
NATIVE_IMAGE = {"jpg", "jpeg", "jfif", "png", "webp", "avif", "gif", "bmp", "ico", "svg"}
_view_locks: dict[str, threading.Lock] = {}
_DISCONNECT = (BrokenPipeError, ConnectionAbortedError, ConnectionResetError)


def _skip(path: Path) -> bool:
    return path.name.startswith(("~$", "."))


# Orden del Explorador ------------------------------------------------------------
def _logical_compare() -> Any:
    try:
        fn = ctypes.windll.shlwapi.StrCmpLogicalW
        fn.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]
        fn.restype = ctypes.c_int
        return functools.cmp_to_key(lambda a, b: fn(a.name, b.name))
    except (AttributeError, OSError):  # fuera de Windows: orden natural aproximado
        return lambda p: [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", p.name)]


_EXPLORER_ORDER = _logical_compare()


def siblings(path: Path) -> list[Path]:
    """Archivos de la misma familia en la carpeta, en el orden del Explorador (pista 2 antes que 10)."""
    kind = kind_of(path)
    try:
        found = [p for p in path.parent.iterdir() if kind_of(p) == kind and not _skip(p) and p.is_file()]
    except OSError:
        found = [path]
    found = sorted(found, key=_EXPLORER_ORDER)[:MAX_QUEUE]
    return found if path in found else [path, *found]


# Metadatos y carátula -------------------------------------------------------------
def _first(tags: Any, key: str) -> str:
    try:
        value = tags.get(key)
    except Exception:  # noqa: BLE001 - etiquetas mal formadas: se ignoran
        return ""
    if isinstance(value, list):
        value = value[0] if value else ""
    return str(value or "").strip()


def audio_meta(path: Path) -> dict[str, Any]:
    """Etiquetas y datos técnicos con mutagen (milisegundos). Si no puede, FFprobe."""
    out: dict[str, Any] = {"title": "", "artist": "", "album": "", "year": "", "track": "", "duration": 0.0,
                           "codec": path.suffix.lstrip(".").upper(), "bitrate": 0, "sample_rate": 0, "channels": 0,
                           "cover": cover(path) is not None}
    try:
        import mutagen

        f = mutagen.File(path, easy=True)
    except Exception:  # noqa: BLE001
        f = None
    if f is not None:
        info = f.info
        out["duration"] = float(getattr(info, "length", 0) or 0)
        out["bitrate"] = int(getattr(info, "bitrate", 0) or 0)
        out["sample_rate"] = int(getattr(info, "sample_rate", 0) or 0)
        out["channels"] = int(getattr(info, "channels", 0) or 0)
        codec = str(getattr(info, "codec", "") or "")
        if codec.startswith("mp4a"):
            out["codec"] = "AAC"
        elif codec:
            out["codec"] = codec.upper()
        tags = f.tags or {}
        out["title"] = _first(tags, "title")
        out["artist"] = _first(tags, "artist") or _first(tags, "albumartist")
        out["album"] = _first(tags, "album")
        out["year"] = _first(tags, "date")[:4]
        out["track"] = _first(tags, "tracknumber").split("/")[0]
        return out
    try:
        from .engines import media

        info = media.probe(path)
        stream = media.stream(info, "audio") or {}
        tags = {k.lower(): v for k, v in (info.get("format", {}).get("tags") or {}).items()}
        out.update({
            "duration": media.duration_of(info),
            "codec": (stream.get("codec_name") or out["codec"]).upper(),
            "bitrate": int(stream.get("bit_rate") or info.get("format", {}).get("bit_rate") or 0),
            "sample_rate": int(stream.get("sample_rate") or 0),
            "channels": int(stream.get("channels") or 0),
            "title": tags.get("title", ""), "artist": tags.get("artist", ""), "album": tags.get("album", ""),
        })
    except Exception:  # noqa: BLE001 - sin metadatos se reproduce igual
        pass
    return out


@functools.lru_cache(maxsize=48)
def _cover_cached(path: str, mtime: float) -> tuple[bytes, str] | None:
    import mutagen

    f = mutagen.File(path)
    if f is None:
        return None
    tags = f.tags
    pictures = list(getattr(f, "pictures", None) or [])  # FLAC
    if tags is not None:
        if hasattr(tags, "getall"):  # ID3 (MP3, AIFF, WAV)
            pictures += tags.getall("APIC")
        covr = tags.get("covr") if hasattr(tags, "get") else None  # MP4/M4A
        if covr:
            data = bytes(covr[0])
            return data, "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
        if hasattr(tags, "get") and tags.get("metadata_block_picture"):  # Ogg
            import base64

            from mutagen.flac import Picture

            pictures += [Picture(base64.b64decode(v)) for v in tags.get("metadata_block_picture")]
    if not pictures:
        return None
    front = next((p for p in pictures if getattr(p, "type", 0) == 3), pictures[0])
    return bytes(front.data), str(getattr(front, "mime", "") or "image/jpeg")


def cover(path: Path) -> tuple[bytes, str] | None:
    try:
        return _cover_cached(str(path), path.stat().st_mtime)
    except Exception:  # noqa: BLE001
        return None


# Forma de onda --------------------------------------------------------------------
def _peaks_file(cache: Path, path: Path) -> Path:
    st = path.stat()
    key = hashlib.sha1(f"{str(path).lower()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()
    return cache / "peaks" / f"{key}.u8"


def stream_peaks(path: Path, cache: Path) -> Iterator[bytes]:
    """Picos en bytes (0-255, uno cada 20 ms) según los va decodificando FFmpeg."""
    target = _peaks_file(cache, path)
    if target.exists():
        yield target.read_bytes()
        return
    import numpy as np

    cmd = [tools.require("ffmpeg"), "-v", "error", "-nostdin", "-i", str(path), "-map", "0:a:0", "-vn",
           "-ac", "1", "-ar", str(_RATE), "-f", "s16le", "-"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
    parts: list[bytes] = []
    carry = b""
    finished = False
    try:
        while True:
            chunk = proc.stdout.read(_BLOCK)
            last = len(chunk) < _BLOCK
            buf = carry + chunk
            usable = len(buf) // (_WINDOW * 2) * (_WINDOW * 2)
            if last and usable < len(buf):
                usable = len(buf) - len(buf) % 2  # el final, aunque no llene un pico entero
            carry = buf[usable:]
            if usable:
                samples = np.frombuffer(buf[:usable], dtype="<i2").astype(np.int32)
                n = -(-len(samples) // _WINDOW)
                padded = np.zeros(n * _WINDOW, dtype=np.int32)
                padded[: len(samples)] = np.abs(samples)
                peaks = np.minimum(255, (padded.reshape(n, _WINDOW).max(axis=1) * 255 + 16383) // 32767)
                data = peaks.astype(np.uint8).tobytes()
                parts.append(data)
                yield data
            if last:
                break
        finished = proc.wait(timeout=10) == 0
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stdout.close()
    if finished and parts:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_bytes(b"".join(parts))
        tmp.replace(target)


def playable(path: Path, cache: Path) -> Path:
    """Copia en FLAC para lo que WebView2 no reproduce (WMA, AIFF, ALAC…). Sin pérdidas."""
    st = path.stat()
    key = hashlib.sha1(f"{str(path).lower()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:20]
    out = cache / "play" / f"{key}.flac"
    # Si se pide dos veces a la vez (volver a la misma pista mientras se prepara), la
    # segunda espera a la primera en vez de escribir el mismo archivo temporal.
    with _view_locks.setdefault("play" + key, threading.Lock()):
        if out.exists():
            return out
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.stem + ".tmp.flac")
        cmd = [tools.require("ffmpeg"), "-v", "error", "-nostdin", "-y", "-i", str(path), "-map", "0:a:0", "-vn",
               "-c:a", "flac", "-compression_level", "0", str(tmp)]
        try:
            done = subprocess.run(cmd, capture_output=True, text=True, errors="replace", creationflags=NO_WINDOW, timeout=600)
        except subprocess.TimeoutExpired:
            done = None
        if done is None or done.returncode != 0 or not tmp.exists():
            tmp.unlink(missing_ok=True)
            raise JobError("No se puede reproducir este archivo: FFmpeg no ha podido leer su audio.")
        tmp.replace(out)
        return out


# Imágenes ---------------------------------------------------------------------------
def display_image(path: Path, cache: Path) -> Path:
    """La imagen tal cual si WebView2 la entiende; si no, una copia JPG (o PNG con transparencia)
    ya girada según su EXIF. Se hace una vez por archivo y versión."""
    if path.suffix.lower().lstrip(".") in NATIVE_IMAGE:
        return path
    st = path.stat()
    key = hashlib.sha1(f"{str(path).lower()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:20]
    with _view_locks.setdefault(key, threading.Lock()):  # la precarga y la vista piden la misma a la vez
        for ext in ("jpg", "png"):
            done = cache / "view" / f"{key}.{ext}"
            if done.exists():
                return done
        from .engines import image

        img = image.open_image(path)
        alpha = img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info)
        out = cache / "view" / f"{key}.{'png' if alpha else 'jpg'}"
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.stem + ".tmp" + out.suffix)
        if alpha:
            img.convert("RGBA").save(tmp, "PNG", compress_level=1)
        else:
            img.convert("RGB").save(tmp, "JPEG", quality=92)
        tmp.replace(out)
        return out


def image_meta(path: Path) -> dict[str, Any]:
    """Tamaño (ya girado), fecha y cámara del EXIF. Solo lee la cabecera."""
    out: dict[str, Any] = {"width": 0, "height": 0, "format": path.suffix.lstrip(".").upper(), "date": "", "camera": "", "frames": 1}
    if path.suffix.lower() == ".svg":
        out["format"] = "SVG"
        return out
    try:
        from PIL import Image

        from .engines import image  # noqa: F401 - registra HEIC

        with Image.open(path) as img:
            w, h = img.size
            exif = img.getexif()
            if exif.get(0x0112) in (5, 6, 7, 8):  # girada 90°: el EXIF manda
                w, h = h, w
            out.update(width=w, height=h, frames=int(getattr(img, "n_frames", 1) or 1))
            sub = exif.get_ifd(0x8769)
            when = str(sub.get(0x9003) or exif.get(0x0132) or "")
            if len(when) >= 10:
                out["date"] = when[:10].replace(":", "-") + (" " + when[11:16] if len(when) >= 16 else "")
            out["camera"] = " ".join(dict.fromkeys(str(exif.get(t) or "").strip() for t in (0x010F, 0x0110))).strip()
    except Exception:  # noqa: BLE001 - sin metadatos se ve igual
        pass
    return out


# Vídeo -------------------------------------------------------------------------------
# Medido en su WebView2 (2026-10-30): reproduce tal cual MP4, MOV, MKV y WebM con H.264, VP8, VP9 o AV1 y audio
# AAC, MP3, Opus, Vorbis, FLAC o PCM. HEVC (el vídeo del iPhone) solo si Windows tiene su decodificador: lo
# comprueba la interfaz. Lo demás (HEVC sin decodificador, AVI, MPEG-TS, WMV, FLV, MPEG-2, MJPEG…) lo convierte
# FFmpeg al vuelo a un MP4 fragmentado que empieza a verse en medio segundo (`stream_cmd`, ruta /tx/).
DIRECT_CONTAINERS = ("mov", "mp4", "matroska", "webm")
DIRECT_VIDEO = {"h264", "vp8", "vp9", "av1"}
DIRECT_AUDIO = {"aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le", "pcm_s24le", "pcm_f32le"}
GPU_DECODE = {"h264", "hevc", "vp9", "av1"}  # NVDEC + escalado en la GPU (8 y 10 bits, 4:2:0)
GPU_PIX = {"yuv420p", "yuvj420p", "yuv420p10le", "nv12", "p010le"}
STREAM_HEIGHT = 1080  # el vídeo convertido al vuelo no pasa de 1080 líneas (cabe de sobra en la ventana)
# OneDrive «solo en la nube»: RECALL_ON_DATA_ACCESS, RECALL_ON_OPEN u OFFLINE (como files.CLOUD_ONLY).
CLOUD = 0x400000 | 0x40000 | 0x1000


def is_cloud(path: Path) -> bool:
    """Archivo de OneDrive que solo está en la nube: leerlo lo descarga entero."""
    try:
        return bool(getattr(path.stat(), "st_file_attributes", 0) & CLOUD)
    except OSError:
        return False


def _turn(v: dict[str, Any]) -> int:
    """Grados que hay que girar el vídeo en sentido horario para verlo derecho (el iPhone en vertical: 90)."""
    for sd in v.get("side_data_list") or []:
        if "rotation" in sd:
            try:
                return int(round(-float(sd["rotation"]))) % 360
            except (TypeError, ValueError):
                pass
    try:
        return int((v.get("tags") or {}).get("rotate", 0)) % 360
    except (TypeError, ValueError):
        return 0


def _fps(v: dict[str, Any]) -> float:
    for key in ("avg_frame_rate", "r_frame_rate"):
        num, _, den = str(v.get(key) or "0/1").partition("/")
        try:
            if float(den or 1) and float(num) > 0:
                return float(num) / float(den or 1)
        except ValueError:
            pass
    return 0.0


def video_meta(path: Path) -> dict[str, Any]:
    """Lo que la interfaz necesita para ver un vídeo: tamaño ya girado, duración, códecs, HDR y si WebView2 lo
    reproduce tal cual (plan direct), solo si sabe HEVC (plan hevc) o hay que convertirlo al vuelo (plan stream)."""
    from .engines import media

    info = media.probe(path)
    v = media.stream(info, "video") or {}
    try:
        tracks = media.audio_streams(info)
    except JobError:
        tracks = []
    a = tracks[0] if tracks else None
    fmt = info.get("format") or {}
    tags = {k.lower(): str(val) for k, val in (fmt.get("tags") or {}).items()}
    turn = _turn(v)
    w, h = int(v.get("width") or 0), int(v.get("height") or 0)
    vcodec, acodec = str(v.get("codec_name") or ""), str((a or {}).get("codec_name") or "")
    transfer = str(v.get("color_transfer") or "")
    dolby = any("dovi" in str(sd.get("side_data_type", "")).lower() or "dolby" in str(sd.get("side_data_type", "")).lower()
                for sd in v.get("side_data_list") or [])
    container = str(fmt.get("format_name") or "")
    fits = any(c in container.split(",") for c in DIRECT_CONTAINERS) and (not a or acodec in DIRECT_AUDIO)
    # La primera pista de audio del archivo es la que suena tal cual: si no es la buena (audio espacial del
    # iPhone delante de la AAC), se convierte al vuelo.
    first_audio = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if a is not None and first_audio is not None and first_audio.get("index") != a.get("index"):
        fits = False
    plan = "stream"
    if v and fits and vcodec in DIRECT_VIDEO:
        plan = "direct"
    elif v and fits and vcodec == "hevc":
        plan = "hevc"
    when = tags.get("com.apple.quicktime.creationdate") or tags.get("creation_time") or ""
    return {
        "duration": media.duration_of(info), "width": h if turn in (90, 270) else w, "height": w if turn in (90, 270) else h,
        "coded_w": w, "coded_h": h, "turn": turn, "fps": round(_fps(v), 3), "vcodec": vcodec, "acodec": acodec,
        "audio_index": a.get("index") if a else None, "pix": str(v.get("pix_fmt") or ""),
        "codec": {"h264": "H.264", "hevc": "HEVC", "av1": "AV1", "vp9": "VP9", "vp8": "VP8"}.get(vcodec, vcodec.upper()),
        "bitrate": int(fmt.get("bit_rate") or 0), "video": bool(v),
        "hdr": "Dolby Vision" if dolby else "HLG" if transfer == "arib-std-b67" else "HDR10" if transfer == "smpte2084" else "",
        "color": [str(v.get(k) or "") for k in ("color_primaries", "color_transfer", "color_space")],
        "date": when[:16].replace("T", " ") if len(when) >= 10 else "",
        "camera": tags.get("com.apple.quicktime.model") or "", "plan": plan,
    }


def stream_cmd(path: Path, meta: dict[str, Any], start: float, gpu: bool) -> list[str]:
    """FFmpeg que convierte el vídeo al vuelo a H.264 en un MP4 fragmentado, desde `start` segundos. Con NVIDIA,
    decodifica, escala y codifica sin salir de la GPU (4K HEVC del iPhone a 8× tiempo real; 0,5 s hasta el
    primer fotograma). El color se etiqueta como el original: el HLG del iPhone lo ajusta WebView2 a la pantalla."""
    hw = gpu and meta["vcodec"] in GPU_DECODE and meta["pix"] in GPU_PIX
    coded_h = int(meta.get("coded_h") or 0) or STREAM_HEIGHT
    target = min(coded_h, STREAM_HEIGHT if gpu else 720) // 2 * 2
    gop = str(max(12, round(meta.get("fps") or 30)))  # un fragmento por segundo: empieza y salta antes
    cmd = [tools.require("ffmpeg"), "-v", "error", "-nostdin"]
    if hw:
        cmd += ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"]
    if start > 0.05:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-noautorotate", "-i", str(path), "-map", "0:v:0"]
    cmd += ["-map", f"0:{meta['audio_index']}"] if meta.get("audio_index") is not None else ["-an"]
    turn = {90: ["transpose=clock"], 270: ["transpose=cclock"], 180: ["hflip", "vflip"]}.get(meta.get("turn") or 0, [])
    if hw:
        chain = [f"scale_cuda=-2:{target}:format=yuv420p"]
        if turn:  # girar en la GPU no se puede con este FFmpeg: se baja ya escalado, que cuesta poco
            chain += ["hwdownload", "format=yuv420p", *turn]
    else:
        chain = [f"scale=-2:{target}:flags=fast_bilinear", "format=yuv420p", *turn]
    cmd += ["-vf", ",".join(chain)]
    if gpu:
        cmd += ["-c:v", "h264_nvenc", "-preset", "p2", "-tune", "ll", "-rc", "vbr", "-cq", "21", "-b:v", "0", "-bf", "0", "-g", gop]
    else:
        cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "23", "-g", gop]
    for flag, value in zip(("-color_primaries", "-color_trc", "-colorspace"), meta.get("color") or []):
        if value and value not in ("unknown", "reserved"):
            cmd += [flag, value]
    if meta.get("audio_index") is not None:
        # Siempre recodificado (cuesta nada): copiado, tras un salto arrastra paquetes de antes del punto pedido
        # y el sonido y la línea de tiempo se descuadran.
        cmd += ["-c:a", "aac", "-b:a", "192k", "-ac", "2"]
    return cmd + ["-max_muxing_queue_size", "1024", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-"]


def storyboard(path: Path, cache: Path) -> tuple[Path, dict[str, Any]]:
    """Miniaturas para la barra del vídeo: una tira JPG con un fotograma clave cada pocos segundos (hasta ~150)
    y sus tiempos. Decodificar solo los fotogramas clave con la GPU tarda 0,7 s en un clip 4K del iPhone."""
    st = path.stat()
    key = hashlib.sha1(f"{str(path).lower()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:20]
    img_out, json_out = cache / "story" / f"{key}.jpg", cache / "story" / f"{key}.json"
    with _view_locks.setdefault("story" + key, threading.Lock()):
        if img_out.exists() and json_out.exists():
            return img_out, json.loads(json_out.read_text(encoding="utf-8"))
        meta = video_meta(path)
        if not meta["video"]:
            raise JobError("Este archivo no tiene vídeo.")
        th = 90
        tw = max(2, round(th * (meta["width"] or 16) / (meta["height"] or 9) / 2) * 2)
        step = max(1.0, (meta["duration"] or 0) / 150)
        vf = f"select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,{step:.3f})',scale={tw}:{th},showinfo"
        frames, times = b"", []
        for hw in (["-hwaccel", "cuda"], []):
            cmd = [tools.require("ffmpeg"), "-v", "info", "-nostdin", "-skip_frame", "nokey", *hw, "-i", str(path), "-map", "0:v:0",
                   "-an", "-sn", "-dn", "-vf", vf, "-vsync", "0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW)
            found: list[float] = []

            def read_times(proc=proc, found=found) -> None:
                for line in proc.stderr:
                    m = re.search(rb"pts_time:\s*(-?[\d.]+)", line)
                    if m:
                        found.append(float(m[1]))

            reader = threading.Thread(target=read_times, daemon=True)
            reader.start()
            watchdog = threading.Timer(180, proc.kill)  # el plazo cuenta también mientras se lee
            watchdog.start()
            try:
                frames = proc.stdout.read()
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                frames = b""
            finally:
                watchdog.cancel()
            reader.join(5)
            proc.stdout.close()
            proc.stderr.close()
            times = found
            if frames and times:
                break
        size = tw * th * 3
        n = min(len(times), len(frames) // size)
        if not n:
            raise JobError("No se han podido sacar miniaturas de este vídeo.")
        from PIL import Image

        cols = min(10, n)
        sheet = Image.new("RGB", (cols * tw, -(-n // cols) * th))
        for i in range(n):
            sheet.paste(Image.frombytes("RGB", (tw, th), frames[i * size:(i + 1) * size]), ((i % cols) * tw, (i // cols) * th))
        img_out.parent.mkdir(parents=True, exist_ok=True)
        tmp = img_out.with_name(f"{key}.tmp.jpg")
        sheet.save(tmp, "JPEG", quality=72)
        tmp.replace(img_out)
        data = {"w": tw, "h": th, "cols": cols, "times": [round(t, 3) for t in times[:n]]}
        json_out.write_text(json.dumps(data), encoding="utf-8")
        return img_out, data


def prune(cache: Path) -> None:
    """Borra copias para reproducir o ver de más de dos días y deja como mucho 3000 formas de onda."""
    now = time.time()
    for p in [*(cache / "play").glob("*.flac"), *(cache / "view").glob("*.*"), *(cache / "story").glob("*.*")]:
        try:
            if now - p.stat().st_mtime > 2 * 86400:
                p.unlink()
        except OSError:
            pass
    peaks = sorted((cache / "peaks").glob("*.u8"), key=lambda p: p.stat().st_mtime)
    for p in peaks[:-3000]:
        p.unlink(missing_ok=True)
    # Miniaturas: como mucho ~400 MB; se van las más antiguas.
    thumbs = sorted(((p, p.stat()) for p in (cache / "thumbs").glob("*.img")), key=lambda x: x[1].st_mtime, reverse=True)
    total = 0
    for p, st in thumbs:
        total += st.st_size
        if total > 400 * 1024 * 1024:
            p.unlink(missing_ok=True)


# Servidor ------------------------------------------------------------------------
class MediaServer:
    """Sirve a la interfaz los archivos abiertos. Arranca la primera vez que se usa."""

    def __init__(self, cache: Path) -> None:
        self.cache = cache
        self.token = secrets.token_urlsafe(18)
        self._paths: dict[str, Path] = {}
        self._lock = threading.Lock()
        self._httpd: ThreadingHTTPServer | None = None
        self.pdf: Any = None  # pdfview.PdfManager: lo pone Api; sirve las páginas del lector de PDF
        self.engines: Any = None  # threading.Event de Api: los motores (y sus miniaturas) ya están registrados
        self._thumb_slots = threading.BoundedSemaphore(3)  # como mucho 3 miniaturas a la vez (vídeo y PDF pesan)
        self._thumb_gates: dict[str, threading.Lock] = {}  # una miniatura que ya se está haciendo no se repite
        self._streams: dict[str, subprocess.Popen] = {}  # vídeo convertido al vuelo: el último de cada archivo

    def base(self) -> str:
        with self._lock:
            if self._httpd is None:
                handler = type("Handler", (_Handler,), {"media": self})
                self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
                self._httpd.daemon_threads = True
                threading.Thread(target=self._httpd.serve_forever, name="navaja-media", daemon=True).start()
                threading.Thread(target=prune, args=(self.cache,), daemon=True).start()
            port = self._httpd.server_address[1]
        return f"http://127.0.0.1:{port}/{self.token}"

    def register(self, path: Path) -> str:
        key = hashlib.sha1(str(path).lower().encode("utf-8")).hexdigest()[:16]
        self._paths[key] = path
        return key

    def lookup(self, key: str) -> Path | None:
        return self._paths.get(key)

    def item(self, path: Path) -> dict[str, Any]:
        base = self.base()
        key = self.register(path)
        ext = path.suffix.lower().lstrip(".")
        kind = kind_of(path)
        # Las imágenes pasan por /v/: la original o, si WebView2 no la entiende, su copia.
        route = "v" if kind == "image" else "f"
        out = {
            "id": key, "path": str(path), "name": path.name, "stem": path.stem, "ext": ext, "kind": kind,
            "size": path.stat().st_size if path.exists() else 0, "dir": str(path.parent), "folder": path.parent.name,
            "src": f"{base}/{route}/{key}/{quote(path.name)}", "peaks": f"{base}/peaks/{key}", "cover": f"{base}/cover/{key}",
        }
        out["cloud"] = is_cloud(path)  # las precargas (fotos vecinas, la siguiente pista) se saltan estos
        if kind == "video":
            out.update(stream=f"{base}/tx/{key}", story=f"{base}/story/{key}")
        return out

    def url_for(self, path: Path) -> str:
        return f"{self.base()}/f/{self.register(path)}/{quote(path.name)}"

    def thumb(self, path: Path, size: int, allow_cloud: bool = False) -> tuple[bytes, str] | None:
        """Miniatura de un archivo (imagen, PDF, vídeo, audio, 3D) con caché en disco; None si no hay. De lo que
        está solo en la nube no se hace (leerlo lo descarga entero) salvo que se pida a propósito (`allow_cloud`:
        la vista rápida de ese archivo); si ya estaba en la caché, sí se da."""
        if self.engines is not None:
            self.engines.wait(30)  # los motores registran aquí sus miniaturas
        fn = THUMBNAILERS.get(kind_of(path) or "")
        if fn is None and path.suffix.lower() in ICON_EXT:
            fn = icon_png  # accesos directos y programas: el icono de la app a la que llevan
        if fn is None:
            return None
        st = path.stat()
        key = hashlib.sha1(f"{str(path).lower()}|{st.st_size}|{st.st_mtime_ns}|{size}".encode()).hexdigest()
        cached = self.cache / "thumbs" / f"{key}.img"
        if cached.exists():
            data = cached.read_bytes()
        else:
            # Dos peticiones iguales a la vez (la lista y el panel de detalles): la segunda espera a la primera.
            with self._lock:
                gate = self._thumb_gates.setdefault(key, threading.Lock())
            with gate:
                if cached.exists():
                    data = cached.read_bytes()
                elif not allow_cloud and is_cloud(path):
                    return None
                else:
                    with self._thumb_slots:
                        data = fn(path, size)
                    if not data:
                        return None
                    cached.parent.mkdir(parents=True, exist_ok=True)
                    tmp = cached.with_name(f"{key}.{secrets.token_hex(4)}.tmp")
                    tmp.write_bytes(data)
                    tmp.replace(cached)
            with self._lock:
                if self._thumb_gates.get(key) is gate and not gate.locked():
                    self._thumb_gates.pop(key, None)
        return data, "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"

    def stream_started(self, key: str, proc: subprocess.Popen) -> None:
        """Al saltar en un vídeo convertido al vuelo se pide otro trozo: el FFmpeg anterior de esa ventana ya no
        hace falta (key es archivo + ventana: durante un traspaso, las dos ven el mismo vídeo a la vez)."""
        with self._lock:
            old = self._streams.get(key)
            self._streams[key] = proc
        if old is not None and old.poll() is None:
            old.kill()

    def stream_current(self, key: str, proc: subprocess.Popen) -> bool:
        with self._lock:
            return self._streams.get(key) is proc

    def shutdown(self) -> None:
        with self._lock:
            for proc in self._streams.values():
                if proc.poll() is None:
                    proc.kill()
            self._streams.clear()
            if self._httpd is not None:
                self._httpd.shutdown()
                self._httpd.server_close()
                self._httpd = None


class _Handler(BaseHTTPRequestHandler):
    media: MediaServer
    server_version = "Navaja"

    def log_message(self, *args) -> None:
        pass

    def _head(self, status: int, mime: str, length: int | None = None, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Access-Control-Allow-Origin", "*")
        if not extra or "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-cache")
        if length is not None:
            self.send_header("Content-Length", str(length))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def do_GET(self) -> None:
        raw_path, _, query = self.path.partition("?")
        parts = raw_path.strip("/").split("/")
        if len(parts) < 3 or not secrets.compare_digest(parts[0], self.media.token):
            self.send_error(404)
            return
        if parts[1] == "thumb":
            self._thumb(query)
            return
        if parts[1] in ("pdfpage", "pdftext"):
            try:
                self._pdf(parts[1], parts[2], parts[3] if len(parts) > 3 else "", query)
            except _DISCONNECT:
                pass
            return
        route, path = parts[1], self.media.lookup(parts[2])
        if path is None or not path.is_file():
            self.send_error(404)
            return
        try:
            if route == "f":
                self._file(path)
            elif route == "v":
                try:
                    shown = display_image(path, self.media.cache)
                except Exception:  # noqa: BLE001 - imagen dañada o formato raro: la interfaz lo dice
                    self.send_error(415)
                    return
                self._file(shown)
            elif route == "peaks":
                self._peaks(path)
            elif route == "tx":
                self._stream(parts[2], path, query)
            elif route in ("story", "storyimg"):
                try:
                    img, data = storyboard(path, self.media.cache)
                except Exception:  # noqa: BLE001 - sin miniaturas, la barra funciona igual
                    self.send_error(404)
                    return
                if route == "story":
                    body = json.dumps(data).encode("utf-8")
                    self._head(200, "application/json", len(body), {"Cache-Control": "private, max-age=3600"})
                    self.wfile.write(body)
                else:
                    self._head(200, "image/jpeg", img.stat().st_size, {"Cache-Control": "private, max-age=3600"})
                    self.wfile.write(img.read_bytes())
            elif route == "cover":
                found = cover(path)
                if not found:
                    self.send_error(404)
                    return
                data, mime = found
                self._head(200, mime, len(data))
                self.wfile.write(data)
            else:
                self.send_error(404)
        except _DISCONNECT:
            pass  # la interfaz ha cambiado de pista o ha saltado: cierra la conexión y pide otra

    def _thumb(self, query: str) -> None:
        q = parse_qs(query)
        try:
            path = Path(q["p"][0])
            found = self.media.thumb(path, max(32, min(512, int(q.get("s", ["160"])[0]))), q.get("cloud") == ["1"]) if path.is_file() else None
        except _DISCONNECT:
            raise
        except Exception:  # noqa: BLE001 - archivo ilegible: la interfaz se queda con el icono
            found = None
        if found is None:
            self.send_error(404)
            return
        data, mime = found
        try:
            self._head(200, mime, len(data), {"Cache-Control": "private, max-age=86400"})
            self.wfile.write(data)
        except _DISCONNECT:
            pass

    def _pdf(self, route: str, sid: str, number: str, query: str) -> None:
        sess = self.media.pdf.get(sid) if self.media.pdf else None
        if sess is None or sess.doc is None or not number.isdigit():
            self.send_error(404)
            return
        pno = int(number)
        try:
            if route == "pdftext":
                data = sess.words_json(pno)
                self._head(200, "application/json; charset=utf-8", len(data), {"Cache-Control": "private, max-age=3600"})
            else:
                q = parse_qs(query)
                clip = None
                if all(k in q for k in ("x0", "y0", "x1", "y1")):
                    clip = (float(q["x0"][0]), float(q["y0"][0]), float(q["x1"][0]), float(q["y1"][0]))
                data, mime = sess.render(pno, float(q.get("s", ["1"])[0]), clip, q.get("fmt", ["jpg"])[0])
                self._head(200, mime, len(data), {"Cache-Control": "private, max-age=86400"})
            self.wfile.write(data)
        except _DISCONNECT:
            raise
        except (IndexError, ValueError):
            self.send_error(404)
        except Exception:  # noqa: BLE001 - página dañada: la interfaz deja la página en blanco
            self.send_error(500)

    def _file(self, path: Path) -> None:
        size = path.stat().st_size
        ext = path.suffix.lower().lstrip(".")
        mime = MIME.get(ext) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        start, end = 0, size - 1
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "").strip())
        partial = bool(match and (match[1] or match[2]))
        if partial:
            if match[1]:
                start = int(match[1])
                end = min(int(match[2]), size - 1) if match[2] else size - 1
            else:
                start = max(0, size - int(match[2]))
            if start >= size or start > end:
                self._head(416, mime, 0, {"Content-Range": f"bytes */{size}"})
                return
        extra = {"Accept-Ranges": "bytes"}
        if partial:
            extra["Content-Range"] = f"bytes {start}-{end}/{size}"
        self._head(206 if partial else 200, mime, end - start + 1, extra)
        with path.open("rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 18, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def _stream(self, key: str, path: Path, query: str) -> None:
        """Vídeo convertido al vuelo desde ?t= segundos. Sin Content-Length: termina al cerrar la conexión, y
        al cerrarla la interfaz (salto, otro vídeo) se para FFmpeg. Si la GPU falla, se repite en el procesador."""
        try:
            q = parse_qs(query)
            start = max(0.0, float(q.get("t", ["0"])[0]))
            slot = f"{key}|{q.get('c', [''])[0][:32]}"
            meta = video_meta(path)
        except Exception:  # noqa: BLE001
            self.send_error(415)
            return
        from .engines import media

        # Si aún no se sabe qué GPU hay (la comprobación tarda 0,3 s y al abrir Navaja va en paralelo), se prueba
        # NVENC sin esperar: si no hay, FFmpeg falla enseguida y se repite en el procesador.
        known = media.gpu_encoder.cache_info().currsize > 0
        proc, first = None, b""
        for gpu in ([True, False] if not known or media.gpu_encoder() == "h264_nvenc" else [False]):
            proc = subprocess.Popen(stream_cmd(path, meta, start, gpu), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    creationflags=NO_WINDOW)
            self.media.stream_started(slot, proc)
            try:
                first = proc.stdout.read1(1 << 16)
            except BaseException:
                proc.kill()
                raise
            if first:
                break
            proc.wait()
            if not self.media.stream_current(slot, proc):
                break  # lo ha sustituido un salto más nuevo: no se reintenta
        if not first:
            proc.stdout.close()
            self.send_error(415)
            return
        try:
            self._head(200, "video/mp4", None, {"Cache-Control": "no-store"})
            self.wfile.write(first)
            while chunk := proc.stdout.read1(1 << 18):
                self.wfile.write(chunk)
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.stdout.close()

    def _peaks(self, path: Path) -> None:
        # Sin Content-Length: el cuerpo llega por partes y termina al cerrar la conexión.
        self._head(200, "application/octet-stream", None, {
            "X-Peaks-Rate": str(PEAKS_PER_SECOND), "Access-Control-Expose-Headers": "X-Peaks-Rate"})
        gen = stream_peaks(path, self.media.cache)
        try:
            for data in gen:
                self.wfile.write(data)
                self.wfile.flush()
        except JobError:
            pass
        finally:
            gen.close()
