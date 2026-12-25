// Cierre del día, técnicos (celulares) y registro de actividad.
// Se ven igual en el celular, en la laptop y en el PC: todo sale de los datos sincronizados.
import * as N from './nucleo.js';
import * as M from './mensajes.js';
import { periodo, porTecnico, actividad, cierreDia, arregladoEn } from './metricas.js';
import { $, $$, esc, tiempoRelativo, icono } from './ui.js';
import { titulo, tarjetaOrden } from './app.js';

const DIA = 86400000;
export const soloFecha = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const deSoloFecha = (v) => { if (!v) return null; const [a, m, d] = v.split('-').map(Number); return new Date(a, m - 1, d).getTime(); };
const inicioDia = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const masDias = (ms, n) => { const d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); };
const hora = (ms) => new Date(ms).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

async function datos() {
  const [ordenes, eventos, ventas, repuestos] = await Promise.all(['ordenes', 'eventos', 'ventas', 'repuestos'].map((t) => N.lista(t)));
  return { ordenes, eventos, ventas, repuestos };
}

/** Pestañas de Métricas: resumen, cierre del día, técnicos y actividad. */
export function pestanas(activa) {
  return `<nav class="chips pestanas" aria-label="Secciones de métricas">${[
    ['', 'Resumen'], ['dia', 'Cierre del día'], ['tecnicos', 'Técnicos'], ['actividad', 'Actividad'], ['deudas', 'Deudas'], ['registro', 'Registro de ingresos'],
  ].map(([k, t]) => `<a class="chip ${k === activa ? 'on' : ''}" href="#/metricas${k ? '/' + k : ''}">${t}</a>`).join('')}</nav>`;
}

// ---------- rango de fechas (técnicos y actividad) ----------
const RANGOS = [['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Esta semana'], ['mes', 'Este mes'], ['fechas', 'Elegir fechas']];
let rango = { tipo: 'hoy', desde: null, hasta: null };
function calcularRango() {
  if (rango.tipo !== 'fechas') return periodo(rango.tipo, N.ahora());
  const desde = deSoloFecha(rango.desde) ?? inicioDia(N.ahora());
  const hasta = masDias(deSoloFecha(rango.hasta) ?? desde, 1);
  return { desde, hasta: Math.max(hasta, desde + DIA) };
}
function selectorRango() {
  const { desde, hasta } = calcularRango();
  return `<div class="chips" id="rangos">${RANGOS.map(([k, t]) => `<button class="chip ${rango.tipo === k ? 'on' : ''}" data-rango="${k}">${t}</button>`).join('')}</div>
    <div class="dos fechas" ${rango.tipo === 'fechas' ? '' : 'hidden'}>
      <label class="lbl">Desde<input class="campo" type="date" id="r-desde" value="${soloFecha(desde)}"></label>
      <label class="lbl">Hasta<input class="campo" type="date" id="r-hasta" value="${soloFecha(hasta - DIA)}"></label>
    </div>`;
}
function activarRango(el, pintar) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rango]');
    if (!b) return;
    rango.tipo = b.dataset.rango;
    if (rango.tipo === 'fechas' && !rango.desde) { const hoy = soloFecha(N.ahora()); rango.desde = soloFecha(masDias(N.ahora(), -6)); rango.hasta = hoy; }
    pintar();
  });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'r-desde') { rango.desde = e.target.value; pintar(); }
    if (e.target.id === 'r-hasta') { rango.hasta = e.target.value; pintar(); }
  });
}

// ---------- actividad ----------
const ICONO_TIPO = { estado: 'reloj', pago: 'pesos', mensaje: 'wa', novedad: 'camara', repuesto: 'repuestos', venta: 'ventas', tecnico: 'tecnico', edicion: 'editar' };
export function listaActividad(items, { conAutor = true, max = 200 } = {}) {
  if (!items.length) return '<p class="sec">No hay movimientos en estas fechas.</p>';
  let dia = '';
  return `<ol class="actividad">${items.slice(0, max).map((x) => {
    const d = M.fecha(x.fecha, false);
    const cab = d !== dia ? `<li class="a-dia">${esc(d)}</li>` : '';
    dia = d;
    const enlace = x.orden_id ? `#/orden/${x.orden_id}` : x.venta_id ? `#/venta/${x.venta_id}` : '';
    return `${cab}<li class="a-item"><span class="a-hora">${esc(hora(x.fecha))}</span>
      <span class="a-txt">${icono(ICONO_TIPO[x.tipo] || 'reloj', 'mini')} ${enlace ? `<a href="${esc(enlace)}">` : ''}${x.numero ? `<b>${esc(x.numero)}</b> · ` : ''}${esc(x.texto)}${enlace ? '</a>' : ''}
      ${conAutor ? `<small class="sec">${esc(x.autor || 'Sin nombre')}${x.cliente ? ' · ' + esc(x.cliente) : ''}</small>` : x.cliente ? `<small class="sec">${esc(x.cliente)}</small>` : ''}</span></li>`;
  }).join('')}</ol>${items.length > max ? `<p class="sec chico">Se muestran los ${max} más recientes de ${items.length}. Elige menos días para ver el resto.</p>` : ''}`;
}

let filtroAutor = '';
export async function vistaActividad(el) {
  titulo('Actividad');
  const d = await datos();
  const pintar = () => {
    const { desde, hasta } = calcularRango();
    const todos = actividad(d, desde, hasta);
    const autores = [...new Set(todos.map((x) => x.autor || 'Sin nombre'))].sort();
    const items = filtroAutor ? todos.filter((x) => (x.autor || 'Sin nombre') === filtroAutor) : todos;
    el.innerHTML = `${pestanas('actividad')}${selectorRango()}
      <label class="lbl">Quién<select class="campo" id="f-autor"><option value="">Todos</option>${autores.map((a) => `<option ${a === filtroAutor ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
      <div class="tarjeta-plana"><h3>Registro de lo que se hizo <span class="cuenta">${items.length}</span></h3>${listaActividad(items)}</div>`;
    $('#f-autor', el).addEventListener('change', (e) => { filtroAutor = e.target.value; pintar(); });
  };
  activarRango(el, pintar);
  pintar();
}

// ---------- técnicos y dispositivos ----------
function estadoDispositivo(d) {
  if (d.revocado) return ['off', 'Desconectado del taller'];
  if (!d.ultimo_sync) return ['off', 'Nunca se ha conectado'];
  const hace = N.ahora() - d.ultimo_sync;
  const donde = { distancia: ' · a distancia (Tailscale)', taller: ' · en el Wi-Fi del taller', pc: ' · en el PC' }[d.red] || '';
  if (hace < 90000) return ['ok', 'Conectado ahora' + donde];
  return [hace < 3600000 ? 'pend' : 'off', `Visto ${tiempoRelativo(d.ultimo_sync)}${donde}`];
}

export async function vistaTecnicos(el) {
  titulo('Técnicos');
  const d = await datos();
  // los que siguen emparejados primero; los desconectados (revocados) al final
  const equipo = (await N.equipo()).sort((a, b) => a.revocado - b.revocado || (b.ultimo_sync || 0) - (a.ultimo_sync || 0));
  const todoTiempo = actividad(d);
  const ultimoDe = (nombre) => todoTiempo.find((x) => x.autor === nombre);
  const pintar = () => {
    const { desde, hasta } = calcularRango();
    const tec = porTecnico(d, desde, hasta);
    const total = tec.reduce((s, t) => ({ ingresos: s.ingresos + t.ingresos, arreglos: s.arreglos + t.arreglos, entro: s.entro + t.entro }), { ingresos: 0, arreglos: 0, entro: 0 });
    const maxE = Math.max(1, ...tec.map((t) => t.entro));
    el.innerHTML = `${pestanas('tecnicos')}
      <div class="tarjeta-plana">
        <h3>${icono('sync')} Celulares y equipos conectados</h3>
        ${equipo.length ? `<ul class="dispositivos">${equipo.map((x) => {
          const [clase, txt] = estadoDispositivo(x);
          const u = ultimoDe(x.nombre);
          return `<li class="${x.revocado ? 'apagado' : ''}"><span class="punto ${clase}"></span>
            <span class="d-info"><b>${esc(x.nombre)}</b> <small class="sec">letra ${esc(x.letra)}${x.id === N.estado.dispositivo?.id ? ' · este' : ''}</small>
            <small class="${clase === 'ok' ? 'verde' : 'sec'}">${esc(txt)}</small>
            ${u ? `<small class="sec">Lo último: ${u.numero ? esc(u.numero) + ' · ' : ''}${esc(u.texto)} (${esc(tiempoRelativo(u.fecha))})</small>` : '<small class="sec">Aún no ha registrado nada.</small>'}</span></li>`;
        }).join('')}</ul>` : '<p class="sec">Sincroniza con el PC para ver los celulares conectados.</p>'}
        <p class="sec chico">Se actualiza cada vez que este dispositivo sincroniza con el PC. Un celular sale «conectado» mientras tiene la app abierta.</p>
      </div>
      ${selectorRango()}
      <div class="stats">
        <div class="stat">${total.ingresos}<small>Ingresos</small></div>
        <div class="stat">${total.arreglos}<small>Arreglados</small></div>
        <div class="stat">${esc(M.pesos(total.entro))}<small>Entró</small></div>
      </div>
      <div class="tarjeta-plana">
        <h3>Lo que hizo cada técnico</h3>
        ${tec.length ? `<div class="tabla-scroll"><table class="tabla">
          <thead><tr><th>Técnico</th><th>Ingresos</th><th>Arreglos</th><th>Entregas</th><th>Cobrado</th><th>Ventas</th><th>Entró</th><th>Ganancia arreglos</th><th>Repuestos</th></tr></thead>
          <tbody>${tec.map((t) => `<tr><th><button class="enlace" data-ver="${esc(t.nombre)}">${esc(t.nombre)}</button></th><td>${t.ingresos}</td><td>${t.arreglos}</td><td>${t.entregas}</td><td>${esc(M.pesos(t.cobrado))}</td><td>${t.ventas ? `${t.ventas} · ${esc(M.pesos(t.vendido))}` : '0'}</td><td><b>${esc(M.pesos(t.entro))}</b></td><td class="${t.ganancia < 0 ? 'rojo' : ''}">${esc(M.pesos(t.ganancia))}</td><td>${t.repuestos ? `${t.repuestos} · ${esc(M.pesos(t.gastado))}` : '0'}</td></tr>`).join('')}</tbody>
        </table></div>
        <h3>Plata que hizo entrar cada uno</h3>
        <ul class="barras">${tec.filter((t) => t.entro).map((t) => `<li><div class="b-fila"><span>${esc(t.nombre)}</span><b>${esc(M.pesos(t.entro))}</b></div><div class="b-pista"><div class="b-barra" style="width:${Math.max(4, Math.round((t.entro / maxE) * 100))}%"></div></div></li>`).join('') || '<li class="sec">Nadie registró pagos ni ventas en estas fechas.</li>'}</ul>
        <p class="sec chico"><b>Entró</b> = pagos de arreglos que registró + celulares que vendió. <b>Arreglos</b> = equipos que quedaron listos con ese técnico. Toca un nombre para ver su registro.</p>` : '<p class="sec">No hay movimientos en estas fechas.</p>'}
      </div>
      <div id="detalle-tec"></div>`;
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]');
    if (!b) return;
    const { desde, hasta } = calcularRango();
    const nombre = b.dataset.ver;
    const items = actividad(d, desde, hasta).filter((x) => (nombre === 'Sin técnico' ? !x.autor : x.autor === nombre));
    const arreglos = d.ordenes.filter((o) => !o.borrado && (o.tecnico || 'Sin técnico') === nombre && arregladoEn(o) >= desde && arregladoEn(o) < hasta);
    $('#detalle-tec', el).innerHTML = `<div class="tarjeta-plana"><h3>${esc(nombre)}</h3>
      <h3 class="sec">Equipos que arregló <span class="cuenta">${arreglos.length}</span></h3>
      <div class="lista">${arreglos.map((o) => tarjetaOrden(o)).join('') || '<p class="sec">Ninguno en estas fechas.</p>'}</div>
      <h3 class="sec">Su registro</h3>${listaActividad(items, { conAutor: false })}</div>`;
    $('#detalle-tec', el).scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  activarRango(el, pintar);
  pintar();
}

// ---------- cierre del día ----------
export async function vistaCierre(el, q) {
  titulo('Cierre del día');
  const d = await datos();
  const hoy = inicioDia(N.ahora());
  const dia = Math.min(deSoloFecha(q.get('f')) ?? hoy, hoy);
  const c = cierreDia(d, dia, masDias(dia, 1), N.ahora());
  const esHoy = dia === hoy;
  const nombreDia = esHoy ? 'Hoy' : dia === masDias(hoy, -1) ? 'Ayer' : M.fecha(dia, false);
  const lista = (titulo2, os, campo) => `<div class="tarjeta-plana"><h3>${titulo2} <span class="cuenta">${os.length}</span></h3>
    ${os.length ? `<ul class="pagos">${os.map((o) => `<li><a href="#/orden/${esc(o.id)}"><span><b>${esc(o.numero)}</b> · ${esc(o.cliente?.nombre)}<small>${esc([o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' '))} · ${esc(hora(campo(o)))}${o.tecnico ? ' · ' + icono('tecnico', 'mini') + ' ' + esc(o.tecnico) : ''}</small></span><b>${o.monto ? esc(M.pesos(o.monto)) : ''}</b></a></li>`).join('')}</ul>` : '<p class="sec">Ninguno.</p>'}</div>`;
  const p = c.pendiente;
  el.innerHTML = `${pestanas('dia')}
    <div class="navega-dia">
      <a class="btn sec chico" href="#/metricas/dia?f=${soloFecha(masDias(dia, -1))}" aria-label="Día anterior">‹ Anterior</a>
      <input class="campo" type="date" id="c-dia" value="${soloFecha(dia)}" max="${soloFecha(hoy)}">
      ${esHoy ? '<span class="btn sec chico desactivado">Siguiente ›</span>' : `<a class="btn sec chico" href="#/metricas/dia?f=${soloFecha(masDias(dia, 1))}">Siguiente ›</a>`}
    </div>
    <h2 class="seccion">${esc(nombreDia)}${esHoy ? ` <small class="sec">hasta las ${esc(hora(N.ahora()))}</small>` : ''}</h2>
    <div class="stats cuatro">
      <div class="stat">${c.recibidas.length}<small>Ingresaron</small></div>
      <div class="stat">${c.arregladas.length}<small>Arreglados</small></div>
      <div class="stat">${c.entregadas.length}<small>Entregados</small></div>
      <div class="stat">${esc(M.pesos(c.entro))}<small>Entró</small></div>
    </div>
    <div class="rejilla">
      <div class="tarjeta-plana">
        <h3>${icono('pesos')} Plata del día</h3>
        <dl class="datos">
          <dt>Cobrado en arreglos</dt><dd>${esc(M.pesos(c.cobrado))}</dd>
          <dt>Ventas de celulares (${c.ventas.length})</dt><dd>${esc(M.pesos(c.vendido))}</dd>
          <dt><b>Entró en total</b></dt><dd><b>${esc(M.pesos(c.entro))}</b></dd>
          ${c.porMetodo.map((m) => `<dt class="sec">· ${esc(m.nombre)}</dt><dd>${esc(M.pesos(m.n))}</dd>`).join('')}
          <dt>Gastado en repuestos (${c.repuestos.length})</dt><dd class="rojo">− ${esc(M.pesos(c.gastado))}</dd>
          <dt><b>Queda del día</b></dt><dd class="${c.neto < 0 ? 'rojo' : 'naranja'}"><b>${esc(M.pesos(c.neto))}</b></dd>
          ${c.entregadas.length ? `<dt>Ganancia de lo entregado</dt><dd>${esc(M.pesos(c.gananciaEntregados))}</dd>` : ''}
        </dl>
      </div>
      <div class="tarjeta-plana">
        <h3>${icono('reloj')} Lo pendiente ${esHoy ? 'ahora' : '(hoy, no de ese día)'}</h3>
        <dl class="datos">
          <dt>En el taller sin terminar</dt><dd><a href="#/">${p.enTaller}</a></dd>
          ${p.porEstado.filter((x) => !M.esListo(x.nombre)).map((x) => `<dt class="sec">· ${esc(M.ESTADOS[x.nombre] || x.nombre)}</dt><dd>${x.n}</dd>`).join('')}
          <dt>Atrasados</dt><dd class="${p.atrasadas ? 'rojo' : ''}"><a href="#/avisos">${p.atrasadas}</a></dd>
          <dt>Listos sin recoger</dt><dd>${p.listos}</dd>
          <dt>Por cobrar (en taller)</dt><dd class="naranja">${esc(M.pesos(p.porCobrar))}</dd>
          ${p.deben.length ? `<dt>Entregados que deben</dt><dd class="rojo">${p.deben.length} · ${esc(M.pesos(p.deben.reduce((s, o) => s + (Number(o.monto) || 0) - (Number(o.abono) || 0), 0)))}</dd>` : ''}
          <dt>Repuestos por pagar</dt><dd class="${p.repuestosN ? 'rojo' : ''}"><a href="#/repuestos">${p.repuestosN} · ${esc(M.pesos(p.repuestosPorPagar))}</a></dd>
        </dl>
      </div>
    </div>
    <div class="tarjeta-plana">
      <h3>Por técnico</h3>
      ${c.tecnicos.length ? `<div class="tabla-scroll"><table class="tabla"><thead><tr><th>Técnico</th><th>Ingresos</th><th>Arreglos</th><th>Entregas</th><th>Entró</th></tr></thead>
      <tbody>${c.tecnicos.map((t) => `<tr><th>${esc(t.nombre)}</th><td>${t.ingresos}</td><td>${t.arreglos}</td><td>${t.entregas}</td><td><b>${esc(M.pesos(t.entro))}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="sec">Nadie registró nada este día.</p>'}
    </div>
    <div class="rejilla">
      ${lista('Arreglados', c.arregladas, arregladoEn)}
      ${lista('Entregados', c.entregadas, (o) => o.entregado_en)}
      ${lista('Ingresaron', c.recibidas, (o) => o.recibido_en)}
      <div class="tarjeta-plana"><h3>Ventas de celulares <span class="cuenta">${c.ventas.length}</span></h3>
        ${c.ventas.length ? `<ul class="pagos">${c.ventas.map((v) => `<li><a href="#/venta/${esc(v.id)}"><span><b>${esc(v.numero)}</b> · ${esc(v.modelo)}<small>${esc(hora(v.fecha))}${v.vendido_por ? ' · ' + esc(v.vendido_por) : ''}</small></span><b>${esc(M.pesos(v.precio))}</b></a></li>`).join('')}</ul>` : '<p class="sec">Ninguna.</p>'}</div>
    </div>
    <div class="tarjeta-plana"><h3>Todo lo que se hizo</h3>${listaActividad(actividad(d, dia, masDias(dia, 1)))}</div>`;
  $('#c-dia', el).addEventListener('change', (e) => { if (e.target.value) location.hash = `#/metricas/dia?f=${e.target.value}`; });
}

// ---------- registro de ingresos: todos, también los anulados ----------
let filtroRegistro = { ver: 'todos', q: '', desde: '', hasta: '' };
export async function vistaRegistro(el) {
  const todas = (await N.lista('ordenes', { conAnulados: true })).sort((a, b) => (b.recibido_en || 0) - (a.recibido_en || 0));
  const nAnul = todas.filter((o) => o.estado === 'anulado').length;
  el.innerHTML = `${pestanas('registro')}
    <p class="sec chico">Todos los ingresos con sus datos, también los anulados. Los anulados no cuentan en nada; se pueden restaurar desde la orden.</p>
    <div class="stats"><div class="stat">${todas.length}<small>Ingresos</small></div><div class="stat">${todas.length - nAnul}<small>Válidos</small></div><div class="stat ${nAnul ? 'alerta' : ''}">${nAnul}<small>Anulados</small></div></div>
    <div class="buscar">${icono('buscar')}<input class="campo" id="r-q" type="search" placeholder="Buscar orden, cliente, equipo, IMEI, motivo" value="${esc(filtroRegistro.q)}"></div>
    <div class="chips" id="r-ver">${[['todos', 'Todos'], ['validos', 'Válidos'], ['anulados', `Anulados (${nAnul})`]].map(([k, t]) => `<button class="chip ${filtroRegistro.ver === k ? 'on' : ''}" data-v="${k}">${t}</button>`).join('')}</div>
    <div class="dos"><label class="lbl">Desde<input class="campo" type="date" id="r-desde" value="${filtroRegistro.desde}"></label><label class="lbl">Hasta<input class="campo" type="date" id="r-hasta" value="${filtroRegistro.hasta}"></label></div>
    <div id="r-lista" class="pila"></div>`;
  const pintar = () => {
    const q = filtroRegistro.q.trim().toLowerCase();
    const d = filtroRegistro.desde ? deSoloFecha(filtroRegistro.desde) : 0;
    const h = filtroRegistro.hasta ? deSoloFecha(filtroRegistro.hasta) + 86400000 : Infinity;
    const l = todas.filter((o) => {
      if (filtroRegistro.ver === 'anulados' && o.estado !== 'anulado') return false;
      if (filtroRegistro.ver === 'validos' && o.estado === 'anulado') return false;
      if ((o.recibido_en || 0) < d || (o.recibido_en || 0) >= h) return false;
      if (!q) return true;
      return [o.numero, o.cliente?.nombre, o.cliente?.whatsapp, o.cliente?.documento, o.equipo?.marca, o.equipo?.modelo, o.equipo?.imei, o.falla, o.motivo_anulacion]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
    $('#r-lista', el).innerHTML = l.length ? l.map((o) => `<a class="tarjeta registro ${o.estado === 'anulado' ? 'anulada' : ''}" href="#/orden/${esc(o.id)}">
        <div class="t-fila"><b>${esc(o.numero)} · ${esc(o.cliente?.nombre || 'Sin nombre')}</b><span class="estado e-${esc(o.estado)}">${esc(M.ESTADOS[o.estado] || o.estado)}</span></div>
        <p>${esc([o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ') || 'Equipo sin datos')}${o.equipo?.imei ? ' · IMEI ' + esc(o.equipo.imei) : ''}</p>
        <p class="sec chico">Recibido ${esc(M.fecha(o.recibido_en))}${o.recibido_por ? ' por ' + esc(o.recibido_por) : ''}${o.falla ? ' · ' + esc(o.falla) : ''}${o.monto ? ' · ' + esc(M.pesos(o.monto)) : ''}</p>
        ${o.estado === 'anulado' ? `<p class="rojo chico">Anulado ${esc(M.fecha(o.anulado_en))}${o.anulado_por ? ' por ' + esc(o.anulado_por) : ''}: ${esc(o.motivo_anulacion || '')}</p>` : ''}
        ${o.restaurado_en && o.estado !== 'anulado' ? `<p class="sec chico">Restaurado ${esc(M.fecha(o.restaurado_en))}${o.restaurado_por ? ' por ' + esc(o.restaurado_por) : ''}</p>` : ''}
      </a>`).join('') : '<div class="vacio">No hay ingresos con ese filtro.</div>';
  };
  $('#r-q', el).addEventListener('input', (e) => { filtroRegistro.q = e.target.value; pintar(); });
  $('#r-ver', el).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; filtroRegistro.ver = b.dataset.v; $$('#r-ver .chip', el).forEach((c) => c.classList.toggle('on', c === b)); pintar(); });
  $('#r-desde', el).addEventListener('change', (e) => { filtroRegistro.desde = e.target.value; pintar(); });
  $('#r-hasta', el).addEventListener('change', (e) => { filtroRegistro.hasta = e.target.value; pintar(); });
  pintar();
}
