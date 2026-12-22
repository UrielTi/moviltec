# Ideas de referencia para Moviltec

Fuente analizada: la página pública de oferta gratuita de un software comercial para talleres
(refreshtaller.com/gratis, más sus páginas de precios y términos), leída el 22-12-2026.
Solo se tomaron **ideas de negocio**. No se copió su marca, sus textos ni su diseño.
Ese producto está pensado para República Dominicana; lo legal y tributario de allá no aplica
en Colombia.

## Lo que comunica ese tipo de software y nos sirve

| Idea | Cómo la tomamos en Moviltec |
|---|---|
| "Recibir cada equipo con recibo" | Ingreso guiado con número de orden por dispositivo (`A-0001`), firma y aceptación de condiciones. |
| "Avisar al cliente por WhatsApp con un toque, con el mensaje escrito" | Plantillas listas (recibido, demora, listo, entregado, venta) que abren WhatsApp o el correo con el texto ya escrito. El técnico solo toca *Enviar*. |
| Estados del equipo (recibido, en espera, listo, entregado/cobrado, anulado) | Estados propios: recibido, en diagnóstico, esperando repuesto, en reparación, demorado (con motivo), listo, entregado y no reparable. |
| Alertas de equipos "olvidados" | Aviso de equipos listos que no se recogen después de N días (configurable) y de equipos que pasaron la fecha estimada. |
| IMEI en el recibo de celulares | IMEI/serie obligatorio sugerido en el ingreso; se busca por IMEI. |
| Firma del cliente en el celular | Panel de firma en el mismo teléfono del técnico, guardada como imagen de la orden. |
| Fotos del equipo | Fotos opcionales al recibir, en cada actualización y al vender un equipo. |
| Garantías | Garantía configurable (días y condiciones) que sale en los mensajes. |
| Modo sin conexión y app de Windows | Cada celular trabaja sin conexión y sincroniza con el PC al volver a la red del taller. |
| El cliente pregunta "¿cómo va mi equipo?" | Mensaje de actualización con descripción breve y fotos compartidas desde el sistema. |

## Lo que esa página **no** trae y Moviltec sí agrega

- Patrón de desbloqueo (dibujador 3×3), PIN o contraseña, **cifrados** con el PIN del taller.
- Lista de chequeo del estado al recibir: pantalla, golpes, humedad, si enciende, accesorios,
  SIM y memoria, cuenta iCloud o Google activa.
- Tipos de ingreso: reparación, solo diagnóstico, garantía de una reparación anterior,
  equipo mojado y equipo que no enciende (con condiciones especiales en el comprobante).
- Abono y saldo, y monto invertido opcional (para ver la ganancia).

## Lo que entra a un taller (casos a cubrir)

1. **Equipo que no enciende**: no se pueden probar las funciones al recibir. Se marca
   "No enciende" y el comprobante dice que el estado de cámaras, pantalla táctil, etc. no se
   pudo verificar.
2. **Equipo mojado**: el daño por líquido avanza; no hay garantía sobre fallas que aparezcan
   después y puede quedar inservible durante el proceso. Se debe avisar al recibir.
3. **Solo diagnóstico**: se cobra o no la revisión; el valor se puede descontar si el cliente
   aprueba la reparación. Se registra el diagnóstico y el presupuesto.
4. **Garantía de una reparación anterior**: se enlaza con la orden original (número de orden)
   y se verifica que esté dentro del plazo y que los sellos no estén rotos.
5. **Equipo que no se recoge**: aviso a los N días de estar listo; las condiciones dicen qué
   pasa después (cobro de bodegaje o disposición del equipo, según la política del taller).
6. **Cuenta iCloud/Google activa**: sin las credenciales algunos trabajos no se pueden probar o
   el equipo queda bloqueado al restaurarlo. Se pregunta y se anota.
7. **Esperando repuesto**: con fecha estimada nueva y aviso de demora al cliente.
8. **No reparable**: se devuelve el equipo; se cobra solo el diagnóstico si aplica.
9. **Equipos vendidos** (usados o nuevos): IMEI, fotos de cómo se entregan, garantía y datos del
   comprador.
10. **Accesorios que deja el cliente** (cargador, estuche, SIM, memoria): se anotan para
    devolverlos.

## Tono hacia el cliente

Tuteo cordial y directo, frases cortas, sin tecnicismos. Siempre con: número de orden, equipo,
estado, tiempo estimado, valor y saldo, garantía y datos de contacto del taller.

## Legal en Colombia (para la siguiente versión)

- Autorización de tratamiento de datos personales (Ley 1581 de 2012): se incluye una casilla en
  las condiciones del ingreso.
- Garantía legal y deber de información (Ley 1480 de 2011, Estatuto del Consumidor):
  la garantía del taller debe quedar escrita y el cliente debe recibirla.
- Facturación electrónica DIAN: fuera del alcance de esta versión.
