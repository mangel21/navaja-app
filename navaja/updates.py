"""Aviso de versiones nuevas: mira la última versión publicada en GitHub Releases, como mucho una vez al día.

No descarga ni instala nada: avisa y enlaza a la descarga. Se desactiva en Ajustes («Buscar actualizaciones»).
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from . import brand

EVERY = 86400


def parse(version: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", version or "")
    return tuple(int(n) for n in nums[:3]) or (0,)


def newer(remote: str, local: str = brand.VERSION) -> bool:
    return parse(remote) > parse(local)


def fetch(timeout: float = 10) -> dict[str, Any] | None:
    req = urllib.request.Request(
        f"https://api.github.com/repos/{brand.REPO}/releases/latest",
        headers={"Accept": "application/vnd.github+json", "User-Agent": f"{brand.NAME}/{brand.VERSION}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - URL fija
            data = json.loads(r.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        return None  # sin conexión, repositorio privado o sin versiones: no hay nada que avisar
    setup = next((a.get("browser_download_url") for a in data.get("assets") or []
                  if str(a.get("name", "")).lower().endswith("-setup.exe")), None)
    return {"version": str(data.get("tag_name") or "").lstrip("v"), "url": data.get("html_url") or "",
            "setup": setup, "notes": str(data.get("body") or "")[:4000], "published": data.get("published_at")}


class Updates:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "actualizaciones.json"

    def _read(self) -> dict[str, Any]:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def check(self, force: bool = False) -> dict[str, Any]:
        cache = self._read()
        if force or time.time() - cache.get("checked_at", 0) > EVERY:
            latest = fetch()
            cache = {"checked_at": time.time(), "latest": latest or cache.get("latest"), "ok": latest is not None}
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.file)
        latest = cache.get("latest") or {}
        return {"current": brand.VERSION, "checked_at": cache.get("checked_at"), "reachable": cache.get("ok", False),
                "available": bool(latest.get("version")) and newer(latest["version"]), **({"latest": latest} if latest else {})}
