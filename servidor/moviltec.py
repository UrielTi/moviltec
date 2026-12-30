"""Servidor de Moviltec para el PC del taller.

- HTTP  (puerto 8780): panel del PC en http://127.0.0.1:8780/admin, la app para usar en el PC
  y la página /instalar para bajar el certificado a los celulares.
- HTTPS (puerto 8781): la app para los celulares (PWA sin conexión) y la API de sincronización.

Uso:  python servidor/moviltec.py [--sin-navegador] [--datos CARPETA]
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import mimetypes
import socket
import ssl
import sys
import threading
import time
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import actualizador  # noqa: E402
import certs  # noqa: E402
import tailscale  # noqa: E402
from datos import Base, ErrorDatos  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
WEB = RAIZ / "web"
PUERTO_HTTP, PUERTO_HTTPS = 8780, 8781
MAX_CUERPO = 12 * 1024 * 1024
VERSION = "1.8.5"

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")


def ips_locales() -> list[str]:
    ips: set[str] = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no envía nada; solo elige la interfaz de salida
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    privadas = [ip for ip in ips if ipaddress.ip_address(ip).is_private and not ip.startswith("127.")]
    return sorted(privadas, key=lambda ip: (not ip.startswith("192.168."), ip))


class Estado:
    """Estado compartido del servidor (se crea uno por proceso o por prueba)."""

    def __init__(self, carpeta_datos: Path):
        self.datos = carpeta_datos
        self.datos.mkdir(parents=True, exist_ok=True)
        self.base = Base(self.datos / "moviltec.db")
        self.fotos = self.datos / "fotos"
        self.certs = self.datos / "certs"
        self.https = False
        self.puerto_http = PUERTO_HTTP
        self.puerto_https = PUERTO_HTTPS
        self.codigo: str | None = None
        self.codigo_hora = 0.0
        self.salir = threading.Event()        # el actualizador pide reiniciar
        self.actualizacion = None             # última consulta a GitHub (se guarda 1 hora)
        self.actualizacion_hora = 0.0
        self.actualizando = False
        self.remoto = {"instalado": False, "conectado": False, "nombre": "", "ips": [], "https_activo": False,
                       "cert": None, "error": "", "revisado": False}
        self.ctx_remoto: ssl.SSLContext | None = None   # certificado de Tailscale (se elige por SNI)

    def revisar_remoto(self) -> dict:
        """Consulta Tailscale y carga su certificado para atender a los celulares que están lejos."""
        info = tailscale.consultar(self.certs)
        info["revisado"] = True
        if info.get("cert") and self.https:
            try:
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                ctx.minimum_version = ssl.TLSVersion.TLSv1_2
                ctx.load_cert_chain(str(info["cert"][0]), str(info["cert"][1]))
                self.ctx_remoto = ctx
            except (ssl.SSLError, OSError) as e:
                info["error"] = f"No se pudo cargar el certificado de Tailscale: {e}"
                self.ctx_remoto = None
        else:
            self.ctx_remoto = None
        self.remoto = info
        return info

    def remoto_listo(self) -> bool:
        return bool(self.ctx_remoto and self.remoto.get("nombre"))

    def direcciones(self) -> list[str]:
        """Direcciones por donde los celulares pueden llegar al PC (Wi-Fi del taller y Tailscale)."""
        if not self.https:
            return []
        out = [f"https://{ip}:{self.puerto_https}" for ip in ips_locales()]
        if self.remoto_listo():
            out.append(f"https://{self.remoto['nombre']}:{self.puerto_https}")
        return out

    def origen_permitido(self, origen: str) -> bool:
        """CORS: la app abierta desde una dirección del PC puede sincronizar por otra (Wi-Fi ↔ Tailscale)."""
        try:
            u = urlparse(origen)
        except ValueError:
            return False
        if u.scheme not in ("https", "http") or not u.hostname:
            return False
        propios = {"127.0.0.1", "localhost", *ips_locales(), *self.remoto.get("ips", [])}
        if self.remoto.get("nombre"):
            propios.add(self.remoto["nombre"])
        return u.hostname.lower() in propios

    def actualizacion_en_cache(self) -> dict | None:
        """Lo último que se sabe de GitHub, sin esperar: si está viejo lo refresca en segundo plano."""
        if (not self.actualizacion or time.time() - self.actualizacion_hora > 3600) and not getattr(self, "_buscando", False):
            self._buscando = True

            def buscar():
                try:
                    self.buscar_actualizacion(True)
                finally:
                    self._buscando = False
            threading.Thread(target=buscar, daemon=True).start()
        return self.actualizacion

    def buscar_actualizacion(self, forzar=False) -> dict:
        if forzar or not self.actualizacion or time.time() - self.actualizacion_hora > 3600:
            self.actualizacion = actualizador.buscar(VERSION)
            self.actualizacion_hora = time.time()
        return self.actualizacion

    def codigo_vigente(self) -> str:
        # el código es de un solo uso: si ya lo usó un celular, el QR del Panel trae uno nuevo
        if not self.codigo or time.time() - self.codigo_hora > 10 * 60 or self.base.codigo_usado(self.codigo):
            self.codigo = self.base.nuevo_codigo()
            self.codigo_hora = time.time()
        return self.codigo


def crear_manejador(est: Estado):
    class Manejador(BaseHTTPRequestHandler):
        server_version = "Moviltec/" + VERSION
        protocol_version = "HTTP/1.1"
        timeout = 30  # un celular que se va de la red no deja hilos colgados

        def log_message(self, fmt, *args):  # silencio salvo errores
            pass

        # ---------- utilidades ----------
        def _es_local(self) -> bool:
            return self.client_address[0] in ("127.0.0.1", "::1")

        def _cabeceras_comunes(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            origen = self.headers.get("Origin")
            ruta = urlparse(self.path).path
            if origen and not ruta.startswith("/api/admin") and ruta not in ("/admin", "/admin.html") \
                    and est.origen_permitido(origen):
                self.send_header("Access-Control-Allow-Origin", origen)
                self.send_header("Vary", "Origin")

        def do_OPTIONS(self):
            # pre-consulta del navegador cuando la app sincroniza por la otra dirección del PC
            p = urlparse(self.path).path
            origen = self.headers.get("Origin") or ""
            if not p.startswith("/api/") or p.startswith("/api/admin") or not est.origen_permitido(origen):
                self.send_response(403)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", origen)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Vary", "Origin")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def parse_request(self):
            self._cuerpo_leido = False   # una misma conexión atiende varias peticiones
            return super().parse_request()

        def _descartar_cuerpo(self) -> None:
            """La conexión se reutiliza (keep-alive): si se responde sin leer lo que mandó el celular (p. ej.
            un 401 a /api/sync), esos bytes quedarían pegados a la petición siguiente y la dañarían
            (página de error 501, service worker que no se instala). Se leen y se botan."""
            if getattr(self, "_cuerpo_leido", False):
                return
            self._cuerpo_leido = True
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n > MAX_CUERPO:
                self.close_connection = True
            elif n > 0:
                self.rfile.read(n)

        def _json(self, codigo: int, obj) -> None:
            self._descartar_cuerpo()
            cuerpo = json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(codigo)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(cuerpo)))
            self.send_header("Cache-Control", "no-store")
            self._cabeceras_comunes()
            self.end_headers()
            self.wfile.write(cuerpo)

        def _bytes(self, codigo: int, tipo: str, cuerpo: bytes, cache: str = "no-cache", extra=None) -> None:
            self.send_response(codigo)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Length", str(len(cuerpo)))
            self.send_header("Cache-Control", cache)
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self._cabeceras_comunes()
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(cuerpo)

        def _cuerpo(self) -> bytes:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_CUERPO:
                self._cuerpo_leido = True
                self.close_connection = True
                raise ErrorDatos("archivo demasiado grande")
            self._cuerpo_leido = True
            return self.rfile.read(n) if n else b""

        def _cuerpo_json(self) -> dict:
            try:
                v = json.loads(self._cuerpo() or b"{}")
            except json.JSONDecodeError:
                raise ErrorDatos("JSON no válido")
            if not isinstance(v, dict):
                raise ErrorDatos("se esperaba un objeto JSON")
            return v

        def _dispositivo(self):
            aut = self.headers.get("Authorization", "")
            token = aut[7:] if aut.startswith("Bearer ") else None
            return est.base.autenticar(token)

        def _archivos_app(self) -> list[str]:
            """Lo que el celular guarda para abrir la app sin el PC (todo web/ menos el Panel y el instalador)."""
            fuera = {"admin.html", "instalar.html", "sw.js"}
            return sorted("/" + a.relative_to(WEB).as_posix() for a in WEB.rglob("*")
                          if a.is_file() and a.name not in fuera and not a.name.startswith("."))

        def _estatico(self, ruta: str) -> None:
            if ruta in ("", "/"):
                ruta = "/index.html"
            archivo = (WEB / ruta.lstrip("/")).resolve()
            if WEB.resolve() not in archivo.parents or not archivo.is_file():
                return self._json(404, {"error": "No encontrado"})
            tipo = mimetypes.guess_type(archivo.name)[0] or "application/octet-stream"
            if tipo.startswith("text/") or tipo in ("application/manifest+json",):
                tipo += "; charset=utf-8"
            extra = {"Service-Worker-Allowed": "/"} if archivo.name == "sw.js" else None
            self._bytes(200, tipo, archivo.read_bytes(), "no-cache", extra)

        # ---------- rutas ----------
        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            u = urlparse(self.path)
            p = u.path
            try:
                if p == "/admin":
                    if not self._es_local():
                        return self._json(403, {"error": "El panel solo se abre en el PC del taller."})
                    return self._estatico("/admin.html")
                if p == "/api/admin/estado":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    return self._json(200, self._estado_admin())
                if p == "/api/admin/deudas":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    return self._json(200, {"usuarios": est.base.deudas_por_usuario(),
                                            "dispositivos": [d for d in est.base.equipo() if not d["revocado"]]})
                if p == "/api/admin/actualizacion":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    forzar = "forzar" in parse_qs(u.query)
                    return self._json(200, {**est.buscar_actualizacion(forzar), "actual": VERSION})
                if p == "/ca.crt":
                    ca = est.certs / "moviltec-ca.crt"
                    if not ca.exists():
                        return self._json(404, {"error": "No hay certificado (falta openssl)."})
                    return self._bytes(200, "application/x-x509-ca-cert", ca.read_bytes(), "no-cache",
                                       {"Content-Disposition": 'attachment; filename="moviltec-ca.crt"'})
                if p == "/instalar":
                    return self._estatico("/instalar.html")
                if p == "/api/info":   # sin token: la app abierta por http pregunta si ya hay dirección segura
                    return self._json(200, {"https": bool(est.https), "direcciones": est.direcciones(), "version": VERSION})
                if p == "/api/app":
                    return self._json(200, {"version": VERSION, "archivos": self._archivos_app()})
                if p == "/api/ping":
                    disp = self._dispositivo()
                    return self._json(200 if disp else 401, {"ok": bool(disp), "hora_servidor": int(time.time() * 1000),
                                                             "version": VERSION})
                if p.startswith("/api/fotos/"):
                    disp = self._dispositivo()
                    if not disp:
                        return self._json(401, {"error": "Dispositivo no emparejado"})
                    r = est.base.archivo(est.fotos, p.rsplit("/", 1)[-1])
                    if not r:
                        return self._json(404, {"error": "Foto no encontrada en el PC"})
                    return self._bytes(200, r[0], r[1], "private, max-age=31536000, immutable")
                if p.startswith("/api/"):
                    return self._json(404, {"error": "No encontrado"})
                return self._estatico(p)
            except (ConnectionError, ssl.SSLError):
                pass

        def do_POST(self):
            p = urlparse(self.path).path
            try:
                if p == "/api/emparejar":
                    d = self._cuerpo_json()
                    return self._json(200, est.base.emparejar(d.get("codigo"), d.get("nombre", ""), dispositivo=d.get("dispositivo")))
                if p == "/api/emparejar/elegir":
                    d = self._cuerpo_json()
                    return self._json(200, {"dispositivos": est.base.elegibles(d.get("codigo"))})
                if p == "/api/emparejar-local":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    d = self._cuerpo_json()
                    return self._json(200, est.base.emparejar(None, d.get("nombre") or "PC", local=True))
                if p == "/api/admin/remoto":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    est.revisar_remoto()
                    return self._json(200, self._estado_admin())
                if p == "/api/admin/pasar-deudas":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    d = self._cuerpo_json()
                    return self._json(200, {"pasadas": est.base.pasar_deudas(str(d.get("de") or ""), str(d.get("a") or ""))})
                if p == "/api/admin/codigo":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    est.codigo = None
                    return self._json(200, self._estado_admin())
                if p == "/api/admin/actualizar":
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    if est.actualizando:
                        return self._json(409, {"error": "Ya se está actualizando"})
                    info = est.buscar_actualizacion(forzar=True)
                    if not info.get("hay"):
                        return self._json(400, {"error": info.get("error") or "Ya tienes la última versión"})
                    est.actualizando = True
                    try:
                        cambiados = actualizador.descargar_e_instalar(info["etiqueta"], RAIZ)
                    except Exception as e:  # noqa: BLE001
                        est.actualizando = False
                        return self._json(500, {"error": f"No se pudo actualizar: {e}. Moviltec sigue igual."})
                    # responder primero y luego cerrar: iniciar.bat lo abre de nuevo con la versión nueva
                    threading.Timer(0.8, est.salir.set).start()
                    return self._json(200, {"ok": True, "version": info["version"], "cambiados": len(cambiados)})
                if p.startswith("/api/admin/revocar/"):
                    if not self._es_local():
                        return self._json(403, {"error": "Solo desde el PC"})
                    est.base.revocar(p.rsplit("/", 1)[-1])
                    return self._json(200, {"ok": True})
                if p == "/api/traslado":
                    disp = self._dispositivo()
                    if not disp:
                        return self._json(401, {"error": "Dispositivo no emparejado o revocado"})
                    d = self._cuerpo_json()
                    datos = {"contadores": {k: int(v) for k, v in (d.get("contadores") or {}).items()
                                            if str(k).startswith("contador_") and str(v).isdigit()}}
                    return self._json(200, {"codigo": est.base.crear_traslado(disp["id"], datos)})
                if p == "/api/traslado/usar":
                    d = self._cuerpo_json()
                    return self._json(200, est.base.usar_traslado(d.get("codigo")))
                if p == "/api/sync":
                    disp = self._dispositivo()
                    if not disp:
                        return self._json(401, {"error": "Dispositivo no emparejado o revocado"})
                    d = self._cuerpo_json()
                    r = est.base.sincronizar(disp, int(d.get("desde") or 0), d.get("cambios") or [],
                                             self.client_address[0], d.get("pendientes"), d.get("app"))
                    r["direcciones"] = est.direcciones()
                    r["equipo"] = est.base.equipo()
                    r["version"] = VERSION
                    a = est.actualizacion_en_cache()
                    if a and a.get("version"):
                        r["ultima_version"] = a["version"]
                    return self._json(200, r)
                return self._json(404, {"error": "No encontrado"})
            except ErrorDatos as e:
                return self._json(400, {"error": str(e)})
            except (ConnectionError, ssl.SSLError):
                pass

        def do_PUT(self):
            p = urlparse(self.path).path
            try:
                if p.startswith("/api/fotos/"):
                    disp = self._dispositivo()
                    if not disp:
                        return self._json(401, {"error": "Dispositivo no emparejado"})
                    mime = (self.headers.get("Content-Type") or "").split(";")[0].strip()
                    nuevo = est.base.guardar_archivo(est.fotos, p.rsplit("/", 1)[-1], mime, self._cuerpo())
                    return self._json(201 if nuevo else 200, {"ok": True, "nuevo": nuevo})
                return self._json(404, {"error": "No encontrado"})
            except ErrorDatos as e:
                return self._json(400, {"error": str(e)})
            except (ConnectionError, ssl.SSLError):
                pass

        def _estado_admin(self) -> dict:
            ips = ips_locales()
            codigo = est.codigo_vigente()
            esquema, puerto = ("https", est.puerto_https) if est.https else ("http", est.puerto_http)
            urls = [f"{esquema}://{ip}:{puerto}/?emparejar={codigo}" for ip in ips]
            if est.remoto_listo():
                # Tailscale primero: su nombre no cambia aunque el router le dé otra IP al PC, sirve en el
                # taller y afuera, y su certificado es público (la app funciona sin conexión sin instalar nada)
                urls.insert(0, f"https://{est.remoto['nombre']}:{est.puerto_https}/?emparejar={codigo}")
            qr = ""
            try:
                import segno
                if urls:
                    qr = segno.make(urls[0], error="m").svg_data_uri(scale=6, dark="#000", light="#fff", border=2)
                qr_ca = segno.make(f"http://{ips[0]}:{est.puerto_http}/instalar", error="m").svg_data_uri(
                    scale=4, dark="#000", light="#fff", border=2) if ips else ""
            except ImportError:
                qr_ca = ""
            return {
                "version": VERSION, "ips": ips, "https": est.https,
                "puertos": {"http": est.puerto_http, "https": est.puerto_https},
                "codigo": codigo, "urls": urls, "qr_svg": qr, "qr_instalar_svg": qr_ca,
                "url_instalar": f"http://{ips[0]}:{est.puerto_http}/instalar" if ips else "",
                "dispositivos": est.base.dispositivos(), "registro": est.base.registro_sync(), "choques": est.base.choques(),
                "totales": {t: est.base.contar(t) for t in ("ordenes", "ventas", "fotos", "eventos")},
                "seq": est.base.seq_actual(),
                "remoto": {k: v for k, v in est.remoto.items() if k != "cert"} | {
                    "listo": est.remoto_listo(),
                    "url": f"https://{est.remoto['nombre']}:{est.puerto_https}/" if est.remoto_listo() else "",
                },
            }

    return Manejador


class ServidorHilos(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def handle_error(self, request, client_address):
        # clientes que cortan, HTTP plano en el puerto HTTPS, certificado aún no confiado, etc.
        if not isinstance(sys.exc_info()[1], (ConnectionError, ssl.SSLError, TimeoutError, OSError)):
            super().handle_error(request, client_address)


def _escuchar(manejador, puerto: int, max_intentos: int = 20, esperar: float = 0) -> ServidorHilos:
    # tras actualizar, el proceso anterior acaba de soltar el puerto: esperarlo para no cambiar la dirección
    fin = time.time() + esperar
    while time.time() < fin:
        try:
            return ServidorHilos(("0.0.0.0", puerto), manejador)
        except OSError:
            time.sleep(0.5)
    for i in range(max_intentos):
        try:
            return ServidorHilos(("0.0.0.0", puerto + i * 2), manejador)
        except OSError:
            continue
    raise OSError(f"No hay puertos libres desde {puerto}")


def ya_abierto(puerto: int) -> bool:
    """¿Hay un Moviltec atendiendo ya en este PC?"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{puerto}/api/info", timeout=2) as r:
            return "version" in json.loads(r.read().decode("utf-8"))
    except Exception:  # noqa: BLE001
        return False


def iniciar(carpeta_datos: Path, puerto_http: int = PUERTO_HTTP, puerto_https: int = PUERTO_HTTPS,
            usar_https: bool = True, esperar_puertos: float = 0,
            revisar_remoto: bool = True) -> tuple[Estado, list[ServidorHilos]]:
    est = Estado(carpeta_datos)
    manejador = crear_manejador(est)
    srv_http = _escuchar(manejador, puerto_http, esperar=esperar_puertos)
    est.puerto_http = srv_http.server_address[1]
    servidores = [srv_http]
    if usar_https:
        par = None
        try:
            par = certs.asegurar(est.certs, ips_locales())
        except Exception as e:  # noqa: BLE001
            print("Aviso: no se pudo crear el certificado HTTPS:", e)
        if par:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.minimum_version = ssl.TLSVersion.TLSv1_2
            ctx.load_cert_chain(str(par[0]), str(par[1]))

            def elegir_certificado(sock, nombre, _ctx):
                # el nombre de Tailscale (*.ts.net) usa su certificado público; el Wi-Fi, el del taller
                if nombre and est.ctx_remoto and nombre.lower() == est.remoto.get("nombre"):
                    sock.context = est.ctx_remoto
            ctx.sni_callback = elegir_certificado
            srv_https = _escuchar(manejador, puerto_https, esperar=esperar_puertos)
            srv_https.socket = ctx.wrap_socket(srv_https.socket, server_side=True, do_handshake_on_connect=False)
            est.puerto_https = srv_https.server_address[1]
            est.https = True
            servidores.append(srv_https)
    for s in servidores:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    if est.https and revisar_remoto:
        def vigilar_remoto():
            while True:   # Tailscale puede conectarse después; el certificado se renueva solo
                try:
                    est.revisar_remoto()
                except Exception as e:  # noqa: BLE001
                    est.remoto["error"] = str(e)
                time.sleep(600 if not est.remoto_listo() else 12 * 3600)
        threading.Thread(target=vigilar_remoto, daemon=True).start()
    return est, servidores


def main():
    ap = argparse.ArgumentParser(description="Servidor de Moviltec")
    ap.add_argument("--datos", default=str(RAIZ / "datos"))
    ap.add_argument("--sin-navegador", action="store_true")
    ap.add_argument("--sin-https", action="store_true")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
    marca = Path(a.datos) / ".reiniciando"          # viene de una actualización: no abrir otra pestaña
    reinicio = marca.exists()
    marca.unlink(missing_ok=True)
    if not reinicio and ya_abierto(PUERTO_HTTP):
        print("Moviltec ya está abierto en este PC. Usa esa ventana (no hace falta abrirlo dos veces).")
        if not a.sin_navegador:
            webbrowser.open(f"http://127.0.0.1:{PUERTO_HTTP}/admin")
        time.sleep(4)
        return
    # si el puerto está ocupado, se espera a que se libere: cambiar de puerto deja a los celulares sin el PC
    est, servidores = iniciar(Path(a.datos), usar_https=not a.sin_https, esperar_puertos=15 if reinicio else 30)
    if est.puerto_http != PUERTO_HTTP or (est.https and est.puerto_https != PUERTO_HTTPS):
        print("AVISO: otro programa ocupa el puerto de Moviltec. Los celulares no verán el PC hasta cerrarlo y abrir Moviltec otra vez.")
    ips = ips_locales()
    print(f"Moviltec {VERSION} funcionando")
    print(f"  Panel del PC:    http://127.0.0.1:{est.puerto_http}/admin")
    print(f"  App en este PC:  http://127.0.0.1:{est.puerto_http}/")
    for ip in ips:
        if est.https:
            print(f"  Celulares:       https://{ip}:{est.puerto_https}/")
        print(f"  Certificado:     http://{ip}:{est.puerto_http}/instalar")
    if not est.https:
        print("  Aviso: sin HTTPS. Los celulares no podrán trabajar sin conexión. Instala Git para Windows (trae openssl).")
    print("Cierra esta ventana o presiona Ctrl+C para detenerlo.")
    if not a.sin_navegador and not reinicio:
        webbrowser.open(f"http://127.0.0.1:{est.puerto_http}/admin")
    try:
        while not est.salir.wait(1):
            pass
    except KeyboardInterrupt:
        return
    print("Actualizado. Reiniciando Moviltec...")
    marca.parent.mkdir(parents=True, exist_ok=True)
    marca.write_text("1")
    for s in servidores:
        s.shutdown()
        s.server_close()
    sys.exit(actualizador.REINICIAR)


if __name__ == "__main__":
    main()
