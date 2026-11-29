# Banco de pruebas local

## Abrir: reproductor y visor de fotos

```powershell
python -m unittest discover -s tests -p test_viewer.py -v
python scripts/servidor_dev.py 8766          # con NAVAJA_DEMO_OPEN=<un audio>
python scripts/probar_reproductor.py 8766
python scripts/probar_reproductor.py 8766 --fotos <una foto de una carpeta con varias>
python scripts/probar_arranque.py <audio> <foto>
```

`test_viewer.py` (10 pruebas) levanta el servidor local de verdad y comprueba
el orden del Explorador, las peticiones por rangos (200, 206 y 416), que sin
token o sin registrar no se sirve nada, la forma de onda por partes y desde la
caché, etiquetas y carátula con mutagen, la copia FLAC de un WMA, imágenes
nativas tal cual, TIFF y HEIC convertidos una sola vez y la orientación EXIF.

Las dos pruebas de punta a punta manejan la interfaz en Edge sin ventana y sin
sonido por el protocolo de DevTools (`websockets`): reproductor (13
comprobaciones: suena al abrir, teclado, arrastrar la cinta, cola, mini
reproductor, consola limpia) y visor (abre ajustada, zoom 26× con rejilla y
cuentagotas, foto siguiente a la vista en 0,12 s gracias a la precarga, HEIC y
TIFF visibles, zoom 128×, modo foco). `probar_arranque.py` lanza la app real
aislada (`NAVAJA_HOME`, `NAVAJA_PORT`, sin sonido) y mide el doble clic.

El 29 de octubre de 2026 pasó todo. Tiempos en este portátil: con Navaja
cerrada, un MP3 suena a los 1,9 s (interfaz a 1,4 s; antes los motores tardaban
2,2 s solo en importarse y ahora 0,35 s); con Navaja abierta, un MP3 suena en
0,18 s y una foto de 4000 × 3000 se ve en 0,26 s. Tras los imports perezosos de
PyMuPDF, pandas y trimesh, `run_all.py` dio 450 OK / 0 fallos en pdf, data,
model3d e image.

## Mismo formato e icono de Windows

```powershell
python -m unittest discover -s tests -p test_same_format.py -v
python -m unittest discover -s tests -p test_taskbar.py -v
```

La primera prueba genera un MP4 temporal y comprueba que el modo automático
no crea una salida ni modifica los bytes o la fecha del original. También
cubre recodificación explícita, copia de flujos, reducción de resolución y
conversión a otro contenedor. El banco general fuerza recodificación cuando
prueba el mismo contenedor para seguir comprobando esa ruta.

Las pruebas de Windows guardan y vuelven a leer un acceso directo temporal,
y comprueban en una ventana oculta la identidad, el icono y la orden de apertura
que usa la barra de tareas. No anclan ni desanclan aplicaciones del usuario.

## Regresión de vídeos de iPhone

```powershell
python -m unittest discover -s tests -p test_iphone_audio.py -v
```

Genera MOV temporales con HEVC de 10 bits, AAC y una entrada APAC sin códec
reconocido, antes y después del AAC. Comprueba conversión por CPU y GPU (si
está disponible), copia de flujos, compresión, extracción de audio y vídeo sin
audio. Verifica las pistas de salida y decodifica completos los resultados con
sonido. No necesita vídeos personales ni descargar muestras.

El 29 de octubre de 2026 pasaron las siete pruebas y 26 comprobaciones del
banco rápido de vídeo y conversión de audio. Se reprodujo además el error
original con `IMG_4378.MOV` y se verificaron cinco conversiones de tres vídeos
reales (`IMG_4378`, `IMG_4065`, `IMG_4311`): MP4 con H.264 y AAC estéreo;
el modo de copia conserva HEVC. Las salidas se decodificaron completas.

Los MOV del iPhone pueden incluir una pista de audio espacial APAC junto al
AAC estéreo. El motor selecciona por índice las pistas cuyo códec reconoce
FFprobe y descarta las desconocidas. Conserva varias pistas compatibles si
las hay; si ninguna es compatible, informa del error para evitar una salida
sin sonido. Esto no añade un decodificador de audio espacial APAC.

Desde la raíz del proyecto, con Python 3.13:

```powershell
python tests/make_fixtures.py
python tests/run_all.py --only document
python tests/run_all.py --only data
python tests/run_all.py --only model3d
python tests/run_all.py --only image
```

`--fast` limita cada operación/salida a una muestra. Sin `--only` se prueban
todas las operaciones locales registradas. Las operaciones que requieren
Internet se omiten expresamente. Las operaciones por lote reciben dos archivos.
Las muestras y los resultados están ignorados por Git. Cada ejecución guarda
su informe JSON en `tests/out/`, con los errores completos.

## Resultado del 29 de octubre de 2026

Ejecución completa en la sesión del usuario (con Word y PowerPoint por COM):
**898 OK / 0 FALLO**, con los siete motores cargados (imagen, vídeo, audio, PDF,
documentos, datos y 3D; las descargas se prueban aparte porque usan internet).

Dentro del sandbox de Codex, Word y PowerPoint no arrancan por COM (HRESULT
-2147023584); `run_all.py` separa esas conversiones como «requieren Office».

No se generaron PSD (Pillow no escribe este formato), XLS (falta xlwt), ODS
(falta odfpy) ni DAE (falta pycollada). El lector de XLS también requiere xlrd.
No se han instalado dependencias. Un motor ausente de otra familia no convierte en fallo las pruebas seleccionadas.

Se comprobaron además seis combinaciones: CSV con primera hoja/coma/UTF-8,
CSV con todas las hojas/punto y coma/BOM, y STL/PLY en ASCII y binario con
escala 25,4. Las seis pasaron, leyendo de nuevo los resultados para comprobar
columnas, número de hojas y dimensiones. Se inspeccionó la miniatura de una
caja a 160 px: fondo transparente y caras legibles.

## Segunda ejecución completa del 29 de octubre de 2026

Se ejecutaron `python tests/make_fixtures.py` y `python tests/run_all.py`, sin
filtros: **882 OK, 4 FALLO y 12 requieren Office**, sin motores no cargados.

| Familia | OK | FALLO | Requieren Office |
| --- | ---: | ---: | ---: |
| Imágenes | 231 | 0 | 0 |
| Vídeo | 234 | 0 | 0 |
| Audio | 117 | 4 | 0 |
| PDF | 59 | 0 | 0 |
| Documentos | 81 | 0 | 12 |
| Datos | 48 | 0 | 0 |
| 3D | 112 | 0 | 0 |

Los cuatro fallos corresponden a `audio.trim[exact]` con `muestra.aac`,
`muestra.aif`, `muestra.aiff` y `muestra.wma`: todos devuelven
`JobError: Este archivo no tiene pista de vídeo.` al solicitar el tramo
0:00.5–0:01.5. Se conservan en el informe como fallos del motor.

Las operaciones con `internet=True` siguen omitidas. Los 13 vídeos tienen
pistas de vídeo y audio, verificadas con FFprobe. PDF incluye los tres modos
de división y composición, mezclando PDF e imagen, y desbloqueo de copias
protegidas, con contraseña correcta e incorrecta. Los descriptores deben
devolver claves y valores de tipo `str`; las miniaturas deben medir como
máximo 160 px. Las salidas pueden ser archivos o carpetas con contenido.

Retrospectiva de esta ejecución: antes de interpretar un fallo, comprobar
que la muestra contiene los flujos necesarios y que la operación recibe
opciones válidas. Ejecutar el banco completo una vez y agrupar su JSON por
familia, separando las restricciones de Office. Para cambios de comillas sin
formateador instalado, comparar el AST antes y después evita cambios de
comportamiento. No se instalaron dependencias. La retrospectiva queda aquí
porque el vault está fuera de las rutas con permiso de escritura del sandbox.

## Procedimiento y retrospectiva

Primero comprobar las interfaces del núcleo y las dependencias instaladas;
después generar muestras con recursos locales y ejecutar cada familia por
separado. Usar los informes JSON para distinguir fallos de conversión de
dependencias ausentes. Exportar las mallas a memoria antes de escribirlas evita
dejar archivos abiertos si falta un exportador. Los GLTF de prueba llevan sus
buffers incrustados para que una muestra no sobrescriba los de otra.

En Windows, configurar stdout y stderr en UTF-8 permite redirigir la tabla con
flechas a un archivo sin errores de cp1252. Comprobar las opciones que cambian
el contenido leyendo de nuevo las salidas, además de verificar su tamaño.
