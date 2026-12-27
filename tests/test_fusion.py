"""Dos celulares cambian el mismo registro sin verse: no se pierde lo que cambió cada uno."""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "servidor"))
from datos import Base  # noqa: E402
from fusion import fusionar  # noqa: E402

ORDEN = {"numero": "A-0001", "estado": "recibido", "cliente": {"nombre": "Lucia", "whatsapp": "3158979596"},
         "equipo": {"marca": "Samsung", "modelo": "A15"}, "falla": "Pantalla", "monto": 300000, "abono": 120000,
         "fallas": ["Pantalla rota"], "ajustes_precio": []}


class PruebasFusion(unittest.TestCase):
    def test_campos_distintos_se_unen(self):
        mia = {**ORDEN, "diagnostico": "Flex dañado"}
        suya = {**ORDEN, "estado": "en_reparacion", "cliente": {**ORDEN["cliente"], "correo": "a@b.co"}}
        r, ch = fusionar("ordenes", ORDEN, suya, mia, mia_gana=True)
        self.assertEqual(ch, [])
        self.assertEqual(r["diagnostico"], "Flex dañado")
        self.assertEqual(r["estado"], "en_reparacion")
        self.assertEqual(r["cliente"]["correo"], "a@b.co")

    def test_mismo_campo_distinto_es_choque_y_se_anota_lo_perdido(self):
        mia = {**ORDEN, "estado": "listo"}
        suya = {**ORDEN, "estado": "demorado", "motivo_demora": "Sin repuesto"}
        r, ch = fusionar("ordenes", ORDEN, suya, mia, mia_gana=True)
        self.assertEqual(r["estado"], "listo")
        self.assertEqual(r["motivo_demora"], "Sin repuesto")
        self.assertEqual(ch, [{"campo": "estado", "ganador": "listo", "perdido": "demorado", "gano_celular": True}])

    def test_abonos_de_dos_celulares_se_suman(self):
        r, _ = fusionar("ordenes", ORDEN, {**ORDEN, "abono": 150000}, {**ORDEN, "abono": 170000}, True)
        self.assertEqual(r["abono"], 200000)   # 120.000 + 30.000 + 50.000

    def test_listas_juntan_lo_agregado_y_quitan_lo_quitado(self):
        base = {**ORDEN, "fallas": ["Pantalla rota", "Batería"]}
        mia = {**base, "fallas": ["Pantalla rota", "Batería", "Cámara"]}
        suya = {**base, "fallas": ["Pantalla rota"]}           # el otro quitó Batería
        r, ch = fusionar("ordenes", base, suya, mia, False)
        self.assertEqual(ch, [])
        self.assertEqual(r["fallas"], ["Pantalla rota", "Cámara"])

    def test_campo_borrado_por_uno_y_otro_no_lo_toco(self):
        base = {**ORDEN, "diagnostico": "x"}
        mia = {k: v for k, v in base.items() if k != "diagnostico"}
        r, ch = fusionar("ordenes", base, base, mia, False)
        self.assertNotIn("diagnostico", r)
        self.assertEqual(ch, [])


class PruebasSyncConBase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.b = Base(self.tmp / "m.db")
        self.ipad = self.b.autenticar(self.b.emparejar(self.b.nuevo_codigo(), "iPad")["token"])
        self.cel = self.b.autenticar(self.b.emparejar(self.b.nuevo_codigo(), "Celular")["token"])
        self.b.sincronizar(self.ipad, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 1000, "por": "x", "datos": ORDEN}])

    def tearDown(self):
        self.b.cerrar()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def actual(self):
        f = self.b.con.execute("SELECT datos, actualizado FROM registros WHERE id='Aord1'").fetchone()
        return json.loads(f["datos"]), f["actualizado"]

    def test_dos_celulares_sin_conexion_cambian_cosas_distintas(self):
        # el iPad (sin conexión) pone el diagnóstico; el celular cambia el estado y sube primero
        self.b.sincronizar(self.cel, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 3000, "por": "x",
                                          "datos": {**ORDEN, "estado": "listo"}, "base": ORDEN}])
        r = self.b.sincronizar(self.ipad, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 2000, "por": "x",
                                               "datos": {**ORDEN, "diagnostico": "Flex"}, "base": ORDEN}])
        datos, act = self.actual()
        self.assertEqual((datos["estado"], datos["diagnostico"]), ("listo", "Flex"))
        self.assertGreater(act, 3000)                    # versión nueva: les llega a los dos
        self.assertEqual(r["choques"], [])
        self.assertTrue(any(c["id"] == "Aord1" and c["datos"]["diagnostico"] == "Flex" for c in r["cambios"]))

    def test_reloj_atrasado_no_pierde_el_cambio(self):
        # el celular tiene la hora atrasada, pero editó sobre la última versión: su cambio vale
        self.b.sincronizar(self.cel, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 500, "por": "x",
                                          "datos": {**ORDEN, "estado": "listo"}, "base": ORDEN}])
        self.assertEqual(self.actual()[0]["estado"], "listo")

    def test_choque_queda_anotado_para_el_panel(self):
        self.b.sincronizar(self.cel, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 3000, "por": "x",
                                          "datos": {**ORDEN, "monto": 350000}, "base": ORDEN}])
        r = self.b.sincronizar(self.ipad, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 2000, "por": "x",
                                               "datos": {**ORDEN, "monto": 280000}, "base": ORDEN}])
        self.assertEqual(self.actual()[0]["monto"], 350000)    # gana el más nuevo
        self.assertEqual(r["choques"][0]["campo"], "monto")
        ch = self.b.choques()[0]
        self.assertEqual((ch["numero"], ch["campo"], ch["ganador"], ch["perdido"], ch["gano"], ch["perdio"]),
                         ("A-0001", "monto", 350000, 280000, "Celular", "iPad"))

    def test_celular_viejo_no_devuelve_un_registro_a_como_estaba(self):
        # G-0001: se entregó en el iPad; un celular con la app vieja manda su copia de cuando estaba "Listo"
        self.b.sincronizar(self.ipad, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 2000, "por": "x",
                                           "datos": {**ORDEN, "estado": "entregado", "abono": 300000}, "base": ORDEN}])
        r = self.b.sincronizar(self.cel, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 9000, "por": "x",
                                              "datos": {**ORDEN, "estado": "listo", "tecnico": "Ciro"}}])
        datos, _ = self.actual()
        self.assertEqual((datos["estado"], datos["abono"]), ("entregado", 300000))     # no se pisó
        self.assertEqual(len(r["rechazados"]), 1)
        self.assertTrue(any(c["id"] == "Aord1" and c["datos"]["estado"] == "entregado" for c in r["cambios"]))  # le llega lo del PC
        campos = {c["campo"]: c["perdido"] for c in self.b.choques()}
        self.assertEqual(campos.get("tecnico"), "Ciro")                                   # lo suyo queda anotado

    def test_sin_base_el_mismo_celular_sigue_editando_lo_suyo(self):
        r = self.b.sincronizar(self.ipad, 0, [{"tabla": "ordenes", "id": "Aord1", "actualizado": 5000, "por": "x",
                                               "datos": {**ORDEN, "estado": "listo"}}])
        self.assertEqual(r["resultado"]["actualizado"], 1)
        self.assertEqual(self.actual()[0]["estado"], "listo")


if __name__ == "__main__":
    unittest.main()
