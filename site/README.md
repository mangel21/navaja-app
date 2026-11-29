# Web pública de Navaja (`site/`)

Sitio estático en HTML y CSS, sin frameworks, sin paso de compilación, sin CDNs, sin cookies y sin analítica. Las tipografías (`Barlow`, `Barlow Semi Condensed` y `JetBrains Mono`) y los iconos van dentro de `site/assets/`.

El español está en la raíz de `site/` y el inglés en `site/en/`. Navaja es gratis y de código abierto (AGPL-3.0), así que la web no tiene tienda, precios ni páginas legales de venta.

## Probar en local

La web se publica bajo `/navaja-app/` (GitHub Pages de proyecto), pero todas las rutas internas son relativas y funcionan desde cualquier carpeta. Para probarla como se verá en producción, desde la raíz del repositorio:

```bash
python -m http.server -d site 8080
```

Abre `http://127.0.0.1:8080/`.

Para comprobar también las rutas con el prefijo `/navaja-app/` (por ejemplo la página `404.html`, que usa rutas absolutas):

```bash
mkdir -p /tmp/pages && rm -rf /tmp/pages/navaja-app && cp -r site /tmp/pages/navaja-app
python -m http.server -d /tmp/pages 8080
```

Y abre `http://127.0.0.1:8080/navaja-app/`.

## Publicación en GitHub Pages

La web se publica en <https://mangel21.github.io/navaja-app/> con el workflow `.github/workflows/pages.yml`, que sube la carpeta `site/` como artefacto de Pages. No hay comando de compilación. En el repositorio, **Settings → Pages → Source** debe estar en **GitHub Actions**.

Reglas para las rutas, porque la web vive bajo `/navaja-app/` y no en la raíz de un dominio:

- Las páginas usan rutas relativas para estilos, imágenes, enlaces entre páginas y el selector ES/EN. No empieces ninguna ruta con `/`.
- `404.html` es la excepción: GitHub Pages la sirve para cualquier ruta que no existe, también en subcarpetas, así que usa rutas absolutas con el prefijo `/navaja-app/`.
- `canonical`, `hreflang`, `og:url`, `sitemap.xml` y `robots.txt` usan `https://mangel21.github.io/navaja-app/`. Si cambia la dirección, hay que actualizarlos.

Los enlaces de descarga y de código apuntan a `https://github.com/mangel21/navaja-app/releases/latest` y `https://github.com/mangel21/navaja-app`.

## Capturas (`site/assets/shots/`)

Las páginas incluyen las etiquetas `<img>` con sus rutas y dimensiones (`width` y `height`). Si un PNG falta, se ve un fondo gris neutro en su lugar. Las capturas en inglés están en `assets/shots/en/`.

| Archivo | Dimensiones (proporción) | Dónde se muestra |
|---|---|---|
| `convertir.png` | `1280 × 800` (16:10) | `index.html` (portada) |
| `pdf.png` | `1280 × 800` (16:10) | `index.html` (sección PDF) |
| `movil.png` | `780 × 1688` (9:19,5 aprox.) | `index.html` y `movil.html` |

Si rehaces una captura, mantén el nombre y las dimensiones para no tocar el HTML. Mejor en tema **Negro** (el que coincide con el modo oscuro de la web) y sin archivos personales ni datos sensibles en pantalla.
