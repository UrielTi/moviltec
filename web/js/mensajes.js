// Mensajes al cliente (WhatsApp y correo). Módulo puro: se prueba con Node.

export const ESTADOS = {
  recibido: 'Recibido',
  diagnostico: 'En revisión',
  diagnosticado: 'Diagnóstico',
  esperando_repuesto: 'Esperando repuesto',
  en_reparacion: 'En reparación',
  demorado: 'Demorado',
  listo: 'Listo para recoger',
  sin_reclamar: 'Listo sin reclamar',
  entregado: 'Entregado',
  no_reparable: 'No reparable',
  reingreso: 'Reingreso por garantía',
  anulado: 'Anulado',
};
/** Listo para entregar: recién terminado o ya avisado y sin reclamar. */
export const esListo = (e) => e === 'listo' || e === 'sin_reclamar';
export const ESTADOS_ABIERTOS = ['recibido', 'diagnostico', 'diagnosticado', 'esperando_repuesto', 'en_reparacion', 'demorado'];

export const PLANTILLAS = {
  recibido: 'Equipo recibido',
  revision: 'En revisión',
  diagnostico: 'Diagnóstico y valor',
  cambio: 'No funcionó: probamos otra cosa',
  repuesto: 'Esperando repuesto',
  reparacion: 'En reparación',
  actualizacion: 'Novedad / actualización',
  demora: 'Va a tardar más',
  listo: 'Listo para recoger',
  sin_reclamar: 'Listo sin reclamar (recordatorio)',
  entregado: 'Entregado',
  no_reparable: 'No reparable',
};

const DIA = 86400000;

/** Chequeo del equipo al recibirlo: [clave, título, opciones]. Lo usan el ingreso y el mensaje de recibido. */
export const CHEQUEO = [
  ['enciende', 'Enciende', ['Sí', 'No', 'A veces']],
  ['pantalla', 'Pantalla', ['Bien', 'Rayada', 'Rota', 'Sin imagen', 'No se pudo comprobar']],
  ['tactil', 'Táctil', ['Bien', 'Falla', 'No se pudo comprobar']],
  ['golpes', 'Golpes / marco', ['Sin golpes', 'Golpes leves', 'Golpes fuertes', 'Doblado']],
  ['tapa', 'Tapa trasera', ['Bien', 'Rayada', 'Rota']],
  ['humedad', 'Humedad', ['No', 'Sí, mojado', 'Indicador activado', 'No se pudo comprobar']],
  ['camaras', 'Cámaras', ['Bien', 'Falla', 'No se pudo comprobar']],
  ['carga', 'Carga', ['Bien', 'No carga', 'Intermitente', 'No se pudo comprobar']],
  ['botones', 'Botones', ['Bien', 'Falla', 'No se pudo comprobar']],
  ['senal', 'Señal / SIM', ['Bien', 'Sin señal', 'No se pudo comprobar']],
  ['cuenta', 'Cuenta iCloud / Google', ['No tiene', 'Activa (cliente da acceso)', 'Activa sin acceso', 'No sabe', 'No se pudo identificar']],
];
/** Órdenes viejas decían "No se pudo probar": se leen con el nombre nuevo. */
export const normalizarChequeo = (v) => (v === 'No se pudo probar' ? 'No se pudo comprobar' : v);

/** Cómo llegó el equipo, según el chequeo. */
export function condicionEquipo(o = {}) {
  const r = o.recepcion || {};
  return {
    mojado: /^sí|indicador/i.test(r.humedad || ''),
    golpeado: /leves|fuertes|doblado/i.test(r.golpes || '') || r.pantalla === 'Rota' || r.tapa === 'Rota',
    noEnciende: r.enciende === 'No',
    cuentaSinAcceso: r.cuenta === 'Activa sin acceso',
  };
}

/** Avisos de lo que el taller no responde, según cómo llegó el equipo. */
export function responsabilidades(o = {}) {
  const c = condicionEquipo(o);
  const l = [];
  if (c.mojado) l.push('Tu equipo llegó *mojado*: el daño por líquido puede seguir avanzando durante la revisión. No nos hacemos responsables si deja de encender o aparecen otras fallas por la humedad.');
  if (c.golpeado) l.push('Tu equipo llegó *golpeado*: al abrirlo pueden aparecer daños ocultos. No nos hacemos responsables por fallas causadas por esos golpes.');
  if (c.noEnciende) l.push('El equipo *no enciende*: no pudimos probar pantalla, cámaras, táctil ni otras funciones al recibirlo. No respondemos por fallas que aparezcan al encenderlo.');
  if (c.cuentaSinAcceso) l.push('Tiene una cuenta iCloud o Google activa sin acceso: no respondemos por bloqueos de la cuenta.');
  return l;
}

/** Mensaje que corresponde a cada estado (siempre opcional: el cliente puede no tener cómo leerlo). */
export function plantillaPorEstado(e) {
  return {
    recibido: 'recibido', diagnostico: 'revision', diagnosticado: 'diagnostico', esperando_repuesto: 'repuesto', en_reparacion: 'reparacion',
    demorado: 'demora', listo: 'listo', sin_reclamar: 'sin_reclamar', entregado: 'entregado', no_reparable: 'no_reparable',
  }[e] || 'actualizacion';
}

/** Formas de pago, las mismas del inventario. */
export const METODOS_PAGO = ['Efectivo', 'Nequi', 'Nu', 'Bancolombia'];

/** ¿El cliente tiene a dónde avisarle? (a veces deja su único celular en el taller) */
export const tieneContacto = (c = {}) => !!(String(c.whatsapp || '').trim() || String(c.correo || '').trim());

/**
 * Al tocar varias veces WhatsApp, Business o correo para el mismo aviso, el historial guarda un solo
 * evento. Devuelve el evento de mensaje reciente (15 min) de esa orden y plantilla, si existe.
 */
export function mensajeReciente(eventos, ordenId, plantilla, ahora = Date.now()) {
  return eventos
    .filter((e) => !e.borrado && e.orden_id === ordenId && e.tipo === 'mensaje' && e.plantilla === plantilla && ahora - e.fecha < 15 * 60000)
    .sort((a, b) => b.fecha - a.fecha)[0] || null;
}

/** Texto del historial para un mensaje enviado por uno o varios canales. */
export function textoMensaje(plantilla, canales) {
  return `Mensaje “${PLANTILLAS[plantilla] || 'venta'}” por ${[...new Set(canales)].join(' y ')}`;
}

export function pesos(n) {
  const v = Math.round(Number(n) || 0);
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${v < 0 ? '-' : ''}$${s}`;
}

export function fecha(ms, conHora = true) {
  if (!ms) return 'por confirmar';
  const d = new Date(ms);
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  let s = `${dias[d.getDay()]} ${d.getDate()} de ${meses[d.getMonth()]}`;
  if (conHora) {
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    s += `, ${(h % 12) || 12}:${m} ${h < 12 ? 'a. m.' : 'p. m.'}`;
  }
  return s;
}

/** Teléfono a formato internacional sin "+" (Colombia por defecto). */
export function telefonoInternacional(tel, pais = '57') {
  let d = String(tel || '').replace(/\D/g, '');
  if (!d) return '';
  if (String(tel).trim().startsWith('+')) return d;
  if (d.startsWith('00')) return d.slice(2);
  if (d.length === 10 && d.startsWith('3')) return pais + d;      // celular colombiano
  if (d.length === 7 || d.length === 10) return pais + d;         // fijo
  return d;
}

export const saldo = (o) => Math.max(0, (Number(o.monto) || 0) - (Number(o.abono) || 0));

function equipoTexto(e = {}) {
  return [e.marca, e.modelo, e.color].filter(Boolean).join(' ') || 'Equipo';
}

function garantiaDias(o, taller) {
  return Number(o.garantia_dias ?? taller.garantia_dias ?? 0) || 0;
}

function bloqueTaller(taller) {
  const l = [`*${taller.nombre || 'Taller'}*`];
  if (taller.direccion) l.push(`📍 ${taller.direccion}`);
  const tels = [taller.telefono, taller.whatsapp].filter(Boolean);
  if (tels.length) l.push(`📞 ${[...new Set(tels)].join(' · ')}`);
  if (taller.horario) l.push(`🕘 ${taller.horario}`);
  return l.join('\n');
}

/** Por qué no funcionó lo que se intentó (al cambiar de plan). */
export const QUE_PASO = ['No funcionó', 'El repuesto salió malo', 'Apareció otra falla', 'Hubo un cambio'];

/** Intentos que no funcionaron, del primero al último. */
export const intentosDe = (o = {}) => (Array.isArray(o.intentos) ? o.intentos : []);

/** Otros problemas que se encontraron al revisar (uno por línea). */
export const problemasDe = (o = {}) => (Array.isArray(o.problemas) ? o.problemas : String(o.problemas || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);

/** Lo que se le dice al cliente en el diagnóstico: qué tiene, qué más se encontró y cuánto vale. */
function bloqueDiagnostico(o) {
  const l = [];
  if (o.diagnostico) l.push(`🔧 *Falla encontrada:* ${o.diagnostico}`);
  const otros = problemasDe(o);
  if (otros.length) l.push('⚠️ *Otros problemas que encontramos:*\n' + otros.map((x) => `• ${x}`).join('\n'));
  const monto = Number(o.monto) || 0;
  if (monto > 0) {
    let t = `💰 *Total de la reparación:* ${pesos(monto)}`;
    if (Number(o.abono) > 0) t += `\nAbono: ${pesos(o.abono)} · *Saldo:* ${pesos(saldo(o))}`;
    l.push(t);
  }
  if (o.fecha_estimada) l.push(`🕘 *Tiempo estimado:* ${fecha(o.fecha_estimada)}`);
  return l.join('\n\n');
}

function ficha(o, taller, { conFalla = true, corta = false } = {}) {
  const l = [];
  l.push(`*Orden:* ${o.numero || ''}`);
  l.push(`*Cliente:* ${o.cliente?.nombre || ''}${o.cliente?.whatsapp ? ' · ' + o.cliente.whatsapp : ''}`);
  l.push(`*Equipo:* ${equipoTexto(o.equipo)}${o.equipo?.imei ? ` (IMEI/serie ${o.equipo.imei})` : ''}`);
  if (conFalla && o.falla) l.push(`*Por qué lo trae:* ${o.falla}`);
  if (corta) return [...l, `*Estado:* ${ESTADOS[o.estado] || o.estado}`].join('\n');   // el diagnóstico, valor y tiempo ya van arriba
  if (o.diagnostico) l.push(`*Diagnóstico:* ${o.diagnostico}`);
  l.push(`*Estado:* ${ESTADOS[o.estado] || o.estado}${o.estado === 'demorado' && o.motivo_demora ? ` (${o.motivo_demora})` : ''}`);
  if (!['listo', 'sin_reclamar', 'entregado', 'no_reparable', 'reingreso'].includes(o.estado)) l.push(`*Tiempo estimado:* ${fecha(o.fecha_estimada)}`);
  const monto = Number(o.monto) || 0;
  if (monto > 0) {
    l.push(`*Valor:* ${pesos(monto)} · *Abono:* ${pesos(o.abono)} · *Saldo:* ${pesos(saldo(o))}`);
  } else {
    l.push('*Valor:* por definir tras el diagnóstico');
  }
  return l.join('\n');
}

/** Lo que deja el cliente y cómo se revisó el equipo al recibirlo. */
function bloqueRecepcion(o) {
  const l = ['🔎 *Así recibimos tu equipo:*'];
  l.push(`• SIM: ${o.sim || 'No deja'}`);
  l.push(`• Memoria: ${o.memoria || 'No deja'}`);
  l.push(`• Accesorios: ${(o.accesorios || []).length ? o.accesorios.join(', ') : 'No deja'}`);
  const r = o.recepcion || {};
  for (const [k, t] of CHEQUEO) if (r[k]) l.push(`• ${t}: ${r[k]}`);
  if (r.observaciones) l.push(`• Observaciones: ${r.observaciones}`);
  return l.join('\n');
}

function queSeHara(o) {
  const l = [];
  if (o.tipo === 'diagnostico') l.push('Solo diagnóstico: te avisamos qué tiene y cuánto vale, y tú decides si lo reparamos.');
  else if (o.tipo === 'garantia') l.push(`Revisión por garantía${o.orden_anterior ? ` de la orden ${o.orden_anterior}` : ''}.`);
  if (o.diagnostico) l.push(o.diagnostico);
  else if (o.tipo !== 'diagnostico') l.push('Revisamos el equipo y te confirmamos el diagnóstico y el valor antes de reparar.');
  if (o.repuestos) l.push(`Repuestos: ${o.repuestos}`);
  return `🛠️ *Lo que vamos a hacer:* ${l.join(' ')}`;
}

function bloqueGarantia(o, taller, desde) {
  const dias = garantiaDias(o, taller);
  if (!dias) return '';
  let t = `🛡️ *Garantía:* ${dias} días sobre la reparación realizada`;
  if (desde) t += `, hasta el ${fecha(desde + dias * DIA, false)}`;
  t += '.';
  for (const linea of String(taller.garantia_condiciones || '').split('\n').map((x) => x.trim()).filter(Boolean)) t += `\n• ${linea}`;
  return t;
}

/** Texto completo para una orden según la plantilla. `extra.texto` sirve para actualizaciones. */
export function mensajeOrden(plantilla, o, taller = {}, extra = {}) {
  const nombre = (o.cliente?.nombre || '').split(' ')[0] || '';
  const p = [];
  switch (plantilla) {
    case 'recibido':
      p.push(`Hola ${nombre}, te saluda ${taller.nombre || 'el taller'}. Recibimos tu equipo y ya quedó registrado. 📱`);
      break;
    case 'revision':
      p.push(`Hola ${nombre}, tu equipo ya está en revisión. 🔎 Te avisamos apenas tengamos el diagnóstico y el valor.`);
      break;
    case 'diagnostico':
      p.push(`Hola ${nombre}, ya revisamos tu equipo. 🔎 Te contamos qué tiene:`);
      p.push(bloqueDiagnostico(o));
      p.push('¿Autorizas la reparación? Respóndenos este mensaje y empezamos. ✅');
      break;
    case 'cambio': {
      const i = intentosDe(o).at(-1) || {};
      p.push(`Hola ${nombre}, te contamos cómo va tu equipo. 🔧`);
      const det = i.detalle ? i.detalle.charAt(0).toLowerCase() + i.detalle.slice(1) : '';
      const motivo = [i.que_paso ? i.que_paso.toLowerCase() : 'no funcionó', det].filter(Boolean).join(': ');
      if (i.antes) p.push(`Probamos con *${i.antes}*, pero ${motivo}.`);
      else p.push(`Lo que intentamos ${motivo}.`);
      if (o.diagnostico) p.push(`🔎 *Ahora vamos a:* ${o.diagnostico}`);
      const otros = problemasDe(o);
      if (otros.length) p.push('⚠️ *Otros problemas que encontramos:*\n' + otros.map((x) => `• ${x}`).join('\n'));
      const monto = Number(o.monto) || 0, antes = Number(i.monto_antes) || 0;
      if (o.fecha_estimada) p.push(`🕘 *Tiempo estimado:* ${fecha(o.fecha_estimada)}`);
      if (monto && antes && monto !== antes) {
        p.push(`💰 *El valor cambia:* antes ${pesos(antes)}, ahora *${pesos(monto)}*${Number(o.abono) > 0 ? `\nAbono: ${pesos(o.abono)} · *Saldo:* ${pesos(saldo(o))}` : ''}`);
        p.push('¿Autorizas el cambio? Respóndenos este mensaje y seguimos. ✅');
      } else if (monto) {
        p.push(`💰 El valor sigue igual: *${pesos(monto)}*${Number(o.abono) > 0 ? ` · Abono: ${pesos(o.abono)} · *Saldo:* ${pesos(saldo(o))}` : ''}.`);
      }
      break;
    }
    case 'repuesto':
      p.push(`Hola ${nombre}, estamos esperando el repuesto para tu equipo. Apenas llegue seguimos con la reparación.`);
      if (o.motivo_demora) p.push(`*Repuesto:* ${o.motivo_demora}`);
      break;
    case 'reparacion':
      p.push(`Hola ${nombre}, ya estamos reparando tu equipo. 🔧 Te avisamos cuando esté listo.`);
      break;
    case 'actualizacion':
      p.push(`Hola ${nombre}, te contamos cómo va tu equipo:`);
      if (extra.texto) p.push(`📝 ${extra.texto}`);
      break;
    case 'demora':
      p.push(`Hola ${nombre}, queremos avisarte que tu equipo va a tardar un poco más de lo previsto. Te pedimos disculpas.`);
      if (o.motivo_demora) p.push(`*Motivo:* ${o.motivo_demora}`);
      break;
    case 'listo':
      p.push(`¡Hola ${nombre}! ✅ Tu equipo está listo. Puedes venir por él cuando quieras${taller.horario ? ' en nuestro horario' : ''}.`);
      if (taller.direccion) p.push(`📍 *Dónde recogerlo:* ${taller.direccion}${taller.horario ? `\n🕘 ${taller.horario}` : ''}`);
      break;
    case 'sin_reclamar': {
      const desde = o.listo_en ? fecha(o.listo_en, false) : '';
      const dias = o.listo_en ? Math.max(1, Math.floor((Date.now() - o.listo_en) / DIA)) : 0;
      p.push(`Hola ${nombre}, te escribimos de ${taller.nombre || 'el taller'}. Tu equipo está *listo desde el ${desde || 'día que te avisamos'}*${dias ? ` (hace ${dias} ${dias === 1 ? 'día' : 'días'})` : ''} y todavía no has pasado por él.`);
      const saldo = Math.max(0, (Number(o.monto) || 0) - (Number(o.abono) || 0));
      p.push(`Necesitamos que pases a recogerlo lo antes posible y cumplas con lo acordado${saldo ? `: el saldo pendiente es de *${pesos(saldo)}*` : ''}. Si no puedes venir, respóndenos para acordar el día.`);
      if (taller.direccion) p.push(`📍 *Dónde recogerlo:* ${taller.direccion}${taller.horario ? `\n🕘 ${taller.horario}` : ''}`);
      if (taller.dias_abandono) p.push(`⚠️ Recuerda: pasados ${taller.dias_abandono} días desde que el equipo quedó listo, no nos hacemos responsables por él, según las condiciones que aceptaste al dejarlo.`);
      break;
    }
    case 'entregado':
      p.push(`Hola ${nombre}, gracias por confiar en ${taller.nombre || 'nosotros'}. Te entregamos tu equipo. 🙌`);
      break;
    case 'no_reparable':
      p.push(`Hola ${nombre}, revisamos tu equipo y lamentablemente no es posible repararlo.`);
      if (o.diagnostico) p.push('Te dejamos el diagnóstico abajo. Puedes recogerlo cuando quieras.');
      break;
    default:
      p.push(`Hola ${nombre},`);
  }
  p.push(ficha(o, taller, { conFalla: plantilla !== 'entregado', corta: ['diagnostico', 'cambio'].includes(plantilla) }));
  if (plantilla === 'recibido') {
    p.push(bloqueRecepcion(o));
    p.push(queSeHara(o));
    const resp = responsabilidades(o);
    if (resp.length) p.push('⚠️ *Importante:*\n' + resp.map((x) => `• ${x}`).join('\n'));
  }
  // La garantía se da al final (equipo listo o entregado), nunca al recibirlo.
  const g = ['listo', 'entregado'].includes(plantilla) ? bloqueGarantia(o, taller, plantilla === 'entregado' ? (o.entregado_en || Date.now()) : null) : '';
  if (g) p.push(g);
  if (plantilla === 'listo' && taller.dias_abandono) {
    p.push(`Recuerda recogerlo en los próximos ${taller.dias_abandono} días. Trae este comprobante. Pasados ${taller.dias_abandono} días no nos hacemos responsables por el equipo.`);
  }
  if (plantilla === 'recibido') {
    const c = String(taller.condiciones_ingreso || '').split('\n').map((x) => x.trim()).filter(Boolean);
    if (c.length) p.push('📋 *Ten en cuenta:*\n' + c.map((x) => `• ${x}`).join('\n'));
    p.push('Guarda este mensaje como comprobante de tu orden.');
  }
  p.push(bloqueTaller(taller));
  return p.filter(Boolean).join('\n\n');
}

/** Mensaje para un celular vendido. */
export function mensajeVenta(v, taller = {}) {
  const nombre = (v.comprador?.nombre || '').split(' ')[0] || '';
  const dias = Number(v.garantia_dias) || 0;
  const desde = v.fecha || Date.now();
  const l = [
    `Hola ${nombre}, gracias por tu compra en ${taller.nombre || 'nuestro taller'}. 🎉`,
    [
      `*Venta:* ${v.numero || ''}`,
      `*Comprador:* ${v.comprador?.nombre || ''}${v.comprador?.documento ? ' · Doc. ' + v.comprador.documento : ''}`,
      `*Equipo:* ${[v.marca, v.modelo, v.color, v.capacidad].filter(Boolean).join(' ')}`,
      v.imei ? `*IMEI:* ${v.imei}` : '',
      v.estado_equipo ? `*Estado:* ${v.estado_equipo}` : '',
      v.ficha?.ram ? `*RAM:* ${v.ficha.ram}` : '',
      v.ficha?.procesador ? `*Procesador:* ${v.ficha.procesador}` : '',
      v.ficha?.sistema ? `*Sistema:* ${v.ficha.sistema}` : '',
      v.ficha?.accesorios?.length ? `*Incluye:* ${v.ficha.accesorios.join(', ')}` : '',
      `*Precio:* ${pesos(v.precio)}`,
      `*Fecha:* ${fecha(desde, false)}`,
    ].filter(Boolean).join('\n'),
    dias ? `🛡️ *Garantía:* ${dias % 30 === 0 ? `${dias / 30} ${dias === 30 ? 'mes' : 'meses'}` : dias + ' días'}, hasta el ${fecha(desde + dias * DIA, false)}.${v.garantia_condiciones ? '\n' + v.garantia_condiciones : ''}` : 'Equipo vendido sin garantía.',
    bloqueTaller(taller),
  ];
  return l.filter(Boolean).join('\n\n');
}

/** Quita el formato de WhatsApp (*negrita*) para el correo. */
export function textoPlano(t) {
  return t.replace(/\*([^*\n]+)\*/g, '$1');
}

export function asuntoOrden(plantilla, o, taller = {}) {
  return `${taller.nombre || 'Taller'} · Orden ${o.numero || ''} · ${PLANTILLAS[plantilla] || ESTADOS[o.estado] || ''}`;
}

/**
 * Enlaces de WhatsApp.
 * variante: 'auto' (wa.me), 'personal' o 'business'. plataforma: 'android' | 'ios' | 'otro'.
 * En Android se usa intent:// con el paquete de cada app (com.whatsapp o com.whatsapp.w4b) y
 * wa.me como respaldo si esa app no está instalada.
 * En iPhone no hay un esquema documentado para elegir WhatsApp Business: 'personal' usa
 * whatsapp:// y 'business' usa wa.me (lo abre la app que iOS tenga asociada).
 */
export function enlaceWhatsApp(telefono, texto, variante = 'auto', plataforma = 'otro') {
  const tel = telefonoInternacional(telefono);
  const t = encodeURIComponent(texto);
  const wa = `https://wa.me/${tel}?text=${t}`;
  if (plataforma === 'android' && (variante === 'personal' || variante === 'business')) {
    const paquete = variante === 'business' ? 'com.whatsapp.w4b' : 'com.whatsapp';
    return `intent://send/?phone=${tel}&text=${t}#Intent;scheme=whatsapp;package=${paquete};` +
      `S.browser_fallback_url=${encodeURIComponent(wa)};end`;
  }
  if (plataforma === 'ios' && variante === 'personal') {
    return `whatsapp://send?phone=${tel}&text=${t}`;
  }
  return wa;
}

export function enlaceCorreo(correo, asunto, texto) {
  const cuerpo = textoPlano(texto).replace(/\r?\n/g, '\r\n');
  return `mailto:${encodeURIComponent(correo || '').replace(/%40/g, '@')}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}

export function plataforma(ua = globalThis.navigator?.userAgent || '') {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && globalThis.navigator?.maxTouchPoints > 1)) return 'ios';
  return 'otro';
}

/** Órdenes que necesitan aviso: atrasadas (pasó la fecha estimada) y listas sin recoger. */
export function avisos(ordenes, ahora = Date.now(), diasAbandono = 30) {
  const atrasadas = [], sinRecoger = [], demoradas = [];
  for (const o of ordenes) {
    if (o.borrado) continue;
    if (ESTADOS_ABIERTOS.includes(o.estado) && o.fecha_estimada && o.fecha_estimada < ahora) atrasadas.push(o);
    if (o.estado === 'demorado') demoradas.push(o);
    if (esListo(o.estado) && o.listo_en && ahora - o.listo_en > (Number(diasAbandono) || 30) * DIA) sinRecoger.push(o);
  }
  atrasadas.sort((a, b) => a.fecha_estimada - b.fecha_estimada);
  return { atrasadas, sinRecoger, demoradas };
}
