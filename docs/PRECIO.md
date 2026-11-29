# Precio y tienda

Criterio de Miguel Ángel (29-11-2026): el cliente paga **como mucho 5 €, IVA incluido**. Propuesta: **4,99 € de pago
único**, sin suscripción. Nada de esto está activado en ninguna tienda: son cuentas para decidir.

## Qué incluye

- La versión 1 para siempre, con todas sus actualizaciones (1.x).
- Hasta 3 ordenadores propios por licencia.
- Todas las funciones, también el acceso desde el móvil. Sin licencia la app funciona igual y solo enseña un
  recordatorio discreto (modelo Sublime Text): a 4,99 € lo que se vende es apoyar y quitar el recordatorio, no
  desbloquear funciones.
- Devolución en 14 días.

Por qué pago único y no suscripción: es un conversor que se usa unas cuantas veces al mes. A ese uso, una cuota
mensual espanta, y 4,99 € una vez se paga sin pensarlo («precio de impulso»). Una suscripción solo tendría sentido si
algún día hubiera un servicio con coste mensual propio, y no lo hay: todo corre en el PC del usuario.

## Cuánto queda de cada venta

Cliente en España (IVA 21 %): de 4,99 €, 0,87 € son IVA (lo liquida la tienda) y quedan 4,12 €. Las comisiones se
calculan sobre el total con IVA. Cambio supuesto: 1 $ ≈ 0,90 €. Son estimaciones: las tarifas exactas se comprueban
en la web de cada tienda antes de abrir la cuenta.

| Tienda | Comisión publicada | Comisión por venta | Te quedan | Del precio | Notas |
|---|---|---|---|---|---|
| **Polar** | 5 % + 0,50 $, + 1,5 % con tarjeta de fuera de EE. UU. (cuenta nueva) | ≈ 0,78 € | **≈ 3,35 €** | 67 % | Comerciante registrado, claves de licencia incluidas, precio con IVA incluido, pagos a cuenta española. La recomendada. Sus planes de pago bajan la comisión a 4 % + 0,40 $ cuando haya volumen. |
| Paddle | 5 % + 0,50 $ | ≈ 0,70 € | ≈ 3,42 € | 69 % | Para productos de menos de 10 $ piden hablar con ellos antes. |
| Microsoft Store | 15 % (apps no juegos, con su cobro) | ≈ 0,62 € | ≈ 3,50 € | 70 % | Por confirmar en su contrato. Ventaja: Microsoft firma el paquete (sin certificado propio) y te encuentran en la tienda. Exige empaquetar en MSIX. |
| Stripe Managed Payments | 1,5 % (promoción hasta el 1-12-2027) + tarjeta | ≈ 0,40 € | ≈ 3,72 € | 75 % | La más barata, pero hoy no genera claves de licencia: habría que montar un servidor propio para emitirlas. |
| Gumroad | 10 % + 0,50 $ + procesamiento | ≈ 1,36 € | ≈ 2,76 € | 55 % | Cara a este precio; pago mínimo de 100 $. |
| ~~Lemon Squeezy~~ | — | — | — | — | Cerró las altas el 16-11-2026 y deja de cobrar el 31-03-2027. Descartada. |

A 4,99 €, la parte fija de la comisión (0,40-0,50 $) se lleva casi un 10 % del precio: por debajo de 4 € dejaría de
compensar. Con Polar: 100 ventas ≈ 335 €, 1.000 ventas ≈ 3.350 €. A 19 €, cada venta dejaba ≈ 14,40 €: hacen falta
unas 4 ventas a 4,99 € para igualar una a 19 €. El precio bajo funciona si convierte muchas más descargas en compras.

## Gastos que pesan más con un precio bajo

- **Firma de código.** Un certificado de pago cuesta cientos de euros al año, que a 3,35 € la venta son unas cien
  ventas solo para cubrirlo. Con este precio conviene SignPath (gratis para código abierto) o la Microsoft Store, que
  firma ella. Ver `docs/LANZAMIENTO.md`.
- **Dominio.** Unos 10-20 € al año. La web estática se puede alojar gratis (Vercel, Netlify, GitHub Pages).
- **Soporte.** Con miles de clientes a 4,99 €, responder correos cuesta más que la venta: la guía del móvil y las
  preguntas frecuentes de la web tienen que resolver casi todo.

## Recomendación

Polar a 4,99 € con precio IVA incluido (Settings → Payments → Inclusive, en EUR; comprobado en docs/DECISIONES.md), de modo que el cliente pague lo mismo en toda la UE, sea cual sea el IVA de su
país. Hay que comprobar que la tienda permite fijar el precio con impuestos incluidos; si solo los suma encima, el
cliente húngaro (27 %) pagaría más de 5 €. Valorar la Microsoft Store como segundo canal más adelante.
La app ya está preparada para Polar (`navaja/license.py`): basta con poner el número de organización en
`brand.POLAR_ORG_ID`.

Fuentes de las tarifas (consultadas el 29-11-2026): tarifas de Polar (polar.sh/resources/pricing), de Paddle
(paddle.com/pricing y su documentación sobre importes mínimos), de Lemon Squeezy (docs.lemonsqueezy.com/help/getting-started/fees)
y el anuncio de su cierre, guías de comisiones de Gumroad de 2026, y el reparto de la Microsoft Store según la
prensa (sin confirmar en su contrato).
