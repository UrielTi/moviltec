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

/** Un pago cuenta si no se quitó (por ejemplo, una entrega registrada dos veces en dos celulares). */
export const pagoVigente = (e) => !e.borrado && !e.pago_anulado && Number(e.pago_monto) > 0;
export const esEntrega = (e) => !e.borrado && e.tipo === 'estado' && e.estado === 'entregado' && !e.entrega_duplicada;

/**
 * Órdenes entregadas más de una vez: pasa cuando un celular sin conexión entrega y otro, que
 * todavía no lo sabe, lo entrega también. Devuelve Map orden_id → entregas (más vieja primero).
 */
export function entregasDobles(eventos) {
  const m = new Map();
  for (const e of eventos) if (esEntrega(e)) (m.get(e.orden_id) || m.set(e.orden_id, []).get(e.orden_id)).push(e);
  for (const [k, l] of m) { if (l.length < 2) m.delete(k); else l.sort((a, b) => a.fecha - b.fecha); }
  return m;
}

/**
 * El historial dice que se entregó, pero la orden quedó en otro estado (una copia vieja de otro celular
 * la pisó). Devuelve { entrega, abono } con lo que debería tener, o null si todo cuadra.
 */
export function entregaSinReflejar(o, eventosOrden) {
  if (!o || o.estado === 'entregado' || o.estado === 'anulado') return null;
  const ev = eventosOrden.filter((e) => !e.borrado).sort((a, b) => a.fecha - b.fecha);
  const cambiosEstado = ev.filter((e) => (e.tipo === 'estado' && !e.entrega_duplicada) || e.tipo === 'restaurado' || e.tipo === 'anulado');
  const ultimo = cambiosEstado[cambiosEstado.length - 1];
  if (!ultimo || !esEntrega(ultimo)) return null;
  const pagado = ev.filter(pagoVigente).reduce((s, e) => s + Number(e.pago_monto), 0);
  return { entrega: ultimo, abono: Math.max(Number(o.abono) || 0, pagado) };
}

/**
 * Abono de la orden después de quitar un pago. Si los pagos que quedan ya cubren el abono que
 * tiene la orden, ese pago nunca se sumó (entrega doble: cada celular calculó el abono por su
 * lado) y el abono no cambia; si no, se le resta.
 */
export function abonoTrasQuitar(abono, eventosOrden, quitado) {
  const actual = Number(abono) || 0;
  const quedan = eventosOrden.filter((e) => e.id !== quitado.id && pagoVigente(e)).reduce((s, e) => s + Number(e.pago_monto), 0);
  return quedan >= actual ? actual : Math.max(0, actual - (Number(quitado.pago_monto) || 0));
}

/** Pagos registrados en el historial (abono al recibir, abonos y pago al entregar). */
export function pagos(eventos) {
  return eventos.filter(pagoVigente)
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
  const vivas = ordenes.filter((o) => !o.borrado && o.estado !== 'anulado');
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

// ====================== REPUESTOS ======================
// Lo invertido en repuestos, lo que falta pagar de lo apartado y la ganancia del taller.

/** Último día del mes de `ms`, a las 6 p. m. (fecha de pago por defecto de un repuesto apartado). */
export function finDeMes(ms = Date.now()) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 18, 0, 0, 0).getTime();
}

/** Inicio del periodo que contiene `ms`: 'dia', 'semana' (lunes), 'mes', 'trimestre' o 'anio'. */
export function inicioDe(tipo, ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  if (tipo === 'semana') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (tipo === 'mes') d.setDate(1);
  if (tipo === 'trimestre') { d.setDate(1); d.setMonth(d.getMonth() - (d.getMonth() % 3)); }
  if (tipo === 'anio') { d.setDate(1); d.setMonth(0); }
  return d.getTime();
}

/** Inicio del periodo siguiente (o anterior con paso -1). */
export function moverPeriodo(tipo, inicio, paso = 1) {
  const d = new Date(inicio);
  if (tipo === 'dia') d.setDate(d.getDate() + paso);
  else if (tipo === 'semana') d.setDate(d.getDate() + 7 * paso);
  else if (tipo === 'mes') d.setMonth(d.getMonth() + paso);
  else if (tipo === 'trimestre') d.setMonth(d.getMonth() + 3 * paso);
  else d.setFullYear(d.getFullYear() + paso);
  return d.getTime();
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export function etiquetaPeriodo(tipo, inicio) {
  const d = new Date(inicio);
  if (tipo === 'dia' || tipo === 'semana') return `${d.getDate()} ${MESES_CORTOS[d.getMonth()]}`;
  if (tipo === 'mes') return MESES_CORTOS[d.getMonth()];
  if (tipo === 'trimestre') return `T${Math.floor(d.getMonth() / 3) + 1} ${String(d.getFullYear()).slice(2)}`;
  return String(d.getFullYear());
}

const vivos = (l) => l.filter((r) => !r.borrado && r.estado !== 'anulado');
/** Lo que cuesta un repuesto: si no sirvió y se devolvió al proveedor, no cuenta (si se perdió, sí). */
const costo = (r) => (r.no_sirvio === 'devuelto' ? 0 : Number(r.costo) || 0);

/** ¿Este repuesto apartado falta por pagar? */
export const porPagar = (r) => !r.borrado && r.modalidad === 'apartado' && !r.pagado && r.no_sirvio !== 'devuelto';

/** Apartados sin pagar, del que vence primero al último, con los días que faltan (negativo = vencido). */
export function pendientesDePago(repuestos, ahora = Date.now()) {
  return vivos(repuestos).filter(porPagar)
    .map((r) => ({ ...r, dias: Math.ceil(((r.fecha_pago || finDeMes(r.fecha)) - ahora) / DIA) }))
    .sort((a, b) => (a.fecha_pago || 0) - (b.fecha_pago || 0));
}

/** Apartados que hay que recordar: vencen en un día o menos, o ya vencieron. */
export function recordarPagos(repuestos, ahora = Date.now()) {
  return pendientesDePago(repuestos, ahora).filter((r) => (r.fecha_pago || finDeMes(r.fecha)) - ahora <= DIA);
}

/**
 * Resumen de un periodo [desde, hasta):
 * invertido en repuestos, cobrado a clientes, ganancia (cobrado − invertido) y su porcentaje.
 */
export function resumenRepuestos({ repuestos = [], eventos = [], ordenes = [] }, desde, hasta) {
  const en = (t) => t >= desde && t < hasta;
  const lista = vivos(repuestos).filter((r) => en(r.fecha)).sort((a, b) => b.fecha - a.fecha);
  const invertido = lista.reduce((s, r) => s + costo(r), 0);
  const ids = new Set(vivos(ordenes).map((o) => o.id));
  const cobrado = pagos(eventos).filter((p) => en(p.fecha) && (!ids.size || ids.has(p.orden_id))).reduce((s, p) => s + p.monto, 0);
  const ganancia = cobrado - invertido;
  return {
    lista, invertido, cobrado, ganancia,
    porcentaje: cobrado > 0 ? Math.round((ganancia / cobrado) * 100) : null,
    apartado: lista.filter((r) => r.modalidad === 'apartado').reduce((s, r) => s + costo(r), 0),
    contado: lista.filter((r) => r.modalidad !== 'apartado').reduce((s, r) => s + costo(r), 0),
    porProveedor: contar(lista.map((r) => [r.proveedor || 'Sin anotar', costo(r)])),
  };
}

/** Serie para la gráfica: los últimos `n` periodos (el actual de último). */
export function serieRepuestos(datos, tipo, n, ahora = Date.now()) {
  const out = [];
  let ini = inicioDe(tipo, ahora);
  for (let i = 0; i < n; i++) {
    const fin = moverPeriodo(tipo, ini, 1);
    const r = resumenRepuestos(datos, ini, fin);
    out.unshift({ inicio: ini, etiqueta: etiquetaPeriodo(tipo, ini), invertido: r.invertido, cobrado: r.cobrado, ganancia: r.ganancia, porcentaje: r.porcentaje });
    ini = moverPeriodo(tipo, ini, -1);
  }
  return out;
}

/** Margen de una orden: lo que vale menos lo invertido (campo de la orden + repuestos vinculados). */
export function margenOrden(o, repuestos = []) {
  const rep = vivos(repuestos).filter((r) => r.orden_id === o.id).reduce((s, r) => s + costo(r), 0);
  const inv = (Number(o.invertido) || 0) + rep;
  const monto = Number(o.monto) || 0;
  return { repuestos: rep, invertido: inv, ganancia: monto - inv, porcentaje: monto > 0 ? Math.round(((monto - inv) / monto) * 100) : null };
}

// ---------- Proveedores de repuestos ----------
/** Nombre de proveedor normalizado para comparar ("  Local 204 " = "local 204"). */
export const claveProveedor = (p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Proveedores usados, del más frecuente al menos, con sus últimos datos (vendedor, cómo se paga). */
export function proveedores(repuestos) {
  const m = new Map();
  for (const r of vivos(repuestos).sort((a, b) => (a.fecha || 0) - (b.fecha || 0))) {
    const k = claveProveedor(r.proveedor);
    if (!k) continue;
    const p = m.get(k) || { nombre: r.proveedor.trim(), veces: 0 };
    p.veces += 1;
    p.ultimo = r.fecha || 0;
    p.nombre = r.proveedor.trim();
    if (r.vendedor) p.vendedor = r.vendedor;
    p.modalidad = r.modalidad;
    m.set(k, p);
  }
  return [...m.values()].sort((a, b) => b.veces - a.veces || b.ultimo - a.ultimo);
}

/** Últimos datos de un proveedor ya usado, o null si es nuevo. */
export function datosProveedor(repuestos, nombre) {
  const k = claveProveedor(nombre);
  return (k && proveedores(repuestos).find((p) => claveProveedor(p.nombre) === k)) || null;
}

const diaDe = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/**
 * Lo que se le debe a un proveedor (apartados sin pagar), agrupado por día de pago.
 * `sinId` deja fuera el repuesto que se está corrigiendo.
 */
export function deudaProveedor(repuestos, nombre, sinId = null) {
  const k = claveProveedor(nombre);
  if (!k) return null;
  const lista = vivos(repuestos).filter((r) => porPagar(r) && r.id !== sinId && claveProveedor(r.proveedor) === k);
  if (!lista.length) return null;
  const fechas = new Map();
  for (const r of lista) {
    const t = r.fecha_pago || finDeMes(r.fecha);
    const g = fechas.get(diaDe(t)) || { fecha_pago: t, total: 0, n: 0 };
    g.total += costo(r); g.n += 1;
    fechas.set(diaDe(t), g);
  }
  return { total: lista.reduce((s, r) => s + costo(r), 0), n: lista.length, fechas: [...fechas.values()].sort((a, b) => a.fecha_pago - b.fecha_pago) };
}

/** Apartados por pagar agrupados por proveedor y día de pago (para pagar todo junto). */
export function pagosAgrupados(pendientes) {
  const m = new Map();
  for (const r of pendientes) {
    const t = r.fecha_pago || finDeMes(r.fecha);
    const k = `${claveProveedor(r.proveedor)}|${diaDe(t)}`;
    const g = m.get(k) || { proveedor: (r.proveedor || '').trim(), vendedor: r.vendedor, fecha_pago: t, total: 0, lista: [] };
    g.total += costo(r); g.lista.push(r);
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => a.fecha_pago - b.fecha_pago);
}

// ====================== TÉCNICOS, ACTIVIDAD Y CIERRE DEL DÍA ======================
// Cada celular está emparejado con el nombre de su técnico: ese nombre queda en lo que hace
// (recibido_por, autor de los eventos, vendido_por, registrado_por) y en `tecnico` de la orden.

const SIN = 'Sin técnico';
const ESTADOS_CERRADOS = ['entregado', 'no_reparable', 'reingreso'];
const esListo = (e) => e === 'listo' || e === 'sin_reclamar';

/** Cuándo quedó arreglado un equipo (listo para recoger o, si se entregó de una, al entregar). */
export const arregladoEn = (o) => (['listo', 'sin_reclamar', 'entregado', 'reingreso'].includes(o.estado) ? (o.listo_en || (o.estado === 'entregado' ? o.entregado_en : null)) : null);

/** Lo que pasó en el taller, del más nuevo al más viejo: historial de órdenes, ventas y repuestos sin orden. */
export function actividad({ ordenes = [], eventos = [], ventas = [], repuestos = [] }, desde = 0, hasta = Infinity, autor = null) {
  const en = (t) => t >= desde && t < hasta;
  const porId = new Map(ordenes.map((o) => [o.id, o]));
  const lista = [];
  for (const e of eventos) {
    if (e.borrado || !en(e.fecha)) continue;
    const o = porId.get(e.orden_id);
    if (o?.borrado) continue;
    lista.push({ fecha: e.fecha, autor: e.autor || '', tipo: e.tipo, texto: e.texto || '', orden_id: e.orden_id, numero: o?.numero || '', cliente: o?.cliente?.nombre || '', monto: pagoVigente(e) ? Number(e.pago_monto) : 0 });
  }
  for (const v of vivos(ventas)) if (en(v.fecha)) lista.push({ fecha: v.fecha, autor: v.vendido_por || '', tipo: 'venta', texto: `Vendió ${v.modelo || 'un celular'} · ${v.precio ? '$' + Number(v.precio).toLocaleString('es-CO') : ''}`.trim(), venta_id: v.id, numero: v.numero || '', monto: Number(v.precio) || 0 });
  for (const r of vivos(repuestos)) if (!r.orden_id && en(r.fecha)) lista.push({ fecha: r.fecha, autor: r.registrado_por || '', tipo: 'repuesto', texto: `Repuesto para el taller: ${r.descripcion}`, numero: '', monto: 0 });
  return lista.filter((x) => !autor || x.autor === autor).sort((a, b) => b.fecha - a.fecha);
}

/** Cuánto hizo cada técnico (celular) en el periodo [desde, hasta). */
export function porTecnico(datos, desde, hasta) {
  const { ordenes = [], eventos = [], ventas = [], repuestos = [] } = datos;
  const en = (t) => t >= desde && t < hasta;
  const m = new Map();
  const de = (n) => {
    const k = n || SIN;
    if (!m.has(k)) m.set(k, { nombre: k, ingresos: 0, arreglos: 0, entregas: 0, cobrado: 0, ventas: 0, vendido: 0, repuestos: 0, gastado: 0, ganancia: 0, acciones: 0 });
    return m.get(k);
  };
  const vivas = vivos(ordenes);
  for (const o of vivas) {
    if (en(o.recibido_en)) de(o.recibido_por).ingresos++;
    const a = arregladoEn(o);
    if (a && en(a)) { const t = de(o.tecnico); t.arreglos++; t.ganancia += margenOrden(o, repuestos).ganancia; }
  }
  const ids = new Set(vivas.map((o) => o.id));
  for (const e of eventos) {
    if (e.borrado || !en(e.fecha) || !ids.has(e.orden_id)) continue;
    const t = de(e.autor);
    t.acciones++;
    if (esEntrega(e)) t.entregas++;
    if (pagoVigente(e)) t.cobrado += Number(e.pago_monto);
  }
  for (const v of vivos(ventas)) if (en(v.fecha)) { const t = de(v.vendido_por); t.ventas++; t.vendido += Number(v.precio) || 0; t.acciones++; }
  for (const r of vivos(repuestos)) if (en(r.fecha)) { const t = de(r.registrado_por); t.repuestos++; t.gastado += costo(r); }
  return [...m.values()].map((t) => ({ ...t, entro: t.cobrado + t.vendido }))
    .sort((a, b) => (a.nombre === SIN) - (b.nombre === SIN) || b.entro - a.entro || b.arreglos - a.arreglos || a.nombre.localeCompare(b.nombre));
}

/** Todo lo de un día [desde, hasta) y lo que queda pendiente en el taller. */
export function cierreDia(datos, desde, hasta, ahora = Date.now()) {
  const { ordenes = [], eventos = [], ventas = [], repuestos = [] } = datos;
  const en = (t) => t >= desde && t < hasta;
  const vivas = vivos(ordenes);
  const porId = new Map(vivas.map((o) => [o.id, o]));
  const lp = pagos(eventos).filter((p) => en(p.fecha) && porId.has(p.orden_id)).map((p) => ({ ...p, orden: porId.get(p.orden_id) }));
  const vs = vivos(ventas).filter((v) => en(v.fecha)).sort((a, b) => b.fecha - a.fecha);
  const reps = vivos(repuestos).filter((r) => en(r.fecha)).sort((a, b) => b.fecha - a.fecha);
  const recibidas = vivas.filter((o) => en(o.recibido_en)).sort((a, b) => b.recibido_en - a.recibido_en);
  const arregladas = vivas.filter((o) => { const a = arregladoEn(o); return a && en(a); }).sort((a, b) => arregladoEn(b) - arregladoEn(a));
  const entregadas = vivas.filter((o) => o.estado === 'entregado' && en(o.entregado_en)).sort((a, b) => b.entregado_en - a.entregado_en);
  const cobrado = lp.reduce((s, p) => s + p.monto, 0);
  const vendido = vs.reduce((s, v) => s + (Number(v.precio) || 0), 0);
  const gastado = reps.reduce((s, r) => s + costo(r), 0);
  const abiertas = vivas.filter((o) => !ESTADOS_CERRADOS.includes(o.estado));
  const porEstado = contar(abiertas.map((o) => [o.estado, 1]));
  const pend = pendientesDePago(repuestos, ahora);
  return {
    recibidas, arregladas, entregadas, ventas: vs, repuestos: reps, pagos: lp.sort((a, b) => b.fecha - a.fecha),
    cobrado, vendido, entro: cobrado + vendido, gastado, neto: cobrado + vendido - gastado,
    porMetodo: contar([...lp.map((p) => [p.metodo, p.monto]), ...vs.map((v) => [v.metodo_pago || 'Efectivo', Number(v.precio) || 0])]),
    gananciaEntregados: entregadas.reduce((s, o) => s + margenOrden(o, repuestos).ganancia, 0),
    tecnicos: porTecnico(datos, desde, hasta),
    pendiente: {
      enTaller: abiertas.filter((o) => !esListo(o.estado)).length,
      porEstado,
      atrasadas: abiertas.filter((o) => !esListo(o.estado) && o.fecha_estimada && o.fecha_estimada < ahora).length,
      listos: vivas.filter((o) => esListo(o.estado)).length,
      porCobrar: abiertas.reduce((s, o) => s + Math.max(0, (Number(o.monto) || 0) - (Number(o.abono) || 0)), 0),
      deben: vivas.filter((o) => o.estado === 'entregado' && (Number(o.monto) || 0) > (Number(o.abono) || 0)),
      repuestosPorPagar: pend.reduce((s, r) => s + costo(r), 0),
      repuestosN: pend.length,
    },
  };
}

/** Órdenes del historial filtradas por fechas (inclusive, por día) y técnico. */
export function filtrarHistorial(ordenes, { campo = 'entregado_en', desde = null, hasta = null, tecnico = '' } = {}) {
  return ordenes.filter((o) => {
    const t = campo === 'arreglado' ? arregladoEn(o) : o[campo];
    if ((desde != null || hasta != null) && !t) return false;
    if (desde != null && t < desde) return false;
    if (hasta != null && t >= hasta) return false;
    if (tecnico && (o.tecnico || SIN) !== tecnico) return false;
    return true;
  });
}

/**
 * Todo lo hecho en el periodo: arreglos entregados y celulares vendidos (usados y nuevos de reventa),
 * con lo cobrado, lo invertido y la ganancia. La ganancia solo suma lo que tiene costo anotado.
 */
export function loHecho({ ordenes = [], ventas = [], repuestos = [] }, desde, hasta) {
  const en = (t) => t >= desde && t < hasta;
  const arr = vivos(ordenes).filter((o) => o.estado === 'entregado' && en(o.entregado_en)).map((o) => ({ o, m: margenOrden(o, repuestos) }));
  const arrCosto = arr.filter(({ o, m }) => (o.invertido != null && o.invertido !== '') || m.repuestos > 0);
  const grupo = (l) => {
    const conCosto = l.filter((v) => v.costo != null && v.costo !== '');
    const vendido = l.reduce((s, v) => s + (Number(v.precio) || 0), 0);
    const invertido = conCosto.reduce((s, v) => s + Number(v.costo), 0);
    const ganancia = conCosto.reduce((s, v) => s + (Number(v.precio) || 0) - Number(v.costo), 0);
    const base = conCosto.reduce((s, v) => s + (Number(v.precio) || 0), 0);
    return { n: l.length, vendido, invertido, ganancia, sinCosto: l.length - conCosto.length, margen: base ? Math.round((ganancia / base) * 100) : null };
  };
  const vs = vivos(ventas).filter((v) => en(v.fecha)).sort((a, b) => b.fecha - a.fecha);
  const nuevos = vs.filter((v) => v.tipo_equipo === 'nuevo');
  const usados = vs.filter((v) => v.tipo_equipo !== 'nuevo');
  const arreglos = {
    n: arr.length, cobrado: arr.reduce((s, x) => s + (Number(x.o.monto) || 0), 0),
    invertido: arrCosto.reduce((s, x) => s + x.m.invertido, 0), ganancia: arrCosto.reduce((s, x) => s + x.m.ganancia, 0),
    sinCosto: arr.length - arrCosto.length,
  };
  const gu = grupo(usados), gn = grupo(nuevos);
  return {
    arreglos, usados: gu, nuevos: gn, ventas: vs,
    ingreso: arreglos.cobrado + gu.vendido + gn.vendido,
    ganancia: arreglos.ganancia + gu.ganancia + gn.ganancia,
  };
}
