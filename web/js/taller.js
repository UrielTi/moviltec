// Datos del taller por defecto: condiciones tomadas de la orden de servicio en papel del taller.
// Cada línea de las condiciones se muestra como un punto aparte al firmar y en los mensajes.

export const GARANTIA = [
  'La garantía es solamente por el repuesto cambiado y no cubre display, táctil ni flex.',
  'La garantía no cubre equipos de segunda, humedad, sobrecarga, equipos apagados ni levantamiento de sellos de garantía.',
  'Esta factura de venta es un título valor conforme a la Ley 1231 de julio de 2008.',
].join('\n');

export const CONDICIONES = [
  'De ninguna manera se responde por equipos que hayan sido reportados como perdidos o robados. Se presume que todo equipo es de buena procedencia y el ordenador del servicio técnico responde por este ante las autoridades competentes. Si este equipo es requerido por las autoridades, se entregará y no se responderá por su valor.',
  'No respondemos por equipos que hayan sido mojados o en avanzado estado de deterioro que al ser intervenidos se apaguen o empeore su estado.',
  'No nos hacemos responsables por teléfonos que sean reclamados después de 30 días.',
  'Autorizo el tratamiento de mis datos personales para gestionar esta orden (Ley 1581 de 2012).',
].join('\n');

export const TALLER_DEFECTO = {
  id: 'taller', nombre: 'SC Móvil Tec', telefono: '', whatsapp: '', direccion: '', correo: '', horario: '',
  garantia_dias: 30, garantia_condiciones: GARANTIA, condiciones_ingreso: CONDICIONES,
  dias_abandono: 30, dias_recordatorio: 3, prefijo: '',
};

// Textos que traía la versión 1.0: si el taller nunca los cambió, se reemplazan por los nuevos.
const VIEJOS = {
  garantia_condiciones: 'La garantía cubre solo la pieza cambiada y la mano de obra realizada. No cubre golpes, humedad, pantallas rotas después de la entrega, equipos abiertos por terceros ni sellos rotos.',
  condiciones_ingreso: 'Autorizo la revisión del equipo. El taller no responde por la información guardada (haz copia de seguridad) ni por fallas ocultas que aparezcan al abrirlo. Los equipos mojados o que no encienden se reciben sin garantía sobre fallas adicionales. Pasados los días indicados sin recoger el equipo, el taller puede cobrar bodegaje. Autorizo el tratamiento de mis datos personales para gestionar esta orden (Ley 1581 de 2012).',
};

/** Ajustes guardados + valores por defecto. Lo que el taller escribió a mano nunca se pisa. */
export function conDefectos(guardado = {}) {
  const c = { ...TALLER_DEFECTO, ...guardado };
  for (const [k, viejo] of Object.entries(VIEJOS)) if (!c[k] || c[k].trim() === viejo) c[k] = TALLER_DEFECTO[k];
  return c;
}

/** Un texto de condiciones → lista de puntos (una línea = un punto). */
export const puntos = (texto) => String(texto || '').split('\n').map((t) => t.trim()).filter(Boolean);
