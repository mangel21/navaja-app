# Avisos de terceros

Navaja se distribuye bajo la [GNU AGPL v3](LICENSE). El [repositorio de Navaja](https://github.com/mangel21/navaja-app) contiene su código y los scripts de compilación. Las licencias que acompañan a las ruedas de Python viajan en `_internal/licenses/`. Los términos del SDK de WebView2 se incluyen en ese mismo directorio. Los archivos de licencia de las fuentes están en `_internal/ui/fonts/`.

## Componentes de la aplicación

| Componente | Versión | Licencia | Proyecto o código |
| --- | --- | --- | --- |
| CPython | 3.13.5 | PSF-2.0 y avisos de componentes incorporados | [CPython](https://github.com/python/cpython/tree/3.13) |
| Microsoft Visual C++ Runtime y Universal CRT | 14.42.34438, 14.51.36247 y 10.0.17134.12 en la compilación verificada | Microsoft Distributable Code | [Términos de redistribución](https://learn.microsoft.com/cpp/windows/redistributing-visual-cpp-files) |
| OpenSSL (CPython) | 3.0.16 | Apache-2.0 | [OpenSSL](https://github.com/openssl/openssl/tree/openssl-3.0.16) |
| SQLite (CPython) | 3.49.1 | Dominio público | [SQLite](https://sqlite.org/releaselog/3_49_1.html) |
| zlib (CPython) | 1.3.1 | Zlib | [zlib](https://github.com/madler/zlib/tree/v1.3.1) |
| Tcl/Tk (CPython) | 8.6.15 | BSD de Tcl/Tk | [Tcl/Tk](https://www.tcl-lang.org/) |
| PyInstaller (bootloader) | 6.21.0 | GPL-2.0-or-later con excepción para el bootloader | [PyInstaller](https://github.com/pyinstaller/pyinstaller/tree/v6.21.0) |
| pywebview | 6.2.1 | BSD-3-Clause | [pywebview](https://github.com/r0x0r/pywebview) |
| Microsoft WebView2 SDK (DLL de pywebview) | 1.0.3856.49 | Términos del SDK de Microsoft WebView2 | [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3856.49) |
| pythonnet | 3.2.1 | MIT | [pythonnet](https://github.com/pythonnet/pythonnet) |
| clr_loader | 0.3.1 | MIT | [clr-loader](https://github.com/pythonnet/clr-loader) |
| pywin32 | 312 | PSF | [pywin32](https://github.com/mhammond/pywin32) |
| Bottle | 0.13.5 | MIT | [Bottle](https://github.com/bottlepy/bottle) |
| proxy_tools | 0.1.0 | MIT | [proxy_tools](https://pypi.org/project/proxy-tools/0.1.0/) |
| PyMuPDF y MuPDF | 1.26.7 | AGPL-3.0, opción comercial disponible del titular | [PyMuPDF](https://github.com/pymupdf/PyMuPDF/tree/1.26.7), [MuPDF](https://github.com/ArtifexSoftware/mupdf/tree/1.26.7) |
| pdf2docx | 0.5.13 | MIT, según los metadatos de esta versión | [pdf2docx](https://github.com/ArtifexSoftware/pdf2docx) |
| OpenCV (rueda opencv-python-headless) | 5.1.0.95 | Apache-2.0 y avisos propios de las bibliotecas nativas | [opencv-python](https://github.com/opencv/opencv-python) |
| Pillow | 13.0.0 | MIT-CMU y avisos propios de las bibliotecas nativas | [Pillow](https://github.com/python-pillow/Pillow) |
| pillow-heif | 1.9.0 | BSD-3-Clause para el código Python. GPLv2 para la rueda, según su aviso | [pillow-heif](https://github.com/bigcat88/pillow_heif) |
| libheif (pillow-heif) | 1.23.7 | LGPL-3.0 según el aviso de la rueda | [libheif](https://github.com/strukturag/libheif/tree/v1.23.7) |
| libde265 (pillow-heif) | 1.1.3 | LGPL-3.0 según el aviso de la rueda | [libde265](https://github.com/strukturag/libde265/tree/v1.1.3) |
| x265 (pillow-heif) | 4.3+1-e9b8812 | GPLv2 según el aviso de la rueda | [x265](https://github.com/Multicorewareinc/x265/tree/e9b8812) |
| trimesh | 5.2.2 | MIT | [trimesh](https://github.com/mikedh/trimesh) |
| pandas | 3.1.1 | BSD-3-Clause | [pandas](https://github.com/pandas-dev/pandas) |
| NumPy | 2.5.5 | BSD-3-Clause, 0BSD, MIT, Zlib y CC0-1.0 | [NumPy](https://github.com/numpy/numpy) |
| openpyxl | 3.1.5 | MIT | [openpyxl](https://foss.heptapod.net/openpyxl/openpyxl) |
| MarkItDown | 0.1.9 | MIT | [MarkItDown](https://github.com/microsoft/markitdown) |
| Magika (incluidos los modelos de la rueda) | 1.0.3 | Apache-2.0 | [Magika](https://github.com/google/magika) |
| ONNX Runtime | 1.32.0 | MIT y avisos de terceros | [ONNX Runtime](https://github.com/microsoft/onnxruntime) |
| Segno | 1.6.6 | BSD-3-Clause | [Segno](https://github.com/heuer/segno) |
| Barlow y Barlow Semi Condensed | 1.408 | OFL-1.1 | [Barlow](https://github.com/jpt/barlow) |
| JetBrains Mono | 2.211 | OFL-1.1 | [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) |

## Dependencias de Python incluidas

| Componente | Versión | Licencia | Proyecto |
| --- | --- | --- | --- |
| beautifulsoup4 | 4.15.0 | MIT | [Beautiful Soup](https://www.crummy.com/software/BeautifulSoup/) |
| certifi | 2026.11.20 | MPL-2.0 | [certifi](https://github.com/certifi/python-certifi) |
| cffi | 2.1.1 | MIT-0 | [CFFI](https://github.com/python-cffi/cffi) |
| charset-normalizer | 3.5.3 | MIT | [charset-normalizer](https://github.com/jawah/charset_normalizer) |
| click | 8.5.1 | BSD-3-Clause | [Click](https://github.com/pallets/click) |
| cobble | 0.1.4 | BSD | [cobble](https://pypi.org/project/cobble/0.1.4/) |
| cryptography | 50.0.2 | Apache-2.0 o BSD-3-Clause | [cryptography](https://github.com/pyca/cryptography) |
| defusedxml | 0.7.1 | PSFL | [defusedxml](https://github.com/tiran/defusedxml) |
| et_xmlfile | 2.0.0 | MIT | [et_xmlfile](https://pypi.org/project/et-xmlfile/2.0.0/) |
| fire | 0.7.1 | Apache-2.0 | [Python Fire](https://github.com/google/python-fire) |
| flatbuffers | 25.12.19 | Apache-2.0 | [FlatBuffers](https://github.com/google/flatbuffers) |
| fonttools | 4.69.1 | MIT | [fontTools](https://github.com/fonttools/fonttools) |
| idna | 3.20 | BSD-3-Clause | [idna](https://github.com/kjd/idna) |
| lxml | 6.2.0 | BSD-3-Clause y avisos de libxml2 y libxslt | [lxml](https://github.com/lxml/lxml) |
| mammoth | 1.13.0 | BSD-2-Clause | [Mammoth](https://github.com/mwilliamson/python-mammoth) |
| markdownify | 1.2.4 | MIT | [markdownify](https://github.com/matthewwithanm/python-markdownify) |
| packaging | 26.4 | Apache-2.0 o BSD-2-Clause | [packaging](https://github.com/pypa/packaging) |
| pdfminer.six | 20260107 | MIT | [pdfminer.six](https://github.com/pdfminer/pdfminer.six) |
| pdfplumber | 0.11.11 | MIT | [pdfplumber](https://github.com/jsvine/pdfplumber) |
| protobuf | 7.36.2 | BSD-3-Clause | [Protocol Buffers](https://github.com/protocolbuffers/protobuf) |
| pycparser | 3.12 | BSD-3-Clause | [pycparser](https://github.com/eliben/pycparser) |
| pypdfium2 y PDFium | 5.15.2 y 159.0.8149.0 | Apache-2.0, BSD-3-Clause y avisos nativos incluidos | [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) |
| python-dateutil | 4.0.0 | BSD-3-Clause | [dateutil](https://github.com/dateutil/dateutil) |
| python-docx | 1.2.0 | MIT | [python-docx](https://github.com/python-openxml/python-docx) |
| python-pptx | 1.0.2 | MIT | [python-pptx](https://github.com/scanny/python-pptx) |
| requests | 2.34.2 | Apache-2.0 | [Requests](https://github.com/psf/requests) |
| setuptools | 84.2.1 | MIT y avisos de dependencias internas | [setuptools](https://github.com/pypa/setuptools) |
| soupsieve | 4.1.3 | MIT | [Soup Sieve](https://github.com/facelessuser/soupsieve) |
| termcolor | 3.3.0 | MIT | [termcolor](https://github.com/termcolor/termcolor) |
| typing_extensions | 4.16.0 | PSF-2.0 | [typing_extensions](https://github.com/python/typing_extensions) |
| tzdata | 2026.6 | Apache-2.0 y datos de IANA | [tzdata](https://github.com/python/tzdata) |
| urllib3 | 2.8.0 | MIT | [urllib3](https://github.com/urllib3/urllib3) |
| XlsxWriter | 3.3.4 | BSD-2-Clause | [XlsxWriter](https://github.com/jmcnamara/XlsxWriter) |

## FFmpeg y FFprobe

Navaja incluye `tools/ffmpeg.exe` y `tools/ffprobe.exe` de la [compilación estática GPL de BtbN para Windows x64](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-28-13-45), versión `n8.1.3-1004-g8524289d26-20261128` (variante `win64-gpl-8.1`). SHA-256 del ZIP original: `0e0d8bf362390c7cb997979d8826131abc9b6f98bb7cf4ae579db417fa074139`. La compilación activa `--enable-gpl --enable-version3` y se distribuye bajo GPL-3.0-or-later. El texto de la licencia está en `tools/LICENSE-FFmpeg.txt`.

En la misma [página de la versión de Navaja](https://github.com/mangel21/navaja-app/releases) que ofrece el instalador y el portátil, descarga gratis `Navaja-<versión>-ffmpeg-sources.zip` y `Navaja-<versión>-ffmpeg-sources-dependencies.zip`. Juntos contienen el código fuente correspondiente de FFmpeg y de las dependencias de la compilación, sus avisos, la receta de BtbN fijada a su revisión exacta y las opciones que devuelve `tools/ffmpeg.exe -buildconf`.

La DLL de vídeo que forma parte de OpenCV incorpora otra compilación de FFmpeg (libavcodec 63.1.102, libavformat 63.1.102, libavutil 61.1.102 y libswscale 10.1.102). Sus avisos de LGPL-2.1-or-later están en `_internal/cv2/LICENSE-3RD-PARTY.txt`. El proveedor mantiene los [scripts y dependencias de sus ruedas](https://github.com/opencv/opencv-python).

## Instalador

El instalador se genera con [Inno Setup 6](https://jrsoftware.org/isinfo.php). Si falta WebView2, el instalador obtiene el bootstrapper Evergreen de Microsoft y lo ejecuta con permisos del usuario. El [runtime Evergreen](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) lo distribuye Microsoft con sus propios términos.
