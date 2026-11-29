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
- [ ] **Dominio.** La web y la app usan `navaja.app` de forma provisional (`brand.WEBSITE`, enlaces de la guía del
      móvil en Ajustes, `site/sitemap.xml`). Compra el que prefieras y cámbialo en esos sitios.

## 2 bis. FFmpeg y la GPL

El instalador lleva FFmpeg 8.0.1 «Essentials» de Gyan, que es GPL. Al distribuirlo hay que ofrecer su código fuente
**exacto**: el de FFmpeg y el de las bibliotecas que lleva dentro (x264, x265…), con sus opciones de compilación. El
enlace al código de FFmpeg solo no basta.
- **Recomendado (Codex):** seguir con la compilación GPL y publicar junto a cada versión un archivo con esas fuentes
  exactas, sin coste. Si no se consiguen las de Gyan, hacer una compilación propia reproducible. Así se conserva la
  codificación H.264 por CPU (`libx264`) para quien no tenga GPU.
- **Alternativa:** una compilación LGPL con OpenH264. Se pierde `libx264` (peor calidad por CPU) y `libx265`; la LGPL
  también exige publicar fuentes y avisos.

## 3. Firma de código

Sin firma, Windows SmartScreen enseña «Windows protegió su PC» al abrir el instalador hasta que el programa gana
reputación. Se puede vender así al principio, pero quita ventas. Opciones, de más barata a más cara:
- **SignPath Foundation**: firma gratuita para proyectos de código abierto (hay que solicitarla; el repositorio
  tiene que ser público).
- **Trusted Signing de Microsoft (Azure)**: suscripción mensual baja; comprueba si ya admite particulares de
  tu país y cómo se llama ahora el servicio.
- Certificado OV de una autoridad (Certum, Sectigo…), en token físico o en la nube.

El paso de firma ya está preparado en `.github/workflows/release.yml`; se activa al añadir el secreto.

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
