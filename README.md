# Navaja

Conversor de archivos local para Windows. Junta en una sola app lo que antes
pedía una web distinta para cada cosa: cambiar de formato fotos, vídeos, audio,
documentos, hojas de cálculo y modelos 3D; editar PDF (unir, ordenar, girar,
quitar páginas, comprimir, poner o quitar contraseña); y descargar vídeo o audio
de YouTube, X, TikTok, Instagram y cientos de sitios más. Además abre los
archivos: reproduce audio y vídeo, muestra fotos y lee PDF, rápido y sin salir de la app,
y cualquiera de ellos se puede sacar a una ventanita aparte.

Todo se procesa en este ordenador. Solo las descargas usan internet.

## Abrirla

- Doble clic en **Navaja** (Escritorio o menú Inicio).
- Clic derecho en cualquier archivo o carpeta → **Abrir con Navaja**. En
  Windows 11 está en «Mostrar más opciones» (o Mayús + clic derecho). Con varios
  archivos seleccionados, entran todos en la misma ventana.
- Doble clic en un audio o una foto, si eliges Navaja para ese tipo (Ajustes →
  Abrir con doble clic; o clic derecho → Abrir con → Navaja → Usar siempre).
  Con Navaja ya abierta, suena o se ve en unas décimas.
- A mano: `pythonw main.py [--abrir] [archivos...]`

## Qué hay dentro

| Vista | Para qué |
|---|---|
| Convertir | Arrastra archivos de cualquier tipo. A la derecha eliges qué hacer con cada tipo (formato, calidad, recortar, comprimir…). Al pulsar Convertir, esos archivos pasan a una pestaña propia con el progreso total, el tiempo que queda y una animación con vistas previas; la pestaña «Nueva» queda libre para preparar otra tanda, que espera en cola. |
| PDF | Editor de páginas: junta varios PDF e imágenes, ordena arrastrando, gira (R), quita (Supr) y guarda en un PDF, en un PDF por página o en imágenes. |
| Descargar | Pega un enlace, mira qué es y bájalo en MP4, MP3 o M4A. Admite listas. Los enlaces de Spotify (canción, álbum o lista) se bajan en MP3 o M4A: se busca la misma canción en YouTube por artista, título y duración, y se le ponen las etiquetas y la carátula de Spotify. |
| Abrir | Reproductor de audio y de vídeo, visor de fotos y lector de PDF. **Vídeo:** MP4, MOV, MKV y WebM con H.264, VP9 o AV1 se ven tal cual (un 4K en 0,25 s); el HEVC del iPhone, AVI, MPEG-TS, WMV, FLV, MPEG-2… los convierte FFmpeg al vuelo con la GPU mientras se ven (0,8 s hasta la imagen; etiqueta «Al vuelo»). Deslizar sobre el vídeo avanza o vuelve, mantenerlo pulsado va a 2×, la rueda salta de 5 en 5 s, la barra enseña miniaturas, la carpeta está en la lista (L) y en las flechas, velocidad, repetir, fotograma a fotograma (, .), pantalla completa (F o doble clic) y recuerda dónde se quedó en los de más de 5 min. **Ventana aparte (P o el botón):** el reproductor (mini, con su disco y su cinta), un vídeo, las fotos o un PDF salen a una ventanita sin barra de Windows que se arrastra desde arriba, se redimensiona por el borde y puede estar siempre delante, normal o siempre detrás; «Volver» la mete otra vez en la ventana principal. El audio y el vídeo no se cortan al cambiar de ventana. Abrir otro archivo del mismo tipo con una ventana aparte abierta lo abre ella. El audio suena con su forma de onda, que se arrastra como una cinta bajo un cabezal fijo (clic para saltar, rueda para moverse, Ctrl + rueda para acercar), con la carátula girando como un disco, el resto de la carpeta en cola, repetir, aleatorio, velocidad y teclas multimedia de Windows. Mientras suena, un mini reproductor queda en el panel lateral. Las fotos se abren ajustadas; la rueda acerca hacia el cursor hasta 128×, sin suavizado desde 2× y con rejilla de píxel desde 8×, y la barra dice la posición y el color del píxel bajo el cursor (C lo copia). Las vecinas se precargan, así que pasar de foto es instantáneo. F deja solo la foto. HEIC, TIFF, PSD, WMA, AIFF o ALAC pasan por una copia en caché la primera vez. **PDF:** se pintan solo las páginas que se ven, a la resolución de la pantalla ; pestañas, miniaturas, índice, búsqueda con resultados en la barra lateral, páginas sueltas o dobles (con o sin portada sola), continuo o página a página, zoom hacia el cursor, selección de texto, enlaces, recuerda dónde te quedaste y recarga solo si otro programa cambia el archivo. Se resalta, subraya o tacha seleccionando; los comentarios son tarjetas junto al texto y una lista en la barra lateral; todo se guarda **dentro del PDF** (anotaciones estándar, visibles en cualquier lector) con copia de seguridad previa. Blanco por defecto; T lo pasa a oscuro. |
| Archivos | Explorador: doble clic para abrir (audio, fotos y PDF en Navaja; lo demás con su programa; accesos directos a carpetas, aquí), pestañas, lista virtualizada (20 000 archivos en 0,3 s), selección por recuadro, columnas que se ensanchan, se ajustan con doble clic o se ocultan, iconos con un tono por tipo, vista de iconos con miniaturas, panel de detalles (tamaño de carpeta, SHA-256), filtro (Ctrl+F) y búsqueda en subcarpetas al escribir (Ctrl+Mayús+F, con `*` y `?`), Ir a carpeta (Ctrl+P), vista rápida (Espacio; en un panel a la derecha que sigue al cursor, o en una hoja encima), cambio de nombre en lote (F2 con varios), deshacer (Ctrl+Z), duplicar (Ctrl+D), ZIP, copiar, cortar y pegar con el portapapeles de Windows, mover arrastrando (quedarse encima de una pestaña o carpeta la abre), Papelera, anclados, Recientes, ocultos (Ctrl+H) y botones laterales del ratón. Columna «Detalles» con la duración de audios y vídeos y la resolución de las fotos, tamaño de las carpetas, filtro por tipo en la cabecera «Tipo», separadores por fecha (Hoy, Ayer…) y «Carpetas primero» desde la barra de abajo, minimapa de la carpeta y barras laterales con ancho ajustable. Propiedades propias (Alt+Intro). F1 enseña todos los atajos. Copiar y mover los hace el propio Windows; borrar también, pero sin su ventana: el progreso sale en la barra de abajo. |
| Actividad | Todo lo hecho en la sesión, con acceso al resultado. |
| Ajustes | Apariencia (y ayudas al pasar el ratón, apagadas por defecto: el recuadro de Windows no sale nunca), el marcador del progreso de las conversiones (paneles, segmentos o puntos), la vista rápida, dónde se guardan los resultados, integración con Windows (también abrir con doble clic) y estado de los motores. |

Por defecto Navaja **pregunta dónde guardar** y el diálogo se abre en la carpeta
de los originales, así que con Intro se queda al lado. En **Ajustes → Archivos
con el mismo nombre** puedes activar **Reemplazar archivos existentes** para
conversiones y PDF. Si lo desactivas, crea `foto (1).jpg`, `foto (2).jpg`…
El archivo de origen se conserva. Las carpetas de resultados llevan un nombre
nuevo cuando ya existe una con el mismo nombre.

Atajos: `Ctrl+1…5` cambia de vista, `Ctrl+O` añade o abre, `Ctrl+Intro` convierte o guarda.
Los de Abrir están en la propia vista cuando no hay nada abierto (Espacio, flechas,
`0…9`, `M`, `R`, `S`, `[ ]` para el audio; flechas, rueda, `0`, `1`, `C`, `F` para las fotos).

Para MP4, MOV y MKV, el modo **Automático** conserva el original si ya tiene
el formato elegido y no necesita reducirse: no crea otra copia. Para cambiar
el códec o la calidad dentro del mismo formato, elige **Recodificar**. Volver
a codificar puede aumentar el tamaño; para reducirlo está **Comprimir**.

Los accesos directos y la ventana comparten la identidad de Navaja y su icono,
también al anclarla a la barra de tareas. Si tienes un anclaje antiguo con el
icono de Python, desánclalo y vuelve a anclar Navaja después de abrirla.

## Sin ventana (para agentes o scripts)

```bash
navaja formatos                              # qué entra y qué sale
navaja formatos video                        # operaciones de vídeo con sus opciones
navaja convertir "C:/fotos/*.heic" -a jpg    # junto al original
navaja convertir clip.mov -a mp4 -o C:/salida --opt height=720
navaja op pdf.merge a.pdf b.pdf -o C:/salida
navaja op pdf.compress informe.pdf --opt level=fuerte
navaja op video.trim clip.mp4 --opt start=0:10 --opt end=0:25
navaja descargar "https://youtu.be/…" -a mp3
navaja info archivo.pdf
```

`navaja` es un lanzador de Git Bash en `~/bin`. Desde cualquier otra consola:
`python C:\Users\migue\OneDrive\Escritorio\Navaja\cli.py …`. Añade `--json` para
una salida que se pueda leer desde otro programa. Sale con código 0 si todo fue
bien, 1 si algún archivo falló y 2 si la orden estaba mal escrita.

## Motores

| Tipo | Motor |
|---|---|
| Vídeo y audio | FFmpeg, con NVENC de la GPU NVIDIA para H.264 |
| Imágenes | Pillow, pillow-heif (HEIC) y PyMuPDF (SVG) |
| PDF | PyMuPDF; pdf2docx para pasar a Word |
| Documentos | Pandoc, Microsoft Word y PowerPoint por COM, MarkItDown |
| Datos | pandas y openpyxl |
| 3D | trimesh (miniaturas propias, sin OpenGL) |
| Descargas | yt-dlp (se actualiza desde Ajustes); Spotify con su página pública, sin cuenta, y mutagen para las etiquetas |

## Estructura

```
main.py              ventana, instancia única, arrastrar y soltar
cli.py               línea de comandos (navaja/cli.py)
navaja/registry.py   catálogo: cada operación declara entradas, salidas y opciones
navaja/jobs.py       cola de trabajos en paralelo, progreso, cancelación, nombres de salida
navaja/engines/      un módulo por tipo de archivo
navaja/api.py        lo que la interfaz puede pedir a Python
navaja/viewer.py     Abrir: servidor local con rangos, forma de onda, carátulas, copias para ver
ui/                  interfaz (HTML, CSS y JS sin compilación)
ui/js/player.js      lo que suena (un único <audio>), cola, modos, teclas multimedia
ui/js/wave.js        forma de onda en <canvas> y el bucle de animación común
ui/js/imageview.js   visor de fotos: precarga, zoom hasta el píxel, cuentagotas
ui/js/videoview.js   vídeo: directo o al vuelo (/tx/), deslizar, 2×, miniaturas (/story/), lista
ui/float.html        ventana aparte (ui/js/float.js, ui/css/float.css): mini reproductor, vídeo, fotos, PDF
navaja/files.py      explorador: listados, Papelera, portapapeles, búsqueda, ZIP, lotes
ui/js/views/files.js explorador: lista virtualizada, recuadro, columnas, pestañas, deshacer
ui/js/quicklook.js   vista rápida (Espacio)        ui/js/batchrename.js  nombres en lote
ui/js/fxpalette.js   Ir a carpeta (Ctrl+P) y atajos (F1)
scripts/             servidor de desarrollo, icono, pruebas de punta a punta de Abrir
tests/               muestras y banco de pruebas de todas las conversiones
```

Añadir una conversión nueva es escribir una función con `@operation(...)` en su
motor: la interfaz y la línea de comandos la recogen solas.

La interfaz no lee archivos del disco: `viewer.MediaServer` los sirve desde
`127.0.0.1` con un token por sesión, solo los que se han abierto, y admite
peticiones por rangos para saltar en el audio. La forma de onda llega por partes
mientras FFmpeg decodifica (50 picos por segundo) y se guarda en caché.

Arranque rápido: los motores se cargan en segundo plano mientras se abre la
ventana, y PyMuPDF, trimesh y pandas se importan la primera vez que se usan
(`tools.LazyModule`; Api los precarga 2 s después). Si un motor necesita una
librería pesada, que la importe así y no en la cabecera del módulo.

## Desarrollo

```bash
python tests/make_fixtures.py         # genera muestras de cada formato
python tests/run_all.py [--only pdf]  # prueba todas las conversiones
python -m unittest discover -s tests -p test_viewer.py   # servidor, picos, metadatos, imágenes
python scripts/servidor_dev.py        # interfaz en http://127.0.0.1:8765/?dev
python scripts/probar_reproductor.py 8766 [--fotos <imagen>]   # Abrir de punta a punta (Edge sin ventana)
python scripts/probar_arranque.py <audio, foto o vídeo> [otro]  # cuánto tarda la app real en abrir
python -m unittest tests.test_video                              # vídeo: planes, conversión al vuelo, miniaturas
python -m unittest tests.test_files tests.test_files_extra      # explorador (backend)
python scripts/probar_archivos.py 8767                          # explorador con teclado (20 000 archivos)
python scripts/probar_archivos_raton.py 8767                    # explorador con ratón real (doble clic, recuadro…)
python -m navaja.winshell uninstall   # quita accesos directos, clic derecho y «Abrir con»
```

`?dev&demo=open&view=open&file=<ruta>` abre ese archivo en el servidor de
desarrollo. Para probar la app real sin tocar la del usuario: `NAVAJA_HOME`
(otra carpeta de ajustes y caché), `NAVAJA_PORT` (otra instancia única) y
`NAVAJA_TIMING=1` (apunta tiempos en `arranque.log`).
