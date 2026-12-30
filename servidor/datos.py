"""Base de datos principal de Moviltec (SQLite) y reglas de sincronización.

Modelo: cada registro sincronizable vive en la tabla `registros` como JSON, con
- `id`: único global, lo genera el dispositivo que lo creó (prefijo de su letra + aleatorio),
- `actualizado`: marca de tiempo (ms) de la última edición, en hora del servidor
  (el cliente corrige su reloj con el desfase que le devuelve el servidor),
- `por`: id del dispositivo que hizo la última edición,
- `seq`: número creciente que asigna el servidor a cada cambio aceptado.

Regla de conflictos: gana la edición más nueva; si empatan en tiempo, gana el id de
dispositivo mayor (orden determinista igual en el PC y en los celulares).
Reenviar el mismo cambio no hace nada (idempotente), así nada se duplica.
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
import threading
import time
from pathlib import Path

from fusion import fusionar

TABLAS = ("ordenes", "eventos", "fotos", "ventas", "config", "repuestos", "catalogo", "deudas")
ESTADOS_CATALOGO = ("arreglando", "disponible", "reservado", "vendido")
MODALIDADES = ("contado", "apartado")
ESTADOS = ("recibido", "diagnostico", "diagnosticado", "esperando_repuesto", "en_reparacion",
           "demorado", "listo", "sin_reclamar", "entregado", "no_reparable", "reingreso", "anulado")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_DATOS = 200_000          # bytes de JSON por registro
FUTURO_MAX_MS = 5 * 60_000   # tolerancia de relojes adelantados
LOTE = 500                   # registros por respuesta de sincronización
CODIGO_VIGENCIA_S = 15 * 60

ESQUEMA = """
CREATE TABLE IF NOT EXISTS registros(
  tabla TEXT NOT NULL, id TEXT NOT NULL, datos TEXT NOT NULL,
  actualizado INTEGER NOT NULL, por TEXT NOT NULL, borrado INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL, PRIMARY KEY(tabla, id));
CREATE INDEX IF NOT EXISTS ix_registros_seq ON registros(seq);
CREATE TABLE IF NOT EXISTS dispositivos(
  id TEXT PRIMARY KEY, letra TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL,
  token_hash TEXT NOT NULL, creado INTEGER NOT NULL, ultimo_sync INTEGER,
  ultima_ip TEXT, revocado INTEGER NOT NULL DEFAULT 0, total_subidos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS codigos(codigo TEXT PRIMARY KEY, expira INTEGER NOT NULL, usado INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sync_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, dispositivo TEXT NOT NULL, fecha INTEGER NOT NULL,
  enviados INTEGER NOT NULL, aplicados INTEGER NOT NULL, descargados INTEGER NOT NULL, detalle TEXT);
CREATE TABLE IF NOT EXISTS archivos(id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes INTEGER NOT NULL, fecha INTEGER NOT NULL);
CREATE VIEW IF NOT EXISTS v_ordenes AS SELECT id,
  json_extract(datos,'$.numero') AS numero, json_extract(datos,'$.estado') AS estado,
  json_extract(datos,'$.cliente.nombre') AS cliente, json_extract(datos,'$.cliente.whatsapp') AS whatsapp,
  json_extract(datos,'$.equipo.marca') AS marca, json_extract(datos,'$.equipo.modelo') AS modelo,
  json_extract(datos,'$.equipo.imei') AS imei, json_extract(datos,'$.monto') AS monto,
  json_extract(datos,'$.abono') AS abono, json_extract(datos,'$.invertido') AS invertido,
  json_extract(datos,'$.recibido_en') AS recibido_en, json_extract(datos,'$.fecha_estimada') AS fecha_estimada,
  actualizado, por FROM registros WHERE tabla='ordenes' AND borrado=0;
CREATE VIEW IF NOT EXISTS v_ventas AS SELECT id,
  json_extract(datos,'$.numero') AS numero, json_extract(datos,'$.modelo') AS modelo,
  json_extract(datos,'$.imei') AS imei, json_extract(datos,'$.precio') AS precio,
  json_extract(datos,'$.costo') AS costo, json_extract(datos,'$.comprador.nombre') AS comprador,
  json_extract(datos,'$.fecha') AS fecha, actualizado, por FROM registros WHERE tabla='ventas' AND borrado=0;
CREATE VIEW IF NOT EXISTS v_catalogo AS SELECT id,
  json_extract(datos,'$.numero') AS numero, json_extract(datos,'$.estado') AS estado,
  json_extract(datos,'$.marca') AS marca, json_extract(datos,'$.modelo') AS modelo,
  json_extract(datos,'$.almacenamiento') AS almacenamiento, json_extract(datos,'$.imei') AS imei,
  json_extract(datos,'$.precio') AS precio, json_extract(datos,'$.costo_compra') AS costo_compra,
  json_extract(datos,'$.costo_arreglo') AS costo_arreglo, json_extract(datos,'$.recibido_en') AS recibido_en,
  json_extract(datos,'$.venta_id') AS venta_id, json_extract(datos,'$.vendido_en') AS vendido_en,
  actualizado, por FROM registros WHERE tabla='catalogo' AND borrado=0;
CREATE VIEW IF NOT EXISTS v_repuestos AS SELECT id,
  json_extract(datos,'$.orden_id') AS orden_id, json_extract(datos,'$.orden_numero') AS orden_numero,
  json_extract(datos,'$.descripcion') AS descripcion, json_extract(datos,'$.costo') AS costo,
  json_extract(datos,'$.proveedor') AS proveedor, json_extract(datos,'$.vendedor') AS vendedor,
  json_extract(datos,'$.modalidad') AS modalidad, json_extract(datos,'$.fecha') AS fecha,
  json_extract(datos,'$.fecha_pago') AS fecha_pago, json_extract(datos,'$.pagado') AS pagado,
  json_extract(datos,'$.pagado_en') AS pagado_en, actualizado, por FROM registros WHERE tabla='repuestos' AND borrado=0;
"""


def ahora_ms() -> int:
    return int(time.time() * 1000)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _diferencias(queda: dict, reemplazado: dict, gana_celular: bool) -> list[dict]:
    """Datos que el reemplazado tenía distintos (sin base no se sabe quién los cambió: se anotan)."""
    out = []
    for k in dict.fromkeys([*reemplazado.keys(), *queda.keys()]):
        if k in reemplazado and not _mismo(queda.get(k), reemplazado.get(k)):
            out.append({"campo": k, "ganador": queda.get(k), "perdido": reemplazado.get(k), "gano_celular": gana_celular})
    return out


def _mismo(a, b) -> bool:
    return json.dumps(a, sort_keys=True, ensure_ascii=False) == json.dumps(b, sort_keys=True, ensure_ascii=False)


def letra_para(n: int) -> str:
    """0->A, 25->Z, 26->AA ..."""
    s = ""
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


class ErrorDatos(ValueError):
    pass


class VersionVieja(ErrorDatos):
    """Un celular manda un registro que otro ya cambió, sin decir qué tenía antes (versión vieja de la
    app o editado antes de actualizarla). No se deja pisar lo del PC."""


def _num(d: dict, campo: str):
    v = d.get(campo)
    if v is None or v == "":
        return
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0:
        raise ErrorDatos(f"'{campo}' debe ser un número mayor o igual a 0")


def validar(tabla: str, datos) -> None:
    """Revisión mínima de lo que llega de los celulares (no confiamos en el cliente)."""
    if not isinstance(datos, dict):
        raise ErrorDatos("los datos deben ser un objeto")
    if len(json.dumps(datos, ensure_ascii=False).encode()) > MAX_DATOS:
        raise ErrorDatos("registro demasiado grande")
    if tabla == "ordenes":
        cli = datos.get("cliente")
        if not isinstance(cli, dict) or not str(cli.get("nombre", "")).strip():
            raise ErrorDatos("la orden necesita el nombre del cliente")
        # WhatsApp y correo son opcionales: a veces el cliente deja su único celular
        if datos.get("estado") not in ESTADOS:
            raise ErrorDatos("estado no válido")
        if datos.get("estado") == "demorado" and not str(datos.get("motivo_demora", "")).strip():
            raise ErrorDatos("el estado demorado necesita un motivo")
        for c in ("monto", "abono", "invertido"):
            _num(datos, c)
        desb = datos.get("desbloqueo")
        if desb not in (None, {}) and isinstance(desb, dict) and desb.get("tipo") not in (None, "ninguno"):
            # nunca se acepta la clave en claro: debe venir cifrada (iv + ct)
            if "valor" in desb or not isinstance(desb.get("cifrado"), dict):
                raise ErrorDatos("el desbloqueo debe venir cifrado")
    elif tabla == "eventos":
        if not str(datos.get("orden_id", "")).strip():
            raise ErrorDatos("el evento necesita orden_id")
        _num(datos, "pago_monto")
    elif tabla == "fotos":
        if not str(datos.get("ref_id", "")).strip():
            raise ErrorDatos("la foto necesita ref_id")
    elif tabla == "ventas":
        if not str(datos.get("modelo", "")).strip():
            raise ErrorDatos("la venta necesita el modelo")
        for c in ("precio", "costo"):
            _num(datos, c)
    elif tabla == "catalogo":
        # celular para vender: llega dañado, se arregla y queda en el catálogo con su ficha completa
        if not str(datos.get("modelo", "")).strip():
            raise ErrorDatos("el equipo del catálogo necesita el modelo")
        if datos.get("estado") not in ESTADOS_CATALOGO:
            raise ErrorDatos("estado del catálogo no válido")
        for c in ("precio", "costo_compra", "costo_arreglo", "garantia_dias", "recibido_en", "vendido_en"):
            _num(datos, c)
        bat = datos.get("bateria")
        if isinstance(bat, dict) and bat.get("salud") not in (None, ""):
            _num(bat, "salud")
            if not 0 <= float(bat["salud"]) <= 100:
                raise ErrorDatos("la salud de la batería va de 0 a 100 %")
    elif tabla == "repuestos":
        # repuesto comprado o pedido para una reparación (quién lo vendió, dónde, cuánto y cómo se paga)
        if not str(datos.get("descripcion", "")).strip():
            raise ErrorDatos("el repuesto necesita una descripción")
        if datos.get("costo") in (None, ""):
            raise ErrorDatos("el repuesto necesita el costo")
        _num(datos, "costo")
        if datos.get("modalidad") not in MODALIDADES:
            raise ErrorDatos("la modalidad del repuesto debe ser contado o apartado")
        if datos.get("modalidad") == "apartado" and not datos.get("pagado") and not datos.get("fecha_pago"):
            raise ErrorDatos("el repuesto apartado necesita la fecha en que se debe pagar")
        for c in ("fecha", "fecha_pago", "pagado_en"):
            _num(datos, c)
    elif tabla == "deudas":
        # deuda o gasto fijo del taller (arriendo, servicios, préstamos…) con sus pagos
        if not str(datos.get("nombre", "")).strip():
            raise ErrorDatos("la deuda necesita un nombre")
        if datos.get("monto") in (None, ""):
            raise ErrorDatos("la deuda necesita el valor")
        _num(datos, "monto")
        if datos.get("frecuencia") not in ("mensual", "unica"):
            raise ErrorDatos("la deuda es mensual o de un solo pago")
        if datos.get("frecuencia") == "mensual":
            dia = datos.get("dia_pago")
            if isinstance(dia, bool) or not isinstance(dia, int) or not 1 <= dia <= 31:
                raise ErrorDatos("el día de pago va del 1 al 31")
        for c in ("vence", "aviso_dias", "desde"):
            _num(datos, c)
        pagos = datos.get("pagos") or []
        if not isinstance(pagos, list):
            raise ErrorDatos("los pagos deben ser una lista")
        for p in pagos:
            if not isinstance(p, dict):
                raise ErrorDatos("pago no válido")
            _num(p, "monto")
            _num(p, "fecha")


class Base:
    def __init__(self, ruta: Path | str):
        self.ruta = str(ruta)
        self._lock = threading.Lock()
        self.con = sqlite3.connect(self.ruta, check_same_thread=False, isolation_level=None)
        self.con.row_factory = sqlite3.Row
        self.con.execute("PRAGMA journal_mode=WAL")
        self.con.executescript(ESQUEMA)
        self._migrar()

    def _migrar(self):
        """Columnas y tablas que llegaron después: se agregan sin tocar lo que ya hay."""
        cols = {r[1] for r in self.con.execute("PRAGMA table_info(dispositivos)")}
        for c in ("pend_ingresos", "pend_total"):
            if c not in cols:
                self.con.execute(f"ALTER TABLE dispositivos ADD COLUMN {c} INTEGER NOT NULL DEFAULT 0")
        for c in ("version_app", "origen"):   # con qué versión y desde qué dirección abre la app cada celular
            if c not in cols:
                self.con.execute(f"ALTER TABLE dispositivos ADD COLUMN {c} TEXT NOT NULL DEFAULT ''")
        self.con.execute("CREATE TABLE IF NOT EXISTS traslados(codigo TEXT PRIMARY KEY, dispositivo TEXT NOT NULL, "
                         "datos TEXT NOT NULL, expira INTEGER NOT NULL, usado INTEGER NOT NULL DEFAULT 0)")
        # un mismo celular puede tener más de un token: uno por cada dirección o app donde se abrió
        # (Wi-Fi, Tailscale, ícono de inicio, navegador). Ninguno deja de servir al sumar otro.
        self.con.execute("CREATE TABLE IF NOT EXISTS tokens(token_hash TEXT PRIMARY KEY, dispositivo TEXT NOT NULL, "
                         "creado INTEGER NOT NULL)")
        # cuando dos celulares cambian el mismo campo a valores distintos: qué quedó y qué se perdió
        self.con.execute("CREATE TABLE IF NOT EXISTS choques(id INTEGER PRIMARY KEY AUTOINCREMENT, fecha INTEGER NOT NULL, "
                         "tabla TEXT NOT NULL, rid TEXT NOT NULL, numero TEXT, campo TEXT NOT NULL, "
                         "ganador TEXT, perdido TEXT, gano_por TEXT, perdio_por TEXT)")

    def cerrar(self):
        self.con.close()

    # ---------- emparejamiento ----------
    def nuevo_codigo(self) -> str:
        codigo = f"{secrets.randbelow(1_000_000):06d}"
        with self._lock:
            self.con.execute("DELETE FROM codigos WHERE expira < ? OR usado=1", (int(time.time()),))
            self.con.execute("INSERT OR REPLACE INTO codigos VALUES(?,?,0)",
                             (codigo, int(time.time()) + CODIGO_VIGENCIA_S))
        return codigo

    def _codigo_valido(self, codigo) -> sqlite3.Row:
        fila = self.con.execute("SELECT * FROM codigos WHERE codigo=?", (str(codigo or ""),)).fetchone()
        if not fila or fila["usado"] or fila["expira"] < time.time():
            raise ErrorDatos("Código no válido o vencido. Genera uno nuevo en el PC.")
        return fila

    def codigo_usado(self, codigo: str) -> bool:
        fila = self.con.execute("SELECT usado FROM codigos WHERE codigo=?", (str(codigo or ""),)).fetchone()
        return not fila or bool(fila["usado"])

    def elegibles(self, codigo: str) -> list[dict]:
        """Con un código vigente: los celulares ya emparejados, para volver a ser uno de ellos."""
        self._codigo_valido(codigo)
        filas = self.con.execute("SELECT id, letra, nombre, ultimo_sync, ultima_ip FROM dispositivos "
                                 "WHERE revocado=0 ORDER BY COALESCE(ultimo_sync, creado) DESC").fetchall()
        return [{"id": f["id"], "letra": f["letra"], "nombre": f["nombre"], "ultimo_sync": f["ultimo_sync"]}
                for f in filas if f["ultima_ip"] not in ("127.0.0.1", "::1")]

    def emparejar(self, codigo: str | None, nombre: str, local: bool = False, dispositivo: str | None = None) -> dict:
        """Canjea un código de un solo uso por un dispositivo y su token. `local` = desde el PC.
        Con `dispositivo`, el celular vuelve a ser uno que ya estaba (misma letra y nombre, nada duplicado)."""
        nombre = (nombre or "").strip()[:40] or ("PC" if local else "Celular")
        with self._lock:
            if not local:
                fila = self._codigo_valido(codigo)
                self.con.execute("UPDATE codigos SET usado=1 WHERE codigo=?", (fila["codigo"],))
                if dispositivo:
                    dd = self.con.execute("SELECT * FROM dispositivos WHERE id=? AND revocado=0", (str(dispositivo),)).fetchone()
                    if not dd:
                        raise ErrorDatos("Ese celular ya no está conectado al PC. Emparéjalo como nuevo.")
                    token = secrets.token_urlsafe(32)
                    self.con.execute("INSERT INTO tokens(token_hash,dispositivo,creado) VALUES(?,?,?)",
                                     (hash_token(token), dd["id"], ahora_ms()))
                    return {"dispositivo": {"id": dd["id"], "letra": dd["letra"], "nombre": dd["nombre"]},
                            "token": token, "reanudado": True}
            n = self.con.execute("SELECT COUNT(*) FROM dispositivos").fetchone()[0]
            letra = letra_para(n)
            disp_id = "d" + secrets.token_hex(6)
            token = secrets.token_urlsafe(32)
            self.con.execute(
                "INSERT INTO dispositivos(id,letra,nombre,token_hash,creado,ultima_ip) VALUES(?,?,?,?,?,?)",
                (disp_id, letra, nombre, hash_token(token), ahora_ms(), "127.0.0.1" if local else None))
        return {"dispositivo": {"id": disp_id, "letra": letra, "nombre": nombre}, "token": token}

    def crear_traslado(self, disp_id: str, datos: dict) -> str:
        """Código de un solo uso para que el mismo celular siga en la dirección segura (https)."""
        codigo = secrets.token_urlsafe(12)
        with self._lock:
            self.con.execute("INSERT INTO traslados(codigo,dispositivo,datos,expira) VALUES(?,?,?,?)",
                             (codigo, disp_id, json.dumps(datos or {}), int(time.time()) + 900))
        return codigo

    def usar_traslado(self, codigo: str) -> dict:
        """Canjea el código: el mismo dispositivo (letra, nombre, numeración) con un token nuevo."""
        with self._lock:
            fila = self.con.execute("SELECT * FROM traslados WHERE codigo=?", (str(codigo or ""),)).fetchone()
            if not fila or fila["usado"] or fila["expira"] < time.time():
                raise ErrorDatos("El enlace para pasarte ya se usó o venció. Ábrelo otra vez desde la dirección vieja.")
            d = self.con.execute("SELECT * FROM dispositivos WHERE id=? AND revocado=0", (fila["dispositivo"],)).fetchone()
            if not d:
                raise ErrorDatos("Este celular fue desconectado del PC. Empareja de nuevo.")
            token = secrets.token_urlsafe(32)
            self.con.execute("UPDATE traslados SET usado=1 WHERE codigo=?", (fila["codigo"],))
            # el token viejo sigue sirviendo: si la dirección nueva falla (p. ej. en iPhone se abre en otra
            # app), lo que haya en la vieja igual sube. La vieja queda marcada en el celular para no usarla.
            self.con.execute("INSERT INTO tokens(token_hash,dispositivo,creado) VALUES(?,?,?)",
                             (hash_token(token), d["id"], ahora_ms()))
        return {"dispositivo": {"id": d["id"], "letra": d["letra"], "nombre": d["nombre"]}, "token": token,
                "datos": json.loads(fila["datos"])}

    def autenticar(self, token: str | None) -> dict | None:
        if not token:
            return None
        h = hash_token(token)
        fila = self.con.execute("SELECT * FROM dispositivos WHERE token_hash=? AND revocado=0", (h,)).fetchone()
        if not fila:
            fila = self.con.execute("SELECT d.* FROM tokens t JOIN dispositivos d ON d.id=t.dispositivo "
                                    "WHERE t.token_hash=? AND d.revocado=0", (h,)).fetchone()
        return dict(fila) if fila else None

    def revocar(self, disp_id: str) -> None:
        with self._lock:
            self.con.execute("UPDATE dispositivos SET revocado=1 WHERE id=?", (disp_id,))

    def dispositivos(self) -> list[dict]:
        return [{k: r[k] for k in r.keys() if k != "token_hash"}
                for r in self.con.execute("SELECT * FROM dispositivos ORDER BY creado")]

    def equipo(self) -> list[dict]:
        """Dispositivos emparejados para mostrarlos en los celulares (sin token ni IP exacta)."""
        def red(ip: str | None) -> str:
            if not ip:
                return ""
            if ip in ("127.0.0.1", "::1", "localhost"):
                return "pc"
            partes = ip.split(".")
            if len(partes) == 4 and partes[0] == "100" and partes[1].isdigit() and 64 <= int(partes[1]) <= 127:
                return "distancia"
            return "taller"
        return [{"id": r["id"], "letra": r["letra"], "nombre": r["nombre"], "creado": r["creado"],
                 "ultimo_sync": r["ultimo_sync"], "red": red(r["ultima_ip"]),
                 "revocado": bool(r["revocado"]), "total_subidos": r["total_subidos"],
                 "pend_ingresos": r["pend_ingresos"], "pend_total": r["pend_total"]}
                for r in self.con.execute("SELECT * FROM dispositivos ORDER BY creado")]

    # ---------- sincronización ----------
    def seq_actual(self) -> int:
        return self.con.execute("SELECT COALESCE(MAX(seq),0) FROM registros").fetchone()[0]

    def _aplicar(self, disp: dict, c: dict, ahora: int, choques_sync: list | None = None) -> str:
        tabla, rid = c.get("tabla"), c.get("id")
        if tabla not in TABLAS:
            raise ErrorDatos("tabla desconocida")
        if not isinstance(rid, str) or not ID_RE.match(rid):
            raise ErrorDatos("id no válido")
        act = c.get("actualizado")
        if isinstance(act, bool) or not isinstance(act, int) or act <= 0:
            raise ErrorDatos("'actualizado' debe ser un entero en ms")
        act = min(act, ahora + FUTURO_MAX_MS)   # un reloj adelantado no gana para siempre
        borrado = 1 if c.get("borrado") else 0
        datos = c.get("datos") or {}
        if not borrado:
            validar(tabla, datos)
        por = disp["id"]
        ex = self.con.execute("SELECT actualizado, por, datos, borrado FROM registros WHERE tabla=? AND id=?",
                              (tabla, rid)).fetchone()
        if tabla == "deudas":
            # las deudas son personales: solo su dueño las ve y las cambia (se pasan a otro celular desde el PC)
            dueno = (json.loads(ex["datos"]).get("dueno_id") or ex["por"]) if ex else disp["id"]
            if dueno != disp["id"]:
                raise ErrorDatos("esta deuda es de otro usuario")
            datos = {**datos, "dueno_id": dueno}
        base = c.get("base")
        if ex and isinstance(base, dict) and tabla != "deudas":
            # el celular dice qué tenía antes de editar: se unen los cambios campo por campo
            ex_datos = json.loads(ex["datos"])
            mia_gana = (act, por) > (ex["actualizado"], ex["por"])
            if _mismo(ex_datos, base):
                final, final_borrado, choques = datos, borrado, []   # nadie más lo tocó: este cambio es el último
            else:
                final, choques = fusionar(tabla, base, ex_datos, datos, mia_gana)
                final_borrado = borrado if mia_gana else ex["borrado"]
                if borrado != ex["borrado"]:
                    choques.append({"campo": "(eliminado)", "ganador": bool(final_borrado), "perdido": not final_borrado,
                                    "gano_celular": mia_gana})
                if not final_borrado:
                    try:
                        validar(tabla, final)
                    except ErrorDatos:
                        final = datos if mia_gana else ex_datos
            if _mismo(final, ex_datos) and final_borrado == ex["borrado"] and _mismo(final, datos):
                return "ignorado"   # ya estaba igual
            self._anotar_choques(choques, ahora, tabla, rid, final.get("numero") or ex_datos.get("numero"), por, ex["por"], choques_sync)
            # versión nueva más reciente que las dos: así les llega a todos, también al que mandó
            act = max(act, ex["actualizado"] + 1)
            datos, borrado = final, final_borrado
        elif ex and ex["por"] != por and tabla != "deudas":
            # Sin base no se sabe qué cambió este celular: si se aplicara entero podría devolver el registro
            # a como estaba antes (p. ej. una orden entregada que vuelve a "Listo" con el abono viejo).
            # Queda lo del PC; lo distinto de este celular se anota en el Panel y el celular recibe lo del PC.
            ex_datos = json.loads(ex["datos"])
            if _mismo(ex_datos, datos) and borrado == ex["borrado"]:
                return "ignorado"
            self._anotar_choques(_diferencias(ex_datos, datos, gana_celular=False), ahora, tabla, rid,
                                 ex_datos.get("numero"), por, ex["por"], choques_sync)
            raise VersionVieja("Otro celular ya lo había cambiado. Quedó lo del PC; lo de este celular está en el Panel (Cambios que chocaron).")
        elif ex and (act, por) <= (ex["actualizado"], ex["por"]):
            return "ignorado"  # ya está esta versión o una más nueva
        seq = self.seq_actual() + 1
        self.con.execute(
            "INSERT INTO registros(tabla,id,datos,actualizado,por,borrado,seq) VALUES(?,?,?,?,?,?,?) "
            "ON CONFLICT(tabla,id) DO UPDATE SET datos=excluded.datos, actualizado=excluded.actualizado,"
            " por=excluded.por, borrado=excluded.borrado, seq=excluded.seq",
            (tabla, rid, json.dumps(datos, ensure_ascii=False, separators=(",", ":")), act, por, borrado, seq))
        return "nuevo" if not ex else "actualizado"

    def _anotar_choques(self, choques, ahora, tabla, rid, numero, por, otro, choques_sync) -> None:
        for ch in choques:
            self.con.execute(
                "INSERT INTO choques(fecha,tabla,rid,numero,campo,ganador,perdido,gano_por,perdio_por) VALUES(?,?,?,?,?,?,?,?,?)",
                (ahora, tabla, rid, str(numero or ""), ch["campo"],
                 json.dumps(ch["ganador"], ensure_ascii=False), json.dumps(ch["perdido"], ensure_ascii=False),
                 por if ch["gano_celular"] else otro, otro if ch["gano_celular"] else por))
            if choques_sync is not None:
                choques_sync.append({"tabla": tabla, "id": rid, "numero": numero or "", **ch})

    def choques(self, limite: int = 50) -> list[dict]:
        nombres = {d["id"]: d["nombre"] for d in self.con.execute("SELECT id, nombre FROM dispositivos")}
        out = []
        for f in self.con.execute("SELECT * FROM choques ORDER BY id DESC LIMIT ?", (limite,)):
            out.append({"fecha": f["fecha"], "tabla": f["tabla"], "numero": f["numero"], "campo": f["campo"],
                        "ganador": json.loads(f["ganador"]) if f["ganador"] else None,
                        "perdido": json.loads(f["perdido"]) if f["perdido"] else None,
                        "gano": nombres.get(f["gano_por"], f["gano_por"]), "perdio": nombres.get(f["perdio_por"], f["perdio_por"])})
        return out

    def sincronizar(self, disp: dict, desde: int, cambios: list, ip: str = "", pendientes: dict | None = None,
                    app: dict | None = None) -> dict:
        ahora = ahora_ms()
        choques_sync: list[dict] = []
        devolver: list[tuple[str, str]] = []   # registros que el celular tiene viejos: se le mandan del PC
        resultado = {"nuevo": 0, "actualizado": 0, "ignorado": 0}
        rechazados = []
        por_tabla: dict[str, int] = {}
        with self._lock:
            self.con.execute("BEGIN IMMEDIATE")
            try:
                for c in cambios if isinstance(cambios, list) else []:
                    try:
                        r = self._aplicar(disp, c if isinstance(c, dict) else {}, ahora, choques_sync)
                        resultado[r] += 1
                        if r == "nuevo":
                            por_tabla[c["tabla"]] = por_tabla.get(c["tabla"], 0) + 1
                    except ErrorDatos as e:
                        rechazados.append({"tabla": (c or {}).get("tabla"), "id": (c or {}).get("id"),
                                           "motivo": str(e)})
                        if isinstance(e, VersionVieja):
                            devolver.append((c["tabla"], c["id"]))
                self.con.execute("COMMIT")
            except Exception:
                self.con.execute("ROLLBACK")
                raise
            filas = self.con.execute(
                "SELECT * FROM registros WHERE seq > ? ORDER BY seq LIMIT ?", (int(desde or 0), LOTE + 1)
            ).fetchall()
            mas = len(filas) > LOTE
            filas = filas[:LOTE]
            hasta = filas[-1]["seq"] if filas else max(int(desde or 0), 0)
            duenos = self._duenos_deudas()
            salida = []
            for f in filas:
                datos = json.loads(f["datos"])
                if f["tabla"] == "deudas" and (datos.get("dueno_id") or f["por"]) != disp["id"]:
                    continue
                if f["tabla"] == "fotos" and datos.get("ref_tabla") == "deudas" \
                        and duenos.get(datos.get("ref_id"), disp["id"]) != disp["id"]:
                    continue
                salida.append({"tabla": f["tabla"], "id": f["id"], "datos": datos, "actualizado": f["actualizado"],
                               "por": f["por"], "borrado": bool(f["borrado"]), "seq": f["seq"]})
            ya = {(x["tabla"], x["id"]) for x in salida}
            for t, rid in devolver:
                if (t, rid) in ya:
                    continue
                f = self.con.execute("SELECT * FROM registros WHERE tabla=? AND id=?", (t, rid)).fetchone()
                if f:
                    salida.append({"tabla": t, "id": rid, "datos": json.loads(f["datos"]), "actualizado": f["actualizado"],
                                   "por": f["por"], "borrado": bool(f["borrado"]), "seq": f["seq"]})
            aplicados = resultado["nuevo"] + resultado["actualizado"]
            self.con.execute(
                "UPDATE dispositivos SET ultimo_sync=?, ultima_ip=?, total_subidos=total_subidos+? WHERE id=?",
                (ahora, ip, aplicados, disp["id"]))
            if isinstance(app, dict):
                self.con.execute("UPDATE dispositivos SET version_app=?, origen=? WHERE id=?",
                                 (str(app.get("version") or "")[:20], str(app.get("origen") or "")[:120], disp["id"]))
            if isinstance(pendientes, dict):   # lo que ese celular todavía tiene sin subir (para que los demás lo vean)
                def num(k):
                    try:
                        return max(0, min(100000, int(pendientes.get(k) or 0)))
                    except (TypeError, ValueError):
                        return 0
                self.con.execute("UPDATE dispositivos SET pend_ingresos=?, pend_total=? WHERE id=?",
                                 (num("ingresos"), num("total"), disp["id"]))
            if aplicados or rechazados:
                self.con.execute(
                    "INSERT INTO sync_log(dispositivo,fecha,enviados,aplicados,descargados,detalle) VALUES(?,?,?,?,?,?)",
                    (disp["id"], ahora, len(cambios or []), aplicados, len(salida),
                     json.dumps({"nuevos_por_tabla": por_tabla, "rechazados": len(rechazados)})))
        return {"resultado": resultado, "rechazados": rechazados, "cambios": salida,
                "hasta": hasta, "mas": mas, "hora_servidor": ahora, "choques": choques_sync}

    def _duenos_deudas(self) -> dict:
        return {f["id"]: (json.loads(f["datos"]).get("dueno_id") or f["por"])
                for f in self.con.execute("SELECT id, datos, por FROM registros WHERE tabla='deudas'")}

    def deudas_por_usuario(self) -> list[dict]:
        """Para el panel del PC: las deudas de cada dispositivo (también las de celulares desconectados
        y las que se eliminaron en el celular: en el PC nunca se borran)."""
        disp = {d["id"]: d for d in self.equipo()}
        grupos: dict[str, dict] = {}
        for f in self.con.execute("SELECT id, datos, por, borrado, actualizado FROM registros WHERE tabla='deudas' ORDER BY actualizado DESC"):
            d = json.loads(f["datos"])
            dueno = d.get("dueno_id") or f["por"]
            g = grupos.setdefault(dueno, {"id": dueno, "nombre": disp.get(dueno, {}).get("nombre") or d.get("dueno") or "Desconocido",
                                          "revocado": disp.get(dueno, {}).get("revocado", True), "deudas": []})
            pagos = d.get("pagos") or []
            g["deudas"].append({"id": f["id"], "nombre": d.get("nombre"), "categoria": d.get("categoria"), "monto": d.get("monto"),
                                "frecuencia": d.get("frecuencia"), "dia_pago": d.get("dia_pago"), "vence": d.get("vence"),
                                "acreedor": d.get("acreedor"), "activa": d.get("activa", True), "eliminada": bool(f["borrado"]),
                                "pagos": len(pagos), "pagado": sum(p.get("monto") or 0 for p in pagos if isinstance(p, dict)),
                                "ultimo_pago": max((p.get("fecha") or 0 for p in pagos if isinstance(p, dict)), default=0)})
        return sorted(grupos.values(), key=lambda g: (g["revocado"], g["nombre"].lower()))

    def pasar_deudas(self, de: str, a: str) -> int:
        """Cambio de celular: las deudas (y sus fotos) de `de` pasan a `a`. Devuelve cuántas."""
        if not self.con.execute("SELECT 1 FROM dispositivos WHERE id=? AND revocado=0", (a,)).fetchone():
            raise ErrorDatos("el celular de destino no está emparejado")
        n = 0
        with self._lock:
            self.con.execute("BEGIN IMMEDIATE")
            try:
                ids = []
                for f in self.con.execute("SELECT id, datos, por FROM registros WHERE tabla='deudas'").fetchall():
                    d = json.loads(f["datos"])
                    if (d.get("dueno_id") or f["por"]) != de:
                        continue
                    d["dueno_id"] = a
                    nombre = self.con.execute("SELECT nombre FROM dispositivos WHERE id=?", (a,)).fetchone()
                    if nombre:
                        d["dueno"] = nombre["nombre"]
                    seq = self.seq_actual() + 1
                    self.con.execute("UPDATE registros SET datos=?, actualizado=?, seq=? WHERE tabla='deudas' AND id=?",
                                     (json.dumps(d, ensure_ascii=False, separators=(",", ":")), ahora_ms(), seq, f["id"]))
                    ids.append(f["id"]); n += 1
                for f in self.con.execute("SELECT id, datos FROM registros WHERE tabla='fotos'").fetchall():
                    d = json.loads(f["datos"])
                    if d.get("ref_tabla") == "deudas" and d.get("ref_id") in ids:
                        self.con.execute("UPDATE registros SET seq=? WHERE tabla='fotos' AND id=?", (self.seq_actual() + 1, f["id"]))
                self.con.execute("COMMIT")
            except Exception:
                self.con.execute("ROLLBACK")
                raise
        return n

    def registro(self, tabla: str, rid: str) -> dict | None:
        f = self.con.execute("SELECT * FROM registros WHERE tabla=? AND id=?", (tabla, rid)).fetchone()
        if not f:
            return None
        return {"datos": json.loads(f["datos"]), "actualizado": f["actualizado"], "por": f["por"],
                "borrado": bool(f["borrado"]), "seq": f["seq"]}

    def contar(self, tabla: str) -> int:
        return self.con.execute("SELECT COUNT(*) FROM registros WHERE tabla=? AND borrado=0", (tabla,)).fetchone()[0]

    def registro_sync(self, limite: int = 30) -> list[dict]:
        q = ("SELECT s.*, d.nombre, d.letra FROM sync_log s LEFT JOIN dispositivos d ON d.id=s.dispositivo "
             "ORDER BY s.id DESC LIMIT ?")
        out = []
        for r in self.con.execute(q, (limite,)):
            d = dict(r)
            d["detalle"] = json.loads(d["detalle"] or "{}")
            out.append(d)
        return out

    # ---------- archivos (fotos y firmas) ----------
    def guardar_archivo(self, carpeta: Path, fid: str, mime: str, cuerpo: bytes) -> bool:
        if not ID_RE.match(fid or ""):
            raise ErrorDatos("id no válido")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            raise ErrorDatos("tipo de archivo no permitido")
        destino = carpeta / fid
        with self._lock:
            if self.con.execute("SELECT 1 FROM archivos WHERE id=?", (fid,)).fetchone() and destino.exists():
                return False  # ya estaba: subir dos veces no duplica
            carpeta.mkdir(parents=True, exist_ok=True)
            destino.write_bytes(cuerpo)
            self.con.execute("INSERT OR REPLACE INTO archivos VALUES(?,?,?,?)", (fid, mime, len(cuerpo), ahora_ms()))
        return True

    def archivo(self, carpeta: Path, fid: str):
        if not ID_RE.match(fid or ""):
            return None
        f = self.con.execute("SELECT mime FROM archivos WHERE id=?", (fid,)).fetchone()
        ruta = carpeta / fid
        if not f or not ruta.exists():
            return None
        return f["mime"], ruta.read_bytes()

    def ids_archivos(self) -> set[str]:
        return {r[0] for r in self.con.execute("SELECT id FROM archivos")}
