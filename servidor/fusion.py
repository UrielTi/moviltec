"""
Unión de cambios campo por campo (fusión de tres vías).

Cuando dos celulares cambian el mismo registro sin verse (uno sin conexión), cada uno manda su
versión junto con la que tenía antes de editar (`base`). Comparando las tres se sabe qué cambió
cada uno:

- Si solo uno cambió un campo, se queda ese cambio (no se pierde nada).
- Si los dos lo cambiaron igual, no hay problema.
- Valores que se suman (el abono de una orden): se suman los dos aumentos.
- Listas (fallas, accesorios, ajustes de precio, pagos de una deuda): se juntan lo que agregó cada
  uno y se quita lo que quitó cada uno.
- Objetos (cliente, equipo, recepción…): se unen por dentro con estas mismas reglas.
- Si los dos cambiaron el mismo campo a valores distintos, queda el más nuevo y el otro valor se
  anota como "choque" (con quién, qué campo y qué valor se perdió) para revisarlo en el Panel.
"""
from __future__ import annotations

import json

FALTA = object()   # el campo no existe en esa versión

# campos que acumulan: lo que sumó cada celular se suma
ADITIVOS = {("ordenes", "abono")}


def _clave(v) -> str:
    return json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _igual(a, b) -> bool:
    if a is FALTA or b is FALTA:
        return a is b
    return _clave(a) == _clave(b)


def _lista(base, suya, mia) -> list:
    """Lo que agregó cada uno se suma; lo que quitó cualquiera se quita. Se respeta el orden."""
    b = base if isinstance(base, list) else []
    kb = {_clave(x) for x in b}
    km = {_clave(x) for x in mia}
    ks = {_clave(x) for x in suya}
    quitados = {k for k in kb if k not in km or k not in ks}
    out, vistos = [], set()
    for x in [*suya, *mia]:
        k = _clave(x)
        if k in vistos or k in quitados:
            continue
        vistos.add(k)
        out.append(x)
    return out


def fusionar(tabla: str, base: dict, suya: dict, mia: dict, mia_gana: bool,
             ruta: str = "") -> tuple[dict, list[dict]]:
    """
    base: lo que tenía el celular antes de editar. suya: lo que tiene el PC ahora (otro celular lo
    cambió). mia: lo que manda el celular. mia_gana: si el celular es el más nuevo (para empates
    reales). Devuelve (resultado, choques).
    """
    res: dict = {}
    choques: list[dict] = []
    for k in list(dict.fromkeys([*suya.keys(), *mia.keys(), *base.keys()])):
        b, s, m = base.get(k, FALTA), suya.get(k, FALTA), mia.get(k, FALTA)
        campo = f"{ruta}{k}"
        if _igual(m, b):
            v = s          # solo cambió el PC (u otro celular), o nadie
        elif _igual(s, b) or _igual(s, m):
            v = m          # solo cambió este celular, o los dos igual
        elif isinstance(s, dict) and isinstance(m, dict):
            v, ch = fusionar(tabla, b if isinstance(b, dict) else {}, s, m, mia_gana, campo + ".")
            choques += ch
        elif (tabla, campo) in ADITIVOS and all(isinstance(x, (int, float)) and not isinstance(x, bool)
                                                for x in (s, m)):
            b0 = b if isinstance(b, (int, float)) and not isinstance(b, bool) else 0
            v = b0 + (m - b0) + (s - b0)
        elif isinstance(s, list) and isinstance(m, list):
            v = _lista(b, s, m)
        else:
            v, perdido = (m, s) if mia_gana else (s, m)
            choques.append({"campo": campo, "ganador": None if v is FALTA else v,
                            "perdido": None if perdido is FALTA else perdido, "gano_celular": mia_gana})
        if v is not FALTA:
            res[k] = v
    return res, choques
