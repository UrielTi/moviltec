"""Genera los íconos PNG de la app (sin dependencias). Uso: python herramientas/iconos.py"""
import math, struct, zlib
from pathlib import Path

NEGRO, BLANCO, NARANJA = (11, 11, 12), (245, 245, 244), (255, 122, 0)


def dist_seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def dentro_rr(x, y, x0, y0, x1, y1, r):
    cx, cy = min(max(x, x0 + r), x1 - r), min(max(y, y0 + r), y1 - r)
    return math.hypot(x - cx, y - cy) <= r


def color(u, v):  # u, v en 0..64 (mismo dibujo que icono.svg, a sangre para "maskable")
    linea = [(26, 38), (30.5, 27), (33.5, 34), (36, 30), (39, 38)]
    for (a, b) in zip(linea, linea[1:]):
        if dist_seg(u, v, *a, *b) <= 1.75:
            return NARANJA
    if math.hypot(u - 32, v - 48) <= 2:
        return BLANCO
    if dentro_rr(u, v, 18.25, 8.25, 45.75, 55.75, 7.75) and not dentro_rr(u, v, 21.75, 11.75, 42.25, 52.25, 4.25):
        return BLANCO
    return NEGRO


def png(n, ruta):
    ss = 3
    filas = []
    for y in range(n):
        fila = bytearray([0])
        for x in range(n):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = color((x + (sx + .5) / ss) * 64 / n, (y + (sy + .5) / ss) * 64 / n)
                    for i in range(3):
                        acc[i] += c[i]
            fila += bytes(round(a / ss / ss) for a in acc)
        filas.append(bytes(fila))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    datos = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0)) \
        + chunk(b"IDAT", zlib.compress(b"".join(filas), 9)) + chunk(b"IEND", b"")
    Path(ruta).write_bytes(datos)


if __name__ == "__main__":
    carpeta = Path(__file__).resolve().parent.parent / "web" / "iconos"
    for n in (180, 192, 512):
        png(n, carpeta / f"icono-{n}.png")
    print("Íconos listos")
