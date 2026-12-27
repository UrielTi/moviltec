// Núcleo: dispositivo, guardado local y sincronización con el PC.
import * as db from './db.js';
import { conDefectos } from './taller.js';
import { TABLAS, aCambio, aLocal, decidirEntrante, puedeLimpiar, nuevoId, horaCorregida, calcularDesfase, candidatosServidor } from './sync-core.js';

export { TALLER_DEFECTO } from './taller.js';

const oyentes = new Set();
export const estado = {
  dispositivo: null, token: null, servidor: '', desfase: 0,
  enLinea: false, sincronizando: false, ultimaSync: 0, pendientes: 0, error: '',
  remoto: false,   // true si la última sincronización fue por Tailscale (lejos del taller)
};
export function escuchar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }
function avisar(evento) { for (const f of oyentes) try { f(evento); } catch (e) { console.error(e); } }

export async function cargar() {
  const d = await db.meta('dispositivo');
  if (d) {
    estado.dispositivo = d.dispositivo;
    estado.token = d.token;
    estado.servidor = (await db.meta('servidor_bueno')) || d.servidor || location.origin;
  }
  estado.desfase = await db.meta('desfase', 0);
  estado.ultimaSync = await db.meta('ultimaSync', 0);
  await contarPendientes();
}

/** Celulares y PC emparejados, como los vio el PC en la última sincronización. */
export const equipo = () => db.meta('equipo', []);

export const ahora = () => horaCorregida(estado.desfase);
export const id = () => nuevoId(estado.dispositivo?.letra || 'X');

/** Guarda en el celular y marca para subir al PC. */
export async function guardar(tabla, obj) {
  const reg = { ...obj, id: obj.id || id(), actualizado: Math.max(ahora(), (obj.actualizado || 0) + 1), por: estado.dispositivo?.id || 'local', borrado: obj.borrado ? 1 : 0, _sucio: 1 };
  delete reg._rechazo;
  await db.poner(tabla, reg);
  estado.pendientes++;
  avisar({ tipo: 'datos', tabla });
  programarSync(1500);
  return reg;
}

export async function borrar(tabla, obj) {
  return guardar(tabla, { ...obj, borrado: 1 });
}

export async function lista(tabla, { conAnulados = false } = {}) {
  const l = (await db.todos(tabla)).filter((r) => !r.borrado);
  // un ingreso anulado no cuenta en nada (inicio, avisos, métricas); solo se ve en el registro
  if (tabla === 'ordenes' && !conAnulados) return l.filter((o) => o.estado !== 'anulado');
  // las deudas son de cada usuario (por si quedó alguna de otro en este celular)
  if (tabla === 'deudas') return l.filter((d) => !d.dueno_id || d.dueno_id === estado.dispositivo?.id);
  return l;
}

export async function config() {
  return conDefectos((await db.obtener('config', 'taller')) || {});
}

/** Siguiente número de orden o venta de este dispositivo (A-0001, A-0002...). */
export async function siguienteNumero(tipo) {
  const k = 'contador_' + tipo;
  const n = (await db.meta(k, 0)) + 1;
  await db.ponerMeta(k, n);
  return n;
}

/** Qué falta por subir al PC, por tipo. */
export async function detallePendientes() {
  const r = {};
  for (const t of TABLAS) {
    const l = (await db.todos(t)).filter((x) => x._sucio);
    if (t === 'ordenes') {
      r.ingresos = l.filter((o) => !o._subido).length;   // nunca han llegado al PC
      r.ordenes = l.length;
    } else r[t] = l.length;
  }
  r.archivos = (await db.todos('archivos')).filter((a) => !a.subido).length;
  return r;
}

const REPO = 'UrielTi/moviltec';
const numeroV = (v) => String(v || '').replace(/^v/, '').split('.').map(Number).reduce((s, n) => s * 1000 + (n || 0), 0);
export const versionMayor = (a, b) => numeroV(a) > numeroV(b);
/** Versión de esta app (la del caché del service worker). */
/** Habla con el service worker: { tipo } → su respuesta (o null si no contesta a tiempo). */
export function alSW(mensaje, espera = 5000) {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return Promise.resolve(null);
  const id = Math.random().toString(36).slice(2);
  return new Promise((ok) => {
    const t = setTimeout(() => { navigator.serviceWorker.removeEventListener('message', oir); ok(null); }, espera);
    function oir(e) {
      if (e.data?.id !== id) return;
      clearTimeout(t); navigator.serviceWorker.removeEventListener('message', oir); ok(e.data);
    }
    navigator.serviceWorker.addEventListener('message', oir);
    sw.postMessage({ ...mensaje, id });
  });
}
export async function versionApp() {
  const r = await alSW({ tipo: 'version' }, 2000);
  if (r?.version) return r.version;
  try {   // service worker de antes: un caché por versión
    const ks = (await caches.keys()).filter((x) => x.startsWith('moviltec-v')).map((k) => k.slice('moviltec-v'.length));
    return ks.sort((a, b) => (versionMayor(a, b) ? 1 : versionMayor(b, a) ? -1 : 0)).pop() || '';
  } catch { return ''; }
}
/** Última versión publicada en GitHub: la que dijo el PC, o se pregunta directo (una vez por hora). */
export async function versionGitHub(forzar = false) {
  const c = await db.meta('version_github', null);
  if (c && !forzar && Date.now() - c.hora < 3600000) return c.v;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(`https://api.github.com/repos/${REPO}/tags?per_page=30`, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error();
    const vs = (await r.json()).map((t) => t.name).filter((n) => /^v\d+\.\d+\.\d+$/.test(n));
    const v = vs.sort((a, b) => numeroV(b) - numeroV(a))[0]?.slice(1) || '';
    if (v) await db.ponerMeta('version_github', { v, hora: Date.now() });
    return v || c?.v || '';
  } catch { return c?.v || ''; }
}

async function contarPendientes() {
  let n = 0;
  for (const t of TABLAS) n += (await db.todos(t)).filter((r) => r._sucio).length;
  n += (await db.todos('archivos')).filter((a) => !a.subido).length;
  estado.pendientes = n;
  return n;
}

// ---------- red ----------
async function pedir(ruta, opciones = {}, espera = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), espera);
  try {
    const r = await fetch(estado.servidor + ruta, {
      ...opciones, signal: ctrl.signal, cache: 'no-store',
      headers: { ...(opciones.headers || {}), ...(estado.token ? { Authorization: 'Bearer ' + estado.token } : {}) },
    });
    return r;
  } finally { clearTimeout(t); }
}

/** Con el código del QR: los celulares que ya estaban emparejados (para volver a ser uno de ellos). */
export async function elegibles(codigo) {
  try {
    const r = await fetch('/api/emparejar/elegir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo }), cache: 'no-store' });
    return r.ok ? (await r.json()).dispositivos || [] : [];
  } catch { return []; }
}

/**
 * Al volver a ser un celular que ya existía, la numeración sigue donde iba: se mira el número
 * más alto con su letra en lo que bajó del PC (A-0007 → el próximo es A-0008).
 */
export async function ajustarContadores() {
  const letra = estado.dispositivo?.letra;
  if (!letra) return;
  const cfg = await config();
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [tabla, k, pref] of [['ordenes', 'contador_orden', cfg.prefijo || ''], ['ventas', 'contador_venta', 'V'], ['catalogo', 'contador_catalogo', 'C']]) {
    const re = new RegExp('^' + escRe(pref + letra) + '-(\\d+)$');
    let max = 0;
    for (const x of await db.todos(tabla)) { const m = re.exec(String(x.numero || '')); if (m) max = Math.max(max, Number(m[1])); }
    if (max > (await db.meta(k, 0))) await db.ponerMeta(k, max);
  }
}

export async function emparejar(codigo, nombre, local = false, dispositivo = null) {
  const r = await fetch(local ? '/api/emparejar-local' : '/api/emparejar', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codigo, nombre, ...(dispositivo ? { dispositivo } : {}) }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'No se pudo emparejar');
  const guardado = { ...d, servidor: location.origin };
  await db.ponerMeta('dispositivo', guardado);
  await db.ponerMeta('desde', 0);
  await db.ponerMeta('servidor_bueno', location.origin);
  estado.dispositivo = d.dispositivo;
  estado.token = d.token;
  estado.servidor = location.origin;
  avisar({ tipo: 'emparejado' });
  if (d.reanudado) sincronizar().then(ajustarContadores);
  else sincronizar();
  return d.dispositivo;
}

/** Lo que dice el PC de sí mismo, sin token (sirve para saber si ya hay dirección segura). */
export async function infoServidor() {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try { const r = await fetch('/api/info', { cache: 'no-store', signal: ctl.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); }
}

const CONTADORES = ['contador_orden', 'contador_venta', 'contador_catalogo'];
/**
 * Pasa este celular a otra dirección del PC (de http://…:8780 a https://…:8781) sin perder nada:
 * primero sube todo, luego el PC da un código de un solo uso con la numeración de este celular.
 */
export async function prepararTraslado() {
  await sincronizar();
  if (!estado.enLinea) throw new Error('No hay conexión con el PC. Conéctate al Wi-Fi del taller y vuelve a intentar.');
  if (await contarPendientes()) throw new Error('Todavía hay cambios subiendo. Espera unos segundos y vuelve a intentar.');
  const contadores = {};
  for (const k of CONTADORES) contadores[k] = await db.meta(k, 0);
  const r = await pedir('/api/traslado', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contadores }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'El PC no respondió');
  return d.codigo;
}
/** La dirección vieja queda marcada: ya no se trabaja ahí. */
export const marcarTrasladado = (url) => db.ponerMeta('trasladado', url);
export const trasladado = () => db.meta('trasladado', '');

/** En la dirección nueva: canjea el código y sigue siendo el mismo celular (letra, nombre y numeración). */
export async function usarTraslado(codigo) {
  const r = await fetch('/api/traslado/usar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo pasar este celular');
  await db.ponerMeta('dispositivo', { dispositivo: d.dispositivo, token: d.token, servidor: location.origin });
  await db.ponerMeta('desde', 0);
  await db.ponerMeta('servidor_bueno', location.origin);
  for (const k of CONTADORES) {
    const v = Number(d.datos?.contadores?.[k]) || 0;
    if (v > (await db.meta(k, 0))) await db.ponerMeta(k, v);
  }
  estado.dispositivo = d.dispositivo; estado.token = d.token; estado.servidor = location.origin;
  avisar({ tipo: 'emparejado' });
  await sincronizar();
  return d.dispositivo;
}

export async function olvidarEmparejamiento() {
  await db.ponerMeta('dispositivo', null);
  estado.dispositivo = null; estado.token = null;
  avisar({ tipo: 'emparejado' });
}

/**
 * El PC se puede ver por el Wi-Fi del taller o, lejos, por Tailscale. Se prueba primero la última
 * dirección que funcionó y luego las demás que el PC avisó en la última sincronización.
 */
async function elegirServidor() {
  const d = await db.meta('dispositivo');
  const lista = candidatosServidor(estado.servidor, d?.servidor || location.origin, await db.meta('servidores', []));
  for (const s of lista) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch(s + '/api/ping', { cache: 'no-store', signal: ctrl.signal, headers: { Authorization: 'Bearer ' + estado.token } });
      if (r.status === 200 || r.status === 401) {
        estado.servidor = s;
        estado.remoto = /\.ts\.net(:|$)/i.test(new URL(s).host);
        await db.ponerMeta('servidor_bueno', s);
        return s;
      }
    } catch { /* esta dirección no responde: probar la siguiente */ } finally { clearTimeout(t); }
  }
  throw new TypeError('sin conexión');
}

let temporizador = null;
export function programarSync(ms = 0) {
  clearTimeout(temporizador);
  temporizador = setTimeout(() => sincronizar(), ms);
}

async function subirArchivos() {
  const pendientes = (await db.todos('archivos')).filter((a) => !a.subido && a.blob);
  for (const a of pendientes) {
    const r = await pedir('/api/fotos/' + a.id, { method: 'PUT', headers: { 'Content-Type': a.mime || a.blob.type }, body: a.blob }, 60000);
    if (r.ok) await db.poner('archivos', { ...a, subido: 1 });
    else if (r.status === 401) throw new Error('no-autorizado');
  }
}

/** Sube lo pendiente y baja lo nuevo del PC, en las dos direcciones, hasta quedar al día. */
export async function sincronizar() {
  if (!estado.token || estado.sincronizando) return;
  estado.sincronizando = true; estado.error = '';
  avisar({ tipo: 'sync' });
  let subidos = 0, bajados = 0;
  const llegaron = [], choques = [];
  try {
    if (!estado.enLinea) await elegirServidor();
    // Una sola vez (al pasar a la versión que une cambios): se baja todo del PC para que cada registro
    // tenga guardado cómo está en el PC (_base). Lo que este celular tenga sin subir no se pisa.
    if (!(await db.meta('con_base', false))) await db.ponerMeta('desde', 0);
    await subirArchivos();
    const app = { version: await versionApp(), origen: location.origin };
    for (let vuelta = 0; vuelta < 50; vuelta++) {
      const desde = await db.meta('desde', 0);
      const enviados = [];
      for (const t of TABLAS) {
        for (const r of await db.todos(t)) if (r._sucio && enviados.length < 300) enviados.push(aCambio(t, r));
      }
      const antes = Date.now();
      // lo que queda en este celular después de este envío: el PC se lo muestra a los demás ("subiendo…")
      const enviadosIds = new Set(enviados.map((c) => c.tabla + '/' + c.id));
      const pendientes = { ingresos: 0, total: (await db.todos('archivos')).filter((a) => !a.subido).length };
      for (const t of TABLAS) {
        for (const x of await db.todos(t)) {
          if (!x._sucio || enviadosIds.has(t + '/' + x.id)) continue;
          pendientes.total++;
          if (t === 'ordenes' && !x._subido) pendientes.ingresos++;
        }
      }
      const r = await pedir('/api/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desde, cambios: enviados, pendientes, app }),
      }, 30000);
      if (r.status === 401) throw new Error('no-autorizado');
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Error del PC');
      const d = await r.json();
      estado.desfase = calcularDesfase(antes, Date.now(), d.hora_servidor);
      await db.ponerMeta('desfase', estado.desfase);

      const rechazos = new Map(d.rechazados.map((x) => [x.tabla + '/' + x.id, x.motivo]));
      for (const c of enviados) {
        const actual = await db.obtener(c.tabla, c.id);
        const motivo = rechazos.get(c.tabla + '/' + c.id);
        if (!puedeLimpiar(actual, c)) {
          // se editó mientras subía: esa edición fue sobre lo que se mandó (esa es su base)
          if (actual && !motivo) await db.poner(c.tabla, { ...actual, _base: c.datos });
          continue;
        }
        await db.poner(c.tabla, { ...actual, _sucio: 0, ...(motivo ? { _rechazo: motivo } : { _subido: 1, _base: c.datos }) });
      }
      subidos += enviados.length - rechazos.size;
      if (Array.isArray(d.choques)) choques.push(...d.choques);
      const porTabla = {};
      for (const c of d.cambios) (porTabla[c.tabla] ||= []).push(c);
      for (const [t, cambios] of Object.entries(porTabla)) {
        const aplicar = [];
        for (const c of cambios) {
          const local = await db.obtener(t, c.id);
          if (decidirEntrante(local, c) === 'aplicar') {
            if (!local || local.actualizado !== c.actualizado || local.por !== c.por) bajados++;
            // un ingreso nuevo que hizo otro celular: se avisa y se resalta en Inicio
            if (t === 'ordenes' && !local && !c.borrado && c.por !== estado.dispositivo?.id && desde > 0) llegaron.push({ ...c.datos, id: c.id });
            aplicar.push({ ...aLocal(c), _subido: 1 });
          }
        }
        if (aplicar.length) await db.ponerVarios(t, aplicar);
      }
      await db.ponerMeta('desde', d.hasta);
      if (Array.isArray(d.direcciones) && d.direcciones.length) await db.ponerMeta('servidores', d.direcciones);
      if (Array.isArray(d.equipo)) await db.ponerMeta('equipo', d.equipo);
      if (d.version) await db.ponerMeta('version_pc', d.version);
      if (d.ultima_version) await db.ponerMeta('version_github', { v: d.ultima_version, hora: Date.now() });
      const quedan = await contarPendientes();
      if (!d.mas && (quedan === 0 || enviados.length === 0 || vuelta > 3)) break;
    }
    estado.enLinea = true;
    await db.ponerMeta('con_base', true);
    estado.ultimaSync = Date.now();
    await db.ponerMeta('ultimaSync', estado.ultimaSync);
  } catch (e) {
    estado.enLinea = false;
    estado.error = e.message === 'no-autorizado' ? 'Este celular fue desconectado del PC. Empareja de nuevo.'
      : (e.name === 'AbortError' || e instanceof TypeError) ? 'Sin conexión con el PC' : e.message;
  } finally {
    estado.sincronizando = false;
    await contarPendientes();
    avisar({ tipo: 'sync', subidos, bajados, llegaron, choques });
    if (bajados) avisar({ tipo: 'datos' });
  }
}

/** Guarda una imagen (foto o firma) localmente; se sube sola al PC en la próxima sincronización. */
export async function guardarImagen(blob, ref, tipo = 'foto', nota = '') {
  const fid = id();
  await db.poner('archivos', { id: fid, blob, mime: blob.type || 'image/jpeg', subido: 0 });
  const meta = await guardar('fotos', { id: fid, ref_tabla: ref.tabla, ref_id: ref.id, tipo, nota, fecha: ahora() });
  return meta;
}

/** Imagen local, o se baja del PC si otro celular la tomó. */
export async function imagen(fid) {
  const a = await db.obtener('archivos', fid);
  if (a?.blob) return a.blob;
  if (!estado.token) return null;
  try {
    const r = await pedir('/api/fotos/' + fid, {}, 20000);
    if (!r.ok) return null;
    const blob = await r.blob();
    await db.poner('archivos', { id: fid, blob, mime: blob.type, subido: 1 });
    return blob;
  } catch { return null; }
}

export async function fotosDe(refId) {
  return (await lista('fotos')).filter((f) => f.ref_id === refId).sort((a, b) => a.fecha - b.fecha);
}

export function iniciarSyncAutomatica() {
  addEventListener('online', () => programarSync(500));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) programarSync(300); });
  setInterval(() => { if (!document.hidden) sincronizar(); }, 20000);
  programarSync(300);
}
