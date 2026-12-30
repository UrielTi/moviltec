// Moviltec: app principal (rutas, inicio, avisos, ajustes, emparejamiento).
import * as N from './nucleo.js';
import * as db from './db.js';
import * as C from './cripto.js';
import { $, $$, esc, toast, hoja, confirmar, tiempoRelativo, icono, numero } from './ui.js';
import { ESTADOS, ESTADOS_ABIERTOS, avisos, pesos, fecha, esListo } from './mensajes.js';
import { resumen, periodo } from './metricas.js';
import { vistaIngreso, vistaOrden, abrirMensajeria, entregar, ponerEstado } from './ordenes.js';
import { margenOrden, loHecho } from './metricas.js';
import { vistaDeudas, vistaDeudaForm, deudasPorRecordar } from './deudas.js';
import { vistaVentas, vistaVentaForm, vistaVenta } from './ventas.js';
import { vistaCatalogo, vistaFichaCatalogo, vistaCatalogoForm } from './catalogo.js';
import { vistaRepuestos, tarjetaGrupoPago, recordarPagos, activarPagos } from './repuestos.js';
import { pendientesDePago, pagosAgrupados, filtrarHistorial, entregasDobles, entregaSinReflejar } from './metricas.js';
import { vistaCierre, vistaTecnicos, vistaActividad, vistaRegistro, pestanas, soloFecha, deSoloFecha } from './equipo.js';
import { tecnicosConocidos } from './ordenes.js';

const vista = () => $('#vista');

// ---------- PIN de seguridad (cifra claves y patrones) ----------
let claveCache = null; // { sal, clave, hora }
export async function clavePIN(sal, { crearSiFalta = false } = {}) {
  if (!C.disponible()) throw new Error('Este navegador no permite cifrar. Abre la app por HTTPS.');
  const cfg = await N.config();
  if (!cfg.pin_sal) {
    if (!crearSiFalta) throw new Error('Primero crea el PIN de seguridad en Ajustes.');
    if (!(await crearPIN())) throw new Error('Se necesita el PIN de seguridad para guardar la clave.');
    return clavePIN(sal, { crearSiFalta: false });
  }
  const salUsar = sal || (await N.config()).pin_sal;
  if (claveCache && claveCache.sal === salUsar && Date.now() - claveCache.hora < 10 * 60000) return claveCache;
  const pin = await pedirPIN('PIN de seguridad del taller');
  if (pin == null) throw new Error('cancelado');
  const clave = await C.derivar(pin, salUsar);
  if (salUsar === cfg.pin_sal && !(await C.verificar(clave, cfg.pin_verificador))) throw new Error('PIN incorrecto');
  claveCache = { sal: salUsar, clave, hora: Date.now() };
  return claveCache;
}

function pedirPIN(titulo, texto = '') {
  return new Promise((ok) => {
    let listo = false;
    const { el, cerrar } = hoja(`<h3>${icono('candado')} ${esc(titulo)}</h3>${texto ? `<p class="sec">${esc(texto)}</p>` : ''}
      <form class="pila"><input class="campo pin" type="password" inputmode="numeric" autocomplete="off" placeholder="••••••" minlength="4" required>
      <button class="btn">Continuar</button></form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const inp = el.querySelector('input');
    setTimeout(() => inp.focus(), 250);
    el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); listo = true; ok(inp.value); cerrar(); });
  });
}

export async function crearPIN() {
  const a = await pedirPIN('Crea el PIN de seguridad', 'Con este PIN se cifran las contraseñas y patrones de los equipos. Usa mínimo 6 dígitos y compártelo solo con tus técnicos.');
  if (!a) return false;
  if (a.length < 4) { toast('El PIN debe tener al menos 4 dígitos', 'error'); return false; }
  const b = await pedirPIN('Repite el PIN');
  if (a !== b) { toast('Los PIN no coinciden', 'error'); return false; }
  const sal = C.nuevaSal();
  const clave = await C.derivar(a, sal);
  const cfg = await N.config();
  await N.guardar('config', { ...cfg, pin_sal: sal, pin_verificador: await C.crearVerificador(clave) });
  claveCache = { sal, clave, hora: Date.now() };
  toast('PIN de seguridad creado', 'ok');
  return true;
}

// ---------- barra de estado de sincronización ----------
function pintarSync() {
  const el = $('#sync');
  if (!el) return;
  const e = N.estado;
  let clase = 'ok', texto = 'Al día';
  if (!e.dispositivo) { clase = 'off'; texto = 'Sin emparejar'; }
  else if (e.sincronizando) { clase = 'gira'; texto = 'Sincronizando…'; }
  else if (!e.enLinea) { clase = 'off'; texto = e.pendientes ? `Sin PC · ${e.pendientes} por subir` : 'Sin conexión con el PC'; }
  else if (e.pendientes) { clase = 'pend'; texto = `${e.pendientes} por subir`; }
  else if (e.remoto) texto = 'Al día · a distancia';
  el.className = 'sync ' + clase;
  el.innerHTML = `${icono('sync')}<span>${esc(texto)}</span>`;
  el.title = e.error || (e.ultimaSync ? 'Última sincronización ' + tiempoRelativo(e.ultimaSync) : '');
}

// ---------- hoja de Estado: conexión, pendientes, quién está al día y versiones ----------
const RED = { pc: 'en el PC', taller: 'en el taller', distancia: 'a distancia' };
async function hojaEstado() {
  const { el: h } = hoja('<h3>Estado</h3><div id="est-cuerpo" class="pila"><p class="sec">Cargando…</p></div>');
  const pintar = async () => {
    if (!h.isConnected) return;
    const e = N.estado;
    const [p, equipo, vApp, vPC] = await Promise.all([N.detallePendientes(), N.equipo(), N.versionApp(), db.meta('version_pc', '')]);
    const vGit = (await db.meta('version_github', null))?.v || '';
    const protegido = await navigator.storage?.persisted?.().catch(() => false);
    const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const totalPend = Object.values(p).reduce((s, n) => s + n, 0) - (p.ingresos || 0);
    const otros = totalPend - (p.ordenes || 0) - (p.archivos || 0) - (p.fotos || 0);   // cada foto ya cuenta en archivos
    const conexion = !e.dispositivo ? ['off', 'Este celular no está emparejado con el PC.']
      : e.sincronizando ? ['gira', 'Sincronizando ahora…']
      : e.enLinea ? ['ok', `Conectado al PC ${e.remoto ? '(a distancia, por Tailscale)' : '(en el taller)'}.`]
      : ['off', `Sin conexión con el PC${e.ultimaSync ? ' desde ' + tiempoRelativo(e.ultimaSync) : ''}. ¿Está encendido y con Moviltec abierto?`];
    const lineasPend = [
      p.ingresos ? `${p.ingresos} ${p.ingresos === 1 ? 'ingreso nuevo' : 'ingresos nuevos'}` : '',
      (p.ordenes || 0) - (p.ingresos || 0) > 0 ? `${p.ordenes - p.ingresos} ${p.ordenes - p.ingresos === 1 ? 'orden cambiada' : 'órdenes cambiadas'}` : '',
      p.archivos ? `${p.archivos} ${p.archivos === 1 ? 'foto' : 'fotos'}` : '',
      otros > 0 ? `${otros} ${otros === 1 ? 'cambio más' : 'cambios más'} (historial, pagos, ventas…)` : '',
    ].filter(Boolean);
    const otrosDisp = equipo.filter((d) => !d.revocado && d.id !== e.dispositivo?.id);
    let avisoV = '';
    if (vGit && vPC && N.versionMayor(vGit, vPC)) avisoV = `<p class="aviso-est pend">Hay una versión nueva (${esc(vGit)}). En el PC toca <b>Actualizar ahora</b>.</p>`;
    else if (vPC && vApp && N.versionMayor(vPC, vApp)) avisoV = `<p class="aviso-est pend">El PC ya tiene la ${esc(vPC)}. Toca <b>Actualizar la app</b> aquí abajo.</p>`;
    else if (vApp && (vPC || vGit)) avisoV = '<p class="aviso-est ok">Todo actualizado.</p>';
    $('#est-cuerpo', h).innerHTML = `
      <div class="tarjeta-plana">
        <h3><span class="punto-est ${conexion[0]}"></span> Conexión</h3>
        <p>${esc(conexion[1])}</p>
        ${e.error && !e.enLinea && e.error !== 'Sin conexión con el PC' ? `<p class="sec chico">${esc(e.error)}</p>` : ''}
        <p class="sec chico">Última sincronización: ${e.ultimaSync ? esc(tiempoRelativo(e.ultimaSync)) : 'nunca'}</p>
      </div>
      <div class="tarjeta-plana">
        <h3>Por subir al PC</h3>
        ${lineasPend.length ? `<ul class="lista-est">${lineasPend.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <p class="sec chico">${e.enLinea ? 'Se están subiendo; en unos segundos llegan al PC.' : 'Está guardado en este celular, no se pierde. Sube solo cuando el PC esté encendido y este celular tenga conexión con él (Wi-Fi del taller o Tailscale).'}</p>`
        : '<p>Nada pendiente: todo lo de este celular ya está en el PC.</p>'}
      </div>
      <div class="tarjeta-plana">
        <h3>¿Cuándo lo ven los demás?</h3>
        <p class="sec chico">Cuando algo llega al PC, cada celular lo recibe en su siguiente sincronización: cada 20 segundos si tiene la app abierta, o apenas la abra.</p>
        ${otrosDisp.length ? `<ul class="lista-est">${otrosDisp.map((d) => `<li><b>${esc(d.nombre)}</b> <span class="sec">· ${d.ultimo_sync ? 'se conectó ' + esc(tiempoRelativo(d.ultimo_sync)) + (RED[d.red] ? ' ' + RED[d.red] : '') : 'nunca se ha conectado'}</span></li>`).join('')}</ul>
          <p class="sec chico">Si alguien se conectó antes de tu último cambio, todavía no lo tiene.</p>` : ''}
      </div>
      <div class="tarjeta-plana">
        <h3>${icono('candado', 'mini')} Tus datos</h3>
        <p class="sec chico">Todo lo que ya subió está guardado en el PC del taller: si este celular se daña, se pierde o lo cambias, no se pierde nada. Empareja el nuevo y (si tenías deudas) pásaselas desde el Panel del PC.</p>
        <p class="${instalada && protegido !== false ? 'verde' : 'naranja'} chico">${instalada ? 'App instalada' : 'La app no está instalada'}${protegido ? ' · el celular no borrará sus datos' : ''}.</p>
        ${!instalada ? `<p class="sec chico">${esIOS ? 'En iPhone instálala: en Safari toca Compartir › "Agregar a inicio". Si no, iOS puede borrar lo guardado en el celular si pasan días sin abrirla.' : 'En Android instálala: en Chrome toca ⋮ › "Instalar app". Así el celular no borra sus datos cuando falta espacio.'}</p>` : ''}
        ${totalPend ? '<p class="naranja chico">Ojo: hay cambios que aún no han subido al PC. No desinstales ni borres la app hasta que suban.</p>' : ''}
      </div>
      <div class="tarjeta-plana">
        <h3>Versión</h3>
        <dl class="datos">
          <dt>Esta app</dt><dd>${esc(vApp || '—')}</dd>
          <dt>PC del taller</dt><dd>${esc(vPC || '—')}</dd>
          <dt>Última publicada</dt><dd>${esc(vGit || '—')}</dd>
        </dl>
        ${avisoV}
      </div>
      <div class="dos"><button class="btn sec" id="est-sync">${icono('sync')} Sincronizar</button>
      <button class="btn" id="est-act">${icono('sync')} Actualizar la app</button></div>
      <p class="sec chico centro">«Actualizar la app» sube lo pendiente, trae la versión nueva si hay y recarga la pantalla.</p>`;
    $('#est-sync', h).addEventListener('click', () => N.sincronizar());
    $('#est-act', h).addEventListener('click', async (ev) => {
      const b = ev.currentTarget, txt = b.innerHTML;
      b.disabled = true; b.textContent = 'Buscando versión nueva…';
      await actualizarApp({ forzar: true });
      if (b.isConnected) { b.disabled = false; b.innerHTML = txt; pintar(); }
    });
  };
  try { await pintar(); } catch (err) { $('#est-cuerpo', h).innerHTML = `<p class="rojo">${esc(err.message)}</p>`; }
  N.versionGitHub().then(() => pintar()).catch(() => {});
  const quitar = N.escuchar?.((ev) => { if (ev.tipo === 'sync') pintar(); });
  const t = setInterval(() => { if (!h.isConnected) { clearInterval(t); quitar?.(); } }, 1000);
}

// ---------- dirección vieja (http) → dirección segura (https) ----------
const ES_PC = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
function pantallaFija(html) {
  $('#fija')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div id="fija" class="pantalla-fija"><div class="pila">${html}</div></div>`);
}
async function revisarDireccion() {
  const ya = await N.trasladado();
  if (ya) {
    pantallaFija(`<img src="/iconos/logo.png" alt="" class="fija-logo"><h2>Esta dirección ya no se usa</h2>
      <p>Todo lo de este celular ya está en el PC. Sigue en la dirección nueva:</p><p class="fija-url">${esc(ya)}</p>
      <a class="btn" href="${esc(ya)}/">Abrir la app nueva</a>
      <p class="sec chico">Si tenías la app en la pantalla de inicio, bórrala y agrégala otra vez desde la nueva.</p>`);
    return;
  }
  if (location.protocol !== 'http:' || ES_PC) return;
  const info = await N.infoServidor();
  if (!info?.https || !info.direcciones?.length) return;
  const destino = info.direcciones.find((u) => new URL(u).hostname === location.hostname) || info.direcciones[0];
  // ¿el celular ya confía en la dirección segura? (si no, primero hay que instalar el certificado)
  const llega = await fetch(destino + '/api/info', { cache: 'no-store' }).then((r) => r.ok).catch(() => false);
  if (!N.estado.dispositivo) {
    if (llega) location.replace(destino + '/' + location.hash);
    else avisoDireccion(destino, false);
    return;
  }
  if (!llega) return avisoDireccion(destino, false);
  pantallaFija(`<img src="/iconos/logo.png" alt="" class="fija-logo"><h2>Pasando a la dirección nueva…</h2>
    <p class="sec">Primero se sube todo lo de este celular al PC. No cierres la app.</p><p id="fija-est" class="sec chico"></p>`);
  try {
    const codigo = await N.prepararTraslado();
    await N.marcarTrasladado(destino);
    location.replace(`${destino}/#/traslado/${encodeURIComponent(codigo)}`);
  } catch (e) {
    $('#fija')?.remove();
    avisoDireccion(destino, true, e.message);
  }
}
function avisoDireccion(destino, confia, error = '') {
  $('#banda-dir')?.remove();
  document.querySelector('main, #vista')?.insertAdjacentHTML('beforebegin', `<div id="banda-dir" class="banda-dir">
    <b>Estás en la dirección vieja de la app</b>
    <small>${confia ? esc(error || 'No se pudo pasar todavía.') : 'Este celular aún no tiene el certificado del taller. Instálalo y la app se pasa sola a la dirección nueva.'}</small>
    ${confia ? '<button class="btn" id="b-dir">Intentar otra vez</button>' : `<a class="btn" href="${esc(destino)}/instalar">Instalar el certificado</a>`}</div>`);
  $('#b-dir')?.addEventListener('click', () => { $('#banda-dir')?.remove(); revisarDireccion(); });
}
async function pasarAqui(codigo) {
  history.replaceState(null, '', '#/');
  if (N.estado.dispositivo) { toast(`Este celular ya está conectado como ${N.estado.dispositivo.nombre}`); return router(); }
  pantallaFija('<img src="/iconos/logo.png" alt="" class="fija-logo"><h2>Trayendo tus datos…</h2><p class="sec">Un momento.</p>');
  try {
    const d = await N.usarTraslado(decodeURIComponent(codigo));
    $('#fija')?.remove();
    toast(`Listo: sigues como ${d.nombre}. Ya estás en la dirección nueva.`, 'ok');
  } catch (e) {
    $('#fija')?.remove();
    toast(e.message, 'error');
  }
  router();
}

// ---------- actualizar la app (traer la versión nueva y recargar) ----------
let recargando = false;
const enFormulario = () => /ingreso|editar|nuev[ao]/.test(location.hash) || !!document.querySelector('.hoja-fondo form');
let actualizando = false, ultimoIntento = 0;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Trae la versión de la app que tiene el PC. El service worker la baja por la dirección donde el PC
 * responde (la de la sincronización: Wi-Fi o Tailscale), aunque la dirección donde se instaló la app
 * ya no sirva: así nunca hay que volver a escanear el QR para actualizar.
 * forzar = lo pidió la persona (se le dice qué pasó); si no, es automático y callado salvo al bajar.
 */
async function actualizarApp({ forzar = false, sinSync = false } = {}) {
  if (actualizando) return false;
  actualizando = true;
  try {
    if (!sinSync) await Promise.race([N.sincronizar().catch(() => {}), esperar(8000)]);
    const [vPC, vApp] = [await db.meta('version_pc', ''), await N.versionApp()];
    if (!vPC || (vApp && !N.versionMayor(vPC, vApp))) {
      if (forzar) toast(!N.estado.enLinea ? 'Sin conexión con el PC: no se puede buscar versión nueva ahora' : `Ya tienes la última versión (${vApp || vPC})`, N.estado.enLinea ? 'ok' : 'error');
      navigator.serviceWorker?.getRegistration?.().then((r) => r?.update()).catch(() => {});
      return false;
    }
    ultimoIntento = Date.now();
    if (!navigator.serviceWorker?.controller) { location.reload(); return true; }
    const sabe = (await N.alSW({ tipo: 'version' }, 2000))?.cargador;
    if (!sabe) {
      // service worker de antes: solo se actualiza por la dirección donde se instaló
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      await reg?.update().catch(() => {});
      const nuevo = reg?.installing || reg?.waiting;
      if (nuevo) { toast(`Bajando la versión ${vPC}…`); nuevo.postMessage?.('activar'); setTimeout(() => recargarConCola(), 6000); return true; }
      if (forzar) toast(`No llego a ${location.host} para bajar la versión ${vPC}. Escanea el QR del Panel una vez y toca tu nombre.`, 'error');
      return false;
    }
    const bases = [...new Set([N.estado.enLinea ? N.estado.servidor : '', location.origin].filter(Boolean))];
    let motivo = 'no hay conexión con el PC';
    toast(`Bajando la versión ${vPC} del PC…`);
    for (const b of bases) {
      const r = await N.alSW({ tipo: 'traer', base: b === location.origin ? '' : b }, 100000);
      if (r?.tipo === 'traido') {
        toast(`Versión ${r.version} lista`, 'ok');
        if (enFormulario() && !forzar) { mostrarBandaVersion(); return true; }
        recargarConCola();
        return true;
      }
      motivo = r?.motivo || 'el celular no contestó';
    }
    toast(`No se pudo bajar la versión ${vPC} (${motivo}). Se vuelve a intentar sola.`, 'error');
    return false;
  } finally { actualizando = false; }
}
function mostrarBandaVersion() {
  $('#banda-version')?.remove();
  document.body.insertAdjacentHTML('beforeend', '<button id="banda-version" class="banda-version">Versión nueva lista · toca para actualizar</button>');
  $('#banda-version').addEventListener('click', () => recargarConCola());
}
/** Después de cada sincronización: si el PC tiene una versión más nueva, se trae sola (cada 5 min si falla). */
async function revisarVersionTrasSync() {
  if (actualizando || Date.now() - ultimoIntento < 300000) return;
  const [vPC, vApp] = [await db.meta('version_pc', ''), await N.versionApp()];
  if (vPC && vApp && N.versionMayor(vPC, vApp)) actualizarApp({ sinSync: true });
}
/**
 * Antes de pasar a la versión nueva se sube lo pendiente (si hay PC). Lo que no alcance a subir no se
 * pierde: queda guardado en el celular y la versión nueva lo sube igual.
 */
async function recargarConCola() {
  if (recargando) return;
  recargando = true;
  if (N.estado.pendientes && N.estado.token) {
    toast('Versión nueva: primero subo lo pendiente…');
    await Promise.race([N.sincronizar().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  }
  location.reload();
}
function vigilarVersion() {
  if (!navigator.serviceWorker) return;
  let habia = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!habia) { habia = true; return; }    // primera vez que se instala: no hace falta recargar
    if (recargando) return;
    if (enFormulario()) return mostrarBandaVersion();
    recargarConCola();
  });
  // al volver a la app se busca versión nueva (además de la revisión normal del navegador)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {}); });
}

// ---------- temas ----------
const TEMAS = [
  { id: 'taller', nombre: 'Taller', desc: 'Negro y naranja', c: ['#0b0b0c', '#141416', '#ff7a00'] },
  { id: 'medianoche', nombre: 'Medianoche', desc: 'Azul profundo', c: ['#0b1220', '#111a2e', '#4f8cff'] },
  { id: 'grafito', nombre: 'Grafito', desc: 'Gris con violeta', c: ['#141416', '#1c1c20', '#a78bfa'] },
  { id: 'claro', nombre: 'Claro', desc: 'Para el sol de la calle', c: ['#f4f4f2', '#ffffff', '#f06d00'] },
  { id: 'arena', nombre: 'Arena', desc: 'Cálido, tonos tierra', c: ['#f7f1e8', '#fffaf3', '#d0632f'] },
  { id: 'menta', nombre: 'Menta', desc: 'Fresco y verde', c: ['#f1f7f4', '#ffffff', '#0f9d6b'] },
];
export function aplicarTema(id, suave = true) {
  const t = TEMAS.find((x) => x.id === id) || TEMAS[0];
  const raiz = document.documentElement;
  if (suave) raiz.classList.add('cambiando-tema');
  raiz.dataset.tema = t.id;
  localStorage.setItem('mt_tema', t.id);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.c[0]);
  clearTimeout(aplicarTema.t);
  aplicarTema.t = setTimeout(() => raiz.classList.remove('cambiando-tema'), 450);
}
const selectorTemas = () => {
  const actual = document.documentElement.dataset.tema || 'taller';
  return `<div class="temas">${TEMAS.map((t) => `<button type="button" class="tema-op ${t.id === actual ? 'on' : ''}" data-tema="${t.id}">
    <span class="tema-muestra" style="background:${t.c[0]}"><i style="background:${t.c[1]}"></i><i style="background:${t.c[2]}"></i><b style="background:${t.c[2]}"></b></span>
    <span><b>${t.nombre}</b><small>${t.desc}</small></span></button>`).join('')}</div>`;
};

/** Las cifras de los recuadros suben contando hasta su valor (solo cuando cambian). */
const CIFRAS = new Map();
const quieto = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function animarCifras(raiz = document) {
  $$('.stat', raiz).forEach((el, i) => {
    if (el.dataset.cifra != null) return;   // ya se leyó (o se está animando): no se vuelve a tomar a medio camino
    const nodo = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    const m = nodo?.textContent.trim().match(/^([−-]?\$?)([\d.]+)$/);
    if (!m) return;
    const fin = Number(m[2].replace(/\./g, '')), signo = m[1], clave = location.hash + ':' + i, desde = CIFRAS.get(clave) ?? 0;
    el.dataset.cifra = fin;
    CIFRAS.set(clave, fin);
    if (desde === fin || quieto() || !Number.isFinite(fin) || fin > 1e10) return;
    const final = nodo.textContent;           // el texto exacto con el que debe terminar
    const t0 = performance.now(), dur = 650, fmt = (n) => signo + Math.round(n).toLocaleString('es-CO');
    const paso = (t) => {
      if (!nodo.isConnected) return;
      const k = Math.min(1, (t - t0) / dur);
      nodo.textContent = k < 1 ? fmt(desde + (fin - desde) * (1 - (1 - k) ** 3)) : final;
      if (k < 1) requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
    // si el celular pausa la animación (pantalla apagada, otra app), igual queda el valor exacto
    setTimeout(() => { if (nodo.isConnected) nodo.textContent = final; }, dur + 400);
  });
}
// cuando una pantalla pinta recuadros de cifras, que cuenten
new MutationObserver(() => { clearTimeout(animarCifras.t); animarCifras.t = setTimeout(() => animarCifras(), 30); })
  .observe(document.body, { childList: true, subtree: true });

/** Onda al tocar: la sensación de que "sí respondió". */
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn, .chip, .nav a, .fab, .tema-op');
  if (!b || b.disabled || quieto()) return;
  const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
  const o = document.createElement('span');
  o.className = 'onda';
  o.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.appendChild(o);
  setTimeout(() => o.remove(), 600);
}, { passive: true });

function marcarNav(ruta) {
  $$('.nav a').forEach((a) => a.classList.toggle('activo', a.dataset.r === '/' ? ruta === '/' : ruta.startsWith(a.dataset.r)));
}

export function titulo(t, atras = false) {
  $('#titulo').textContent = t;
  $('#atras').hidden = !atras;
}

// ---------- rutas ----------
async function router() {
  const [h, qs] = (location.hash.slice(1) || '/').split('?');
  const partes = h.split('/').filter(Boolean);
  const q = new URLSearchParams(qs || '');
  window.scrollTo(0, 0);
  $$('.hoja-fondo').forEach((h) => h.remove()); // una hoja abierta no sigue en la pantalla nueva
  const limpia = vista().cloneNode(false); // quita los eventos de la vista anterior
  limpia.classList.add('entra');            // la pantalla nueva entra suave (una vez)
  vista().replaceWith(limpia);
  clearTimeout(router.t); router.t = setTimeout(() => limpia.classList.remove('entra'), 900);
  if (partes[0] === 'traslado' && partes[1]) return pasarAqui(partes[1]);
  if (!N.estado.dispositivo) { marcarNav('/x'); return vistaEmparejar(); }
  document.body.classList.remove('sin-nav');
  // el botón flotante de ingreso se esconde en formularios y donde ya hay botones abajo
  document.body.classList.toggle('sin-fab', /ingreso|editar|nuev[ao]|ajustes/.test(h));
  marcarNav('/' + ({ catalogo: 'ventas', venta: 'ventas', deudas: 'metricas', deuda: 'metricas' }[partes[0]] || partes[0] || ''));
  try {
    if (!partes.length) return await vistaInicio();
    if (partes[0] === 'avisos') return await vistaAvisos();
    if (partes[0] === 'ingreso') return await vistaIngreso(vista(), null, { completo: partes[1] === 'completo' || !!q.get('garantia'), garantiaDe: q.get('garantia') || '' });
    if (partes[0] === 'orden' && partes[2] === 'editar') return await vistaIngreso(vista(), partes[1]);
    if (partes[0] === 'orden') return await vistaOrden(vista(), partes[1], q);
    if (partes[0] === 'ventas' && partes[1] === 'vendidos') return await vistaVentas(vista());
    if (partes[0] === 'ventas') return await vistaCatalogo(vista());
    if (partes[0] === 'catalogo' && partes[1] === 'nuevo') return await vistaCatalogoForm(vista(), null);
    if (partes[0] === 'catalogo' && partes[2] === 'editar') return await vistaCatalogoForm(vista(), partes[1]);
    if (partes[0] === 'catalogo') return await vistaFichaCatalogo(vista(), partes[1]);
    if (partes[0] === 'venta' && partes[1] === 'nueva') return await vistaVentaForm(vista(), null);
    if (partes[0] === 'venta' && partes[2] === 'editar') return await vistaVentaForm(vista(), partes[1]);
    if (partes[0] === 'venta') return await vistaVenta(vista(), partes[1]);
    if (partes[0] === 'ajustes') return await vistaAjustes();
    if (partes[0] === 'metricas' && partes[1] === 'dia') return await vistaCierre(vista(), q);
    if (partes[0] === 'metricas' && partes[1] === 'tecnicos') return await vistaTecnicos(vista());
    if (partes[0] === 'metricas' && partes[1] === 'actividad') return await vistaActividad(vista());
    if (partes[0] === 'metricas' && partes[1] === 'deudas') { location.hash = '#/deudas'; return; }
    if (partes[0] === 'deudas' && partes[1] === 'nueva') return await vistaDeudaForm(vista(), null);
    if (partes[0] === 'deudas') return await vistaDeudas(vista());
    if (partes[0] === 'deuda') return await vistaDeudaForm(vista(), partes[1]);
    if (partes[0] === 'metricas' && partes[1] === 'registro') { titulo('Registro de ingresos'); return await vistaRegistro(vista()); }
    if (partes[0] === 'metricas') return await vistaMetricas();
    if (partes[0] === 'repuestos') return await vistaRepuestos(vista());
    location.hash = '#/';
  } catch (e) {
    console.error(e);
    vista().innerHTML = `<div class="vacio">Ocurrió un error: ${esc(e.message)}</div>`;
  }
}

// ---------- inicio ----------
let filtro = 'arreglar', busqueda = '';
const hist = { desde: '', hasta: '', tecnico: '' };   // filtros del historial (entregados / todos)
// ---------- inicio: primero lo que hay que arreglar ----------
const POR_ARREGLAR = ['recibido', 'diagnostico', 'diagnosticado', 'esperando_repuesto', 'en_reparacion', 'demorado'];
const SIGUIENTE = { recibido: ['diagnostico', 'Pasar a revisión'], diagnostico: ['diagnosticado', 'Dar diagnóstico'], diagnosticado: ['en_reparacion', 'Autorizó: arreglar'], esperando_repuesto: ['en_reparacion', 'Llegó: arreglar'], demorado: ['en_reparacion', 'Seguir arreglando'], en_reparacion: ['listo', 'Marcar listo'] };
let orden = localStorage.getItem('mt_orden') || 'entrega';
const HORAS_LISTO_ALERTA = 24;

function duracion(ms) {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? 'hora' : 'horas'}`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? 'día' : 'días'}`;
}
function tiempoRestante(o, ahora) {
  if (!o.fecha_estimada) return { clase: 'sec', texto: 'Sin hora de entrega' };
  const r = o.fecha_estimada - ahora;
  if (r < 0) return { clase: 'rojo', texto: `Atrasado ${duracion(r)}` };
  return { clase: r <= 3600000 ? 'naranja' : 'verde', texto: `Faltan ${duracion(r)}` };
}

const RECIEN = new Map();   // ingresos que llegaron de otro celular: id → hora (se resaltan 2 minutos)
function tarjetaTaller(o, { ahora, reps, conFoto }) {
  const eq = [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ') || 'Equipo sin datos';
  const listo = esListo(o.estado);
  const t = tiempoRestante(o, ahora);
  const horasListo = listo && o.listo_en ? (ahora - o.listo_en) / 3600000 : 0;
  const mg = margenOrden(o, reps);
  const conGanancia = Number(o.monto) > 0 && (reps.length || (o.invertido != null && o.invertido !== ''));
  const repuesto = o.estado === 'esperando_repuesto' ? `<span class="pill-rep falta">Hay que conseguir el repuesto${o.motivo_demora ? ': ' + esc(o.motivo_demora) : ''}</span>`
    : reps.length ? `<span class="pill-rep ok">✓ Repuesto ${esc(pesos(mg.repuestos))}</span>` : '';
  const sig = SIGUIENTE[o.estado];
  return `<div class="tt ${listo && horasListo >= HORAS_LISTO_ALERTA ? 'tt-alerta' : ''} ${t.clase === 'rojo' && !listo ? 'tt-atrasada' : ''} ${RECIEN.has(o.id) ? 'tt-nuevo' : ''}">
    <a class="tt-cuerpo" href="#/orden/${esc(o.id)}">
      <div class="tt-foto" ${conFoto ? `data-foto="${esc(conFoto)}"` : ''}>${conFoto ? '<span class="cargando"></span>' : icono('ventas')}</div>
      <div class="tt-info">
        <div class="tt-equipo">${esc(eq)}</div>
        <div class="tt-falla">${esc(o.falla || 'Sin falla anotada')}</div>
        <div class="tt-cliente">${esc(o.cliente?.nombre || '')}${o.recibido_por ? ` · <span class="sec">ingresó ${esc(o.recibido_por)}</span>` : ''}</div>
        ${o._sucio && !o._subido ? `<div class="tt-sube ${N.estado.enLinea ? 'gira' : ''}">${icono('sync', 'mini')} Solo en este celular · ${N.estado.enLinea ? 'subiendo al PC…' : 'sube cuando haya conexión con el PC'}</div>` : ''}
        ${RECIEN.has(o.id) ? `<div class="tt-sube llego">${icono('sync', 'mini')} Acaba de llegar${o.recibido_por ? ' de ' + esc(o.recibido_por) : ''}</div>` : ''}
        <div class="tt-fila">
          <span class="estado e-${esc(o.estado)}">${esc(ESTADOS[o.estado] || o.estado)}</span>
          ${listo ? `<span class="${horasListo >= HORAS_LISTO_ALERTA ? 'rojo' : 'verde'}">Listo hace ${esc(duracion(ahora - (o.listo_en || ahora)))}</span>` : `<span class="${t.clase}">${icono('reloj', 'mini')} ${esc(t.texto)}</span>`}
        </div>
        ${repuesto ? `<div class="tt-fila">${repuesto}</div>` : ''}
        <div class="tt-fila tt-plata">${o.monto ? `<span>Cobro ${esc(pesos(o.monto))}</span>` : '<span class="sec">Valor por definir</span>'}${conGanancia ? `<span class="${mg.ganancia < 0 ? 'rojo' : 'verde'}">Ganancia ${esc(pesos(mg.ganancia))}</span>` : ''}</div>
      </div>
      ${o._sucio ? '<span class="punto-pend" title="Por subir al PC"></span>' : ''}
    </a>
    <div class="tt-acciones">
      ${listo ? `${tieneContactoCliente(o) ? `<button class="btn sec chico" data-recordar="${esc(o.id)}">${icono('wa')} Recordarle</button>` : ''}<button class="btn chico" data-entregar="${esc(o.id)}">Entregar y cobrar</button>`
        : sig ? `<button class="btn chico" data-avanzar="${esc(o.id)}" data-e="${sig[0]}">${esc(sig[1])}</button>` : ''}
    </div>
  </div>`;
}
const tieneContactoCliente = (o) => !!(o.cliente?.whatsapp || o.cliente?.correo || o.cliente?.otro_contacto);

async function vistaInicio() {
  const cfg = await N.config();
  titulo(!cfg.nombre || cfg.nombre === 'Moviltec' ? 'SC Móvil Tec' : cfg.nombre);
  const ahora = N.ahora();
  const ordenes = (await N.lista('ordenes')).sort((a, b) => b.recibido_en - a.recibido_en);
  const repuestos = await N.lista('repuestos');
  const fotos = await N.lista('fotos');
  const repsDe = new Map(), fotoDe = new Map();
  for (const r of repuestos) if (r.orden_id) (repsDe.get(r.orden_id) || repsDe.set(r.orden_id, []).get(r.orden_id)).push(r);
  for (const f of fotos.sort((a, b) => a.fecha - b.fecha)) if (f.ref_tabla === 'ordenes' && f.tipo !== 'firma' && !fotoDe.has(f.ref_id)) fotoDe.set(f.ref_id, f.id);
  const porArreglar = ordenes.filter((o) => POR_ARREGLAR.includes(o.estado));
  const listos = ordenes.filter((o) => esListo(o.estado));
  const atrasados = porArreglar.filter((o) => o.fecha_estimada && o.fecha_estimada < ahora);
  const listosViejos = listos.filter((o) => o.listo_en && ahora - o.listo_en >= HORAS_LISTO_ALERTA * 3600000);
  // ganancia solo de los arreglos con costo conocido (repuesto registrado o invertido anotado)
  const conCosto = [...porArreglar, ...listos].filter((o) => Number(o.monto) > 0 && ((repsDe.get(o.id) || []).length || (o.invertido != null && o.invertido !== '')));
  const ganEnCurso = conCosto.reduce((s, o) => s + margenOrden(o, repsDe.get(o.id) || []).ganancia, 0);
  const pagar = recordarPagos(repuestos, ahora);
  const deudasAviso = await deudasPorRecordar(ahora);
  if (!['arreglar', 'listos', 'entregados', 'todos'].includes(filtro)) filtro = 'arreglar';
  for (const [k, h] of RECIEN) if (Date.now() - h > 120000) RECIEN.delete(k);
  const misSinSubir = ordenes.filter((o) => o._sucio && !o._subido).length;
  const yoId = N.estado.dispositivo?.id;
  const otrosSubiendo = (await N.equipo()).filter((d) => !d.revocado && d.id !== yoId && d.pend_ingresos > 0);
  const bandaSube = misSinSubir && !N.estado.enLinea
    ? `<button class="banda-sube off" id="b-subir">${icono('sync')} <span><b>${misSinSubir === 1 ? '1 ingreso está' : misSinSubir + ' ingresos están'} solo en este celular</b><small>No ha llegado al PC. Conéctate al Wi-Fi del taller y toca aquí.</small></span></button>`
    : misSinSubir ? `<div class="banda-sube gira">${icono('sync')} <span><b>Subiendo ${misSinSubir === 1 ? '1 ingreso' : misSinSubir + ' ingresos'} al PC…</b><small>En unos segundos lo ven los demás.</small></span></div>` : '';
  const bandaOtros = otrosSubiendo.map((d) => `<div class="banda-sube gira">${icono('sync')} <span><b>${esc(d.nombre)} tiene ${d.pend_ingresos === 1 ? '1 ingreso' : d.pend_ingresos + ' ingresos'} por llegar</b><small>${d.ultimo_sync && Date.now() - d.ultimo_sync < 120000 ? 'Se está actualizando: aparece aquí en segundos.' : `Está guardado en su celular (se conectó ${esc(tiempoRelativo(d.ultimo_sync))}). Llega cuando abra la app con conexión al PC.`}</small></span></div>`).join('');
  const porIdO = new Map(ordenes.map((o) => [o.id, o]));
  const todosEv = await N.lista('eventos');
  const dobles = [...entregasDobles(todosEv).keys()].map((k) => porIdO.get(k)).filter((o) => o && o.estado !== 'anulado');
  const evDe = new Map();
  for (const e of todosEv) (evDe.get(e.orden_id) || evDe.set(e.orden_id, []).get(e.orden_id)).push(e);
  const sinReflejar = ordenes.filter((o) => evDe.has(o.id) && entregaSinReflejar(o, evDe.get(o.id)));
  const bandaDoble = dobles.map((o) => `<a class="banda-doble" href="#/orden/${esc(o.id)}">${icono('avisos')} <span><b>${esc(o.numero)} · ${esc(o.cliente?.nombre || '')} se entregó dos veces</b><small>El pago puede estar repetido en métricas. Toca para revisar y quitar el que sobra.</small></span></a>`).join('');
  const bandaReflejar = sinReflejar.map((o) => `<a class="banda-doble" href="#/orden/${esc(o.id)}">${icono('avisos')} <span><b>${esc(o.numero)} · ${esc(o.cliente?.nombre || '')} ya se entregó</b><small>Aparece como “${esc(ESTADOS[o.estado] || o.estado)}” por una copia vieja de otro celular. Toca para corregirlo.</small></span></a>`).join('');
  vista().innerHTML = `${bandaReflejar}${bandaDoble}${bandaSube}${bandaOtros}
    ${pagar.length ? `<a class="banda-aviso" href="#/repuestos">${icono('reloj')} <span><b>${pagar.length === 1 ? 'Hay un repuesto apartado' : `Hay ${pagar.length} repuestos apartados`} por pagar</b><small>${esc(pesos(pagar.reduce((t, r) => t + (Number(r.costo) || 0), 0)))} · ${pagar.some((r) => r.fecha_pago < ahora) ? 'ya venció' : 'vence mañana o antes'}</small></span></a>` : ''}
    ${deudasAviso.length ? `<a class="banda-aviso" href="#/deudas">${icono('pesos')} <span><b>${deudasAviso.some((x) => x.e.estado === 'vencida') ? 'Hay deudas vencidas' : deudasAviso.length === 1 ? `${esc(deudasAviso[0].d.nombre)}: se paga pronto` : `${deudasAviso.length} deudas se pagan pronto`}</b><small>${esc(pesos(deudasAviso.reduce((s, x) => s + x.e.falta, 0)))} · ${esc(deudasAviso.map((x) => x.d.nombre).slice(0, 3).join(', '))}</small></span></a>` : ''}
    ${'Notification' in window && Notification.permission === 'default' ? `<button class="banda-dia" id="b-notis">${icono('reloj')} <span><b>Activar avisos</b><small>Te avisa cuando a un arreglo le quede 1 hora</small></span><span class="flecha">›</span></button>` : ''}
    <div class="stats">
      <button class="stat" data-f="arreglar">${porArreglar.length}<small>Por arreglar</small></button>
      <button class="stat ${atrasados.length ? 'alerta' : ''}" data-f="arreglar">${atrasados.length}<small>Atrasados</small></button>
      <button class="stat ${listosViejos.length ? 'alerta brilla' : ''}" data-f="listos">${listos.length}<small>${listosViejos.length ? `${listosViejos.length} sin recoger` : 'Listos'}</small></button>
    </div>
    ${ganEnCurso ? `<p class="sec chico centro">Ganancia de ${conCosto.length} ${conCosto.length === 1 ? 'arreglo' : 'arreglos'} con repuesto: <b class="verde">${esc(pesos(ganEnCurso))}</b></p>` : ''}
    <label class="buscar">${icono('buscar')}<input id="q" type="search" placeholder="Buscar cliente, modelo, IMEI" value="${esc(busqueda)}"></label>
    <div class="chips" id="filtros">
      ${[['arreglar', `Por arreglar (${porArreglar.length})`], ['listos', `Listos (${listos.length})`], ['entregados', 'Entregados'], ['todos', 'Todos']].map(([k, t]) => `<button class="chip ${filtro === k ? 'on' : ''} ${k === 'listos' && listosViejos.length ? 'brilla' : ''}" data-f="${k}">${t}</button>`).join('')}
    </div>
    <div class="chips chico" id="orden" ${filtro === 'arreglar' ? '' : 'hidden'}><span class="sec chico">Ordenar:</span>
      <button class="chip ${orden === 'entrega' ? 'on' : ''}" data-o="entrega">Por entrega (urgente primero)</button><button class="chip ${orden === 'llegada' ? 'on' : ''}" data-o="llegada">Por llegada</button></div>
    <div id="hist" class="historial-filtros" hidden>
      <div class="dos"><label class="lbl">Desde<input class="campo" type="date" id="h-desde" value="${esc(hist.desde)}"></label>
      <label class="lbl">Hasta<input class="campo" type="date" id="h-hasta" value="${esc(hist.hasta)}"></label></div>
      <div class="lbl atajos"><span>Atajos</span><div class="chips"><button class="chip" data-h="hoy">Hoy</button><button class="chip" data-h="ayer">Ayer</button><button class="chip" data-h="7">7 días</button><button class="chip" data-h="mes">Este mes</button><button class="chip" data-h="">Quitar</button></div></div>
      <p class="sec chico" id="h-res"></p>
    </div>
    <div id="lista" class="lista"></div>
    <a class="banda-dia" href="#/metricas/dia">${icono('reloj')} <span><b>Cierre de hoy</b><small>Lo que entró, lo que se cobró y la ganancia</small></span><span class="flecha">›</span></a>`;
  const pintar = () => {
    const q = busqueda.trim().toLowerCase();
    const fl = ordenes.filter((o) => {
      if (filtro === 'arreglar' && !POR_ARREGLAR.includes(o.estado)) return false;
      if (filtro === 'listos' && !esListo(o.estado)) return false;
      if (filtro === 'entregados' && !['entregado', 'no_reparable'].includes(o.estado)) return false;
      if (!q) return true;
      return [o.numero, o.cliente?.nombre, o.cliente?.whatsapp, o.equipo?.imei, o.equipo?.marca, o.equipo?.modelo, o.falla]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
    if (filtro === 'arreglar') {
      if (orden === 'llegada') fl.sort((a, b) => a.recibido_en - b.recibido_en);
      else fl.sort((a, b) => (a.fecha_estimada || Infinity) - (b.fecha_estimada || Infinity) || a.recibido_en - b.recibido_en);
    }
    if (filtro === 'listos') fl.sort((a, b) => (a.listo_en || 0) - (b.listo_en || 0));   // el que más lleva esperando, arriba
    const conHist = filtro === 'entregados' || filtro === 'todos';
    $('#hist').hidden = !conHist;
    $('#orden').hidden = filtro !== 'arreglar';
    if (conHist) {
      const campo = filtro === 'entregados' ? 'entregado_en' : 'recibido_en';
      const d = deSoloFecha(hist.desde), h = deSoloFecha(hist.hasta);
      const filtradas = filtrarHistorial(fl, { campo, desde: d, hasta: h != null ? h + 86400000 : null });
      fl.length = 0; fl.push(...filtradas);
      if (filtro === 'entregados') fl.sort((a, b) => (b.entregado_en || 0) - (a.entregado_en || 0));
      const total = fl.reduce((s, o) => s + (Number(o.monto) || 0), 0);
      $('#h-res').textContent = (d || h)
        ? `${fl.length} ${filtro === 'entregados' ? 'entregados' : 'equipos'} · ${pesos(total)} cobrado en arreglos.`
        : `Elige fechas para revisar ${filtro === 'entregados' ? 'lo entregado' : 'lo que ingresó'} en días anteriores.`;
    }
    const vacio = filtro === 'arreglar' ? (ordenes.length ? 'No hay equipos por arreglar. 🎉' : 'Aún no hay equipos.<br>Toca <b>+ Ingreso</b> para registrar el primero.')
      : filtro === 'listos' ? 'No hay equipos esperando que los recojan.' : 'No hay equipos con ese filtro.';
    $('#lista').innerHTML = fl.length ? fl.map((o) => (conHist ? tarjetaOrden(o, false)
      : tarjetaTaller(o, { ahora, reps: repsDe.get(o.id) || [], conFoto: fotoDe.get(o.id) }))).join('') : `<div class="vacio">${vacio}</div>`;
    for (const div of $$('[data-foto]', vista())) {
      N.imagen(div.dataset.foto).then((b) => { div.innerHTML = b ? `<img src="${URL.createObjectURL(b)}" alt="">` : icono('ventas'); });
    }
  };
  pintar();
  $('#b-subir')?.addEventListener('click', () => { N.sincronizar(); hojaEstado(); });
  $('#q').addEventListener('input', (e) => { busqueda = e.target.value; pintar(); });
  $('#hist').addEventListener('change', (e) => {
    if (e.target.id === 'h-desde') hist.desde = e.target.value;
    if (e.target.id === 'h-hasta') hist.hasta = e.target.value;
    pintar();
  });
  $('#hist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]');
    if (!b) return;
    const hoy = new Date(N.ahora()); hoy.setHours(0, 0, 0, 0);
    const dias = (n) => soloFecha(hoy.getTime() + n * 86400000);
    const k = b.dataset.h;
    if (k === '') { hist.desde = hist.hasta = ''; }
    else if (k === 'hoy') { hist.desde = hist.hasta = dias(0); }
    else if (k === 'ayer') { hist.desde = hist.hasta = dias(-1); }
    else if (k === '7') { hist.desde = dias(-6); hist.hasta = dias(0); }
    else if (k === 'mes') { hist.desde = soloFecha(new Date(hoy.getFullYear(), hoy.getMonth(), 1).getTime()); hist.hasta = dias(0); }
    $('#h-desde').value = hist.desde; $('#h-hasta').value = hist.hasta;
    pintar();
  });
  $('#b-notis')?.addEventListener('click', async () => { await Notification.requestPermission(); router(); });
  vista().addEventListener('click', async (e) => {
    const en = e.target.closest('[data-entregar]');
    if (en) return entregar(await db.obtener('ordenes', en.dataset.entregar), () => router());
    const av = e.target.closest('[data-avanzar]');
    if (av) { av.disabled = true; return ponerEstado(await db.obtener('ordenes', av.dataset.avanzar), av.dataset.e, null, () => router()); }
    const rc = e.target.closest('[data-recordar]');
    if (rc) return abrirMensajeria({ tipo: 'orden', registro: await db.obtener('ordenes', rc.dataset.recordar), plantilla: 'sin_reclamar' });
    const o = e.target.closest('[data-o]');
    if (o) { orden = o.dataset.o; localStorage.setItem('mt_orden', orden); $$('#orden .chip').forEach((c) => c.classList.toggle('on', c === o)); return pintar(); }
    const f = e.target.closest('[data-f]');
    if (f) { e.preventDefault(); filtro = f.dataset.f; $$('#filtros .chip').forEach((c) => c.classList.toggle('on', c.dataset.f === filtro)); pintar(); }
  });
}

// ---------- aviso: a un arreglo le queda 1 hora ----------
async function revisarHoraFaltante() {
  if (!N.estado.dispositivo) return;
  const ahora = N.ahora();
  const avisados = new Set(JSON.parse(localStorage.getItem('mt_avisados') || '[]'));
  const cerca = (await N.lista('ordenes')).filter((o) => POR_ARREGLAR.includes(o.estado) && o.fecha_estimada
    && o.fecha_estimada > ahora && o.fecha_estimada - ahora <= 3600000 && !avisados.has(o.id + ':' + o.fecha_estimada));
  for (const o of cerca) {
    avisados.add(o.id + ':' + o.fecha_estimada);
    const eq = [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ') || 'Un equipo';
    const cuerpo = `${eq} de ${o.cliente?.nombre || 'un cliente'}: se entrega en ${duracion(o.fecha_estimada - ahora)}. Estado: ${ESTADOS[o.estado]}.`;
    let mostrada = false;
    if ('Notification' in window && Notification.permission === 'granted') {
      try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) { await reg.showNotification('Queda 1 hora', { body: cuerpo, tag: 'hora-' + o.id, data: { url: '#/orden/' + o.id } }); mostrada = true; } } catch { /* sin notificación del sistema */ }
    }
    if (!mostrada || !document.hidden) toast(`Queda 1 hora: ${cuerpo}`, 'error');
  }
  const hoyK = new Date(ahora).toDateString();
  for (const { d, e } of await deudasPorRecordar(ahora)) {
    const k = 'deuda:' + d.id + ':' + e.periodo + ':' + hoyK;
    if (avisados.has(k)) continue;
    avisados.add(k);
    const cuerpo = `${d.nombre}: ${e.estado === 'vencida' ? 'está vencida' : e.dias <= 0 ? 'se paga hoy' : `se paga en ${e.dias} ${e.dias === 1 ? 'día' : 'días'}`}. ${e.listo ? 'Ya tienes el dinero apartado: confirma en la app cuando la pagues.' : e.apartado ? `Llevas ${pesos(e.apartado)} apartados, faltan ${pesos(e.porJuntar)}.` : `Falta ${pesos(e.falta)}.`}`;
    try {
      const reg = 'Notification' in window && Notification.permission === 'granted' && await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.showNotification('Deuda por pagar', { body: cuerpo, tag: 'deuda-' + d.id, data: { url: '#/deudas' } });
      else toast(cuerpo, 'error');
    } catch { toast(cuerpo, 'error'); }
  }
  localStorage.setItem('mt_avisados', JSON.stringify([...avisados].slice(-300)));
}
setInterval(revisarHoraFaltante, 60000);
setTimeout(revisarHoraFaltante, 5000);

export function tarjetaOrden(o, atrasada = false) {
  const eq = [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ') || 'Equipo';
  const fechaTxt = ['entregado', 'no_reparable'].includes(o.estado) ? (o.entregado_en ? 'Entregado ' + tiempoRelativo(o.entregado_en) : '')
    : esListo(o.estado) ? 'Listo ' + tiempoRelativo(o.listo_en)
      : o.fecha_estimada ? (atrasada ? 'Atrasado · ' : 'Entrega ') + tiempoRelativo(o.fecha_estimada) : 'Sin fecha estimada';
  return `<a class="tarjeta" href="#/orden/${esc(o.id)}">
    <div class="t-fila"><span class="num">${esc(o.numero)}</span><span class="estado e-${esc(o.estado)}">${esc(ESTADOS[o.estado] || o.estado)}</span></div>
    <div class="t-titulo">${esc(o.cliente?.nombre)}</div>
    <div class="t-sub">${esc(eq)}${o.falla ? ' · ' + esc(o.falla.slice(0, 60)) : ''}</div>
    ${o.recibido_por ? `<div class="t-sub chico">Ingresó: ${esc(o.recibido_por)}</div>` : ''}
    <div class="t-fila t-pie"><span class="${atrasada ? 'rojo' : ''}">${icono('reloj')} ${esc(fechaTxt)}</span>${o.monto ? `<span>${pesos(o.monto)}</span>` : ''}</div>
    ${o._sucio ? '<span class="punto-pend" title="Por subir al PC"></span>' : ''}${o._rechazo ? `<div class="rojo t-sub">El PC rechazó: ${esc(o._rechazo)}</div>` : ''}
  </a>`;
}

// ---------- avisos ----------
async function vistaAvisos() {
  titulo('Avisos');
  const cfg = await N.config();
  const ordenes = await N.lista('ordenes');
  const av = avisos(ordenes, N.ahora(), cfg.dias_recordatorio);
  const seccion = (t, lista, plantilla, ayuda) => `<h2 class="seccion">${t} <span class="cuenta">${lista.length}</span></h2>
    <p class="sec chico">${ayuda}</p>
    ${lista.length ? lista.map((o) => `<div class="aviso">${tarjetaOrden(o, plantilla === 'demora')}<button class="btn chico" data-avisar="${esc(o.id)}" data-p="${plantilla}">${icono('wa')} Avisar al cliente</button></div>`).join('') : '<div class="vacio chico">Nada pendiente.</div>'}`;
  const pend = pendientesDePago(await N.lista('repuestos'), N.ahora());
  const pagar = recordarPagos(pend, N.ahora());
  vista().innerHTML =
    (pagar.length ? `<h2 class="seccion">Repuestos por pagar <span class="cuenta">${pagar.length}</span></h2>
    <p class="sec chico">Apartados que vencen mañana o ya vencieron. Total pendiente de todos los apartados: ${esc(pesos(pend.reduce((t, r) => t + (Number(r.costo) || 0), 0)))}.</p>
    ${pagosAgrupados(pagar).map(tarjetaGrupoPago).join('')}` : '') +
    seccion('Pasaron el tiempo estimado', av.atrasadas, 'demora', 'Avísale al cliente que va a tardar más y ponle una nueva fecha.') +
    seccion('Demorados', av.demoradas, 'demora', 'Equipos marcados como demorados (con su motivo).') +
    seccion(`Listos sin recoger (más de ${cfg.dias_recordatorio} días)`, av.sinRecoger, 'sin_reclamar', `Recuérdale al cliente que lo recoja. Pasados ${cfg.dias_abandono} días aplica la política de equipos no recogidos.`);
  activarPagos(vista(), () => router());
  vista().addEventListener('click', async (e) => {
    const b = e.target.closest('[data-avisar]');
    if (!b) return;
    const o = await db.obtener('ordenes', b.dataset.avisar);
    if (b.dataset.p === 'demora' && o.estado !== 'demorado') {
      location.hash = '#/orden/' + o.id + '?demorar=1';
      return;
    }
    abrirMensajeria({ tipo: 'orden', registro: o, plantilla: b.dataset.p });
  });
}

// ---------- ajustes ----------
async function vistaAjustes() {
  titulo('Ajustes');
  const cfg = await N.config();
  const e = N.estado;
  const rechazados = [];
  for (const t of ['ordenes', 'ventas', 'eventos', 'fotos', 'repuestos', 'catalogo']) for (const r of await db.todos(t)) if (r._rechazo) rechazados.push(r);
  const campo = (k, t, tipo = 'text', extra = '') => `<label class="lbl">${t}<input class="campo" name="${k}" type="${tipo}" value="${esc(cfg[k] ?? '')}" ${extra}></label>`;
  vista().innerHTML = `
    <div class="tarjeta-plana pila">
      <h2>🎨 Apariencia</h2>
      <p class="sec chico">Elige los colores de la app en este celular. Se ve al instante. Los colores de las señales (naranja = pendiente, rojo = atrasado, verde = listo) significan lo mismo en todos.</p>
      ${selectorTemas()}
    </div>
    <form id="f-taller" class="tarjeta-plana pila">
      <h2>Datos del taller</h2>
      <p class="sec chico">Salen en todos los mensajes a los clientes.</p>
      ${campo('nombre', 'Nombre del taller')}
      ${campo('telefono', 'Teléfono', 'tel', 'inputmode="tel"')}
      ${campo('whatsapp', 'WhatsApp del taller', 'tel', 'inputmode="tel"')}
      ${campo('direccion', 'Dirección')}
      ${campo('correo', 'Correo', 'email')}
      ${campo('horario', 'Horario', 'text', 'placeholder="Lun a sáb, 9 a. m. a 7 p. m."')}
      <div class="dos">${campo('garantia_dias', 'Garantía (días)', 'number', 'inputmode="numeric" min="0"')}${campo('prefijo', 'Prefijo de orden', 'text', 'maxlength="4" placeholder="Opcional"')}</div>
      <label class="lbl">Condiciones de garantía <span class="sec chico">(una línea por punto)</span><textarea class="campo" name="garantia_condiciones" rows="6">${esc(cfg.garantia_condiciones)}</textarea></label>
      <label class="lbl">Condiciones de ingreso (las acepta el cliente al firmar) <span class="sec chico">(una línea por punto)</span><textarea class="campo" name="condiciones_ingreso" rows="9">${esc(cfg.condiciones_ingreso)}</textarea></label>
      <div class="dos">${campo('dias_recordatorio', 'Recordar listos tras (días)', 'number', 'inputmode="numeric" min="1"')}${campo('dias_abandono', 'No recogido tras (días)', 'number', 'inputmode="numeric" min="1"')}</div>
      <button class="btn">Guardar datos del taller</button>
    </form>

    <div class="tarjeta-plana pila">
      <h2>${icono('candado')} PIN de seguridad</h2>
      <p class="sec chico">Cifra las contraseñas, PIN y patrones de los equipos. Sin este PIN nadie puede verlos, ni siquiera copiando la base de datos.</p>
      <button class="btn sec" id="b-pin">${cfg.pin_sal ? 'Cambiar PIN' : 'Crear PIN'}</button>
    </div>

    <div class="tarjeta-plana pila">
      <h2>${icono('sync')} Sincronización con el PC</h2>
      <dl class="datos">
        <dt>Este dispositivo</dt><dd>${esc(e.dispositivo?.nombre)} (letra ${esc(e.dispositivo?.letra)})</dd>
        <dt>PC</dt><dd>${esc(e.servidor)}</dd>
        <dt>Última sincronización</dt><dd>${esc(tiempoRelativo(e.ultimaSync))}</dd>
        <dt>Pendientes por subir</dt><dd>${e.pendientes}</dd>
        ${e.error ? `<dt>Estado</dt><dd class="rojo">${esc(e.error)}</dd>` : ''}
        ${rechazados.length ? `<dt>Rechazados por el PC</dt><dd class="rojo">${rechazados.length}: ${rechazados.map((r) => esc(r._rechazo)).join('; ')}</dd>` : ''}
      </dl>
      <button class="btn" id="b-sync">Sincronizar ahora</button>
      <button class="btn sec" id="b-olvidar">Desemparejar este celular</button>
    </div>
    <div class="acerca"><img src="/iconos/logo.png" alt="" width="56" height="56"><div><b>SC Móvil Tec · Taller</b><small class="sec"><span id="v-app"></span>Los datos se guardan en este celular y en el PC del taller.</small></div></div>`;

  N.versionApp().then((v) => { if (v && $('#v-app')) $('#v-app').textContent = 'Versión ' + v + ' · '; });
  $('.temas').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tema]');
    if (!b) return;
    aplicarTema(b.dataset.tema);
    $$('.tema-op').forEach((x) => x.classList.toggle('on', x === b));
    toast('Tema: ' + b.querySelector('b').textContent, 'ok');
  });
  $('#f-taller').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    for (const k of ['garantia_dias', 'dias_recordatorio', 'dias_abandono']) f[k] = numero(f[k]);
    await N.guardar('config', { ...(await N.config()), ...f });
    toast('Datos del taller guardados', 'ok');
  });
  $('#b-pin').addEventListener('click', async () => {
    const c = await N.config();
    if (!c.pin_sal) return crearPIN().then(() => vistaAjustes());
    try { await cambiarPIN(); } catch (er) { if (er.message !== 'cancelado') toast(er.message, 'error'); }
  });
  $('#b-sync').addEventListener('click', async () => { await N.sincronizar(); toast(N.estado.error || 'Sincronizado', N.estado.error ? 'error' : 'ok'); vistaAjustes(); });
  $('#b-olvidar').addEventListener('click', async () => {
    if (e.pendientes && !(await confirmar(`Hay ${e.pendientes} cambios sin subir al PC. Si desemparejas, no se subirán hasta emparejar otra vez. ¿Seguir?`))) return;
    if (await confirmar('¿Desemparejar este celular del PC?')) { await N.olvidarEmparejamiento(); router(); }
  });
}

// ---------- métricas ----------
let periodoMetricas = 'hoy';
async function vistaMetricas() {
  titulo('Métricas');
  const [ordenes, eventos, ventas, repuestos] = await Promise.all([N.lista('ordenes'), N.lista('eventos'), N.lista('ventas'), N.lista('repuestos')]);
  const PERIODOS = [['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Esta semana'], ['mes', 'Este mes']];
  const pintar = () => {
    const { desde, hasta } = periodo(periodoMetricas, N.ahora());
    const r = resumen({ ordenes, eventos, ventas }, desde, hasta);
    const maxD = Math.max(1, ...r.porDanio.map((d) => d.n));
    const maxM = Math.max(1, ...r.porMetodo.map((d) => d.n));
    const h = loHecho({ ordenes, ventas, repuestos }, desde, hasta);
    const filaG = (t, g, extra = '') => `<tr><td>${t}</td><td>${g.n}</td><td>${esc(pesos(g.vendido ?? g.cobrado))}</td><td>${esc(pesos(g.invertido))}</td><td class="${g.ganancia < 0 ? 'rojo' : 'verde'}"><b>${esc(pesos(g.ganancia))}</b>${extra}</td></tr>`;
    const barras = (lista, max, fmt) => lista.map((d) => `<li><div class="b-fila"><span>${esc(d.nombre)}</span><b>${esc(fmt(d.n))}</b></div><div class="b-pista"><div class="b-barra" style="width:${Math.max(4, Math.round((d.n / max) * 100))}%"></div></div></li>`).join('');
    $('#met').innerHTML = `
      <div class="stats">
        <div class="stat">${r.ingresados}<small>Ingresados</small></div>
        <div class="stat">${r.entregados}<small>Entregados</small></div>
        <div class="stat">${esc(pesos(r.cobrado))}<small>Cobrado</small></div>
      </div>
      <div class="tarjeta-plana lo-hecho">
        <h3>Lo que se hizo</h3>
        <div class="stats"><div class="stat">${esc(pesos(h.ingreso))}<small>Entró</small></div><div class="stat ok">${esc(pesos(h.ganancia))}<small>Ganancia</small></div></div>
        <table class="tabla-hecho"><tr><th></th><th>#</th><th>Cobrado</th><th>Invertido</th><th>Ganancia</th></tr>
          ${filaG('Arreglos', h.arreglos)}
          ${filaG('Celulares usados', h.usados, h.usados.margen != null ? `<small> · ${h.usados.margen}%</small>` : '')}
          ${filaG('Celulares nuevos', h.nuevos, h.nuevos.margen != null ? `<small> · ${h.nuevos.margen}%</small>` : '')}
        </table>
        ${h.arreglos.sinCosto + h.usados.sinCosto + h.nuevos.sinCosto ? `<p class="sec chico">${h.arreglos.sinCosto + h.usados.sinCosto + h.nuevos.sinCosto} sin costo anotado: no suman a la ganancia.</p>` : ''}
        ${h.ventas.length ? `<h4>Celulares vendidos</h4><ul class="pagos">${h.ventas.map((v) => { const g = v.costo != null && v.costo !== '' ? (Number(v.precio) || 0) - Number(v.costo) : null; return `<li><a href="#/venta/${esc(v.id)}"><span><b>${esc([v.marca, v.modelo].filter(Boolean).join(' ') || 'Celular')}</b>${v.tipo_equipo === 'nuevo' ? ' <span class="estado c-nuevo">Nuevo</span>' : ''}<small>${esc(fecha(v.fecha))}${v.proveedor ? ' · comprado a ' + esc(v.proveedor) : ''}${v.costo ? ' · costó ' + esc(pesos(v.costo)) : ''}</small></span><span class="der"><b>${esc(pesos(v.precio))}</b>${g != null ? `<small class="${g < 0 ? 'rojo' : 'verde'}">gana ${esc(pesos(g))}</small>` : ''}</span></a></li>`; }).join('')}</ul>` : ''}
      </div>
      <div class="tarjeta-plana">
        <h3>Tipos de daño de los ingresados</h3>
        ${r.porDanio.length ? `<ul class="barras">${barras(r.porDanio, maxD, (n) => n)}</ul>` : '<p class="sec">No entraron equipos en este periodo.</p>'}
      </div>
      <div class="tarjeta-plana">
        <h3>Cómo pagaron</h3>
        ${r.porMetodo.length ? `<ul class="barras">${barras(r.porMetodo, maxM, pesos)}</ul>` : '<p class="sec">No hay pagos en este periodo.</p>'}
        <dl class="datos">
          ${r.conCosto ? `<dt>Ganancia de lo entregado</dt><dd>${esc(pesos(r.ganancia))}</dd>` : ''}
          ${r.ventas.n ? `<dt>Celulares vendidos</dt><dd>${r.ventas.n} · ${esc(pesos(r.ventas.total))}</dd>${r.ventas.porMetodo.map((m) => `<dt class="sec">· ${esc(m.nombre)}</dt><dd>${esc(pesos(m.n))}</dd>`).join('')}` : ''}
          <dt>Por cobrar (equipos en taller)</dt><dd class="naranja">${esc(pesos(r.porCobrar))}</dd>
        </dl>
      </div>
      <div class="tarjeta-plana">
        <h3>Pagos registrados <span class="cuenta">${r.pagos.length}</span></h3>
        ${r.pagos.length ? `<ul class="pagos">${r.pagos.map((p) => `<li><a href="#/orden/${esc(p.orden_id)}"><span><b>${esc(p.orden.numero)}</b> · ${esc(p.orden.cliente?.nombre)}<small>${esc(fecha(p.fecha))} · ${esc(p.metodo)}</small></span><b>${esc(pesos(p.monto))}</b></a></li>`).join('')}</ul>` : '<p class="sec">Sin pagos todavía.</p>'}
      </div>`;
  };
  vista().innerHTML = `${pestanas('')}<div class="chips" id="periodos">${PERIODOS.map(([k, t]) => `<button class="chip ${periodoMetricas === k ? 'on' : ''}" data-p="${k}">${t}</button>`).join('')}</div><div id="met" class="pila"></div>`;
  pintar();
  $('#periodos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    periodoMetricas = b.dataset.p;
    $$('#periodos .chip').forEach((c) => c.classList.toggle('on', c.dataset.p === periodoMetricas));
    pintar();
  });
}

async function cambiarPIN() {
  const vieja = await clavePIN(null);
  const cfg = await N.config();
  const a = await pedirPIN('Nuevo PIN', 'Las claves guardadas se vuelven a cifrar con el nuevo PIN.');
  if (!a || a.length < 4) throw new Error('PIN no válido');
  if (a !== (await pedirPIN('Repite el nuevo PIN'))) throw new Error('Los PIN no coinciden');
  const sal = C.nuevaSal();
  const nueva = await C.derivar(a, sal);
  let n = 0;
  for (const o of await N.lista('ordenes')) {
    const ci = o.desbloqueo?.cifrado;
    if (!ci) continue;
    try {
      const k = ci.sal && ci.sal !== vieja.sal ? null : vieja.clave;
      if (!k) continue;
      const txt = await C.descifrar(k, ci);
      await N.guardar('ordenes', { ...o, desbloqueo: { ...o.desbloqueo, cifrado: { ...(await C.cifrar(nueva, txt)), sal } } });
      n++;
    } catch { /* clave con otro PIN: se deja igual */ }
  }
  await N.guardar('config', { ...cfg, pin_sal: sal, pin_verificador: await C.crearVerificador(nueva) });
  claveCache = { sal, clave: nueva, hora: Date.now() };
  toast(`PIN cambiado. ${n} claves cifradas de nuevo.`, 'ok');
}

// ---------- emparejar ----------
function vistaEmparejar() {
  document.body.classList.add('sin-nav');
  titulo('SC Móvil Tec');
  const params = new URLSearchParams(location.search);
  const codigo = params.get('emparejar') || '';
  const esPC = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  // el iPad se presenta como Mac: se reconoce por la pantalla táctil
  const ios = /iphone|ipad/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  vista().innerHTML = `
    <div class="bienvenida">
      <div class="logo-grande">${logoSVG()}</div>
      <h1>Empareja este ${esPC ? 'PC' : 'celular'}</h1>
      <p class="sec">Moviltec guarda todo en este dispositivo y lo sincroniza con el PC del taller cuando estás en su Wi-Fi.</p>
      ${!window.isSecureContext ? '<p class="alerta-caja">Esta página no está en modo seguro (HTTPS). Instala el certificado del taller y abre el enlace https del QR para poder trabajar sin conexión.</p>' : ''}
      <form id="f-emp" class="pila">
        ${esPC ? '' : `<label class="lbl">Código de 6 dígitos (está en el PC)<input class="campo grande" name="codigo" inputmode="numeric" pattern="\\d{6}" maxlength="6" value="${esc(codigo)}" required autocomplete="one-time-code"></label>`}
        <div id="emp-elegir"></div>
        <label class="lbl" id="emp-nombre">Nombre de este ${esPC ? 'equipo' : 'celular'}<input class="campo" name="nombre" placeholder="${esPC ? 'PC del mostrador' : 'Celular de Ana'}" maxlength="40"></label>
        <button class="btn" type="submit">Emparejar</button>
      </form>
      ${ios && !navigator.standalone ? '<p class="sec chico">En iPhone: toca <b>Compartir → Agregar a inicio</b> (en iPad, el ícono de compartir está arriba a la derecha), abre Moviltec desde el ícono y escribe aquí el código. Así la app queda instalada y funciona sin conexión.</p>' : ''}
    </div>`;
  // Si este celular ya estaba emparejado (se abrió en otra dirección, otro navegador o se borró la app),
  // se elige quién es: sigue con su misma letra y numeración y no queda repetido en el Panel.
  let elegido = null;
  const pintarElegir = async (cod) => {
    if (esPC || !/^\d{6}$/.test(cod)) return;
    const lista = await N.elegibles(cod);
    const caja = $('#emp-elegir');
    if (!caja || !lista.length) return;
    caja.innerHTML = `<p class="lbl">¿Este celular ya estaba conectado? Toca su nombre y sigue igual que antes:</p>
      <div class="chips">${lista.map((x) => `<button type="button" class="chip" data-disp="${esc(x.id)}"><b>${esc(x.letra)}</b>&nbsp;· ${esc(x.nombre)}${x.ultimo_sync ? `&nbsp;<small class="sec">${esc(tiempoRelativo(x.ultimo_sync))}</small>` : ''}</button>`).join('')}
      <button type="button" class="chip on" data-disp="">Es nuevo</button></div>`;
    caja.onclick = (e) => {
      const c = e.target.closest('[data-disp]');
      if (!c) return;
      elegido = c.dataset.disp || null;
      $$('[data-disp]', caja).forEach((x) => x.classList.toggle('on', x === c));
      $('#emp-nombre').hidden = !!elegido;
    };
  };
  pintarElegir(codigo);
  $('#f-emp [name=codigo]')?.addEventListener('input', (e) => pintarElegir(e.target.value.trim()));
  $('#f-emp').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const b = ev.target.querySelector('button[type=submit]');
    b.disabled = true; b.textContent = 'Emparejando…';
    try {
      const d = await N.emparejar(f.codigo, f.nombre, esPC, elegido);
      history.replaceState(null, '', '/#/');
      toast(elegido ? `Listo: sigues como ${d.nombre} (letra ${d.letra})` : `Listo: este dispositivo es la letra ${d.letra}`, 'ok');
      router();
    } catch (er) {
      toast(er.message.includes('fetch') ? 'No se ve el PC. Revisa que estés en el Wi-Fi del taller.' : er.message, 'error');
      b.disabled = false; b.textContent = 'Emparejar';
    }
  });
}

export function logoSVG() {
  return '<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="16" y="6" width="32" height="52" rx="8" fill="none" stroke="currentColor" stroke-width="4"/><path d="M24 40l6-14 4 9 3-5 4 10" fill="none" stroke="var(--naranja)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="50" r="2.5" fill="currentColor"/></svg>';
}

// ---------- arranque ----------
async function arrancar() {
  await db.abrir();
  await N.cargar();
  db.pedirPersistencia();
  N.escuchar((ev) => {
    pintarSync();
    if (ev.tipo === 'sync' && ev.choques?.length) {
      // dos personas cambiaron lo mismo: se avisa qué quedó (lo otro queda anotado en el Panel del PC)
      const c = ev.choques[0];
      const campo = { estado: 'el estado', monto: 'el valor', diagnostico: 'el diagnóstico', tecnico: 'el técnico', falla: 'la falla', fecha_estimada: 'la fecha de entrega', '(eliminado)': 'si se elimina' }[c.campo] || c.campo;
      toast(`${c.numero || 'Un registro'}: otra persona cambió ${campo} al mismo tiempo. ${c.gano_celular ? 'Quedó lo tuyo' : 'Quedó lo del otro'}; lo demás se unió. Míralo en el Panel → Cambios que chocaron.`, 'error');
    }
    if (ev.tipo === 'sync' && ev.llegaron?.length) {
      for (const o of ev.llegaron) RECIEN.set(o.id, Date.now());
      const o = ev.llegaron[0];
      const eq = [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ');
      toast(ev.llegaron.length === 1 ? `Llegó un ingreso${o.recibido_por ? ' de ' + o.recibido_por : ''}: ${eq || o.cliente?.nombre || o.numero}` : `Llegaron ${ev.llegaron.length} ingresos nuevos`, 'ok');
    }
    if (ev.tipo === 'sync' && !N.estado.sincronizando && N.estado.enLinea) revisarVersionTrasSync().catch(() => {});
    if (ev.tipo === 'sync' && !N.estado.sincronizando) {
      N.equipo().then((eq) => { if (eq.some((d) => !d.revocado && d.id !== N.estado.dispositivo?.id && d.pend_ingresos > 0 && d.ultimo_sync && Date.now() - d.ultimo_sync < 120000)) N.programarSync(5000); });
    }
    if (ev.tipo === 'sync' && ev.bajados) {
      if (!ev.llegaron?.length) toast(`${ev.bajados} cambios recibidos del PC`);
      // refresca la pantalla con lo nuevo, salvo si se está llenando un formulario o hay una hoja abierta
      const h = location.hash;
      if (!/ingreso|editar|nuev[ao]|ajustes/.test(h) && !document.querySelector('.hoja-fondo')) router();
    }
  });
  pintarSync();
  addEventListener('hashchange', router);
  $('#atras').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));
  // tocar "Al día" sube y baja lo nuevo, trae la versión nueva de la app si hay (y recarga) y muestra el estado
  $('#sync').addEventListener('click', () => { hojaEstado(); actualizarApp().then((nueva) => { if (!nueva && !enFormulario() && !document.querySelector('.hoja-fondo')) router(); }); });
  router();
  N.iniciarSyncAutomatica();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('SW', e));
    vigilarVersion();
  }
  revisarDireccion().catch((e) => console.warn('dirección', e));
}
arrancar();
