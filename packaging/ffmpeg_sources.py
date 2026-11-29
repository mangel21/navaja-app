"""Empaqueta las fuentes correspondientes de la compilación GPL que usa Navaja."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import zipfile

PACKAGING = Path(__file__).resolve().parent
LOCK = PACKAGING / "ffmpeg-lock.json"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_source(pin, cache):
    path = cache / pin["name"]
    if path.is_file() and sha256(path) == pin["sha256"]:
        return path

    url = os.environ.get("NAVAJA_FFMPEG_SOURCE_MIRROR") or pin["url"]
    partial = path.with_suffix(f".{os.getpid()}.download")
    try:
        subprocess.run(
            ["curl.exe", "--fail", "--location", "--silent", "--show-error", "--retry", "3",
             "--connect-timeout", "30", "--max-time", "900", "--output", str(partial), url],
            check=True,
        )
        if sha256(partial) != pin["sha256"]:
            raise ValueError(f"SHA-256 incorrecto: {pin['name']}")
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    return path


def write_sources(output, cache, ffmpeg):
    lock = json.loads(LOCK.read_bytes())
    for name, digest in lock["binary"]["files"].items():
        path = ffmpeg if name == "ffmpeg.exe" else ffmpeg.with_name(name)
        if sha256(path) != digest:
            raise ValueError(f"El archivo no coincide con la compilación fijada: {path}")
    source = download_source(lock["source"], cache)
    buildconf = subprocess.check_output([str(ffmpeg), "-hide_banner", "-buildconf"], text=True, encoding="utf-8")

    partial = output.with_suffix(f".{os.getpid()}.tmp")
    try:
        with zipfile.ZipFile(partial, "w") as archive:
            # El tar del proveedor ya está comprimido y contiene la receta y sus entradas.
            archive.write(source, source.name)
            for name in ("ffmpeg-lock.json", "ffmpeg-dependencies.txt", "ffmpeg-sources.md"):
                archive.write(PACKAGING / name, name)
            archive.writestr("buildconf.txt", buildconf)
            archive.writestr("SHA256SUMS", f"{lock['source']['sha256']}  {source.name}\n")
        if partial.stat().st_size >= 2**31:
            raise ValueError(f"{output.name} supera el límite de una release de GitHub")
        partial.replace(output)
    finally:
        partial.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--ffmpeg", required=True, type=Path)
    args = parser.parse_args()

    args.cache.mkdir(parents=True, exist_ok=True)
    args.output.mkdir(parents=True, exist_ok=True)
    output = args.output / f"Navaja-{args.version}-ffmpeg-sources.zip"
    write_sources(output, args.cache, args.ffmpeg.resolve())
    output.with_suffix(".zip.sha256").write_text(f"{sha256(output)}  {output.name}\n", encoding="ascii")
    print(f"{output} ({output.stat().st_size / 2**20:.2f} MiB)")


if __name__ == "__main__":
    main()
