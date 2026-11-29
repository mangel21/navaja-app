# Fuentes de FFmpeg para Navaja

Navaja incluye FFmpeg, FFprobe y sus DLL de TAS-FFMPEG 9.0.2 para Windows x64. La compilación usa FFmpeg `n9.0.2` (commit `946fcce07b6dcd0331c8cc609192aeff5e1924f8`) y se distribuye bajo GPL-2.0-or-later. [Release del proveedor](https://github.com/NevermindNilas/TAS-FFMPEG/releases/tag/v9.0.2)

Extrae este ZIP y verifica el archivo original del proveedor con `sha256sum -c SHA256SUMS`. Después extrae `tas-ffmpeg-9.0.2-corresponding-source.tar.xz`. Encontrarás FFmpeg y las fuentes de sus dependencias en `src/`, las revisiones en `src/COMMITS.txt` y las entradas fijadas, opciones y scripts de compilación en `build/`.

Para reconstruir la variante de Windows x64, sigue `README.txt` y la sección de Windows de `build/README.md` con MSYS2 UCRT64. `build/.github/workflows/build.yml` contiene el entorno de CI y `buildconf.txt` recoge las opciones que devuelve el ejecutable distribuido por Navaja.
