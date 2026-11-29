"""Empaqueta las fuentes correspondientes de la compilacion GPL que usa Navaja."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import zipfile
from urllib.request import Request, urlopen

PACKAGING = Path(__file__).resolve().parent
LOCK = PACKAGING / "ffmpeg-lock.json"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_in_ranges(url, output, size):
    # Sigue una vez la redireccion para no pedir un enlace temporal por bloque.
    with urlopen(Request(url, headers={"Range": "bytes=0-0"}), timeout=30) as response:
        if response.status != 206 or response.headers.get("Content-Range") != f"bytes 0-0/{size}":
            return False
        resolved_url = response.url

    block_size = 16 * 2**20
    with TemporaryDirectory(dir=output.parent) as temp, ThreadPoolExecutor(max_workers=12) as pool:
        def fetch(start):
            stop = min(start + block_size, size) - 1
            part = Path(temp) / str(start)
            result = subprocess.run(
                ["curl.exe", "--fail", "--silent", "--show-error", "--retry", "3", "--max-time", "90",
                 "--range", f"{start}-{stop}", "--output", str(part), "--write-out", "%{http_code}",
                 "--config", "-"],
                input=f"url = {json.dumps(resolved_url)}" + chr(10), capture_output=True, text=True, check=True,
            )
            if result.stdout != "206" or part.stat().st_size != stop - start + 1:
                raise ValueError(f"Respuesta incorrecta para el bloque {start}-{stop}")
            return part

        with output.open("wb") as stream:
            for part in pool.map(fetch, range(0, size, block_size)):
                with part.open("rb") as chunk:
                    shutil.copyfileobj(chunk, stream)
                part.unlink()
    return True


def download(pin, cache, url=None):
    path = cache / pin["name"]
    if path.is_file() and sha256(path) == pin["sha256"]:
        return path

    url = url or pin["url"]
    partial = path.with_suffix(f".{os.getpid()}.download")
    try:
        if not (pin.get("size") and download_in_ranges(url, partial, pin["size"])):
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


def write_sources(output, extra_output, cache, ffmpeg):
    lock = json.loads(LOCK.read_bytes())
    if sha256(ffmpeg) != lock["binary"]["ffmpeg_sha256"]:
        raise ValueError(f"El ejecutable no coincide con la compilacion fijada: {ffmpeg}")
    sources = [download(pin, cache) for pin in lock["sources"]]
    upstream = download(lock["source_cache"], cache, os.environ.get("NAVAJA_FFMPEG_CACHE_MIRROR"))
    expected = set((PACKAGING / "ffmpeg-dependencies.txt").read_text(encoding="ascii").splitlines())
    buildconf = subprocess.check_output([str(ffmpeg), "-hide_banner", "-buildconf"], text=True, encoding="utf-8")

    partial = output.with_suffix(f".{os.getpid()}.tmp")
    extra_partial = extra_output.with_suffix(f".{os.getpid()}.tmp")
    try:
        manifest = {}
        with zipfile.ZipFile(upstream) as original, original.open("cache.tar.gz") as cache_tar:
            with (
                zipfile.ZipFile(partial, "w") as archive,
                zipfile.ZipFile(extra_partial, "w") as extra,
                tarfile.open(fileobj=cache_tar, mode="r|gz") as tree,
            ):
                for source in sources:
                    name = f"sources/{source.name}"
                    with source.open("rb") as stream, archive.open(name, "w") as entry:
                        shutil.copyfileobj(stream, entry)
                    manifest[name] = sha256(source)
                for member in tree:
                    name = Path(member.name).name
                    if name not in expected:
                        continue
                    if not member.isfile() or member.name.removeprefix("./") != f".cache/downloads/{name}":
                        raise ValueError(f"Entrada inesperada en la cache: {member.name}")
                    expected.remove(name)
                    name = f"build-cache/{name}"
                    digest = hashlib.sha256()
                    # Cada fichero de una release de GitHub debe pesar menos de 2 GiB.
                    target = extra if member.size >= 96 * 2**20 else archive
                    with tree.extractfile(member) as stream, target.open(name, "w", force_zip64=True) as entry:
                        while chunk := stream.read(1024 * 1024):
                            digest.update(chunk)
                            entry.write(chunk)
                    manifest[name] = digest.hexdigest()
                if expected:
                    raise ValueError(f"Faltan dependencias: {', '.join(sorted(expected))}")

                for name in ("ffmpeg-lock.json", "ffmpeg-dependencies.txt", "ffmpeg-sources.md"):
                    archive.writestr(zipfile.ZipInfo(name), (PACKAGING / name).read_text(encoding="ascii"))
                archive.writestr(zipfile.ZipInfo("buildconf.txt"), buildconf)
                archive.writestr(zipfile.ZipInfo("SHA256SUMS"), "".join(
                    f"{digest}  {name}\n" for name, digest in sorted(manifest.items())
                ))
        for temp, final in ((partial, output), (extra_partial, extra_output)):
            if temp.stat().st_size >= 2**31:
                raise ValueError(f"{final.name} supera el limite de una release de GitHub")
        partial.replace(output)
        extra_partial.replace(extra_output)
    finally:
        partial.unlink(missing_ok=True)
        extra_partial.unlink(missing_ok=True)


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
    extra = output.with_name(f"{output.stem}-dependencies.zip")
    write_sources(output, extra, args.cache, args.ffmpeg.resolve())
    for archive in (output, extra):
        archive.with_suffix(".zip.sha256").write_text(
            f"{sha256(archive)}  {archive.name}\n", encoding="ascii"
        )
        print(f"{archive} ({archive.stat().st_size / 2**20:.2f} MiB)")


if __name__ == "__main__":
    main()
