// Repuestos: lo que se compra o se pide para cada reparación (cuánto costó, dónde, a quién,
// si se pagó de una o quedó apartado), con su evidencia en foto, lo que falta por pagar
// y lo invertido frente a lo cobrado por día, semana, mes, trimestre y año.
import * as N from './nucleo.js';
import * as db from './db.js';
import * as M from './mensajes.js';
import { finDeMes, inicioDe, moverPeriodo, pendientesDePago, recordarPagos, resumenRepuestos, serieRepuestos, proveedores, datosProveedor, deudaProveedor, pagosAgrupados, claveProveedor } from './metricas.js';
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

/**
 * Tarjeta de lo que se le debe a un proveedor para un mismo día: si son varios repuestos,
 * se pueden pagar todos juntos con un botón (o uno por uno).
 */
export function tarjetaGrupoPago(g) {
  if (g.lista.length === 1) return tarjetaPagoRepuesto(g.lista[0]);
  const urgente = Math.ceil((g.fecha_pago - N.ahora()) / 86400000) <= 1;
  return `<div class="tarjeta rep grupo ${urgente ? 'urgente' : ''}">
    <div class="t-fila"><b>${esc(g.proveedor || 'Sin proveedor')}</b><b>${esc(M.pesos(g.total))}</b></div>
    <small class="sec">${g.lista.length} repuestos juntos${g.vendedor ? ' · ' + esc(g.vendedor) : ''}</small>
    <ul class="g-items">${g.lista.map((r) => `<li><span>${esc(r.descripcion)}${r.orden_numero ? ` · <a href="#/orden/${esc(r.orden_id)}">${esc(r.orden_numero)}</a>` : ''}</span>
      <span class="g-der">${esc(M.pesos(r.costo))}<button class="btn chico sec" data-pagar-rep="${esc(r.id)}" aria-label="Pagar solo ${esc(r.descripcion)}">Solo este</button></span></li>`).join('')}</ul>
    <div class="t-fila"><span class="${urgente ? 'rojo' : 'naranja'}">${icono('reloj', 'mini')} ${esc(textoVence(g))}</span>
    <button class="btn chico" data-pagar-grupo="${esc(g.lista.map((r) => r.id).join(','))}">Pagué todo</button></div>
  </div>`;
}

/** Marca varios apartados del mismo proveedor como pagados de una vez. */
export async function marcarPagados(ids) {
  const lista = (await Promise.all(ids.map((id) => db.obtener('repuestos', id)))).filter((r) => r && !r.pagado);
  if (!lista.length) return false;
  const total = lista.reduce((s, r) => s + (Number(r.costo) || 0), 0);
  if (!(await confirmar(`¿Ya se pagaron los ${lista.length} repuestos (${M.pesos(total)})${lista[0].proveedor ? ' a ' + lista[0].proveedor : ''}?`, 'Sí, pagué todo'))) return false;
  const ahora = N.ahora();
  for (const r of lista) {
    await N.guardar('repuestos', { ...r, pagado: true, pagado_en: ahora });
    if (r.orden_id) await N.guardar('eventos', { orden_id: r.orden_id, tipo: 'repuesto', repuesto_id: r.id, texto: `Repuesto apartado pagado: ${r.descripcion} · ${M.pesos(r.costo)} (pago junto de ${M.pesos(total)}${r.proveedor ? ' a ' + r.proveedor : ''})`, fecha: ahora, autor: N.estado.dispositivo?.nombre });
  }
  toast(`${lista.length} repuestos pagados`, 'ok');
  return true;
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
    const g = e.target.closest('[data-pagar-grupo]');
    if (g) { e.preventDefault(); if (await marcarPagados(g.dataset.pagarGrupo.split(','))) despues?.(); return; }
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
    .filter((o) => (M.ESTADOS_ABIERTOS.includes(o.estado) || M.esListo(o.estado)) || o.id === repuesto?.orden_id)
    .sort((a, b) => b.recibido_en - a.recibido_en);
  const r = repuesto || { modalidad: 'contado', fecha: N.ahora(), comprado: true, orden_id: orden?.id || '' };
  const unicos = (k) => [...new Set(todos.map((x) => x[k]).filter(Boolean))].slice(0, 30);
  const provs = proveedores(todos);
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
        ${provs.length ? `<div class="chips" id="provs" aria-label="Proveedores de siempre">${provs.slice(0, 8).map((p) => `<button type="button" class="chip ${claveProveedor(p.nombre) === claveProveedor(r.proveedor) ? 'on' : ''}" data-prov="${esc(p.nombre)}">${esc(p.nombre)}</button>`).join('')}</div>` : ''}
        <small class="sec" id="prov-ok" hidden></small>
        <label class="lbl">A quién se lo compró<input class="campo" name="vendedor" list="dl-vend" value="${esc(r.vendedor)}" placeholder="Nombre y teléfono"></label>
        <datalist id="dl-prov">${provs.map((p) => p.nombre).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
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
        <div class="deuda" id="deuda" hidden></div>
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
    const elegir = (cont, c) => $$('.chip', cont).forEach((x) => x.classList.toggle('on', x === c));
    // Juntar el pago con lo que ya se le debe al proveedor, o dejarlo para otro día.
    let junto = repuesto ? null : undefined;   // undefined = aún no decide (se propone juntar)
    const pintarDeuda = () => {
      const d = deudaProveedor(todos, f.proveedor.value, repuesto?.id);
      const caja = $('#deuda', el);
      const apartado = grupo('modalidad') === 'apartado';
      if (!d) { caja.hidden = true; caja.innerHTML = ''; $('#lbl-pago', el).hidden = !apartado; return; }
      if (junto === undefined) junto = d.fechas[0].fecha_pago;
      const nombre = f.proveedor.value.trim();
      caja.hidden = false;
      caja.innerHTML = `<p>${icono('reloj', 'mini')} Ya le debes <b>${esc(M.pesos(d.total))}</b> a <b>${esc(nombre)}</b> (${d.n} ${d.n === 1 ? 'repuesto apartado' : 'repuestos apartados'}).</p>
        ${apartado ? `<p class="sec chico">¿Lo pagas el mismo día que lo otro o en otra fecha?</p>
        <div class="chips envolver" id="junto">${d.fechas.map((x) => `<button type="button" class="chip ${junto && Math.abs(junto - x.fecha_pago) < 86400000 ? 'on' : ''}" data-junto="${x.fecha_pago}">Juntar: pagar todo el ${esc(M.fecha(x.fecha_pago, false))}</button>`).join('')}
          <button type="button" class="chip ${junto ? '' : 'on'}" data-junto="0">Separar: otro día de pago</button></div>` : ''}`;
      $('#lbl-pago', el).hidden = !apartado || !!junto;
      if (apartado && junto) f.fecha_pago.value = soloFecha(junto);
    };
    let autoVendedor = false;
    const usarProveedor = () => {
      const p = datosProveedor(todos, f.proveedor.value);
      $$('#provs .chip', el).forEach((x) => x.classList.toggle('on', !!p && claveProveedor(x.dataset.prov) === claveProveedor(p.nombre)));
      const aviso = $('#prov-ok', el);
      if (p && !repuesto) {
        if (p.vendedor && (!f.vendedor.value.trim() || autoVendedor)) { f.vendedor.value = p.vendedor; autoVendedor = true; }
        const c = $(`[data-g="modalidad"] [data-v="${p.modalidad === 'apartado' ? 'apartado' : 'contado'}"]`, el);
        if (c) elegir(c.parentElement, c);
        aviso.textContent = `Proveedor de siempre: se llenaron sus datos (${p.veces} ${p.veces === 1 ? 'compra' : 'compras'} antes). Puedes cambiarlos.`;
        aviso.hidden = false;
      } else aviso.hidden = true;
      junto = repuesto ? null : undefined;
      pintarDeuda();
    };
    f.proveedor.addEventListener('change', usarProveedor);
    f.proveedor.addEventListener('input', () => { if (datosProveedor(todos, f.proveedor.value)) usarProveedor(); else { $('#prov-ok', el).hidden = true; pintarDeuda(); } });
    f.vendedor.addEventListener('input', () => { autoVendedor = false; });
    el.addEventListener('click', (e) => {
      const pv = e.target.closest('[data-prov]');
      if (pv) { f.proveedor.value = pv.dataset.prov; return usarProveedor(); }
      const j = e.target.closest('[data-junto]');
      if (j) { junto = Number(j.dataset.junto) || null; elegir(j.parentElement, j); return pintarDeuda(); }
      const c = e.target.closest('[data-g] .chip');
      if (!c) return;
      elegir(c.parentElement, c);
      $('#lbl-pago', el).hidden = grupo('modalidad') !== 'apartado';
      $('#lbl-fecha', el).textContent = grupo('comprado') === '0' ? 'Qué día lo pidió' : 'Qué día lo compró';
      pintarDeuda();
    });
    if (r.proveedor) pintarDeuda();
    f.costo.addEventListener('blur', () => { if (f.costo.value) f.costo.value = M.pesos(numero(f.costo.value)); });
    f.fecha.addEventListener('change', () => { if (!repuesto && !junto) f.fecha_pago.value = soloFecha(finDeMes(deSoloFecha(f.fecha.value) || N.ahora())); });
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
        const pago = modalidad === 'apartado' ? `apartado, pagar antes del ${M.fecha(datos.fecha_pago, false)}${junto && deudaProveedor(todos, datos.proveedor) ? ' (junto con lo que ya se le debe)' : ''}` : 'pagado de una';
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
  return `<ul class="reps">${lista.map((r) => `<li class="rep-item ${r.no_sirvio ? 'no-sirvio' : ''}" data-rep="${esc(r.id)}">
      <div class="t-fila"><b>${esc(r.descripcion)}</b><b class="${r.no_sirvio === 'devuelto' ? 'tachado' : ''}">${esc(M.pesos(r.costo))}</b></div>
      <small class="sec">${esc(M.fecha(r.fecha, false))} · ${r.comprado === false ? 'Pedido' : 'Comprado'}${r.proveedor ? ' en ' + esc(r.proveedor) : ''}${r.vendedor ? ' · a ' + esc(r.vendedor) : ''}</small>
      <small>${r.no_sirvio === 'devuelto' ? `<span class="sec">${r.modalidad === 'apartado' && !r.pagado ? 'Apartado · no se paga' : r.modalidad === 'apartado' ? 'Apartado · pagado' : 'Pagado de una'}</span>` : r.modalidad === 'apartado' ? (r.pagado ? `<span class="verde">Apartado · pagado ${esc(M.fecha(r.pagado_en, false))}</span>` : `<span class="naranja">Apartado · ${esc(textoVence(r))}</span>`) : '<span class="sec">Pagado de una</span>'}
        ${conOrden && r.orden_numero ? ` · Orden <a href="#/orden/${esc(r.orden_id)}">${esc(r.orden_numero)}</a>` : ''}${r.registrado_por ? ` · ${esc(r.registrado_por)}` : ''}</small>
      ${r.no_sirvio ? `<small class="${r.no_sirvio === 'devuelto' ? 'sec' : 'rojo'}">${r.no_sirvio === 'devuelto' ? '↩ No sirvió · se devolvió al proveedor (no cuenta como gasto)' : '✕ No sirvió · se perdió (cuenta como gasto)'}</small>` : ''}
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
      ${pend.length ? `<p class="sec chico">Repuestos apartados: ${esc(M.pesos(totalPend))} en total.</p>${pagosAgrupados(pend).map(tarjetaGrupoPago).join('')}` : '<div class="vacio chico">No debes ningún repuesto.</div>'}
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
