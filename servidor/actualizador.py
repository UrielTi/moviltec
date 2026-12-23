"""Actualizador de Moviltec: busca la última versión publicada en GitHub y la instala.

- Solo baja el código de la etiqueta publicada (github.com/UrielTi/moviltec), nunca datos.
- Nunca toca datos/, .venv/ ni .git/: la base, las fotos y los certificados se quedan igual.
- Solo reemplaza los archivos que cambiaron; si algo falla antes de copiar, no cambia nada.
- Después el servidor sale con el código REINICIAR e iniciar.bat lo vuelve a abrir con la versión nueva.
"""
from __future__ import annotations

import io
import json
import os
import re
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

REPO = "UrielTi/moviltec"
API = f"https://api.github.com/repos/{REPO}/releases/latest"
REINICIAR = 75                 # código de salida que iniciar.bat entiende como «abrir de nuevo»
MAX_ZIP = 60 * 1024 * 1024
NO_TOCAR = {"datos", ".venv", ".git", "node_modules", "__pycache__"}
# iniciar.bat está corriendo mientras se actualiza: Windows lo lee por partes y cambiarlo lo rompería.
NO_REEMPLAZAR = {"iniciar.bat"}
ETIQUETA = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")


class ErrorActualizacion(Exception):
    pass


def numero(version: str) -> tuple[int, int, int]:
    m = ETIQUETA.match(version if version.startswith("v") else "v" + version)
    if not m:
        raise ErrorActualizacion(f"Versión no válida: {version}")
    return tuple(int(x) for x in m.groups())


def _pedir(url: str, limite: int) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Moviltec-actualizador",
                                               "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        datos = r.read(limite + 1)
    if len(datos) > limite:
        raise ErrorActualizacion("La descarga es demasiado grande")
    return datos


def buscar(version_actual: str, pedir=_pedir) -> dict:
    """¿Hay una versión más nueva publicada? Sin internet devuelve hay=False con el motivo."""
    try:
        r = json.loads(pedir(API, 2 * 1024 * 1024))
        etiqueta = str(r.get("tag_name") or "")
        nueva = numero(etiqueta)
    except ErrorActualizacion as e:
        return {"hay": False, "error": str(e)}
    except Exception:  # noqa: BLE001  sin internet, GitHub caído, etc.
        return {"hay": False, "error": "No se pudo consultar GitHub (¿hay internet?)"}
    return {"hay": nueva > numero(version_actual), "version": etiqueta.lstrip("v"), "etiqueta": etiqueta,
            "notas": str(r.get("body") or "")[:4000], "actual": version_actual}


def url_zip(etiqueta: str) -> str:
    numero(etiqueta)   # solo etiquetas vX.Y.Z: nada de rutas raras en la URL
    return f"https://github.com/{REPO}/archive/refs/tags/{etiqueta}.zip"


def instalar(zip_bytes: bytes, raiz: Path) -> list[str]:
    """Copia sobre `raiz` los archivos del zip que cambiaron. Devuelve la lista de archivos cambiados."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as e:
        raise ErrorActualizacion("La descarga no es un zip válido") from e
    archivos = {}
    for info in zf.infolist():
        if info.is_dir():
            continue
        partes = PurePosixPath(info.filename).parts
        if len(partes) < 2:
            continue
        rel = PurePosixPath(*partes[1:])          # quita la carpeta «moviltec-1.1.0/»
        if rel.is_absolute() or ".." in rel.parts or ":" in str(rel) or "\\" in info.filename:
            raise ErrorActualizacion(f"Ruta no permitida en el zip: {info.filename}")
        if rel.parts[0] in NO_TOCAR:
            continue
        archivos[str(rel)] = zf.read(info)
    principal = archivos.get("servidor/moviltec.py")
    if not principal or b"VERSION = " not in principal:
        raise ErrorActualizacion("El zip no parece ser Moviltec")
    cambiados = []
    for rel, contenido in sorted(archivos.items()):
        destino = raiz / rel
        if rel in NO_REEMPLAZAR:
            continue
        if destino.is_file() and destino.read_bytes() == contenido:
            continue
        destino.parent.mkdir(parents=True, exist_ok=True)
        tmp = destino.with_name(destino.name + ".nuevo")
        tmp.write_bytes(contenido)
        os.replace(tmp, destino)
        cambiados.append(rel)
    return cambiados


def descargar_e_instalar(etiqueta: str, raiz: Path, pedir=_pedir) -> list[str]:
    return instalar(pedir(url_zip(etiqueta), MAX_ZIP), raiz)
