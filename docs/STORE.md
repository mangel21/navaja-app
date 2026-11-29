# Navaja en la Microsoft Store (MSIX)

Guía para publicar Navaja en la Microsoft Store como segundo canal de venta, junto a Polar (`docs/PRECIO.md`).
Escrita el **29-11-2026**. Cada dato lleva una marca:

- ✅ **Comprobado** en la documentación de Microsoft (con enlace) o probado en este equipo.
- ❓ **Supuesto**: no lo he visto en la documentación o es de memoria. Confírmalo antes de fiarte.

No se ha creado ninguna cuenta, no se ha subido nada y no se ha rellenado ningún formulario de Partner Center.

## 1. Lo que ya está hecho

| Pieza | Dónde |
|---|---|
| Plantilla del manifiesto (runFullTrust, es-ES y en-US, sin asociaciones de archivo) | `packaging/msix/AppxManifest.xml` |
| Iconos generados desde la marca (`_MARK` de `navaja/remote.py`) | `packaging/msix/make_assets.py` |
| Montaje y empaquetado con `makeappx` | `packaging/build_msix.ps1` |
| Plantilla de los datos de Partner Center | `packaging/msix/identity.example.json` |

Para generar el paquete (hace falta haber ejecutado antes `packaging\build.ps1 -Stage Application`):

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build_msix.ps1
```

Deja `Navaja-<versión>.msix` y su `.sha256` en `%LOCALAPPDATA%\NavajaBuild\artifacts`, y las imágenes de la ficha
(icono de 300 × 300 y arte de 1920 × 1080) en `%LOCALAPPDATA%\NavajaBuild\msix\store-listing`. No copia la carpeta de
la app: pasa a `makeappx` una lista de archivos. Sin `identity.json` el paquete es de prueba (`Navaja-<versión>-test.msix`)
y no vale para la Store. Opciones: `-Sign` (firma de prueba con un certificado autofirmado del almacén del usuario),
`-Wack` (Windows App Certification Kit), `-NoCliAlias`, `-AppDir`, `-OutDir`, `-IdentityFile`.

Qué hace el script con la carpeta de PyInstaller, para que no sorprenda:

- Deja fuera `docx\templates\default-docx-template\` (trae `[Content_Types].xml`, `_rels` y `.rels`, nombres reservados
  de los paquetes OPC; `makeappx` falla con 0x8007007b). Navaja no lo usa: python-docx abre `templates\default.docx`.
  Si se prefiere, `packaging/navaja.spec` puede excluir esa carpeta de `collect_data_files("docx")`.
- Genera `resources.pri` con `makepri`: los iconos con `scale` y `targetsize` lo necesitan (✅
  [Microsoft: componentes del paquete](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-manual-conversion)).
- Añade el alias `navaja-cli` (la línea de órdenes funciona desde cualquier terminal). `makeappx` pidió
  `desktop4:SupportsMultipleInstances="true"` en la aplicación para permitir un alias de consola; ya está puesto y no
  molesta, porque Navaja decide sola su instancia única (`main.py`).

### Qué se ha validado y qué no

| Prueba | Resultado |
|---|---|
| `makeappx pack` valida el manifiesto contra el esquema y que existan los archivos citados | ✅ Pasa. 2.254 archivos, 307,5 MiB (322.470.791 bytes, firmado de prueba) con FFmpeg dentro. |
| Registro del diseño sin empaquetar (`Add-AppxPackage -Register`) | ✅ Funciona en este PC, que ya tenía el modo de desarrollador activo. Se registró, se probó y se quitó. |
| La app arranca con identidad de paquete (`GetPackageFullName` devuelve 0, ventana «Navaja», WebView2 cargado) | ✅ |
| `navaja-cli formatos` desde el alias `%LOCALAPPDATA%\Microsoft\WindowsApps\navaja-cli.exe` | ✅ Imprime la lista. |
| Los datos van al almacén privado del paquete (`%LOCALAPPDATA%\Packages\<PFN>\LocalCache\Roaming\NavajaApp`) y no al `%APPDATA%` real | ✅ |
| Instalar el `.msix` firmado con el certificado de prueba | ❌ Falla con 0x800B0109 (raíz no confiable). Confiar en el certificado exige el almacén del equipo y permisos de administrador; no se ha hecho. |
| Windows App Certification Kit (`appcert.exe`) | ❌ No se pudo: pide elevación («La operación solicitada requiere elevación»). Ejecútalo tú desde un PowerShell de administrador con `-Wack`, o deja que lo pase la Store. |
| Instalar el `.msix` desde la Store | ❌ No probado: aún no hay cuenta. |

## 2. Crear la cuenta de particular

1. Entra por **https://storedeveloper.microsoft.com** y pulsa «Get started for free». ✅ Es la única puerta del flujo
   nuevo; si entras desde Partner Center, Xbox o Visual Studio verás el flujo antiguo.
   ([Abrir una cuenta de desarrollador](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account))
2. Elige «Individual developer (free)». ✅ La cuenta de particular no cuesta nada en el flujo nuevo
   ([Registro gratuito para particulares](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer),
   [anuncio](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/)).
3. Inicia sesión con una cuenta Microsoft **personal** (no de trabajo). ✅
4. Verifica la identidad con un documento oficial y un selfi, desde el móvil. ✅
5. Completa el perfil y pulsa «Go to Partner Center dashboard», con la misma cuenta. ✅

Cosas a saber:

- ✅ Una cuenta de particular no se puede convertir en de empresa; habría que abrir otra.
- ✅ La directriz 10.8.3 de las [políticas de la Store](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)
  (v7.20) prohíbe que un producto de cuenta de particular exija datos financieros para su función principal. Navaja no
  los pide.
- ❓ Para cobrar hace falta el **perfil de pago y el fiscal** (Configuración de la cuenta → Pago y datos fiscales). Las páginas
  de apertura de cuenta no lo explican; [esta](https://learn.microsoft.com/en-us/partner-center/account-settings/set-up-your-payout-account)
  habla del programa Marketplace, que es otro. Una Q&A de Microsoft dice que un particular fuera de EE. UU. rellena el
  formulario **W-8** por internet (respuesta de la comunidad, sin confirmar). Esto enlaza con el alta en Hacienda de
  `docs/DECISIONES.md` (punto 3): hazlo antes de la primera venta, no antes de enviar el paquete.

## 3. Reservar el nombre y sacar los datos del manifiesto

1. Partner Center → **Apps and games** → **New product** → **MSIX or PWA app** → escribe el nombre → «Check availability»
   → «Reserve product name». ❓ (las páginas de apertura de cuenta no cubren este paso; el flujo es el habitual). El nombre
   debe ser único en la Store: si «Navaja» está cogido, planes B: «Navaja: conversor de archivos y PDF», «Navaja App».
2. Abre el producto → **Product management** → **Product identity**. Ahí están los tres datos del manifiesto: ❓
   (nombres de campo de memoria).

   | Campo de Partner Center | Va en el manifiesto como | En `identity.json` |
   |---|---|---|
   | `Package/Identity/Name` | `<Identity Name="…">` | `name` |
   | `Package/Identity/Publisher` (empieza por `CN=`) | `<Identity Publisher="…">` | `publisher` |
   | `Package/Properties/PublisherDisplayName` | `<PublisherDisplayName>` | `publisherDisplayName` |
   | El nombre reservado | `<DisplayName>` | `displayName` |

3. Copia `packaging/msix/identity.example.json` a `packaging/msix/identity.json` y pega los tres valores (no son
   secretos; puedes confirmarlos en git). Con ese archivo, `build_msix.ps1` genera `Navaja-<versión>.msix` sin sufijo
   `-test`.
4. La versión sale de `brand.VERSION` en formato `x.y.z.0`. ❓ La Store se reserva el cuarto número, por eso es siempre 0.
   Cada envío nuevo necesita una versión mayor.

## 4. Subir el paquete

1. Genera el paquete (arriba) con `identity.json` ya rellenado. **No lo firmes**: ❓ la Store lo firma con su certificado
   al publicar, y por eso no hace falta certificado propio.
2. Partner Center → el producto → **Start submission**. ✅ Las secciones son Pricing and availability, Properties, Age
   ratings, Packages, Store listings y Submission options; al final, **Submit for certification**
   ([crear un envío](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/create-app-submission)).
3. En **Packages**, arrastra `Navaja-1.0.0.msix` (unos 307,5 MiB). ❓ Partner Center acepta `.msix` directamente. ❓ No he
   encontrado el tamaño máximo; el paquete es corriente comparado con el de otras apps de escritorio.
4. En **Submission options → Restricted capabilities**, justifica `runFullTrust`. ✅ Es obligatorio si declaras una
   capacidad restringida y Microsoft pide explicar por qué la necesitas
   ([opciones del envío](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/manage-submission-options)).
   Texto propuesto:
   - ES: «Navaja es una aplicación de escritorio Win32 (Python empaquetada con PyInstaller) que convierte archivos y edita PDF
     en local. Necesita plena confianza para leer y escribir los archivos que el usuario elige, ejecutar FFmpeg como
     proceso hijo y abrir un servidor local en 127.0.0.1 para la interfaz y para el acceso desde el móvil del propio
     usuario. No usa ninguna API de UWP.»
   - EN: «Navaja is a Win32 desktop app (Python packaged with PyInstaller) that converts files and edits PDFs locally.
     It needs full trust to read and write the files the user picks, run FFmpeg as a child process, and listen on
     127.0.0.1 for its interface and for the user's own phone. It uses no UWP APIs.»
5. Resultado de la certificación: ❓ de uno a pocos días laborables. ✅ La directriz 10.6 pide que las capacidades
   declaradas se relacionen con las funciones del producto.

## 5. Precio

**Tope fijado:** 5 € con IVA incluido (`docs/PRECIO.md`); propuesta: 4,99 €.

Lo comprobado ([precio de una app MSIX](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/schedule-pricing-changes)):

- ✅ El precio base es «Free» o un **escalón** de precio. Los escalones empiezan en 0,99 USD (después 1,09 y 1,19 USD, con
  saltos que crecen) y cada uno tiene su valor en más de 60 monedas.
- ✅ La lista de equivalencias en euros **no está publicada en la documentación**. Solo se ve en Partner Center, en
  Pricing and availability → «view conversion table» (con botón para bajarla en CSV).
- ✅ Se puede cambiar el precio de un mercado concreto con otro escalón o con un **precio libre en su moneda**
  (dentro de un mínimo y un máximo que la página no da). El precio libre no se ajusta solo si cambia el cambio de
  divisa, y no se puede usar con grupos de mercados: solo mercado a mercado.
- ✅ La página avisa de que el escalón elegido «puede incluir» el IVA que paga el cliente. No dice que lo incluya siempre.

**Lo que no he podido comprobar:** qué escalones en euros existen. No puedo decir con certeza si 4,99 € es uno de ellos.
Cómo decidirlo cuando tengas la cuenta:

1. Elige como base el escalón de **4,99 USD** (❓ el identificador de escalón que aparece en la documentación del CLI es
   `Tier1052`; no lo he verificado) y mira en la tabla de conversión qué da en EUR.
2. Si en EUR sale 4,99 € o menos, vale. Si sale más de 5 €, baja un escalón o fija un **precio libre de 4,99 €** en
   cada mercado de la zona euro, uno a uno.
3. Comprueba que el precio mostrado al cliente español es el que pagará, con IVA. ❓ En la Store el IVA lo gestiona
   Microsoft como intermediario, pero no lo he visto escrito: confírmalo en el contrato.

**Comisión.** ❓ `docs/PRECIO.md` usa 15 % (prensa, sin confirmar en el contrato). Un
[anuncio de 2019](https://blogs.windows.com/windowsdeveloper/2019/03/06/updated-microsoft-store-app-developer-agreement-new-revenue-share/)
habla de 85/15 y de un 95/5 si la compra viene de un enlace propio; puede estar desfasado. Ninguna de las páginas de
Learn que he leído da el porcentaje. Si es 15 %: 4,99 € menos 0,87 € de IVA español deja 4,12 €, y la Store se queda
unos 0,62 €, quedan ≈ 3,50 € (la cifra de `docs/PRECIO.md`).

**Otras reglas.** ✅ La directriz 10.8.1 deja usar la API de compra de la Store o una pasarela de terceros para compras
dentro de la app; en la versión de la Store la propia compra de la app ya es la licencia (ver §10).

## 6. Textos de la ficha

Límites ✅ ([textos](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info)):
descripción 10.000 caracteres de texto plano; novedades 1.500; descripción corta 1.000 (Microsoft aconseja menos de 270);
hasta 20 características de 200 caracteres como máximo. ✅ Si dejas vacía la corta, usa el primer párrafo de la larga.

✅ La directriz 10.2.4 exige declarar al **principio de la descripción** cualquier software no integrado del que dependa la
función principal. Navaja depende de WebView2: por eso las dos descripciones empiezan por esa línea.

Reglas de estilo de estos textos: nada de «revolucionario», «potente» ni signos de exclamación; frases llanas, sin
promesas que la app no cumpla.

### Español (es-ES)

**Nombre:** Navaja (plan B: «Navaja: conversor de archivos y PDF»)

**Descripción corta** (145 caracteres):

> Convierte fotos, vídeo, audio, documentos y PDF en tu PC. Une, divide, comprime o protege PDF. Nada se sube a internet y no hay límite de tamaño.

**Descripción larga:**

> Requiere Microsoft Edge WebView2 Runtime, que viene con Windows 11 y con casi todos los equipos con Windows 10.
>
> Navaja cambia el formato de tus archivos y arregla tus PDF sin subirlos a ninguna web. Todo se procesa en tu ordenador:
> no hay límite de tamaño ni de archivos al día, y tus contratos, nóminas o fotos no salen de tu disco.
>
> Convertir
> Arrastra archivos de cualquier tipo y elige qué hacer con cada uno. Fotos (JPG, PNG, WebP, AVIF, HEIC del iPhone, TIFF,
> GIF), vídeo (MP4, MOV, MKV, WebM, AVI), audio (MP3, M4A, FLAC, WAV, Opus), documentos (DOCX, ODT, RTF, Markdown, HTML,
> EPUB, PPTX), hojas de cálculo y modelos 3D. Puedes comprimir fotos y vídeo, recortar un vídeo y convertir por tandas,
> con el progreso y el tiempo que queda. El original no se toca nunca.
>
> PDF
> Une PDF e imágenes, ordena las páginas arrastrando, gira, quita páginas, divide, comprime, añade o quita una contraseña
> (AES-256), pasa un PDF a Word o a imágenes. Las páginas se ven en miniatura.
>
> Desde el móvil
> Si tienes Tailscale en el PC y en el teléfono, Navaja sirve una web instalable solo para tus dispositivos. Desde el
> móvil subes fotos, vídeos o PDF, los conviertes en el PC y te bajas el resultado. Es opcional y no abre puertos.
>
> Privacidad
> Navaja no envía telemetría ni sube tus archivos. Solo se conecta a internet para el acceso desde el móvil, que va entre
> tus propios dispositivos.
>
> Código abierto
> Navaja es software libre (AGPL-3.0). El código está en https://github.com/mangel21/navaja-app. Incluye FFmpeg, con
> licencia GPL-3.0; sus fuentes están en la misma página de versiones. Política de privacidad: https://navajaapp.com/privacidad.html
>
> También incluye la línea de órdenes `navaja-cli`, con los mismos motores que la ventana. En la versión de la Store no
> está el clic derecho «Convertir con Navaja» del instalador.

**Novedades (1.0.0):**

> Primera versión en la Microsoft Store. Convertir imagen, vídeo, audio, documentos, hojas de cálculo y 3D por tandas; herramientas de PDF; acceso desde el móvil con Tailscale; línea de órdenes navaja-cli.

**Características** (cada una ≤ 200 caracteres):

1. Convierte fotos, vídeo, audio, documentos y modelos 3D por tandas, con progreso y tiempo restante.
2. Une, ordena, gira, divide, comprime y protege PDF con contraseña AES-256.
3. Todo se procesa en tu PC: sin subir archivos y sin límite de tamaño.
4. Convierte fotos HEIC del iPhone a JPG y comprime vídeo para enviarlo.
5. Usa Navaja desde el móvil, por Tailscale, y deja que el PC haga el trabajo.
6. Línea de órdenes navaja-cli para automatizar conversiones.

**Palabras clave** (7 términos como máximo, ❓ 40 caracteres cada uno y 21 palabras en total, límites vistos para apps MSI/EXE):
`conversor`, `PDF`, `convertir archivos`, `comprimir vídeo`, `HEIC a JPG`, `unir PDF`, `sin conexión`

### English (en-US)

**Name:** Navaja (fallback: «Navaja: file converter and PDF tools»)

**Short description** (148 characters):

> Convert photos, video, audio, documents and PDFs on your PC. Merge, split, compress or protect PDFs. Nothing is uploaded and there is no size limit.

**Long description:**

> Requires the Microsoft Edge WebView2 Runtime, which comes with Windows 11 and with most Windows 10 PCs.
>
> Navaja changes the format of your files and fixes your PDFs without uploading them to any website. Everything is
> processed on your computer: there is no limit on file size or on files per day, and your contracts, payslips and photos
> never leave your disk.
>
> Convert
> Drop files of any type and choose what to do with each one. Photos (JPG, PNG, WebP, AVIF, iPhone HEIC, TIFF, GIF),
> video (MP4, MOV, MKV, WebM, AVI), audio (MP3, M4A, FLAC, WAV, Opus), documents (DOCX, ODT, RTF, Markdown, HTML, EPUB,
> PPTX), spreadsheets and 3D models. You can compress photos and video, trim a video and convert in batches, with progress
> and time remaining. The original is never touched.
>
> PDF
> Merge PDFs and images, reorder pages by dragging, rotate, remove pages, split, compress, add or remove a password
> (AES-256), and turn a PDF into Word or images. Pages show as thumbnails.
>
> From your phone
> If you have Tailscale on your PC and your phone, Navaja serves an installable web app only to your own devices. From the
> phone you send photos, videos or PDFs, convert them on the PC and download the result. It is optional and opens no ports.
>
> Privacy
> Navaja sends no telemetry and uploads none of your files. It only goes online for the phone access, which runs between
> your own devices.
>
> Open source
> Navaja is free software (AGPL-3.0). The code is at https://github.com/mangel21/navaja-app. It bundles FFmpeg, licensed
> GPL-3.0; its source is on the same releases page. Privacy policy: https://navajaapp.com/privacidad.html
>
> It also includes the `navaja-cli` command line, which uses the same engines as the window. The Store version does not
> have the «Convert with Navaja» right-click entry that the installer adds.

**What's new (1.0.0):**

> First release in the Microsoft Store. Batch conversion of images, video, audio, documents, spreadsheets and 3D; PDF tools; phone access over Tailscale; the navaja-cli command line.

**Features:**

1. Convert photos, video, audio, documents and 3D models in batches, with progress and time left.
2. Merge, reorder, rotate, split, compress and password-protect PDFs with AES-256.
3. Everything runs on your PC: no uploads and no size limit.
4. Turn iPhone HEIC photos into JPG and shrink video to send it.
5. Use Navaja from your phone over Tailscale and let the PC do the work.
6. The navaja-cli command line automates conversions.

**Keywords:** `file converter`, `PDF`, `merge PDF`, `compress video`, `HEIC to JPG`, `offline`, `image converter`

Las cifras y formatos de las descripciones salen del `README.md` y de `docs/PRODUCTO.md`. Tras poner la app en inglés,
repasa que los nombres de pestañas y botones coincidan con los de las capturas.

## 7. Capturas e imágenes

✅ Capturas ([imágenes y capturas](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)):
PNG, **1366 × 768 o mayor** (admite 4K, 3840 × 2160), horizontal o vertical, hasta 50 MB cada una; **mínimo 1,
recomendadas 4 o más, máximo 10** en escritorio; pie de foto de 200 caracteres como máximo.

Lote propuesto: cinco capturas a 1920 × 1080, una por idioma de la ficha:

1. Convertir con archivos arrastrados y las opciones de cada familia.
2. Una tanda en curso con progreso y tiempo restante.
3. PDF con las páginas en miniatura.
4. Actividad con los resultados.
5. Ajustes → Acceso desde el móvil (con el QR).

Imágenes de marca ✅ (mismo enlace):

| Imagen | Tamaño | Estado |
|---|---|---|
| Icono de la app, 1:1 | 300 × 300 PNG | Muy recomendado. Lo genera `build_msix.ps1` en `store-listing\icono-300x300.png`. |
| Arte 16:9 «super hero» | 1920 × 1080 o 3840 × 2160, sin título ni texto | Opcional (necesario solo para tráileres). Hay un marcador con la marca en `store-listing\arte-1920x1080.png`; mejor sustituirlo por una captura bonita sin texto. |
| Caja 1:1 (1080 × 1080) y póster 2:3 (720 × 1080) | — | No se aplican a apps; el póster es para juegos de Xbox. |

Los iconos del paquete (Assets) son aparte: `make_assets.py` los saca de la marca. ❓ El tamaño de `SplashScreen` (620 × 300
a escala 100) y los de los demás (44, 150, 310 × 150, 50) son los habituales; la página de Microsoft de los iconos
([construcción de iconos](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction))
confirma 44, 150, 310 × 150 y 50 (StoreLogo), y las escalas 100/200/400, pero **no da el tamaño de SplashScreen**.

## 8. Clasificación por edades

✅ Es un cuestionario de opción múltiple (IARC) que se rellena en el primer envío; la clasificación mide si el contenido de
la app es adecuado, no el público al que va, y se reutiliza en las actualizaciones
([clasificaciones por edad](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/age-ratings)).
IARC recibe el nombre de editor y tu correo.

Respuestas previstas (❓ la página no reproduce las preguntas; contesta con lo que veas):

- Categoría: utilidad o herramienta de productividad.
- Violencia, sexo, drogas, lenguaje soez, juego de azar: no.
- Contenido generado por usuarios, chat o redes sociales: no. (El acceso desde el móvil va entre dispositivos del mismo
  usuario.)
- Compras dentro de la app: no.
- Comparte la ubicación o datos personales con terceros: no.

Resultado esperado: ❓ la clasificación más baja (apta para todos).

## 9. Privacidad, licencia y software de terceros

**URL de privacidad:** `https://navajaapp.com/privacidad.html`. ✅ La directriz 10.5.1 exige política de privacidad a los
productos Desktop Bridge y Win32. Comprueba que la página esté publicada antes de enviar. Conviene que diga que en la versión de la Store Navaja
no consulta Polar ni GitHub (§11) y solo se conecta para el acceso desde el móvil.

**AGPL.** Navaja es AGPL-3.0 y la Store no tiene una política contra el código abierto (✅ no hay ninguna directriz sobre
GPL en la v7.20 que leí; ❓ el tramo final de las políticas lo leí resumido). El problema posible es otro: ❓ la licencia
estándar que la Store pone a las apps («Standard Application License Terms») añade restricciones que chocan con la
AGPL. Salidas, de más a menos sólida:

1. Eres el único titular del copyright del código de Navaja (❓ confírmalo: si hay colaboradores, hace falta su permiso),
   así que puedes distribuir **tu** código en la Store bajo otras condiciones y mantenerlo AGPL en GitHub.
2. Rellena **Additional license terms** (✅ campo opcional de Store listings) con: «Navaja es software libre bajo AGPL-3.0.
   El código fuente está en https://github.com/mangel21/navaja-app. Incluye FFmpeg (GPL-3.0) y otros componentes con sus
   propias licencias: ver THIRD_PARTY_NOTICES.md dentro de la app.»
3. Consulta con un gestor o abogado si quieres seguridad jurídica; esto no es asesoramiento.

**FFmpeg (GPL-3.0).** El paquete lleva `tools\ffmpeg.exe` y `ffprobe.exe` de la compilación GPL de BtbN, hecha con
`--enable-gpl --enable-version3`. Obligaciones que el paquete ya cubre o deben cubrirse:

- El texto de la licencia viaja dentro: `tools\LICENSE-FFmpeg.txt` y `THIRD_PARTY_NOTICES.md` (raíz del paquete).
- El **código fuente correspondiente** debe poder obtenerse: `Navaja-<versión>-ffmpeg-sources.zip` y
  `…-ffmpeg-sources-dependencies.zip` en GitHub Releases (los genera `build.ps1`). Dilo en la descripción (ya está) y mantén
  el enlace vivo mientras la versión esté en la Store. ❓ Si el repositorio sigue privado, no es accesible: publícalo antes.
- ❓ Si la Store, al repartir el paquete, añade restricciones que la GPL-3.0 no permite sobre FFmpeg (cifrado del paquete,
  limitación del número de dispositivos), podría haber conflicto. No he encontrado nada documentado; es lo que más
  conviene preguntar a quien lleve lo jurídico.

## 10. Requisitos y limitaciones de la versión MSIX

**WebView2.** ✅ En Windows 11 el runtime Evergreen viene con el sistema. En Windows 10, «la gran mayoría» de equipos lo
tiene, pero «un pequeño número» no
([distribución de WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)). ✅ Esa página
solo da una vía para el MSIX: App Installer con `win32dependencies:ExternalDependency`, que **no** sirve cuando la
distribuye la Store. ❓ No he visto un paquete de dependencia de la Store para WebView2. Por eso: (a) la ficha lo declara
al principio (arriba, directriz 10.2.4) y (b) la app debe detectar su ausencia y explicarlo (ver la lista de cambios).
Detección ✅: valor `pv` en `HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`
o su equivalente en HKCU, o `GetAvailableCoreWebView2BrowserVersionString`. El instalador de Inno sí instala el runtime;
el MSIX no lo hace, y lo razonable es avisar y enlazar, sin descargar ni instalar nada por su cuenta.

**El clic derecho «Convertir con Navaja» no funciona en MSIX y queda fuera de esta versión.** Dentro del paquete, lo que se
escribe en HKCU (`Software\Classes\*\shell\NavajaApp`, que es lo que hace `winshell.install`) va a un almacén privado de la
app y el Explorador no lo ve ✅ ([preparar una app de escritorio para MSIX](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-prepare)).
Para tener un comando en el menú hay que declarar `desktop4:FileExplorerContextMenus` y escribir una **extensión de shell
COM que implemente `IExplorerCommand`** ✅
([menú contextual para apps empaquetadas](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer)).
Eso no es Python puro: hay que compilar una DLL COM en C++ o C# (o usar un paquete disperso). Queda para una versión posterior
y se dice en la ficha. Mientras tanto, los archivos se arrastran a la ventana.

**Otras diferencias** ✅ (mismas páginas):

- `%APPDATA%` y `%LOCALAPPDATA%` se redirigen al almacén privado del paquete (los ajustes de la app de la Store no se comparten
  con los de la edición instalada con Inno; pueden estar instaladas a la vez, pero no abiertas a la vez, porque usan los
  mismos puertos locales: la segunda pasaría los archivos a la primera). Lo probé: `…\Packages\<PFN>\LocalCache\Roaming\NavajaApp`.
- La carpeta de instalación no se puede escribir. Navaja solo lee de ahí (`tools\`, `ui\`).
- `HKLM` solo se puede leer.
- Una app empaquetada no puede fijar su propio AppUserModelID: debe usar el que da el paquete
  ([lo dice la misma guía](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-prepare)). Importa para `main.py`.
- ❓ Desinstalar la app borra su almacén privado (ajustes y caché).

## 11. Cambios que faltan en la app (los hace el coordinador)

Con el MSIX, la compra de la Store es la licencia y la Store actualiza la app. Referencias a `main`; los números de línea se
mueven mientras se traduce la interfaz, así que sigue las funciones.

1. **Detectar el paquete.** En `navaja/brand.py`, junto a `FROZEN`, añade `IS_STORE`: llamar a
   `ctypes.windll.kernel32.GetCurrentPackageFullName(byref(n), None)` con `n = c_uint32(0)`; si devuelve `15700`
   (`APPMODEL_ERROR_NO_PACKAGE`) no hay paquete. ✅ Probado en este equipo: Python normal devuelve 15700. ❓ Con un paquete
   devuelve 122 (buffer insuficiente), que es lo que hay que dar por «con paquete»; el MSIX probado cargó con identidad.
2. **Licencia dada por buena.** `navaja/license.py`, `License.status()`: si `brand.IS_STORE`, devolver `valid=True`,
   `nag=False` y `configured=True` sin tocar el disco. `activate`, `deactivate` y `recheck` no deben llamar a Polar en ese modo.
   `navaja/api.py`, `Api._background_start` (`self._license.recheck()`).
3. **Sin buscar actualizaciones en GitHub.** `navaja/api.py`, `Api._background_start` (el bloque `check_updates`) y
   `Api.update_check`: si `IS_STORE`, no llamar a `updates.check()` y devolver `available=False`. El valor por defecto de
   `DEFAULT_SETTINGS["check_updates"]` pasa a `False` en ese modo.
4. **Ocultar el clic derecho.** `navaja/api.py`, `Api.windows_integration`: si `IS_STORE`, devolver `{"menu": False, "unavailable": True}`
   sin llamar a `winshell`. `ui/js/views/settings.js`, `shellHTML()` y su sección en `render()`: no pintar nada con
   `unavailable`.
5. **Ocultar lo que sobra en la interfaz** (`ui/js/views/settings.js`): la sección «Licencia» (`licenseHTML()` y el bloque
   con `id="licencia"`), y en `updatesHTML()` el interruptor «Buscar actualizaciones», «Buscar ahora» y el botón «Descargar»;
   en `ui/js/app.js`, `railLicense()` (la línea «Sin licencia · Comprar» de la barra lateral) y el aviso `on("update", …)`.
   Lo más limpio: `Api.app_info()` devuelve `"store_edition": brand.IS_STORE` y la interfaz decide con eso.
6. **AppUserModelID.** `main.py`, `main()`: no llamar a `SetCurrentProcessExplicitAppUserModelID(APP_ID)` si `IS_STORE`
   (✅ una app empaquetada no puede usar un AUMID propio). `navaja/winshell.py`, `configure_taskbar()` y `_set_app_identity()`:
   no escribir `PKEY_AppUserModel_ID` ni `RelaunchCommand` en modo Store (el icono de la barra de tareas sale del manifiesto).
7. **Falta de WebView2.** `main.py`: al empezar, si `IS_STORE`, comprobar el runtime (clave `pv` o
   `GetAvailableCoreWebView2BrowserVersionString`) y, si falta, mostrar un `MessageBox` con el enlace de descarga de Microsoft
   en vez de dejar que pywebview falle sin explicación. ❓ El enlace de descarga directa no lo he comprobado hoy:
   `https://developer.microsoft.com/microsoft-edge/webview2/`.
8. **Enlaces de compra.** `brand.STORE_URL` apunta a Polar (`…/#comprar`) y sale en `app_info()` y en `license.status()`.
   En modo Store, o se oculta, o apunta a la ficha de la Store (`https://apps.microsoft.com/detail/<productId>`, ❓ el
   formato del enlace) cuando se conozca.
9. **Accesos directos y `--integrar`.** `main.py` (`--integrar`/`--desintegrar`) y `winshell.install(shortcuts=True)` no se
   usan en la Store; el menú Inicio lo pone el manifiesto. Nada que hacer, solo no exponerlos.
10. **`THIRD_PARTY_NOTICES.md` y README.** Una línea sobre la edición de la Store y el clic derecho. La parte de privacidad
    del README dice que la app mira GitHub y Polar: en la Store ya no es verdad.
11. **`packaging/navaja.spec`** (opcional): excluir `docx/templates/default-docx-template` de `collect_data_files("docx")`
    para que el empaquetado no tenga que saltarse sus archivos.

## 12. Lo que queda en tus manos

1. Crear la cuenta (§2) y completar el perfil de pago y fiscal.
2. Reservar el nombre y copiar los tres datos a `packaging/msix/identity.json` (§3).
3. Esperar a que el coordinador haga los cambios de la app (§11), recompilar con `build.ps1` y `build_msix.ps1`.
4. Pasar el Windows App Certification Kit con permisos de administrador (`-Wack`) o fiarte de la certificación de la Store.
5. Hacer las capturas (§7), rellenar la ficha (§6), el cuestionario de edades (§8) y la justificación de `runFullTrust` (§4).
6. Decidir el precio en la tabla de conversión (§5) y confirmar la comisión y el IVA en el contrato.
7. Asegurarte de que `navajaapp.com/privacidad.html` está publicada y de que el código fuente de FFmpeg es accesible (§9).
8. Una consulta jurídica corta sobre AGPL/GPL y la licencia estándar de la Store (§9).
