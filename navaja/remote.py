"""Acceso desde el móvil: la Navaja del PC sirve una web instalable (ui/remote/) y el móvil la usa en remoto.

El servidor escucha solo en 127.0.0.1 (brand.REMOTE_PORT). El móvil llega por Tailscale: `tailscale serve`
publica el puerto con HTTPS dentro de la red Tailscale del usuario, sin abrir puertos ni tocar el firewall de
Windows. Contrato con la interfaz en docs/REMOTE_API.md.

Seguridad, de fuera adentro:
- Solo se atiende si la cabecera Host es la del propio equipo (127.0.0.1, localhost, *.ts.net o una IP de
  Tailscale): frena el DNS rebinding desde una web abierta en el PC.
- Cada móvil se vincula una vez con un código de 6 cifras o un QR de un solo uso que caducan a los 10 minutos.
  Recibe una cookie de sesión; en disco solo se guarda su huella SHA-256. Se pueden quitar desde Ajustes.
- Los POST llevan la cabecera X-Navaja y, si el navegador manda Origin, tiene que ser el mismo sitio.
- Solo se ve lo que hay dentro de las carpetas del usuario (o de las unidades, si se permite en Ajustes), y los
  enlaces a archivos van firmados con una clave propia, así que no se pueden fabricar.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import io
import ipaddress
import json
import mimetypes
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
import unicodedata
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse

from . import brand, files
from .i18n import _, browser_language, in_language, msg, render
from .registry import KINDS, REGISTRY, kind_of

UI = brand.ROOT / "ui" / "remote"
FONTS = brand.ROOT / "ui" / "fonts"
COOKIE = "nv_s"
PAIR_TTL = 600  # s que valen el código y el QR
LINK_TTL = 12 * 3600  # s que vale un enlace firmado a un archivo (como mínimo)
MAX_FAILS = 10  # intentos de vincular fallidos en 10 min (en total, no por IP: detrás de Tailscale todos son 127.0.0.1)
UPLOAD_MAX = 4 << 30
DISK_RESERVE = 2 << 30  # una subida no puede dejar el disco con menos de esto libre
SESSION_IDLE = 90 * 86400  # un móvil que no entra en 90 días se olvida solo (por si se perdió y nadie lo quitó)
# Lo que el móvil no puede subir: ejecutables y accesos que Windows lanzaría con un doble clic.
BLOCKED_UPLOADS = {"exe", "scr", "bat", "cmd", "com", "pif", "lnk", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf",
                   "wsh", "hta", "msi", "msp", "reg", "url", "jar", "dll", "cpl", "scf", "appref-ms", "application",
                   "msc", "inf", "sys", "gadget", "settingcontent-ms", "library-ms"}
# Lo único que el navegador del móvil abre como página o visor; todo lo demás, como descarga.
SAFE_INLINE = ("image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/heic", "image/heif",
               "application/pdf", "text/plain")
KEEP_DAYS = 7  # lo que llega del móvil y lo preparado para él va a la Papelera pasado este tiempo
THUMB_KINDS = {"image", "video", "pdf"}
HTTPS_PORTS = [443, 8443, 10443, 47443]  # para `tailscale serve`; se usa el primero libre
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
TS_NET = ipaddress.ip_network("100.64.0.0/10")

for ext, mime in {".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".m4a": "audio/mp4",
                  ".heic": "image/heic", ".heif": "image/heif", ".mov": "video/quicktime", ".mkv": "video/x-matroska",
                  ".webp": "image/webp", ".avif": "image/avif", ".opus": "audio/ogg", ".flac": "audio/flac"}.items():
    mimetypes.add_type(mime, ext)


def _norm(path: str) -> str:
    return os.path.normcase(os.path.realpath(path))


def _inside(path: str, root: str) -> bool:
    p, r = _norm(path), _norm(root)
    return p == r or p.startswith(r.rstrip("\\/") + os.sep)


def denied() -> list[Path]:
    """Carpetas que no se ven desde el móvil aunque estén dentro de un lugar permitido (con «Todo el PC», o si el
    usuario tiene sus carpetas dentro de la personal)."""
    home = Path.home()
    out = [brand.DATA_DIR, home / "AppData", home / ".ssh", home / ".aws", home / ".azure", home / ".gnupg",
           home / ".config", home / ".docker", home / ".kube"]
    for var in ("SystemRoot", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "APPDATA", "LOCALAPPDATA"):
        if os.environ.get(var):
            out.append(Path(os.environ[var]))
    return out


def safe_name(name: str) -> str:
    """Nombre de archivo que viene del móvil, sin rutas, sin caracteres que Windows no admite y sin los de control de
    dirección del texto (con U+202E, «foto‮gpj.exe» se ve como «fotoexe.jpg»)."""
    name = os.path.basename((name or "").replace("\\", "/")).strip()
    name = "".join("_" if c in files.INVALID_CHARS or ord(c) < 32 or unicodedata.category(c) in ("Cf", "Zl", "Zp") else c
                   for c in name).strip(" .")
    stem = name.split(".")[0].upper()
    if not name or stem in files.RESERVED:
        name = f"archivo-{time.strftime('%Y%m%d-%H%M%S')}{os.path.splitext(name)[1]}"
    return name[:180]


def unique(folder: Path, name: str) -> Path:
    stem, suffix = os.path.splitext(name)
    for n in range(10000):
        cand = folder / (name if n == 0 else f"{stem} ({n}){suffix}")
        if not cand.exists():
            return cand
    raise OSError(_("Demasiados archivos con el mismo nombre"))


def device_name(agent: str) -> str:
    a = agent or ""
    for key, label in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Macintosh", "Mac"),
                       ("Windows", "Windows"), ("Linux", "Linux")):
        if key in a:
            return label
    return _("Dispositivo")


# Tailscale ---------------------------------------------------------------------------------------------
def tailscale_exe() -> str | None:
    found = shutil.which("tailscale")
    if found:
        return found
    for cand in (r"C:\Program Files\Tailscale\tailscale.exe", r"C:\Program Files (x86)\Tailscale\tailscale.exe"):
        if os.path.isfile(cand):
            return cand
    return None


def _ts(*args: str, timeout: float = 8) -> tuple[int, str]:
    exe = tailscale_exe()
    if not exe:
        return 127, _("Tailscale no está instalado.")
    try:
        out = subprocess.run([exe, *args], capture_output=True, text=True, encoding="utf-8", errors="replace",
                             timeout=timeout, creationflags=NO_WINDOW, stdin=subprocess.DEVNULL)
        return out.returncode, (out.stdout or "") + (out.stderr or "")
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)


def tailscale_state(local_port: int) -> dict[str, Any]:
    """¿Está Tailscale? ¿Conectado? ¿Publica ya este puerto? Para la sección de Ajustes."""
    info: dict[str, Any] = {"installed": bool(tailscale_exe()), "running": False, "dns": "", "ip": "",
                            "serving": False, "https_port": None, "url": "", "used_ports": []}
    if not info["installed"]:
        return info
    code, out = _ts("status", "--json", timeout=5)
    try:
        data = json.loads(out[out.index("{"):]) if "{" in out else {}
    except ValueError:
        data = {}
    me = data.get("Self") or {}
    info["running"] = data.get("BackendState") == "Running"
    info["dns"] = (me.get("DNSName") or "").rstrip(".")
    info["ip"] = next((ip for ip in me.get("TailscaleIPs") or [] if "." in ip), "")
    if not info["running"]:
        return info
    code, out = _ts("serve", "status", "--json", timeout=5)
    try:
        serve = json.loads(out[out.index("{"):]) if "{" in out else {}
    except ValueError:
        serve = {}
    target = f"127.0.0.1:{local_port}"
    funnel = serve.get("AllowFunnel") or {}
    info["funnel"] = False
    for hostport, conf in (serve.get("Web") or {}).items():
        port = int(hostport.rsplit(":", 1)[1]) if ":" in hostport else 443
        info["used_ports"].append(port)
        for handler in (conf.get("Handlers") or {}).values():
            proxy = str(handler.get("Proxy") or "")
            if target in proxy or f"localhost:{local_port}" in proxy:
                info["serving"] = True
                info["https_port"] = port
                info["funnel"] = info["funnel"] or bool(funnel.get(hostport))
    for port in (serve.get("TCP") or {}):
        try:
            info["used_ports"].append(int(port))
        except ValueError:
            pass
    if info["serving"] and info["dns"]:
        p = info["https_port"]
        info["url"] = f"https://{info['dns']}" + ("" if p == 443 else f":{p}") + "/"
    return info


def tailscale_serve(local_port: int, on: bool) -> dict[str, Any]:
    state = tailscale_state(local_port)
    if not state["installed"]:
        return {"ok": False, "error": _("Tailscale no está instalado en este PC."), "tailscale": state}
    if not state["running"]:
        return {"ok": False, "error": _("Tailscale no está conectado. Ábrelo e inicia sesión."), "tailscale": state}
    if on:
        if state["serving"]:
            return {"ok": True, "tailscale": state}
        port = next((p for p in HTTPS_PORTS if p not in state["used_ports"]), None)
        if port is None:
            return {"ok": False, "error": _("Todos los puertos HTTPS de Tailscale de este PC están ocupados."), "tailscale": state}
        code, out = _ts("serve", "--bg", f"--https={port}", f"http://127.0.0.1:{local_port}", timeout=30)
    else:
        if not state["serving"]:
            return {"ok": True, "tailscale": state}
        code, out = _ts("serve", f"--https={state['https_port']}", "off", timeout=15)
    state = tailscale_state(local_port)
    if code != 0 or (on and not state["serving"]):
        msg = out.strip().splitlines()
        hint = next((line for line in msg if "https://" in line and "login.tailscale.com" in line), "")
        text = _("Tailscale no ha podido publicar Navaja.")
        if "HTTPS" in out and ("enable" in out.lower() or "not enabled" in out.lower()):
            text = _("Activa los certificados HTTPS en la consola de Tailscale (DNS → HTTPS Certificates) y vuelve a intentarlo.")
        return {"ok": False, "error": text, "detail": (hint or " ".join(msg[-3:]))[:400], "tailscale": state}
    return {"ok": True, "tailscale": state}


# Iconos de la PWA -------------------------------------------------------------------------------------
_MARK = [  # la hoja de cúter del logo (ui/index.html, .brand-mark), en una caja de 32 × 32
    [(3.09, 21.74), (8.85, 17.24), (7.67, 26.86), (1.91, 31.36)],
    [(10.29, 16.11), (13.80, 13.37), (12.62, 22.99), (9.11, 25.73)],
    [(15.24, 12.24), (18.75, 9.50), (17.57, 19.12), (14.06, 21.87)],
    [(20.19, 8.38), (23.70, 5.63), (22.52, 15.25), (19.01, 18.00)],
    [(25.14, 4.51), (30.09, 0.64), (28.91, 10.26), (23.96, 14.13)],
]


def app_icon(size: int) -> bytes:
    """Icono cuadrado (sirve como «maskable»: la marca queda dentro del 60 % central)."""
    from PIL import Image, ImageDraw

    big = size * 4
    im = Image.new("RGB", (big, big), (11, 11, 12))
    draw = ImageDraw.Draw(im)
    scale = big * 0.56 / 32
    off = (big - 32 * scale) / 2
    for poly in _MARK:
        draw.polygon([(off + x * scale, off + y * scale) for x, y in poly], fill=(237, 237, 235))
    im = im.resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


# Servidor ---------------------------------------------------------------------------------------------
class _Server(ThreadingHTTPServer):
    """En Windows, SO_REUSEADDR deja que otro programa escuche en el mismo puerto y se quede con las conexiones.
    Con SO_EXCLUSIVEADDRUSE el puerto es solo nuestro."""

    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self) -> None:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Remote:
    """Estado del acceso remoto. `host` es la Api de la app (catalog, submit, jobs, cancel, thumbnail)."""

    def __init__(self, host: Any, data_dir: Path, port: int = brand.REMOTE_PORT) -> None:
        self.host = host
        self.port = port
        self.file = data_dir / "remoto.json"
        self._lock = threading.RLock()
        self._httpd: ThreadingHTTPServer | None = None
        self._pair: dict[str, Any] | None = None
        self._fails: list[float] = []
        self._remote_jobs: dict[str, str] = {}  # trabajo -> móvil que lo lanzó
        self._icons: dict[int, bytes] = {}
        self._swept = 0.0
        self._places: tuple[float, str, list[dict[str, Any]]] | None = None
        self.error = ""
        data = self._read()
        self.key = bytes.fromhex(data.get("key") or secrets.token_hex(32))
        self.devices: dict[str, dict[str, Any]] = data.get("devices") or {}
        self.enabled = bool(data.get("enabled", False))
        self.scope = data.get("scope") if data.get("scope") in ("user", "all") else "user"
        if not data.get("key"):
            self._save()

    # Persistencia
    def _read(self) -> dict[str, Any]:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _save(self) -> None:
        with self._lock:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"key": self.key.hex(), "enabled": self.enabled, "scope": self.scope,
                                       "devices": self.devices}, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, self.file)

    # Encendido
    @property
    def running(self) -> bool:
        return self._httpd is not None

    def start(self) -> bool:
        with self._lock:
            if self._httpd:
                return True
            try:
                httpd = _Server(("127.0.0.1", self.port), _handler(self))
            except OSError as e:
                self.error = msg("El puerto {port} está ocupado por otro programa ({value2}).", port=self.port, value2=e.strerror or e)
                return False
            httpd.daemon_threads = True
            self._httpd = httpd
            self.error = ""
            threading.Thread(target=httpd.serve_forever, name="navaja-remote", daemon=True).start()
            threading.Thread(target=self.sweep, name="navaja-remote-sweep", daemon=True).start()
            return True

    def stop(self) -> None:
        with self._lock:
            httpd, self._httpd = self._httpd, None
        if httpd:
            httpd.shutdown()
            httpd.server_close()

    def set_enabled(self, on: bool) -> bool:
        self.enabled = bool(on)
        self._save()
        if on:
            return self.start()
        self.stop()
        return True

    def set_scope(self, scope: str) -> None:
        self.scope = "all" if scope == "all" else "user"
        self._save()

    # Vincular
    def pair_start(self) -> dict[str, Any]:
        with self._lock:
            self._pair = {"code": f"{secrets.randbelow(10**6):06d}", "token": secrets.token_urlsafe(24),
                          "expires": time.time() + PAIR_TTL}
            # Los fallos cuentan por código: otro dispositivo de la red no puede dejar bloqueado el siguiente.
            self._fails = []
            return dict(self._pair)

    def pair_cancel(self) -> None:
        with self._lock:
            self._pair = None

    def pairing(self) -> dict[str, Any] | None:
        with self._lock:
            if self._pair and self._pair["expires"] < time.time():
                self._pair = None
            return dict(self._pair) if self._pair else None

    def try_pair(self, code: str, token: str, name: str) -> tuple[int, dict[str, Any], str | None]:
        """(código HTTP, respuesta, token de sesión nuevo)."""
        with self._lock:
            now = time.time()
            self._fails = [t for t in self._fails if now - t < 600]
            if len(self._fails) >= MAX_FAILS:
                return 429, {"error": _("Demasiados intentos. Espera unos minutos.")}, None
            p = self.pairing()
            ok = bool(p) and ((code and hmac.compare_digest(str(code).strip().encode(), p["code"].encode()))
                              or (token and hmac.compare_digest(str(token).strip().encode(), p["token"].encode())))
            if not ok:
                self._fails.append(now)
                return 401, {"error": _("Código incorrecto o caducado. Pide uno nuevo en el PC.")}, None
            self._pair = None
            session = secrets.token_urlsafe(32)
            did = "d_" + secrets.token_hex(4)
            clean = re.sub(r"\s+", " ", str(name or "")).strip()[:40] or _("Dispositivo")
            self.devices[did] = {"name": clean, "hash": self._hash(session), "created": now, "last_seen": now}
            self._save()
        host_emit = getattr(self.host, "emit", None)
        if host_emit:
            host_emit("remote", {"paired": clean})
        return 200, {"ok": True, "device": {"id": did, "name": clean}}, session

    @staticmethod
    def _hash(session: str) -> str:
        return hashlib.sha256(session.encode()).hexdigest()

    def device_for(self, session: str | None) -> str | None:
        if not session:
            return None
        h = self._hash(session)
        now = time.time()
        with self._lock:
            for did, d in list(self.devices.items()):
                if hmac.compare_digest(d.get("hash", ""), h):
                    if now - d.get("last_seen", d.get("created", now)) > SESSION_IDLE:
                        self.devices.pop(did)
                        self._save()
                        return None
                    if now - d.get("last_seen", 0) > 60:
                        d["last_seen"] = now
                        self._save()
                    return did
        return None

    def revoke(self, did: str) -> None:
        """Quita un dispositivo. Cambia también la clave de los enlaces: los que tuviera ese móvil dejan de valer."""
        with self._lock:
            if self.devices.pop(did, None) is not None:
                self.key = secrets.token_bytes(32)
                self._save()
            running = [j for j, owner in self._remote_jobs.items() if owner == did]
        for job_id in running:
            self.host.cancel(job_id)  # los que ya terminaron no se enteran: cancelar es inofensivo

    # Carpetas
    def places(self) -> list[dict[str, Any]]:
        """Donde se puede entrar desde el móvil. Se pide en cada enlace firmado: 30 s de caché."""
        with self._lock:
            cached = self._places
            if cached and time.time() - cached[0] < 30 and cached[1] == self.scope:
                return cached[2]
        out = self._places_now()
        with self._lock:
            self._places = (time.time(), self.scope, out)
        return out

    def _places_now(self) -> list[dict[str, Any]]:
        # La carpeta personal entera no: dentro están AppData (contraseñas del navegador, los ajustes de Navaja), .ssh…
        out = [p for p in files.known_folders() if p.get("path") and p.get("icon") != "house"]
        out.append({"name": "Desde el móvil", "path": str(self.inbox()), "icon": "smartphone"})
        if self.scope == "all":
            for d in files.drives():
                if d["kind"] in ("fixed", "removable", "network"):
                    label = d["label"] or msg("Unidad" if d["kind"] != "removable" else "Extraíble")
                    out.append({"name": msg("{label} ({drive})", label=label, drive=d["path"].rstrip(chr(92))),
                                "path": d["path"], "icon": "hard-drive"})
        return out

    def place_view(self, place: dict[str, Any]) -> dict[str, Any]:
        name = place["name"]
        return {**place, "name": _(name) if isinstance(name, str) else render(name)}

    def _downloads(self) -> Path:
        if os.environ.get("NAVAJA_REMOTE_DIR"):  # pruebas: otra carpeta en lugar de Descargas
            return Path(os.environ["NAVAJA_REMOTE_DIR"])
        for p in files.known_folders():
            if p.get("icon") == "download":
                return Path(p["path"])
        return Path.home() / "Downloads"

    def inbox(self) -> Path:
        p = self._downloads() / brand.NAME / "Desde el móvil"
        p.mkdir(parents=True, exist_ok=True)
        return p

    def outbox(self) -> Path:
        p = self._downloads() / brand.NAME / "Para el móvil"
        p.mkdir(parents=True, exist_ok=True)
        return p

    def allowed(self, path: str) -> bool:
        if not path or not os.path.isabs(path) or path.startswith("\\\\"):
            return False
        if self.ours(path):  # la bandeja de entrada y la de salida, estén donde estén
            return True
        if any(_inside(path, str(d)) for d in denied()):
            return False
        return any(_inside(path, p["path"]) for p in self.places()) or _inside(path, str(self.outbox()))

    def ours(self, path: str) -> bool:
        return _inside(path, str(self.inbox())) or _inside(path, str(self.outbox()))

    def sweep(self) -> None:
        """Lo que llegó del móvil o se preparó para él y tiene más de KEEP_DAYS días va a la Papelera."""
        while self._httpd is not None:
            if time.time() - self._swept > 3600:
                self._swept = time.time()
                limit = time.time() - KEEP_DAYS * 86400
                old = []
                for folder in (self.inbox(), self.outbox()):
                    try:
                        old += [str(p) for p in folder.iterdir() if p.is_file() and p.stat().st_mtime < limit]
                    except OSError:
                        pass
                if old:
                    try:
                        files.trash(old, quiet=True)
                    except Exception:  # noqa: BLE001 - se reintenta dentro de una hora
                        pass
            time.sleep(60)

    # Enlaces firmados: valen sin sesión (el visor de iOS pide los archivos sin cookie), así que caducan (LINK_TTL) y
    # quitar un móvil cambia la clave, con lo que dejan de valer todos los que se dieron antes.
    def sign(self, path: str, exp: int) -> str:
        return hmac.new(self.key, f"{_norm(path)}|{exp}".encode("utf-8"), hashlib.sha256).hexdigest()[:32]

    def signed(self, path: str) -> str:
        """`p=…&e=…&k=…` para un archivo. La caducidad se redondea a la hora: el enlace no cambia en cada listado."""
        exp = (int(time.time()) // 3600 + 1) * 3600 + LINK_TTL
        return f"p={quote(path)}&e={exp}&k={self.sign(path, exp)}"

    def check_link(self, path: str, exp: str, sig: str) -> bool:
        try:
            when = int(exp)
        except ValueError:
            return False
        return when >= time.time() and hmac.compare_digest(sig, self.sign(path, when)) and self.allowed(path)

    def file_url(self, path: str, download: bool = False) -> str:
        return f"/f?{self.signed(path)}" + ("&dl=1" if download else "")

    def entry(self, path: str) -> dict[str, Any]:
        """Un archivo como lo ve el móvil (resultados de trabajos y subidas)."""
        p = Path(path)
        is_dir = p.is_dir()
        try:
            st = p.stat()
            size, mtime = (0 if is_dir else st.st_size), st.st_mtime
            cloud = bool(getattr(st, "st_file_attributes", 0) & files.CLOUD_ONLY)
        except OSError:
            size, mtime, cloud = 0, 0, False
        kind = None if is_dir else kind_of(p)
        e: dict[str, Any] = {"name": p.name or path, "path": str(p), "dir": is_dir, "size": size, "mtime": mtime,
                             "ext": "" if is_dir else p.suffix.lower().lstrip("."), "kind": kind, "cloud": cloud}
        if not is_dir:
            self._links(e)
        return e

    def _links(self, e: dict[str, Any]) -> None:
        e["trashable"] = self.ours(e["path"])  # solo lo que va y viene del móvil se puede borrar desde él
        e["url"] = self.file_url(e["path"])
        e["dl"] = self.file_url(e["path"], True)
        if e["kind"] in THUMB_KINDS and not e["cloud"]:
            e["thumb"] = f"/thumb?{self.signed(e['path'])}"

    def listing(self, path: str) -> tuple[int, dict[str, Any]]:
        if not self.allowed(path):
            return 403, {"error": _("Esa carpeta no se puede ver desde el móvil.")}
        res = files.list_dir(path)
        if not res.get("ok"):
            return 404, {"error": res.get("error") or _("No se puede abrir la carpeta.")}
        entries = []
        for name, flags, size, mtime in res["items"]:
            if flags & (files.F_HIDDEN | files.F_SYSTEM) or name.startswith(("~$", ".")):
                continue
            is_dir = bool(flags & files.F_DIR)
            full = os.path.join(res["path"], name)
            kind = None if is_dir else kind_of(name)
            e = {"name": name, "path": full, "dir": is_dir, "size": size, "mtime": mtime,
                 "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."), "kind": kind,
                 "cloud": bool(flags & files.F_CLOUD)}
            if not is_dir:
                self._links(e)
            entries.append(e)
        entries.sort(key=lambda e: (not e["dir"], e["name"].casefold()))
        truncated = len(entries) > 3000
        place = next((p for p in self.places() if _norm(p["path"]) == _norm(res["path"])), None)
        parent = res.get("parent")
        if place or not parent or not self.allowed(parent):
            parent = None
        return 200, {"path": res["path"], "name": self.place_view(place)["name"] if place else os.path.basename(res["path"].rstrip("\\")) or res["path"],
                     "parent": parent, "entries": entries[:3000], "truncated": truncated}

    # Catálogo y trabajos
    def catalog(self) -> dict[str, Any]:
        data = self.host.catalog()
        ops = [op for op in data["operations"] if not op.get("hidden") and not op.get("internet")]
        for op in ops:
            op["options"] = [o for o in op.get("options") or [] if o.get("type") != "folder"]
        kinds = {k: v for k, v in data["kinds"].items() if k in KINDS}
        return {"kinds": kinds, "operations": ops}

    def submit(self, body: dict[str, Any], device: str = "") -> tuple[int, dict[str, Any]]:
        op_id = str(body.get("op") or "")
        inputs = [str(p) for p in body.get("inputs") or [] if isinstance(p, str)]
        if not inputs:
            return 400, {"error": _("No has elegido ningún archivo.")}
        if len(inputs) > 500:
            return 400, {"error": _("Demasiados archivos de una vez (500 como máximo).")}
        bad = [p for p in inputs if not self.allowed(p) or not os.path.isfile(p)]
        if bad:
            return 403, {"error": _("No se puede usar «{value}» desde el móvil.", value=os.path.basename(bad[0]))}
        visible = {o["id"] for o in self.catalog()["operations"]}
        op = REGISTRY.get(op_id)
        if op is None or op_id not in visible:
            return 400, {"error": _("Esa operación no está disponible desde el móvil.")}
        if any(not op.accepts_path(p) for p in inputs):
            return 400, {"error": _("{label} no admite alguno de esos archivos.", label=_(op.label))}
        sent = body.get("opts") if isinstance(body.get("opts"), dict) else {}
        try:
            target = op.check_target(body.get("target") or None, inputs)
            opts = op.clean_opts(sent)
        except ValueError as e:
            return 400, {"error": str(e)}
        opts["_remote"] = True  # los motores lo miran (Pandoc con --sandbox)
        # Desde el móvil nunca se reemplaza un archivo existente, diga lo que diga el ajuste del escritorio.
        dest = ({"mode": "folder", "folder": str(self.outbox())} if body.get("dest", "inbox") == "inbox"
                else {"mode": "same"}) | {"overwrite": False}
        res = self.host.submit(op_id, inputs, target, opts, dest)
        if not res.get("ok"):
            return 400, {"error": res.get("error") or _("No se ha podido empezar.")}
        with self._lock:
            for j in res["jobs"]:
                self._remote_jobs[j["id"]] = device
        return 200, {"jobs": [self.job_view(j) for j in res["jobs"]]}

    def job_view(self, j: dict[str, Any]) -> dict[str, Any]:
        outputs = [self.entry(p) for p in j.get("outputs") or [] if os.path.exists(p) and self.allowed(p)]
        return {"id": j["id"], "op": j.get("op"), "label": j.get("label"), "status": j.get("status"),
                "progress": j.get("progress"), "message": j.get("message") or "", "error": j.get("error") or "",
                "remote": j["id"] in self._remote_jobs,
                "inputs": [{"name": os.path.basename(p), "path": p} for p in j.get("inputs") or []],
                "outputs": outputs, "created": j.get("created"), "finished": j.get("finished")}

    def jobs(self) -> list[dict[str, Any]]:
        """Los de esta sesión, también los lanzados en el PC, pero solo si sus archivos se pueden ver desde el móvil."""
        out = []
        for j in self.host.jobs():
            if j["id"] in self._remote_jobs or all(self.allowed(p) for p in j.get("inputs") or []):
                out.append(self.job_view(j))
            if len(out) >= 50:
                break
        return out

    def thumb(self, path: str, size: int) -> bytes | None:
        url = self.host.thumbnail(path, max(64, min(512, size)))
        if not url or "," not in url:
            return None
        return base64.b64decode(url.split(",", 1)[1])

    def icon(self, size: int) -> bytes:
        if size not in self._icons:
            self._icons[size] = app_icon(size)
        return self._icons[size]

    def status(self) -> dict[str, Any]:
        p = self.pairing()
        ts = tailscale_state(self.port) if self.enabled else {"installed": bool(tailscale_exe())}
        url = ts.get("url") or ""
        pair = None
        if p:
            pair = {"code": p["code"], "expires": p["expires"], "qr": qr_svg(f"{url}#pair={p['token']}") if url else ""}
        return {"enabled": self.enabled, "running": self.running, "error": render(self.error), "port": self.port,
                "funnel": bool(ts.get("funnel")),
                "local": f"http://127.0.0.1:{self.port}/", "scope": self.scope, "tailscale": ts, "pairing": pair,
                "inbox": str(self.inbox()), "outbox": str(self.outbox()), "keep_days": KEEP_DAYS,
                "pc": socket.gethostname(),
                "devices": sorted(({"id": k, "name": v["name"], "created": v.get("created"), "last_seen": v.get("last_seen")}
                                   for k, v in self.devices.items()), key=lambda d: -(d["last_seen"] or 0))}


def qr_svg(text: str) -> str:
    try:
        import segno
    except ImportError:
        return ""
    return segno.make(text, error="m").svg_inline(scale=5, border=2, dark="#0b0b0c", light="#ffffff")


# HTTP ---------------------------------------------------------------------------------------------------
def _handler(remote: Remote):
    class Handler(BaseHTTPRequestHandler):
        server_version = brand.NAME
        protocol_version = "HTTP/1.1"
        timeout = 120  # una conexión que no manda nada no se queda con un hilo para siempre

        def version_string(self) -> str:
            return brand.NAME  # sin la versión de Python

        def log_message(self, fmt, *args):  # con pythonw no hay consola: stderr es None
            pass

        # Utilidades
        def send(self, code: int, body: bytes | str = b"", ctype: str = "text/plain; charset=utf-8",
                 extra: dict[str, str] | None = None) -> None:
            body = body.encode("utf-8") if isinstance(body, str) else body
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def json(self, data: Any, code: int = 200, extra: dict[str, str] | None = None) -> None:
            self.send(code, json.dumps(data, ensure_ascii=False), "application/json; charset=utf-8",
                      {"Cache-Control": "no-store", **(extra or {})})

        def static(self, path: Path, cache: str = "no-cache") -> None:
            if not path.is_file():
                return self.send(404, _("No existe"))
            ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            if path.suffix in (".html", ".css", ".js", ".webmanifest"):
                ctype += "; charset=utf-8"
            extra = {"Cache-Control": cache}
            if path.suffix == ".html":
                extra["Content-Security-Policy"] = ("default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
                                                    "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; "
                                                    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
                extra["X-Frame-Options"] = "DENY"
            self.send(200, path.read_bytes(), ctype, extra)

        def host_ok(self) -> bool:
            host = (self.headers.get("Host") or "").strip().lower()
            name = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0].lstrip("[")
            if self.headers.get("Tailscale-Funnel-Request"):
                return False  # publicada en internet con Funnel: esta web es solo para tus dispositivos
            if name in ("127.0.0.1", "localhost") or name.endswith(".ts.net"):
                return True
            try:
                return ipaddress.ip_address(name) in TS_NET
            except ValueError:
                return False

        def session(self) -> str | None:
            c = cookies.SimpleCookie()
            try:
                c.load(self.headers.get("Cookie", ""))
            except cookies.CookieError:
                return None
            return c[COOKIE].value if COOKIE in c else None

        def device(self) -> str | None:
            return remote.device_for(self.session())

        def same_origin(self) -> bool:
            if self.headers.get("X-Navaja") != "1":
                return False
            origin = self.headers.get("Origin")
            if not origin or origin == "null":
                return origin is None
            return urlparse(origin).netloc.lower() == (self.headers.get("Host") or "").lower()

        def body_json(self) -> dict[str, Any]:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > 1 << 20:
                return {}
            try:
                data = json.loads(self.rfile.read(n).decode("utf-8"))
            except ValueError:
                return {}
            return data if isinstance(data, dict) else {}

        # GET
        def do_HEAD(self):
            self.do_GET()

        def request_language(self):
            return browser_language(self.headers.get("Accept-Language"))

        @in_language(request_language)
        def do_GET(self):
            if not self.host_ok():
                return self.send(421, _("Host no válido"))
            u = urlparse(self.path)
            path, q = u.path, parse_qs(u.query)
            arg = lambda k, d="": (q.get(k) or [d])[0]  # noqa: E731
            if path.startswith("/fonts/"):
                name = unquote(path[len("/fonts/"):])
                if not re.fullmatch(r"[A-Za-z0-9_.-]+\.woff2", name):  # «X:archivo» sería otra unidad
                    return self.send(404, _("No existe"))
                return self.static(FONTS / name, "max-age=31536000, immutable")
            if path in ("/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.png"):
                size = {"/icon-512.png": 512, "/icon-192.png": 192}.get(path, 180)
                return self.send(200, remote.icon(size), "image/png", {"Cache-Control": "max-age=86400"})
            if path == "/i18n.js":
                return self.static(brand.ROOT / "ui" / "js" / "i18n.js")
            if path in ("/i18n/es.json", "/i18n/en.json"):
                return self.static(brand.ROOT / "ui" / path.lstrip("/"))
            if path in ("/app.js", "/app.css", "/sw.js", "/manifest.webmanifest", "/pair.js"):
                extra_path = UI / path.lstrip("/")
                if path == "/sw.js":
                    return self.static(extra_path, "no-cache")
                return self.static(extra_path)
            if path == "/f":
                p = arg("p")  # parse_qs ya lo ha decodificado
                if not remote.check_link(p, arg("e"), arg("k")):
                    return self.send(403, _("Enlace no válido o caducado"))
                return self.serve_file(Path(p), "dl" in q)
            if path == "/thumb":
                p = arg("p")
                if not remote.check_link(p, arg("e"), arg("k")):
                    return self.send(403, _("Enlace no válido o caducado"))
                try:
                    size = int(arg("s", "160"))
                except ValueError:
                    size = 160
                data = remote.thumb(p, size)
                if not data:
                    return self.send(404, _("Sin miniatura"))
                ctype = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
                return self.send(200, data, ctype, {"Cache-Control": "private, max-age=86400"})
            did = self.device()
            if path in ("/", "/index.html"):
                return self.static(UI / ("index.html" if did else "pair.html"))
            if path == "/pair.html":
                return self.static(UI / "pair.html")
            if not path.startswith("/api/"):
                return self.send(404, _("No existe"))
            if not did:
                return self.json({"error": _("Sin sesión")}, 401)
            if path == "/api/info":
                lic = getattr(remote.host, "license_status", None)
                licensed = bool(lic().get("valid")) if lic else True
                return self.json({"name": brand.NAME, "version": brand.VERSION, "pc": socket.gethostname(),
                                  "device": {"id": did, "name": remote.devices.get(did, {}).get("name", "")},
                                  "upload_max": UPLOAD_MAX, "licensed": licensed})
            if path == "/api/catalog":
                return self.json(remote.catalog())
            if path == "/api/places":
                return self.json({"places": [remote.place_view(p) for p in remote.places()], "inbox": str(remote.inbox())})
            if path == "/api/list":
                code, data = remote.listing(arg("path"))
                return self.json(data, code)
            if path == "/api/jobs":
                return self.json({"jobs": remote.jobs()})
            return self.json({"error": _("No existe")}, 404)

        # POST
        @in_language(request_language)
        def do_POST(self):
            if not self.host_ok():
                self.close_connection = True  # el cuerpo no se lee: la conexión no se puede reutilizar
                return self.send(421, _("Host no válido"))
            if not self.same_origin():
                self.close_connection = True
                return self.json({"error": _("Petición rechazada")}, 403)
            u = urlparse(self.path)
            path, q = u.path, parse_qs(u.query)
            if path == "/api/pair":
                body = self.body_json()
                name = body.get("name") or device_name(self.headers.get("User-Agent", ""))
                code, data, session = remote.try_pair(str(body.get("code") or ""), str(body.get("token") or ""), name)
                secure = "; Secure" if (self.headers.get("Host") or "").split(":")[0].lower().endswith(".ts.net") else ""
                extra = ({"Set-Cookie": f"{COOKIE}={session}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax{secure}"}
                         if session else None)
                return self.json(data, code, extra)
            did = self.device()
            if not did:
                self.close_connection = True
                return self.json({"error": _("Sin sesión")}, 401)
            if path == "/api/logout":
                remote.revoke(did)
                return self.json({"ok": True}, 200, {"Set-Cookie": f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"})
            if path == "/api/upload":
                return self.upload((q.get("name") or [""])[0])
            if path == "/api/jobs":
                code, data = remote.submit(self.body_json(), did)
                return self.json(data, code)
            m = re.fullmatch(r"/api/jobs/([\w-]+)/cancel", path)
            if m:
                remote.host.cancel(m.group(1))
                return self.json({"ok": True})
            if path == "/api/trash":
                p = str(self.body_json().get("path") or "")
                if not p or not remote.ours(p) or not os.path.isfile(p):
                    return self.json({"error": _("Solo se pueden borrar los archivos que van y vienen del móvil.")}, 403)
                try:
                    res = files.trash([p], quiet=True)
                except Exception as e:  # noqa: BLE001
                    res = {"ok": False, "error": str(e)}
                if not res.get("ok") or os.path.exists(p):
                    return self.json({"error": res.get("error") or _("No se ha podido borrar.")}, 500)
                return self.json({"ok": True})
            return self.json({"error": _("No existe")}, 404)

        def upload(self, raw_name: str) -> None:
            try:
                length = int(self.headers.get("Content-Length") or -1)
            except ValueError:
                length = -1
            if length < 0:
                return self.json({"error": _("Falta el tamaño del archivo.")}, 411)
            if length > UPLOAD_MAX:
                self.close_connection = True
                return self.json({"error": _("El archivo es demasiado grande.")}, 413)
            name = safe_name(raw_name)  # parse_qs ya lo ha decodificado
            if os.path.splitext(name)[1].lower().lstrip(".") in BLOCKED_UPLOADS:
                self.close_connection = True
                return self.json({"error": _("Por seguridad, desde el móvil no se pueden subir programas ni accesos directos.")}, 415)
            folder = remote.inbox()
            try:
                free = shutil.disk_usage(folder).free
            except OSError:
                free = 0
            if free - length < DISK_RESERVE:
                self.close_connection = True
                return self.json({"error": _("No queda sitio en el disco del PC para este archivo.")}, 507)
            with remote._lock:
                final = unique(folder, name)
                final.touch()  # reserva el nombre
            part = final.with_name(f"{final.name}.{secrets.token_hex(4)}.part")
            left = length
            try:
                with open(part, "wb") as f:
                    while left > 0:
                        chunk = self.rfile.read(min(1 << 20, left))
                        if not chunk:
                            break
                        f.write(chunk)
                        left -= len(chunk)
                if left:
                    raise ConnectionError("subida incompleta")
                os.replace(part, final)
            except (OSError, ConnectionError):
                for p in (part, final):
                    try:
                        p.unlink()
                    except OSError:
                        pass
                self.close_connection = True
                return self.json({"error": _("La subida se ha cortado.")}, 400)
            return self.json({"file": remote.entry(str(final))})

        def serve_file(self, p: Path, download: bool) -> None:
            if not p.is_file():
                return self.send(404, _("No existe"))
            size = p.stat().st_size
            start, end, code = 0, size - 1, 200
            m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else size - 1
                else:
                    start = max(0, size - int(m.group(2)))
                end = min(end, size - 1)
                if start > end:
                    return self.send(416, "", extra={"Content-Range": f"bytes */{size}"})
                code = 206
            length = max(0, end - start + 1)
            guess = mimetypes.guess_type(p.name)[0] or ""
            inline = guess in SAFE_INLINE or guess.startswith(("video/", "audio/"))
            download = download or not inline
            ctype = guess if inline else "application/octet-stream"
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            if guess != "application/pdf":  # el visor de PDF de Chrome no funciona con sandbox
                self.send_header("Content-Security-Policy", "default-src 'none'; img-src 'self'; media-src 'self'; sandbox")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "private, max-age=600")
            self.send_header("X-Content-Type-Options", "nosniff")
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            disposition = "attachment" if download else "inline"
            self.send_header("Content-Disposition", f"{disposition}; filename*=UTF-8''{quote(p.name)}")
            self.end_headers()
            if self.command == "HEAD":
                return
            try:
                with open(p, "rb") as f:
                    f.seek(start)
                    left = length
                    while left > 0:
                        chunk = f.read(min(1 << 20, left))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        left -= len(chunk)
            except (ConnectionError, OSError):
                self.close_connection = True

    return Handler
