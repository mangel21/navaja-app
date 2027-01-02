# Navaja

Local file converter and PDF toolkit for Windows, with optional phone access over Tailscale. Files stay on your PC, with no size limits and no telemetry.

**[Download](https://github.com/mangel21/navaja-app/releases/latest)** ·
[Website](https://mangel21.github.io/navaja-app/) ·
[Phone guide](https://mangel21.github.io/navaja-app/en/mobile.html) ·
[Leer en español](README.es.md)

![Navaja converting a batch of photos, videos, documents and a PDF](site/assets/shots/en/convert.png)

## What it does

- **Convert:** batch-convert images (JPG, PNG, WebP, AVIF, HEIC, TIFF, GIF, PSD…), video (MP4, MOV, MKV, WebM, AVI… with NVIDIA/Intel/AMD GPU acceleration when available), audio (MP3, M4A, FLAC, WAV, Opus…), PDF, documents (DOCX, ODT, RTF, Markdown, HTML, EPUB, PPTX), data (CSV, XLSX, JSON, XML) and 3D (STL, OBJ, PLY, GLB, 3MF). Originals are never modified. Run `navaja-cli formatos` for the full list.
- **PDF:** merge PDFs and images, drag-reorder, rotate, delete, compress, add/remove AES-256 passwords, and export as one PDF, one per page, or images.
- **Activity & Settings:** session history (including phone jobs), English/Spanish UI, right-click «Convert with Navaja» menu, and optional GitHub update checks.

## Phone access

![Navaja's phone app showing running jobs](site/assets/shots/en/mobile.png)

Settings → Phone access serves an installable PWA over HTTPS via [Tailscale](https://tailscale.com) (`tailscale serve`), reachable only from your own devices without opening ports. Pair each phone once with a QR or 6-digit one-time code to upload files, browse PC folders, convert locally, and download results. See [docs/REMOTE_API.md](docs/REMOTE_API.md) for the API contract and threat model.

## Install

Requires Windows 10 or 11 (64-bit) and Microsoft Edge WebView2 (included on Windows 11; installed automatically if missing).

1. Download `Navaja-<version>-setup.exe` (per-user, no admin required) or the portable ZIP from [Releases](https://github.com/mangel21/navaja-app/releases/latest).
2. Releases are built via GitHub Actions with SHA-256 hashes, but the installer is not code-signed yet; if Windows SmartScreen prompts, click **More info → Run anyway**.

## Command line

The installer bundles `navaja-cli.exe` (same engines as the UI; Spanish command names, `--lang en` for English output, `--json` for machine-readable output):

```bash
navaja-cli formatos
navaja-cli convertir "C:/photos/*.heic" -a jpg
navaja-cli convertir clip.mov -a mp4 -o C:/out --opt height=720
navaja-cli op pdf.merge a.pdf b.pdf -o C:/out
navaja-cli info file.pdf
```

Exit codes: `0` success, `1` file failure, `2` invalid command.

## Build from source

Requires Windows 10/11 (64-bit) and Python 3.13 (uses pywebview, FFmpeg, Pillow, PyMuPDF, pandas, trimesh; optional Pandoc and Word/LibreOffice for extra document conversions).

```powershell
python -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File packaging\fetch_tools.ps1   # FFmpeg into vendor/tools (SHA-256 verified)
python main.py                                                       # desktop app
python cli.py formatos                                               # CLI
powershell -ExecutionPolicy Bypass -File packaging\build.ps1         # installer and portable ZIP
```

## Contributing & docs

Design notes and guides live in [`docs/`](docs/) (mostly in Spanish). See [CONTRIBUTING.md](CONTRIBUTING.md) for pull requests and [SECURITY.md](SECURITY.md) for private security reports.

## License

[GNU AGPL v3](LICENSE). Release builds bundle FFmpeg (GPL) and third-party components listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); each release includes the matching FFmpeg source archive.
