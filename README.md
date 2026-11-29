# Navaja

Convierte, edita y abre tus archivos en Windows sin subirlos a ninguna web.

Navaja junta en una sola app lo que normalmente se hace en páginas sueltas como iLovePDF o CloudConvert: cambiar
de formato y comprimir fotos (también las HEIC del iPhone), vídeo, audio, documentos y hojas de cálculo, y unir,
ordenar, dividir, girar, comprimir o proteger PDF. Todo se procesa en tu ordenador, sin límites de tamaño. También se
puede usar desde el móvil, conectándose al PC por Tailscale. Qué entra y qué no, y por qué: [docs/PRODUCTO.md](docs/PRODUCTO.md).

*English: Navaja is a local file converter and PDF editor for Windows. Nothing is uploaded: every
conversion runs on your PC, and you can drive it from your phone over Tailscale. The desktop app follows Windows by
default and lets you choose Spanish or English in Settings → Appearance. The phone app follows your browser language.*

- Web: https://navajaapp.com · Guía del móvil: https://navajaapp.com/movil.html
- Descargas: [GitHub Releases](https://github.com/mangel21/navaja-app/releases/latest)
- Licencia: [AGPL-3.0](LICENSE) · Componentes de terceros: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## Qué hace

| Vista | Para qué |
|---|---|
| Convertir | Arrastra archivos de cualquier tipo y elige qué hacer con cada familia: formato, calidad, recorte, compresión. Cada tanda va a su pestaña con el progreso y el tiempo que queda, y se pueden encolar más. El original no se toca nunca. |
| PDF | Junta PDF e imágenes, ordena arrastrando, gira, quita páginas, comprime, pon o quita contraseña (AES-256) y guarda en un PDF, en uno por página o en imágenes. |
| Actividad | Lo hecho en la sesión (también desde el móvil), con acceso a cada resultado. |
| Ajustes | Apariencia, dónde se guardan los resultados, **acceso desde el móvil**, «Convertir con Navaja» en el clic derecho, licencia y versión. |

Formatos: imagen (JPG, PNG, WebP, AVIF, HEIC, TIFF, GIF, PSD…), vídeo (MP4, MOV, MKV, WebM, AVI…), audio (MP3, M4A,
FLAC, WAV, Opus…), PDF, documentos (DOCX, ODT, RTF, Markdown, HTML, EPUB, PPTX), datos (CSV, XLSX, JSON, XML) y 3D
(STL, OBJ, PLY, GLB, 3MF). `navaja-cli formatos` da la lista completa con sus opciones.

## Desde el móvil

En Ajustes → «Acceso desde el móvil», Navaja sirve una web instalable para el teléfono. Con
[Tailscale](https://tailscale.com) en el PC y en el móvil (misma cuenta), «Publicar en Tailscale» la deja disponible
con HTTPS solo para tus dispositivos, sin abrir puertos. Se vincula cada móvil con un QR o un código de 6 cifras de un
solo uso. Desde el teléfono puedes subir fotos, vídeos o PDF y convertirlos en el PC, explorar tus carpetas, convertir
lo que haya allí y bajarte el resultado. Detalles técnicos: [docs/REMOTE_API.md](docs/REMOTE_API.md).

## Privacidad

Navaja no envía telemetría. Solo se conecta a internet para activar o comprobar la licencia (Polar), para
mirar si hay una versión nueva en GitHub (desactivable en Ajustes) y para el acceso desde el móvil, que va entre tus
dispositivos por Tailscale. La edición de la Microsoft Store no consulta ni Polar ni GitHub: la compra y las actualizaciones las gestiona Microsoft (`docs/STORE.md`).

## Licencia y precio

El código es libre (AGPL-3.0): puedes compilarlo y usarlo. El instalador oficial se vende con un pago único de 4,99 € (IVA incluido) e incluye
las actualizaciones de la versión 1 en hasta tres ordenadores. Sin licencia, la app funciona entera y solo enseña un
recordatorio discreto. Comprarla paga el desarrollo.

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
navaja-cli --lang en formatos image               # catálogo en inglés
```

`--json` da una salida legible por otros programas. Código de salida: 0 si todo fue bien, 1 si algún archivo falló
y 2 si la orden estaba mal escrita. Desde el código fuente: `python cli.py …`.
La CLI usa español por defecto. `--lang en` o `NAVAJA_LANG=en` cambian el idioma de los mensajes sin renombrar las órdenes.

## Compilar desde el código

Requisitos: Windows 10/11 de 64 bits, Python 3.13 y FFmpeg en el PATH (o en `vendor/tools/`).

```powershell
python -m pip install -r requirements.txt
python main.py                      # la app
python cli.py formatos              # la línea de órdenes
powershell -ExecutionPolicy Bypass -File packaging\build.ps1   # instalador y ZIP portátil
```

Opcionales: Pandoc (más conversiones de documentos) y Microsoft Word o LibreOffice (Word a PDF con la máxima
fidelidad).

## Estructura

```
main.py              ventana, instancia única, arrastrar y soltar
cli.py               línea de órdenes (navaja/cli.py)
navaja/brand.py      nombre, versión, carpetas, puertos e identificadores de Windows
navaja/registry.py   catálogo: cada operación declara entradas, salidas y opciones
navaja/jobs.py       cola de trabajos en paralelo, progreso, cancelación, nombres de salida
navaja/engines/      un motor por tipo de archivo
navaja/api.py        lo que la interfaz puede pedir a Python
navaja/remote.py     acceso desde el móvil (servidor local, vinculación, enlaces firmados)
navaja/license.py    licencia (Polar)
navaja/updates.py    aviso de versiones nuevas (GitHub Releases)
navaja/files.py      carpetas del PC para el móvil: listados, unidades, Papelera
ui/                  interfaz de escritorio (HTML, CSS y JS sin compilación)
ui/remote/           web del móvil (PWA)
packaging/           PyInstaller, Inno Setup y script de compilación
site/                web pública y páginas legales
docs/                plan, lanzamiento y contrato de la web del móvil
tests/               pruebas unitarias y banco de conversiones
```

Añadir una conversión nueva es escribir una función con `@operation(...)` en su motor: la ventana, la línea de
órdenes y la web del móvil la recogen solas.

## Desarrollo

```bash
python -m unittest discover -s tests -p "test_*.py"   # pruebas unitarias
python tests/make_fixtures.py && python tests/run_all.py [--only pdf]   # todas las conversiones
python scripts/servidor_dev.py 8765                    # interfaz en http://127.0.0.1:8765/?dev
python tests/remote_mock.py 8791                       # web del móvil con datos falsos
```

Variables para probar sin tocar una instalación: `NAVAJA_HOME` (ajustes y caché), `NAVAJA_PORT`,
`NAVAJA_UI_PORT`, `NAVAJA_REMOTE_PORT` (puertos) y `NAVAJA_REMOTE_DIR` (carpeta de lo que va y viene del móvil).
