// Métricas del taller: lo que entró, los daños y lo cobrado. Módulo puro: se prueba con Node.

export const FALLAS = ['Pantalla rota', 'Cambio de batería', 'No carga', 'No enciende', 'Se mojó', 'Software / se reinicia', 'Cámara', 'Audio / micrófono', 'Pin de carga', 'Señal'];

const DIA = 86400000;

/** Inicio y fin (ms) del periodo: 'hoy', 'semana' (desde el lunes), 'mes' o 'ayer'. */
export function periodo(tipo, ahora = Date.now()) {
  const d = new Date(ahora);
  d.setHours(0, 0, 0, 0);
  if (tipo === 'ayer') { const fin = d.getTime(); d.setDate(d.getDate() - 1); return { desde: d.getTime(), hasta: fin }; }
  if (tipo === 'semana') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (tipo === 'mes') d.setDate(1);
  const desde = d.getTime();
  const fin = new Date(ahora); fin.setHours(0, 0, 0, 0); fin.setDate(fin.getDate() + 1);
  return { desde, hasta: fin.getTime() };
}

/** Tipos de daño de una orden: los que se marcaron al recibir o, en órdenes viejas, los que aparecen en el texto. */
export function danios(o) {
  if (Array.isArray(o.fallas) && o.fallas.length) return o.fallas;
  const t = String(o.falla || '').toLowerCase();
  const hallados = FALLAS.filter((f) => t.includes(f.toLowerCase()));
  return hallados.length ? hallados : ['Otro'];
}

/** Pagos registrados en el historial (abono al recibir, abonos y pago al entregar). */
export function pagos(eventos) {
  return eventos.filter((e) => !e.borrado && Number(e.pago_monto) > 0)
    .map((e) => ({ id: e.id, orden_id: e.orden_id, monto: Number(e.pago_monto), metodo: e.pago_metodo || 'Efectivo', fecha: e.fecha, autor: e.autor }));
}

function contar(lista) {
  const m = new Map();
  for (const [k, v] of lista) m.set(k, (m.get(k) || 0) + v);
  return [...m].map(([nombre, n]) => ({ nombre, n })).sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre));
}

/** Resumen de un periodo [desde, hasta). */
export function resumen({ ordenes = [], eventos = [], ventas = [] }, desde, hasta) {
  const en = (t) => t >= desde && t < hasta;
  const vivas = ordenes.filter((o) => !o.borrado);
  const ingresadas = vivas.filter((o) => en(o.recibido_en));
  const entregadas = vivas.filter((o) => o.estado === 'entregado' && en(o.entregado_en));
  const porId = new Map(vivas.map((o) => [o.id, o]));
  const lp = pagos(eventos).filter((p) => en(p.fecha) && porId.has(p.orden_id))
    .map((p) => ({ ...p, orden: porId.get(p.orden_id) })).sort((a, b) => b.fecha - a.fecha);
  const vs = ventas.filter((v) => !v.borrado && en(v.fecha));
  const cobrado = lp.reduce((s, p) => s + p.monto, 0);
  const conCosto = entregadas.filter((o) => o.invertido != null && o.invertido !== '');
  return {
    ingresados: ingresadas.length,
    porDanio: contar(ingresadas.flatMap((o) => danios(o).map((d) => [d, 1]))),
    entregados: entregadas.length,
    cobrado,
    porMetodo: contar(lp.map((p) => [p.metodo, p.monto])),
    pagos: lp,
    ganancia: conCosto.reduce((s, o) => s + (Number(o.monto) || 0) - (Number(o.invertido) || 0), 0),
    conCosto: conCosto.length,
    porCobrar: vivas.filter((o) => !['entregado', 'no_reparable'].includes(o.estado))
      .reduce((s, o) => s + Math.max(0, (Number(o.monto) || 0) - (Number(o.abono) || 0)), 0),
    ventas: { n: vs.length, total: vs.reduce((s, v) => s + (Number(v.precio) || 0), 0),
      porMetodo: contar(vs.map((v) => [v.metodo_pago || 'Efectivo', Number(v.precio) || 0])) },
  };
}

export { DIA };
