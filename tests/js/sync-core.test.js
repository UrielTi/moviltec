import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gana, decidirEntrante, aCambio, aLocal, puedeLimpiar, nuevoId, numeroOrden, calcularDesfase, horaCorregida, candidatosServidor } from '../../web/js/sync-core.js';

test('gana la edición más nueva y el empate se decide por id de dispositivo', () => {
  assert.equal(gana({ actualizado: 2, por: 'a' }, { actualizado: 1, por: 'z' }), true);
  assert.equal(gana({ actualizado: 1, por: 'z' }, { actualizado: 2, por: 'a' }), false);
  assert.equal(gana({ actualizado: 5, por: 'dB' }, { actualizado: 5, por: 'dA' }), true);
  assert.equal(gana({ actualizado: 5, por: 'dA' }, { actualizado: 5, por: 'dB' }), false);
  assert.equal(gana({ actualizado: 1, por: 'a' }, null), true);
});

test('un registro local sin cambios siempre toma la versión del PC', () => {
  assert.equal(decidirEntrante({ actualizado: 99, por: 'z', _sucio: 0 }, { actualizado: 1, por: 'a' }), 'aplicar');
  assert.equal(decidirEntrante(undefined, { actualizado: 1, por: 'a' }), 'aplicar');
});

test('un cambio local pendiente no se pisa con una versión más vieja del PC', () => {
  const local = { actualizado: 10, por: 'dA', _sucio: 1 };
  assert.equal(decidirEntrante(local, { actualizado: 9, por: 'dB' }), 'conservar');
  assert.equal(decidirEntrante(local, { actualizado: 11, por: 'dB' }), 'aplicar');
});

test('aCambio no envía campos internos y aLocal los restaura', () => {
  const c = aCambio('ordenes', { id: 'A1', actualizado: 3, por: 'dA', borrado: 0, _sucio: 1, _rechazo: 'x', estado: 'listo' });
  assert.deepEqual(c, { tabla: 'ordenes', id: 'A1', actualizado: 3, por: 'dA', borrado: false, datos: { estado: 'listo' } });
  const l = aLocal({ ...c, borrado: false });
  assert.equal(l._sucio, 0);
  assert.equal(l.estado, 'listo');
  assert.equal(l.borrado, 0);
});

test('solo se limpia el pendiente si no se editó mientras subía', () => {
  const env = { actualizado: 5, por: 'dA' };
  assert.equal(puedeLimpiar({ actualizado: 5, por: 'dA' }, env), true);
  assert.equal(puedeLimpiar({ actualizado: 6, por: 'dA' }, env), false);
  assert.equal(puedeLimpiar(undefined, env), false);
});

test('ids únicos con la letra del dispositivo y válidos para el servidor', () => {
  const ids = new Set();
  for (let i = 0; i < 5000; i++) ids.add(nuevoId('B', 1700000000000));
  assert.equal(ids.size, 5000);
  for (const id of [...ids].slice(0, 50)) assert.match(id, /^B[0-9a-z]{18,}$/);
  assert.notEqual(nuevoId('A', 1), nuevoId('B', 1));
});

test('números de orden por dispositivo', () => {
  assert.equal(numeroOrden('A', 1), 'A-0001');
  assert.equal(numeroOrden('B', 123, 'MT'), 'MTB-0123');
  assert.equal(numeroOrden('A', 1, 'V'), 'VA-0001');
});

test('corrige el reloj del celular con la hora del PC', () => {
  assert.equal(calcularDesfase(1000, 1200, 61100), 60000);
  assert.equal(horaCorregida(60000, 1000), 61000);
});

test('direcciones del PC: también se prueba el puerto de siempre si quedó en otro', () => {
  const l = candidatosServidor('https://192.168.1.29:8783', 'https://192.168.1.29:8783', ['https://pc.tail.ts.net:8783']);
  assert.deepEqual(l, ['https://192.168.1.29:8783', 'https://pc.tail.ts.net:8783', 'https://192.168.1.29:8781', 'https://pc.tail.ts.net:8781']);
  assert.deepEqual(candidatosServidor('https://a:8781', '', []), ['https://a:8781']);
});

test('con _base no se pisa lo editado sin subir: el PC une los cambios', () => {
  const local = { id: 'x', actualizado: 5, por: 'a', _sucio: 1, _base: { estado: 'recibido' }, estado: 'listo' };
  assert.equal(decidirEntrante(local, { actualizado: 9, por: 'b' }), 'conservar');
  const c = aCambio('ordenes', local);
  assert.deepEqual(c.base, { estado: 'recibido' });
  assert.equal(c.datos._base, undefined);
  assert.deepEqual(aLocal({ id: 'x', actualizado: 9, por: 'b', datos: { estado: 'demorado' } })._base, { estado: 'demorado' });
});
