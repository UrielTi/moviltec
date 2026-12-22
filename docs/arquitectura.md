# Arquitectura de Moviltec

```
            Wi-Fi del taller (sin internet)
 ┌──────────────┐  HTTPS :8781  ┌───────────────────────────────┐
 │ Celular A    │◄─────────────►│ PC del taller                 │
 │ PWA          │   /api/sync   │  servidor/moviltec.py         │
 │ IndexedDB    │   /api/fotos  │  SQLite datos/moviltec.db     │
 │ Service wkr. │               │  Fotos  datos/fotos/          │
 └──────────────┘               │  Panel  http://127.0.0.1:8780 │
 ┌──────────────┐               │  CA local datos/certs/        │
 │ Celular B    │◄─────────────►│                               │
 └──────────────┘               └───────────────────────────────┘
```

## Por qué una PWA

- Un solo código para iPhone y Android, sin tiendas de apps ni cuentas de desarrollador.
- El **service worker** guarda la app en el teléfono: abre aunque el PC esté apagado
  (probado con `herramientas/probar-sin-conexion.mjs`).
- **IndexedDB** guarda todos los registros y fotos del día en el celular.
- Se instala en la pantalla de inicio y se ve como una app (pantalla completa, ícono propio).

La alternativa sería una app nativa (Capacitor, Flutter o Kotlin/Swift). Daría acceso directo a
WhatsApp Business en iOS y sincronización en segundo plano, pero exige publicar en las tiendas o
firmar cada instalación. Para el uso del taller, la PWA cubre lo necesario. Ver los límites abajo.

## HTTPS en la red local

El service worker, la cámara, el cifrado (WebCrypto) y compartir archivos solo funcionan en
**HTTPS** (o en `localhost`). Sin dominio público, el PC crea al iniciar:

1. una **CA local** (una sola vez, válida 10 años) **restringida** con *nameConstraints* a IP
   privadas (10/8, 172.16/12, 192.168/16, 127/8) y al nombre `moviltec.local`. Si alguien robara la
   llave, no le serviría para suplantar sitios de internet;
2. un **certificado del servidor** para la IP actual del PC (800 días, el máximo que acepta iOS
   es 825). Si cambia la IP, se rehace solo con la misma CA y los celulares no reinstalan nada.

Usa `openssl`, que viene con Git para Windows. Cada celular instala la CA una vez, siguiendo los
pasos de `/instalar`.

**Importante:** la app del celular queda ligada al **origen** `https://IP:8781`. Si el PC cambia de
IP, el navegador lo ve como otro sitio y no encuentra los datos guardados. Hay que **reservar la
IP del PC en el router** (DHCP estático). Ver la lista de pendientes.

## Emparejamiento

1. El panel del PC muestra un QR con `https://IP:8781/?emparejar=CÓDIGO`. El código es de 6
   dígitos, de un solo uso y vence en 10 a 15 minutos.
2. El celular manda el código a `POST /api/emparejar` y recibe:
   - `dispositivo.id`, un identificador aleatorio;
   - `dispositivo.letra` (A, B, C…), que es el prefijo de sus números de orden y de sus ids;
   - `token`, de 256 bits. El servidor guarda solo su hash SHA-256.
3. Cada petición lleva `Authorization: Bearer <token>`. El panel puede **desconectar** un
   dispositivo (por ejemplo, un celular perdido).
4. En iPhone, la app instalada en la pantalla de inicio no comparte almacenamiento con Safari.
   Por eso también se puede escribir el código a mano dentro de la app.
5. El navegador del PC se empareja solo (`/api/emparejar-local`, aceptado únicamente desde
   127.0.0.1).

## Sincronización

Cada registro (orden, novedad/evento, foto, venta y ajustes del taller) tiene:

| Campo | Significado |
|---|---|
| `id` | Único global. Lo genera el dispositivo: `letra + tiempo base36 + 10 caracteres aleatorios`. Dos celulares sin conexión nunca chocan. |
| `actualizado` | Milisegundos de la última edición, con el reloj **corregido por el desfase con el PC** (medido en cada sincronización). |
| `por` | Id del dispositivo que editó. El servidor lo toma del token, no del cliente. |
| `borrado` | Borrado lógico, para que el borrado también se sincronice. |
| `seq` | Lo asigna el PC: un contador creciente por cada cambio aceptado. |
| `_sucio` | Solo en el celular: hay cambios sin subir. |

Una sincronización (`POST /api/sync`) hace las dos direcciones a la vez:

1. El celular sube primero las **fotos** pendientes (`PUT /api/fotos/<id>`, idempotente).
2. Manda `{desde: último seq, cambios: [registros sucios]}`.
3. El PC aplica cada cambio solo si **gana**: `(actualizado, por)` mayor que lo guardado. Un
   empate se decide por el id del dispositivo, igual en todos lados. Reenviar el mismo cambio
   da `ignorado`, así que **no se duplica nada** aunque se corte la conexión a mitad.
4. Un reloj adelantado se limita a "ahora + 5 min", para que no gane para siempre.
5. El PC responde con todos los registros con `seq > desde` (de a 500, con `mas: true` si quedan)
   y su hora.
6. El celular marca como subido solo lo que **no editó mientras tanto** y aplica lo que llega:
   - si su copia no tiene cambios pendientes, toma la del PC (el PC es la copia principal);
   - si tiene cambios pendientes, la conserva salvo que la del PC sea más nueva.
7. Guarda `desde = hasta` y repite hasta quedar al día.

Se sincroniza al abrir la app, al volver a ella, al recuperar la red, 1,5 s después de cada
guardado y cada 20 s mientras está abierta. El panel del PC registra cada sincronización que
trajo cambios ("Celular A subió 5 ingresos/órdenes nuevos…").

Los cambios de estado y las novedades son **eventos aparte** (solo se agregan, nunca se
sobrescriben). Así, si dos técnicos cambian la misma orden sin conexión, la orden queda con la
última edición, pero el historial guarda las dos.

## Claves de desbloqueo

- Se cifran en el celular con **AES-GCM 256**. La llave se deriva del **PIN de seguridad del
  taller** con PBKDF2-SHA256 (210 000 iteraciones) y una sal aleatoria.
- En la base del PC y en los celulares solo queda `{iv, ct, sal}`. El servidor **rechaza** una
  orden que traiga la clave en claro.
- Para ver la clave se pide el PIN, y se oculta a los 60 s. Al entregar el equipo, la app ofrece
  borrarla.
- Límite: un PIN corto se puede adivinar probando combinaciones si alguien copia la base. Usa 6
  dígitos o más y borra las claves de los equipos entregados.

## Base de datos del PC

`datos/moviltec.db` (SQLite, modo WAL):

- `registros(tabla, id, datos JSON, actualizado, por, borrado, seq)`: todo lo sincronizado;
- `dispositivos`, `codigos`, `sync_log` y `archivos` (las fotos y firmas están en `datos/fotos/<id>`);
- vistas `v_ordenes` y `v_ventas` con las columnas principales, para reportes o Excel.

Para la **copia de seguridad**, copia la carpeta `datos/` con el servidor apagado.
