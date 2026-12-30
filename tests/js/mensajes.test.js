import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../web/js/mensajes.js';
import { intermedio } from '../../web/js/patron.js';

const taller = {
  nombre: 'Taller Prueba', telefono: '601 555 0000', whatsapp: '300 000 0000', direccion: 'Calle 1 # 2-3, Bogotá',
  horario: 'Lun a sáb 9-7', garantia_dias: 30, garantia_condiciones: 'No cubre golpes ni humedad.', dias_abandono: 30,
};
const orden = {
  numero: 'A-0007', estado: 'en_reparacion', fecha_estimada: new Date(2026, 11, 24, 17, 0).getTime(),
  cliente: { nombre: 'Laura Gómez', whatsapp: '310 123 4567', correo: 'laura@example.com' },
  equipo: { marca: 'Samsung', modelo: 'Galaxy A52', color: 'Negro', imei: '356789012345678' },
  falla: 'Pantalla rota', monto: 280000, abono: 80000, garantia_dias: 60,
};

for (const p of Object.keys(M.PLANTILLAS)) {
  test(`plantilla "${p}" lleva datos del taller, del cliente, estado, monto y garantía`, () => {
    const est = { recibido: 'recibido', revision: 'diagnostico', diagnostico: 'diagnosticado', cambio: 'en_reparacion', repuesto: 'esperando_repuesto', reparacion: 'en_reparacion', demora: 'demorado', listo: 'listo', entregado: 'entregado', actualizacion: 'en_reparacion', no_reparable: 'no_reparable' }[p];
    const o = { ...orden, estado: est, motivo_demora: 'El repuesto llega el viernes', entregado_en: new Date(2026, 11, 26).getTime() };
    const t = M.mensajeOrden(p, o, taller, { texto: 'Ya cambiamos el módulo' });
    for (const s of ['Taller Prueba', 'Calle 1 # 2-3', '601 555 0000', 'Laura', 'A-0007', 'Galaxy A52', '356789012345678', M.ESTADOS[est], '$280.000']) {
      assert.ok(t.includes(s), `falta "${s}" en ${p}`);
    }
    if (est === 'listo') assert.ok(!t.includes('Tiempo estimado'), 'un equipo listo no lleva tiempo estimado');
    if (!['listo', 'entregado', 'no_reparable'].includes(est)) {
      assert.ok(t.includes('Tiempo estimado'), 'falta tiempo estimado');
      assert.ok(t.includes('24 de diciembre'));
      assert.ok(t.includes('$200.000'), 'falta saldo');
    }
    if (['listo', 'entregado'].includes(p)) {
      assert.ok(t.includes('60 días'), 'falta garantía');
      assert.ok(t.includes('No cubre golpes'));
    } else {
      assert.ok(!t.includes('Garantía'), `"${p}" no debe dar garantía todavía`);
    }
  });
}

test('la demora incluye el motivo y la actualización el texto', () => {
  assert.ok(M.mensajeOrden('demora', { ...orden, estado: 'demorado', motivo_demora: 'Falta pantalla' }, taller).includes('Falta pantalla'));
  assert.ok(M.mensajeOrden('actualizacion', orden, taller, { texto: 'Ya llegó' }).includes('Ya llegó'));
});

test('entregado calcula hasta cuándo va la garantía', () => {
  const t = M.mensajeOrden('entregado', { ...orden, estado: 'entregado', entregado_en: new Date(2026, 0, 1, 10).getTime() }, taller);
  assert.ok(t.includes('hasta el') && t.includes('2 de marzo'), t);
});

test('sin monto dice que se define tras el diagnóstico', () => {
  assert.ok(M.mensajeOrden('recibido', { ...orden, monto: 0, abono: 0 }, taller).includes('por definir'));
});

test('mensaje de venta', () => {
  const v = { numero: 'VA-0001', marca: 'Apple', modelo: 'iPhone 12', capacidad: '128 GB', imei: '351234567890123', precio: 1350000,
    garantia_dias: 90, garantia_condiciones: 'No cubre pantalla rota.', fecha: new Date(2026, 11, 1).getTime(),
    comprador: { nombre: 'Pedro Ruiz', documento: '1012345678' } };
  const t = M.mensajeVenta(v, taller);
  for (const s of ['Pedro', 'iPhone 12', '351234567890123', '$1.350.000', '3 meses', '1 de marzo', 'No cubre pantalla rota', 'Taller Prueba', 'Calle 1']) {
    assert.ok(t.includes(s), `falta ${s}`);
  }
});

test('teléfonos de Colombia a formato internacional', () => {
  assert.equal(M.telefonoInternacional('310 123 4567'), '573101234567');
  assert.equal(M.telefonoInternacional('+57 310-123-4567'), '573101234567');
  assert.equal(M.telefonoInternacional('573101234567'), '573101234567');
  assert.equal(M.telefonoInternacional('+1 (305) 555-1234'), '13055551234');
  assert.equal(M.telefonoInternacional('0057 3101234567'), '573101234567');
  assert.equal(M.telefonoInternacional(''), '');
});

test('enlaces de WhatsApp por plataforma y app', () => {
  const t = 'Hola *Laura*\nOrden A-1 & más ✅';
  const wa = M.enlaceWhatsApp('3101234567', t, 'auto', 'otro');
  assert.equal(wa, 'https://wa.me/573101234567?text=' + encodeURIComponent(t));
  assert.equal(decodeURIComponent(wa.split('text=')[1]), t);
  const bus = M.enlaceWhatsApp('3101234567', t, 'business', 'android');
  assert.ok(bus.startsWith('intent://send/?phone=573101234567&text='));
  assert.ok(bus.includes('scheme=whatsapp;package=com.whatsapp.w4b;'));
  assert.ok(bus.includes('S.browser_fallback_url=' + encodeURIComponent('https://wa.me/573101234567')));
  assert.ok(bus.endsWith(';end'));
  assert.ok(M.enlaceWhatsApp('3101234567', t, 'personal', 'android').includes('package=com.whatsapp;'));
  assert.ok(M.enlaceWhatsApp('3101234567', t, 'personal', 'ios').startsWith('whatsapp://send?phone=573101234567&text='));
  assert.ok(M.enlaceWhatsApp('3101234567', t, 'business', 'ios').startsWith('https://wa.me/573101234567?text='));
});

test('enlace de correo con texto plano', () => {
  const u = M.enlaceCorreo('laura@example.com', 'Orden A-1', 'Hola *Laura*\nTu equipo & más');
  assert.ok(u.startsWith('mailto:laura@example.com?subject=Orden%20A-1&body='));
  const cuerpo = decodeURIComponent(u.split('body=')[1]);
  assert.equal(cuerpo, 'Hola Laura\r\nTu equipo & más');
});

test('detecta la plataforma', () => {
  assert.equal(M.plataforma('Mozilla/5.0 (Linux; Android 14; SM-A525F)'), 'android');
  assert.equal(M.plataforma('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'ios');
  assert.equal(M.plataforma('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'otro');
});

test('avisos: atrasados, demorados y listos sin recoger', () => {
  const ahora = Date.UTC(2026, 11, 22);
  const dia = 86400000;
  const os = [
    { id: 1, estado: 'en_reparacion', fecha_estimada: ahora - dia },
    { id: 2, estado: 'en_reparacion', fecha_estimada: ahora + dia },
    { id: 3, estado: 'listo', listo_en: ahora - 10 * dia },
    { id: 4, estado: 'listo', listo_en: ahora - dia },
    { id: 5, estado: 'entregado', fecha_estimada: ahora - 5 * dia },
    { id: 6, estado: 'diagnostico', fecha_estimada: ahora - 3 * dia, borrado: 1 },
    { id: 7, estado: 'demorado', fecha_estimada: ahora + dia },
  ];
  const a = M.avisos(os, ahora, 3);
  assert.deepEqual(a.atrasadas.map((o) => o.id), [1]);
  assert.deepEqual(a.sinRecoger.map((o) => o.id), [3]);
  assert.deepEqual(a.demoradas.map((o) => o.id), [7]);
  const b = M.avisos([...os, { id: 8, estado: 'demorado', fecha_estimada: ahora - dia }], ahora, 3);
  assert.deepEqual(b.atrasadas.map((o) => o.id), [1, 8]);
  assert.deepEqual(b.demoradas.map((o) => o.id), [7, 8], 'un demorado atrasado también sale en Demorados');
});

test('formato de pesos colombianos', () => {
  assert.equal(M.pesos(1350000), '$1.350.000');
  assert.equal(M.pesos(0), '$0');
  assert.equal(M.pesos('25000'), '$25.000');
});

test('patrón: puntos intermedios como en Android', () => {
  assert.equal(intermedio(1, 3), 2);
  assert.equal(intermedio(1, 9), 5);
  assert.equal(intermedio(7, 1), 4);
  assert.equal(intermedio(1, 6), null);
  assert.equal(intermedio(2, 8), 5);
});

// ---------- condiciones de la orden de servicio del taller
import { conDefectos, TALLER_DEFECTO, puntos } from '../../web/js/taller.js';

test('las condiciones por defecto son las de la orden de servicio en papel', () => {
  const c = conDefectos({});
  for (const s of ['reportados como perdidos o robados', 'mojados o en avanzado estado de deterioro', 'reclamados después de 30 días', 'Ley 1581'])
    assert.ok(c.condiciones_ingreso.includes(s), s);
  for (const s of ['solamente por el repuesto cambiado', 'display, táctil ni flex', 'equipos de segunda', 'sellos de garantía', 'Ley 1231'])
    assert.ok(c.garantia_condiciones.includes(s), s);
  assert.equal(puntos(c.condiciones_ingreso).length, 4);
});

test('los textos viejos sin cambiar se actualizan, pero lo escrito por el taller se respeta', () => {
  const viejo = 'La garantía cubre solo la pieza cambiada y la mano de obra realizada. No cubre golpes, humedad, pantallas rotas después de la entrega, equipos abiertos por terceros ni sellos rotos.';
  assert.equal(conDefectos({ garantia_condiciones: viejo, nombre: 'Mi taller' }).garantia_condiciones, TALLER_DEFECTO.garantia_condiciones);
  assert.equal(conDefectos({ nombre: 'Mi taller' }).nombre, 'Mi taller');
  assert.equal(conDefectos({ garantia_condiciones: 'Mi texto propio' }).garantia_condiciones, 'Mi texto propio');
});

test('el cliente recibe las condiciones y la garantía punto por punto', () => {
  const t = conDefectos({ ...taller, garantia_condiciones: '' });   // sin texto propio: usa el del papel
  const recibido = M.mensajeOrden('recibido', orden, t);
  assert.ok(recibido.includes('*Ten en cuenta:*\n• De ninguna manera se responde'));
  assert.ok(recibido.includes('• No nos hacemos responsables por teléfonos que sean reclamados después de 30 días.'));
  const entregado = M.mensajeOrden('entregado', { ...orden, entregado_en: Date.now() }, t);
  assert.ok(entregado.includes('• La garantía es solamente por el repuesto cambiado y no cubre display, táctil ni flex.'));
  assert.ok(M.mensajeOrden('listo', orden, t).includes('Pasados 30 días no nos hacemos responsables'));
});

test('recibido: qué deja, cómo llegó, qué se le hará y de qué no respondemos (sin garantía)', () => {
  const o = { ...orden, estado: 'recibido', sim: 'Deja SIM', memoria: 'No deja', accesorios: ['Cargador'],
    recepcion: { enciende: 'Sí', pantalla: 'Rota', humedad: 'Sí, mojado', golpes: 'Golpes fuertes', observaciones: 'Rayón en la cámara' },
    diagnostico: 'Cambio de pantalla' };
  const t = M.mensajeOrden('recibido', o, taller);
  for (const s of ['*Por qué lo trae:* Pantalla rota', 'SIM: Deja SIM', 'Memoria: No deja', 'Accesorios: Cargador', 'Pantalla: Rota',
    'Humedad: Sí, mojado', 'Golpes / marco: Golpes fuertes', 'Observaciones: Rayón en la cámara', '*Lo que vamos a hacer:* Cambio de pantalla',
    'llegó *mojado*', 'llegó *golpeado*']) assert.ok(t.includes(s), `falta "${s}"`);
  assert.ok(!t.includes('Garantía') && !t.includes('60 días'));
  const sano = M.mensajeOrden('recibido', { ...orden, estado: 'recibido', recepcion: { humedad: 'No', golpes: 'Sin golpes' } }, taller);
  assert.ok(!sano.includes('mojado') && !sano.includes('golpeado') && sano.includes('SIM: No deja'));
});

test('listo sin reclamar: desde cuándo está listo, saldo y lo acordado', () => {
  const ahora = Date.now();
  const o = { numero: 'A-0007', estado: 'sin_reclamar', listo_en: ahora - 5 * 86400000, monto: 120000, abono: 20000,
    cliente: { nombre: 'Luis Pérez' }, equipo: { marca: 'Xiaomi', modelo: 'Redmi 12' } };
  const t = M.mensajeOrden('sin_reclamar', o, { nombre: 'Moviltec', dias_abandono: 30 });
  assert.match(t, /listo desde el/);
  assert.match(t, /hace 5 días/);
  assert.match(t, /cumplas con lo acordado/);
  assert.match(t, /100\.000/);
  assert.match(t, /30 días/);
  assert.ok(!/Tiempo estimado/.test(t));
  assert.equal(M.plantillaPorEstado('sin_reclamar'), 'sin_reclamar');
  assert.ok(M.esListo('sin_reclamar') && M.esListo('listo') && !M.esListo('reingreso'));
});

test('estado Diagnóstico: va después de En revisión y le dice al cliente la falla, otros problemas y el total', () => {
  const claves = Object.keys(M.ESTADOS);
  assert.equal(claves.indexOf('diagnosticado'), claves.indexOf('diagnostico') + 1);
  assert.equal(M.ESTADOS.diagnosticado, 'Diagnóstico');
  assert.ok(M.ESTADOS_ABIERTOS.includes('diagnosticado'));
  assert.equal(M.plantillaPorEstado('diagnosticado'), 'diagnostico');
  const o = { numero: 'A-0007', estado: 'diagnosticado', cliente: { nombre: 'Lucia Sanchez', whatsapp: '3001234567' },
    equipo: { marca: 'Apple', modelo: 'iPhone 14' }, falla: 'No carga', diagnostico: 'Pin de carga dañado',
    problemas: ['Batería al 70%', 'Cámara trasera con manchas'], monto: 180000, abono: 30000 };
  const t = M.mensajeOrden('diagnostico', o, { nombre: 'SC Móvil Tec' });
  assert.match(t, /Hola Lucia, ya revisamos tu equipo/);
  assert.match(t, /\*Falla encontrada:\* Pin de carga dañado/);
  assert.match(t, /• Batería al 70%\n• Cámara trasera con manchas/);
  assert.match(t, /\*Total de la reparación:\* \$180\.000/);
  assert.match(t, /\*Saldo:\* \$150\.000/);
  assert.match(t, /¿Autorizas la reparación\?/);
  assert.equal((t.match(/Pin de carga dañado/g) || []).length, 1, 'el diagnóstico no se repite');
  assert.deepEqual(M.problemasDe({ problemas: 'uno\n\n dos ' }), ['uno', 'dos']);
});

test('no funcionó: el mensaje cuenta qué se probó, qué pasó, qué sigue y si cambia el valor', () => {
  const base = { numero: 'A-0009', estado: 'diagnosticado', cliente: { nombre: 'Lucia Sanchez' }, equipo: { marca: 'Apple', modelo: 'iPhone 14' },
    diagnostico: 'Cambiar IC de carga', monto: 250000, abono: 30000,
    intentos: [{ antes: 'Pin de carga', que_paso: 'No funcionó', detalle: 'sigue sin cargar', ahora: 'Cambiar IC de carga', monto_antes: 180000, monto: 250000 }] };
  const t = M.mensajeOrden('cambio', base, { nombre: 'SC Móvil Tec' });
  assert.match(t, /Probamos con \*Pin de carga\*, pero no funcionó: sigue sin cargar\./);
  assert.match(t, /\*Ahora vamos a:\* Cambiar IC de carga/);
  assert.match(t, /antes \$180\.000, ahora \*\$250\.000\*/);
  assert.match(t, /\*Saldo:\* \$220\.000/);
  assert.match(t, /¿Autorizas el cambio\?/);
  const igual = M.mensajeOrden('cambio', { ...base, estado: 'en_reparacion', monto: 180000, intentos: [{ ...base.intentos[0], que_paso: 'El repuesto salió malo', detalle: '', monto: 180000 }] }, {});
  assert.match(igual, /pero el repuesto salió malo\./);
  assert.match(igual, /El valor sigue igual: \*\$180\.000\*/);
  assert.ok(!igual.includes('¿Autorizas'));
});
