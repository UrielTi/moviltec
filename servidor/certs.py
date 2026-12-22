"""Certificados HTTPS para la red local.

Los celulares solo permiten service worker (app sin conexión), cámara y cifrado del navegador
en un "contexto seguro" (HTTPS). En la red del taller no hay un dominio público, así que el PC
crea su propia autoridad (CA) una sola vez. Cada celular instala ese certificado CA y desde ahí
confía en el servidor del PC.

- La CA queda **restringida** (nameConstraints) a direcciones IP privadas y al nombre
  `moviltec.local`: aunque alguien robara su llave, no serviría para suplantar sitios de internet.
- El certificado del servidor se rehace solo cuando cambia la IP del PC; la CA no cambia, así que
  los celulares no tienen que volver a instalar nada.
- Usa `openssl` (viene con Git para Windows). Si no está, el servidor arranca solo en HTTP.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

CANDIDATOS = [
    r"C:\Program Files\Git\usr\bin\openssl.exe",
    r"C:\Program Files\Git\mingw64\bin\openssl.exe",
    r"C:\Program Files\Git\ucrt64\bin\openssl.exe",
    r"C:\Program Files\OpenSSL-Win64\bin\openssl.exe",
]


def buscar_openssl() -> str | None:
    encontrado = shutil.which("openssl")
    if encontrado:
        return encontrado
    for c in CANDIDATOS:
        if Path(c).exists():
            return c
    return None


def _run(openssl: str, *args: str) -> None:
    subprocess.run([openssl, *args], check=True, capture_output=True,
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def asegurar(carpeta: Path, ips: list[str]) -> tuple[Path, Path] | None:
    """Devuelve (cert_servidor, llave_servidor) válidos para `ips`, creándolos si hace falta."""
    openssl = buscar_openssl()
    if not openssl:
        return None
    carpeta.mkdir(parents=True, exist_ok=True)
    ca_crt, ca_key = carpeta / "moviltec-ca.crt", carpeta / "moviltec-ca.key"
    srv_crt, srv_key = carpeta / "servidor.crt", carpeta / "servidor.key"
    info = carpeta / "servidor.json"
    ips = sorted(set(ips + ["127.0.0.1"]))

    if not (ca_crt.exists() and ca_key.exists()):
        with tempfile.TemporaryDirectory() as tmp:
            ext = Path(tmp) / "ca.ext"
            ext.write_text(
                "[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n"
                "[dn]\nCN=Moviltec CA local\nO=Moviltec\n"
                "[v3]\nbasicConstraints=critical,CA:TRUE,pathlen:0\n"
                "keyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n"
                "nameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,"
                "permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,"
                "permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:moviltec.local\n",
                encoding="ascii")
            _run(openssl, "req", "-x509", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
                 "-nodes", "-keyout", str(ca_key), "-out", str(ca_crt), "-days", "3650",
                 "-config", str(ext), "-extensions", "v3")
        if srv_crt.exists():
            srv_crt.unlink()

    actual = json.loads(info.read_text()) if info.exists() else {}
    if srv_crt.exists() and srv_key.exists() and actual.get("ips") == ips:
        return srv_crt, srv_key

    with tempfile.TemporaryDirectory() as tmp:
        csr, ext = Path(tmp) / "srv.csr", Path(tmp) / "srv.ext"
        san = ",".join([f"IP:{ip}" for ip in ips] + ["DNS:moviltec.local"])
        ext.write_text(
            "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n"
            f"extendedKeyUsage=serverAuth\nsubjectAltName={san}\n", encoding="ascii")
        _run(openssl, "req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
             "-keyout", str(srv_key), "-out", str(csr), "-subj", "/CN=moviltec.local/O=Moviltec")
        # iPhone exige máximo 825 días para certificados de servidor
        _run(openssl, "x509", "-req", "-in", str(csr), "-CA", str(ca_crt), "-CAkey", str(ca_key),
             "-CAcreateserial", "-out", str(srv_crt), "-days", "800", "-sha256", "-extfile", str(ext))
    info.write_text(json.dumps({"ips": ips}))
    return srv_crt, srv_key
