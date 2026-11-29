# Fuentes de FFmpeg para Navaja

Navaja distribuye ffmpeg y ffprobe de la variante estatica GPL para Windows x64, rama 8.1 de BtbN/FFmpeg-Builds.

- Release de BtbN: autobuild-2026-11-28-13-45.
- FFmpeg: 8524289d26289716f667e3386378a02c69272332.
- Receta, configuracion del compilador y parches de BtbN: c749f2e6531ef8ff4b83c5babe7af739d5243aa6.
- Entradas de compilacion: cache de la ejecucion 46149819875, artefacto 15265675992. El manifiesto ffmpeg-dependencies.txt recoge los archivos que monta el Dockerfile generado por "./generate.sh win64 gpl 8.1".
- Opciones aplicadas a los ejecutables: buildconf.txt, obtenido del binario fijado en ffmpeg-lock.json.

Extrae el ZIP principal y el ZIP -dependencies.zip en el mismo directorio. Las dependencias mas grandes van en el segundo ZIP para respetar el limite por archivo de GitHub Releases. Verifica los archivos extraidos en Linux con "sha256sum -c SHA256SUMS". Los tarballs de sources/ contienen FFmpeg y la receta sin modificaciones, GCC 16.2.0 (incluido libgomp), crosstool-NG y las fuentes de las bibliotecas estandar de Rust 1.100.0 (revision 0ef1bc386059596dada8fb65b50425aab2ea637a). Los tar.xz de build-cache/ son las entradas originales de cada etapa, incluidos submodulos, fuentes vendorizadas y licencias.

Para reconstruir las dependencias, descomprime la receta, copia los tar.xz de build-cache/ en su directorio .cache/downloads/ y ejecuta "./generate.sh win64 gpl 8.1". Construye el Dockerfile con Docker siguiendo el README de la receta. Los Dockerfiles de images/ preparan los compiladores y la imagen base. Usa bash, Docker con BuildKit y Linux. "download.sh" de BtbN describe la obtencion de las fuentes. El directorio patches/ forma parte de la receta.

Para compilar FFmpeg, monta el arbol de sources/ en el contenedor de la variante y sigue la secuencia configure, make y make install de build.sh. Aplica las opciones de buildconf.txt en una sola linea o con continuaciones de shell. Usa el arbol extraido en lugar del git clone de una rama que hace build.sh.
