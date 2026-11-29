# Decisiones para publicar Navaja

**Decisión del 29-11-2026: Navaja es gratis y de código abierto (AGPL-3.0).** Se descartó venderla. A 4,99 € quedaban
unos 3,35 € por venta, y a cambio había que darse de alta en Hacienda, decidir si hacerse autónomo, presentar
declaraciones trimestrales, mantener una tienda (Polar) y un sistema de licencias. Para un proyecto personal no
compensa. Gratis, el proyecto sirve como portfolio, cualquiera puede contribuir y la gestión se reduce a GitHub.

Lo que cambia con esta decisión:

| Tema | Ahora |
|---|---|
| Precio y tienda | Ninguno. Las descargas están en GitHub Releases. El código de licencias (Polar) se ha quitado de la app. |
| Impuestos | Sin ingresos no hay alta censal ni autónomos. Si algún día se aceptan donaciones (GitHub Sponsors, Ko-fi), hay que preguntar antes a un gestor cómo declararlas. |
| Dominio | No hace falta. La web va en GitHub Pages: https://mangel21.github.io/navaja-app/ |
| Páginas legales | Sin actividad económica sobran el aviso legal y los términos de venta. Queda una página de privacidad corta. |
| Licencia | Sigue siendo AGPL-3.0: PyMuPDF y pdf2docx son AGPL, así que la app distribuida tiene que serlo de todos modos. Las contribuciones llegan bajo la misma licencia (sin CLA). |
| Firma de código | SignPath Foundation, pensada justo para proyectos de código abierto (sección 2). |

La investigación de antes sigue en el historial de git (`docs/PRECIO.md` y las secciones de impuestos y Polar de este
archivo) por si algún día se replantea cobrar.

Investigación hecha el **29-11-2026**. Cada punto separa lo **comprobado** (con enlace y fecha) de lo que **supongo**.
Nada de esto es asesoramiento jurídico.

---

## 1. Nombre «Navaja»

### Lo que he comprobado

**Bases oficiales de marcas: no he podido consultarlas.** Lo intento y falla así:

| Base | Resultado (29-11-2026) |
|---|---|
| [TMview](https://www.tmdn.org/tmview/) (EUIPO + OEPM + USPTO en una) | La página carga, pero su API rechaza las peticiones automáticas («Request Rejected», también desde el navegador integrado). |
| [EUIPO eSearch plus](https://euipo.europa.eu/eSearch/) | No responde a peticiones automáticas. |
| [OEPM](https://consultas2.oepm.es/ceo/jsp/busqueda/busquedaMarcas.xhtml) | Error 403. |
| [USPTO Trademark Search](https://tmsearch.uspto.gov/) | Es una aplicación web que no se puede consultar con curl. |
| Espejo [Justia Trademarks](https://trademarks.justia.com/) | Error 403. |

Por tanto **no puedo afirmar que no haya marcas «Navaja» en clase 9 o 42**. Lo que sí he mirado:

- Una búsqueda web de «Navaja» + marca + clase 9 + EUIPO/OEPM/USPTO no devolvió ningún registro de esa palabra (solo artículos generales). No prueba nada: los registros no se indexan bien.
- **Software con ese nombre.** [GitHub](https://api.github.com/search/repositories?q=navaja+in:name&sort=stars) tiene 245 repositorios con «navaja» en el nombre y el que más estrellas tiene son 6 (`NavajaSuiza_.NET10`); ninguno es un producto conocido. No hay paquete `navaja` en [PyPI](https://pypi.org/pypi/navaja/json), [npm](https://registry.npmjs.org/navaja) ni [Chocolatey](https://community.chocolatey.org/packages/navaja) (los tres devuelven 404).
- **Nombres que pueden confundir:**
  - [Navaja Negra](https://inlab.fib.upc.edu/en/blog/navaja-negra-2022): congreso anual de seguridad informática de Albacete, organizado por una asociación sin ánimo de lucro (desde 2011 aprox.). Mismo sector tecnológico, otro producto. Riesgo bajo pero no cero si alguna vez usas «Navaja» en seguridad.
  - **«Navaja suiza»** como metáfora de «app que sirve para todo» es muy común: hay una app de Android llamada [Navaja Suiza con más de un millón de descargas](https://www.xatakamovil.com/aplicaciones/cinco-aplicaciones-multiusos-para-convertir-tu-movil-navaja-suiza/amp) y [DevToys se vende como «navaja suiza»](https://www.genbeta.com/desarrollo/devtoys-navaja-suiza-utilidades-para-programadores-windows-11-10-lanza-su-version-1-0). Eso significa que «Navaja» es **sugerente y débil como marca**: difícil impedir que otros usen algo parecido, y alguien con «Navaja Suiza» registrado podría reclamarte (suposición, sin comprobar).
- «Navaja» es una palabra del español (no tiene problema de significado). Para un angloparlante, la «j» se pronuncia mal («na-VAH-ha» / «na-VAY-ja»), pero se lee sin problema.

### Recomendación

**Quedarse con «Navaja»**, condicionado a que tú hagas la comprobación que yo no pude (5 minutos). Es un proyecto gratuito, el nombre ya está en todo el código y cambiarlo ahora cuesta poco, pero solo vale la pena si aparece una marca real.

**Qué hacer (usuario):**
1. Entra en [TMview](https://www.tmdn.org/tmview/), pestaña de búsqueda simple, escribe `navaja`, en «Oficinas» marca EUIPO, España (OEPM) y EE. UU. (USPTO).
2. Mira los resultados con estado «Registered» o «Filed/Pending». Filtra por clase de Niza 9 y 42 (y 35, 41 si ves algo raro). Descarta los que sean claramente de otro sector (cuchillería, ropa, bares).
3. Repite con `navajo`, `navaja suiza` y `navaja app` (parecidas).
4. Si hay una marca vigente de software/servicios informáticos con «Navaja» o casi, no lances con ese nombre: usa el plan B.
5. **No registres la marca.** En un proyecto gratuito no compensa el gasto, y al ser una marca débil la protección sería floja (suposición mía, sin consultar tarifas).

### Plan B: tres alternativas

Cortas, pronunciables en español e inglés, con dominios `.app` y `.io` libres hoy (comprobado en RDAP el 29-11-2026). Para las tres hay que repetir la comprobación en TMview.

| Nombre | Por qué | Dominios libres (29-11-2026) | Ojo |
|---|---|---|---|
| **Estilete** | Es un cúter/bisturí pequeño: sigue la idea de herramienta cortante. «es-ti-LE-te», se lee igual en inglés («stiletto»). | `estilete.app`, `estilete.io` | Evoca «stiletto» (tacón/puñal). En GitHub solo hay 2 repositorios, ninguno relevante. |
| **Filete** | «Filete» = «fillet»: cortar en lonchas, un archivo en formatos. | `filete.app`, `filete.io` | En español es también el filete de carne; hay muchos proyectos «File…» en GitHub que se pueden confundir al buscar. |
| **Muesca** | Es la muesca de una navaja o de un hueso. «MWES-ka». | `muesca.app`, `muesca.io` | Los angloparlantes dudan con «ue». Hay 2 proyectos pequeños en GitHub («Muesca» para la muesca del Mac, por ejemplo). |

Descartadas por tener `.app`, `.io` y `.com` ocupados: Tajo, Filo, Corte, Daga, Cúter, Sable, Bisturí. Chaira y Gubia también tienen `.app` e `.io` libres, pero son palabras muy raras para quien no sea de oficio.

---

## 2. Firma de código

### Lo que he comprobado

| Opción | Particular de España | Coste | Fricción |
|---|---|---|---|
| **SignPath Foundation** | Sí, hay que ser un proyecto de código abierto, no una persona | Gratis | Media-alta (solicitud, aprobación manual por versión) |
| **Artifact Signing** (antes Trusted Signing), Microsoft | **No** | ~9,99 $/mes (~110 $/año) | No aplica |
| **Certum «Open Source Code Signing in the Cloud»** | Sí (persona física) | **49 €** (precio de la tienda) | Media (identidad, app móvil para cada firma) |
| Certificado OV comercial | Sí | 150-300 $/año según [Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) | Media |
| **Microsoft Store (MSIX)** | Sí (cuenta de particular gratuita) | 0 € la firma | Alta: hay que empaquetar en MSIX |

**SignPath Foundation.** Condiciones de sus [términos](https://signpath.org/terms) (consultados el 29-11-2026): licencia OSI sin «dual licensing» comercial; **el proyecto debe estar ya publicado «en la forma que se va a firmar»** y activamente mantenido; documentado; **sin código propietario**; reputación verificable (los ejecutables que se descargan necesitan «cierta reputación verificable»); compilación automática y verificable desde el código; cada versión requiere aprobación manual; MFA para todo el equipo; roles de autores, revisores y aprobadores; una **política de firma de código** publicada en la web con la frase «Free code signing provided by SignPath.io, certificate by SignPath Foundation»; nombre y versión del producto fijos en los metadatos. **El certificado se emite a SignPath Foundation, que aparecerá como el editor.** Los términos no mencionan el tiempo de aprobación: **no lo he podido comprobar**. El repositorio ya trae el flujo de GitHub Actions preparado para este camino. La solicitud es en [signpath.org/apply](https://signpath.org/apply).

**Artifact Signing de Microsoft.** La [guía de requisitos](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) dice: los certificados de confianza pública son para **organizaciones** de EE. UU., Canadá, la UE, Reino Unido y otros; **«los desarrolladores individuales deben estar en EE. UU. o Canadá»**. Un particular de España queda fuera. Una organización de la UE podría, pero necesitarías un negocio constituido (no he comprobado los requisitos de antigüedad). Precio: ~9,99 $/mes el plan Basic (fuentes: [página de precios](https://azure.microsoft.com/pricing/details/artifact-signing/), cuyas cifras no se renderizan bien, y la [comparativa de Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)). Además exige una suscripción de pago de Azure.

**Certum Open Source.** [Tienda de Certum](https://shop.certum.eu/open-source-code-signing-on-simplysign.html): **49 €** («Open Source Code Signing in the Cloud»); el certificado sale a nombre de la persona con el prefijo «**Open Source Developer**»; clave en la nube (SimplySign) con límite de 5.000 firmas al mes; hace falta la app SimplySign en el móvil para generar los códigos de acceso; RSA 3072. Los certificados de código ya no pueden durar más de 459 días desde el 27-02-2026 (fuente: la propia tienda). La oferta se dirige a quien comparte software gratis o de código abierto, que es el caso de Navaja. Lee el contrato antes de comprar. Suposición: el segundo factor con el móvil hará incómodo firmar desde GitHub Actions.

**SmartScreen no desaparece al firmar.** [Según Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), un certificado OV o de Artifact Signing «construye reputación con el tiempo; se esperan avisos al principio». Y los certificados EV ya no saltan el aviso desde 2024. Firmar quita «Editor desconocido» y evita que cambien el instalador, pero **un instalador nuevo seguirá teniendo avisos de SmartScreen durante semanas o meses** (con la firma de SignPath, compartida entre muchos proyectos, puede ir algo mejor: suposición).

**Microsoft Store.**
- **Cuenta de particular: gratuita** ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer), «casi 200 mercados»; hay páginas antiguas que aún dicen 19 $, así que **compruébalo al registrarte**).
- **MSIX:** Microsoft vuelve a firmar el paquete tras certificarlo: no necesitas certificado y es la única vía sin aviso de SmartScreen. **MSI/EXE:** Microsoft **no firma**: tú tienes que firmar el instalador con un certificado de una CA reconocida ([guía](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/choose-distribution-path)). Es decir, **un instalador .exe de Inno Setup no sirve sin certificado propio; hace falta MSIX.**
- **Fricción (suposición):** Navaja es un programa de PyInstaller que arranca un servidor local y se conecta a Tailscale; empaquetarlo en MSIX con permisos completos es trabajo y hay que verificar que funciona. La AGPL y los términos de la Store pueden chocar (sin comprobar).

### Recomendación: el camino de menos coste y menos fricción

1. **Lanza ya sin firma** la primera versión (publícala en GitHub, avisa en la web de que Windows puede mostrar un aviso y cómo continuar). Tampoco se puede pedir SignPath antes: exigen una versión publicada.
2. **Pide SignPath Foundation** en cuanto el repositorio sea público y haya una versión publicada y algo de uso (estrellas, descargas). Coste 0 €.
3. Si SignPath te rechaza o tarda más de lo razonable, compra **Certum Open Source (49 €)** tras leer sus condiciones.
4. **Microsoft Store (MSIX)** como segundo canal, gratis y sin aviso de SmartScreen. El paquete ya está preparado (`docs/STORE.md`).

**Qué hacer (usuario):**
1. Publica el repositorio en GitHub (AGPL ya está en `LICENSE`) y la primera versión (`v1.0.0`) sin firma.
2. Activa MFA en tu cuenta de GitHub (SignPath lo exige).
3. Añade a la web una sección «Code signing policy» con la frase obligatoria cuando te acepten (ver arriba).
4. Rellena [signpath.org/apply](https://signpath.org/apply): enlace del repositorio, licencia AGPL-3.0, descripción, sitio web, tu nombre. En el texto explica que el binario se compila en GitHub Actions desde el código publicado.
5. Mientras esperas, no pagues nada.
6. Si lo rechazan: entra en la tienda de Certum, elige «Open Source Code Signing in the Cloud», sigue [su guía de documentos](https://support.certum.eu/en/code-signing-required-documents/) y verifica tu identidad (DNI y dirección).
