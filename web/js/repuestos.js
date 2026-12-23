// Repuestos: lo que se compra o se pide para cada reparación (cuánto costó, dónde, a quién,
// si se pagó de una o quedó apartado), con su evidencia en foto, lo que falta por pagar
// y lo invertido frente a lo cobrado por día, semana, mes, trimestre y año.
import * as N from './nucleo.js';
import * as db from './db.js';
import * as M from './mensajes.js';
import { finDeMes, inicioDe, moverPeriodo, pendientesDePago, recordarPagos, resumenRepuestos, serieRepuestos } from './metricas.js';
import { $, $$, esc, toast, hoja, confirmar, comprimir, tiempoRelativo, numero, icono } from './ui.js';
import { titulo } from './app.js';

export { recordarPagos };

const PERIODOS = [['dia', 'Día', 14], ['semana', 'Semana', 8], ['mes', 'Mes', 12], ['trimestre', 'Trimestre', 4], ['anio', 'Año', 3]];
let periodoActual = 'mes';

const soloFecha = (ms) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const deSoloFecha = (v, hora = 12) => { if (!v) return null; const [a, m, d] = v.split('-').map(Number); return new Date(a, m - 1, d, hora).getTime(); };

/** Texto corto de cuándo hay que pagar un apartado. */
export function textoVence(r, ahora = N.ahora()) {
  const dias = Math.ceil(((r.fecha_pago || finDeMes(r.fecha)) - ahora) / 86400000);
  if (dias < 0) return `Venció hace ${-dias} ${-dias === 1 ? 'día' : 'días'}`;
  if (dias === 0) return 'Se paga hoy';
  if (dias === 1) return 'Se paga mañana';
  return `Pagar antes del ${M.fecha(r.fecha_pago, false)}`;
}

/** Tarjeta de un repuesto apartado que falta pagar (en Avisos, Inicio y Repuestos). */
export function tarjetaPagoRepuesto(r) {
  const urgente = Math.ceil(((r.fecha_pago || 0) - N.ahora()) / 86400000) <= 1;
  return `<div class="tarjeta rep ${urgente ? 'urgente' : ''}">
    <div class="t-fila"><b>${esc(r.descripcion)}</b><b>${esc(M.pesos(r.costo))}</b></div>
    <small class="sec">${esc([r.proveedor, r.vendedor].filter(Boolean).join(' · ') || 'Sin proveedor')}${r.orden_numero ? ` · Orden <a href="#/orden/${esc(r.orden_id)}">${esc(r.orden_numero)}</a>` : ''}</small>
    <div class="t-fila"><span class="${urgente ? 'rojo' : 'naranja'}">${icono('reloj', 'mini')} ${esc(textoVence(r))}</span>
    <button class="btn chico" data-pagar-rep="${esc(r.id)}">Ya lo pagué</button></div>
  </div>`;
}

/** Marca un apartado como pagado y lo deja en el historial de la orden. */
export async function marcarPagado(id) {
  const r = await db.obtener('repuestos', id);
  if (!r || r.pagado) return false;
  if (!(await confirmar(`¿Ya se pagó ${M.pesos(r.costo)} de “${r.descripcion}”${r.vendedor ? ' a ' + r.vendedor : ''}?`, 'Sí, ya se pagó'))) return false;
  const ahora = N.ahora();
  await N.guardar('repuestos', { ...r, pagado: true, pagado_en: ahora });
  if (r.orden_id) await N.guardar('eventos', { orden_id: r.orden_id, tipo: 'repuesto', repuesto_id: r.id, texto: `Repuesto apartado pagado: ${r.descripcion} · ${M.pesos(r.costo)}`, fecha: ahora, autor: N.estado.dispositivo?.nombre });
  toast('Pago del repuesto registrado', 'ok');
  return true;
}

/** Escucha los botones “Ya lo pagué” dentro de `raiz`. */
export function activarPagos(raiz, despues) {
  raiz.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pagar-rep]');
    if (!b) return;
    e.preventDefault();
    if (await marcarPagado(b.dataset.pagarRep)) despues?.();
  });
}

// ====================== FORMULARIO ======================
/**
 * Hoja para registrar (o corregir) un repuesto. Lo puede llenar el técnico que salió a comprarlo:
 * con Tailscale llega al taller apenas tenga señal, con la foto de la factura o del repuesto.
 */
export async function formRepuesto({ orden = null, repuesto = null } = {}) {
  const todos = await N.lista('repuestos');
  const ordenes = orden ? [orden] : (await N.lista('ordenes'))
    .filter((o) => (M.ESTADOS_ABIERTOS.includes(o.estado) || o.estado === 'listo') || o.id === repuesto?.orden_id)
    .sort((a, b) => b.recibido_en - a.recibido_en);
  const r = repuesto || { modalidad: 'contado', fecha: N.ahora(), comprado: true, orden_id: orden?.id || '' };
  const unicos = (k) => [...new Set(todos.map((x) => x[k]).filter(Boolean))].slice(0, 30);
  const eq = (o) => [o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' ');
  return new Promise((ok) => {
    let listo = false;
    const fotos = [];
    const { el, cerrar } = hoja(`
      <h3>${icono('repuestos')} ${repuesto ? 'Corregir repuesto' : 'Registrar repuesto'}</h3>
      <form class="pila" id="f-rep" novalidate autocomplete="off">
        <label class="lbl">Para qué orden${orden ? `<input class="campo" value="${esc(orden.numero)} · ${esc(orden.cliente?.nombre)} · ${esc(eq(orden))}" disabled>`
          : `<select class="campo" name="orden_id"><option value="">Sin orden (para tener en el taller)</option>${ordenes.map((o) => `<option value="${esc(o.id)}" ${o.id === r.orden_id ? 'selected' : ''}>${esc(o.numero)} · ${esc(o.cliente?.nombre)} · ${esc(eq(o))}</option>`).join('')}</select>`}</label>
        <label class="lbl">Qué repuesto *<input class="campo" name="descripcion" value="${esc(r.descripcion)}" placeholder="Ej. Pantalla A52 OLED" required></label>
        <label class="lbl">Cuánto costó *<input class="campo" name="costo" inputmode="numeric" value="${r.costo ? esc(M.pesos(r.costo)) : ''}" placeholder="$0" required></label>
        <label class="lbl">Dónde lo compró<input class="campo" name="proveedor" list="dl-prov" value="${esc(r.proveedor)}" placeholder="Ej. C. C. Monterrey, local 204"></label>
        <label class="lbl">A quién se lo compró<input class="campo" name="vendedor" list="dl-vend" value="${esc(r.vendedor)}" placeholder="Nombre y teléfono"></label>
        <datalist id="dl-prov">${unicos('proveedor').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
        <datalist id="dl-vend">${unicos('vendedor').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
        <div class="chips envolver" data-g="comprado">
          <button type="button" class="chip ${r.comprado !== false ? 'on' : ''}" data-v="1">Ya lo compré</button>
          <button type="button" class="chip ${r.comprado === false ? 'on' : ''}" data-v="0">Lo pedí (llega después)</button>
        </div>
        <label class="lbl"><span id="lbl-fecha">${r.comprado === false ? 'Qué día lo pidió' : 'Qué día lo compró'}</span><input class="campo" type="date" name="fecha" value="${soloFecha(r.fecha)}"></label>
        <h3>Cómo se pagó</h3>
        <div class="chips envolver" data-g="modalidad">
          <button type="button" class="chip ${r.modalidad !== 'apartado' ? 'on' : ''}" data-v="contado">De una (pagado)</button>
          <button type="button" class="chip ${r.modalidad === 'apartado' ? 'on' : ''}" data-v="apartado">Apartado (pago después)</button>
        </div>
        <label class="lbl" id="lbl-pago" ${r.modalidad === 'apartado' ? '' : 'hidden'}>Cuándo hay que pagarlo
          <input class="campo" type="date" name="fecha_pago" value="${soloFecha(r.fecha_pago || finDeMes(r.fecha || N.ahora()))}">
          <small class="sec">Por defecto, el último día del mes. Te recuerda un día antes.</small></label>
        <label class="lbl">Notas (opcional)<input class="campo" name="notas" value="${esc(r.notas)}"></label>
        <label class="btn sec">${icono('camara')} Foto de evidencia (factura o repuesto)<input type="file" accept="image/*" multiple hidden id="rep-fotos"></label>
        <div class="fotos" id="rep-prev"></div>
        <button class="btn">${repuesto ? 'Guardar cambios' : 'Guardar repuesto'}</button>
      </form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const f = $('#f-rep', el);
    const grupo = (g) => $(`[data-g="${g}"] .chip.on`, el)?.dataset.v;
    el.addEventListener('click', (e) => {
      const c = e.target.closest('[data-g] .chip');
      if (!c) return;
      $$('.chip', c.parentElement).forEach((x) => x.classList.toggle('on', x === c));
      $('#lbl-pago', el).hidden = grupo('modalidad') !== 'apartado';
      $('#lbl-fecha', el).textContent = grupo('comprado') === '0' ? 'Qué día lo pidió' : 'Qué día lo compró';
    });
    f.costo.addEventListener('blur', () => { if (f.costo.value) f.costo.value = M.pesos(numero(f.costo.value)); });
    f.fecha.addEventListener('change', () => { if (!repuesto) f.fecha_pago.value = soloFecha(finDeMes(deSoloFecha(f.fecha.value) || N.ahora())); });
    $('#rep-fotos', el).addEventListener('change', async (e) => {
      for (const a of e.target.files) {
        const b = await comprimir(a);
        fotos.push(b);
        $('#rep-prev', el).insertAdjacentHTML('beforeend', `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""></div>`);
      }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!f.descripcion.value.trim()) return toast('Escribe qué repuesto es', 'error');
      if (!f.costo.value.trim()) return toast('Escribe cuánto costó', 'error');
      const modalidad = grupo('modalidad') || 'contado';
      const ordenId = orden ? orden.id : f.orden_id.value;
      const o = ordenId ? (orden || ordenes.find((x) => x.id === ordenId)) : null;
      const ahora = N.ahora();
      const datos = {
        ...(repuesto || {}),
        orden_id: ordenId || '', orden_numero: o?.numero || '',
        descripcion: f.descripcion.value.trim(), costo: numero(f.costo.value),
        proveedor: f.proveedor.value.trim(), vendedor: f.vendedor.value.trim(), notas: f.notas.value.trim(),
        comprado: grupo('comprado') !== '0',
        fecha: deSoloFecha(f.fecha.value) || ahora,
        modalidad,
        fecha_pago: modalidad === 'apartado' ? deSoloFecha(f.fecha_pago.value, 18) || finDeMes(ahora) : null,
        pagado: modalidad === 'apartado' ? !!repuesto?.pagado : true,
        pagado_en: modalidad === 'apartado' ? (repuesto?.pagado_en || null) : (repuesto?.pagado_en || deSoloFecha(f.fecha.value) || ahora),
        registrado_por: repuesto?.registrado_por || N.estado.dispositivo?.nombre || '',
      };
      if (!repuesto) datos.id = N.id();
      listo = true;
      const g = await N.guardar('repuestos', datos);
      for (const b of fotos) await N.guardarImagen(b, { tabla: 'repuestos', id: g.id }, 'evidencia');
      if (ordenId && !repuesto) {
        const pago = modalidad === 'apartado' ? `apartado, pagar antes del ${M.fecha(datos.fecha_pago, false)}` : 'pagado de una';
        await N.guardar('eventos', {
          orden_id: ordenId, tipo: 'repuesto', repuesto_id: g.id, fecha: ahora, autor: N.estado.dispositivo?.nombre,
          texto: `Repuesto ${datos.comprado ? 'comprado' : 'pedido'}: ${datos.descripcion} · ${M.pesos(datos.costo)}${datos.proveedor ? ' en ' + datos.proveedor : ''}${datos.vendedor ? ' (' + datos.vendedor + ')' : ''} · ${pago}${fotos.length ? ` · ${fotos.length} foto${fotos.length > 1 ? 's' : ''}` : ''}`,
        });
      }
      toast(repuesto ? 'Repuesto actualizado' : 'Repuesto guardado', 'ok');
      cerrar();
      ok(g);
    });
  });
}

/** Lista de repuestos con su evidencia (en la orden y en el menú Repuestos). */
export function listaRepuestos(lista, { conOrden = true } = {}) {
  if (!lista.length) return '<p class="sec">Sin repuestos registrados.</p>';
  return `<ul class="reps">${lista.map((r) => `<li class="rep-item" data-rep="${esc(r.id)}">
      <div class="t-fila"><b>${esc(r.descripcion)}</b><b>${esc(M.pesos(r.costo))}</b></div>
      <small class="sec">${esc(M.fecha(r.fecha, false))} · ${r.comprado === false ? 'Pedido' : 'Comprado'}${r.proveedor ? ' en ' + esc(r.proveedor) : ''}${r.vendedor ? ' · a ' + esc(r.vendedor) : ''}</small>
      <small>${r.modalidad === 'apartado' ? (r.pagado ? `<span class="verde">Apartado · pagado ${esc(M.fecha(r.pagado_en, false))}</span>` : `<span class="naranja">Apartado · ${esc(textoVence(r))}</span>`) : '<span class="sec">Pagado de una</span>'}
        ${conOrden && r.orden_numero ? ` · Orden <a href="#/orden/${esc(r.orden_id)}">${esc(r.orden_numero)}</a>` : ''}${r.registrado_por ? ` · ${esc(r.registrado_por)}` : ''}</small>
      ${r.notas ? `<small class="sec">${esc(r.notas)}</small>` : ''}
      <div class="fotos mini-fotos" data-fotos-de="${esc(r.id)}"></div>
    </li>`).join('')}</ul>`;
}

/** Carga las fotos de evidencia y activa tocar un repuesto para corregirlo o pagarlo. */
export function activarLista(raiz, despues) {
  for (const div of $$('[data-fotos-de]', raiz)) {
    N.fotosDe(div.dataset.fotosDe).then((fs) => {
      for (const f of fs) {
        N.imagen(f.id).then((b) => {
          if (!b) return;
          const url = URL.createObjectURL(b);
          const d = document.createElement('div');
          d.className = 'foto';
          d.innerHTML = `<img src="${url}" alt="Evidencia">`;
          d.onclick = (e) => { e.stopPropagation(); hoja(`<img class="foto-grande" src="${url}" alt=""><button class="btn sec" data-cerrar>Cerrar</button>`); };
          div.appendChild(d);
        });
      }
    });
  }
  raiz.addEventListener('click', async (e) => {
    if (e.target.closest('a, [data-pagar-rep], .foto')) return;
    const li = e.target.closest('[data-rep]');
    if (!li) return;
    const r = await db.obtener('repuestos', li.dataset.rep);
    if (!r) return;
    const { el, cerrar } = hoja(`<h3>${esc(r.descripcion)} · ${esc(M.pesos(r.costo))}</h3>
      <div class="pila">
        ${r.modalidad === 'apartado' && !r.pagado ? `<button class="btn" data-a="pagar">Ya lo pagué</button>` : ''}
        <button class="btn sec" data-a="editar">${icono('editar')} Corregir datos o agregar fotos</button>
        ${r.orden_id ? `<a class="btn sec" href="#/orden/${esc(r.orden_id)}">Ver la orden ${esc(r.orden_numero)}</a>` : ''}
        <button class="btn sec rojo" data-a="borrar">Borrar este repuesto</button>
      </div>`);
    el.addEventListener('click', async (ev) => {
      const a = ev.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      cerrar();
      if (a === 'pagar' && (await marcarPagado(r.id))) despues?.();
      if (a === 'editar') {
        const orden = r.orden_id ? await db.obtener('ordenes', r.orden_id) : null;
        if (await formRepuesto({ repuesto: r, orden: orden && !orden.borrado ? orden : null })) despues?.();
      }
      if (a === 'borrar' && (await confirmar(`¿Borrar “${r.descripcion}”? Se quita de lo invertido en todos los celulares.`, 'Borrar'))) {
        await N.borrar('repuestos', r);
        if (r.orden_id) await N.guardar('eventos', { orden_id: r.orden_id, tipo: 'repuesto', repuesto_id: r.id, texto: `Repuesto borrado: ${r.descripcion} · ${M.pesos(r.costo)}`, fecha: N.ahora(), autor: N.estado.dispositivo?.nombre });
        toast('Repuesto borrado', 'ok');
        despues?.();
      }
    });
  });
}

// ====================== MENÚ REPUESTOS ======================
function grafica(serie) {
  const max = Math.max(1, ...serie.flatMap((s) => [s.invertido, s.cobrado]));
  const corto = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n));
  return `<div class="grafica" role="img" aria-label="Invertido y cobrado por periodo">
    ${serie.map((s) => `<div class="g-col" title="${esc(s.etiqueta)}: invertido ${esc(M.pesos(s.invertido))}, cobrado ${esc(M.pesos(s.cobrado))}">
      <div class="g-barras">
        <div class="g-b inv" style="height:${Math.round((s.invertido / max) * 100)}%"></div>
        <div class="g-b cob" style="height:${Math.round((s.cobrado / max) * 100)}%"></div>
      </div>
      <small class="g-pct ${s.porcentaje != null && s.porcentaje < 0 ? 'rojo' : ''}">${s.porcentaje == null ? '·' : s.porcentaje + '%'}</small>
      <small>${esc(s.etiqueta)}</small>
    </div>`).join('')}
  </div>
  <div class="g-leyenda"><span><i class="inv"></i>Invertido en repuestos</span><span><i class="cob"></i>Cobrado a clientes</span><span>% = ganancia</span></div>
  <p class="sec chico">Máximo de la gráfica: ${esc(corto(max))}</p>`;
}

export async function vistaRepuestos(el) {
  titulo('Repuestos');
  const pintar = async () => {
    const [repuestos, eventos, ordenes] = await Promise.all([N.lista('repuestos'), N.lista('eventos'), N.lista('ordenes')]);
    const datos = { repuestos, eventos, ordenes };
    const ahora = N.ahora();
    const [, nombre, n] = PERIODOS.find((p) => p[0] === periodoActual);
    const desde = inicioDe(periodoActual, ahora);
    const r = resumenRepuestos(datos, desde, moverPeriodo(periodoActual, desde, 1));
    const pend = pendientesDePago(repuestos, ahora);
    const totalPend = pend.reduce((s, x) => s + (Number(x.costo) || 0), 0);
    const maxP = Math.max(1, ...r.porProveedor.map((p) => p.n));
    const etiqueta = { dia: 'Hoy', semana: 'Esta semana', mes: 'Este mes', trimestre: 'Este trimestre', anio: 'Este año' }[periodoActual];
    el.innerHTML = `
      <button class="btn" id="b-nuevo-rep">+ Registrar repuesto</button>
      <h2 class="seccion">Pendientes por pagar <span class="cuenta">${pend.length}</span></h2>
      ${pend.length ? `<p class="sec chico">Repuestos apartados: ${esc(M.pesos(totalPend))} en total.</p>${pend.map(tarjetaPagoRepuesto).join('')}` : '<div class="vacio chico">No debes ningún repuesto.</div>'}
      <div class="chips" id="per">${PERIODOS.map(([k, t]) => `<button class="chip ${k === periodoActual ? 'on' : ''}" data-p="${k}">${t}</button>`).join('')}</div>
      <div class="stats">
        <div class="stat">${esc(M.pesos(r.invertido))}<small>Invertido</small></div>
        <div class="stat">${esc(M.pesos(r.cobrado))}<small>Cobrado</small></div>
        <div class="stat ${r.ganancia < 0 ? 'alerta' : ''}">${r.porcentaje == null ? '—' : r.porcentaje + '%'}<small>Ganancia ${esc(M.pesos(r.ganancia))}</small></div>
      </div>
      <div class="tarjeta-plana">
        <h3>${esc(etiqueta)} y antes (por ${esc(nombre.toLowerCase())})</h3>
        ${grafica(serieRepuestos(datos, periodoActual, n, ahora))}
      </div>
      <div class="tarjeta-plana">
        <h3>${esc(etiqueta)}</h3>
        <dl class="datos">
          <dt>Pagado de una</dt><dd>${esc(M.pesos(r.contado))}</dd>
          <dt>Apartado</dt><dd>${esc(M.pesos(r.apartado))}</dd>
          <dt>Ganancia (cobrado − invertido)</dt><dd class="${r.ganancia < 0 ? 'rojo' : 'naranja'}">${esc(M.pesos(r.ganancia))}</dd>
        </dl>
        ${r.porProveedor.length ? `<h3>Dónde se compró</h3><ul class="barras">${r.porProveedor.map((p) => `<li><div class="b-fila"><span>${esc(p.nombre)}</span><b>${esc(M.pesos(p.n))}</b></div><div class="b-pista"><div class="b-barra" style="width:${Math.max(4, Math.round((p.n / maxP) * 100))}%"></div></div></li>`).join('')}</ul>` : ''}
      </div>
      <div class="tarjeta-plana" id="lista-rep">
        <h3>Compras ${esc(etiqueta.toLowerCase())} <span class="cuenta">${r.lista.length}</span></h3>
        ${listaRepuestos(r.lista)}
      </div>`;
    activarLista($('#lista-rep', el), pintar);
  };
  el.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-p]');
    if (p) { periodoActual = p.dataset.p; return pintar(); }
    if (e.target.closest('#b-nuevo-rep')) { if (await formRepuesto()) pintar(); }
  });
  activarPagos(el, pintar);
  await pintar();
}
