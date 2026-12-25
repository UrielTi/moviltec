import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proximoPago, estadoDeuda, planDePago, pagadoEntre } from '../../web/js/deudas-datos.js';

const f = (a, m, d, h = 12) => new Date(a, m - 1, d, h).getTime();

test('deuda mensual: el primer pago es el siguiente día de pago después de crearla', () => {
  const d = { frecuencia: 'mensual', monto: 800000, dia_pago: 5, creado_en: f(2026, 12, 20) };
  const p = proximoPago(d, f(2026, 12, 25));
  assert.equal(new Date(p.vence).getDate(), 5);
  assert.equal(new Date(p.vence).getMonth(), 0);   // enero
  assert.equal(p.periodo, '2027-01');
  assert.equal(p.falta, 800000);
});

test('pago parcial y completo de un mes pasan al siguiente', () => {
  const d = { frecuencia: 'mensual', monto: 300000, dia_pago: 10, creado_en: f(2026, 12, 1), pagos: [{ periodo: '2026-12', monto: 100000, fecha: f(2026, 12, 8) }] };
  assert.equal(proximoPago(d, f(2026, 12, 9)).falta, 200000);
  d.pagos.push({ periodo: '2026-12', monto: 200000, fecha: f(2026, 12, 9) });
  const p = proximoPago(d, f(2026, 12, 9));
  assert.equal(p.periodo, '2027-01');
});

test('estado: vencida, pronto según los días de aviso, al día y pagada', () => {
  const d = { frecuencia: 'mensual', monto: 100000, dia_pago: 10, aviso_dias: 5, creado_en: f(2026, 11, 1) };
  assert.equal(estadoDeuda(d, f(2026, 11, 2)).estado, 'al_dia');
  assert.equal(estadoDeuda(d, f(2026, 11, 7)).estado, 'pronto');
  assert.equal(estadoDeuda(d, f(2026, 11, 12)).estado, 'vencida');   // noviembre sin pagar
  const u = { frecuencia: 'unica', monto: 50000, vence: f(2026, 12, 30), pagos: [{ periodo: 'unica', monto: 50000, fecha: f(2026, 12, 20) }] };
  assert.equal(estadoDeuda(u, f(2026, 12, 21)).estado, 'pagada');
});

test('el día 31 en un mes corto se paga el último día', () => {
  const d = { frecuencia: 'mensual', monto: 1, dia_pago: 31, creado_en: f(2027, 2, 1) };
  assert.equal(new Date(proximoPago(d, f(2027, 2, 2)).vence).getDate(), 28);
});

test('plan de pago: total de los próximos 30 días y cuánto generar por día', () => {
  const hoy = f(2026, 12, 25);
  const deudas = [
    { id: 'a', nombre: 'Arriendo', frecuencia: 'mensual', monto: 900000, dia_pago: 5, creado_en: f(2026, 12, 1), pagos: [{ periodo: '2026-12', monto: 900000, fecha: f(2026, 12, 5) }] },
    { id: 'b', nombre: 'Luz', frecuencia: 'mensual', monto: 120000, dia_pago: 20, creado_en: f(2026, 12, 1) },   // diciembre vencido
    { id: 'c', nombre: 'Préstamo', frecuencia: 'unica', monto: 2000000, vence: f(2027, 3, 1) },   // fuera de los 30 días
  ];
  const p = planDePago(deudas, hoy);
  assert.deepEqual(p.items.map((i) => i.deuda.id), ['b', 'a']);
  assert.equal(p.vencido, 120000);
  assert.equal(p.total, 1020000);
  assert.equal(p.mensual, 1020000);
  assert.equal(p.items[0].porDia, 120000);   // vencida: se cubre ya
  assert.equal(p.items[1].porDia, Math.ceil(900000 / 12));   // 12 días hasta el 5 de enero
  assert.equal(pagadoEntre(deudas, f(2026, 12, 1), f(2027, 1, 1)), 900000);
});
