import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodo, danios, pagos, resumen } from '../../web/js/metricas.js';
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
