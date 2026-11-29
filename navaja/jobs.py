"""Cola de trabajos: ejecuta operaciones en hilos y avisa a la interfaz del progreso."""
from __future__ import annotations

import itertools
import os
import re
import subprocess
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

from .i18n import Message, language, msg, render, using_language
from .registry import REGISTRY, URL_KIND

# En Windows, que los procesos hijos (ffmpeg, pandoc...) no abran una consola.
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Cancelled(Exception):
    pass


class JobError(Exception):
    """Error con un mensaje pensado para el usuario."""


@dataclass
class Destination:
    """Dónde se guardan los resultados."""

    mode: str = "same"  # "same": junto al original · "folder": en `folder`
    folder: str = ""
    overwrite: bool = False

    @classmethod
    def from_dict(cls, d: dict[str, Any] | None) -> "Destination":
        d = d or {}
        return cls(mode=d.get("mode", "same"), folder=d.get("folder", ""), overwrite=bool(d.get("overwrite", False)))

    def dir_for(self, src: Path) -> Path:
        if self.mode == "folder" and self.folder:
            out = Path(self.folder)
        else:
            out = src.parent
        out.mkdir(parents=True, exist_ok=True)
        return out


def human_size(n: float) -> str:
    """1536 -> '1,5 KB'. Para los resúmenes que ve el usuario."""
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            text = f"{n:.0f}" if unit == "B" or n >= 100 else f"{n:.1f}"
            return f"{text if language() == 'en' else text.replace('.', ',')} {unit}"
        n /= 1024
    raise AssertionError


@dataclass(frozen=True)
class _Size:
    bytes: int

    def __str__(self) -> str:
        return human_size(self.bytes)


def size_change(before: int, after: int) -> Message:
    return msg("{before} → {after} ({ratio:.0%})", before=_Size(before), after=_Size(after), ratio=after / max(before, 1))


_reserve_lock = threading.Lock()
# Con «Reemplazar» activado, una salida nunca puede pisar un archivo que otro trabajo está leyendo (p. ej. convertir
# foto.png a JPG con foto.jpg en la misma tanda) ni la salida de otro trabajo en marcha. Rutas normalizadas.
_busy_inputs: dict[str, int] = {}
_claimed: set[str] = set()


def _key(p: Path | str) -> str:
    return os.path.normcase(os.path.abspath(str(p)))


def leaf(name: str, fallback: str) -> str:
    """Un nombre de archivo o carpeta, nunca una ruta: «..\\..\\x» o «C:\\x» no pueden sacar la salida de su carpeta."""
    clean = os.path.basename(str(name).replace("/", "\\")).strip().strip(".").strip()
    clean = "".join("_" if c in '<>:"|?*' or ord(c) < 32 else c for c in clean)
    return clean or fallback


def unique_path(path: Path, overwrite: bool = False) -> Path:
    """`foto.jpg` -> `foto (1).jpg` si ya existe.

    El nombre se reserva creando el archivo vacío en el acto (modo "x"): así dos trabajos
    en paralelo nunca reciben la misma salida. El motor lo sobrescribe después.
    """
    if overwrite:
        return path
    with _reserve_lock:
        for n in itertools.count(0):
            candidate = path if n == 0 else path.with_name(f"{path.stem} ({n}){path.suffix}")
            try:
                with open(candidate, "x"):
                    return candidate
            except FileExistsError:
                continue
    raise AssertionError


@dataclass
class Job:
    id: str
    op_id: str
    inputs: list[str]
    target: str | None
    opts: dict[str, Any]
    label: str | Message
    status: str = "queued"  # queued · running · done · error · cancelled
    progress: float | None = 0.0
    _message: str | Message = ""
    outputs: list[str] = field(default_factory=list)
    error: str | Message = ""
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None

    @property
    def message(self) -> str:
        return str(self._message)

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "op": self.op_id,
            "inputs": self.inputs,
            "target": self.target,
            "label": str(self.label),
            "title": self.opts.get("title"),
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "outputs": self.outputs,
            "error": str(render(self.error)),
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
        }


class JobContext:
    """Lo que recibe cada operación para informar del progreso y crear archivos de salida."""

    def __init__(self, job: Job, dest: Destination, emit: Callable[[Job], None], cancel_event: threading.Event):
        self.job = job
        self.dest = dest
        self._emit = emit
        self._cancel = cancel_event
        self._last_emit = 0.0
        self._procs: list[subprocess.Popen] = []
        self.reserved: list[Path] = []  # salidas reservadas, para limpiarlas si el trabajo falla
        self.replacements: list[tuple[Path, Path]] = []  # (temporal, original) al reemplazar
        self.claims: list[str] = []

    # Progreso -----------------------------------------------------------------
    def progress(self, fraction: float | None, message: str | Message | None = None) -> None:
        """fraction en [0, 1] o None si no se sabe (barra indeterminada)."""
        self.check_cancel()
        if fraction is not None:
            fraction = max(0.0, min(1.0, float(fraction)))
        self.job.progress = fraction
        if message is not None:
            self.job._message = message
        now = time.monotonic()
        if now - self._last_emit > 0.12 or fraction in (0.0, 1.0):
            self._last_emit = now
            self._emit(self.job)

    def check_cancel(self) -> None:
        if self._cancel.is_set():
            raise Cancelled()

    @property
    def cancelled(self) -> bool:
        return self._cancel.is_set()

    # Salidas ------------------------------------------------------------------
    def output_path(self, src: Path, ext: str, suffix: str = "") -> Path:
        """Ruta libre para el resultado de `src` con la extensión `ext`.

        Si la salida tendría el mismo nombre que la entrada (p. ej. comprimir un PDF),
        se añade `suffix` o, si no se da, " (navaja)".
        """
        out_dir = self.dest.dir_for(src)
        ext = re.sub(r"[^A-Za-z0-9]", "", ext)[:10] or "bin"  # una extensión, nunca un trozo de ruta
        stem = src.stem + suffix
        path = out_dir / f"{stem}.{ext.lstrip('.')}"
        if path.resolve() == src.resolve():
            path = out_dir / f"{src.stem}{suffix or ' (navaja)'}.{ext.lstrip('.')}"
        return self._claim(path, may_replace=path.resolve() != src.resolve())

    def named_output(self, near: Path, filename: str, protect: list[Path]) -> Path:
        """Salida con el nombre que eligió el usuario (editor de PDF), en la carpeta de destino de `near`. Solo se
        cambia el nombre si coincide con uno de los originales de `protect`."""
        path = self.dest.dir_for(near) / leaf(filename, near.stem + Path(filename).suffix)
        if any(path.resolve() == p.resolve() for p in protect):
            path = path.with_name(f"{path.stem} (navaja){path.suffix}")
            return self._claim(path, may_replace=False)
        return self._claim(path)

    def _claim(self, path: Path, may_replace: bool = True) -> Path:
        """Reserva la salida. Con «Reemplazar»: si el archivo es la entrada de algún trabajo pendiente o la salida de
        otro, se le da otro nombre; si existe, el motor escribe en un temporal que solo sustituye al original cuando
        el trabajo termina bien (un fallo a mitad ya no deja el original truncado)."""
        with _reserve_lock:
            k = _key(path)
            replace = self.dest.overwrite and may_replace and k not in _busy_inputs and k not in _claimed
            if replace:
                _claimed.add(k)
                self.claims.append(k)
        if not replace:
            path = unique_path(path)
            with _reserve_lock:
                _claimed.add(_key(path))
                self.claims.append(_key(path))
            self.reserved.append(path)
            return path
        if not path.exists():
            self.reserved.append(path)
            return path
        tmp = path.with_name(f"{path.stem}.navaja-{self.job.id}{path.suffix}")
        self.replacements.append((tmp, path))
        return tmp

    def finish_replacements(self, outputs: list[str]) -> list[str]:
        """El trabajo ha ido bien: los temporales pasan a ser los archivos de verdad."""
        moved = {}
        for tmp, final in self.replacements:
            if tmp.is_file():
                os.replace(tmp, final)
                moved[_key(tmp)] = str(final)
        self.replacements.clear()
        return [moved.get(_key(o), o) for o in outputs]

    def release(self) -> None:
        for tmp, _ in self.replacements:  # falló o se canceló: el original sigue intacto
            try:
                tmp.unlink()
            except OSError:
                pass
        self.replacements.clear()
        with _reserve_lock:
            for k in self.claims:
                _claimed.discard(k)
        self.claims.clear()

    def output_dir(self, src: Path, name: str | None = None) -> Path:
        """Carpeta nueva para resultados múltiples (p. ej. una imagen por página)."""
        base = self.dest.dir_for(src) / leaf(name or "", src.stem)
        with _reserve_lock:
            for n in itertools.count(0):
                folder = base if n == 0 else base.with_name(f"{base.name} ({n})")
                try:
                    folder.mkdir(parents=True)  # sin exist_ok: crearla es reservarla
                    return folder
                except FileExistsError:
                    continue
        raise AssertionError

    def discard_reserved(self) -> None:
        """Borra las salidas reservadas que se quedaron vacías (el trabajo falló o se canceló)."""
        for path in self.reserved:
            try:
                if path.is_file() and path.stat().st_size == 0:
                    path.unlink()
            except OSError:
                pass

    # Procesos externos --------------------------------------------------------
    def run_process(
        self,
        cmd: list[str],
        on_line: Callable[[str], None] | None = None,
        cwd: str | None = None,
        stream: str = "stderr",
    ) -> tuple[int, str]:
        """Ejecuta un programa externo, se puede cancelar y pasa cada línea a `on_line`.

        Devuelve (código de salida, últimas líneas de salida) para construir mensajes de error.
        """
        self.check_cancel()
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE if stream == "stdout" else subprocess.DEVNULL,
            stderr=subprocess.PIPE if stream == "stderr" else subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            cwd=cwd,
            creationflags=NO_WINDOW,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        self._procs.append(proc)
        tail: list[str] = []
        pipe = proc.stdout if stream == "stdout" else proc.stderr
        assert pipe is not None
        try:
            buf = ""
            while True:
                chunk = pipe.read(1)
                if not chunk:
                    break
                if chunk in "\r\n":
                    if buf:
                        tail.append(buf)
                        del tail[:-40]
                        if on_line:
                            on_line(buf)
                        buf = ""
                    if self._cancel.is_set():
                        proc.kill()
                        break
                else:
                    buf += chunk
            if buf:
                tail.append(buf)
                if on_line:
                    on_line(buf)
            code = proc.wait()
        finally:
            self._procs.remove(proc)
        self.check_cancel()
        return code, "\n".join(tail[-12:])

    def kill_processes(self) -> None:
        for proc in list(self._procs):
            try:
                proc.kill()
            except OSError:
                pass


class JobManager:
    def __init__(self, emit: Callable[[str, dict[str, Any]], None], workers: int | None = None,
                 event_language: Callable[[], str] | None = None):
        self._emit = emit
        lang = language()
        self._event_language = event_language if event_language else lambda: lang
        self._jobs: dict[str, Job] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._contexts: dict[str, JobContext] = {}
        self._sent_status: dict[str, str] = {}
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        workers = workers or max(2, min(4, (os.cpu_count() or 4) // 3))
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="navaja-job")

    def _send(self, job: Job) -> None:
        # Los avisos de progreso no repiten la lista de entradas (con 2000 archivos eran ~200 KB varias veces por
        # segundo): se manda cuando cambia el estado y la interfaz se queda con la última conocida (state.js).
        with using_language(self._event_language()):
            data = job.public()
        if self._sent_status.get(job.id) == job.status:
            data.pop("inputs", None)
        self._sent_status[job.id] = job.status
        self._emit("job", data)

    def submit(
        self,
        op_id: str,
        inputs: Iterable[str],
        target: str | None,
        opts: dict[str, Any],
        dest: dict[str, Any] | None,
    ) -> list[dict[str, Any]]:
        op = REGISTRY.get(op_id)
        if op is None:
            raise JobError(msg("Operación desconocida: {op_id}", op_id=op_id))
        inputs = [str(p) for p in inputs]
        if op.kind != URL_KIND:
            bad = [Path(p).name for p in inputs if not op.accepts_path(p)]
            if bad:
                raise JobError(msg("{label} no admite: {files}", label=msg(op.label), files=", ".join(bad[:3])))
            try:
                target = op.check_target(target, inputs)
            except ValueError as e:
                raise JobError(str(e)) from None
        destination = Destination.from_dict(dest)
        groups = [inputs] if op.batch == "all" else [[p] for p in inputs]
        created = []
        for group in groups:
            with self._lock:
                job_id = f"j{next(self._ids)}"
            if op.kind == URL_KIND:
                name = group[0]
            else:
                name = Path(group[0]).name if len(group) == 1 else msg("{count} archivos", count=len(group))
            operation_label = msg("{operation} a {target}", operation=msg(op.label), target=target.upper()) if target else msg(op.label)
            label = msg("{operation} · {name}", operation=operation_label, name=name)
            job = Job(id=job_id, op_id=op_id, inputs=group, target=target, opts=dict(opts or {}), label=label)
            if op.kind != URL_KIND:
                with _reserve_lock:
                    for p in group:
                        _busy_inputs[_key(p)] = _busy_inputs.get(_key(p), 0) + 1
            self._jobs[job_id] = job
            self._cancel[job_id] = threading.Event()
            self._send(job)
            self._pool.submit(self._run, job, destination)
            created.append(job.public())
        return created

    def _run(self, job: Job, dest: Destination) -> None:
        op = REGISTRY[job.op_id]
        cancel = self._cancel[job.id]
        if cancel.is_set():
            job.status = "cancelled"
            self._release_inputs(job, op)
            self._send(job)
            return
        ctx = JobContext(job, dest, self._send, cancel)
        self._contexts[job.id] = ctx
        job.status = "running"
        job.started = time.time()
        job.progress = 0.0
        self._send(job)
        try:
            as_input = (lambda p: p) if op.kind == URL_KIND else Path
            if op.batch == "all":
                result = op.run(ctx, [as_input(p) for p in job.inputs], job.target, job.opts)
            else:
                result = op.run(ctx, as_input(job.inputs[0]), job.target, job.opts)
            job.outputs = ctx.finish_replacements([str(p) for p in (result or [])])
            job.status = "done"
            # Si la operación dejó un resumen final (p. ej. "84 MB → 12 MB"), se conserva.
            if job.progress != 1.0 or not job.message:
                job._message = msg("Listo")
            job.progress = 1.0
        except Cancelled:
            job.status = "cancelled"
            job._message = msg("Cancelado")
            ctx.discard_reserved()
        except JobError as e:
            job.status = "error"
            job.error = e.args[0] if e.args and isinstance(e.args[0], Message) else str(e)
            ctx.discard_reserved()
        except Exception as e:  # noqa: BLE001 - cualquier fallo de un motor se muestra al usuario
            job.status = "error"
            job.error = f"{type(e).__name__}: {e}"
            ctx.discard_reserved()
            traceback.print_exc()
        finally:
            ctx.release()
            self._release_inputs(job, op)
            job.finished = time.time()
            self._contexts.pop(job.id, None)
            self._send(job)

    @staticmethod
    def _release_inputs(job: Job, op: Any) -> None:
        if op.kind == URL_KIND:
            return
        with _reserve_lock:
            for p in job.inputs:
                k = _key(p)
                if _busy_inputs.get(k, 0) <= 1:
                    _busy_inputs.pop(k, None)
                else:
                    _busy_inputs[k] -= 1

    def cancel(self, job_id: str) -> None:
        ev = self._cancel.get(job_id)
        if ev:
            ev.set()
        ctx = self._contexts.get(job_id)
        if ctx:
            ctx.kill_processes()
        job = self._jobs.get(job_id)
        if job and job.status == "queued":
            job.status = "cancelled"
            self._send(job)

    def list(self) -> list[dict[str, Any]]:
        return [j.public() for j in sorted(self._jobs.values(), key=lambda j: j.created, reverse=True)]

    def clear_finished(self) -> None:
        for job_id, job in list(self._jobs.items()):
            if job.status in ("done", "error", "cancelled"):
                self._jobs.pop(job_id, None)
                self._cancel.pop(job_id, None)

    def shutdown(self) -> None:
        for job_id in list(self._cancel):
            self.cancel(job_id)
        self._pool.shutdown(wait=False, cancel_futures=True)
