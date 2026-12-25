// Deudas y gastos fijos del taller (arriendo, servicios, préstamos…): cálculos puros, sin DOM.
export const CATEGORIAS = ['Arriendo', 'Servicios', 'Internet', 'Préstamo', 'Proveedor', 'Nómina', 'Otro'];
const DIA = 86400000;

const periodoDe = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** Fecha de pago de un mes (el día se ajusta si el mes es más corto), a las 11:59 p. m. */
function fechaEnMes(anio, mes, dia) {
  const ultimo = new Date(anio, mes + 1, 0).getDate();
  return new Date(anio, mes, Math.min(Math.max(1, dia || 1), ultimo), 23, 59, 0, 0).getTime();
}

export const pagadoEn = (d, periodo) => (d.pagos || []).filter((p) => p.periodo === periodo).reduce((s, p) => s + (Number(p.monto) || 0), 0);

/** El próximo pago pendiente: fecha, periodo, cuánto falta. null si una deuda única ya se pagó. */
export function proximoPago(d, ahora = Date.now()) {
  const monto = Number(d.monto) || 0;
  if (d.frecuencia === 'mensual') {
    const h = new Date(ahora);
    // el mes más viejo sin pagar desde que se creó (si se atrasó, sigue apareciendo)
    const inicio = new Date(d.desde || d.creado_en || ahora);
    let anio = inicio.getFullYear(), mes = inicio.getMonth();
    if (fechaEnMes(anio, mes, d.dia_pago) < (d.desde || d.creado_en || ahora) - DIA) mes++;
    for (let i = 0; i < 36; i++) {
      const vence = fechaEnMes(anio, mes, d.dia_pago);
      const periodo = periodoDe(vence);
      const falta = monto - pagadoEn(d, periodo);
      if (falta > 0) return { vence, periodo, falta, pagado: monto - falta };
      mes++; if (mes > 11) { mes = 0; anio++; }
      if (vence > h.getTime() + 400 * DIA) break;
    }
    return null;
  }
  const periodo = 'unica';
  const falta = monto - pagadoEn(d, periodo);
  return falta > 0 ? { vence: d.vence || null, periodo, falta, pagado: monto - falta } : null;
}

/** pagada · vencida · pronto (dentro de los días de aviso) · al_dia */
export function estadoDeuda(d, ahora = Date.now()) {
  if (d.activa === false) return { estado: 'pausada' };
  const p = proximoPago(d, ahora);
  if (!p) return { estado: 'pagada' };
  const dias = p.vence ? Math.ceil((p.vence - ahora) / DIA) : null;
  const aviso = Number(d.aviso_dias ?? 5);
  const estado = p.vence && p.vence < ahora ? 'vencida' : dias != null && dias <= aviso ? 'pronto' : 'al_dia';
  return { estado, dias, ...p };
}

/**
 * Cuánto hay que generar: lo que vence en los próximos `horizonte` días (y lo vencido),
 * y cuánto es por día para llegar a cada fecha.
 */
export function planDePago(deudas, ahora = Date.now(), horizonte = 30) {
  const items = [];
  for (const d of deudas) {
    if (d.borrado || d.activa === false) continue;
    const e = estadoDeuda(d, ahora);
    if (!e.falta) continue;
    if (e.vence && e.vence > ahora + horizonte * DIA) continue;
    const dias = e.vence ? Math.max(1, Math.ceil((e.vence - ahora) / DIA)) : horizonte;
    items.push({ deuda: d, ...e, porDia: Math.ceil(e.falta / dias) });
  }
  items.sort((a, b) => (a.vence || Infinity) - (b.vence || Infinity));
  const total = items.reduce((s, i) => s + i.falta, 0);
  const vencido = items.filter((i) => i.estado === 'vencida').reduce((s, i) => s + i.falta, 0);
  // meta diaria: lo vencido hay que cubrirlo ya; lo demás repartido hasta su fecha
  const porDia = items.reduce((s, i) => s + i.porDia, 0);
  const mensual = deudas.filter((d) => !d.borrado && d.activa !== false && d.frecuencia === 'mensual').reduce((s, d) => s + (Number(d.monto) || 0), 0);
  return { items, total, vencido, porDia, mensual, porDiaMensual: Math.ceil(mensual / 30) };
}

/** Pagado en deudas dentro de [desde, hasta). */
export function pagadoEntre(deudas, desde, hasta) {
  return deudas.filter((d) => !d.borrado).flatMap((d) => d.pagos || []).filter((p) => p.fecha >= desde && p.fecha < hasta)
    .reduce((s, p) => s + (Number(p.monto) || 0), 0);
}

// ---------- Progreso: dinero apartado para cada pago ----------
/** Lo apartado (juntado) para un periodo. Puede bajar si se saca plata o se usa en el pago. */
export const apartadoEn = (d, periodo) => Math.max(0, (d.apartados || []).filter((a) => a.periodo === periodo).reduce((s, a) => s + (Number(a.monto) || 0), 0));

/**
 * Cómo va el próximo pago: pagado + apartado contra el valor.
 * `listo`: ya se juntó todo lo que falta (solo queda confirmar que se pagó).
 */
export function progresoDeuda(d, ahora = Date.now()) {
  const e = estadoDeuda(d, ahora);
  if (!e.falta) return { ...e, apartado: 0, porJuntar: 0, pct: 100, listo: false };
  const monto = Number(d.monto) || 0;
  const apartado = Math.min(apartadoEn(d, e.periodo), e.falta);
  const porJuntar = e.falta - apartado;
  return { ...e, apartado, porJuntar, listo: porJuntar <= 0,
    pct: monto ? Math.round(((e.pagado + apartado) / monto) * 100) : 0,
    pctPagado: monto ? Math.round((e.pagado / monto) * 100) : 0 };
}

// ---------- Cuántos arreglos hacen falta ----------
/**
 * Ganancia promedio por tipo de arreglo, de arreglos entregados con costo conocido.
 * `arreglos`: [{ tipos: ['Pantalla rota'], ganancia }]. Devuelve del más frecuente al menos.
 */
export function gananciaPorTipo(arreglos) {
  const m = new Map();
  for (const a of arreglos) {
    if (!(a.ganancia > 0)) continue;
    const tipo = a.tipos?.[0] || 'Otro';
    const x = m.get(tipo) || { tipo, veces: 0, suma: 0 };
    x.veces++; x.suma += a.ganancia;
    m.set(tipo, x);
  }
  const tipos = [...m.values()].map((x) => ({ tipo: x.tipo, veces: x.veces, ganancia: Math.round(x.suma / x.veces) }))
    .sort((a, b) => b.veces - a.veces || b.ganancia - a.ganancia);
  const todos = arreglos.filter((a) => a.ganancia > 0);
  return { tipos, promedio: todos.length ? Math.round(todos.reduce((s, a) => s + a.ganancia, 0) / todos.length) : 0, base: todos.length };
}

/**
 * Para juntar `monto`: cuántos arreglos de cada tipo (los 3 más comunes) o en promedio,
 * y a qué ritmo hasta la fecha (`dias` que quedan).
 */
export function arreglosNecesarios(monto, ganancias, dias = null) {
  if (!(monto > 0) || !ganancias.promedio) return null;
  const n = Math.ceil(monto / ganancias.promedio);
  return {
    total: n,
    porTipo: ganancias.tipos.slice(0, 3).map((t) => ({ tipo: t.tipo, n: Math.ceil(monto / t.ganancia), ganancia: t.ganancia })),
    porDia: dias ? Math.round((n / Math.max(1, dias)) * 10) / 10 : null,
    porSemana: dias ? Math.ceil((n / Math.max(1, dias)) * 7) : null,
  };
}
