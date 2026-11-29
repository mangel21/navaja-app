# Lanzamiento: lo que falta para vender Navaja

Lo técnico está hecho (app, móvil, licencia, instalador, web). Lo que queda son decisiones y cuentas que solo
puede abrir Miguel Ángel. Orden recomendado: de arriba abajo.

## 1. Decisiones

- [ ] **Nombre.** Busca «Navaja» en la EUIPO (eSearch plus) y en la OEPM, clase 9 (software). Si hay una marca
      parecida en software, mejor cambiar ahora: el nombre está en `navaja/brand.py` (`NAME`), en la web y en el
      instalador. El identificador interno (`SLUG = "NavajaApp"`) no hace falta cambiarlo.
- [ ] **Precio.** 4,99 € de pago único con IVA incluido (techo de 5 €). Cuentas por tienda en `docs/PRECIO.md`. Está en
      `site/index.html` y `site/terminos.html` (busca «4,99 €»).
- [ ] **Cómo facturas.** La tienda (Polar) es el comerciante registrado: cobra, emite la factura al cliente y liquida
      el IVA de cada país. Tú recibes los pagos como ingresos y los declaras. En España, vender de forma habitual
      suele exigir el alta en Hacienda y, según los ingresos, en autónomos. Pregúntalo a un gestor antes de
      la primera venta.
- [ ] **Correo de soporte.** Uno propio (p. ej. `hola@<dominio>`). Va en `brand.SUPPORT_EMAIL` y en las páginas legales.

## 2. Cuentas

- [ ] **GitHub.** Crea el repositorio `mangel21/navaja-app` (o el nombre que elijas: `brand.REPO`) y sube este código.
      Puede estar privado hasta el lanzamiento; la comprobación de versiones simplemente no encuentra nada.
      Al hacerlo público, el código queda bajo AGPL-3.0 (ya está en `LICENSE`).
- [ ] **Polar** (Lemon Squeezy ya no admite tiendas nuevas desde el 16-11-2026). Crea la organización y un producto
      «Navaja» de pago único a 4,99 € **con el IVA incluido en el precio** (compruébalo: si la tienda suma el IVA
      encima, en algunos países pasaría de 5 €), con el beneficio **License Keys** (límite de 3 activaciones, sin
      caducidad). Pon el número de organización en `brand.POLAR_ORG_ID` y, si quieres, el del beneficio en
      `brand.POLAR_BENEFIT_ID`. El enlace de pago va en `brand.STORE_URL` y en los botones «Comprar» de la web.
      Prueba una compra en el entorno de pruebas (`NAVAJA_POLAR_API=https://sandbox-api.polar.sh`) y activa la
      clave en Ajustes → Licencia.
- [ ] **Dominio.** La web y la app usan `navajaapp.com` de forma provisional (`brand.WEBSITE`, enlaces de la guía del
      móvil en Ajustes, `site/sitemap.xml`). Compra el que prefieras y cámbialo en esos sitios.

## 2 bis. FFmpeg y la GPL

Navaja usa la compilación compartida GPL de TAS-FFMPEG 9.0.2 para Windows x64. Usa `nv-codec-headers` 12.1.14.0 y se ha probado con una RTX 3060 Laptop y el controlador 551.61. Conserva H.264 por CPU con `libx264`, MP3, AAC, VP9, Opus y la decodificación HEVC. [Release del proveedor](https://github.com/NevermindNilas/TAS-FFMPEG/releases/tag/v9.0.2)

El borrador de cada versión incluye el instalador, el portátil y `Navaja-<versión>-ffmpeg-sources.zip`. Mantén el ZIP de fuentes accesible gratuitamente en la misma página desde la que ofreces los binarios, también si el enlace de descarga se entrega tras el pago. El ZIP incluye el archivo de fuentes correspondientes del proveedor con FFmpeg, sus dependencias y la receta de compilación. También contiene las opciones de compilación y el manifiesto SHA-256.

Para generar el ZIP de fuentes en local, después de `packaging/build.ps1`, ejecuta desde la raíz del repositorio:

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'NavajaBuild'
$version = python -c 'from navaja.brand import VERSION; print(VERSION)'
python packaging/ffmpeg_sources.py --version $version --cache $dir --output "$dir/artifacts" --ffmpeg "$dir/dist/Navaja/tools/ffmpeg.exe"
```

La compilación se descarga de una release de versión de TAS-FFMPEG. Conserva una copia de los dos archivos originales de `packaging/ffmpeg-lock.json` para poder reconstruir los paquetes si cambia la disponibilidad de esa release. Para alojarlos en una release propia de `mangel21/navaja-app`, usa un tag que empiece por `ffmpeg-` y ejecuta lo siguiente cuando el commit de empaquetado esté en el remoto y tengas permiso para crear la release:

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'NavajaBuild'
$lock = Get-Content packaging/ffmpeg-lock.json -Raw | ConvertFrom-Json
gh release create ffmpeg-tas-9.0.2 --repo mangel21/navaja-app --target main --title "Copia de TAS-FFMPEG 9.0.2" "$dir/$($lock.binary.name)" "$dir/$($lock.source.name)"
```

Para usar la copia privada desde CI, configura `NAVAJA_FFMPEG_MIRROR_TAG=ffmpeg-tas-9.0.2` en las variables de Actions. El workflow descarga ambos archivos con el token del repositorio. En local puedes llenar la misma caché con `gh release download ffmpeg-tas-9.0.2 --repo mangel21/navaja-app --dir "$dir"`. Para réplicas accesibles por URL directa, usa `NAVAJA_FFMPEG_BINARY_MIRROR` y `NAVAJA_FFMPEG_SOURCE_MIRROR`. `packaging/fetch_tools.ps1` también admite `-MirrorUrl`. Todas las copias se verifican contra los SHA-256 del lock.

**Riesgo a vigilar.** TAS-FFMPEG lo mantiene una sola persona. Se eligió porque es la única compilación revisada que
cumple las tres condiciones a la vez: NVENC con drivers de NVIDIA anteriores al 570 (muchos portátiles), libx264 y fuentes
correspondientes publicadas. El SHA-256 de cada archivo está fijado en el lock, así que un cambio del proveedor no entra
sin que se note. Aun así, para un producto de pago lo mejor a medio plazo es **una compilación propia y reproducible en
GitHub Actions** (por ejemplo, los scripts de BtbN fijados a `nv-codec-headers` 12.1). Hazla cuando el repositorio esté
en GitHub. Tras cualquier cambio de FFmpeg, comprueba NVENC en un portátil con un driver anterior al 570 y pasa las
pruebas de audio antes de compilar.

## 3. Firma de código

La firma está preparada con SignPath Foundation. El programa de código abierto usa un certificado de la fundación y requiere su aprobación. Microsoft ofrece [Artifact Signing, antes Trusted Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart), con certificado Public Trust para organizaciones de la UE. Para particulares, Microsoft limita ese certificado a Estados Unidos y Canadá.

1. Cuando hayas publicado una primera versión y el código se pueda revisar, presenta el [formulario de SignPath Foundation](https://signpath.org/apply). Facilita el repositorio, la descarga, la licencia AGPL-3.0 y el flujo de GitHub Actions. Activa MFA y prepara la política de firma con los responsables y el enlace a privacidad para la portada y la página de descargas, según las [condiciones de la fundación](https://signpath.org/terms).
2. Tras la aprobación, vincula el proyecto con GitHub.com como *Trusted Build System*. Crea una política de firma de producción con el certificado de la fundación y aprobación manual. Crea dos configuraciones de artefacto en el proyecto: `navaja-executables` con el XML de `packaging/signpath-app.xml` y `navaja-setup` con el de `packaging/signpath-setup.xml`. [Integración con GitHub Actions](https://docs.signpath.io/trusted-build-systems/github)
3. En SignPath, crea un usuario de CI con permiso para solicitar firmas en esa política y genera su token de API. En GitHub, abre **Settings → Secrets and variables → Actions → New repository secret** y guarda estos cuatro valores:

   | Secreto | Valor |
   | --- | --- |
   | `SIGNPATH_API_TOKEN` | Token de API del usuario de CI |
   | `SIGNPATH_ORGANIZATION_ID` | ID de organización de SignPath |
   | `SIGNPATH_PROJECT_SLUG` | Slug del proyecto de Navaja |
   | `SIGNPATH_SIGNING_POLICY_SLUG` | Slug de la política de producción |

4. En una compilación lanzada por una etiqueta `v<versión>`, aprueba las dos solicitudes en SignPath cuando aparezcan. La primera firma los dos ejecutables antes de crear el portátil y el instalador. La segunda firma el instalador. El flujo verifica las firmas y calcula los SHA-256 de los archivos finales. Con los secretos incompletos, la compilación genera artefactos sin firma.

## 4. Publicar la versión

1. Sube la versión en `navaja/brand.py` (`VERSION`) y apunta los cambios en `CHANGELOG.md`.
2. `git tag v1.0.0 && git push --tags`: GitHub Actions compila y deja un borrador de versión con el instalador,
   el ZIP portátil y sus SHA-256. Revísalo y publícalo.
3. Para compilar en local: `powershell -ExecutionPolicy Bypass -File packaging\build.ps1`.
4. Prueba el instalador en un Windows 10 limpio (una máquina virtual sirve): WebView2, FFmpeg incluido,
   desinstalación limpia.

## 5. La web

- [ ] Rellena los huecos de `site/aviso-legal.html`, `site/privacidad.html` y `site/terminos.html`
      (`[NOMBRE Y APELLIDOS]`, `[NIF]`, `[DIRECCIÓN]`, `[EMAIL DE CONTACTO]`, `[FECHA DE PUBLICACIÓN]`).
- [ ] Revisa las capturas de `site/assets/shots/`.
- [ ] Publica `site/` en Vercel, Netlify o GitHub Pages (instrucciones en `site/README.md`).

## 6. Después de publicar

- Enséñala donde están los usuarios: un vídeo corto de 30 s (soltar 50 fotos HEIC y que salgan en JPG; usarla desde
  el móvil), Reddit (r/software, r/windows, r/esPython…), Hacker News («Show HN») y X.
- Mira qué piden y qué falla antes de añadir nada. La siguiente gran tarea es el inglés (`docs/PLAN.md`).
