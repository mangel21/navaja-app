# Navaja

Convierte, comprime y arregla archivos en Windows sin subirlos a ninguna web, también desde el móvil.

**[Descargar](https://github.com/mangel21/navaja-app/releases/latest)** ·
[Web](https://mangel21.github.io/navaja-app/) ·
[Guía del móvil](https://mangel21.github.io/navaja-app/movil.html) ·
[Read in English](README.md)

![Navaja convirtiendo una tanda de fotos, vídeos, documentos y un PDF](site/assets/shots/convertir.png)

Navaja hace en tu PC lo que normalmente se hace en webs como iLovePDF o CloudConvert: pasar las fotos del iPhone (HEIC)
a JPG, hacer más pequeño un vídeo para mandarlo, juntar unos PDF o pasar un PDF a Word. Los archivos no salen de tu
ordenador, no hay límites de tamaño y es gratis y de código abierto (AGPL-3.0).

## Qué hace

| Vista | Para qué |
|---|---|
| **Convertir** | Arrastra archivos de cualquier tipo y elige qué hacer con cada familia: formato, calidad, tamaño, recorte, compresión. Cada tanda va a su pestaña con el progreso y el tiempo que queda, y se pueden encolar más. El original no se toca nunca. |
| **PDF** | Junta PDF e imágenes, ordena las páginas arrastrando, gira, quita páginas, comprime, pon o quita contraseña (AES-256) y guarda en un PDF, en uno por página o en imágenes. |
| **Actividad** | Lo hecho en la sesión (también desde el móvil), con acceso a cada resultado. |
| **Ajustes** | Apariencia e idioma, dónde se guardan los resultados, **acceso desde el móvil**, «Convertir con Navaja» en el clic derecho y actualizaciones. |

Formatos: imagen (JPG, PNG, WebP, AVIF, HEIC, TIFF, GIF, PSD…), vídeo (MP4, MOV, MKV, WebM, AVI…), audio (MP3, M4A,
FLAC, WAV, Opus…), PDF, documentos (DOCX, ODT, RTF, Markdown, HTML, EPUB, PPTX), datos (CSV, XLSX, JSON, XML) y 3D (STL,
OBJ, PLY, GLB, 3MF). El vídeo usa la GPU si la hay (NVIDIA, Intel o AMD). `navaja-cli formatos` da la lista completa.

La interfaz está en español y en inglés. Sigue el idioma de Windows y se cambia en Ajustes → Apariencia.

## Desde el móvil

En Ajustes → «Acceso desde el móvil», Navaja sirve una web instalable para el teléfono. Con
[Tailscale](https://tailscale.com) en el PC y en el móvil (misma cuenta), «Publicar en Tailscale» la deja disponible con
HTTPS solo para tus dispositivos, sin abrir puertos. Cada móvil se vincula una vez con un QR o un código de 6 cifras de
un solo uso. Desde el teléfono puedes subir fotos, vídeos o PDF y convertirlos en el PC, explorar tus carpetas,
convertir lo que haya allí y bajarte el resultado.

## Instalar

1. Descarga `Navaja-<versión>-setup.exe` de [Releases](https://github.com/mangel21/navaja-app/releases/latest). Se
   instala solo para tu usuario y no pide permisos de administrador. También hay un ZIP portátil.
2. El instalador todavía no va firmado, así que Windows SmartScreen puede decir «Windows protegió su PC». Pulsa
   **Más información → Ejecutar de todas formas**. Cada versión publica el SHA-256 de sus archivos, y se compilan con
   el flujo público de GitHub Actions de este repositorio.

Necesita Windows 10 u 11 de 64 bits y Microsoft Edge WebView2, que Windows 11 ya trae y el instalador añade si falta.

## Privacidad

Navaja no envía telemetría ni sube tus archivos. Solo se conecta a internet para mirar si hay una versión nueva en
GitHub (se puede desactivar en Ajustes) y para el acceso desde el móvil, que va entre tus dispositivos por Tailscale.

## Línea de órdenes

El instalador trae `navaja-cli.exe`, con los mismos motores que la ventana:

```bash
navaja-cli formatos                              # qué entra y qué sale
navaja-cli formatos video                        # operaciones de vídeo con sus opciones
navaja-cli convertir "C:/fotos/*.heic" -a jpg    # junto al original
navaja-cli convertir clip.mov -a mp4 -o C:/salida --opt height=720
navaja-cli op pdf.merge a.pdf b.pdf -o C:/salida
navaja-cli op pdf.compress informe.pdf --opt level=fuerte
navaja-cli info archivo.pdf
```

`--json` da una salida legible por otros programas. Código de salida: 0 si todo fue bien, 1 si algún archivo falló y 2
si la orden estaba mal escrita. `--lang en` o `NAVAJA_LANG=en` pasan los mensajes a inglés.

## Compilar desde el código

Hace falta Windows 10/11 de 64 bits y Python 3.13.

```powershell
python -m pip install -r requirements.txt
powershell -ExecutionPolicy Bypass -File packaging\fetch_tools.ps1   # FFmpeg en vendor/tools (comprobado por SHA-256)
python main.py                                                       # la app
python cli.py formatos                                               # la línea de órdenes
powershell -ExecutionPolicy Bypass -File packaging\build.ps1         # instalador y ZIP portátil
```

Opcionales: Pandoc (más conversiones de documentos) y Microsoft Word o LibreOffice (Word a PDF con la máxima fidelidad).

La estructura del proyecto y cómo está hecho están en el [README en inglés](README.md#how-it-is-built).

## Colaborar

Se agradecen avisos de fallos, ideas y pull requests, en español o en inglés. Empieza por
[CONTRIBUTING.md](CONTRIBUTING.md). Los problemas de seguridad, en privado, como explica [SECURITY.md](SECURITY.md).

## Licencia

Navaja es software libre bajo la [GNU AGPL v3](LICENSE). Las versiones compiladas incluyen FFmpeg (GPL) y otros
componentes con sus propias licencias, listados en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Cada versión
publica también el código fuente correspondiente de FFmpeg.
