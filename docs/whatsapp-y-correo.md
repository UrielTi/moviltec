# Mensajes por WhatsApp y correo

Moviltec no envía mensajes por su cuenta: arma el texto completo y abre WhatsApp o el correo
con todo ya escrito. El técnico revisa y toca **Enviar**. No hace falta la API de WhatsApp
Business, ni internet en el PC, ni pagar por mensaje.

## Qué lleva cada mensaje

Todas las plantillas (recibido, novedad, va a tardar más, listo, entregado y no reparable)
incluyen:

- datos del taller: nombre, dirección, teléfono, WhatsApp y horario (se cambian en Ajustes);
- datos del cliente y de la orden: nombre, WhatsApp, número de orden, equipo e IMEI;
- falla y diagnóstico;
- estado (con el motivo si está demorado);
- tiempo estimado;
- valor, abono y saldo;
- garantía: los días y las condiciones. En "entregado" también dice hasta qué fecha va.

El mensaje de **venta** lleva el equipo, el IMEI, el precio, la garantía (días, fecha de fin y
condiciones) y los datos del comprador y del taller.

El texto se puede editar antes de enviarlo. Cada envío queda anotado en el historial de la orden.

## Esquemas que usa la app y sus límites

| Botón | Android (Chrome / Samsung Internet) | iPhone (Safari / app instalada) |
|---|---|---|
| **WhatsApp** | `intent://send/?phone=57…&text=…#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=https://wa.me/…;end` | `whatsapp://send?phone=57…&text=…` |
| **Business** | El mismo `intent://` con `package=com.whatsapp.w4b` | `https://wa.me/57…?text=…` |
| **Compartir con fotos** | Menú de compartir de Android (Web Share API con archivos) | Hoja de compartir de iOS (Web Share API con archivos) |
| **Correo** | `mailto:correo?subject=…&body=…` | `mailto:` igual |
| PC (Windows) | `https://wa.me/…` abre WhatsApp Desktop o WhatsApp Web | — |

### Android

- El enlace `intent://` con el **paquete** elige la app exacta: `com.whatsapp` es la personal y
  `com.whatsapp.w4b` es Business. Funciona en Chrome y en Samsung Internet.
- Si esa app no está instalada, el navegador abre la dirección de respaldo `wa.me`, que lleva a la
  app que sí esté o a la Play Store.
- Firefox para Android maneja `intent://` de forma limitada. Recomendamos Chrome o Samsung Internet.
- El último botón que usaste queda resaltado como preferido.

### iPhone

- iOS **no permite elegir** entre WhatsApp y WhatsApp Business con un enlace. `whatsapp://`
  y `wa.me` los abre la app que iOS tenga asociada, casi siempre WhatsApp Messenger cuando están
  instaladas las dos. WhatsApp no documenta un esquema propio para Business en iOS.
- Para mandar el mensaje **desde Business con seguridad**, usa **Compartir**: la hoja de iOS
  muestra las dos apps y tú eliges. En ese caso escoges el chat a mano, porque compartir no
  abre el chat del número.

## Fotos

Ni `wa.me` ni `whatsapp://` ni `mailto:` aceptan archivos adjuntos: solo texto. Por eso:

1. **Compartir con fotos** usa `navigator.share({ files, text })` (Web Share API nivel 2). Abre
   el menú del sistema con las fotos marcadas, y tú eliges WhatsApp o Business y el chat.
   - En Android, WhatsApp usa el texto como pie de la primera foto.
   - En iPhone, algunas versiones de WhatsApp descartan el texto cuando hay fotos. Por eso la app
     copia el texto al portapapeles antes de compartir: si no aparece, mantén presionado y
     elige *Pegar*.
   - Esta función solo existe en HTTPS (por eso se instala el certificado del taller) y no está
     en el PC con Windows. Allí aparecen solo los botones de enlace.
2. Para el correo, la foto se adjunta a mano o se usa **Compartir** y se elige la app de correo.

## Fuentes consultadas

- Preguntas frecuentes de WhatsApp sobre cómo enlazar desde otras apps (`whatsapp://send`,
  `wa.me`).
- Foros de desarrolladores Android sobre el paquete `com.whatsapp.w4b` y los intents con paquete.
- Documentación de Chrome sobre los intents para Android (`intent://…;package=…;S.browser_fallback_url=…;end`).

**Pendiente:** probar los enlaces en un iPhone y en un Samsung A52 reales antes de dar esta
versión por cerrada (ver README).
