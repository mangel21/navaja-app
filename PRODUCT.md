# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated: Python 3.13 + pywebview 6 (WebView2) for a native Windows window; UI in plain HTML/CSS/JS ES modules with no build step. Chosen because every engine (PyMuPDF, yt-dlp, trimesh, Pillow) is Python, pywebview gives real file paths on drag and drop, and Tauri would have required installing Rust and the MSVC toolchain.

## Users

Miguel Ángel, hardware engineer, on his Windows 11 laptop (RTX 3060). Converts iPhone photos and videos (HEIC, MOV), PDFs for work and study, spreadsheets, 3D parts for printing, and downloads videos or music from YouTube, X, TikTok and Instagram. Also used by his AI agents (Claude Code, Codex) through the CLI.

## Product Purpose

One fast local tool that replaces the scattered websites for converting files, editing PDFs and downloading videos. Success: drop a file, get the result next to it in seconds, without uploads, ads, size limits or waiting.

## Positioning

Everything runs on the machine (only downloads touch the internet), the same engines are available with and without a window, and the GPU encodes video.

## Capabilities and Constraints

- Families: video, audio, image, PDF, document, data, 3D, and URLs for downloads.
- Opening files (view "Abrir", 2026-10-29): audio player, image viewer, PDF reader and (2026-10-30) video player, with the rest of the folder queued. Video must play everything on his computer: mostly iPhone HEVC 10-bit HDR/Dolby Vision MOV (not playable by WebView2 without Microsoft's HEVC extension, so FFmpeg converts it on the fly with NVENC), H.264 MP4, Nikon MOV with PCM audio, the odd MJPEG AVI. Any viewer can be popped out to a small floating window (always on top, normal or always behind) and docked back; audio and video continue without a gap. Goal stated by Miguel Ángel: Navaja as the hub for all his files, and above all fast (he dislikes how slow Adobe Reader is; he likes Zeiger, File Pilot and Spotifast for their speed). Next in line: PDF reader, then video.
- Speed budget: double-click to sound or picture in a few tenths of a second when Navaja is open, under 2 s when closed. Heavy libraries load lazily; anything new must keep `scripts/probar_arranque.py` within that budget.
- The user chose to be asked for the output folder every time; the dialog opens in the source folder. Never overwrite originals.
- Existing conversion and PDF outputs can be replaced using a Settings toggle (Miguel Ángel prefers it enabled). With it disabled, append (1), (2), etc. The CLI keeps numbered outputs.
- Automatic video conversion skips MP4/MOV/MKV files already in the target container when no resize is needed. Reencoding within the same format is an explicit choice and may increase size.
- Window and shortcuts share AppUserModelID and relaunch/icon properties so taskbar pinning represents Navaja instead of Python.
- Strict monochrome UI (user decision, 2026-10-29): black, greys and white; colour only for states.
- Windows integration: Desktop/Start shortcuts and "Abrir con Navaja" in the Explorer context menu (HKCU only). Audio and image types list Navaja under "Abrir con" (ProgIDs `Navaja.Audio`, `Navaja.Imagen`, plus Default Apps capabilities); the user picks it as default in Windows Settings, never the app.

## Product Principles

1. Local first: nothing leaves the computer except a download the user asked for.
2. The file list is the work surface; settings live beside it, never in a modal.
3. Preserve source files. Replace existing output files only when the user enables that setting.
4. Every operation is defined once and is reachable from the UI and the CLI.
