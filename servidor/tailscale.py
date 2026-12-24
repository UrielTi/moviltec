"""Conexión a distancia con Tailscale.

Tailscale crea una red privada entre el PC del taller y los celulares, aunque estén lejos
(datos móviles u otro Wi-Fi). No se abre nada a internet: solo los equipos de la cuenta del taller
se ven entre sí.

Para HTTPS se usa el certificado que da Tailscale para el nombre del PC
(`pc-del-taller.tuxxxx.ts.net`). Es un certificado público normal, así que los celulares no tienen
que instalar nada más. Hay que activarlo una vez en la consola de Tailscale (DNS → HTTPS Certificates).

La app del celular sigue abierta desde la dirección del Wi-Fi del taller y, si no ve el PC, prueba
la dirección de Tailscale para sincronizar.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import time
from pathlib import Path

CANDIDATOS = [
    r"C:\Program Files\Tailscale\tailscale.exe",
    r"C:\Program Files (x86)\Tailscale\tailscale.exe",
]
RENOVAR_DIAS = 30   # los certificados de Tailscale duran 90 días


def buscar() -> str | None:
    encontrado = shutil.which("tailscale")
    if encontrado:
        return encontrado
    for c in CANDIDATOS:
        if Path(c).exists():
            return c
    return None


def _run(exe: str, *args: str, espera: float = 10) -> subprocess.CompletedProcess:
    return subprocess.run([exe, *args], capture_output=True, text=True, timeout=espera,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def leer_estado(texto: str) -> dict:
    """Interpreta `tailscale status --json`."""
    d = json.loads(texto or "{}")
    yo = d.get("Self") or {}
    nombre = str(yo.get("DNSName") or "").rstrip(".").lower()
    return {
        "conectado": d.get("BackendState") == "Running",
        "estado": str(d.get("BackendState") or ""),   # Running, Stopped (apagado), NeedsLogin, Starting…
        "nombre": nombre,
        "ips": [ip for ip in (yo.get("TailscaleIPs") or []) if "." in ip],
        "https_activo": bool(nombre) and nombre in [str(x).rstrip(".").lower() for x in (d.get("CertDomains") or [])],
    }


def asegurar_cert(exe: str, carpeta: Path, nombre: str, ahora: float | None = None) -> tuple[Path, Path]:
    """Pide (o renueva) el certificado de Tailscale para `nombre`. Lanza RuntimeError si no se puede."""
    carpeta.mkdir(parents=True, exist_ok=True)
    crt, key = carpeta / "tailscale.crt", carpeta / "tailscale.key"
    info = carpeta / "tailscale.json"
    previo = json.loads(info.read_text()) if info.exists() else {}
    ahora = time.time() if ahora is None else ahora
    if (crt.exists() and key.exists() and previo.get("nombre") == nombre
            and ahora - crt.stat().st_mtime < RENOVAR_DIAS * 86400):
        return crt, key
    r = _run(exe, "cert", "--cert-file", str(crt), "--key-file", str(key), nombre, espera=90)
    if r.returncode != 0 or not crt.exists():
        raise RuntimeError((r.stderr or r.stdout or "tailscale cert falló").strip().splitlines()[-1][:300])
    info.write_text(json.dumps({"nombre": nombre}))
    return crt, key


def consultar(carpeta_certs: Path) -> dict:
    """Estado completo para el panel y el servidor."""
    exe = buscar()
    if not exe:
        return {"instalado": False, "conectado": False, "nombre": "", "ips": [], "https_activo": False,
                "cert": None, "error": ""}
    try:
        r = _run(exe, "status", "--json")
        est = leer_estado(r.stdout)
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as e:
        return {"instalado": True, "conectado": False, "nombre": "", "ips": [], "https_activo": False,
                "cert": None, "error": f"No se pudo leer Tailscale: {e}"}
    est.update(instalado=True, cert=None, error="")
    if est["conectado"] and est["nombre"] and est["https_activo"]:
        try:
            est["cert"] = asegurar_cert(exe, carpeta_certs, est["nombre"])
        except (RuntimeError, OSError, subprocess.SubprocessError) as e:
            est["error"] = f"Tailscale no entregó el certificado: {e}"
    return est
