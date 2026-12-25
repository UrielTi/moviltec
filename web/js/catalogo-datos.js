// Catálogo de celulares para vender: lógica sin pantalla (se prueba con Node).
// Los equipos se reciben dañados, se arreglan y se venden con 3 meses de garantía.
import { pesos, fecha } from './mensajes.js';

const DIA = 86400000;
export const GARANTIA_DIAS = 90;   // 3 meses

export const ESTADOS_CAT = {
  arreglando: 'En arreglo',
  disponible: 'Disponible',
  reservado: 'Apartado por un cliente',
  vendido: 'Vendido',
};
/** Usado (llegó dañado o se compró a un cliente) o nuevo comprado a un proveedor para revender. */
export const TIPOS = { usado: 'Usado / arreglado', nuevo: 'Nuevo para reventa' };
export const OPCIONES = {
  estado_compra: ['Nuevo sellado', 'Nuevo (caja abierta)', 'Usado como nuevo', 'Usado con detalles', 'Dañado'],
  pantalla: ['Original', 'Original cambiada', 'Genérica OLED', 'Genérica (incell / LCD)'],
  bateria: ['Original', 'Original cambiada', 'Genérica'],
  estetica: ['Como nuevo', 'Muy bueno', 'Bueno', 'Con detalles'],
  origen: ['Llegó dañado y se arregló', 'Comprado a un cliente', 'Recibido como parte de pago', 'Otro'],
  accesorios: ['Cargador', 'Cable', 'Caja', 'Forro', 'Vidrio templado', 'Audífonos'],
  red: ['Libre para cualquier operador', 'Solo un operador'],
  pruebas: ['Pantalla y táctil', 'Face ID / huella', 'Cámaras', 'Audio y micrófono', 'Carga', 'Señal y llamadas', 'Wi-Fi y Bluetooth', 'Botones'],
};
export const ALMACENAMIENTO = ['16 GB', '32 GB', '64 GB', '128 GB', '256 GB', '512 GB', '1 TB'];
export const RAM = ['2 GB', '3 GB', '4 GB', '6 GB', '8 GB', '12 GB', '16 GB'];

export const esIphone = (e) => /apple|iphone/i.test(`${e.marca || ''} ${e.modelo || ''}`);
export const tituloEquipo = (e) => [e.marca, e.modelo].filter(Boolean).join(' ') || 'Celular';
export const subtituloEquipo = (e) => [e.almacenamiento, e.ram ? e.ram + ' RAM' : '', e.color].filter(Boolean).join(' · ');
const n = (v) => Number(v) || 0;
/** Lo gastado en repuestos para el equipo: la lista si la hay, si no el valor suelto de antes. */
export const costoRepuestos = (e) => (Array.isArray(e.repuestos_agregados) && e.repuestos_agregados.length
  ? e.repuestos_agregados.reduce((s, r) => s + n(r.costo), 0) : n(e.costo_arreglo));
export const costoTotal = (e) => n(e.costo_compra) + costoRepuestos(e);
export function margen(e) {
  const costo = costoTotal(e), precio = n(e.precio);
  return { costo, ganancia: precio - costo, porcentaje: precio > 0 ? Math.round(((precio - costo) / precio) * 100) : null };
}
export const garantiaHasta = (desde, dias = GARANTIA_DIAS) => (desde || 0) + (Number(dias) || 0) * DIA;
/** Texto de la garantía: 90 días = "3 meses". */
export function textoGarantia(dias) {
  const d = Number(dias) || 0;
  if (!d) return 'Sin garantía';
  if (d % 30 === 0) return `${d / 30} ${d === 30 ? 'mes' : 'meses'}`;
  return `${d} días`;
}

/** Batería en una frase: "89 % · Original · 412 ciclos". */
export function textoBateria(e) {
  const b = e.bateria || {};
  return [b.salud != null && b.salud !== '' ? `${b.salud} %` : '', b.tipo, b.ciclos ? `${b.ciclos} ciclos` : ''].filter(Boolean).join(' · ');
}

/** La ficha del equipo en grupos [título, [[dato, valor], ...]]: para la pantalla y el mensaje. */
export function ficha(e) {
  const grupos = [
    ['Equipo', [
      ['Marca', e.marca], ['Modelo', e.modelo], ['Color', e.color],
      ['Almacenamiento', e.almacenamiento], ['RAM', e.ram], ['Procesador', e.procesador],
      ['Sistema', e.sistema], ['Red', e.red],
      ['IMEI', e.imei], ['IMEI 2', e.imei2],
    ]],
    ['Estado', [
      ['Pantalla', [e.pantalla, e.pantalla_detalle].filter(Boolean).join(' · ')],
      ['Batería', textoBateria(e)],
      ['Estética', [e.estetica, e.detalles_esteticos].filter(Boolean).join(' · ')],
      ['Funciona', (e.pruebas || []).join(', ')],
      ['Incluye', (e.accesorios || []).join(', ')],
    ]],
    ['Historia', [
      ['Cómo llegó', e.origen],
      ['Recibido', e.recibido_en ? fecha(e.recibido_en, false) : ''],
      ['Daño con el que llegó', e.danio],
      ['Qué se le hizo', e.arreglo],
    ]],
  ];
  return grupos.map(([t, filas]) => [t, filas.filter(([, v]) => v != null && String(v).trim() !== '')]).filter(([, f]) => f.length);
}

/** Mensaje para ofrecer el equipo a un cliente (WhatsApp, estados, redes). Sin costos ni historia interna. */
export function mensajeCatalogo(e, taller = {}) {
  const l = [
    `📱 *${tituloEquipo(e)}*${e.almacenamiento ? ' · ' + e.almacenamiento : ''}${e.color ? ' · ' + e.color : ''}`,
    [
      e.ram ? `• RAM: ${e.ram}` : '',
      e.procesador ? `• Procesador: ${e.procesador}` : '',
      e.sistema ? `• Sistema: ${e.sistema}` : '',
      e.pantalla ? `• Pantalla: ${e.pantalla}` : '',
      textoBateria(e) ? `• Batería: ${textoBateria(e)}` : '',
      e.estetica ? `• Estado: ${e.estetica}${e.detalles_esteticos ? ' (' + e.detalles_esteticos + ')' : ''}` : '',
      e.red ? `• ${e.red}` : '',
      (e.accesorios || []).length ? `• Incluye: ${e.accesorios.join(', ')}` : '',
      (e.pruebas || []).length ? `• Revisado: ${e.pruebas.join(', ')}` : '',
    ].filter(Boolean).join('\n'),
    e.precio ? `💰 *Precio:* ${pesos(e.precio)}` : '',
    `🛡️ *Garantía:* ${textoGarantia(e.garantia_dias ?? GARANTIA_DIAS)} en ${taller.nombre || 'el taller'}.`,
    [taller.nombre, taller.direccion, taller.whatsapp || taller.telefono].filter(Boolean).join(' · '),
  ];
  return l.filter(Boolean).join('\n\n');
}

/** Datos del equipo que se copian a la venta (así la venta guarda la ficha aunque el catálogo cambie). */
export function aVenta(e) {
  return {
    catalogo_id: e.id, catalogo_numero: e.numero,
    marca: e.marca || '', modelo: e.modelo || '', color: e.color || '', capacidad: e.almacenamiento || '', imei: e.imei || '',
    estado_equipo: [e.estetica, e.pantalla ? 'pantalla ' + e.pantalla.toLowerCase() : '', textoBateria(e) ? 'batería ' + textoBateria(e) : ''].filter(Boolean).join(', '),
    precio: n(e.precio), costo: costoTotal(e) || null,
    tipo_equipo: e.tipo || 'usado', proveedor: e.proveedor || '', costo_compra: n(e.costo_compra) || null, costo_repuestos: costoRepuestos(e) || null,
    garantia_dias: e.garantia_dias ?? GARANTIA_DIAS,
    ficha: { ram: e.ram, procesador: e.procesador, sistema: e.sistema, pantalla: e.pantalla, bateria: textoBateria(e), estetica: e.estetica, accesorios: e.accesorios || [] },
  };
}

/** Busca y filtra el catálogo. `estado`: 'activos' (sin vender), un estado, o 'todos'. */
export function filtrarCatalogo(lista, { estado = 'activos', q = '', marca = '', orden = 'nuevos' } = {}) {
  const t = q.trim().toLowerCase();
  const r = lista.filter((e) => !e.borrado)
    .filter((e) => (estado === 'todos' ? true : estado === 'activos' ? e.estado !== 'vendido' : e.estado === estado))
    .filter((e) => !marca || (e.marca || '').toLowerCase() === marca.toLowerCase())
    .filter((e) => !t || [e.numero, e.marca, e.modelo, e.color, e.almacenamiento, e.imei, e.procesador, e.sistema].some((v) => String(v || '').toLowerCase().includes(t)));
  const orden2 = {
    nuevos: (a, b) => (b.recibido_en || b.creado_en || 0) - (a.recibido_en || a.creado_en || 0),
    barato: (a, b) => n(a.precio) - n(b.precio),
    caro: (a, b) => n(b.precio) - n(a.precio),
  }[orden] || (() => 0);
  return r.sort(orden2);
}

/** Totales del catálogo: lo que hay para vender, lo invertido y lo que se ganaría vendiéndolo todo. */
export function resumenCatalogo(lista) {
  const vivos = lista.filter((e) => !e.borrado);
  const enVenta = vivos.filter((e) => e.estado === 'disponible' || e.estado === 'reservado');
  const sinVender = vivos.filter((e) => e.estado !== 'vendido');
  return {
    disponibles: vivos.filter((e) => e.estado === 'disponible').length,
    reservados: vivos.filter((e) => e.estado === 'reservado').length,
    arreglando: vivos.filter((e) => e.estado === 'arreglando').length,
    vendidos: vivos.filter((e) => e.estado === 'vendido').length,
    nuevos: sinVender.filter((e) => e.tipo === 'nuevo').length,
    valorVenta: enVenta.reduce((s, e) => s + n(e.precio), 0),
    invertido: sinVender.reduce((s, e) => s + costoTotal(e), 0),
    gananciaEsperada: enVenta.reduce((s, e) => s + margen(e).ganancia, 0),
    marcas: [...new Set(vivos.map((e) => e.marca).filter(Boolean))].sort(),
  };
}

/**
 * Lo mínimo para poner un celular a la venta: modelo, marca, almacenamiento, precio y al menos una foto.
 * Todo lo demás (procesador, RAM, sistema, IMEI, batería…) es opcional.
 * Mientras está "En arreglo" basta con el modelo.
 */
export function faltaParaVender(e, nFotos = 0) {
  const falta = [];
  if (!String(e.modelo || '').trim()) falta.push('el modelo');
  if (!String(e.marca || '').trim()) falta.push('la marca');
  if (!String(e.almacenamiento || '').trim()) falta.push('el almacenamiento');
  if (!(Number(e.precio) > 0)) falta.push('el precio');
  if (!(nFotos > 0)) falta.push('al menos una foto');
  return falta;
}
export const textoFalta = (falta) => `Para venderlo falta ${falta.length > 1 ? falta.slice(0, -1).join(', ') + ' y ' + falta.at(-1) : falta[0]}.`;
