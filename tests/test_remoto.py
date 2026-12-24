"""Conexión a distancia (Tailscale), CORS entre direcciones del PC y pagos."""
import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "servidor"))
import moviltec  # noqa: E402
import tailscale  # noqa: E402
from datos import ErrorDatos, validar  # noqa: E402

PUERTO = 18890

ESTADO_TS = {
    "BackendState": "Running",
    "Self": {"DNSName": "pc-taller.tail1234.ts.net.", "TailscaleIPs": ["100.101.102.103", "fd7a:115c::1"]},
    "CertDomains": ["pc-taller.tail1234.ts.net"],
}


class PruebasTailscale(unittest.TestCase):
    def test_lee_el_estado(self):
        e = tailscale.leer_estado(json.dumps(ESTADO_TS))
        self.assertEqual(e, {"conectado": True, "estado": "Running", "nombre": "pc-taller.tail1234.ts.net",
                             "ips": ["100.101.102.103"], "https_activo": True})
        sin_https = tailscale.leer_estado(json.dumps({**ESTADO_TS, "CertDomains": None}))
        self.assertFalse(sin_https["https_activo"])
        self.assertFalse(tailscale.leer_estado(json.dumps({"BackendState": "NeedsLogin"}))["conectado"])

    def test_certificado_se_pide_una_vez_y_se_renueva(self):
        tmp = Path(tempfile.mkdtemp())
        llamadas = []

        def falso(exe, *args, espera=10):
            llamadas.append(args)
            Path(args[2]).write_text("CERT")
            Path(args[4]).write_text("KEY")
            return subprocess.CompletedProcess(args, 0, "", "")
        original = tailscale._run
        tailscale._run = falso
        try:
            crt, key = tailscale.asegurar_cert("ts", tmp, "pc.ts.net")
            self.assertEqual(crt.read_text(), "CERT")
            tailscale.asegurar_cert("ts", tmp, "pc.ts.net")
            self.assertEqual(len(llamadas), 1, "si está vigente no se pide otra vez")
            tailscale.asegurar_cert("ts", tmp, "pc.ts.net", ahora=time.time() + 40 * 86400)
            self.assertEqual(len(llamadas), 2, "a los 30 días se renueva")
            tailscale.asegurar_cert("ts", tmp, "otro.ts.net")
            self.assertEqual(len(llamadas), 3, "si cambia el nombre se pide de nuevo")
        finally:
            tailscale._run = original
            shutil.rmtree(tmp, ignore_errors=True)

    def test_error_de_tailscale_se_explica(self):
        def falla(exe, *args, espera=10):
            return subprocess.CompletedProcess(args, 1, "", "500 Internal Server Error\nyour Tailscale account does not support getting TLS certs")
        original = tailscale._run
        tailscale._run = falla
        try:
            with self.assertRaises(RuntimeError) as ctx:
                tailscale.asegurar_cert("ts", Path(tempfile.mkdtemp()), "pc.ts.net")
            self.assertIn("TLS certs", str(ctx.exception))
        finally:
            tailscale._run = original


class PruebasCors(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="moviltec-remoto-"))
        cls.est, cls.servidores = moviltec.iniciar(cls.tmp, PUERTO, PUERTO + 1, usar_https=False, revisar_remoto=False)
        cls.est.remoto.update(nombre="pc-taller.tail1234.ts.net", ips=["100.101.102.103"])
        cls.url = f"http://127.0.0.1:{cls.est.puerto_http}"

    @classmethod
    def tearDownClass(cls):
        for s in cls.servidores:
            s.shutdown()
            s.server_close()
        cls.est.base.cerrar()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def pedir(self, metodo, ruta, cabeceras=None, cuerpo=None):
        req = urllib.request.Request(self.url + ruta, method=metodo, headers=cabeceras or {},
                                     data=json.dumps(cuerpo).encode() if cuerpo is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def test_origenes_permitidos(self):
        p = self.est.origen_permitido
        self.assertTrue(p("https://pc-taller.tail1234.ts.net:8781"))
        self.assertTrue(p("https://100.101.102.103:8781"))
        self.assertTrue(p("http://127.0.0.1:8780"))
        self.assertFalse(p("https://sitio-malo.com"))
        self.assertFalse(p("null"))
        self.assertFalse(p("file://"))

    def test_preconsulta_desde_la_otra_direccion_del_pc(self):
        origen = "https://pc-taller.tail1234.ts.net:8781"
        st, h, _ = self.pedir("OPTIONS", "/api/sync", {"Origin": origen, "Access-Control-Request-Method": "POST",
                                                        "Access-Control-Request-Headers": "authorization,content-type"})
        self.assertEqual(st, 204)
        self.assertEqual(h.get("Access-Control-Allow-Origin"), origen)
        self.assertIn("Authorization", h.get("Access-Control-Allow-Headers", ""))
        self.assertIn("PUT", h.get("Access-Control-Allow-Methods", ""))

    def test_sitio_ajeno_y_panel_no_reciben_cors(self):
        st, h, _ = self.pedir("OPTIONS", "/api/sync", {"Origin": "https://sitio-malo.com"})
        self.assertEqual(st, 403)
        st, h, _ = self.pedir("OPTIONS", "/api/admin/estado", {"Origin": "https://pc-taller.tail1234.ts.net:8781"})
        self.assertEqual(st, 403)
        st, h, _ = self.pedir("GET", "/api/ping", {"Origin": "https://sitio-malo.com"})
        self.assertNotIn("Access-Control-Allow-Origin", h)

    def test_respuesta_lleva_cors_y_el_sync_avisa_las_direcciones(self):
        codigo = self.est.base.nuevo_codigo()
        st, _, b = self.pedir("POST", "/api/emparejar", {"Content-Type": "application/json"}, {"codigo": codigo, "nombre": "Lejos"})
        token = json.loads(b)["token"]
        origen = "https://pc-taller.tail1234.ts.net:8781"
        st, h, b = self.pedir("POST", "/api/sync", {"Origin": origen, "Authorization": "Bearer " + token,
                                                     "Content-Type": "application/json"}, {"desde": 0, "cambios": []})
        self.assertEqual(st, 200)
        self.assertEqual(h.get("Access-Control-Allow-Origin"), origen)
        self.assertIn("direcciones", json.loads(b))

    def test_direcciones_incluyen_tailscale_solo_con_certificado(self):
        self.est.https, self.est.puerto_https = True, 8781
        try:
            self.assertFalse(any("ts.net" in d for d in self.est.direcciones()))
            self.est.ctx_remoto = object()
            self.assertIn("https://pc-taller.tail1234.ts.net:8781", self.est.direcciones())
        finally:
            self.est.https, self.est.ctx_remoto = False, None

    def test_panel_muestra_estado_remoto(self):
        st, _, b = self.pedir("GET", "/api/admin/estado")
        r = json.loads(b)["remoto"]
        self.assertIn("listo", r)
        self.assertNotIn("cert", r)


class PruebasPagos(unittest.TestCase):
    def test_pago_debe_ser_numero(self):
        validar("eventos", {"orden_id": "A1", "pago_monto": 50000, "pago_metodo": "Nequi"})
        for malo in (-1, "cien", True):
            with self.assertRaises(ErrorDatos):
                validar("eventos", {"orden_id": "A1", "pago_monto": malo})


if __name__ == "__main__":
    unittest.main()
