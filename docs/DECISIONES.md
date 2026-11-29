# Decisiones pendientes para lanzar Navaja

Investigación hecha el **29-11-2026**. Cada punto separa lo **comprobado** (con enlace y fecha) de lo que **supongo**.
Nada de esto es asesoramiento fiscal ni jurídico: los puntos de impuestos y marca hay que confirmarlos con un gestor.
No se ha creado ninguna cuenta, no se ha comprado nada y no se ha rellenado ningún formulario.

## Resumen

| # | Punto | Recomendación |
|---|---|---|
| 1 | Nombre | Quedarse con «Navaja», **pero** antes hacer la búsqueda de 5 minutos en TMview (no pude consultar las bases oficiales). Es una marca débil (palabra común, «navaja suiza»). Plan B: Estilete, Filete o Muesca. |
| 2 | Dominio | **navajaapp.com** (libre, ~10-14 €/año). `navaja.app`, `.es`, `.dev`, `.com` y `getnavaja.com` están ocupados. `navaja.io` también está libre pero cuesta ~50 $/año. |
| 3 | Impuestos | Alta censal (036) **antes de la primera venta**. El IVA español no se repercute a Polar (cliente de EE. UU.): operación no sujeta, sin 349 ni ROI. Se presentan 303 y 130 trimestrales. El alta en autónomos (RETA) hay que decidirla con un gestor. |
| 4 | Firma de código | SignPath Foundation (gratis) tras publicar el repositorio y una primera versión. Plan B: Certum «Open Source» (49 €). Trusted/Artifact Signing no admite particulares de España. |
| 5 | Polar | Sirve: el IVA incluido se puede fijar, paga a cuentas españolas, claves con 3 activaciones y sandbox. **Pero la comisión que ve una cuenta nueva es 5 % + 0,50 $, no 4 % + 0,40 $**: quedan ≈ 3,35 € por venta, no 3,56 €. |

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

**Quedarse con «Navaja»**, condicionado a que tú hagas la comprobación que yo no pude (5 minutos). Es un producto de 4,99 €, el nombre ya está en todo el código, y cambiarlo ahora cuesta poco, pero solo vale la pena si aparece una marca real.

**Qué hacer (usuario):**
1. Entra en [TMview](https://www.tmdn.org/tmview/), pestaña de búsqueda simple, escribe `navaja`, en «Oficinas» marca EUIPO, España (OEPM) y EE. UU. (USPTO).
2. Mira los resultados con estado «Registered» o «Filed/Pending». Filtra por clase de Niza 9 y 42 (y 35, 41 si ves algo raro). Descarta los que sean claramente de otro sector (cuchillería, ropa, bares).
3. Repite con `navajo`, `navaja suiza` y `navaja app` (parecidas).
4. Si hay una marca vigente de software/servicios informáticos con «Navaja» o casi, no lances con ese nombre: usa el plan B.
5. **No registres la marca ahora.** Es un gasto que no se justifica con las ventas esperadas, y al ser débil la protección sería floja. Reconsiderarlo si el producto despega (suposición mía, sin consultar tarifas).

### Plan B: tres alternativas

Cortas, pronunciables en español e inglés, con dominios `.app` y `.io` libres hoy (comprobado en RDAP el 29-11-2026). Para las tres hay que repetir la comprobación en TMview.

| Nombre | Por qué | Dominios libres (29-11-2026) | Ojo |
|---|---|---|---|
| **Estilete** | Es un cúter/bisturí pequeño: sigue la idea de herramienta cortante. «es-ti-LE-te», se lee igual en inglés («stiletto»). | `estilete.app`, `estilete.io` | Evoca «stiletto» (tacón/puñal). En GitHub solo hay 2 repositorios, ninguno relevante. |
| **Filete** | «Filete» = «fillet»: cortar en lonchas, un archivo en formatos. | `filete.app`, `filete.io` | En español es también el filete de carne; hay muchos proyectos «File…» en GitHub que se pueden confundir al buscar. |
| **Muesca** | Es la muesca de una navaja o de un hueso. «MWES-ka». | `muesca.app`, `muesca.io` | Los angloparlantes dudan con «ue». Hay 2 proyectos pequeños en GitHub («Muesca» para la muesca del Mac, por ejemplo). |

Descartadas por tener `.app`, `.io` y `.com` ocupados: Tajo, Filo, Corte, Daga, Cúter, Sable, Bisturí. Chaira y Gubia también tienen `.app` e `.io` libres, pero son palabras muy raras para quien no sea de oficio.

---

## 2. Dominio

### Lo que he comprobado

Consulta directa a los registros (RDAP; `rdap.org` no respondía ese día, así que usé el servidor de cada extensión): [Verisign](https://rdap.verisign.com/com/v1/domain/navaja.com) para `.com`, [Identity Digital](https://rdap.identitydigital.services/rdap/domain/navaja.io) para `.io` (confirmado además con whois de `.io`), [Google Registry](https://pubapi.registry.google/rdap/domain/navaja.app) para `.app`/`.dev`. Para `.es` no hay RDAP: lo he mirado por DNS y viendo si carga una web.

| Dominio | Estado (29-11-2026) | Detalle |
|---|---|---|
| navaja.app | **Ocupado** | Registrado el 30-07-2026, caduca el 30-07-2027. Hoy sirve una app que se titula «Mi Gestor — Facturas y Presupuestos». **Mira si es tuyo**: el repositorio lo usa «de forma provisional» y puede que lo hayas registrado tú. Si no es tuyo, no se puede usar. |
| navaja.io | **Libre** | Pero la renovación sale por ~50 $/año. |
| getnavaja.com | **Ocupado** | Registrado el 19-10-2026; sirve una web argentina. |
| navajaapp.com | **Libre** | |
| navaja.es | **Ocupado** | Tiene DNS en Cloudflare y la web carga (HTTP 200). |
| navaja.com, navaja.dev | Ocupados | |
| navaja.net, navajaapp.io, navajaapp.app, navaja-app.com | Libres | |

**Precios** (no he podido consultar el registrador de Vercel, error 403; uso comparativas de terceros de oct.-nov. 2026):
- `.com`: ~10-14 $/año en [Cloudflare o Porkbun](https://dev.to/devtoolpicks/best-domain-registrars-for-indie-hackers-in-2026-cloudflare-vs-porkbun-vs-namecheap-2ebm); Namecheap sube la renovación.
- `.io`: renovación de ~50 $/año en Cloudflare según [CostGoat](https://costgoat.com/compare/domains/io) y la [calculadora de Porkbun](https://porkbun.com/about/domain-cost-calculator/io) (28-32 $ el primer año, 50-52 $ después).

### Recomendación

**Compra `navajaapp.com`** (~10-14 €/año). Coincide con el identificador interno `NavajaApp`, es barato y `.com` da confianza. Un `.io` a 50 $/año son 11 ventas al año solo para pagarlo.

**Qué hacer (usuario):**
1. Comprueba si `navaja.app` es tuyo (entra en tu registrador o haz un [RDAP](https://pubapi.registry.google/rdap/domain/navaja.app) con tu correo; los datos pueden estar ocultos por privacidad). Si lo es, úsalo y olvida el resto.
2. Si no, compra `navajaapp.com` en [Cloudflare Registrar](https://www.cloudflare.com/products/registrar/) (a precio de coste, ~10 $/año; hay que pagar con tarjeta) o en [Porkbun](https://porkbun.com/). Evita Namecheap por el salto en la renovación.
3. En el panel DNS apunta el dominio a donde alojes `site/` (Vercel, Netlify o GitHub Pages).
4. Crea el correo de soporte (p. ej. `hola@navajaapp.com`) con el reenvío gratuito de Cloudflare («Email Routing») o equivalente. Polar prefiere un correo del mismo dominio que la web y avisa si usas Gmail (lo dice su [lista de verificación](https://polar.sh/docs/merchant-of-record/review-checklist.md)).
5. Cambia `brand.WEBSITE`, `brand.STORE_URL`, `brand.SUPPORT_EMAIL`, `site/sitemap.xml` y los enlaces de Ajustes (hoy `navaja.app`).
6. Opcional: registra también `navaja.io` solo si te sobran 50 $/año; no hace falta.

Si cambias de nombre, repite la comprobación con el nombre nuevo y registra el `.app` o el `.com` (los `.app` libres cuestan ~14-20 $/año; precio no comprobado).

---

## 3. Impuestos y alta en España

> **Todo esto debe confirmarlo un gestor antes de la primera venta.** Las normas las he buscado en la sede de la Agencia Tributaria y en Polar; donde solo hay blogs, lo digo.

### 3.1 Lo que he comprobado del lado de Polar

- **Quién vende.** En los [Términos de Polar](https://polar.sh/legal/terms) (consultados el 29-11-2026) tú nombras a Polar «revendedor no exclusivo» del producto (cláusula 2.1) y «Polar es el revendedor del producto» (4.1) para que se encargue del IVA/«Sales Tax». La empresa es **Polar Software, Inc.** (entidad estadounidense: así firma el copyright y la política de uso aceptable).
- **Qué factura Polar.** [Polar factura directamente a los clientes](https://polar.sh/docs/features/finance/payouts.md) como comerciante registrado y paga el IVA. Tú **le facturas a Polar** con una «factura inversa» (reverse invoice) que se genera en el panel por cada retirada de fondos: sale con el nombre/dirección que pongas, un campo «información adicional» (para tu NIF) y un campo «notas», con numeración propia (por defecto `POLAR-0001`). **No se puede modificar una vez generada.**
- **IVA.** Polar [«calcula, cobra y paga» el IVA de cada país](https://polar.sh/docs/merchant-of-record/tax.md); tú «no te registras ni declaras» ese IVA. Pero: «sigues siendo responsable del impuesto sobre la renta de lo que ganes en tu país». Polar usa un número de IVA de [ventanilla única de la UE con prefijo `EU`](https://polar.sh/docs/merchant-of-record/tax.md) (`EU372061545`): es el régimen de **operadores no establecidos en la UE**, lo que sugiere (suposición mía) que Polar no tiene establecimiento en la UE.
- **Retenciones.** Polar [recoge datos fiscales e informa a las autoridades «cuando la ley lo exige»](https://polar.sh/docs/merchant-of-record/fees.md) y puede retener impuestos si la ley obliga (Términos, 4.1 y 4.3). Para un particular de España no he visto que apliquen retención.
- **Sede de los pagos.** Los fondos se pagan a una cuenta de Stripe Connect en euros; el saldo se lleva en dólares y se convierte (ver punto 5).

### 3.2 Alta censal y epígrafe (modelo 036)

**Lo que sé / supongo:**
- Desde 2025 el modelo 037 simplificado está suprimido en la práctica; el alta se hace con el **modelo 036** ([Taxdown/Infoautónomos](https://www.infoautonomos.com/?p=14108), fuentes no oficiales y con fechas distintas; confírmalo).
- Aunque ingreses poco, **Hacienda considera actividad económica cualquier ordenación habitual por cuenta propia de medios para producir o distribuir bienes y servicios** (suposición basada en la Ley del IRPF y la del IVA; no he buscado el artículo). No hay un umbral mínimo de ingresos para el alta censal. Lo normal es darse de alta **antes de la primera venta** y no después.
- **Epígrafe del IAE.** Las guías de terceros citan el **763 («Profesionales de la informática»: programadores y analistas)** para un desarrollador autónomo ([conversoriaecnae.es](https://www.conversoriaecnae.es/ser-autonomo/programador)). Pero vender un producto propio (un programa ya hecho que se vende por internet) puede encajar mejor como edición de software, en la sección de actividades empresariales, no de profesionales. **No lo he podido comprobar en el tarifario oficial.** Pídele al gestor que elija el epígrafe: cambia si presentas el 130 con o sin retención, y los libros que llevas.
- Los autónomos están **exentos del pago del IAE** por ser personas físicas (suposición habitual; el gestor lo confirma).
- Régimen de IRPF: **estimación directa simplificada** (el normal para empezar).
- Régimen de IVA: **general** (no hay franquicia pequeña en España que yo haya verificado).

**Qué hacer (usuario):**
1. Consigue certificado digital o Cl@ve (para la sede electrónica).
2. Con el gestor (o tú mismo en la [sede de la AEAT](https://sede.agenciatributaria.gob.es)), presenta el **036 de alta**: fecha de inicio = antes de la primera venta; epígrafe elegido; estimación directa simplificada; IVA régimen general; marca la casilla de que **no** realizarás operaciones intracomunitarias (si el gestor no te dice otra cosa).
3. Si trabajas por cuenta ajena, díselo al gestor: afecta a la Seguridad Social (pluriactividad).

### 3.3 ¿Autónomo (RETA)?

**Lo que he comprobado** (fuentes en su mayoría comerciales; contrasta con la Seguridad Social):
- Hay que darse de alta como autónomo si la actividad es **personal, por cuenta propia, a título lucrativo y habitual**. No hay una cifra oficial mínima. Se usa el **SMI anual como referencia**: **17.094 € en 2026** (Real Decreto 126/2026, según [Infoautónomos](https://www.infoautonomos.com/ser-autonomo-o-no/ser-autonomo-o-no-con-ingresos-bajos/)). Pero **el Tribunal Supremo ha dicho que ingresar menos del SMI no excluye automáticamente la habitualidad** (misma fuente, no he leído la sentencia). Es decir, no hay un «puedo vender hasta X sin alta».
- **Cuota por ingresos reales (desde 2023, 15 tramos).** En 2026 la cuota mínima ronda **205 €/mes** (tramo hasta 670 €/mes de rendimiento neto) con tipo del 31,5 %, según [OIE](https://www.oie.es/cuotas-de-autonomos/) y [Billin](https://www.billin.net/blog/cuotas-autonomos-2023-2031/); otras páginas hablan de 200 €. **Tarifa plana: 80 €/mes los primeros 12 meses**, prorrogable otros 12 si el rendimiento neto no supera el SMI. No lo he confirmado en la Seguridad Social: usa su [simulador](https://portal.seg-social.gob.es/wps/portal/importass/importass/tramites/simuladorRETAPublico/inicio/).
- Con Polar, cada venta deja ≈ 3,35 € (ver punto 5). La tarifa plana de 80 € se cubre con ~24 ventas al mes; la cuota mínima de ~205 €, con ~61 ventas al mes. **Esto es lo que más pesa en la decisión.** Superar el SMI con solo este producto exigiría unas 5.100 ventas al año.

**Dos caminos, y mi recomendación:**
- **A (prudente, recomendado en cuanto haya ventas reales):** alta en RETA con tarifa plana. Coste fijo conocido; cero riesgo de sanción.
- **B (solo con visto bueno de un gestor):** alta censal en Hacienda (036), cotizar a IVA e IRPF, y **no** darte de alta en RETA mientras ganes poco. Es el criterio que muchos usan (no pasar el SMI), pero no hay norma que lo garantice y el riesgo es una regularización con recargo (suposición mía).
- Lo que **no** se puede hacer: vender sin alta censal.

**Qué hacer (usuario):** pídele al gestor presupuesto de las dos opciones, dile a cuánto compras vender el primer año y decidid antes de la primera venta. El alta en RETA se tramita en la [Seguridad Social](https://www.seg-social.es) (Import@ss con certificado) y debe ser **antes de empezar la actividad** (suposición: hasta 60 días antes, a verificar).

### 3.4 IRPF: modelo 130 y la Renta

**Comprobado en la [sede de la AEAT](https://sede.agenciatributaria.gob.es/Sede/impuestos-tasas/impuesto-sobre-renta-personas-fisicas/modelo-130-irpf______esionales-estimacion-directa-fraccionado_/instrucciones.html):**
- Pagos fraccionados trimestrales en el **modelo 130**: **20 % del rendimiento neto acumulado** (ingresos menos gastos) desde enero, menos lo pagado en trimestres anteriores.
- Plazos: del 1 al 20 de abril, julio y octubre, y del 1 al 30 de enero.
- **Exención:** las personas físicas con actividad **profesional** no pagan el 130 si **al menos el 70 % de sus ingresos del año anterior tuvo retención**. Aquí no hay retención (Polar no retiene), así que **sí se paga** el 130 (si tus ingresos de Polar son el 100 %).
- En la Renta anual (abril-junio) se incluyen estos rendimientos de actividad económica.

**Supongo (gestor):**
- Los ingresos son los de la factura inversa; las comisiones de Polar se tratan como gasto si registras el importe bruto. Sirve igual si registras solo el neto: hay que ser coherente.
- Gastos deducibles: dominio, certificado de firma, parte proporcional de la cuota de autónomos (RETA) y del gestor. La app y la web se pueden amortizar según las reglas del gestor.
- La conversión dólares-euros: Polar lleva el saldo en dólares y paga en euros; el gestor decide qué tipo de cambio usar (el de cada venta o el de la retirada).

### 3.5 IVA: lo que ocurre cuando el comerciante registrado es Polar

**Mi análisis (suposición razonada, a confirmar):**
1. Tú le prestas a Polar Software, Inc. (empresa, cliente profesional) el derecho a revender tu software. Es una prestación de servicios entre empresarios.
2. La regla general de localización (artículo 69.Uno.1.º de la Ley del IVA: dato de memoria, no verificado en esta sesión) fija el lugar de la operación **en la sede del destinatario**. Si Polar está en EE. UU. y no tiene establecimiento en la UE para esta operación, la operación **no está sujeta a IVA español** («no sujeta por reglas de localización»).
3. Por tanto, **tu factura inversa a Polar va sin IVA**, con la mención «Operación no sujeta a IVA por reglas de localización (art. 69.Uno.1.º LIVA)». Esa mención se escribe en el campo «Notas» de la factura inversa de Polar.
4. **No necesitas el ROI/VIES ni el modelo 349**: son para operaciones **entre empresas de la UE**. Aquí el cliente es de EE. UU. (el 349 solo recoge entregas y servicios intracomunitarios).
5. **Sí presentas el modelo 303 trimestral**: en la [instrucciones del 303 de la AEAT](https://sede.agenciatributaria.gob.es/Sede/todas-gestiones/impuestos-tasas/iva/modelo-303-iva-autoliquidacion_/instrucciones-2025.html), la **casilla 120** recoge las «operaciones no sujetas por reglas de localización», incluyendo las prestaciones de servicios no sujetas que no sean intracomunitarias. La casilla 59 es solo para entregas y servicios **intracomunitarios**. Saldrá a cero, pero hay que presentarlo (el gestor confirma si puedes quedar dispensado al operar solo con operaciones no sujetas).
6. **El IVA que cobra Polar a los clientes no es tuyo ni lo declaras.** Tu ingreso es el neto que aparece en la factura inversa (sin IVA).

**Riesgos que hay que mirar con el gestor:**
- Si Polar tuviera establecimiento permanente en la UE que recibe la prestación, la localización cambiaría. Su número de IVA `EU…` lo contradice (suposición).
- La calificación del servicio (licencia de uso o prestación de servicios, derechos de autor, etc.) puede cambiar la mención de la factura.
- **Modelo 347** (operaciones con terceros): si le facturas a Polar más de 3.005,06 € al año, puede aplicar (no he verificado si incluye las no sujetas).
- **Veri*factu / facturación electrónica:** la obligación para autónomos está prevista para el 1-07-2027, según recuerdo de la prórroga de 2025 (no verificado). Como las facturas las genera Polar, probablemente no te afecte; confírmalo.

### 3.6 Calendario del primer año (ejemplo)

Supongo que la **primera venta es en el primer trimestre de 2027**. Si es otro mes, se corre. Todo sujeto a confirmación del gestor.

| Cuándo | Qué | Notas |
|---|---|---|
| **Antes de la primera venta** | Modelo 036 (alta censal) | Epígrafe, IVA general, estimación directa simplificada. |
| **Antes de la primera venta** | Alta en RETA (si optas por A) | Tarifa plana si procede. Con la Seguridad Social, no con Hacienda. |
| Siempre | Guardar cada factura inversa de Polar y el export de **Finance → Income** | Es tu contabilidad de ingresos. |
| 1-20 abril 2027 | **303** y **130** del 1.er trimestre | Aunque el 303 salga a 0. Si se domicilia, el plazo termina unos días antes. |
| Abril-30 junio 2028 | Renta del ejercicio 2027 (modelo 100) | Incluye el rendimiento de actividad económica; aquí se regulariza lo pagado por 130. Fechas exactas: calendario de la AEAT. |
| 1-20 julio 2027 | **303** y **130** del 2.º trimestre | |
| 1-20 octubre 2027 | **303** y **130** del 3.er trimestre | |
| 1-30 enero 2028 | **303** y **130** del 4.º trimestre | |
| Enero 2028 | **Modelo 390** (resumen anual de IVA), si el gestor lo exige | |
| Febrero 2028 | **Modelo 347** | Solo si lo que facturas a Polar supera 3.005,06 € (por verificar). |
| Cada trimestre/mes | Cuota de autónomos | Se cobra por domiciliación mensual. |
| No hace falta | 349, alta en ROI/VIES, registro en la ventanilla única (OSS) | Salvo que el gestor vea una razón. |

Al final de 2027, la Seguridad Social **regulariza** la cuota según el rendimiento real.

---

## 4. Firma de código para un instalador de 4,99 €

### Lo que he comprobado

| Opción | Particular de España | Coste | Fricción |
|---|---|---|---|
| **SignPath Foundation** | Sí, hay que ser un proyecto de código abierto, no una persona | Gratis | Media-alta (solicitud, aprobación manual por versión) |
| **Artifact Signing** (antes Trusted Signing), Microsoft | **No** | ~9,99 $/mes (~110 $/año) | No aplica |
| **Certum «Open Source Code Signing in the Cloud»** | Sí (persona física) | **49 €** (precio de la tienda) | Media (identidad, app móvil para cada firma) |
| Certificado OV comercial | Sí | 150-300 $/año según [Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) | Media |
| **Microsoft Store (MSIX)** | Sí (cuenta de particular gratuita) | 0 € la firma | Alta: hay que empaquetar en MSIX |

**SignPath Foundation.** Condiciones de sus [términos](https://signpath.org/terms) (consultados el 29-11-2026): licencia OSI sin «dual licensing» comercial; **el proyecto debe estar ya publicado «en la forma que se va a firmar»** y activamente mantenido; documentado; **sin código propietario**; reputación verificable (los ejecutables que se descargan necesitan «cierta reputación verificable»); compilación automática y verificable desde el código; cada versión requiere aprobación manual; MFA para todo el equipo; roles de autores, revisores y aprobadores; una **política de firma de código** publicada en la web con la frase «Free code signing provided by SignPath.io, certificate by SignPath Foundation»; nombre y versión del producto fijos en los metadatos. **El certificado se emite a SignPath Foundation, que aparecerá como el editor.** Los términos no mencionan el tiempo de aprobación ni si se puede vender el instalador: **no lo he podido comprobar**; el repositorio ya trae un commit que prepara este camino. La solicitud es en [signpath.org/apply](https://signpath.org/apply).

**Artifact Signing de Microsoft.** La [guía de requisitos](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) dice: los certificados de confianza pública son para **organizaciones** de EE. UU., Canadá, la UE, Reino Unido y otros; **«los desarrolladores individuales deben estar en EE. UU. o Canadá»**. Un particular de España queda fuera. Una organización de la UE podría, pero necesitarías un negocio constituido (no he comprobado los requisitos de antigüedad). Precio: ~9,99 $/mes el plan Basic (fuentes: [página de precios](https://azure.microsoft.com/pricing/details/artifact-signing/), cuyas cifras no se renderizan bien, y la [comparativa de Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)). Además exige una suscripción de pago de Azure.

**Certum Open Source.** [Tienda de Certum](https://shop.certum.eu/open-source-code-signing-on-simplysign.html): **49 €** («Open Source Code Signing in the Cloud»); el certificado sale a nombre de la persona con el prefijo «**Open Source Developer**»; clave en la nube (SimplySign) con límite de 5.000 firmas al mes; hace falta la app SimplySign en el móvil para generar los códigos de acceso; RSA 3072. Los certificados de código ya no pueden durar más de 459 días desde el 27-02-2026 (fuente: la propia tienda). No he comprobado si su contrato permite firmar un software de pago, aunque sea AGPL: la oferta se dirige a quien comparte software gratis o de código abierto. **Léelo antes de comprar.** Suposición: el segundo factor con el móvil hará incómodo firmar desde GitHub Actions.

**SmartScreen no desaparece al firmar.** [Según Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), un certificado OV o de Artifact Signing «construye reputación con el tiempo; se esperan avisos al principio». Y los certificados EV ya no saltan el aviso desde 2024. Firmar quita «Editor desconocido» y evita que cambien el instalador, pero **un instalador nuevo seguirá teniendo avisos de SmartScreen durante semanas o meses** (con la firma de SignPath, compartida entre muchos proyectos, puede ir algo mejor: suposición).

**Microsoft Store.**
- **Cuenta de particular: gratuita** ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer), «casi 200 mercados»; hay páginas antiguas que aún dicen 19 $, así que **compruébalo al registrarte**).
- **MSIX:** Microsoft vuelve a firmar el paquete tras certificarlo: no necesitas certificado y es la única vía sin aviso de SmartScreen. **MSI/EXE:** Microsoft **no firma**: tú tienes que firmar el instalador con un certificado de una CA reconocida ([guía](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/choose-distribution-path)). Es decir, **un instalador .exe de Inno Setup no sirve sin certificado propio; hace falta MSIX.**
- **Cobro:** el empaquetado MSIX puede usar el cobro de Microsoft «o el tuyo o uno de terceros» ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/distribute-through-store/how-to-distribute-your-win32-app-through-microsoft-store)). La comisión del cobro de Microsoft para aplicaciones que no sean juegos se cita como 15 % ([TechCrunch](https://techcrunch.com/?p=3007958), vía búsqueda: **sin confirmar** en el contrato de Partner Center). No he podido comprobar si la Store admite que una app se desbloquee con una clave de Polar (suposición: sí con cobro de terceros, pero hay que leer la política).
- **Fricción (suposición):** Navaja es un programa de PyInstaller que arranca un servidor local y se conecta a Tailscale; empaquetarlo en MSIX con permisos completos es trabajo y hay que verificar que funciona. La AGPL y los términos de la Store pueden chocar (sin comprobar).

### Recomendación: el camino de menos coste y menos fricción

1. **Lanza ya sin firma** la primera versión (publícala en GitHub, avisa en la web de que Windows puede mostrar un aviso y cómo continuar). Tampoco se puede pedir SignPath antes: exigen una versión publicada.
2. **Pide SignPath Foundation** en cuanto el repositorio sea público y haya una versión publicada y algo de uso (estrellas, descargas). Coste 0 €.
3. Si SignPath te rechaza o tarda más de lo razonable, compra **Certum Open Source (49 €)** tras leer sus condiciones.
4. **Microsoft Store (MSIX)** como segundo canal más adelante, si compensa el trabajo de empaquetado.

**Qué hacer (usuario):**
1. Publica el repositorio en GitHub (AGPL ya está en `LICENSE`) y la primera versión (`v1.0.0`) sin firma.
2. Activa MFA en tu cuenta de GitHub (SignPath lo exige).
3. Añade a la web una sección «Code signing policy» con la frase obligatoria cuando te acepten (ver arriba).
4. Rellena [signpath.org/apply](https://signpath.org/apply): enlace del repositorio, licencia AGPL-3.0, descripción, sitio web, tu nombre. En el texto explica que el binario se compila en GitHub Actions y que el instalador se vende con licencia (para que no sea una sorpresa).
5. Mientras esperas, no pagues nada.
6. Si lo rechazan: entra en la tienda de Certum, elige «Open Source Code Signing in the Cloud», sigue [su guía de documentos](https://support.certum.eu/en/code-signing-required-documents/) y verifica tu identidad (DNI y dirección).

---

## 5. Configuración de Polar

### Lo que he comprobado

Todo en la [documentación de Polar](https://polar.sh/docs) el 29-11-2026.

**Comisiones vigentes** ([Fees](https://polar.sh/docs/merchant-of-record/fees.md)):

| Plan | Cuota | Por transacción |
|---|---|---|
| **Starter** (el que tendrás) | Gratis | **5 % + 50 ¢** |
| Pro | 20 $/mes | 3,8 % + 40 ¢ |
| Early Member (solo organizaciones creadas **antes del 27-05-2026**) | Gratis | 4 % + 40 ¢ |

Más: **+1,5 %** si la tarjeta está emitida fuera de EE. UU. (es decir, casi todos tus clientes); retirada de fondos: 0,25 % + 0,25 $ por retirada + 0,25 % de transferencia transfronteriza en la zona euro + 2 $ si no has retirado en los 30 días anteriores; disputa: 15 $. **Las comisiones se calculan sobre el total que paga el cliente, IVA incluido.** Las comisiones no se devuelven en un reembolso.

> **Esto cambia las cuentas de `docs/PRECIO.md`.** Allí se usa «4 % + 0,40 $», que solo vale para organizaciones anteriores al 27-05-2026. Con una cuenta nueva (Starter + tarjeta no estadounidense), por una venta a España a 4,99 € (cambio 1 $ ≈ 0,90 €, el del propio documento):
> - Base sin IVA: 4,99 / 1,21 = **4,12 €**.
> - Comisión: 5 % de 5,54 $ + 0,50 $ + 1,5 % = ~0,86 $ ≈ **0,77 €**.
> - **Te quedan ≈ 3,35 €** (67 % del precio), no 3,56 €. Con la retirada de fondos, un poco menos.
> - Si ya tienes una organización de Polar creada antes del 27-05-2026 (o tienes acceso a una), el cálculo sería ≈ 3,49 €. **Comprueba la fecha de creación al registrarte.**

**IVA incluido en el precio** ([Tax-inclusive pricing](https://polar.sh/docs/features/tax-inclusive-pricing.md)): sí. Hay tres modos: *Location based* (por defecto: **EE. UU., Canadá e India pagan el impuesto aparte, encima del precio; el resto lo lleva incluido**), *Inclusive* (siempre incluido) y *Exclusive*. Se fija en **Settings → Payments → Default tax behavior = Inclusive**. En el formulario del producto **no hay control por precio**: solo por API/CLI (`tax_behavior`). Con *Inclusive* nadie paga más de 4,99 € nominales, sea cual sea el país. (No he comprobado cómo se muestran los 4,99 € a quien paga con otra moneda.)

**Moneda** ([Products](https://polar.sh/docs/features/products.md)): hay precios en EUR (importe mínimo 0,50 €). La moneda de pago predeterminada (Settings → Payments) es el respaldo: **todo producto necesita precio en ella**. Para que solo haya precio en euros, cambia primero la moneda predeterminada a EUR. Si no, un cliente de EE. UU. vería un precio en la moneda de respaldo.

**Pagos a cuenta española** ([Supported countries](https://polar.sh/docs/merchant-of-record/supported-countries.md), [Payout accounts](https://polar.sh/docs/features/finance/accounts.md)): España está en la lista; se puede vender **como particular** (hay que comprobar que Stripe Connect Express admite individuos en el país: la lista incluye España y la página explica cómo comprobarlo); cuenta bancaria en España y en euros, y que sea tuya (**no vale Wise/Revolut si Stripe no lo acepta**). Mínimo de retirada: **13 $** en cuentas en euros; **retención de 7 días** de las ventas para organizaciones creadas desde el 12-05-2026; el dinero tarda 4-7 días laborables en llegar al banco. Los saldos están en dólares.

**Claves de licencia** ([License Keys](https://polar.sh/docs/features/benefits/license-keys.md) y [su integración](https://polar.sh/docs/features/benefits/validate-license-keys.md)):
- **Límite de activaciones**: «Limit Activations» (>0), tu valor 3. Opción «Enable user to deactivate instances via Polar» para que el cliente libere un puesto desde su portal.
- **Sin caducidad**: «Expires» desactivado = sin caducidad (es lo que viene por defecto).
- Prefijo de la clave opcional; rotación de clave si se filtra; los cambios en el beneficio se aplican a las claves ya emitidas.
- Los endpoints para apps de escritorio son `POST /v1/customer-portal/license-keys/{activate,validate,deactivate}` **sin token**, con `key` y `organization_id` (y `benefit_id` recomendado si hay más de un beneficio). Es lo que usa la app. Activar una clave **sin** límite de activaciones devuelve 403, activar de más también.
- **Entorno de pruebas** ([Sandbox](https://polar.sh/docs/integrate/sandbox.md)): `sandbox.polar.sh`, API `https://sandbox-api.polar.sh`, cuentas y organizaciones aparte; tarjeta de prueba `4242 4242 4242 4242`; en el sandbox los correos solo llegan a los miembros de tu organización. Es lo que activa `NAVAJA_POLAR_API`.
- La documentación usa `Polar-Version: 2026-10` en las peticiones; **comprueba en el sandbox** que la app funciona sin esa cabecera, o añádela en `navaja/license.py`.
- Comprobar en el sandbox: en la respuesta de `validate`, `usage` es el contador de uso, no el de activaciones; la app lo muestra como «activaciones» (`navaja/license.py:135`). Puede mostrar un 0.

**Requisitos de Polar** ([Account reviews](https://polar.sh/docs/merchant-of-record/account-reviews.md), [Review checklist](https://polar.sh/docs/merchant-of-record/review-checklist.md), [Acceptable Use Policy](https://polar.sh/legal/acceptable-use-policy)): antes de cobrar pasas una revisión automática (1-2 minutos, posible revisión manual de 1-2 días): un producto, un enlace de pago con éxito URL o un beneficio que Polar entregue, **verificación de identidad del propietario por Stripe (DNI/pasaporte + selfie)**, cuenta de cobro, descripción de ≥ 30 caracteres, **web `https://` pública que cargue en 5 s**, correo de soporte verificado. La política de uso permite **software y SaaS**. **No exigen ni favorecen nada especial para el código abierto**: no he encontrado ninguna regla sobre ello. Sí **prohíben** los «descargadores de contenido de terceros (YouTube, Instagram…)» y los servicios dirigidos a menores, lo que cuadra con haber dejado fuera las descargas de vídeo. Polar exige responder al soporte en 48 horas, mantiene un límite de contracargos del 0,4 % y no admite pruebas con tarjetas reales (usar el sandbox o un código de descuento del 100 %).

### Pasos exactos

**A. Ensayo en el sandbox (antes de tocar el real)**
1. Entra en [sandbox.polar.sh](https://sandbox.polar.sh/start), crea un usuario y una organización (distintos de los reales).
2. **Settings → Payments**: «Default payment currency» = **EUR**; «Default tax behavior» = **Inclusive**.
3. **Catalog → Benefits → Create Benefit**: tipo **License Keys**; descripción «Licencia de Navaja»; prefijo `NAVAJA`; **Limit Activations** activado con valor **3**; activa «Enable user to deactivate instances via Polar»; **Expires** desactivado; **Limit Usage** desactivado; visibilidad pública. Crear.
4. **Catalog → Products → Create Product**: nombre «Navaja»; descripción (qué se vende: el instalador firmado con actualizaciones, licencia, hasta 3 PC; el código es AGPL); **One-time purchase**; precio **Fixed price = 4,99 EUR**; en Benefits añade el de licencia. Crear.
5. Crea un **Checkout Link** (menú de enlaces de pago) con ese producto; ponle una URL de éxito (`https://<dominio>/gracias`). Copia la URL: es `brand.STORE_URL`.
6. Compra con la tarjeta `4242 4242 4242 4242` usando el correo de un miembro de tu organización. Comprueba que el total es **4,99 €** y el IVA sale desglosado dentro.
7. Copia la clave desde el correo o el **Customer Portal**. Arranca la app con `NAVAJA_POLAR_API=https://sandbox-api.polar.sh`, `NAVAJA_POLAR_ORG=<id sandbox>` y `NAVAJA_POLAR_BENEFIT=<id sandbox>`. Activa en 3 equipos o en 3 etiquetas distintas; **la cuarta debe fallar**; libera una desde el portal y repite.

**B. Organización real**
1. Regístrate en [polar.sh](https://polar.sh) y crea la organización «Navaja». Apunta la fecha de creación (decide la comisión).
2. Repite los pasos 2-5 de arriba en producción.
3. **Finance → Account** — la lista de requisitos:
   1. Producto y enlace de pago con beneficio (ya está).
   2. **Verificación de identidad** (Stripe Identity; solo el propietario).
   3. **Cuenta de cobro**: «Create payout account», país **España**, cuenta personal, y tu IBAN español en euros a tu nombre.
   4. Descripción (≥ 30 caracteres) y la web (HTTPS, pública; si usas Vercel/Cloudflare permite el agente `Polar/1.0 (+https://polar.sh)` si ves un 403).
   5. Correo de soporte y verificarlo con el código que te llega (mejor `@navajaapp.com`).
   6. Redes sociales (opcional; acelera la revisión).
4. **Submit for review.** Si sale «Approved!», ya puedes cobrar. Si no, «Submit an appeal».
5. **Pruebas reales:** crea un código de descuento del 100 % y compra con él; no uses tu tarjeta.
6. Copia los dos datos y ponlos en `navaja/brand.py` (los de producción, **no** los del sandbox):
   - `POLAR_ORG_ID`: **Settings → Identifiers → Organization ID** (o `polar organizations list` en la CLI).
   - `POLAR_BENEFIT_ID`: id del beneficio de licencia (Catalog → Benefits → abre el beneficio; el id sale en la URL, o `polar benefits list`). Con esto la app solo acepta claves de ese beneficio.
   - `STORE_URL`: la URL del enlace de pago real.
7. Cuando retires fondos (mínimo 13 $, tras 7 días de retención): **Finance → Payouts → Withdraw → Generate invoice**: nombre y dirección fiscales, tu **NIF** en «Additional billing information» y en «Notes»: *«Operación no sujeta a IVA por reglas de localización (art. 69.Uno.1.º LIVA)»*. **No se puede editar después**: revísalo con el gestor antes de la primera.
8. Guarda cada factura inversa y el export de **Finance → Income**.

---

## 6. Qué cambia en los demás documentos del repositorio

No los he tocado. Para cuando los edites:
- `docs/PRECIO.md`: la fila de Polar (≈ 3,56 €, «4 % + 0,40 $») → ≈ 3,35 € con Starter. Falta la línea «tarjetas no estadounidenses +1,5 %» y el mínimo de retirada.
- `docs/LANZAMIENTO.md`: «navaja.app» no está libre (ver punto 2); el SignPath exige «versión ya publicada», no solo repositorio público; añadir el dato «Artifact Signing no admite particulares de España».
- `docs/PLAN.md`: la nota de «Microsoft Store 15 %» sigue sin confirmar.

## 7. Qué no he podido comprobar

- Las bases oficiales de marcas (TMview, EUIPO, OEPM, USPTO): bloqueadas o no automatizables.
- El tiempo de aprobación de SignPath y si admite vender el instalador.
- Si Certum permite firmar software de pago y su validez exacta.
- El tarifario oficial del IAE, las cuotas oficiales de la Seguridad Social y la sentencia del Supremo sobre habitualidad.
- El texto de los artículos de la Ley del IVA (los cito de memoria).
- Precios de dominios en el registrador de Vercel (error 403).
- Si la Microsoft Store admite activar una app MSIX con una clave de un tercero y su comisión real.
