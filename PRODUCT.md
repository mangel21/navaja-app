# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Python 3.13 + pywebview 6 (WebView2) for a native Windows window; UI in plain HTML/CSS/JS ES modules with no build
step. Phone access is a PWA (`ui/remote/`) served by the desktop app on 127.0.0.1 and published inside the user's
Tailscale network with `tailscale serve`. Packaged with PyInstaller and Inno Setup.

## Users

People who convert or fix files several times a month and today use iLovePDF, Smallpdf or CloudConvert: students,
office workers, freelancers, and iPhone users stuck with HEIC and MOV files. Windows 10/11. Spanish first.

## Product Purpose

Convert and fix files without uploading them anywhere, from the PC or from the phone. Success: drop a file, get the
result next to it in seconds, with no uploads, ads, size limits or accounts. Scope and the rule for adding features:
`docs/PRODUCTO.md`.

## Positioning

Everything runs on the user's machine; the GPU encodes video; the phone drives the PC over the user's own Tailscale
network, so files never touch a third-party server. Open source (AGPL-3.0); the signed installer is sold once.

## Capabilities and Constraints

- Views: Convertir (image, video, audio, document, data, 3D), PDF (merge, reorder, rotate, delete, split, compress,
  password, to images and Word), Actividad, Ajustes. Nothing else: no file explorer, media viewers or PDF reader.
- Phone: pair with a one-time QR or 6-digit code, upload and convert, browse the user's folders, download results.
- Speed budget: window visible in under 2 s; heavy libraries load lazily.
- Never overwrite originals unless the user enables replacing outputs.
- Strict monochrome UI: black, greys and white; colour only for states.
- Windows integration is limited to «Convertir con Navaja» in the Explorer context menu (HKCU only).

## Product Principles

1. Local first: nothing leaves the computer except toward the user's own phone, license activation and an optional
   update check.
2. One purpose: every feature must be used by most buyers in their first month and fit in one line of the homepage.
3. Preserve source files.
4. Every operation is defined once and is reachable from the window, the CLI and the phone.
