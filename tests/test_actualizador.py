"""Pruebas del actualizador: compara versiones, instala solo lo que cambió y nunca toca los datos."""
import io
import json
import re
import shutil
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "servidor"))

import actualizador as A  # noqa: E402
import moviltec  # noqa: E402


def zip_de(archivos: dict, prefijo="moviltec-1.1.0/") -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for nombre, contenido in archivos.items():
            z.writestr(prefijo + nombre if prefijo is not None else nombre, contenido)
    return b.getvalue()


BASICO = {"servidor/moviltec.py": 'VERSION = "1.1.0"\n'}


class TestVersiones(unittest.TestCase):
    def test_compara_versiones(self):
        self.assertGreater(A.numero("v1.10.0"), A.numero("1.9.3"))
        with self.assertRaises(A.ErrorActualizacion):
            A.numero("v1.1")

    def test_buscar(self):
        pedir = lambda url, lim: json.dumps({"tag_name": "v1.2.0", "body": "Arreglos"}).encode()
        r = A.buscar("1.1.0", pedir)
        self.assertEqual((r["hay"], r["version"], r["notas"]), (True, "1.2.0", "Arreglos"))
        self.assertFalse(A.buscar("1.2.0", pedir)["hay"])

    def test_encuentra_etiqueta_sin_release(self):
        def pedir(url, lim):
            if "tags" in url:
                return json.dumps([{"name": "v1.6.2"}, {"name": "v1.10.0"}, {"name": "prueba"}, {"name": "v1.3.1"}]).encode()
            return json.dumps({"tag_name": "v1.3.1", "body": "Viejo"}).encode()
        r = A.buscar("1.3.1", pedir)
        self.assertEqual((r["hay"], r["etiqueta"], r["version"]), (True, "v1.10.0", "1.10.0"))
        self.assertFalse(A.buscar("1.10.0", pedir)["hay"])

        def sin_release(url, lim):
            if "tags" in url:
                return json.dumps([{"name": "v1.6.3"}]).encode()
            raise OSError("404")
        self.assertEqual(A.buscar("1.6.2", sin_release)["etiqueta"], "v1.6.3")

    def test_sin_internet_no_rompe(self):
        def falla(url, lim):
            raise OSError("sin red")
        r = A.buscar("1.1.0", falla)
        self.assertFalse(r["hay"])
        self.assertIn("internet", r["error"])

    def test_url_solo_de_etiquetas_validas(self):
        self.assertEqual(A.url_zip("v1.2.0"), "https://github.com/UrielTi/moviltec/archive/refs/tags/v1.2.0.zip")
        with self.assertRaises(A.ErrorActualizacion):
            A.url_zip("v1.2.0/../../otra")

    def test_el_celular_se_actualiza_con_el_pc(self):
        # el service worker baja la versión que diga el PC (/api/app); no lleva la versión escrita
        sw = (RAIZ / "web" / "sw.js").read_text(encoding="utf-8")
        self.assertIn("/api/app", sw)
        self.assertNotIn(f"moviltec-v{moviltec.VERSION}'", sw)


class TestInstalar(unittest.TestCase):
    def setUp(self):
        self.raiz = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.raiz, ignore_errors=True)
        (self.raiz / "servidor").mkdir()
        (self.raiz / "servidor" / "moviltec.py").write_text('VERSION = "1.0.0"\n')
        (self.raiz / "web").mkdir()
        (self.raiz / "web" / "igual.js").write_text("igual")
        (self.raiz / "datos").mkdir()
        (self.raiz / "datos" / "moviltec.db").write_text("DATOS DEL TALLER")
        (self.raiz / "iniciar.bat").write_text("viejo")

    def test_instala_solo_lo_que_cambio_y_no_toca_datos(self):
        z = zip_de({**BASICO, "web/igual.js": "igual", "web/nuevo.js": "nuevo",
                    "datos/moviltec.db": "BORRADO", ".git/config": "x", "iniciar.bat": "nuevo"})
        cambiados = A.instalar(z, self.raiz)
        self.assertEqual(cambiados, ["servidor/moviltec.py", "web/nuevo.js"])
        self.assertIn("1.1.0", (self.raiz / "servidor" / "moviltec.py").read_text())
        self.assertEqual((self.raiz / "datos" / "moviltec.db").read_text(), "DATOS DEL TALLER")
        self.assertFalse((self.raiz / ".git").exists())
        self.assertEqual((self.raiz / "iniciar.bat").read_text(), "viejo", "el .bat está corriendo: no se cambia")
        self.assertEqual(list(self.raiz.rglob("*.nuevo")), [])

    def test_rechaza_rutas_peligrosas_sin_cambiar_nada(self):
        for malo in ("../fuera.txt", "web/../../fuera.txt"):
            with self.subTest(malo=malo):
                with self.assertRaises(A.ErrorActualizacion):
                    A.instalar(zip_de({**BASICO, malo: "x"}), self.raiz)
                self.assertIn("1.0.0", (self.raiz / "servidor" / "moviltec.py").read_text())
        self.assertFalse((self.raiz.parent / "fuera.txt").exists())

    def test_rechaza_lo_que_no_es_moviltec(self):
        with self.assertRaises(A.ErrorActualizacion):
            A.instalar(zip_de({"README.md": "otra cosa"}), self.raiz)
        with self.assertRaises(A.ErrorActualizacion):
            A.instalar(b"no es zip", self.raiz)

    def test_descarga_de_la_etiqueta(self):
        pedidas = []
        def pedir(url, lim):
            pedidas.append(url)
            return zip_de(BASICO)
        A.descargar_e_instalar("v1.1.0", self.raiz, pedir)
        self.assertEqual(pedidas, ["https://github.com/UrielTi/moviltec/archive/refs/tags/v1.1.0.zip"])


class TestBat(unittest.TestCase):
    def test_iniciar_bat_reinicia_tras_actualizar(self):
        bat = (RAIZ / "iniciar.bat").read_text(encoding="utf-8")
        self.assertRegex(bat, rf"if %errorlevel%=={A.REINICIAR}")
        self.assertIn("goto inicio", bat)
        self.assertTrue(re.search(r"\r\n", (RAIZ / "iniciar.bat").read_bytes().decode()), "un .bat necesita fin de línea CRLF")


if __name__ == "__main__":
    unittest.main()
