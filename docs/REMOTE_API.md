# Acceso desde el móvil: contrato entre `navaja/remote.py` y `ui/remote/`

La Navaja del PC sirve una web instalable (PWA) en `http://127.0.0.1:47630` (`brand.REMOTE_PORT`). El móvil entra
por Tailscale: `tailscale serve --bg --https=<puerto> http://127.0.0.1:47630` publica esa web en
`https://<pc>.<tailnet>.ts.net[:puerto]`, solo dentro de la red Tailscale del usuario y con HTTPS de verdad
(hace falta para instalar la PWA, para el portapapeles y para compartir archivos). El servidor escucha solo en
127.0.0.1, así que el firewall de Windows no interviene.

Todo es del mismo origen. JSON en UTF-8. Los errores devuelven `{"error": "texto para el usuario"}` con código 4xx/5xx.

## Sesión

- Cookie `nv_s` (HttpOnly, SameSite=Lax, Secure con un nombre `*.ts.net`), un año; un móvil que no entra en 90 días
  se olvida solo. Sin cookie válida,
  `/` sirve `pair.html` y `/api/*` responde `401 {"error": "Sin sesión"}`.
- Las peticiones que cambian algo (POST) deben llevar la cabecera `X-Navaja: 1`. El servidor rechaza un POST sin
  ella, o con un `Origin` de otro sitio, con `403`.
- El servidor solo atiende si la cabecera `Host` es `127.0.0.1:<puerto>`, `localhost:<puerto>` o un nombre
  `*.ts.net` (protección contra DNS rebinding).

### `POST /api/pair`
Cuerpo `{"code": "123456", "name": "iPhone de Ana"}` o `{"token": "<del QR>", "name": "…"}`.
El código y el token los genera el PC al pulsar «Vincular un móvil». Valen 10 minutos y una sola vez.
- `200 {"ok": true, "device": {"id": "d_ab12", "name": "iPhone de Ana"}}` y la cookie.
- `401 {"error": "Código incorrecto o caducado"}` · `429 {"error": "Demasiados intentos. Espera unos minutos."}`

El QR abre `https://…/#pair=<token>`. `pair.html` lee el fragmento y llama a `/api/pair` sin que el usuario escriba nada.
El nombre del dispositivo lo propone la página a partir del navegador (p. ej. «iPhone», «Android») y se puede cambiar.

### `POST /api/logout`
Olvida este dispositivo. `200 {"ok": true}` y borra la cookie.

## Información y catálogo

### `GET /api/info`
```json
{"name": "Navaja", "version": "1.0.0", "pc": "ORDENADOR", "device": {"id": "d_ab12", "name": "iPhone"},
 "upload_max": 4294967296, "licensed": true}
```

### `GET /api/catalog`
Lo mismo que usa la app de escritorio, sin operaciones ocultas ni las que necesitan internet:
```json
{"kinds": {"image": {"label": "Imagen", "exts": ["jpg", "heic", "…"]}, "…": {}},
 "operations": [{"id": "image.convert", "kind": "image", "label": "Convertir", "description": "…",
                 "targets": ["jpg", "png", "webp"], "batch": "each", "accepts": null, "target_accepts": {},
                 "options": [{"id": "quality", "label": "Calidad", "type": "int", "default": 85, "min": 1, "max": 100,
                              "step": 1, "unit": "%", "help": "", "choices": null, "targets": ["jpg", "webp"]}]}]}
```
- `kind` de un archivo: por su extensión en `kinds[*].exts` (en minúsculas, sin punto).
- Una operación vale para un archivo si `accepts` es null y su `kind` coincide, o si la extensión está en `accepts`.
- `targets`: formatos de salida a elegir (vacío: no se elige). `target_accepts[t]`: si existe, ese formato solo se
  ofrece para esas extensiones de entrada.
- `options[*].type`: `choice` (`choices` = `[[valor, etiqueta], …]`), `int`, `float`, `bool`, `text`, `pages`
  (texto como `1-3,5`). Una opción con `targets` solo se muestra si el formato elegido está en la lista.
- `batch: "all"`: un único trabajo con todos los archivos (unir PDF). `"each"`: uno por archivo.

## Archivos del PC

### `GET /api/places`
`{"places": [{"name": "Descargas", "path": "C:\\Users\\ana\\Downloads", "icon": "download"}, …], "inbox": "C:\\…\\Navaja\\Desde el móvil"}`
Las carpetas habituales del usuario y las unidades. Solo se puede navegar dentro de ellas.

### `GET /api/list?path=<ruta absoluta>`
```json
{"path": "C:\\Users\\ana\\Pictures", "name": "Imágenes", "parent": "C:\\Users\\ana" ,
 "entries": [{"name": "IMG_0001.HEIC", "path": "C:\\…\\IMG_0001.HEIC", "dir": false, "size": 2345678,
              "mtime": 1764412345.2, "ext": "heic", "kind": "image", "cloud": false,
              "url": "/f?p=…&e=…&k=…", "dl": "/f?p=…&e=…&k=…&dl=1", "thumb": "/thumb?p=…&e=…&k=…",
              "trashable": false}]}
```
Carpetas primero y luego por nombre; sin ocultos; como mucho 3000 entradas (`"truncated": true` si hay más).
`parent` es null en la raíz de un lugar. `thumb` solo para imágenes, vídeos y PDF. `cloud`: está solo en OneDrive
(no se pide miniatura y abrirlo lo descargaría entero). `403` fuera de los lugares permitidos.

### `POST /api/upload?name=<nombre del archivo>`
El cuerpo es el archivo tal cual (`Content-Type: application/octet-stream`, `Content-Length` obligatorio).
Se guarda en la bandeja de entrada (`inbox`, dentro de Descargas); si el nombre existe, se numera.
`200 {"file": {entrada como en /api/list}}` · `413` si pasa de `upload_max` · `415` con programas y accesos
directos (`.exe`, `.bat`, `.lnk`, `.ps1`…) · `507` si el disco del PC se quedaría con menos de 2 GB libres.
La página usa `XMLHttpRequest` para enseñar el progreso de subida.

### `GET /f?p=<ruta>&e=<caducidad>&k=<firma>[&dl=1]`
El archivo, con `Range` (el reproductor del iPhone lo necesita) y el tipo MIME correcto. Con `dl=1`, como descarga
(`Content-Disposition: attachment`). La firma sirve sin cookie: el visor de iOS pide los archivos sin ella.
`403` si la firma no vale.

### `GET /thumb?p=<ruta>&k=<firma>&s=<lado, 64-512>`
Miniatura JPEG o PNG. `404` si no hay.

## Trabajos

### `POST /api/jobs`
```json
{"op": "image.convert", "inputs": ["C:\\…\\IMG_0001.HEIC"], "target": "jpg", "opts": {"quality": 85},
 "dest": "inbox"}
```
`dest`: `"inbox"` (carpeta «Para el móvil», junto a la bandeja de entrada; lo normal con lo que se ha subido) o
`"same"` (junto al original en el PC). Las opciones que falten toman su valor por defecto.
El servidor lo comprueba todo contra el catálogo: `target` tiene que estar en `targets` (y en `target_accepts` para
esas entradas; sin `targets` se ignora), cada archivo tiene que ser del tipo que admite la operación y cada opción
de su tipo (`choice` dentro de `choices`, números dentro de `min`/`max`, texto de 200 caracteres como mucho). Si no,
`400` con el motivo. Desde el móvil nunca se reemplaza un archivo que ya exista.
`200 {"jobs": [trabajo, …]}` · `400 {"error": "…"}` si la operación no admite esos archivos.

### `GET /api/jobs`
`{"jobs": [trabajo, …]}`, los de esta sesión de Navaja (también los lanzados en el PC), del más nuevo al más viejo,
como mucho 50. La página lo consulta cada segundo mientras haya alguno en marcha y cada 5 s si no.

Trabajo:
```json
{"id": "j12", "op": "image.convert", "label": "Convertir a JPG", "status": "running",
 "progress": 0.42, "message": "3 de 7", "error": "", "remote": true,
 "inputs": [{"name": "IMG_0001.HEIC", "path": "C:\\…"}],
 "outputs": [{entrada como en /api/list}], "created": 1764412345.2, "finished": null}
```
`status`: `queued`, `running`, `done`, `error` o `cancelled`. `progress` entre 0 y 1, o null si no se sabe.

### `POST /api/jobs/<id>/cancel`
`200 {"ok": true}`.

### `POST /api/trash`
`{"path": "…"}` manda a la Papelera un archivo de la bandeja de entrada o de «Para el móvil». `403` con cualquier otro.

## PWA

`/manifest.webmanifest`, `/sw.js` (solo guarda en caché la interfaz, nunca `/api`, `/f` ni `/thumb`),
`/icon-192.png`, `/icon-512.png`, `/fonts/*.woff2` (las de `ui/fonts`). Archivos de la interfaz en `ui/remote/`:
`index.html`, `pair.html`, `app.js`, `app.css`, `sw.js`, `manifest.webmanifest`.

La web usa el idioma principal del navegador (español si empieza por `es`, inglés en los demás casos). Envía
`Accept-Language` en las peticiones de API para recibir el catálogo, el progreso y los errores en el mismo idioma.
Los identificadores de operaciones y opciones conservan sus valores. Las peticiones sin cabecera reciben español.

## Defensas (resumen)

- Enlaces firmados que caducan a las 12 h; quitar un móvil cambia la clave y cancela sus trabajos en marcha.
- Nunca se ven `AppData`, `.ssh`, `.aws`, `.config`, la carpeta de datos de Navaja, `Program Files`, `ProgramData` ni
  `Windows`, ni la carpeta personal entera (solo Escritorio, Descargas, Documentos, Imágenes, Música, Vídeos y OneDrive;
  con «Todo el PC», también las unidades).
- `/f` solo abre en el navegador imágenes, vídeo, audio, PDF y texto; todo lo demás va como descarga, con
  `Content-Security-Policy: sandbox` (salvo el PDF).
- Los trabajos que vienen del móvil llevan `_remote`: Pandoc va con `--sandbox` y sin incrustar ni extraer recursos.
  FFmpeg y FFprobe solo leen por el protocolo `file`. Word y PowerPoint abren sin macros.
- Peticiones con `Tailscale-Funnel-Request` (la web publicada en internet con Funnel) se rechazan; Ajustes avisa.

