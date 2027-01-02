# Navaja

Conversor de archivos y utilidades PDF en local para Windows, con acceso opcional desde el móvil por Tailscale. Los archivos no salen de tu PC, sin límites de tamaño ni telemetría.

**[Descargar](https://github.com/mangel21/navaja-app/releases/latest)** ·
[Web](https://mangel21.github.io/navaja-app/) ·
[Guía del móvil](https://mangel21.github.io/navaja-app/movil.html) ·
[Read in English](README.md)

![Navaja convirtiendo una tanda de fotos, vídeos, documentos y un PDF](site/assets/shots/convertir.png)

## Qué hace

- **Convertir:** lotes de imagen (JPG, PNG, WebP, AVIF, HEIC, TIFF, GIF, PSD…), vídeo (MP4, MOV, MKV, WebM, AVI… con GPU NVIDIA/Intel/AMD si hay), audio (MP3, M4A, FLAC, WAV, Opus…), PDF, documentos (DOCX, ODT, RTF, Markdown, HTML, EPUB, PPTX), datos (CSV, XLSX, JSON, XML) y 3D (STL, OBJ, PLY, GLB, 3MF). Los originales no se tocan. `navaja-cli formatos` lista todas las operaciones.
- **PDF:** unir PDF e imágenes, reordenar arrastrando, girar, borrar, comprimir, poner o quitar contraseña (AES-256) y guardar como un PDF, uno por página o imágenes.
- **Actividad y Ajustes:** historial de la sesión (también desde el móvil), interfaz en español e inglés, menú contextual «Convertir con Navaja» y aviso opcional de actualizaciones en GitHub.

## Desde el móvil

En Ajustes → «Acceso desde el móvil», Navaja sirve una PWA instalable por HTTPS con [Tailscale](https://tailscale.com) (`tailscale serve`), accesible solo desde tus dispositivos sin abrir puertos. Cada teléfono se vincula una vez con QR o código de 6 cifras de un solo uso para subir archivos, explorar carpetas del PC, convertir en local y descargar el resultado. Contrato y modelo de amenazas en [docs/REMOTE_API.md](docs/REMOTE_API.md).

## Instalar

Necesita Windows 10 u 11 de 64 bits y Microsoft Edge WebView2 (incluido en Windows 11; el instalador lo añade si falta).

1. Descarga `Navaja-<versión>-setup.exe` (solo para tu usuario, sin permisos de administrador) o el ZIP portátil desde [Releases](https://github.com/mangel21/navaja-app/releases/latest).
2. Las versiones se compilan con GitHub Actions y publican SHA-256, pero el instalador aún no está firmado; si Windows SmartScreen avisa, pulsa **Más información → Ejecutar de todas formas**.

## Línea de órdenes

El instalador incluye `navaja-cli.exe` con los mismos motores (`--json` para salida estructurada, `--lang en` o `NAVAJA_LANG=en` para mensajes en inglés):

```bash
navaja-cli formatos
navaja-cli convertir "C:/fotos/*.heic" -a jpg
navaja-cli convertir clip.mov -a mp4 -o C:/salida --opt height=720
navaja-cli op pdf.merge a.pdf b.pdf -o C:/salida
navaja-cli op pdf.compress informe.pdf --opt level=fuerte
navaja-cli info archivo.pdf
```

Códigos de salida: `0` correcto, `1` fallo de archivo, `2` orden inválida.

## Compilar desde el código

Requiere Windows 10/11 (64 bits) y Python 3.13 (opcional: Pandoc y Microsoft Word o LibreOffice para más conversiones de documentos).

```powershell
python -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File packaging\fetch_tools.ps1   # FFmpeg en vendor/tools (comprobado por SHA-256)
python main.py                                                       # la app
python cli.py formatos                                               # la línea de órdenes
powershell -ExecutionPolicy Bypass -File packaging\build.ps1         # instalador y ZIP portátil
```

## Colaborar y documentación

Notas de diseño y guías en [`docs/`](docs/). Para colaborar ver [CONTRIBUTING.md](CONTRIBUTING.md); problemas de seguridad en privado según [SECURITY.md](SECURITY.md).

## Licencia

[GNU AGPL v3](LICENSE). Las versiones compiladas incluyen FFmpeg (GPL) y componentes listados en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); cada release publica el código fuente correspondiente de FFmpeg.
