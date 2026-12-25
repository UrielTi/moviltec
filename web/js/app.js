// Moviltec: app principal (rutas, inicio, avisos, ajustes, emparejamiento).
import * as N from './nucleo.js';
import * as db from './db.js';
import * as C from './cripto.js';
import { $, $$, esc, toast, hoja, confirmar, tiempoRelativo, icono, numero } from './ui.js';
import { ESTADOS, ESTADOS_ABIERTOS, avisos, pesos, fecha, esListo } from './mensajes.js';
import { resumen, periodo } from './metricas.js';
import { vistaIngreso, vistaOrden, abrirMensajeria, entregar } from './ordenes.js';
import { vistaVentas, vistaVentaForm, vistaVenta } from './ventas.js';
import { vistaCatalogo, vistaFichaCatalogo, vistaCatalogoForm } from './catalogo.js';
import { vistaRepuestos, tarjetaGrupoPago, recordarPagos, activarPagos } from './repuestos.js';
import { pendientesDePago, pagosAgrupados, filtrarHistorial } from './metricas.js';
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
    else if (vPC && vApp && N.versionMayor(vPC, vApp)) avisoV = `<p class="aviso-est pend">El PC ya tiene la ${esc(vPC)}. Cierra la app del todo y ábrela otra vez para actualizarla.</p>`;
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
        <h3>Versión</h3>
        <dl class="datos">
          <dt>Esta app</dt><dd>${esc(vApp || '—')}</dd>
          <dt>PC del taller</dt><dd>${esc(vPC || '—')}</dd>
          <dt>Última publicada</dt><dd>${esc(vGit || '—')}</dd>
        </dl>
        ${avisoV}
      </div>
      <button class="btn" id="est-sync">${icono('sync')} Sincronizar ahora</button>`;
    $('#est-sync', h).addEventListener('click', () => N.sincronizar());
  };
  try { await pintar(); } catch (err) { $('#est-cuerpo', h).innerHTML = `<p class="rojo">${esc(err.message)}</p>`; }
  N.versionGitHub().then(() => pintar()).catch(() => {});
  const quitar = N.escuchar?.((ev) => { if (ev.tipo === 'sync') pintar(); });
  const t = setInterval(() => { if (!h.isConnected) { clearInterval(t); quitar?.(); } }, 1000);
}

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
  vista().replaceWith(limpia);
  if (!N.estado.dispositivo) { marcarNav('/x'); return vistaEmparejar(); }
  document.body.classList.remove('sin-nav');
  // el botón flotante de ingreso se esconde en formularios y donde ya hay botones abajo
  document.body.classList.toggle('sin-fab', /ingreso|editar|nuev[ao]|ajustes/.test(h));
  marcarNav('/' + ({ catalogo: 'ventas', venta: 'ventas' }[partes[0]] || partes[0] || ''));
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
let filtro = 'activos', busqueda = '';
const hist = { desde: '', hasta: '', tecnico: '' };   // filtros del historial (entregados / todos)
async function vistaInicio() {
  titulo(((await N.config()).nombre) || 'Moviltec');
  const ordenes = (await N.lista('ordenes')).sort((a, b) => b.recibido_en - a.recibido_en);
  const cfg = await N.config();
  const av = avisos(ordenes, N.ahora(), cfg.dias_recordatorio);
  const enTaller = ordenes.filter((o) => ESTADOS_ABIERTOS.includes(o.estado) || esListo(o.estado)).length;
  const listos = ordenes.filter((o) => esListo(o.estado)).length;
  const pagar = recordarPagos(await N.lista('repuestos'), N.ahora());
  vista().innerHTML = `
    ${pagar.length ? `<a class="banda-aviso" href="#/repuestos">${icono('reloj')} <span><b>${pagar.length === 1 ? 'Hay un repuesto apartado' : `Hay ${pagar.length} repuestos apartados`} por pagar</b><small>${esc(pesos(pagar.reduce((t, r) => t + (Number(r.costo) || 0), 0)))} · ${pagar.some((r) => r.fecha_pago < N.ahora()) ? 'ya venció' : 'vence mañana o antes'}</small></span></a>` : ''}
    <div class="stats">
      <a href="#/" data-f="activos" class="stat">${enTaller}<small>En taller</small></a>
      <a href="#/avisos" class="stat ${av.atrasadas.length ? 'alerta' : ''}">${av.atrasadas.length}<small>Atrasados</small></a>
      <a href="#/" data-f="listos" class="stat">${listos}<small>Listos</small></a>
    </div>
    <a class="banda-dia" href="#/metricas/dia">${icono('reloj')} <span><b>Cierre de hoy</b><small>Lo que se hizo hoy, quién lo hizo, la plata y lo pendiente</small></span><span class="flecha">›</span></a>
    <label class="buscar">${icono('buscar')}<input id="q" type="search" placeholder="Buscar cliente, orden, IMEI, modelo" value="${esc(busqueda)}"></label>
    <div class="chips" id="filtros">
      ${[['activos', 'En taller'], ['listos', 'Listos'], ['entregados', 'Entregados'], ['todos', 'Todos']].map(([k, t]) => `<button class="chip ${filtro === k ? 'on' : ''}" data-f="${k}">${t}</button>`).join('')}
    </div>
    <div id="hist" class="historial-filtros" hidden>
      <div class="dos"><label class="lbl">Desde<input class="campo" type="date" id="h-desde" value="${esc(hist.desde)}"></label>
      <label class="lbl">Hasta<input class="campo" type="date" id="h-hasta" value="${esc(hist.hasta)}"></label></div>
      <div class="dos"><label class="lbl">Técnico<select class="campo" id="h-tec"><option value="">Todos</option>${(await tecnicosConocidos()).concat('Sin técnico').map((n) => `<option ${n === hist.tecnico ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <div class="lbl atajos"><span>Atajos</span><div class="chips"><button class="chip" data-h="hoy">Hoy</button><button class="chip" data-h="ayer">Ayer</button><button class="chip" data-h="7">7 días</button><button class="chip" data-h="mes">Este mes</button><button class="chip" data-h="">Quitar</button></div></div></div>
      <p class="sec chico" id="h-res"></p>
    </div>
    <div id="lista" class="lista"></div>`;
  const pintar = () => {
    const q = busqueda.trim().toLowerCase();
    const atr = new Set(av.atrasadas.map((o) => o.id));
    const fl = ordenes.filter((o) => {
      if (filtro === 'activos' && !ESTADOS_ABIERTOS.includes(o.estado) && !esListo(o.estado)) return false;
      if (filtro === 'listos' && !esListo(o.estado)) return false;
      if (filtro === 'entregados' && !['entregado', 'no_reparable'].includes(o.estado)) return false;
      if (!q) return true;
      return [o.numero, o.cliente?.nombre, o.cliente?.whatsapp, o.equipo?.imei, o.equipo?.marca, o.equipo?.modelo]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
    if (filtro === 'activos') fl.sort((a, b) => esListo(b.estado) - esListo(a.estado));   // los listos para entregar, arriba
    // historial: por fecha de entrega (entregados) o de ingreso (todos), y por técnico
    const conHist = filtro === 'entregados' || filtro === 'todos';
    $('#hist').hidden = !conHist;
    if (conHist) {
      const campo = filtro === 'entregados' ? 'entregado_en' : 'recibido_en';
      const d = deSoloFecha(hist.desde), h = deSoloFecha(hist.hasta);
      const filtradas = filtrarHistorial(fl, { campo, desde: d, hasta: h != null ? h + 86400000 : null, tecnico: hist.tecnico });
      fl.length = 0; fl.push(...filtradas);
      if (filtro === 'entregados') fl.sort((a, b) => (b.entregado_en || 0) - (a.entregado_en || 0));
      const total = fl.reduce((s, o) => s + (Number(o.monto) || 0), 0);
      $('#h-res').textContent = (d || h || hist.tecnico)
        ? `${fl.length} ${filtro === 'entregados' ? 'entregados' : 'equipos'}${hist.tecnico ? ' de ' + hist.tecnico : ''} · ${pesos(total)} en valor de arreglos.`
        : `Elige fechas para revisar ${filtro === 'entregados' ? 'lo entregado' : 'lo que ingresó'} en días anteriores.`;
    }
    $('#lista').innerHTML = fl.length ? fl.map((o) => (esListo(o.estado)
      ? `<div class="aviso">${tarjetaOrden(o, atr.has(o.id))}<button class="btn chico" data-entregar="${esc(o.id)}">Entregar y registrar pago</button></div>`
      : tarjetaOrden(o, atr.has(o.id)))).join('')
      : `<div class="vacio">${ordenes.length ? 'No hay equipos con ese filtro.' : 'Aún no hay equipos.<br>Toca <b>+</b> para registrar el primer ingreso.'}</div>`;
  };
  pintar();
  $('#q').addEventListener('input', (e) => { busqueda = e.target.value; pintar(); });
  $('#hist').addEventListener('change', (e) => {
    if (e.target.id === 'h-desde') hist.desde = e.target.value;
    if (e.target.id === 'h-hasta') hist.hasta = e.target.value;
    if (e.target.id === 'h-tec') hist.tecnico = e.target.value;
    pintar();
  });
  $('#hist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]');
    if (!b) return;
    const hoy = new Date(N.ahora()); hoy.setHours(0, 0, 0, 0);
    const dias = (n) => soloFecha(hoy.getTime() + n * 86400000);
    const k = b.dataset.h;
    if (k === '') { hist.desde = hist.hasta = ''; hist.tecnico = ''; $('#h-tec').value = ''; }
    else if (k === 'hoy') { hist.desde = hist.hasta = dias(0); }
    else if (k === 'ayer') { hist.desde = hist.hasta = dias(-1); }
    else if (k === '7') { hist.desde = dias(-6); hist.hasta = dias(0); }
    else if (k === 'mes') { hist.desde = soloFecha(new Date(hoy.getFullYear(), hoy.getMonth(), 1).getTime()); hist.hasta = dias(0); }
    $('#h-desde').value = hist.desde; $('#h-hasta').value = hist.hasta;
    pintar();
  });
  vista().addEventListener('click', async (e) => {
    const en = e.target.closest('[data-entregar]');
    if (en) return entregar(await db.obtener('ordenes', en.dataset.entregar), () => router());
    const f = e.target.closest('[data-f]');
    if (f) { e.preventDefault(); filtro = f.dataset.f; $$('#filtros .chip').forEach((c) => c.classList.toggle('on', c.dataset.f === filtro)); pintar(); }
  });
}

export function tarjetaOrden(o, atrasada = false) {
  const eq = [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ') || 'Equipo';
  const fechaTxt = ['entregado', 'no_reparable'].includes(o.estado) ? (o.entregado_en ? 'Entregado ' + tiempoRelativo(o.entregado_en) : '')
    : esListo(o.estado) ? 'Listo ' + tiempoRelativo(o.listo_en)
      : o.fecha_estimada ? (atrasada ? 'Atrasado · ' : 'Entrega ') + tiempoRelativo(o.fecha_estimada) : 'Sin fecha estimada';
  return `<a class="tarjeta" href="#/orden/${esc(o.id)}">
    <div class="t-fila"><span class="num">${esc(o.numero)}</span><span class="estado e-${esc(o.estado)}">${esc(ESTADOS[o.estado] || o.estado)}</span></div>
    <div class="t-titulo">${esc(o.cliente?.nombre)}</div>
    <div class="t-sub">${esc(eq)}${o.falla ? ' · ' + esc(o.falla.slice(0, 60)) : ''}</div>
    ${o.tecnico ? `<div class="t-sub">${icono('tecnico', 'mini')} ${esc(o.tecnico)}</div>` : ''}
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
    <p class="sec chico centro">Moviltec · Los datos se guardan en este celular y en el PC del taller.</p>`;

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
  const [ordenes, eventos, ventas] = await Promise.all([N.lista('ordenes'), N.lista('eventos'), N.lista('ventas')]);
  const PERIODOS = [['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Esta semana'], ['mes', 'Este mes']];
  const pintar = () => {
    const { desde, hasta } = periodo(periodoMetricas, N.ahora());
    const r = resumen({ ordenes, eventos, ventas }, desde, hasta);
    const maxD = Math.max(1, ...r.porDanio.map((d) => d.n));
    const maxM = Math.max(1, ...r.porMetodo.map((d) => d.n));
    const barras = (lista, max, fmt) => lista.map((d) => `<li><div class="b-fila"><span>${esc(d.nombre)}</span><b>${esc(fmt(d.n))}</b></div><div class="b-pista"><div class="b-barra" style="width:${Math.max(4, Math.round((d.n / max) * 100))}%"></div></div></li>`).join('');
    $('#met').innerHTML = `
      <div class="stats">
        <div class="stat">${r.ingresados}<small>Ingresados</small></div>
        <div class="stat">${r.entregados}<small>Entregados</small></div>
        <div class="stat">${esc(pesos(r.cobrado))}<small>Cobrado</small></div>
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
  titulo('Moviltec');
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
        <label class="lbl">Nombre de este ${esPC ? 'equipo' : 'celular'}<input class="campo" name="nombre" placeholder="${esPC ? 'PC del mostrador' : 'Celular de Ana'}" maxlength="40"></label>
        <button class="btn">Emparejar</button>
      </form>
      ${ios && !navigator.standalone ? '<p class="sec chico">En iPhone: toca <b>Compartir → Agregar a inicio</b> (en iPad, el ícono de compartir está arriba a la derecha), abre Moviltec desde el ícono y escribe aquí el código. Así la app queda instalada y funciona sin conexión.</p>' : ''}
    </div>`;
  $('#f-emp').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const b = ev.target.querySelector('button');
    b.disabled = true; b.textContent = 'Emparejando…';
    try {
      const d = await N.emparejar(f.codigo, f.nombre, esPC);
      history.replaceState(null, '', '/#/');
      toast(`Listo: este dispositivo es la letra ${d.letra}`, 'ok');
      router();
    } catch (er) {
      toast(er.message.includes('fetch') ? 'No se ve el PC. Revisa que estés en el Wi-Fi del taller.' : er.message, 'error');
      b.disabled = false; b.textContent = 'Emparejar';
    }
  });
}

export function logoSVG() {
  return '<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="16" y="6" width="32" height="52" rx="8" fill="none" stroke="currentColor" stroke-width="4"/><path d="M24 40l6-14 4 9 3-5 4 10" fill="none" stroke="#ff7a00" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="50" r="2.5" fill="currentColor"/></svg>';
}

// ---------- arranque ----------
async function arrancar() {
  await db.abrir();
  await N.cargar();
  db.pedirPersistencia();
  N.escuchar((ev) => {
    pintarSync();
    if (ev.tipo === 'sync' && ev.bajados) {
      toast(`${ev.bajados} cambios recibidos del PC`);
      // refresca la pantalla con lo nuevo, salvo si se está llenando un formulario o hay una hoja abierta
      const h = location.hash;
      if (!/ingreso|editar|nuev[ao]|ajustes/.test(h) && !document.querySelector('.hoja-fondo')) router();
    }
  });
  pintarSync();
  addEventListener('hashchange', router);
  $('#atras').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));
  $('#sync').addEventListener('click', () => { N.sincronizar(); hojaEstado(); });
  router();
  N.iniciarSyncAutomatica();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW', e));
  }
}
arrancar();
