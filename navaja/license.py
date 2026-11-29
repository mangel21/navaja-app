"""Licencia: activar, comprobar y liberar una clave de Lemon Squeezy.

Navaja funciona entera sin licencia (como Sublime Text): sin clave solo se ve un aviso discreto. Con clave, la app
habla con la API pública de licencias de Lemon Squeezy (https://docs.lemonsqueezy.com/api/license-api) al activarla
y, después, como mucho una vez por semana para saber si sigue en vigor (una devolución la desactiva). Si no hay
internet, la licencia activada sigue valiendo. Solo se envían la clave y el nombre del equipo.
"""
from __future__ import annotations

import json
import os
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from . import brand

API = "https://api.lemonsqueezy.com/v1/licenses"
RECHECK = 7 * 86400
NAG_AFTER_DAYS = 14  # sin licencia, el recordatorio empieza a las dos semanas de uso


class LicenseError(Exception):
    pass


def _post(action: str, data: dict[str, str], timeout: float = 12) -> dict[str, Any]:
    req = urllib.request.Request(
        f"{API}/{action}", data=urllib.parse.urlencode(data).encode(), method="POST",
        headers={"Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded",
                 "User-Agent": f"{brand.NAME}/{brand.VERSION}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - URL fija
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:  # la API responde 4xx con un JSON que explica el error
        try:
            return json.loads(e.read().decode("utf-8"))
        except ValueError:
            raise LicenseError(f"La tienda ha respondido con un error ({e.code}).") from e
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise LicenseError("No hay conexión con la tienda. Inténtalo con internet.") from e


def _hint(key: str) -> str:
    k = key.strip()
    return f"{k[:4]}…{k[-4:]}" if len(k) > 10 else "…"


def _ours(meta: dict[str, Any]) -> bool:
    """Una clave de otra tienda de Lemon Squeezy también «valida»: hay que mirar que sea de Navaja."""
    store, product = brand.LEMON_STORE_ID, brand.LEMON_PRODUCT_ID
    if store and str(meta.get("store_id")) != str(store):
        return False
    if product and str(meta.get("product_id")) != str(product):
        return False
    return True


class License:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "licencia.json"
        self._lock = threading.Lock()
        self.data = self._read()
        if not self.data.get("first_run"):
            self.data["first_run"] = time.time()
            self._save()

    def _read(self) -> dict[str, Any]:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _save(self) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.file)

    def status(self) -> dict[str, Any]:
        d = self.data
        valid = bool(d.get("key") and d.get("instance_id") and d.get("state") == "active")
        days = int((time.time() - d.get("first_run", time.time())) / 86400)
        return {"valid": valid, "state": d.get("state") or "trial", "name": d.get("name", ""),
                "email": d.get("email", ""), "product": d.get("product", ""), "key_hint": _hint(d["key"]) if d.get("key") else "",
                "activations": d.get("activations"), "limit": d.get("limit"), "days": days,
                "nag": not valid and days >= NAG_AFTER_DAYS, "store": brand.STORE_URL, "error": d.get("error", "")}

    def activate(self, key: str) -> dict[str, Any]:
        key = (key or "").strip()
        if len(key) < 8:
            return {"ok": False, "error": "Esa clave es demasiado corta. Cópiala entera del correo de compra."}
        try:
            res = _post("activate", {"license_key": key, "instance_name": socket.gethostname()[:60] or brand.NAME})
        except LicenseError as e:
            return {"ok": False, "error": str(e)}
        if not res.get("activated"):
            return {"ok": False, "error": _explain(res.get("error"))}
        meta = res.get("meta") or {}
        if not _ours(meta):
            # La activación ya ocupa un hueco de esa clave ajena: se libera.
            try:
                _post("deactivate", {"license_key": key, "instance_id": (res.get("instance") or {}).get("id", "")})
            except LicenseError:
                pass
            return {"ok": False, "error": "Esa clave no es de Navaja."}
        lk = res.get("license_key") or {}
        with self._lock:
            self.data.update({"key": key, "instance_id": (res.get("instance") or {}).get("id"), "state": "active",
                              "name": meta.get("customer_name", ""), "email": meta.get("customer_email", ""),
                              "product": " · ".join(x for x in (meta.get("product_name"), meta.get("variant_name")) if x),
                              "activations": lk.get("activation_usage"), "limit": lk.get("activation_limit"),
                              "activated_at": time.time(), "checked_at": time.time(), "error": ""})
            self._save()
        return {"ok": True, "status": self.status()}

    def deactivate(self) -> dict[str, Any]:
        """Libera este equipo (para pasar la licencia a otro). Sin internet se borra solo aquí."""
        key, instance = self.data.get("key"), self.data.get("instance_id")
        warning = ""
        if key and instance:
            try:
                res = _post("deactivate", {"license_key": key, "instance_id": instance})
                if not res.get("deactivated"):
                    warning = _explain(res.get("error"))
            except LicenseError as e:
                warning = f"{e} Se ha quitado de este equipo, pero en la tienda sigue contando como activado."
        with self._lock:
            for k in ("key", "instance_id", "state", "name", "email", "product", "activations", "limit",
                      "activated_at", "checked_at", "error"):
                self.data.pop(k, None)
            self._save()
        return {"ok": True, "warning": warning, "status": self.status()}

    def recheck(self, force: bool = False) -> None:
        """Comprobación en segundo plano. Sin conexión no cambia nada."""
        d = self.data
        if not (d.get("key") and d.get("instance_id")):
            return
        if not force and time.time() - d.get("checked_at", 0) < RECHECK:
            return
        try:
            res = _post("validate", {"license_key": d["key"], "instance_id": d["instance_id"]})
        except LicenseError:
            return
        lk = res.get("license_key") or {}
        with self._lock:
            d["checked_at"] = time.time()
            if res.get("valid") and _ours(res.get("meta") or {}):
                d["state"], d["error"] = "active", ""
                d["activations"], d["limit"] = lk.get("activation_usage"), lk.get("activation_limit")
            else:
                d["state"] = "invalid"
                d["error"] = _explain(res.get("error") or f"estado: {lk.get('status', 'desconocido')}")
            self._save()


def _explain(error: Any) -> str:
    text = str(error or "").strip()
    low = text.lower()
    if "activation limit" in low:
        return "Esa clave ya está activada en el máximo de equipos. Libera uno desde su Navaja (Ajustes → Licencia)."
    if "not found" in low or "invalid" in low:
        return "Esa clave no existe. Revisa que esté entera."
    if "disabled" in low or "expired" in low or "refunded" in low:
        return "Esa licencia ya no está activa (devuelta o desactivada)."
    return text or "La tienda no ha aceptado la clave."
