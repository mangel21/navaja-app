"""Licencia: activar, comprobar y liberar una clave de Polar (polar.sh).

Navaja funciona entera sin licencia (como Sublime Text): sin clave solo se ve un aviso discreto. Con clave, la app
habla con la API de licencias de Polar para clientes (https://polar.sh/docs/features/benefits/license-keys), que no
necesita ningún token secreto dentro de la app: basta el número de la organización (brand.POLAR_ORG_ID). Lo hace al
activar y, después, como mucho una vez por semana para saber si sigue en vigor (una devolución la revoca). Si no hay
internet, la licencia activada sigue valiendo. Solo se envían la clave y el nombre del equipo.

Polar es el comerciante registrado: cobra, emite la factura y liquida el IVA. Lemon Squeezy, la opción del plan
inicial, dejó de admitir tiendas nuevas el 16-11-2026 (docs/LANZAMIENTO.md).
"""
from __future__ import annotations

import json
import os
import socket
import threading
import time
import urllib.error
import urllib.request
from dataclasses import asdict
from pathlib import Path
from typing import Any

from . import brand
from .i18n import Message, _, msg

RECHECK = 7 * 86400
NAG_AFTER_DAYS = 14  # sin licencia, el recordatorio empieza a las dos semanas de uso


class LicenseError(Exception):
    pass


def _post(action: str, data: dict[str, Any], timeout: float = 12) -> tuple[int, dict[str, Any]]:
    """(código HTTP, respuesta). Los 4xx de Polar traen un JSON con `detail` que explica el error."""
    req = urllib.request.Request(
        f"{brand.POLAR_API}/v1/customer-portal/license-keys/{action}", data=json.dumps(data).encode(), method="POST",
        headers={"Accept": "application/json", "Content-Type": "application/json",
                 "User-Agent": f"{brand.NAME}/{brand.VERSION}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - URL fija
            body = r.read().decode("utf-8")
            return r.status, (json.loads(body) if body.strip() else {})
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8"))
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise LicenseError(_("No hay conexión con la tienda. Inténtalo con internet.")) from e


def _hint(key: str) -> str:
    k = key.strip()
    return f"{k[:4]}…{k[-4:]}" if len(k) > 10 else "…"


def _ours(lk: dict[str, Any]) -> bool:
    """Las claves de otra organización ya las rechaza Polar; si hay un beneficio fijado, también debe coincidir."""
    if brand.POLAR_BENEFIT_ID and str(lk.get("benefit_id")) != str(brand.POLAR_BENEFIT_ID):
        return False
    return lk.get("status", "granted") == "granted"


def _explain(code: int, res: dict[str, Any]) -> Message:
    detail = res.get("detail")
    text = detail if isinstance(detail, str) else json.dumps(detail, ensure_ascii=False) if detail else ""
    low = text.lower()
    if "limit" in low and "activation" in low:
        return msg("Esa clave ya está activada en el máximo de equipos. Libera uno desde su Navaja (Ajustes → Licencia).")
    if code == 404 or "not found" in low:
        return msg("Esa clave no existe. Revisa que esté entera.")
    if "revoked" in low or "disabled" in low or "expired" in low or "not granted" in low:
        return msg("Esa licencia ya no está activa (devuelta o desactivada).")
    if code == 422:
        return msg("Esa clave no tiene el formato esperado. Cópiala entera del correo de compra.")
    return msg("La tienda no ha aceptado la clave ({code}).", code=code)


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
        if brand.IS_STORE:  # comprada en la Microsoft Store: la licencia la gestiona Microsoft
            return {"valid": True, "state": "store", "name": "", "email": "", "product": "Microsoft Store",
                    "key_hint": "", "activations": None, "limit": None, "days": 0, "nag": False, "store": "",
                    "error": "", "configured": True}
        d = self.data
        error = d.get("error", "")
        if isinstance(error, dict):
            error = _(error.get("text", ""), **error.get("values", {}))
        else:
            error = _(error)
        valid = bool(d.get("key") and d.get("instance_id") and d.get("state") == "active")
        days = int((time.time() - d.get("first_run", time.time())) / 86400)
        return {"valid": valid, "state": d.get("state") or "trial", "name": d.get("name", ""),
                "email": d.get("email", ""), "product": d.get("product", ""), "key_hint": _hint(d["key"]) if d.get("key") else "",
                "activations": d.get("activations"), "limit": d.get("limit"), "days": days,
                "nag": not valid and days >= NAG_AFTER_DAYS, "store": brand.STORE_URL, "error": error,
                "configured": bool(brand.POLAR_ORG_ID)}

    def activate(self, key: str) -> dict[str, Any]:
        if brand.IS_STORE:
            return {"ok": True, "status": self.status()}
        key = (key or "").strip()
        if len(key) < 8:
            return {"ok": False, "error": _("Esa clave es demasiado corta. Cópiala entera del correo de compra.")}
        if not brand.POLAR_ORG_ID:
            return {"ok": False, "error": _("Esta copia de Navaja no está conectada a ninguna tienda (falta POLAR_ORG_ID).")}
        try:
            code, res = _post("activate", {"key": key, "organization_id": brand.POLAR_ORG_ID,
                                           "label": socket.gethostname()[:60] or brand.NAME})
        except LicenseError as e:
            return {"ok": False, "error": str(e)}
        lk = res.get("license_key") or {}
        if code != 200 or not res.get("id"):
            return {"ok": False, "error": str(_explain(code, res))}
        if not _ours(lk):
            try:  # la activación ya ocupa un hueco de esa clave: se libera
                _post("deactivate", {"key": key, "organization_id": brand.POLAR_ORG_ID, "activation_id": res["id"]})
            except LicenseError:
                pass
            return {"ok": False, "error": _("Esa clave no es de Navaja.")}
        customer = lk.get("customer") or {}
        with self._lock:
            self.data.update({"key": key, "instance_id": res["id"], "state": "active",
                              "name": customer.get("name") or "", "email": customer.get("email") or "",
                              "product": brand.NAME, "activations": lk.get("usage"),
                              "limit": lk.get("limit_activations"),
                              "activated_at": time.time(), "checked_at": time.time(), "error": ""})
            self._save()
        return {"ok": True, "status": self.status()}

    def deactivate(self) -> dict[str, Any]:
        """Libera este equipo (para pasar la licencia a otro). Sin internet se borra solo aquí."""
        key, instance = self.data.get("key"), self.data.get("instance_id")
        warning = ""
        if key and instance:
            try:
                code, res = _post("deactivate", {"key": key, "organization_id": brand.POLAR_ORG_ID, "activation_id": instance})
                if code not in (200, 204, 404):
                    warning = str(_explain(code, res))
            except LicenseError as e:
                warning = _("{e} Se ha quitado de este equipo, pero en la tienda sigue contando como activado.", e=e)
        with self._lock:
            for k in ("key", "instance_id", "state", "name", "email", "product", "activations", "limit",
                      "activated_at", "checked_at", "error"):
                self.data.pop(k, None)
            self._save()
        return {"ok": True, "warning": warning, "status": self.status()}

    def recheck(self, force: bool = False) -> None:
        """Comprobación en segundo plano. Sin conexión no cambia nada."""
        d = self.data
        if brand.IS_STORE or not (d.get("key") and d.get("instance_id") and brand.POLAR_ORG_ID):
            return
        if not force and time.time() - d.get("checked_at", 0) < RECHECK:
            return
        try:
            code, res = _post("validate", {"key": d["key"], "organization_id": brand.POLAR_ORG_ID,
                                           "activation_id": d["instance_id"]})
        except LicenseError:
            return
        if code >= 500:
            return  # la tienda está caída: no es culpa de la licencia
        with self._lock:
            d["checked_at"] = time.time()
            if code == 200 and _ours(res):
                d["state"], d["error"] = "active", ""
                d["activations"], d["limit"] = res.get("usage"), res.get("limit_activations")
            else:
                d["state"] = "invalid"
                details = res if code != 200 else {"detail": str(res.get("status", ""))}
                d["error"] = asdict(_explain(code, details))
            self._save()
