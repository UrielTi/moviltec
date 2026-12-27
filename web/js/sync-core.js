// Reglas puras de sincronización (sin navegador): se usan en la app y en las pruebas con Node.
// Deben coincidir con servidor/datos.py.

export const TABLAS = ['ordenes', 'eventos', 'fotos', 'ventas', 'config', 'repuestos', 'catalogo', 'deudas'];

/** true si la versión `a` le gana a `b` (más nueva; en empate, id de dispositivo mayor). */
export function gana(a, b) {
  if (!b) return true;
  if (a.actualizado !== b.actualizado) return a.actualizado > b.actualizado;
  return String(a.por) > String(b.por);
}

/**
 * Decide qué hacer con un registro que llega del PC.
 * - Si el local no tiene cambios pendientes, el PC manda (es la copia principal).
 * - Si el local tiene cambios sin subir, solo se reemplaza si el del PC es más nuevo.
 * Devuelve 'aplicar' o 'conservar'.
 */
export function decidirEntrante(local, entrante) {
  if (!local) return 'aplicar';
  if (!local._sucio) return 'aplicar';
  // Con lo que había antes de editar (_base), el PC une los cambios campo por campo al subir:
  // aquí no se pisa nada; lo unido vuelve en la misma sincronización.
  if (local._base) return 'conservar';
  return gana(entrante, local) ? 'aplicar' : 'conservar';
}

/** Convierte un registro remoto al formato local. */
export function aLocal(c) {
  return { ...(c.datos || {}), id: c.id, actualizado: c.actualizado, por: c.por, borrado: c.borrado ? 1 : 0, _sucio: 0, _base: c.datos || {} };
}

/** Convierte un registro local al cambio que se manda al PC (sin campos internos). */
export function aCambio(tabla, reg) {
  const datos = {};
  for (const [k, v] of Object.entries(reg)) {
    if (k.startsWith('_') || ['id', 'actualizado', 'por', 'borrado'].includes(k)) continue;
    datos[k] = v;
  }
  // base: cómo estaba el registro la última vez que se vio en el PC (para unir cambios sin perder nada)
  return { tabla, id: reg.id, actualizado: reg.actualizado, por: reg.por, borrado: !!reg.borrado, datos, ...(reg._base ? { base: reg._base } : {}) };
}

/** Tras la respuesta del PC: ¿se puede marcar como subido? Solo si no se editó mientras tanto. */
export function puedeLimpiar(localAhora, enviado) {
  return !!localAhora && localAhora.actualizado === enviado.actualizado && localAhora.por === enviado.por;
}

/** Direcciones del PC a probar, sin repetir: la última que sirvió, la del emparejamiento y las que avisó el PC. */
export function candidatosServidor(actual, origen, avisadas = []) {
  const out = [];
  for (const s of [actual, origen, ...(Array.isArray(avisadas) ? avisadas : [])]) {
    const v = String(s || '').replace(/\/+$/, '');
    if (/^https?:\/\/[^/]+$/i.test(v) && !out.includes(v)) out.push(v);
  }
  // si el PC alguna vez quedó en otro puerto (Moviltec abierto dos veces), también se prueba el de siempre
  for (const v of [...out]) {
    const m = /^https:\/\/([^/:]+)(?::(\d+))?$/i.exec(v);
    if (m && m[2] && m[2] !== '8781' && !out.includes(`https://${m[1]}:8781`)) out.push(`https://${m[1]}:8781`);
  }
  return out;
}

const ALFABETO = '0123456789abcdefghijkmnpqrstuvwxyz';
/** Id único global: letra del dispositivo + tiempo + aleatorio. No choca entre celulares sin conexión. */
export function nuevoId(letra, ahora = Date.now(), rnd = (n) => {
  const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b;
}) {
  const r = Array.from(rnd(10), (x) => ALFABETO[x % ALFABETO.length]).join('');
  return `${letra}${ahora.toString(36)}${r}`;
}

/** Número de orden legible por dispositivo: A-0001, B-0001 ... nunca se repite entre celulares. */
export function numeroOrden(letra, contador, prefijo = '') {
  return `${prefijo}${letra}-${String(contador).padStart(4, '0')}`;
}

/** Hora corregida con el desfase del servidor para que los relojes de los celulares coincidan. */
export function horaCorregida(desfase = 0, ahora = Date.now()) {
  return Math.round(ahora + (desfase || 0));
}

/** Desfase = hora del servidor − punto medio de la petición. */
export function calcularDesfase(antes, despues, horaServidor) {
  return Math.round(horaServidor - (antes + despues) / 2);
}
