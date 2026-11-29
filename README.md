# Navaja

Convert, compress and fix files on Windows without uploading them anywhere, and do it from your phone too.

**[Download](https://github.com/mangel21/navaja-app/releases/latest)** ·
[Website](https://mangel21.github.io/navaja-app/) ·
[Phone guide](https://mangel21.github.io/navaja-app/en/mobile.html) ·
[Leer en español](README.es.md)

![Navaja converting a batch of photos, videos, documents and a PDF](site/assets/shots/en/convert.png)

Navaja does on your own PC what people usually do on sites like iLovePDF or CloudConvert: turn iPhone photos (HEIC)
into JPG, shrink a video before sending it, merge a few PDFs, turn a PDF into a Word document. Files never leave your
computer, there are no size limits, and it is free and open source (AGPL-3.0).

## What it does

| View | What for |
|---|---|
| **Convert** | Drop files of any kind and choose what to do with each family: format, quality, size, trimming, compression. Each batch gets its own tab with progress and time left, and you can queue more. Originals are never touched. |
| **PDF** | Merge PDFs and images, reorder pages by dragging, rotate, delete, compress, add or remove a password (AES-256), and save as one PDF, one per page or images. |
| **Activity** | Everything done in this session, including from the phone, with a link to each result. |
| **Settings** | Appearance and language, where results go, **phone access**, the «Convert with Navaja» right-click entry, and updates. |

Formats: images (JPG, PNG, WebP, AVIF, HEIC, TIFF, GIF, PSD…), video (MP4, MOV, MKV, WebM, AVI…), audio (MP3, M4A, FLAC,
WAV, Opus…), PDF, documents (DOCX, ODT, RTF, Markdown, HTML, EPUB, PPTX), data (CSV, XLSX, JSON, XML) and 3D (STL, OBJ,
PLY, GLB, 3MF). Video uses the GPU when there is one (NVIDIA, Intel or AMD). `navaja-cli formatos` prints the full list.

The interface is in English and Spanish. It follows the Windows language by default and can be changed in
Settings → Appearance.

## From your phone

![Navaja's phone app showing running jobs](site/assets/shots/en/mobile.png)

In Settings → Phone access, Navaja serves an installable web app for your phone. With
[Tailscale](https://tailscale.com) on the PC and the phone (same account), «Publish on Tailscale» makes it reachable over
HTTPS from your own devices only, without opening ports. Each phone is paired once with a QR code or a one-time 6-digit
code. From the phone you can upload photos, videos or PDFs and convert them on the PC, browse your PC folders, convert
what is there and download the result.

## Install

1. Download `Navaja-<version>-setup.exe` from [Releases](https://github.com/mangel21/navaja-app/releases/latest). It
   installs for your user only and needs no administrator rights. There is also a portable ZIP.
2. The installer is not code-signed yet, so Windows SmartScreen may say «Windows protected your PC». Click
   **More info → Run anyway**. Each release lists the SHA-256 of its files if you want to check them, and the builds
   come from the public GitHub Actions workflow in this repository.

Requires Windows 10 or 11 (64-bit) and Microsoft Edge WebView2, which Windows 11 already has and the installer adds
when missing.

## Privacy

Navaja sends no telemetry and uploads none of your files. It only goes online to check GitHub for a new version (you
can turn it off in Settings) and for phone access, which runs between your own devices over Tailscale.

## Command line

The installer includes `navaja-cli.exe`, with the same engines as the window. Command names are in Spanish;
`--lang en` switches the messages to English.

```bash
navaja-cli formatos                              # what goes in and what comes out
navaja-cli formatos video                        # video operations and their options
navaja-cli convertir "C:/photos/*.heic" -a jpg   # next to the originals
navaja-cli convertir clip.mov -a mp4 -o C:/out --opt height=720
navaja-cli op pdf.merge a.pdf b.pdf -o C:/out
navaja-cli info file.pdf
navaja-cli --lang en formatos image
```

`--json` gives machine-readable output. Exit code: 0 if everything worked, 1 if a file failed, 2 for a wrong command.

## How it is built

- **Python 3.13 and [pywebview](https://pywebview.flowrl.com/)** (WebView2). The interface is plain HTML, CSS and
  JavaScript with no build step.
- **One catalogue for everything.** Each conversion is a function with an `@operation(...)` decorator that declares
  its inputs, outputs and options (`navaja/registry.py`). The desktop window, the command line and the phone app are all
  generated from that catalogue, so a new operation shows up in the three at once.
- **Engines:** FFmpeg for video and audio, Pillow for images, PyMuPDF for PDF, Pandoc, Word or LibreOffice for documents,
  pandas for data and trimesh for 3D. A job queue runs them in parallel with progress, time left and cancellation.
- **Phone access** (`navaja/remote.py`) is a small local HTTP server published with `tailscale serve`. It uses one-time
  pairing codes, HttpOnly session cookies stored only as hashes, HMAC-signed download links, origin and host checks, a
  denylist of system and credential folders and sandboxed document conversion. The full contract and threat model
  are in [docs/REMOTE_API.md](docs/REMOTE_API.md).
- **Packaging:** PyInstaller, a per-user Inno Setup installer, a portable ZIP and an MSIX package for the Microsoft
  Store, built by GitHub Actions on every `v*` tag.

## Build from source

You need Windows 10/11 (64-bit) and Python 3.13.

```powershell
python -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File packaging\fetch_tools.ps1   # FFmpeg into vendor/tools (checked by SHA-256)
python main.py                                                       # the app
python cli.py formatos                                               # the command line
powershell -ExecutionPolicy Bypass -File packaging\build.ps1         # installer and portable ZIP
```

Optional: Pandoc (more document conversions) and Microsoft Word or LibreOffice (best Word to PDF fidelity).

## Project layout

```
main.py              window, single instance, drag and drop
cli.py               command line (navaja/cli.py)
navaja/brand.py      name, version, folders, ports and Windows identifiers
navaja/registry.py   catalogue: each operation declares inputs, outputs and options
navaja/jobs.py       parallel job queue, progress, cancellation, output names
navaja/engines/      one engine per file family
navaja/api.py        what the interface can ask Python for
navaja/remote.py     phone access (local server, pairing, signed links)
navaja/updates.py    new version notice (GitHub Releases)
ui/                  desktop interface (HTML, CSS and JS, no build step)
ui/remote/           phone web app (PWA)
packaging/           PyInstaller, Inno Setup, MSIX and build scripts
site/                public website (GitHub Pages)
docs/                design notes, phone API, publishing guide
tests/               unit tests and the conversion test bench
```

Code comments and the documents in `docs/` are mostly in Spanish.

## Contributing

Bug reports, ideas and pull requests are welcome, in English or Spanish. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
Please report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

Navaja is free software under the [GNU AGPL v3](LICENSE). The release builds bundle FFmpeg (GPL) and other components
with their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Each release also publishes the
matching FFmpeg source archive.
