"""Pruebas del servidor: emparejamiento, sincronización en dos direcciones, conflictos,
duplicados, validación de datos, fotos y HTTPS.  Ejecutar:  python -m unittest discover tests
"""
import json
import shutil
import ssl
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "servidor"))

import moviltec  # noqa: E402
from datos import Base, ErrorDatos, letra_para, validar  # noqa: E402

PUERTO = 18780


def orden(nombre="Ana Pérez", **extra):
    d = {"numero": "A-0001", "estado": "recibido", "cliente": {"nombre": nombre, "whatsapp": "3001234567"},
         "equipo": {"marca": "Samsung", "modelo": "A52", "imei": "356789012345678"},
         "falla": "Pantalla rota", "monto": 250000, "abono": 50000, "recibido_en": 1}
    d.update(extra)
    return d


class Cliente:
    """Simula un celular: guarda registros localmente y sincroniza como la PWA."""

    def __init__(self, base_url, token, disp):
        self.url, self.token, self.disp = base_url, token, disp
        self.local = {}   # (tabla,id) -> registro con _sucio
        self.desde = 0

    def pedir(self, metodo, ruta, cuerpo=None, tipo="application/json"):
        datos = json.dumps(cuerpo).encode() if tipo == "application/json" and cuerpo is not None else cuerpo
        req = urllib.request.Request(self.url + ruta, data=datos, method=metodo,
                                     headers={"Authorization": "Bearer " + self.token, "Content-Type": tipo})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                ct = r.headers.get("Content-Type", "")
                b = r.read()
                return r.status, (json.loads(b) if "json" in ct else b)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def guardar(self, tabla, rid, datos, cuando=None, borrado=False):
        prev = self.local.get((tabla, rid))
        act = cuando or max(int(time.time() * 1000), (prev["actualizado"] + 1) if prev else 0)
        self.local[(tabla, rid)] = {"tabla": tabla, "id": rid, "datos": datos, "actualizado": act,
                                    "por": self.disp["id"], "borrado": borrado, "_sucio": True,
                                    **({"_base": prev["_base"]} if prev and "_base" in prev else {})}

    def sincronizar(self):
        # como la app: cada cambio lleva cómo estaba en el PC antes de editarlo (base)
        enviados = [{**{k: v for k, v in r.items() if not k.startswith("_")}, **({"base": r["_base"]} if "_base" in r else {})}
                    for r in self.local.values() if r["_sucio"]]
        st, d = self.pedir("POST", "/api/sync", {"desde": self.desde, "cambios": enviados})
        assert st == 200, d
        for c in enviados:
            r = self.local[(c["tabla"], c["id"])]
            if r["actualizado"] == c["actualizado"]:
                r["_sucio"] = False
                r["_base"] = c["datos"]
        for c in d["cambios"]:
            k = (c["tabla"], c["id"])
            loc = self.local.get(k)
            if loc is None or not loc["_sucio"] or "_base" not in loc:
                self.local[k] = {**{x: c[x] for x in ("tabla", "id", "datos", "actualizado", "por", "borrado")},
                                 "_sucio": False, "_base": c["datos"]}
        self.desde = d["hasta"]
        return d


class PruebasServidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="moviltec-test-"))
        cls.est, cls.servidores = moviltec.iniciar(cls.tmp, PUERTO, PUERTO + 1, usar_https=True, revisar_remoto=False)
        cls.url = f"http://127.0.0.1:{cls.est.puerto_http}"

    @classmethod
    def tearDownClass(cls):
        for s in cls.servidores:
            s.shutdown()
            s.server_close()
        cls.est.base.cerrar()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_respuesta_sin_leer_el_cuerpo_no_dana_la_conexion(self):
        # un celular desconectado manda /api/sync, recibe 401 y en la misma conexión pide /sw.js
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.est.puerto_http, timeout=5)
        cuerpo = json.dumps({"desde": 13, "cambios": [], "pendientes": {"ingresos": 0, "total": 0}})
        c.request("POST", "/api/sync", body=cuerpo, headers={"Content-Type": "application/json", "Authorization": "Bearer malo"})
        r = c.getresponse(); r.read()
        self.assertEqual(r.status, 401)
        c.request("GET", "/sw.js")
        r = c.getresponse(); r.read()
        self.assertEqual(r.status, 200)
        c.close()

    def test_la_app_se_baja_por_otra_direccion_del_pc(self):
        # la app instalada en una dirección (p. ej. la IP vieja) baja la versión nueva por la que sí responde
        import moviltec
        with urllib.request.urlopen(self.url + "/api/app", timeout=5) as r:
            m = json.loads(r.read())
        self.assertEqual(m["version"], moviltec.VERSION)
        for f in ("/index.html", "/js/app.js", "/js/nucleo.js", "/app.css", "/iconos/logo.png"):
            self.assertIn(f, m["archivos"])
        for f in ("/admin.html", "/sw.js", "/instalar.html"):
            self.assertNotIn(f, m["archivos"])
        propio = "http://127.0.0.1:9999"
        req = urllib.request.Request(self.url + "/js/app.js", headers={"Origin": propio})
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertEqual(r.headers.get("Access-Control-Allow-Origin"), propio)
        req = urllib.request.Request(self.url + "/js/app.js", headers={"Origin": "https://otro-sitio.com"})
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertIsNone(r.headers.get("Access-Control-Allow-Origin"))
        req = urllib.request.Request(self.url + "/admin", headers={"Origin": propio})
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertIsNone(r.headers.get("Access-Control-Allow-Origin"))

    def test_el_panel_sabe_version_y_direccion_de_cada_celular(self):
        c = self.nuevo_celular("Versiones")
        st, _ = c.pedir("POST", "/api/sync", {"desde": 0, "cambios": [], "app": {"version": "1.8.1", "origen": "https://192.168.1.50:8781"}})
        self.assertEqual(st, 200)
        d = next(x for x in self.est.base.dispositivos() if x["id"] == c.disp["id"])
        self.assertEqual((d["version_app"], d["origen"]), ("1.8.1", "https://192.168.1.50:8781"))

    def post(self, ruta, cuerpo):
        req = urllib.request.Request(self.url + ruta, data=json.dumps(cuerpo).encode(), method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def nuevo_celular(self, nombre="Celular"):
        codigo = self.est.base.nuevo_codigo()
        st, d = self.post("/api/emparejar", {"codigo": codigo, "nombre": nombre})
        self.assertEqual(st, 200, d)
        return Cliente(self.url, d["token"], d["dispositivo"])

    # ---------- emparejamiento ----------
    def test_codigo_de_un_solo_uso(self):
        codigo = self.est.base.nuevo_codigo()
        st, d = self.post("/api/emparejar", {"codigo": codigo, "nombre": "Uno"})
        self.assertEqual(st, 200)
        self.assertRegex(d["dispositivo"]["letra"], r"^[A-Z]+$")
        st2, d2 = self.post("/api/emparejar", {"codigo": codigo, "nombre": "Dos"})
        self.assertEqual(st2, 400)
        self.assertIn("Código", d2["error"])

    def test_codigo_equivocado(self):
        st, _ = self.post("/api/emparejar", {"codigo": "000000x", "nombre": "X"})
        self.assertEqual(st, 400)

    def test_letras_distintas_por_dispositivo(self):
        a, b = self.nuevo_celular("A"), self.nuevo_celular("B")
        self.assertNotEqual(a.disp["letra"], b.disp["letra"])
        self.assertNotEqual(a.disp["id"], b.disp["id"])

    def test_sin_token_no_sincroniza(self):
        c = Cliente(self.url, "token-falso", {"id": "x"})
        st, _ = c.pedir("POST", "/api/sync", {"desde": 0, "cambios": []})
        self.assertEqual(st, 401)

    def test_revocado_no_sincroniza(self):
        c = self.nuevo_celular("Perdido")
        self.assertEqual(c.pedir("POST", "/api/sync", {"desde": 0, "cambios": []})[0], 200)
        self.est.base.revocar(c.disp["id"])
        self.assertEqual(c.pedir("POST", "/api/sync", {"desde": 0, "cambios": []})[0], 401)

    def test_celulares_ven_a_los_demas_sin_tokens(self):
        a, b = self.nuevo_celular("Celular de Luis"), self.nuevo_celular("Celular de Ana")
        b.sincronizar()
        d = a.sincronizar()
        eq = {x["nombre"]: x for x in d["equipo"]}
        self.assertIn("Celular de Ana", eq)
        ana = eq["Celular de Ana"]
        self.assertTrue(ana["ultimo_sync"])
        self.assertEqual(ana["red"], "pc")          # en la prueba se conecta desde 127.0.0.1
        self.assertFalse(ana["revocado"])
        for x in d["equipo"]:
            self.assertNotIn("token_hash", x)
            self.assertNotIn("ultima_ip", x)

    # ---------- sincronización ----------
    def test_trabajo_sin_conexion_y_sincroniza_en_dos_direcciones(self):
        a, b = self.nuevo_celular("Mostrador"), self.nuevo_celular("Técnico")
        a.sincronizar(); b.sincronizar()
        # A trabaja todo el día sin ver el PC
        for i in range(5):
            a.guardar("ordenes", f"{a.disp['letra']}offline{i}", orden(f"Cliente {i}", numero=f"{a.disp['letra']}-{i:04d}"))
        a.guardar("eventos", f"{a.disp['letra']}ev1", {"orden_id": f"{a.disp['letra']}offline0", "texto": "Recibido"})
        # B también registra algo
        b.guardar("ventas", f"{b.disp['letra']}v1", {"modelo": "iPhone 12", "precio": 1200000})
        d = a.sincronizar()
        self.assertEqual(d["resultado"]["nuevo"], 6)
        b.sincronizar()
        a.sincronizar()
        claves_a = {k for k in a.local if not a.local[k]["borrado"]}
        claves_b = {k for k in b.local if not b.local[k]["borrado"]}
        mias = {k for k in claves_a if k[1].startswith((a.disp["letra"], b.disp["letra"])) and ("offline" in k[1] or "ev1" in k[1] or "v1" in k[1])}
        self.assertTrue(mias <= claves_b, "B debe tener todo lo que registró A")
        self.assertIn(("ventas", f"{b.disp['letra']}v1"), claves_a, "A debe recibir la venta de B")
        # el PC registra que A estuvo trabajando y subió órdenes
        log = self.est.base.registro_sync()
        entrada = next(s for s in log if s["dispositivo"] == a.disp["id"] and s["aplicados"] == 6)
        self.assertEqual(entrada["detalle"]["nuevos_por_tabla"]["ordenes"], 5)

    def test_repuesto_comprado_afuera_llega_al_taller(self):
        """Un técnico compra el repuesto lejos del taller (por Tailscale) y el mostrador lo ve con su foto."""
        taller, tecnico = self.nuevo_celular("Mostrador"), self.nuevo_celular("Técnico en la calle")
        oid = f"{taller.disp['letra']}orden-rep"
        taller.guardar("ordenes", oid, orden("Laura Gómez", numero="A-0099"))
        todo = lambda c: [c.sincronizar() for _ in range(20) if c.sincronizar()["mas"]]
        taller.sincronizar(); todo(tecnico)
        self.assertIn(("ordenes", oid), tecnico.local, "el técnico ve la orden completa")
        rid = f"{tecnico.disp['letra']}rep1"
        tecnico.guardar("repuestos", rid, {"orden_id": oid, "orden_numero": "A-0099", "descripcion": "Pantalla A52 OLED",
                                           "costo": 120000, "proveedor": "Centro comercial Monterrey", "vendedor": "Local 204 - Andrés",
                                           "modalidad": "apartado", "fecha": 1000, "fecha_pago": 2000, "pagado": False})
        tecnico.guardar("eventos", f"{tecnico.disp['letra']}evrep1", {"orden_id": oid, "tipo": "repuesto", "texto": "Repuesto: Pantalla A52 OLED"})
        foto = b"\xff\xd8\xff evidencia"
        st, _ = tecnico.pedir("PUT", f"/api/fotos/{tecnico.disp['letra']}fotorep1", foto, "image/jpeg")
        self.assertIn(st, (200, 201))
        tecnico.guardar("fotos", f"{tecnico.disp['letra']}fotorep1", {"ref_tabla": "repuestos", "ref_id": rid, "tipo": "evidencia"})
        d = tecnico.sincronizar()
        self.assertEqual(d["rechazados"], [])
        todo(taller)
        r = taller.local[("repuestos", rid)]
        self.assertEqual((r["datos"]["costo"], r["datos"]["modalidad"], r["datos"]["vendedor"]), (120000, "apartado", "Local 204 - Andrés"))
        self.assertIn(("fotos", f"{tecnico.disp['letra']}fotorep1"), taller.local)
        st, b = taller.pedir("GET", f"/api/fotos/{tecnico.disp['letra']}fotorep1")
        self.assertEqual((st, b), (200, foto))
        # se paga el apartado desde el taller y le llega al técnico
        taller.guardar("repuestos", rid, {**r["datos"], "pagado": True, "pagado_en": 3000})
        taller.sincronizar(); todo(tecnico)
        self.assertTrue(tecnico.local[("repuestos", rid)]["datos"]["pagado"])
        fila = self.est.base.con.execute("SELECT orden_numero, costo, pagado FROM v_repuestos WHERE id=?", (rid,)).fetchone()
        self.assertEqual(tuple(fila), ("A-0099", 120000, 1))

    def test_reenviar_no_duplica(self):
        a = self.nuevo_celular()
        rid = a.disp["letra"] + "dup1"
        a.guardar("ordenes", rid, orden())
        cambio = [{k: v for k, v in r.items() if k != "_sucio"} for r in a.local.values()]
        st, d1 = a.pedir("POST", "/api/sync", {"desde": 0, "cambios": cambio})
        seq1 = self.est.base.registro("ordenes", rid)["seq"]
        total = self.est.base.contar("ordenes")
        # la conexión se cayó antes de la respuesta: el celular reenvía lo mismo dos veces
        for _ in range(2):
            st, d = a.pedir("POST", "/api/sync", {"desde": 0, "cambios": cambio})
            self.assertEqual(d["resultado"], {"nuevo": 0, "actualizado": 0, "ignorado": 1})
        self.assertEqual(self.est.base.contar("ordenes"), total)
        self.assertEqual(self.est.base.registro("ordenes", rid)["seq"], seq1)
        n = self.est.base.con.execute("SELECT COUNT(*) FROM registros WHERE id=?", (rid,)).fetchone()[0]
        self.assertEqual(n, 1)

    def test_conflicto_gana_la_edicion_mas_nueva(self):
        a, b = self.nuevo_celular("A"), self.nuevo_celular("B")
        rid = a.disp["letra"] + "conf1"
        a.guardar("ordenes", rid, orden(), cuando=1_000)
        a.sincronizar(); b.sincronizar()
        # los dos editan sin conexión; B lo hace después
        a.guardar("ordenes", rid, orden(estado="en_reparacion"), cuando=2_000)
        b.guardar("ordenes", rid, orden(estado="listo"), cuando=3_000)
        b.sincronizar()
        d = a.sincronizar()  # A llega tarde con una edición más vieja del mismo dato: queda la de B y se anota
        self.assertEqual([c["campo"] for c in d["choques"]], ["estado"])
        self.assertEqual(self.est.base.registro("ordenes", rid)["datos"]["estado"], "listo")
        self.assertEqual(a.local[("ordenes", rid)]["datos"]["estado"], "listo", "A se corrige con la versión del PC")
        b.sincronizar()
        self.assertEqual(b.local[("ordenes", rid)]["datos"]["estado"], "listo")

    def test_empate_de_hora_se_decide_igual_en_todos(self):
        a, b = self.nuevo_celular("A"), self.nuevo_celular("B")
        rid = a.disp["letra"] + "empate"
        a.guardar("ordenes", rid, orden(estado="diagnostico"), cuando=5_000)
        b.guardar("ordenes", rid, orden(estado="en_reparacion"), cuando=5_000)
        a.sincronizar(); b.sincronizar(); a.sincronizar()
        # B nunca vio la versión de A (sin base): no la pisa; lo de B queda anotado y todos quedan iguales
        esperado = "diagnostico"
        self.assertEqual(self.est.base.registro("ordenes", rid)["datos"]["estado"], esperado)
        self.assertEqual(a.local[("ordenes", rid)]["datos"]["estado"], esperado)
        self.assertEqual(b.local[("ordenes", rid)]["datos"]["estado"], esperado)

    def test_borrado_se_propaga(self):
        a, b = self.nuevo_celular(), self.nuevo_celular()
        rid = a.disp["letra"] + "borrar"
        a.guardar("ventas", rid, {"modelo": "Moto G", "precio": 1})
        a.sincronizar(); b.sincronizar()
        self.assertFalse(b.local[("ventas", rid)]["borrado"])
        a.guardar("ventas", rid, {}, borrado=True)
        a.sincronizar(); b.sincronizar()
        self.assertTrue(b.local[("ventas", rid)]["borrado"])

    def test_reloj_adelantado_no_gana_para_siempre(self):
        a = self.nuevo_celular()
        rid = a.disp["letra"] + "futuro"
        a.guardar("ordenes", rid, orden(), cuando=int(time.time() * 1000) + 10 * 365 * 86400000)
        a.sincronizar()
        act = self.est.base.registro("ordenes", rid)["actualizado"]
        self.assertLess(act, int(time.time() * 1000) + 6 * 60_000)

    def test_paginas_de_500(self):
        a, b = self.nuevo_celular("A"), self.nuevo_celular("B")
        for i in range(620):
            a.guardar("eventos", f"{a.disp['letra']}lote{i}", {"orden_id": "x", "texto": str(i)})
        a.sincronizar()
        b.desde = 0
        d1 = b.sincronizar()
        self.assertTrue(d1["mas"])
        d2 = b.sincronizar()
        while d2["mas"]:
            d2 = b.sincronizar()
        recibidos = [k for k in b.local if k[1].startswith(a.disp["letra"] + "lote")]
        self.assertEqual(len(recibidos), 620)

    def test_rechazo_no_bloquea_lo_demas(self):
        a = self.nuevo_celular()
        a.guardar("ordenes", a.disp["letra"] + "malo", orden(nombre=""))
        a.guardar("ordenes", a.disp["letra"] + "bueno", orden())
        d = a.sincronizar()
        self.assertEqual(d["resultado"]["nuevo"], 1)
        self.assertEqual(len(d["rechazados"]), 1)
        self.assertIn("nombre", d["rechazados"][0]["motivo"])

    def test_id_y_tabla_invalidos(self):
        a = self.nuevo_celular()
        st, d = a.pedir("POST", "/api/sync", {"desde": 0, "cambios": [
            {"tabla": "usuarios", "id": "x1", "actualizado": 1, "datos": {}},
            {"tabla": "ordenes", "id": "../../etc", "actualizado": 1, "datos": orden()},
            {"tabla": "ordenes", "id": "ok1", "actualizado": "ayer", "datos": orden()},
        ]})
        self.assertEqual(st, 200)
        self.assertEqual(len(d["rechazados"]), 3)

    # ---------- fotos ----------
    def test_fotos_subir_dos_veces_y_bajar(self):
        a, b = self.nuevo_celular(), self.nuevo_celular()
        fid = a.disp["letra"] + "foto1"
        jpg = b"\xff\xd8\xff\xe0" + b"0" * 2000
        st, d = a.pedir("PUT", "/api/fotos/" + fid, jpg, "image/jpeg")
        self.assertEqual((st, d["nuevo"]), (201, True))
        st, d = a.pedir("PUT", "/api/fotos/" + fid, jpg, "image/jpeg")
        self.assertEqual((st, d["nuevo"]), (200, False))
        st, cuerpo = b.pedir("GET", "/api/fotos/" + fid)
        self.assertEqual(st, 200)
        self.assertEqual(cuerpo, jpg)
        st, _ = a.pedir("PUT", "/api/fotos/" + fid + "x", b"<script>", "text/html")
        self.assertEqual(st, 400)

    def test_foto_sin_token(self):
        req = urllib.request.Request(self.url + "/api/fotos/abc")
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(ctx.exception.code, 401)

    # ---------- HTTPS y archivos ----------
    def test_https_con_certificado_del_taller(self):
        if not self.est.https:
            self.skipTest("openssl no disponible")
        ctx = ssl.create_default_context(cafile=str(self.tmp / "certs" / "moviltec-ca.crt"))
        with urllib.request.urlopen(f"https://127.0.0.1:{self.est.puerto_https}/", context=ctx, timeout=10) as r:
            self.assertIn("SC Móvil Tec".encode(), r.read())

    def test_no_sirve_archivos_fuera_de_web(self):
        for ruta in ("/../servidor/datos.py", "/%2e%2e/servidor/datos.py", "/datos/moviltec.db"):
            req = urllib.request.Request(self.url + ruta)
            with self.assertRaises(urllib.error.HTTPError):
                urllib.request.urlopen(req, timeout=5)

    def test_panel_admin_desde_el_pc(self):
        with urllib.request.urlopen(self.url + "/api/admin/estado", timeout=5) as r:
            d = json.loads(r.read())
        self.assertRegex(d["codigo"], r"^\d{6}$")
        self.assertIn("dispositivos", d)


class PruebasDatos(unittest.TestCase):
    def test_validacion_de_ordenes(self):
        validar("ordenes", orden())
        casos = [
            (orden(nombre=" "), "nombre"),
            (orden(estado="perdido"), "estado"),
            (orden(estado="demorado"), "motivo"),
            (orden(monto=-5), "monto"),
            (orden(abono="mil"), "abono"),
            (orden(desbloqueo={"tipo": "pin", "valor": "1234"}), "cifrado"),
            (orden(desbloqueo={"tipo": "patron"}), "cifrado"),
        ]
        for datos, palabra in casos:
            with self.subTest(palabra=palabra):
                with self.assertRaises(ErrorDatos) as ctx:
                    validar("ordenes", datos)
                self.assertIn(palabra, str(ctx.exception))
        validar("ordenes", orden(estado="demorado", motivo_demora="Repuesto importado"))
        validar("ordenes", orden(desbloqueo={"tipo": "patron", "cifrado": {"iv": "a", "ct": "b", "sal": "c"}}))
        validar("ordenes", orden(cliente={"nombre": "Ana", "correo": "ana@example.com"}))
        # sin WhatsApp ni correo: el cliente dejó su único celular
        validar("ordenes", orden(cliente={"nombre": "Ana"}))

    def test_validacion_de_ventas_y_otros(self):
        validar("ventas", {"modelo": "A52", "precio": 900000, "costo": None})
        with self.assertRaises(ErrorDatos):
            validar("ventas", {"precio": 1})
        with self.assertRaises(ErrorDatos):
            validar("eventos", {"texto": "sin orden"})
        with self.assertRaises(ErrorDatos):
            validar("fotos", {"tipo": "firma"})
        with self.assertRaises(ErrorDatos):
            validar("ordenes", [1, 2])

    def test_validacion_de_repuestos(self):
        base = {"descripcion": "Batería", "costo": 50000, "modalidad": "contado", "orden_id": "A1"}
        validar("repuestos", base)
        validar("repuestos", {**base, "modalidad": "apartado", "fecha_pago": 123})
        validar("repuestos", {**base, "modalidad": "apartado", "pagado": True, "pagado_en": 5})
        casos = [
            ({**base, "descripcion": " "}, "descripción"),
            ({**base, "costo": None}, "costo"),
            ({**base, "costo": -1}, "costo"),
            ({**base, "modalidad": "fiado"}, "modalidad"),
            ({**base, "modalidad": "apartado"}, "fecha"),
        ]
        for datos, palabra in casos:
            with self.subTest(palabra=palabra):
                with self.assertRaises(ErrorDatos) as ctx:
                    validar("repuestos", datos)
                self.assertIn(palabra, str(ctx.exception))

    def test_validacion_del_catalogo(self):
        v = validar
        bien = {"modelo": "iPhone 12", "estado": "disponible", "precio": 1500000, "bateria": {"salud": 86}}
        v("catalogo", bien)
        for malo, txt in [({**bien, "modelo": ""}, "modelo"), ({**bien, "estado": "perdido"}, "estado"),
                          ({**bien, "precio": -1}, "precio"), ({**bien, "bateria": {"salud": 120}}, "batería")]:
            with self.assertRaises(ErrorDatos, msg=txt):
                v("catalogo", malo)

    def test_validacion_de_deudas(self):
        v = validar
        bien = {"nombre": "Arriendo", "monto": 900000, "frecuencia": "mensual", "dia_pago": 5,
                "pagos": [{"periodo": "2026-12", "monto": 900000, "fecha": 1}]}
        v("deudas", bien)
        v("deudas", {"nombre": "Préstamo", "monto": 50000, "frecuencia": "unica", "vence": 10})
        for malo, txt in [({**bien, "nombre": ""}, "nombre"), ({**bien, "monto": -5}, "monto"),
                          ({**bien, "frecuencia": "anual"}, "frecuencia"), ({**bien, "dia_pago": 40}, "día"),
                          ({**bien, "pagos": [{"monto": -1}]}, "pago")]:
            with self.assertRaises(ErrorDatos, msg=txt):
                v("deudas", malo)

    def test_letras(self):
        self.assertEqual([letra_para(i) for i in (0, 1, 25, 26, 27, 51, 52)], ["A", "B", "Z", "AA", "AB", "AZ", "BA"])

    def test_vistas_para_reportes(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            base = Base(tmp / "x.db")
            d = base.emparejar(None, "PC", local=True)
            disp = base.autenticar(d["token"])
            base.sincronizar(disp, 0, [
                {"tabla": "ordenes", "id": "A1", "actualizado": 10, "datos": orden(invertido=80000)},
                {"tabla": "ventas", "id": "AV1", "actualizado": 10, "datos": {"modelo": "iPhone 11", "precio": 1100000, "costo": 900000, "comprador": {"nombre": "Luis"}}},
            ])
            fila = base.con.execute("SELECT cliente, modelo, monto, abono, invertido, estado FROM v_ordenes").fetchone()
            self.assertEqual(tuple(fila), ("Ana Pérez", "A52", 250000, 50000, 80000, "recibido"))
            v = base.con.execute("SELECT modelo, precio, costo, comprador FROM v_ventas").fetchone()
            self.assertEqual(tuple(v), ("iPhone 11", 1100000, 900000, "Luis"))
            base.cerrar()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_clave_de_desbloqueo_nunca_en_claro_en_la_base(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            base = Base(tmp / "x.db")
            disp = base.autenticar(base.emparejar(None, "PC", local=True)["token"])
            r = base.sincronizar(disp, 0, [{"tabla": "ordenes", "id": "A9", "actualizado": 10,
                                            "datos": orden(desbloqueo={"tipo": "pin", "valor": "4321"})}])
            self.assertEqual(len(r["rechazados"]), 1)
            base.cerrar()
            self.assertNotIn(b"4321", (tmp / "x.db").read_bytes())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_traslado_a_direccion_segura_y_pendientes(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            base = Base(tmp / "x.db")
            em = base.emparejar(None, "Andrew", local=True)
            andrew = base.autenticar(em["token"])
            pc = base.autenticar(base.emparejar(None, "PC", local=True)["token"])
            # Andrew avisa que le queda 1 ingreso por subir: el PC se lo muestra a los demás
            base.sincronizar(andrew, 0, [], pendientes={"ingresos": 1, "total": 3})
            yo = [d for d in base.equipo() if d["id"] == andrew["id"]][0]
            self.assertEqual((yo["pend_ingresos"], yo["pend_total"]), (1, 3))
            base.sincronizar(andrew, 0, [], pendientes={"ingresos": "x", "total": -5})
            yo = [d for d in base.equipo() if d["id"] == andrew["id"]][0]
            self.assertEqual((yo["pend_ingresos"], yo["pend_total"]), (0, 0))
            # pasa a la dirección nueva: mismo celular, token nuevo; el viejo sigue sirviendo por si la nueva falla
            codigo = base.crear_traslado(andrew["id"], {"contadores": {"contador_orden": 7}})
            r = base.usar_traslado(codigo)
            self.assertEqual(r["dispositivo"]["id"], andrew["id"])
            self.assertEqual(r["dispositivo"]["letra"], andrew["letra"])
            self.assertEqual(r["datos"]["contadores"]["contador_orden"], 7)
            self.assertEqual(base.autenticar(em["token"])["id"], andrew["id"])
            self.assertEqual(base.autenticar(r["token"])["id"], andrew["id"])
            with self.assertRaises(ErrorDatos):   # un solo uso
                base.usar_traslado(codigo)
            with self.assertRaises(ErrorDatos):
                base.usar_traslado("inventado")
            self.assertIsNotNone(pc)
            # volver a escanear el QR en otra dirección: se elige el mismo celular, nada duplicado
            cod = base.nuevo_codigo()
            nombres = [x["nombre"] for x in base.elegibles(cod)]
            self.assertIn(andrew["nombre"], nombres)
            self.assertNotIn(pc["id"], [x["id"] for x in base.elegibles(cod)])   # el PC no sale en la lista
            otra = base.emparejar(cod, "", dispositivo=andrew["id"])
            self.assertTrue(otra["reanudado"])
            self.assertEqual(otra["dispositivo"]["letra"], andrew["letra"])
            self.assertEqual(base.autenticar(otra["token"])["id"], andrew["id"])
            self.assertEqual(base.autenticar(r["token"])["id"], andrew["id"])   # los demás tokens siguen
            antes = len(base.dispositivos())
            self.assertEqual(len(base.dispositivos()), antes)
            with self.assertRaises(ErrorDatos):   # el código ya se usó
                base.elegibles(cod)
            base.revocar(andrew["id"])
            self.assertIsNone(base.autenticar(otra["token"]))   # desconectar en el Panel corta todos sus tokens
            base.cerrar()
            Base(tmp / "x.db").cerrar()   # abrir otra vez una base ya migrada no falla
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_deudas_privadas_y_cambio_de_celular(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            base = Base(tmp / "x.db")
            ana = base.autenticar(base.emparejar(None, "PC", local=True)["token"])
            luis = base.autenticar(base.emparejar(None, "Luis", local=True)["token"])
            deuda = {"nombre": "Arriendo", "monto": 900000, "frecuencia": "mensual", "dia_pago": 5, "pagos": []}
            base.sincronizar(ana, 0, [{"tabla": "deudas", "id": "D1", "actualizado": 10, "datos": deuda},
                                      {"tabla": "fotos", "id": "F1", "actualizado": 10, "datos": {"ref_tabla": "deudas", "ref_id": "D1", "tipo": "factura"}},
                                      {"tabla": "ordenes", "id": "A1", "actualizado": 10, "datos": orden()}])
            # a Luis le llega la orden, pero no la deuda de Ana ni su foto
            tablas = sorted(c["tabla"] for c in base.sincronizar(luis, 0, [])["cambios"])
            self.assertEqual(tablas, ["ordenes"])
            self.assertEqual([c["id"] for c in base.sincronizar(ana, 0, [])["cambios"] if c["tabla"] == "deudas"], ["D1"])
            # Luis no puede cambiarla
            r = base.sincronizar(luis, 0, [{"tabla": "deudas", "id": "D1", "actualizado": 20, "datos": {**deuda, "monto": 1}}])
            self.assertEqual(len(r["rechazados"]), 1)
            # Ana cambia de celular: se desconecta el viejo y nada se borra
            nuevo = base.autenticar(base.emparejar(None, "Ana nuevo", local=True)["token"])
            base.revocar(ana["id"])
            grupos = base.deudas_por_usuario()
            self.assertEqual(grupos[0]["deudas"][0]["nombre"], "Arriendo")
            self.assertEqual(base.pasar_deudas(ana["id"], nuevo["id"]), 1)
            cambios = base.sincronizar(nuevo, 0, [])["cambios"]
            self.assertEqual(sorted(c["id"] for c in cambios if c["tabla"] in ("deudas", "fotos")), ["D1", "F1"])
            d1 = next(c for c in cambios if c["id"] == "D1")
            self.assertEqual(d1["datos"]["dueno_id"], nuevo["id"])
            self.assertEqual(d1["datos"]["monto"], 900000)
            base.cerrar()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
