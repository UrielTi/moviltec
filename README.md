# Moviltec

Sistema para un taller de reparación de celulares. El **PC** guarda la base de datos principal y
sirve la app por la red Wi-Fi del taller, sin internet. Los **celulares** usan una app web
instalable (PWA) que trabaja sin conexión y se sincroniza sola cuando vuelve a ver el PC.

## Cómo usarlo

1. En el PC (Windows 11, Python 3.12, Git para Windows) haz doble clic en **`iniciar.bat`**.
   La primera vez crea el entorno `.venv` e instala `segno` (para los QR). Luego abre el panel
   en `http://127.0.0.1:8780/admin`.
2. En cada celular, **una sola vez**: conéctalo al mismo Wi-Fi, escanea el QR pequeño
   ("Certificado del taller") e instala el certificado siguiendo los pasos de la página.
3. Escanea el QR grande y toca **Emparejar**. En iPhone: *Compartir → Agregar a inicio*, abre
   Moviltec desde el ícono y escribe el código de 6 dígitos.
4. En **Ajustes**, llena los datos del taller y crea el **PIN de seguridad** (cifra las claves de
   los equipos).
5. Reserva la IP del PC en el router para que no cambie. Ver la arquitectura.

Pruebas: **`probar.bat`**, o `python -m unittest discover tests` y `node --test tests/js/`.
Prueba sin conexión (con el servidor encendido): `node herramientas/probar-sin-conexion.mjs`.

## Instalar en otro PC

En PowerShell (necesita Git y Python 3.12; si faltan: `winget install --id Git.Git -e; winget install --id Python.Python.3.12 -e`):

```powershell
cd ~/Documents
git clone https://github.com/UrielTi/moviltec.git Moviltec
cd Moviltec
./iniciar.bat
```

No pide iniciar sesión: el repositorio es público. Los datos del taller (`datos/`) nunca se suben.

## Conexión a distancia (Tailscale)

Para registrar y ver los equipos lejos del taller (con datos móviles u otro Wi-Fi), sin abrir nada a internet:

1. Instala **Tailscale** en el PC del taller (`tailscale.com/download`) y entra con una cuenta del taller.
2. Instala la app **Tailscale** en cada celular y entra con la **misma cuenta**.
3. En `login.tailscale.com/admin/dns` activa **MagicDNS** y **HTTPS Certificates**.
4. En el panel del PC, tarjeta **Conexión a distancia**, toca **Revisar de nuevo** hasta que diga **Activa**.

Los celulares ya emparejados no necesitan nada más: cuando no ven el Wi-Fi del taller, sincronizan por
la dirección de Tailscale (`https://nombre-del-pc.xxxx.ts.net:8781`) con el certificado público que
entrega Tailscale. El PC debe estar prendido y con Moviltec abierto. En la barra de arriba sale
**«Al día · a distancia»**.

## Actualizaciones

El panel del PC revisa GitHub al abrirse. Si hay una versión nueva muestra **«Hay una versión nueva»**
con el botón **Actualizar ahora**: baja la versión publicada, cambia solo los archivos del programa
(nunca `datos/`), y Moviltec se cierra unos segundos y vuelve solo. Los celulares toman la app nueva
del PC la próxima vez que se conectan.

Para publicar una versión: subir `VERSION` en `servidor/moviltec.py` **y** en `web/sw.js`, correr
`probar.bat`, hacer commit, crear la etiqueta `vX.Y.Z` y subirla (`git push origin vX.Y.Z`). El botón «Actualizar
ahora» del PC encuentra la etiqueta aunque no tenga *release*; el *release* es opcional y sirve para
mostrar las novedades en el panel.

## Qué incluye

- **Ingreso por pasos** (cliente → equipo → estado → desbloqueo → falla y valor → firma):
  - tipo de ingreso: reparación, solo diagnóstico o garantía (con la orden anterior);
  - cliente con WhatsApp y/o correo (opcionales: a veces deja su único celular) y otro contacto; reconoce a un cliente que ya vino antes;
  - marca, modelo, color, IMEI/serie, accesorios, SIM y memoria;
  - lista de chequeo al recibir: si enciende, pantalla, táctil, golpes, tapa, humedad, cámaras,
    carga, botones, señal y cuenta iCloud/Google; fotos opcionales;
  - desbloqueo por PIN, contraseña o **patrón 3×3** con dibujador táctil, **cifrado** con el PIN
    del taller;
  - falla, diagnóstico, repuestos, tiempo estimado (con atajos), valor, abono, invertido
    (opcional) y garantía;
  - condiciones con cláusulas automáticas (equipo mojado, no enciende, solo diagnóstico, cuenta
    bloqueada), aceptación con datos personales (Ley 1581) y **firma** con el dedo.
- **Estados**: recibido, en diagnóstico, esperando repuesto, en reparación, demorado (con motivo
  y nueva fecha), listo, entregado y no reparable. Cada cambio queda en el historial.
- **Novedades** para el cliente, con texto y fotos.
- **Mensajes** por WhatsApp (personal o Business), por correo o con "Compartir con fotos". Hay
  plantillas para recibido, novedad, va a tardar más, listo, entregado y no reparable. Ver
  [docs/whatsapp-y-correo.md](docs/whatsapp-y-correo.md).
  El mensaje de **equipo recibido** no da garantía: dice qué deja el cliente (SIM, memoria,
  accesorios), cómo se revisó el equipo, qué se le va a hacer y de qué no responde el taller si
  llegó mojado, golpeado o sin encender. La garantía sale en los mensajes de listo y entregado.
  Todas las ventanas que salen desde abajo tienen una **X** para cerrarlas sin enviar nada.
- **Repuestos** (menú propio y dentro de cada orden): qué se compró o pidió, cuánto costó, dónde,
  a quién, si se pagó de una o quedó **apartado** (con fecha de pago, por defecto el último día
  del mes) y fotos de evidencia. El técnico que sale a comprarlo lo registra desde la calle por
  Tailscale y les llega a los del taller. Muestra lo pendiente por pagar (con aviso un día antes),
  lo invertido frente a lo cobrado por día, semana, mes, trimestre y año, con gráfica y
  porcentaje de ganancia, y la ganancia de cada orden descontando sus repuestos.
- **Avisos**: repuestos apartados por pagar, equipos que pasaron la fecha estimada, demorados y
  listos que no se recogen.
- **Catálogo de celulares para vender** (menú Ventas): cada equipo con fotos (y foto principal), su ficha
  completa (marca, modelo, color, almacenamiento, RAM, procesador, sistema operativo, red, IMEI), cómo está
  (pantalla original o genérica, batería con salud, ciclos y si es original, estética, lo que se probó y lo que
  incluye) y su historia (cómo llegó, cuándo, qué daño tenía y qué se le hizo). Lleva costo de compra y del
  arreglo, precio, ganancia y garantía (3 meses por defecto). Se filtra por estado, marca y precio, se ofrece
  por WhatsApp o «Compartir con fotos», y al venderlo la venta guarda la ficha, el comprador, la fecha, quién
  vendió y la garantía.
- **Celulares vendidos**: modelo, IMEI, estado, fotos de entrega, garantía (días y condiciones),
  precio, costo opcional, comprador y mensaje de venta. Muestra el total y la ganancia del mes.
- **Abonos**, saldo y ganancia por orden.
- **Técnico de cada arreglo**: queda quien lo pone en reparación o lo deja listo, y se puede cambiar.
- **Métricas** con pestañas, iguales en el celular, la laptop y el PC:
  - *Cierre del día*: lo que ingresó, se arregló, se entregó y se vendió; la plata del día (por forma
    de pago, menos lo gastado en repuestos), quién hizo qué y lo pendiente. Se puede ver cualquier día anterior;
  - *Técnicos*: celulares conectados (ahora, en el Wi-Fi o a distancia) con lo último que hizo cada
    uno, y por técnico: ingresos, arreglos, entregas, cobrado, ventas, plata que hizo entrar y ganancia;
  - *Actividad*: registro de todo lo que se hizo, por fechas y por quién.
- **Historial por fechas**: en Inicio, Entregados y Todos se filtran por días y por técnico.
- **Datos del taller** configurables: nombre, teléfonos, dirección, horario, garantía, condiciones
  y días para los avisos.
- **Panel del PC**: QR y código para emparejar, celulares emparejados (con opción de
  desconectarlos), totales y registro de cada sincronización.

Diseño negro y naranja, botones de 52 px o más, barra inferior y acciones al alcance del pulgar,
zonas seguras (`env(safe-area-inset-*)`) para el notch y la Dynamic Island.

Documentos:
- [docs/arquitectura.md](docs/arquitectura.md): PWA, HTTPS local, emparejamiento, sincronización y cifrado.
- [docs/referencia-negocio.md](docs/referencia-negocio.md): ideas tomadas del análisis de la página de referencia y casos del taller.
- [docs/whatsapp-y-correo.md](docs/whatsapp-y-correo.md): esquemas por plataforma y límites.

## Estructura

```
servidor/moviltec.py   servidor HTTP/HTTPS, API y panel
servidor/datos.py      SQLite, reglas de sincronización y validación
servidor/certs.py      CA local restringida y certificado del servidor (openssl)
web/                   PWA (index.html, app.css, sw.js, manifest, js/)
web/js/sync-core.js    reglas de sincronización del celular (se prueban en Node)
web/js/mensajes.js     plantillas y enlaces de WhatsApp/correo (se prueban en Node)
tests/                 pruebas de Python (servidor) y de Node (tests/js)
herramientas/          íconos y prueba sin conexión con Edge sin ventana
datos/                 (no se sube a git) base de datos, fotos y certificados
```

## Verificación hecha (22-12-2026)

- 24 pruebas de Python (emparejamiento, sincronización en dos direcciones, conflictos, empates,
  reenvíos sin duplicar, borrados, reloj adelantado, páginas de 500, validación, fotos, HTTPS con
  la CA, rutas protegidas y vistas SQL) y 25 de Node (reglas del celular, todas las plantillas con
  todos los datos, enlaces de WhatsApp y correo, teléfonos de Colombia, avisos y patrón). Todas pasan.
- En el navegador, a **393×852** (iPhone 14 Pro) y **412×915** (Galaxy A52):
  1. Se emparejó un "celular" con el código del QR.
  2. Con el **servidor apagado**, se hizo un ingreso completo (patrón dibujado, firma, PIN). Quedó
     "Sin PC · 5 por subir" y el patrón se guardó cifrado.
  3. Al encender el PC, el celular se sincronizó solo: 1 orden, 1 evento, 1 foto (la firma) y los
     ajustes, **sin duplicados**, aunque se forzaron más sincronizaciones.
  4. Un segundo dispositivo recibió la orden, la marcó "Listo" y el primero recibió el cambio.
  5. El patrón se descifró con el PIN en el otro dispositivo.
  6. Se revisaron los mensajes recibido, listo, demora y venta, los enlaces de WhatsApp y Business
     y el correo.
  7. Funcionaron el aviso de equipo atrasado y la venta con su mensaje.
- El service worker se probó aparte, con Edge sin ventana: la app abre con la red cortada.
  El navegador integrado de Claude no permite service workers.

**No se probó en teléfonos reales.** Falta probar en un iPhone y en un A52 reales: instalar el
certificado, abrir los enlaces `intent://` y `whatsapp://`, compartir con fotos y la cámara.

## Para la siguiente versión

1. **Probar en teléfonos reales** (iPhone 14 Pro o posterior y Galaxy A52) y ajustar lo que salga.
2. **IP fija o nombre local**: asistente para reservar la IP. Si el PC cambia de IP, el celular la
   ve como otro sitio y no encuentra sus datos. Probar `moviltec.local` (mDNS), aunque Android lo
   soporta a medias.
3. Estado **"esperando aprobación"** (presupuesto enviado y el cliente decide) y cobro de
   diagnóstico descontable.
4. **Plantillas editables** desde Ajustes y mensaje automático de seguimiento a los N días de
   entregado (garantía o reseña).
5. **Comprobante imprimible o PDF** con QR de la orden, y etiqueta para el equipo.
6. **Consulta del estado por el cliente** con un enlace o QR (necesita publicar algo en internet;
   hoy todo es local).
7. **Usuarios y permisos** por técnico (hoy cualquier celular emparejado puede todo) y registro de
   quién cambió cada campo.
8. **Copias de seguridad automáticas** de `datos/` (por ejemplo a una USB o a OneDrive) y
   exportación a Excel.
9. **Fusión por campo** en los conflictos (hoy gana la edición completa más nueva; el historial
   de eventos no se pierde).
10. **Limpieza de fotos** viejas en los celulares para liberar espacio (en el PC se conservan).
11. **Inventario de repuestos** vinculado a las órdenes, que se puede conectar con la app
    Inventario más adelante.
12. **Facturación electrónica DIAN**, si el taller la necesita.
13. Empaquetar el servidor como servicio de Windows que arranque con el PC.
