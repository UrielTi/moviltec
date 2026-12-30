import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodo, danios, pagos, resumen } from '../../web/js/metricas.js';
import * as Mt from '../../web/js/metricas.js';
import * as M from '../../web/js/mensajes.js';
import { candidatosServidor } from '../../web/js/sync-core.js';

const hoy = new Date(2026, 11, 23, 15, 30).getTime();   // miércoles
const h = (dia, hora = 10) => new Date(2026, 11, dia, hora).getTime();

test('periodos: hoy, ayer, semana desde el lunes y mes', () => {
  const p = periodo('hoy', hoy);
  assert.equal(p.desde, new Date(2026, 11, 23).getTime());
  assert.equal(p.hasta, new Date(2026, 11, 24).getTime());
  assert.deepEqual(periodo('ayer', hoy), { desde: new Date(2026, 11, 22).getTime(), hasta: new Date(2026, 11, 23).getTime() });
  assert.equal(periodo('semana', hoy).desde, new Date(2026, 11, 21).getTime());
  assert.equal(periodo('mes', hoy).desde, new Date(2026, 11, 1).getTime());
});

test('tipos de daño: los marcados o, en órdenes viejas, los que dice el texto', () => {
  assert.deepEqual(danios({ fallas: ['Pantalla rota', 'No carga'] }), ['Pantalla rota', 'No carga']);
  assert.deepEqual(danios({ falla: 'Pantalla rota, se le cayó' }), ['Pantalla rota']);
  assert.deepEqual(danios({ falla: 'le entró arena' }), ['Otro']);
});

test('pagos solo cuentan eventos con monto', () => {
  const ev = [{ id: 1, orden_id: 'o', pago_monto: 50000, pago_metodo: 'Nequi', fecha: 1 }, { id: 2, orden_id: 'o', texto: 'x', fecha: 2 },
    { id: 3, orden_id: 'o', pago_monto: 10, borrado: 1, fecha: 3 }];
  assert.deepEqual(pagos(ev).map((p) => p.id), [1]);
});

test('resumen del día: ingresados, daños, cobrado por forma de pago y lo que falta', () => {
  const ordenes = [
    { id: 'a', numero: 'A-1', recibido_en: h(23), fallas: ['Pantalla rota'], estado: 'entregado', entregado_en: h(23, 14), monto: 200000, abono: 200000, invertido: 80000, cliente: { nombre: 'Ana' } },
    { id: 'b', numero: 'A-2', recibido_en: h(23, 11), fallas: ['Pantalla rota', 'Cambio de batería'], estado: 'en_reparacion', monto: 150000, abono: 50000, cliente: {} },
    { id: 'c', numero: 'A-3', recibido_en: h(22), falla: 'No carga', estado: 'listo', monto: 60000, abono: 0, cliente: {} },
  ];
  const eventos = [
    { id: 'e1', orden_id: 'a', pago_monto: 100000, pago_metodo: 'Efectivo', fecha: h(23, 10) },
    { id: 'e2', orden_id: 'a', pago_monto: 100000, pago_metodo: 'Nequi', fecha: h(23, 14) },
    { id: 'e3', orden_id: 'b', pago_monto: 50000, pago_metodo: 'Nequi', fecha: h(23, 11) },
    { id: 'e4', orden_id: 'c', pago_monto: 9999, pago_metodo: 'Nu', fecha: h(22) },          // ayer: no cuenta hoy
    { id: 'e5', orden_id: 'borrada', pago_monto: 5, pago_metodo: 'Nu', fecha: h(23) },         // orden que no existe
  ];
  const ventas = [{ id: 'v', precio: 900000, fecha: h(23, 12) }, { id: 'w', precio: 1, fecha: h(20) }];
  const { desde, hasta } = periodo('hoy', hoy);
  const r = resumen({ ordenes, eventos, ventas }, desde, hasta);
  assert.equal(r.ingresados, 2);
  assert.deepEqual(r.porDanio, [{ nombre: 'Pantalla rota', n: 2 }, { nombre: 'Cambio de batería', n: 1 }]);
  assert.equal(r.entregados, 1);
  assert.equal(r.cobrado, 250000);
  assert.deepEqual(r.porMetodo, [{ nombre: 'Nequi', n: 150000 }, { nombre: 'Efectivo', n: 100000 }]);
  assert.equal(r.pagos.length, 3);
  assert.equal(r.pagos[0].id, 'e2', 'el pago más reciente primero');
  assert.equal(r.ganancia, 120000);
  assert.equal(r.porCobrar, 100000 + 60000);
  assert.deepEqual(r.ventas, { n: 1, total: 900000, porMetodo: [{ nombre: 'Efectivo', n: 900000 }] });
});

test('cada estado tiene su mensaje opcional', () => {
  assert.equal(M.plantillaPorEstado('diagnostico'), 'revision');
  assert.equal(M.plantillaPorEstado('esperando_repuesto'), 'repuesto');
  assert.equal(M.plantillaPorEstado('en_reparacion'), 'reparacion');
  assert.equal(M.plantillaPorEstado('listo'), 'listo');
  for (const e of Object.keys(M.ESTADOS)) assert.ok(M.PLANTILLAS[M.plantillaPorEstado(e)], e);
  assert.equal(M.ESTADOS.diagnostico, 'En revisión');
});

test('el aviso de listo dice dónde recogerlo', () => {
  const t = M.mensajeOrden('listo', { numero: 'A-1', estado: 'listo', cliente: { nombre: 'Ana' } }, { nombre: 'Taller', direccion: 'Calle 21 # 17-37', horario: 'Lun a sáb' });
  assert.match(t, /Dónde recogerlo:\* Calle 21 # 17-37/);
  assert.ok(M.mensajeOrden('repuesto', { estado: 'esperando_repuesto', motivo_demora: 'Pantalla OLED', cliente: {} }, {}).includes('Pantalla OLED'));
});

test('el contacto es opcional', () => {
  assert.equal(M.tieneContacto({}), false);
  assert.equal(M.tieneContacto({ whatsapp: ' ' }), false);
  assert.equal(M.tieneContacto({ correo: 'a@b.co' }), true);
});

test('tocar varias veces enviar deja un solo evento por aviso', () => {
  const ahora = 1_000_000_000;
  const ev = [
    { id: 1, orden_id: 'o', tipo: 'mensaje', plantilla: 'recibido', fecha: ahora - 60000 },
    { id: 2, orden_id: 'o', tipo: 'mensaje', plantilla: 'listo', fecha: ahora - 20 * 60000 },
    { id: 3, orden_id: 'x', tipo: 'mensaje', plantilla: 'recibido', fecha: ahora },
  ];
  assert.equal(M.mensajeReciente(ev, 'o', 'recibido', ahora).id, 1);
  assert.equal(M.mensajeReciente(ev, 'o', 'listo', ahora), null, 'pasados 15 minutos es otro aviso');
  assert.equal(M.textoMensaje('recibido', ['WhatsApp', 'correo', 'WhatsApp']), 'Mensaje “Equipo recibido” por WhatsApp y correo');
});

test('direcciones del PC para sincronizar: Wi-Fi del taller y Tailscale, sin repetir', () => {
  assert.deepEqual(
    candidatosServidor('https://192.168.1.53:8781', 'https://192.168.1.53:8781/', ['https://192.168.1.53:8781', 'https://pc.tail1.ts.net:8781', 'javascript:alert(1)', null]),
    ['https://192.168.1.53:8781', 'https://pc.tail1.ts.net:8781'],
  );
  assert.deepEqual(candidatosServidor('', 'https://10.0.0.2:8781', 'no-es-lista'), ['https://10.0.0.2:8781']);
});

// ---------- repuestos ----------
import { finDeMes, inicioDe, moverPeriodo, pendientesDePago, recordarPagos, resumenRepuestos, serieRepuestos, margenOrden } from '../../web/js/metricas.js';

test('el apartado se paga por defecto al final del mes', () => {
  const f = new Date(finDeMes(new Date(2026, 1, 10, 9).getTime()));
  assert.deepEqual([f.getFullYear(), f.getMonth(), f.getDate()], [2026, 1, 28]);
  const d = new Date(finDeMes(new Date(2026, 11, 31, 20).getTime()));
  assert.deepEqual([d.getMonth(), d.getDate()], [11, 31]);
});

test('periodos de día, semana, mes, trimestre y año', () => {
  const t = new Date(2026, 7, 13, 15).getTime();   // jueves 13 de agosto
  assert.equal(new Date(inicioDe('semana', t)).getDate(), 10);
  assert.equal(new Date(inicioDe('trimestre', t)).getMonth(), 6);
  assert.equal(new Date(inicioDe('anio', t)).getMonth(), 0);
  assert.equal(new Date(moverPeriodo('trimestre', inicioDe('trimestre', t), -1)).getMonth(), 3);
});

const D = 86400000;
const ahora = new Date(2026, 11, 20, 12).getTime();
const repuestos = [
  { id: 'r1', orden_id: 'o1', descripcion: 'Pantalla', costo: 100000, modalidad: 'contado', fecha: ahora - 2 * 3600e3, proveedor: 'Monterrey' },
  { id: 'r2', orden_id: 'o2', descripcion: 'Batería', costo: 40000, modalidad: 'apartado', fecha: ahora - 3 * D, fecha_pago: ahora + 12 * 3600e3, proveedor: 'Monterrey' },
  { id: 'r3', orden_id: 'o2', descripcion: 'Flex', costo: 20000, modalidad: 'apartado', fecha: ahora - 40 * D, fecha_pago: ahora + 10 * D, proveedor: 'San Andresito' },
  { id: 'r4', orden_id: 'o1', descripcion: 'Pagado', costo: 30000, modalidad: 'apartado', fecha: ahora - 5 * D, fecha_pago: ahora - D, pagado: true },
  { id: 'r5', orden_id: 'o1', descripcion: 'Borrado', costo: 999999, modalidad: 'contado', fecha: ahora, borrado: 1 },
];
const ordenes = [{ id: 'o1', monto: 250000, invertido: 10000 }, { id: 'o2', monto: 90000 }];
const eventos = [{ orden_id: 'o1', pago_monto: 250000, fecha: ahora - 3600e3 }, { orden_id: 'o2', pago_monto: 50000, fecha: ahora - 25 * D }];

test('pendientes por pagar y recordatorio un día antes', () => {
  assert.deepEqual(pendientesDePago(repuestos, ahora).map((r) => r.id), ['r2', 'r3']);
  assert.deepEqual(recordarPagos(repuestos, ahora).map((r) => r.id), ['r2']);
  assert.deepEqual(recordarPagos(repuestos, ahora + 11 * D).map((r) => r.id), ['r2', 'r3']);   // vencidos también
});

test('invertido, cobrado y porcentaje de ganancia del periodo', () => {
  const dia = inicioDe('dia', ahora);
  const r = resumenRepuestos({ repuestos, eventos, ordenes }, dia, dia + D);
  assert.equal(r.invertido, 100000);
  assert.equal(r.cobrado, 250000);
  assert.equal(r.ganancia, 150000);
  assert.equal(r.porcentaje, 60);
  const mes = resumenRepuestos({ repuestos, eventos, ordenes }, inicioDe('mes', ahora), moverPeriodo('mes', inicioDe('mes', ahora)));
  assert.equal(mes.invertido, 170000);   // r1 + r2 + r4, sin el borrado ni el de hace 40 días
  assert.equal(mes.apartado, 70000);
  assert.deepEqual(mes.porProveedor[0], { nombre: 'Monterrey', n: 140000 });
  const vacio = resumenRepuestos({ repuestos: [], eventos: [], ordenes }, 0, 1);
  assert.equal(vacio.porcentaje, null);
});

test('serie para la gráfica y margen de cada orden', () => {
  const s = serieRepuestos({ repuestos, eventos, ordenes }, 'mes', 3, ahora);
  assert.equal(s.length, 3);
  assert.equal(s[2].etiqueta, 'dic');
  assert.equal(s[2].invertido, 170000);
  assert.equal(s[1].invertido, 20000);
  assert.equal(s[1].cobrado, 50000);
  assert.deepEqual(margenOrden(ordenes[0], repuestos), { repuestos: 130000, invertido: 140000, ganancia: 110000, porcentaje: 44 });
});

// ---------- proveedores ----------
import { proveedores, datosProveedor, deudaProveedor, pagosAgrupados } from '../../web/js/metricas.js';
test('proveedores de siempre: rellena los datos del último registro y detecta la deuda', () => {
  const fin = new Date(2026, 11, 31, 18).getTime(), otro = new Date(2027, 0, 15, 18).getTime();
  const reps = [
    { id: 'a', proveedor: 'Local 204', vendedor: 'Don Luis 300', modalidad: 'apartado', costo: 100000, fecha: 1, fecha_pago: fin },
    { id: 'b', proveedor: ' local 204 ', vendedor: 'Don Luis 311', modalidad: 'apartado', costo: 50000, fecha: 2, fecha_pago: fin + 3600000 },
    { id: 'c', proveedor: 'Local 204', modalidad: 'apartado', costo: 20000, fecha: 3, fecha_pago: otro },
    { id: 'd', proveedor: 'Local 204', modalidad: 'apartado', costo: 999, fecha: 4, fecha_pago: fin, pagado: true },
    { id: 'e', proveedor: 'Monterrey', modalidad: 'contado', costo: 5000, fecha: 5 },
    { id: 'f', proveedor: 'Local 204', modalidad: 'apartado', costo: 7777, fecha: 6, fecha_pago: fin, borrado: true },
  ];
  assert.deepEqual(proveedores(reps).map((p) => [p.nombre, p.veces]), [['Local 204', 4], ['Monterrey', 1]]);
  const p = datosProveedor(reps, 'LOCAL 204');
  assert.equal(p.vendedor, 'Don Luis 311');           // el más reciente con vendedor
  assert.equal(p.modalidad, 'apartado');
  assert.equal(datosProveedor(reps, 'Nuevo'), null);
  const d = deudaProveedor(reps, 'local 204');
  assert.equal(d.total, 170000); assert.equal(d.n, 3);
  assert.deepEqual(d.fechas.map((x) => [x.total, x.n]), [[150000, 2], [20000, 1]]);   // mismo día se junta
  assert.equal(deudaProveedor(reps, 'local 204', 'c').total, 150000);                 // sin el que se corrige
  assert.equal(deudaProveedor(reps, 'Monterrey'), null);
  const g = pagosAgrupados(pendientesDePago(reps, 0));
  assert.deepEqual(g.map((x) => [x.proveedor, x.total, x.lista.length]), [['Local 204', 150000, 2], ['Local 204', 20000, 1]]);
});

// ---------- técnicos, actividad y cierre del día ----------
import { porTecnico, actividad, cierreDia, filtrarHistorial, arregladoEn } from '../../web/js/metricas.js';
test('cierre del día: quién hizo qué, la plata y lo pendiente', () => {
  const dia = new Date(2026, 11, 22).getTime(), h = (n) => dia + n * 3600000, ayer = dia - 86400000 + 3600000;
  const ordenes = [
    { id: 'o1', numero: 'A-1', estado: 'entregado', recibido_en: ayer, recibido_por: 'Ana', tecnico: 'Luis', listo_en: h(10), entregado_en: h(15), monto: 100000, abono: 100000, invertido: 20000 },
    { id: 'o2', numero: 'A-2', estado: 'listo', recibido_en: h(9), recibido_por: 'Ana', tecnico: 'Luis', listo_en: h(12), monto: 50000, abono: 10000 },
    { id: 'o3', numero: 'B-1', estado: 'en_reparacion', recibido_en: h(11), recibido_por: 'Luis', monto: 80000, abono: 0, fecha_estimada: h(13) },
    { id: 'o4', numero: 'B-2', estado: 'entregado', recibido_en: ayer, entregado_en: h(16), monto: 30000, abono: 0 },   // sin técnico y debe
    { id: 'o5', numero: 'B-3', estado: 'recibido', recibido_en: h(9), recibido_por: 'Ana', borrado: true },
  ];
  const eventos = [
    { id: 'e1', orden_id: 'o2', tipo: 'pago', pago_monto: 10000, pago_metodo: 'Nequi', fecha: h(9), autor: 'Ana' },
    { id: 'e2', orden_id: 'o1', tipo: 'estado', estado: 'entregado', pago_monto: 100000, pago_metodo: 'Efectivo', fecha: h(15), autor: 'Ana', texto: 'Entregado' },
    { id: 'e3', orden_id: 'o3', tipo: 'estado', estado: 'en_reparacion', fecha: h(11), autor: 'Luis', texto: 'En reparación' },
    { id: 'e4', orden_id: 'o5', tipo: 'estado', estado: 'recibido', fecha: h(9), autor: 'Ana', texto: 'borrada' },
    { id: 'e5', orden_id: 'o1', tipo: 'pago', pago_monto: 5000, fecha: ayer, autor: 'Ana' },
  ];
  const ventas = [{ id: 'v1', numero: 'V-1', modelo: 'A15', precio: 400000, fecha: h(14), vendido_por: 'Luis', metodo_pago: 'Efectivo' }];
  const repuestos = [{ id: 'r1', orden_id: 'o2', descripcion: 'Pin', costo: 15000, fecha: h(10), modalidad: 'contado', registrado_por: 'Luis' }];
  const d = { ordenes, eventos, ventas, repuestos };
  const c = cierreDia(d, dia, dia + 86400000, h(18));
  assert.deepEqual(c.recibidas.map((o) => o.id), ['o3', 'o2']);
  assert.deepEqual(c.arregladas.map((o) => o.id), ['o4', 'o2', 'o1']);   // el entregado de una cuenta como arreglado al entregar
  assert.equal(arregladoEn(ordenes[2]), null);
  assert.deepEqual(c.entregadas.map((o) => o.id), ['o4', 'o1']);
  assert.equal(c.cobrado, 110000); assert.equal(c.vendido, 400000); assert.equal(c.entro, 510000);
  assert.equal(c.gastado, 15000); assert.equal(c.neto, 495000);
  assert.deepEqual(c.porMetodo, [{ nombre: 'Efectivo', n: 500000 }, { nombre: 'Nequi', n: 10000 }]);
  assert.equal(c.gananciaEntregados, 80000 + 30000);
  assert.equal(c.pendiente.enTaller, 1); assert.equal(c.pendiente.atrasadas, 1); assert.equal(c.pendiente.listos, 1);
  assert.equal(c.pendiente.porCobrar, 40000 + 80000);
  assert.deepEqual(c.pendiente.deben.map((o) => o.id), ['o4']);
  const t = Object.fromEntries(porTecnico(d, dia, dia + 86400000).map((x) => [x.nombre, x]));
  assert.equal(t.Ana.ingresos, 1); assert.equal(t.Ana.cobrado, 110000); assert.equal(t.Ana.entregas, 1); assert.equal(t.Ana.entro, 110000);
  assert.equal(t.Luis.ingresos, 1); assert.equal(t.Luis.arreglos, 2); assert.equal(t.Luis.vendido, 400000); assert.equal(t.Luis.entro, 400000);
  assert.equal(t.Luis.ganancia, 80000 + 35000); assert.equal(t.Luis.gastado, 15000);
  assert.equal(t['Sin técnico'].arreglos, 1);
  assert.equal(porTecnico(d, dia, dia + 86400000).at(-1).nombre, 'Sin técnico');
  const a = actividad(d, dia, dia + 86400000);
  assert.equal(a[0].fecha, h(15)); assert.ok(a.every((x) => x.texto !== 'borrada'));
  assert.equal(actividad(d, dia, dia + 86400000, 'Luis').length, 2);   // reparación + venta
  assert.deepEqual(filtrarHistorial(ordenes, { campo: 'entregado_en', desde: dia, hasta: dia + 86400000 }).map((o) => o.id), ['o1', 'o4']);
  assert.deepEqual(filtrarHistorial(ordenes, { campo: 'entregado_en', desde: dia, hasta: dia + 86400000, tecnico: 'Sin técnico' }).map((o) => o.id), ['o4']);
  assert.equal(filtrarHistorial(ordenes, { desde: dia - 3 * 86400000, hasta: dia }).length, 0);
});

test('un ingreso anulado no cuenta en el resumen ni en el cierre del día', () => {
  const t = Date.UTC(2026, 11, 23, 15);
  const ordenes = [
    { id: 'a', estado: 'recibido', recibido_en: t, monto: 100000, abono: 30000, recibido_por: 'Ana' },
    { id: 'b', estado: 'anulado', estado_antes: 'recibido', recibido_en: t, monto: 900000, abono: 500000, recibido_por: 'Ana' },
  ];
  const eventos = [
    { id: 'e1', orden_id: 'a', fecha: t, pago_monto: 30000, autor: 'Ana' },
    { id: 'e2', orden_id: 'b', fecha: t, pago_monto: 500000, autor: 'Ana' },
  ];
  const r = Mt.resumen({ ordenes, eventos, ventas: [] }, t - 3600000, t + 3600000);
  const c = Mt.cierreDia({ ordenes, eventos, ventas: [], repuestos: [] }, t - 3600000, t + 3600000, t);
  assert.equal(c.recibidas.length ?? c.recibidas, 1);
  assert.equal(c.cobrado, 30000);
  const tec = Mt.porTecnico({ ordenes, eventos, ventas: [], repuestos: [] }, t - 3600000, t + 3600000);
  assert.equal(tec[0].ingresos, 1);
  assert.equal(tec[0].cobrado, 30000);
});

test('lo hecho: arreglos, usados y nuevos de reventa con su ganancia', async () => {
  const { loHecho } = await import('../../web/js/metricas.js');
  const r = loHecho({
    ordenes: [
      { id: 'o1', estado: 'entregado', entregado_en: 50, monto: 200000, invertido: 80000 },
      { id: 'o2', estado: 'entregado', entregado_en: 60, monto: 100000 },            // sin costo
      { id: 'o3', estado: 'listo', monto: 90000, invertido: 1 },                        // no entregado
    ],
    repuestos: [{ orden_id: 'o2', costo: 30000, cantidad: 1, fecha: 55 }],
    ventas: [
      { id: 'v1', fecha: 40, precio: 1200000, costo: 900000, tipo_equipo: 'usado' },
      { id: 'v2', fecha: 45, precio: 4500000, costo: 4000000, tipo_equipo: 'nuevo' },
      { id: 'v3', fecha: 500, precio: 1, costo: 0 },                                    // fuera del periodo
    ],
  }, 0, 100);
  assert.equal(r.arreglos.n, 2);
  assert.equal(r.arreglos.cobrado, 300000);
  assert.equal(r.usados.n, 1);
  assert.equal(r.usados.ganancia, 300000);
  assert.equal(r.usados.margen, 25);
  assert.equal(r.nuevos.ganancia, 500000);
  assert.equal(r.ingreso, 300000 + 1200000 + 4500000);
  assert.equal(r.ganancia, r.arreglos.ganancia + 800000);
});

test('entrega doble: se detecta y al quitar el pago repetido el abono no cambia', () => {
  const ev = [
    { id: 'a', orden_id: 'g1', tipo: 'pago', pago_monto: 120000, pago_metodo: 'Efectivo', fecha: 1 },
    { id: 'b', orden_id: 'g1', tipo: 'estado', estado: 'entregado', pago_monto: 180000, pago_metodo: 'Nu', fecha: 2, autor: 'iPad' },
    { id: 'c', orden_id: 'g1', tipo: 'estado', estado: 'entregado', pago_monto: 180000, pago_metodo: 'Efectivo', fecha: 3, autor: 'Celular' },
  ];
  assert.equal(Mt.pagos(ev).reduce((s, p) => s + p.monto, 0), 480000);
  assert.deepEqual(Mt.entregasDobles(ev).get('g1').map((e) => e.id), ['b', 'c']);
  // la orden quedó con abono 300.000 (cada celular lo calculó por su lado): no se resta
  assert.equal(Mt.abonoTrasQuitar(300000, ev, ev[2]), 300000);
  const ev2 = ev.map((e) => (e.id === 'c' ? { ...e, pago_anulado: true, entrega_duplicada: true } : e));
  assert.equal(Mt.pagos(ev2).reduce((s, p) => s + p.monto, 0), 300000);
  assert.equal(Mt.entregasDobles(ev2).size, 0);
});

test('quitar un abono mal registrado sí baja el abono de la orden', () => {
  const ev = [
    { id: 'a', orden_id: 'g1', tipo: 'pago', pago_monto: 120000, fecha: 1 },
    { id: 'b', orden_id: 'g1', tipo: 'pago', pago_monto: 50000, fecha: 2 },
  ];
  assert.equal(Mt.abonoTrasQuitar(170000, ev, ev[1]), 120000);
  assert.equal(Mt.abonoTrasQuitar(50000, [], { id: 'x', pago_monto: 50000 }), 0);
});

test('G-0001: el historial dice entregado pero una copia vieja lo dejó en Listo', () => {
  const o = { id: 'g1', estado: 'listo', abono: 120000, monto: 300000 };
  const ev = [
    { id: 'p', orden_id: 'g1', tipo: 'pago', pago_monto: 120000, fecha: 1 },
    { id: 'l', orden_id: 'g1', tipo: 'estado', estado: 'listo', fecha: 2 },
    { id: 'n', orden_id: 'g1', tipo: 'estado', estado: 'entregado', pago_monto: 180000, pago_metodo: 'Nu', fecha: 3 },
    { id: 'c', orden_id: 'g1', tipo: 'estado', estado: 'entregado', pago_monto: 180000, fecha: 4, pago_anulado: true, entrega_duplicada: true },
    { id: 'q', orden_id: 'g1', tipo: 'pago_quitado', fecha: 5 },
  ];
  const r = Mt.entregaSinReflejar(o, ev);
  assert.equal(r.entrega.id, 'n');
  assert.equal(r.abono, 300000);
  assert.equal(Mt.entregaSinReflejar({ ...o, estado: 'entregado' }, ev), null);
  // si después de entregar se hizo un reingreso o se restauró, no se toca
  assert.equal(Mt.entregaSinReflejar(o, [...ev, { orden_id: 'g1', tipo: 'restaurado', fecha: 6 }]), null);
});

test('repuesto que no sirvió: devuelto no cuenta ni se debe; perdido sí cuenta', () => {
  const o = { id: 'o1', monto: 250000 };
  const reps = [
    { id: 'r1', orden_id: 'o1', costo: 40000, modalidad: 'apartado', pagado: false, no_sirvio: 'devuelto' },
    { id: 'r2', orden_id: 'o1', costo: 30000, modalidad: 'contado', no_sirvio: 'perdido' },
    { id: 'r3', orden_id: 'o1', costo: 90000, modalidad: 'apartado', pagado: false },
  ];
  assert.equal(Mt.margenOrden(o, reps).repuestos, 120000);
  assert.deepEqual(Mt.pendientesDePago(reps).map((r) => r.id), ['r3']);
});
