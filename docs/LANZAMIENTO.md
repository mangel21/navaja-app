# Publicar Navaja

Navaja es gratis y de código abierto (AGPL-3.0); el porqué está en `docs/DECISIONES.md`. No hace falta tienda,
dominio ni alta en Hacienda: todo va en GitHub. Orden recomendado: de arriba abajo.

## 1. Subir el código y hacerlo público

1. **Permiso para subir los workflows.** El token de `gh` no tiene el permiso `workflow` y GitHub rechaza el push de
   `.github/workflows/`. Una sola vez:

   ```powershell
   gh auth refresh -h github.com -s workflow
   ```

2. **Correo de los commits (recomendado).** Los commits llevan tu correo personal y en un repositorio público lo ve
   cualquiera. Antes del primer push se puede cambiar por el correo privado de GitHub
   (`<id>+<usuario>@users.noreply.github.com`, en Settings → Emails). Los commits siguen contando en tu perfil.
3. **Subir:** `git push -u origin main`.
4. **Hacerlo público** y rellenar la ficha del repositorio:

   ```powershell
   gh repo edit mangel21/navaja-app --visibility public --accept-visibility-change-consequences
   gh repo edit mangel21/navaja-app --homepage https://mangel21.github.io/navaja-app/ --description "Convert, compress and fix files on Windows without uploading them. Use it from your phone over Tailscale." --add-topic windows,file-converter,pdf,ffmpeg,pywebview,tailscale,python
   ```

5. **Activar en Settings del repositorio:**
   - **Pages → Source: GitHub Actions.** El workflow `pages.yml` publica `site/` en cada cambio.
   - **Security → Private vulnerability reporting.** Es la vía que indica `SECURITY.md` para avisar de fallos de seguridad.
   - **Issues** ya viene activado. **Discussions** es opcional: actívalo si empiezan a llegar preguntas que no son fallos.
   - En **Issues → Labels**, crea `good first issue` y `help wanted` y ponlas en tareas pequeñas para quien quiera empezar.

## 2. Primera versión

1. Revisa `CHANGELOG.md` y la versión de `navaja/brand.py` (`VERSION`).
2. `git tag v1.0.0 && git push --tags`. GitHub Actions compila y deja un borrador de versión con el instalador, el ZIP
   portátil, el ZIP de fuentes de FFmpeg y sus SHA-256. Revísalo y publícalo.
3. Para compilar en local: `powershell -ExecutionPolicy Bypass -File packaginguild.ps1`.
4. Prueba el instalador en un Windows 10 limpio (una máquina virtual sirve): WebView2, FFmpeg incluido y desinstalación
   limpia.

Hasta que haya firma (sección 4), Windows enseña el aviso de SmartScreen al instalar. La web y el README explican cómo
seguir («Más información» → «Ejecutar de todas formas»).

## 3. FFmpeg y la GPL

Navaja usa la compilación compartida GPL de TAS-FFMPEG 9.0.2 para Windows x64. Usa `nv-codec-headers` 12.1.14.0 y se ha probado con una RTX 3060 Laptop y el controlador 551.61. Conserva H.264 por CPU con `libx264`, MP3, AAC, VP9, Opus y la decodificación HEVC. [Release del proveedor](https://github.com/NevermindNilas/TAS-FFMPEG/releases/tag/v9.0.2)

El borrador de cada versión incluye el instalador, el portátil y `Navaja-<versión>-ffmpeg-sources.zip`. Mantén el ZIP de fuentes accesible gratuitamente en la misma página desde la que ofreces los binarios. El ZIP incluye el archivo de fuentes correspondientes del proveedor con FFmpeg, sus dependencias y la receta de compilación. También contiene las opciones de compilación y el manifiesto SHA-256.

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
sin que se note. Aun así, para algo que instala más gente lo mejor a medio plazo es **una compilación propia y reproducible en
GitHub Actions** (por ejemplo, los scripts de BtbN fijados a `nv-codec-headers` 12.1). Hazla cuando el repositorio esté
en GitHub. Tras cualquier cambio de FFmpeg, comprueba NVENC en un portátil con un driver anterior al 570 y pasa las
pruebas de audio antes de compilar.

## 4. Firma de código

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

## 5. La web

`site/` se publica sola en GitHub Pages con `.github/workflows/pages.yml` en cuanto activas Pages (sección 1). Queda en
https://mangel21.github.io/navaja-app/. Si algún día compras un dominio, añade `site/CNAME` y cambia las URL
absolutas (canonical, hreflang, `sitemap.xml`, `robots.txt`).

## 6. Microsoft Store (opcional)

La cuenta de particular es gratis y la Store firma el paquete, así que es la única vía sin aviso de SmartScreen desde el
primer día. Guía completa en `docs/STORE.md`. Si te interesa, publícala antes de aceptar contribuciones de otras
personas (lo explica `docs/STORE.md`, sección 9).

## 7. Después de publicar

- En el CV y en LinkedIn: enlace al repositorio y una línea sobre qué resuelve (convertir archivos en local y usarlo
  desde el móvil por Tailscale). El README está en inglés pensando en eso.
- Enséñala donde están los usuarios: un vídeo corto de 30 s (soltar 50 fotos HEIC y que salgan en JPG; usarla desde
  el móvil), Reddit (r/software, r/windows, r/esPython…), Hacker News («Show HN») y X.
- Contesta las primeras issues pronto. Es lo que más anima a quien contribuye por primera vez.
