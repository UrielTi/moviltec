import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../web/js/catalogo-datos.js';
import { mensajeVenta } from '../../web/js/mensajes.js';

const iphone = {
  id: 'c1', numero: 'CA-0001', estado: 'disponible', marca: 'Apple', modelo: 'iPhone 12 Pro', color: 'Azul pacífico',
  almacenamiento: '128 GB', ram: '6 GB', procesador: 'A14 Bionic', sistema: 'iOS 17.5', red: 'Libre para cualquier operador',
  imei: '356789012345678', pantalla: 'Original', bateria: { salud: 86, ciclos: 512, tipo: 'Original' },
  estetica: 'Muy bueno', detalles_esteticos: 'rayón leve en la tapa', pruebas: ['Face ID / huella', 'Cámaras'], accesorios: ['Cable', 'Forro'],
  origen: 'Llegó dañado y se arregló', recibido_en: new Date(2026, 10, 3).getTime(), danio: 'Tapa trasera rota', arreglo: 'Cambio de tapa',
  costo_compra: 1200000, costo_arreglo: 150000, precio: 1650000, garantia_dias: 90,
};
const a52 = { id: 'c2', estado: 'arreglando', marca: 'Samsung', modelo: 'Galaxy A52', almacenamiento: '128 GB', precio: 700000, costo_compra: 400000, recibido_en: 5 };
const a15 = { id: 'c3', estado: 'vendido', marca: 'Samsung', modelo: 'Galaxy A15', precio: 500000, recibido_en: 9 };
const viejo = { id: 'c4', estado: 'disponible', marca: 'Xiaomi', modelo: 'Redmi 9', precio: 300000, borrado: true };

test('ficha completa: equipo, estado (pantalla, batería) e historia', () => {
  const f = Object.fromEntries(C.ficha(iphone).map(([t, filas]) => [t, Object.fromEntries(filas)]));
  assert.equal(f.Equipo.Procesador, 'A14 Bionic');
  assert.equal(f.Equipo.Sistema, 'iOS 17.5');
  assert.equal(f.Estado.Pantalla, 'Original');
  assert.equal(f.Estado['Batería'], '86 % · Original · 512 ciclos');
  assert.equal(f.Historia['Daño con el que llegó'], 'Tapa trasera rota');
  assert.ok(!('IMEI 2' in f.Equipo));                  // lo vacío no sale
  assert.ok(C.esIphone(iphone)); assert.ok(!C.esIphone(a52));
});

test('margen, garantía de 3 meses y mensaje para ofrecer (sin costos ni historia)', () => {
  assert.deepEqual(C.margen(iphone), { costo: 1350000, ganancia: 300000, porcentaje: 18 });
  assert.equal(C.textoGarantia(90), '3 meses'); assert.equal(C.textoGarantia(30), '1 mes'); assert.equal(C.textoGarantia(45), '45 días');
  const t = C.mensajeCatalogo(iphone, { nombre: 'Moviltec', direccion: 'Calle 1' });
  for (const x of ['iPhone 12 Pro', '128 GB', 'A14 Bionic', 'iOS 17.5', '86 %', 'Original', '$1.650.000', '3 meses', 'Moviltec']) assert.ok(t.includes(x), x);
  for (const x of ['1.200.000', 'Tapa trasera rota', 'dañado']) assert.ok(!t.includes(x), 'no debe decir ' + x);
});

test('vender: la venta copia la ficha, el costo total y la garantía', () => {
  const v = C.aVenta(iphone);
  assert.equal(v.catalogo_id, 'c1'); assert.equal(v.capacidad, '128 GB'); assert.equal(v.costo, 1350000); assert.equal(v.garantia_dias, 90);
  assert.equal(v.ficha.procesador, 'A14 Bionic');
  assert.ok(v.estado_equipo.includes('batería 86 %'));
  assert.equal(C.aVenta({ modelo: 'X' }).garantia_dias, 90);
  const msg = mensajeVenta({ ...v, numero: 'VA-0001', fecha: new Date(2026, 11, 1).getTime(), comprador: { nombre: 'Ana Ruiz' } }, { nombre: 'Moviltec' });
  assert.ok(msg.includes('Procesador:* A14 Bionic')); assert.ok(msg.includes('Garantía:* 3 meses'));
});

test('filtrar y resumir el catálogo', () => {
  const l = [iphone, a52, a15, viejo];
  assert.deepEqual(C.filtrarCatalogo(l).map((e) => e.id), ['c1', 'c2']);              // sin vender, sin borrados
  assert.deepEqual(C.filtrarCatalogo(l, { estado: 'todos', orden: 'barato' }).map((e) => e.id), ['c3', 'c2', 'c1']);
  assert.deepEqual(C.filtrarCatalogo(l, { estado: 'todos', marca: 'samsung' }).map((e) => e.id), ['c3', 'c2']);
  assert.deepEqual(C.filtrarCatalogo(l, { q: 'a14' }).map((e) => e.id), ['c1']);
  const r = C.resumenCatalogo(l);
  assert.equal(r.disponibles, 1); assert.equal(r.arreglando, 1); assert.equal(r.vendidos, 1);
  assert.equal(r.valorVenta, 1650000); assert.equal(r.gananciaEsperada, 300000); assert.equal(r.invertido, 1750000);
  assert.deepEqual(r.marcas, ['Apple', 'Samsung']);
});

test('para vender solo se pide foto, marca, modelo, almacenamiento y precio', () => {
  const minimo = { marca: 'Samsung', modelo: 'Galaxy A32', almacenamiento: '128 GB', precio: 450000 };
  assert.deepEqual(C.faltaParaVender(minimo, 1), []);                       // sin procesador, RAM, sistema, IMEI ni batería
  assert.deepEqual(C.faltaParaVender(minimo, 0), ['al menos una foto']);
  assert.deepEqual(C.faltaParaVender({ modelo: 'iPhone 11' }, 0), ['la marca', 'el almacenamiento', 'el precio', 'al menos una foto']);
  assert.equal(C.textoFalta(['el precio', 'al menos una foto']), 'Para venderlo falta el precio y al menos una foto.');
  assert.equal(C.textoFalta(['el precio']), 'Para venderlo falta el precio.');
  assert.ok(C.ficha(minimo).length);                                         // la ficha sale aunque falten los opcionales
  assert.ok(!C.mensajeCatalogo(minimo).includes('Procesador'));
});
