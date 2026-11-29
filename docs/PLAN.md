# Plan: Navaja como producto

Objetivo: una primera versión de Navaja que cualquiera pueda instalar en Windows, pagar y usar también desde
el móvil, con todo lo necesario para publicarla. Este repositorio es la edición pública; la Navaja personal de
Miguel Ángel (`Escritorio\Navaja`) sigue aparte y no se toca.

## Decisiones

| Tema | Decisión | Por qué |
|---|---|---|
| Código | Abierto, licencia **AGPL-3.0** | PyMuPDF y pdf2docx son AGPL. Con el código publicado se pueden usar sin pagar la licencia comercial de Artifex, y FFmpeg (GPL) y Pandoc (GPL) encajan. |
| Qué se cobra | El **instalador firmado con actualizaciones**, pago único, con licencia | El modelo de Sublime Text o Ardour: todo funciona sin licencia, con un recordatorio discreto. Quien sabe compilar puede hacerlo, pero la mayoría paga por la comodidad. |
| Precio | **4,99 € de pago único, IVA incluido** (criterio de Miguel Ángel: 5 € como máximo) | Precio de impulso para un uso de varias veces al mes. Cuentas y comisiones en `docs/PRECIO.md`. |
| Tienda | **Polar** (comerciante registrado), pendiente de confirmar | Cobra, emite factura, liquida el IVA y genera y valida claves de licencia. A 4,99 € es la que más deja (≈ 3,35 €). Lemon Squeezy, la primera opción, cerró las altas el 16-11-2026. |
| Descargas de vídeo | **Fuera** de la edición pública | Vender un descargador de YouTube, Instagram o Spotify choca con sus condiciones y con el copyright, y las pasarelas de pago cierran esas cuentas. Siguen en la Navaja personal. |
| Plataforma | Windows 10/11 de 64 bits | Es donde ya funciona todo (WebView2, GPU, Explorador). macOS sería una versión 2. |
| Móvil | Web instalable (PWA) que sirve la propia Navaja del PC, por **Tailscale** | Como T3 Code: el PC hace el trabajo y el móvil manda. Sin servidores propios ni cuentas, y el archivo no pasa por internet. `tailscale serve` da HTTPS sin abrir puertos ni tocar el firewall. |
| Vincular el móvil | Código de 6 cifras o QR de un solo uso, que caduca a los 10 min; cada móvil queda en una lista revocable | Más seguro que un PIN fijo. |
| Identidad | `navaja/brand.py`: carpeta `%APPDATA%\NavajaApp`, puertos 47623/42027/47630, `Navaja.App`, claves `NavajaApp` | Las dos Navajas pueden convivir en el mismo PC. |
| Idioma | Español en la v1 | La interfaz entera está en español. El inglés es la primera tarea de la v1.1 (ver abajo). |

## Qué lleva la v1

Qué entra, qué no y por qué: `docs/PRODUCTO.md`. En resumen, una app con un propósito: convertir y arreglar archivos
sin subirlos a ninguna web.

- Convertir (imagen, vídeo, audio, documentos, datos y 3D), herramientas de PDF, Actividad y Ajustes. Fuera: el
  explorador, los visores y el lector de PDF, las ventanas aparte, «Abrir con» y las descargas, que siguen en la
  Navaja personal.
- **Acceso desde el móvil** (`navaja/remote.py`, `ui/remote/`): subir fotos, vídeos o PDF del móvil y convertirlos en el PC; explorar las carpetas del PC, convertir lo que haya allí y bajar el resultado al móvil; ver el progreso y cancelar. Contrato en `docs/REMOTE_API.md`.
- **Licencia** (`navaja/license.py`): activar, comprobar y liberar la clave de Polar desde Ajustes.
- **Actualizaciones** (`navaja/updates.py`): aviso cuando hay una versión nueva en GitHub Releases (desactivable).
- **Empaquetado** (`packaging/`): PyInstaller (carpeta con `Navaja.exe` y `navaja-cli.exe`), FFmpeg incluido, instalador por usuario con Inno Setup (sin permisos de administrador), versión portátil en ZIP y compilación en GitHub Actions al publicar una etiqueta `v*`.
- **Web** (`site/`): portada con capturas, precio, preguntas frecuentes, guía del móvil y páginas legales (privacidad, términos, aviso legal, licencias).
- **Documentación**: README público, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `docs/LANZAMIENTO.md` (lista de lo que falta para vender).

## Reparto

| Parte | Quién | Archivos |
|---|---|---|
| Base, identidad, servidor del móvil, licencia, actualizaciones, Ajustes, integración y pruebas | Claude (coordinador) | `navaja/{brand,remote,license,updates}.py`, `navaja/api.py`, `ui/js/views/settings.js` |
| Interfaz del móvil (PWA) | Subagente Claude Sonnet | `ui/remote/` |
| Empaquetado, instalador, CI, licencias de terceros | Codex | `packaging/`, `.github/`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, ajustes de modo empaquetado en `main.py` |
| Web y páginas legales | Gemini (Antigravity) | `site/` |
| Revisión de seguridad del acceso remoto | Codex, en solo lectura | — |

## Después de la v1

1. **Inglés** (v1.1): sacar los textos a `ui/i18n/{es,en}.json` y elegir el idioma por el de Windows. Abre el mercado fuera de España.
2. **LibreOffice** como motor por defecto de Word a PDF cuando no hay Office instalado (ya se detecta).
3. Pandoc descargable desde Ajustes, para que no pese en el instalador.
4. Firma de código (ver `docs/LANZAMIENTO.md`) y actualización automática, no solo el aviso.
5. Acceso en la red local sin Tailscale (con HTTPS y certificado propio), para quien no quiera instalarlo.
6. macOS.

## Lo que solo puede decidir Miguel Ángel

Precio (la web propone 4,99 € de pago único, IVA incluido), cómo factura (autónomo o sociedad; la tienda liquida el IVA, pero
los ingresos se declaran), dominio, nombre definitivo (comprobar en la EUIPO que «Navaja» está libre en software),
tienda (Polar recomendada), certificado de firma de código y cuándo publicar el repositorio. Detalle en `docs/LANZAMIENTO.md`.
