// Celulares vendidos.
import * as N from './nucleo.js';
import * as db from './db.js';
import * as M from './mensajes.js';
import { numeroOrden } from './sync-core.js';
import { $, $$, esc, toast, hoja, confirmar, comprimir, numero, icono, tiempoRelativo } from './ui.js';
import { titulo } from './app.js';
import { abrirMensajeria } from './ordenes.js';
import { pestanasVentas } from './catalogo.js';
import * as C from './catalogo-datos.js';

export async function vistaVentas(el) {
  titulo('Ventas');
  const ventas = (await N.lista('ventas')).sort((a, b) => b.fecha - a.fecha);
  const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
  const delMes = ventas.filter((v) => v.fecha >= mes.getTime());
  const total = delMes.reduce((s, v) => s + (Number(v.precio) || 0), 0);
  const conCosto = delMes.filter((v) => v.costo != null && v.costo !== '');
  const ganancia = conCosto.reduce((s, v) => s + (Number(v.precio) || 0) - Number(v.costo), 0);
  el.innerHTML = `${pestanasVentas('vendidos')}
    <div class="stats">
      <div class="stat">${delMes.length}<small>Este mes</small></div>
      <div class="stat">${M.pesos(total)}<small>Vendido</small></div>
      <div class="stat">${conCosto.length ? M.pesos(ganancia) : '—'}<small>Ganancia</small></div>
    </div>
    <a class="btn sec" href="#/venta/nueva">+ Registrar venta (celular que no está en el catálogo)</a>
    <div class="lista">${ventas.map((v) => `<a class="tarjeta" href="#/venta/${esc(v.id)}">
      <div class="t-fila"><span class="num">${esc(v.numero)}</span><span>${M.pesos(v.precio)}</span></div>
      <div class="t-titulo">${esc([v.marca, v.modelo, v.capacidad].filter(Boolean).join(' '))}</div>
      <div class="t-sub">${esc(v.comprador?.nombre || 'Sin comprador')} · ${esc(tiempoRelativo(v.fecha))}${v.vendido_por ? ' · ' + esc(v.vendido_por) : ''}</div>
      ${v._sucio ? '<span class="punto-pend"></span>' : ''}</a>`).join('') || '<div class="vacio">Aún no hay ventas registradas.</div>'}</div>`;
}

export async function vistaVentaForm(el, id) {
  const cfg = await N.config();
  const previa = id ? await db.obtener('ventas', id) : null;
  titulo(previa ? `Editar ${previa.numero}` : 'Nueva venta', true);
  // vender un celular del catálogo: la venta toma su ficha, precio, costo y garantía (3 meses)
  const equipoId = !previa && new URLSearchParams(location.hash.split('?')[1] || '').get('equipo');
  const equipo = equipoId ? await db.obtener('catalogo', equipoId) : null;
  if (equipo?.estado === 'vendido') { toast('Este celular ya se vendió', 'error'); location.replace('#/catalogo/' + equipo.id); return; }
  if (equipo) {
    const falta = C.faltaParaVender(equipo, (await N.fotosDe(equipo.id)).filter((x) => x.tipo !== 'factura_compra').length);
    if (falta.length) { toast(C.textoFalta(falta), 'error'); location.replace(`#/catalogo/${equipo.id}/editar`); return; }
  }
  const condiciones = 'Garantía por defectos de funcionamiento. No cubre golpes, pantalla rota, humedad, equipos abiertos por terceros ni bloqueos por cuentas del comprador.';
  const v = previa || (equipo ? { comprador: {}, garantia_condiciones: condiciones, ...C.aVenta(equipo) }
    : { comprador: {}, garantia_dias: C.GARANTIA_DIAS, garantia_condiciones: condiciones, estado_equipo: 'Usado, buen estado' });
  const blobs = [];
  const c = (k, t, val, extra = '') => `<label class="lbl">${t}<input class="campo" name="${k}" value="${esc(val ?? '')}" ${extra}></label>`;
  el.innerHTML = `<form id="f-v" class="pila" autocomplete="off">
    ${equipo ? `<a class="cat-item horizontal" href="#/catalogo/${esc(equipo.id)}"><div class="cat-foto" data-portada="${esc(equipo.id)}" data-principal="${esc(equipo.foto_principal || '')}">${icono('ventas')}</div>
      <div class="cat-info"><small class="sec">Del catálogo · ${esc(equipo.numero || '')}</small><b class="cat-titulo">${esc(C.tituloEquipo(equipo))}</b><small class="sec">${esc(C.subtituloEquipo(equipo))}</small></div></a>` : ''}
    <h2>Equipo</h2>
    <div class="dos">${c('marca', 'Marca', v.marca)}${c('modelo', 'Modelo *', v.modelo, 'required')}</div>
    <div class="dos">${c('color', 'Color', v.color)}${c('capacidad', 'Capacidad', v.capacidad, 'placeholder="128 GB"')}</div>
    ${c('imei', 'IMEI', v.imei, 'inputmode="numeric"')}
    ${c('estado_equipo', 'Estado del equipo', v.estado_equipo)}
    <div class="dos">${c('precio', 'Precio de venta *', v.precio || '', 'inputmode="numeric" required')}${c('costo', 'Costo (opcional)', v.costo ?? '', 'inputmode="numeric"')}</div>
    <span class="sec chico">Forma de pago</span>
    <div class="chips envolver" id="v-metodo">${[...M.METODOS_PAGO, 'Otra'].map((m) => `<button type="button" class="chip ${(v.metodo_pago || 'Efectivo') === m || (m === 'Otra' && v.metodo_pago && !M.METODOS_PAGO.includes(v.metodo_pago)) ? 'on' : ''}" data-v="${m}">${m}</button>`).join('')}</div>
    <input class="campo" name="metodo_otro" placeholder="¿Cuál? Ej. Daviplata, tarjeta" value="${esc(v.metodo_pago && !M.METODOS_PAGO.includes(v.metodo_pago) ? v.metodo_pago : '')}" ${v.metodo_pago && !M.METODOS_PAGO.includes(v.metodo_pago) ? '' : 'hidden'}>
    <h2>Garantía</h2>
    ${c('garantia_dias', 'Días de garantía', v.garantia_dias, 'inputmode="numeric"')}
    <label class="lbl">Condiciones<textarea class="campo" name="garantia_condiciones" rows="3">${esc(v.garantia_condiciones)}</textarea></label>
    <h2>Comprador</h2>
    <p class="sec chico">Todo opcional.</p>
    ${c('cp_nombre', 'Nombre', v.comprador?.nombre, 'autocapitalize="words"')}
    <div class="dos">${c('cp_whatsapp', 'WhatsApp', v.comprador?.whatsapp, 'type="tel" inputmode="tel"')}${c('cp_documento', 'Cédula', v.comprador?.documento, 'inputmode="numeric"')}</div>
    ${c('cp_correo', 'Correo', v.comprador?.correo, 'type="email" inputmode="email"')}
    <label class="lbl">Notas<textarea class="campo" name="notas" rows="2">${esc(v.notas)}</textarea></label>
    <h2>Fotos de cómo se entrega</h2>
    <div class="fotos" id="v-fotos"></div>
    <label class="btn sec">${icono('camara')} Tomar o elegir fotos<input type="file" accept="image/*" multiple hidden id="in-v"></label>
    <div class="barra-accion"><button type="button" class="btn sec" id="v-cancelar">Cancelar</button><button class="btn">Guardar venta</button></div>
  </form>`;
  if (equipo) {
    const div = $('[data-portada]', el);
    N.fotosDe(equipo.id).then(async (fs) => { const fo = fs.find((x) => x.id === equipo.foto_principal) || fs[0]; const b = fo && (await N.imagen(fo.id)); if (b) div.style.backgroundImage = `url("${URL.createObjectURL(b)}")`; });
  }
  $('#in-v', el).addEventListener('change', async (e) => {
    for (const a of e.target.files) blobs.push(await comprimir(a));
    e.target.value = '';
    $('#v-fotos', el).innerHTML = blobs.map((b) => `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""></div>`).join('');
  });
  $('#v-cancelar', el).addEventListener('click', () => history.back());
  $('#v-metodo', el).addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    $$('#v-metodo .chip', el).forEach((x) => x.classList.toggle('on', x === b));
    el.querySelector('[name=metodo_otro]').hidden = b.dataset.v !== 'Otra';
  });
  $('#f-v', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (!f.modelo.trim()) return toast('Escribe el modelo', 'error');
    if (!numero(f.precio)) return toast('Escribe el precio', 'error');
    const datos = {
      ...(previa || {}),
      ...(equipo ? { catalogo_id: v.catalogo_id, catalogo_numero: v.catalogo_numero, ficha: v.ficha, tipo_equipo: v.tipo_equipo, proveedor: v.proveedor, costo_compra: v.costo_compra, costo_repuestos: v.costo_repuestos } : {}),
      marca: f.marca.trim(), modelo: f.modelo.trim(), color: f.color.trim(), capacidad: f.capacidad.trim(), imei: f.imei.trim(),
      estado_equipo: f.estado_equipo.trim(), precio: numero(f.precio), costo: f.costo ? numero(f.costo) : null,
      garantia_dias: numero(f.garantia_dias), garantia_condiciones: f.garantia_condiciones.trim(),
      comprador: { nombre: f.cp_nombre.trim(), whatsapp: f.cp_whatsapp.trim(), correo: f.cp_correo.trim(), documento: f.cp_documento.trim() },
      notas: f.notas.trim(),
      metodo_pago: (() => { const m = $('#v-metodo .chip.on', el)?.dataset.v || 'Efectivo'; return m === 'Otra' ? (f.metodo_otro.trim() || 'Otra') : m; })(),
    };
    if (!previa) {
      const n = await N.siguienteNumero('venta');
      Object.assign(datos, { id: N.id(), numero: numeroOrden(N.estado.dispositivo.letra, n, 'V'), fecha: N.ahora(), vendido_por: N.estado.dispositivo.nombre });
    }
    const g = await N.guardar('ventas', datos);
    if (equipo) {
      // el celular sale del catálogo y queda con los datos de la venta
      const e2 = await db.obtener('catalogo', equipo.id);
      await N.guardar('catalogo', { ...e2, estado: 'vendido', venta_id: g.id, vendido_en: g.fecha, comprador_nombre: g.comprador?.nombre || '', vendido_por: g.vendido_por || '' });
    }
    for (const b of blobs) await N.guardarImagen(b, { tabla: 'ventas', id: g.id }, 'entrega');
    toast('Venta guardada', 'ok');
    location.replace('#/venta/' + g.id + (previa ? '' : '?enviar=1'));
  });
}

export async function vistaVenta(el, idq) {
  const [id, qs] = idq.split('?');
  const v = await db.obtener('ventas', id);
  if (!v || v.borrado) { el.innerHTML = '<div class="vacio">Venta no encontrada.</div>'; return; }
  titulo(`Venta ${v.numero}`, true);
  const fotos = await N.fotosDe(id);
  const fin = (v.fecha || 0) + (Number(v.garantia_dias) || 0) * 86400000;
  el.innerHTML = `
    <div class="tarjeta-plana">
      <h3>${esc([v.marca, v.modelo, v.color, v.capacidad].filter(Boolean).join(' '))}</h3>
      <dl class="datos">
        ${v.imei ? `<dt>IMEI</dt><dd class="mono">${esc(v.imei)}</dd>` : ''}
        <dt>Estado</dt><dd>${esc(v.estado_equipo || '—')}</dd>
        <dt>Precio</dt><dd>${M.pesos(v.precio)}${v.metodo_pago ? ' · ' + esc(v.metodo_pago) : ''}</dd>
        ${v.costo != null && v.costo !== '' ? `<dt>Costo</dt><dd>${M.pesos(v.costo)}</dd><dt>Ganancia</dt><dd>${M.pesos(v.precio - v.costo)}</dd>` : ''}
        <dt>Fecha</dt><dd>${esc(M.fecha(v.fecha))}</dd>
        ${v.vendido_por ? `<dt>Vendió</dt><dd>${esc(v.vendido_por)}</dd>` : ''}
        <dt>Garantía</dt><dd class="${fin < Date.now() ? 'sec' : 'naranja'}">${Number(v.garantia_dias) || 0} días · ${fin < Date.now() ? 'vencida' : 'hasta ' + esc(M.fecha(fin, false))}</dd>
      </dl>
      ${v.garantia_condiciones ? `<p class="sec chico">${esc(v.garantia_condiciones)}</p>` : ''}
    </div>
    ${v.catalogo_id ? `<div class="tarjeta-plana"><h3>Ficha del equipo</h3>
      <dl class="datos">${[['RAM', v.ficha?.ram], ['Procesador', v.ficha?.procesador], ['Sistema', v.ficha?.sistema], ['Pantalla', v.ficha?.pantalla], ['Batería', v.ficha?.bateria], ['Estética', v.ficha?.estetica], ['Incluye', (v.ficha?.accesorios || []).join(', ')]].filter(([, x]) => x).map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('')}</dl>
      <a class="btn sec chico" href="#/catalogo/${esc(v.catalogo_id)}">Ver ficha completa ${esc(v.catalogo_numero || '')} (fotos e historia)</a></div>` : ''}
    <div class="tarjeta-plana"><h3>Comprador</h3><p>${esc(v.comprador?.nombre || '—')}</p>
      <p class="sec">${[v.comprador?.whatsapp, v.comprador?.correo, v.comprador?.documento && 'C.C. ' + v.comprador.documento].filter(Boolean).map(esc).join(' · ')}</p></div>
    <div class="tarjeta-plana"><h3>Fotos de entrega</h3><div class="fotos">${fotos.map((f) => `<div class="foto" data-fid="${esc(f.id)}"><span class="cargando"></span></div>`).join('') || '<p class="sec">Sin fotos.</p>'}</div></div>
    ${v.notas ? `<div class="tarjeta-plana"><h3>Notas</h3><p>${esc(v.notas)}</p></div>` : ''}
    <div class="fila-botones"><button class="btn" id="b-msg">${icono('wa')} Enviar al comprador</button><a class="btn sec" href="#/venta/${esc(id)}/editar">Editar</a></div>`;
  for (const div of $$('[data-fid]', el)) {
    N.imagen(div.dataset.fid).then((b) => {
      if (!b) return;
      const url = URL.createObjectURL(b);
      div.insertAdjacentHTML('afterbegin', `<img src="${url}" alt="">`); div.querySelector('.cargando')?.remove();
      div.onclick = () => hoja(`<img class="foto-grande" src="${url}" alt=""><button class="btn sec" data-cerrar>Cerrar</button>`);
    });
  }
  $('#b-msg', el).addEventListener('click', () => abrirMensajeria({ tipo: 'venta', registro: v, plantilla: 'venta' }));
  if (new URLSearchParams(qs || '').get('enviar') || new URLSearchParams(location.hash.split('?')[1] || '').get('enviar')) {
    history.replaceState(null, '', '#/venta/' + id);
    if ((v.comprador?.whatsapp || v.comprador?.correo) && (await confirmar(`Venta ${v.numero} guardada. ¿Enviarle la garantía al comprador?`, 'Enviar', 'No, después'))) {
      abrirMensajeria({ tipo: 'venta', registro: v, plantilla: 'venta' });
    }
  }
}
