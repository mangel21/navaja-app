# Plan: Navaja como producto

Objetivo: una primera versión de Navaja que cualquiera pueda instalar en Windows y usar también desde el móvil,
con todo lo necesario para publicarla. Es gratis y de código abierto (decisión del 29-11-2026, `docs/DECISIONES.md`). Este repositorio es la edición pública; la Navaja personal de
Miguel Ángel (`Escritorio\Navaja`) sigue aparte y no se toca.

## Decisiones

| Tema | Decisión | Por qué |
|---|---|---|
| Código | Abierto, licencia **AGPL-3.0** | PyMuPDF y pdf2docx son AGPL. Con el código publicado se pueden usar sin pagar la licencia comercial de Artifex, y FFmpeg (GPL) y Pandoc (GPL) encajan. |
| Precio | **Gratis**, sin licencias ni tienda | Cobrar 4,99 € dejaba ≈ 3,35 € por venta a cambio de alta en Hacienda, declaraciones y una tienda. Gratis sirve de portfolio y admite contribuciones. Detalle en `docs/DECISIONES.md`. |
| Descargas de vídeo | **Fuera** de la edición pública | Distribuir un descargador de YouTube, Instagram o Spotify choca con sus condiciones y con el copyright. Siguen en la Navaja personal. |
| Plataforma | Windows 10/11 de 64 bits | Es donde ya funciona todo (WebView2, GPU, Explorador). macOS sería una versión 2. |
| Móvil | Web instalable (PWA) que sirve la propia Navaja del PC, por **Tailscale** | Como T3 Code: el PC hace el trabajo y el móvil manda. Sin servidores propios ni cuentas, y el archivo no pasa por internet. `tailscale serve` da HTTPS sin abrir puertos ni tocar el firewall. |
| Vincular el móvil | Código de 6 cifras o QR de un solo uso, que caduca a los 10 min; cada móvil queda en una lista revocable | Más seguro que un PIN fijo. |
| Identidad | `navaja/brand.py`: carpeta `%APPDATA%\NavajaApp`, puertos 47623/42027/47630, `Navaja.App`, claves `NavajaApp` | Las dos Navajas pueden convivir en el mismo PC. |
| Idioma | Español e inglés | La app sigue el idioma de Windows; la web del móvil, el del navegador. |

## Qué lleva la v1

Qué entra, qué no y por qué: `docs/PRODUCTO.md`. En resumen, una app con un propósito: convertir y arreglar archivos
sin subirlos a ninguna web.

- Convertir (imagen, vídeo, audio, documentos, datos y 3D), herramientas de PDF, Actividad y Ajustes. Fuera: el
  explorador, los visores y el lector de PDF, las ventanas aparte, «Abrir con» y las descargas, que siguen en la
  Navaja personal.
- **Acceso desde el móvil** (`navaja/remote.py`, `ui/remote/`): subir fotos, vídeos o PDF del móvil y convertirlos en el PC; explorar las carpetas del PC, convertir lo que haya allí y bajar el resultado al móvil; ver el progreso y cancelar. Contrato en `docs/REMOTE_API.md`.
- **Actualizaciones** (`navaja/updates.py`): aviso cuando hay una versión nueva en GitHub Releases (desactivable).
- **Empaquetado** (`packaging/`): PyInstaller (carpeta con `Navaja.exe` y `navaja-cli.exe`), FFmpeg incluido, instalador por usuario con Inno Setup (sin permisos de administrador), versión portátil en ZIP y compilación en GitHub Actions al publicar una etiqueta `v*`.
- **Web** (`site/`, GitHub Pages): portada con capturas, preguntas frecuentes, guía del móvil, privacidad y licencias, en español y en inglés.
- **Documentación**: README en inglés y en español, `CONTRIBUTING.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md` y `docs/LANZAMIENTO.md` (pasos para publicar).

## Reparto

| Parte | Quién | Archivos |
|---|---|---|
| Base, identidad, servidor del móvil, actualizaciones, Ajustes, integración y pruebas | Claude (coordinador) | `navaja/{brand,remote,updates}.py`, `navaja/api.py`, `ui/js/views/settings.js` |
| Interfaz del móvil (PWA) | Subagente Claude Sonnet | `ui/remote/` |
| Empaquetado, instalador, CI, licencias de terceros | Codex | `packaging/`, `.github/`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, ajustes de modo empaquetado en `main.py` |
| Web y páginas legales | Gemini (Antigravity) | `site/` |
| Revisión de seguridad del acceso remoto | Codex, en solo lectura | — |

## Después de la v1

1. **LibreOffice** como motor por defecto de Word a PDF cuando no hay Office instalado (ya se detecta).
2. Pandoc descargable desde Ajustes, para que no pese en el instalador.
3. Firma de código (ver `docs/LANZAMIENTO.md`) y actualización automática, no solo el aviso.
4. Acceso en la red local sin Tailscale (con HTTPS y certificado propio), para quien no quiera instalarlo.
5. Compilación propia de FFmpeg en GitHub Actions (ver `docs/LANZAMIENTO.md`, sección 3).
6. macOS.

## Lo que solo puede hacer Miguel Ángel

Dar a `gh` el permiso `workflow`, subir el código, hacer público el repositorio, activar GitHub Pages y publicar la
primera versión. Después, si quiere, pedir la firma a SignPath Foundation y publicar en la Microsoft Store. Pasos en
`docs/LANZAMIENTO.md`.
