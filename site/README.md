# Web pública de Navaja (`site/`)

Sitio estático en HTML y CSS sin frameworks, sin paso de compilación, sin CDNs, sin cookies y sin analítica. Las tipografías (`Barlow`, `Barlow Semi Condensed` y `JetBrains Mono`) y los iconos van dentro de `site/assets/`.

## Probar en local

Desde la raíz del repositorio:

```bash
python -m http.server -d site 8080
```

Abre `http://127.0.0.1:8080/` en el navegador.

## Qué huecos rellenar antes de publicar

1. **Datos legales del titular** (busca los textos entre corchetes en `site/aviso-legal.html`, `site/privacidad.html`, `site/terminos.html`, `site/en/privacy.html` y `site/en/terms.html`):
   - `[NOMBRE Y APELLIDOS]` / `[FULL NAME]`
   - `[NIF]` / `[TAX ID / NIF]`
   - `[DIRECCIÓN]` / `[ADDRESS]`
   - `[EMAIL DE CONTACTO]` / `[CONTACT EMAIL]`
   - `[FECHA DE PUBLICACIÓN]` / `[PUBLICATION DATE]` (en `privacidad.html`, `terminos.html`, `en/privacy.html` y `en/terms.html`)
2. **Enlace de compra de la tienda (Polar)**: sustituye los enlaces provisionales `href="#comprar"` (`site/index.html`) y `href="#buy"` (`site/en/index.html`) del botón de compra definitivo (y retira la nota provisional bajo los botones) cuando la tienda esté abierta.
3. **Precio definitivo**: ahora figura `4,99 €` / `€4.99` (IVA incluido, techo de 5 €) como precio provisional en `site/index.html`, `site/terminos.html`, `site/en/index.html` y `site/en/terms.html`. Si cambia, actualiza los cuatro archivos.
4. **Dominio definitivo**: `site/robots.txt`, `site/sitemap.xml`, `site/aviso-legal.html` y las etiquetas `<link rel="alternate" hreflang="...">` de los pares ES/EN usan el dominio provisional `https://navajaapp.com`. Cámbialo si se registra otro dominio.
5. **Repositorio y descargas**: los enlaces apuntan a `https://github.com/mangel21/navaja-app` y `https://github.com/mangel21/navaja-app/releases/latest`. Cámbialos si el repositorio cambia de nombre o propietario.

## Capturas (`site/assets/shots/`)

Las páginas ya incluyen las etiquetas `<img>` con sus rutas y dimensiones (`width` y `height`) sobre un fondo gris neutro. En cuanto guardes cada PNG en `site/assets/shots/`, aparecerá automáticamente sin tocar el HTML.

- **Capturas en inglés pendientes:** las páginas de `site/en/` reutilizan ahora mismo las capturas en español de `site/assets/shots/`. Cuando la interfaz de la app esté traducida al inglés, hay que hacer capturas en inglés (por ejemplo en `site/assets/shots/en/`) y apuntar `site/en/index.html` y `site/en/mobile.html` a ellas.

| Archivo | Dimensiones (proporción) | Dónde se muestra | Qué enseñar en la captura |
|---|---|---|---|
| `convertir.png` | `1280 × 800` (16:10, o `2560 × 1600` a 2×) | `index.html` (portada) | Vista **Convertir** con 4–6 archivos variados (fotos HEIC, vídeo MOV, PDF, audio), alguna etiqueta de formato rellenándose (`HEIC → JPG`) y el inspector derecho visible. |
| `pdf.png` | `1280 × 800` (16:10) | `index.html` (sección PDF) | Vista **PDF** con varias miniaturas de páginas, selección y opciones de guardar/unir/comprimir. |
| `movil.png` | `780 × 1688` (9:19,5 aprox.) | `index.html` y `movil.html` | La PWA de Navaja abierta en un iPhone o Android mostrando trabajos en curso o la lista de archivos del PC. |

Sugerencia: haz las capturas de escritorio en tema **Negro** (el que coincide con el modo oscuro por defecto de la web) y sin archivos personales ni datos sensibles en pantalla.

## Publicación en hosting estático

No hace falta comando de compilación (`build command` vacío). El directorio a publicar es siempre `site`.

### Vercel

1. Crea un proyecto nuevo en Vercel conectado al repositorio.
2. En **Root Directory**, selecciona `site`.
3. Deja **Framework Preset** en `Other`, **Build Command** vacío y **Output Directory** vacío (o `.`).
4. Conecta el dominio definitivo en **Settings → Domains**.

(Por CLI: `npx vercel site --prod`.)

### Netlify

1. Crea un sitio nuevo desde Git y elige el repositorio.
2. Deja **Build command** vacío y pon **Publish directory** en `site`.
3. Conecta el dominio en **Domain management**. Netlify sirve `404.html` automáticamente.

### GitHub Pages

Opción rápida con GitHub Actions:

1. En el repositorio, entra en **Settings → Pages** y elige **Source: GitHub Actions**.
2. Añade un flujo que publique la carpeta `site` con `actions/upload-pages-artifact` (`path: site`) y `actions/deploy-pages`.
3. Si usas dominio propio, añade `site/CNAME` con el dominio (por ejemplo `navajaapp.com`) y configura los registros DNS.
