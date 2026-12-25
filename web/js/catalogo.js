// Catálogo: los celulares que el taller tiene para vender, con foto, ficha completa y su historia.
import * as N from './nucleo.js';
import * as db from './db.js';
import * as M from './mensajes.js';
import * as C from './catalogo-datos.js';
import { numeroOrden } from './sync-core.js';
import { $, $$, esc, toast, hoja, confirmar, comprimir, numero, icono, tiempoRelativo } from './ui.js';
import { titulo } from './app.js';
import { abrirMensajeria } from './ordenes.js';
import { soloFecha, deSoloFecha } from './equipo.js';

const MARCAS = ['Apple', 'Samsung', 'Xiaomi', 'Motorola', 'Huawei', 'Oppo', 'Vivo', 'Realme', 'Honor', 'Tecno', 'Infinix', 'ZTE', 'Google Pixel'];

/** Pestañas de Ventas. */
export function pestanasVentas(activa) {
  return `<nav class="chips pestanas" aria-label="Secciones de ventas">${[['', 'Catálogo'], ['vendidos', 'Vendidos']]
    .map(([k, t]) => `<a class="chip ${k === activa ? 'on' : ''}" href="#/ventas${k ? '/' + k : ''}">${t}</a>`).join('')}</nav>`;
}

/** Fotos del celular para mostrar (la factura de compra va aparte, solo para el taller). */
const fotosEquipo = async (id) => (await N.fotosDe(id)).filter((f) => f.tipo !== 'factura_compra');
const facturasCompra = async (id) => (await N.fotosDe(id)).filter((f) => f.tipo === 'factura_compra');

/** Pone la primera foto de cada equipo en los `[data-portada]`. */
function cargarPortadas(raiz) {
  for (const div of $$('[data-portada]', raiz)) {
    fotosEquipo(div.dataset.portada).then(async (fs) => {
      const f = fs.find((x) => x.id === div.dataset.principal) || fs[0];
      if (!f) { div.classList.add('sin-foto'); return; }
      const b = await N.imagen(f.id);
      if (b) div.style.backgroundImage = `url("${URL.createObjectURL(b)}")`; else div.classList.add('sin-foto');
    });
  }
}

const insignia = (e) => `<span class="estado c-${esc(e.estado)}">${esc(C.ESTADOS_CAT[e.estado] || e.estado)}</span>${e.tipo === 'nuevo' ? ' <span class="estado c-nuevo">Nuevo</span>' : ''}`;

function tarjetaCatalogo(e) {
  const bat = e.bateria?.salud;
  return `<a class="cat-item" href="#/catalogo/${esc(e.id)}">
    <div class="cat-foto" data-portada="${esc(e.id)}" data-principal="${esc(e.foto_principal || '')}">${icono('ventas')}</div>
    <div class="cat-info">
      <div class="t-fila">${insignia(e)}<span class="num">${esc(e.numero || '')}</span></div>
      <b class="cat-titulo">${esc(C.tituloEquipo(e))}</b>
      <small class="sec">${esc(C.subtituloEquipo(e))}</small>
      <div class="cat-chips">
        ${bat != null && bat !== '' ? `<span class="mini-chip ${Number(bat) < 80 ? 'naranja' : 'verde'}">🔋 ${esc(bat)} %</span>` : ''}
        ${e.pantalla ? `<span class="mini-chip">${esc(e.pantalla.startsWith('Original') ? 'Pantalla original' : 'Pantalla genérica')}</span>` : ''}
        ${e.estetica ? `<span class="mini-chip">${esc(e.estetica)}</span>` : ''}
      </div>
      <div class="t-fila"><b class="cat-precio">${e.precio ? esc(M.pesos(e.precio)) : 'Sin precio'}</b><small class="sec">🛡️ ${esc(C.textoGarantia(e.garantia_dias ?? C.GARANTIA_DIAS))}</small></div>
    </div>
    ${e._sucio ? '<span class="punto-pend"></span>' : ''}
  </a>`;
}

const filtros = { estado: 'activos', q: '', marca: '', orden: 'nuevos' };
export async function vistaCatalogo(el) {
  titulo('Ventas');
  const lista = await N.lista('catalogo');
  const r = C.resumenCatalogo(lista);
  el.innerHTML = `${pestanasVentas('')}
    <div class="stats">
      <div class="stat">${r.disponibles}<small>Para vender</small></div>
      <div class="stat">${esc(M.pesos(r.valorVenta))}<small>Valor en venta</small></div>
      <div class="stat">${esc(M.pesos(r.gananciaEsperada))}<small>Ganancia esperada</small></div>
    </div>
    <a class="btn" href="#/catalogo/nuevo">+ Agregar celular al catálogo</a>
    <label class="buscar">${icono('buscar')}<input id="cq" type="search" placeholder="Buscar modelo, IMEI, color, procesador" value="${esc(filtros.q)}"></label>
    <div class="chips" id="c-est">${[['activos', 'Sin vender'], ['disponible', 'Disponibles'], ['reservado', 'Apartados'], ['arreglando', `En arreglo${r.arreglando ? ' (' + r.arreglando + ')' : ''}`], ['vendido', 'Vendidos'], ['todos', 'Todos']]
      .map(([k, t]) => `<button class="chip ${filtros.estado === k ? 'on' : ''}" data-est="${k}">${t}</button>`).join('')}</div>
    <div class="fila-filtros">
      <select class="campo" id="c-marca" aria-label="Marca"><option value="">Todas las marcas</option>${r.marcas.map((m) => `<option ${m === filtros.marca ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      <select class="campo" id="c-orden" aria-label="Orden">${[['nuevos', 'Más nuevos'], ['barato', 'Más baratos'], ['caro', 'Más caros']].map(([k, t]) => `<option value="${k}" ${k === filtros.orden ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <div id="c-lista" class="catalogo"></div>`;
  const pintar = () => {
    const fl = C.filtrarCatalogo(lista, filtros);
    $('#c-lista', el).innerHTML = fl.map(tarjetaCatalogo).join('') || `<div class="vacio">${lista.length ? 'No hay celulares con ese filtro.' : 'Aún no hay celulares en el catálogo.<br>Toca <b>+ Agregar celular</b> para subir el primero con sus fotos y su ficha.'}</div>`;
    cargarPortadas($('#c-lista', el));
  };
  $('#cq', el).addEventListener('input', (e) => { filtros.q = e.target.value; pintar(); });
  $('#c-marca', el).addEventListener('change', (e) => { filtros.marca = e.target.value; pintar(); });
  $('#c-orden', el).addEventListener('change', (e) => { filtros.orden = e.target.value; pintar(); });
  $('#c-est', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-est]');
    if (!b) return;
    filtros.estado = b.dataset.est;
    $$('#c-est .chip', el).forEach((c) => c.classList.toggle('on', c === b));
    pintar();
  });
  pintar();
}

// ====================== FICHA ======================
export async function vistaFichaCatalogo(el, id) {
  const e = await db.obtener('catalogo', id);
  if (!e || e.borrado) { titulo('Catálogo', true); el.innerHTML = '<div class="vacio">Este celular no está en el catálogo.</div>'; return; }
  titulo(e.numero ? `Catálogo ${e.numero}` : 'Celular', true);
  const fotos = await fotosEquipo(id);
  const facturas = await facturasCompra(id);
  const mg = C.margen(e);
  const venta = e.venta_id ? await db.obtener('ventas', e.venta_id) : null;
  const finGar = venta ? C.garantiaHasta(venta.fecha, venta.garantia_dias) : null;
  el.innerHTML = `
    <div class="ficha">
      <div class="galeria">
        <div class="g-grande" id="g-grande">${fotos.length ? '<span class="cargando"></span>' : `${icono('ventas')}<small class="sec">Sin fotos</small>`}</div>
        ${fotos.length > 1 ? `<div class="g-miniaturas">${fotos.map((f, i) => `<button type="button" class="g-mini ${i === 0 ? 'on' : ''}" data-fid="${esc(f.id)}" aria-label="Foto ${i + 1}"></button>`).join('')}</div>` : ''}
      </div>
      <div class="ficha-cab">
        ${insignia(e)}
        <h2>${esc(C.tituloEquipo(e))}</h2>
        <p class="sec">${esc(C.subtituloEquipo(e))}</p>
        <p class="cat-precio grande">${e.precio ? esc(M.pesos(e.precio)) : 'Sin precio'}</p>
        <p class="sec">🛡️ Garantía de ${esc(C.textoGarantia(e.garantia_dias ?? C.GARANTIA_DIAS))}</p>
        <div class="cat-chips">
          ${e.bateria?.salud != null && e.bateria.salud !== '' ? `<span class="mini-chip ${Number(e.bateria.salud) < 80 ? 'naranja' : 'verde'}">🔋 ${esc(C.textoBateria(e))}</span>` : ''}
          ${e.pantalla ? `<span class="mini-chip">📱 Pantalla ${esc(e.pantalla.toLowerCase())}</span>` : ''}
          ${e.procesador ? `<span class="mini-chip">⚙️ ${esc(e.procesador)}</span>` : ''}
          ${e.sistema ? `<span class="mini-chip">${C.esIphone(e) ? '' : '🤖 '}${esc(e.sistema)}</span>` : ''}
        </div>
        ${e.estado !== 'vendido' ? `<div class="fila-botones">
          <a class="btn" href="#/venta/nueva?equipo=${esc(e.id)}" id="b-vender">Vender este celular</a>
          <button class="btn sec" id="b-ofrecer">${icono('compartir')} Ofrecer</button>
        </div>
        <div class="chips envolver" id="c-cambiar">${['arreglando', 'disponible', 'reservado'].map((k) => `<button class="chip ${e.estado === k ? 'on' : ''}" data-poner="${k}">${esc(C.ESTADOS_CAT[k])}</button>`).join('')}</div>` : ''}
      </div>
    </div>
    ${venta ? `<div class="tarjeta-plana vendido-caja">
      <h3>Vendido</h3>
      <dl class="datos">
        <dt>Comprador</dt><dd>${esc(venta.comprador?.nombre || '—')}</dd>
        ${venta.comprador?.whatsapp ? `<dt>WhatsApp</dt><dd>${esc(venta.comprador.whatsapp)}</dd>` : ''}
        ${venta.comprador?.documento ? `<dt>Cédula</dt><dd>${esc(venta.comprador.documento)}</dd>` : ''}
        <dt>Fecha</dt><dd>${esc(M.fecha(venta.fecha))}</dd>
        <dt>Vendió</dt><dd>${esc(venta.vendido_por || '—')}</dd>
        <dt>Precio</dt><dd>${esc(M.pesos(venta.precio))} · ${esc(venta.metodo_pago || 'Efectivo')}</dd>
        <dt>Garantía</dt><dd class="${finGar < N.ahora() ? 'sec' : 'naranja'}">${esc(C.textoGarantia(venta.garantia_dias))} · ${finGar < N.ahora() ? 'vencida' : 'hasta ' + esc(M.fecha(finGar, false))}</dd>
      </dl>
      <a class="btn sec chico" href="#/venta/${esc(venta.id)}">Ver la venta ${esc(venta.numero)}</a>
    </div>` : ''}
    <div class="rejilla">
      ${C.ficha(e).map(([t, filas]) => `<div class="tarjeta-plana"><h3>${esc(t)}</h3><dl class="datos">${filas.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="${k.startsWith('IMEI') ? 'mono' : ''}">${esc(v)}</dd>`).join('')}</dl></div>`).join('')}
      <div class="tarjeta-plana">
        <h3>${icono('pesos')} Números (solo para el taller)</h3>
        <dl class="datos">
          ${e.proveedor ? `<dt>Se le compró a</dt><dd>${esc(e.proveedor)}${e.proveedor_contacto ? ' · ' + esc(e.proveedor_contacto) : ''}</dd>` : ''}
          ${e.compra_fecha ? `<dt>Fecha de compra</dt><dd>${esc(M.fecha(e.compra_fecha, false))}</dd>` : ''}
          ${e.estado_compra ? `<dt>Cómo estaba al comprarlo</dt><dd>${esc(e.estado_compra)}</dd>` : ''}
          <dt>Costo de compra</dt><dd>${esc(M.pesos(e.costo_compra))}</dd>
          ${(e.repuestos_agregados || []).length ? e.repuestos_agregados.map((r) => `<dt class="sec">+ ${esc(r.nombre || 'Repuesto')}</dt><dd>${esc(M.pesos(r.costo))}</dd>`).join('') : `<dt>Repuestos / arreglo</dt><dd>${esc(M.pesos(e.costo_arreglo))}</dd>`}
          <dt>Invertido en total</dt><dd><b>${esc(M.pesos(mg.costo))}</b></dd>
          <dt>Precio de venta</dt><dd>${esc(M.pesos(venta ? venta.precio : e.precio))}</dd>
          <dt>Ganancia</dt><dd class="${mg.ganancia < 0 ? 'rojo' : 'naranja'}">${esc(M.pesos((venta ? Number(venta.precio) || 0 : Number(e.precio) || 0) - mg.costo))}${mg.porcentaje != null ? ` · ${venta ? Math.round((((Number(venta.precio) || 0) - mg.costo) / (Number(venta.precio) || 1)) * 100) : mg.porcentaje}%` : ''}</dd>
        </dl>
      </div>
      ${facturas.length ? `<div class="tarjeta-plana"><h3>Factura de compra</h3><div class="fotos">${facturas.map((x) => `<div class="foto" data-factura="${esc(x.id)}"><span class="cargando"></span></div>`).join('')}</div></div>` : ''}
      ${e.notas ? `<div class="tarjeta-plana"><h3>Notas</h3><p>${esc(e.notas)}</p></div>` : ''}
    </div>
    <div class="fila-botones">
      <a class="btn sec" href="#/catalogo/${esc(e.id)}/editar">${icono('editar')} Editar ficha y fotos</a>
      ${e.estado !== 'vendido' ? '<button class="btn sec rojo" id="b-quitar">Quitar del catálogo</button>' : ''}
    </div>
    <p class="sec chico centro">Agregado ${esc(tiempoRelativo(e.creado_en))}${e.creado_por ? ' por ' + esc(e.creado_por) : ''}${e._sucio ? ' · pendiente por subir al PC' : ''}</p>`;

  // galería: foto grande y miniaturas
  const urls = new Map();
  const ver = async (fid) => {
    if (!urls.has(fid)) { const b = await N.imagen(fid); if (b) urls.set(fid, URL.createObjectURL(b)); }
    const u = urls.get(fid);
    if (u) { $('#g-grande', el).innerHTML = `<img src="${u}" alt="${esc(C.tituloEquipo(e))}">`; $('#g-grande', el).dataset.url = u; }
  };
  if (fotos.length) ver((fotos.find((f) => f.id === e.foto_principal) || fotos[0]).id);
  for (const div of $$('[data-factura]', el)) N.imagen(div.dataset.factura).then((b) => { if (!b) return; const u = URL.createObjectURL(b); div.innerHTML = `<img src="${u}" alt="Factura">`; div.onclick = () => hoja(`<img class="foto-grande" src="${u}" alt=""><button class="btn sec" data-cerrar>Cerrar</button>`); });
  for (const b of $$('.g-mini', el)) {
    N.imagen(b.dataset.fid).then((bl) => { if (bl) { const u = URL.createObjectURL(bl); urls.set(b.dataset.fid, u); b.style.backgroundImage = `url("${u}")`; } });
    b.addEventListener('click', () => { $$('.g-mini', el).forEach((x) => x.classList.toggle('on', x === b)); ver(b.dataset.fid); });
  }
  $('#g-grande', el).addEventListener('click', (ev) => { const u = ev.currentTarget.dataset.url; if (u) hoja(`<img class="foto-grande" src="${u}" alt=""><button class="btn sec" data-cerrar>Cerrar</button>`); });

  $('#b-vender', el)?.addEventListener('click', (ev) => {
    const falta = C.faltaParaVender(e, fotos.length);
    if (falta.length) { ev.preventDefault(); toast(`${C.textoFalta(falta)} Toca “Editar ficha y fotos”.`, 'error'); }
  });
  $('#b-ofrecer', el)?.addEventListener('click', () => abrirMensajeria({ tipo: 'catalogo', registro: e, plantilla: 'catalogo' }));
  $('#c-cambiar', el)?.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-poner]');
    if (!b || b.dataset.poner === e.estado) return;
    const actual = await db.obtener('catalogo', id);
    const falta = b.dataset.poner === 'arreglando' ? [] : C.faltaParaVender(actual, fotos.length);
    if (falta.length) { toast(`${C.textoFalta(falta)} Toca “Editar ficha y fotos”.`, 'error'); return; }
    await N.guardar('catalogo', { ...actual, estado: b.dataset.poner, ...(b.dataset.poner === 'disponible' && !actual.disponible_en ? { disponible_en: N.ahora() } : {}) });
    toast(C.ESTADOS_CAT[b.dataset.poner], 'ok');
    vistaFichaCatalogo(el, id);
  });
  $('#b-quitar', el)?.addEventListener('click', async () => {
    if (!(await confirmar(`¿Quitar ${C.tituloEquipo(e)} del catálogo? Se quita en todos los celulares.`, 'Quitar'))) return;
    await N.borrar('catalogo', await db.obtener('catalogo', id));
    toast('Quitado del catálogo', 'ok');
    location.hash = '#/ventas';
  });
}

// ====================== FORMULARIO ======================
const chipsUno = (g, opciones, valor) => `<div class="chips envolver" data-uno="${g}">${opciones.map((o) => `<button type="button" class="chip ${o === valor ? 'on' : ''}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
const chipsVarios = (g, opciones, valores = []) => `<div class="chips envolver" data-varios="${g}">${opciones.map((o) => `<button type="button" class="chip ${valores.includes(o) ? 'on' : ''}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;

export async function vistaCatalogoForm(el, id) {
  const previo = id ? await db.obtener('catalogo', id) : null;
  titulo(previo ? `Editar ${previo.numero || 'celular'}` : 'Agregar al catálogo', true);
  const e = previo || { estado: 'arreglando', garantia_dias: C.GARANTIA_DIAS, recibido_en: N.ahora(), origen: C.OPCIONES.origen[0], pruebas: [], accesorios: [], bateria: {} };
  const fotosPrevias = previo ? await fotosEquipo(id) : [];
  const facturasPrevias = previo ? await facturasCompra(id) : [];
  const facturasNuevas = [];
  const nuevas = [];
  let principal = e.foto_principal || fotosPrevias[0]?.id || '';
  const c = (k, t, val, extra = '') => `<label class="lbl">${t}<input class="campo" name="${k}" value="${esc(val ?? '')}" ${extra}></label>`;
  el.innerHTML = `<form id="f-cat" class="pila" autocomplete="off" novalidate>
    <p class="aviso-obligatorio">Para ponerlo a la venta solo se necesita lo que tiene <b>*</b>: una foto, marca, modelo, almacenamiento y precio. Todo lo demás es opcional. Mientras está <b>En arreglo</b> basta con el modelo.</p>
    <h2>¿Qué celular es?</h2>
    <div class="chips" data-uno="tipo">${Object.entries(C.TIPOS).map(([k, t]) => `<button type="button" class="chip ${(e.tipo || 'usado') === k ? 'on' : ''}" data-v="${k}">${esc(t)}</button>`).join('')}</div>
    <p class="sec chico" id="ayuda-tipo"></p>
    <h2>Fotos *</h2>
    <p class="sec chico">Mínimo una. La primera (o la que marques con ★) sale en el catálogo. Toma de frente, de espalda, los bordes y la pantalla encendida.</p>
    <div class="fotos" id="cat-fotos"></div>
    <label class="btn sec">${icono('camara')} Tomar o elegir fotos<input type="file" accept="image/*" multiple hidden id="in-cat"></label>

    <h2>El celular</h2>
    <div class="dos">${c('marca', 'Marca *', e.marca, 'list="dl-marcas" autocapitalize="words"')}${c('modelo', 'Modelo *', e.modelo, 'required placeholder="iPhone 12 Pro, Galaxy A54…"')}</div>
    <datalist id="dl-marcas">${MARCAS.map((m) => `<option value="${m}">`).join('')}</datalist>
    <div class="dos">${c('color', 'Color', e.color)}${c('procesador', 'Procesador (opcional)', e.procesador, 'placeholder="A14 Bionic, Snapdragon 778G…"')}</div>
    <span class="sec chico">Almacenamiento *</span>${chipsUno('almacenamiento', C.ALMACENAMIENTO, e.almacenamiento)}
    <span class="sec chico">RAM (opcional)</span>${chipsUno('ram', C.RAM, e.ram)}
    <div class="dos">${c('sistema', 'Versión de iOS / Android (opcional)', e.sistema, 'placeholder="iOS 17.5 / Android 14"')}${c('imei', 'IMEI (opcional)', e.imei, 'inputmode="numeric"')}</div>
    ${c('imei2', 'IMEI 2 (si tiene dos SIM)', e.imei2, 'inputmode="numeric"')}
    <span class="sec chico">Red (opcional)</span>${chipsUno('red', C.OPCIONES.red, e.red)}

    <h2>Cómo está <small class="sec">(opcional, pero ayuda a vender)</small></h2>
    <span class="sec chico">Pantalla</span>${chipsUno('pantalla', C.OPCIONES.pantalla, e.pantalla)}
    ${c('pantalla_detalle', 'Detalle de la pantalla (opcional)', e.pantalla_detalle, 'placeholder="Ej. True Tone activo, sin manchas"')}
    <div class="caja-bateria">
      <b>🔋 Batería</b>
      <p class="sec chico" id="ayuda-bat">${C.esIphone(e) ? 'En iPhone: Ajustes › Batería › Estado y carga.' : 'En Android: anota la salud si el equipo la muestra.'}</p>
      <div class="dos">${c('bat_salud', 'Salud (%)', e.bateria?.salud ?? '', 'inputmode="numeric" placeholder="Ej. 89"')}${c('bat_ciclos', 'Ciclos de carga', e.bateria?.ciclos ?? '', 'inputmode="numeric" placeholder="Opcional"')}</div>
      ${chipsUno('bat_tipo', C.OPCIONES.bateria, e.bateria?.tipo)}
    </div>
    <span class="sec chico">Estética</span>${chipsUno('estetica', C.OPCIONES.estetica, e.estetica)}
    ${c('detalles_esteticos', 'Detalles (rayones, golpes)', e.detalles_esteticos, 'placeholder="Ej. rayón leve en la tapa"')}
    <span class="sec chico">Probado y funciona</span>${chipsVarios('pruebas', C.OPCIONES.pruebas, e.pruebas)}
    <button type="button" class="btn sec chico" id="todo-ok">Marcar todo como probado</button>
    <span class="sec chico">Se entrega con</span>${chipsVarios('accesorios', C.OPCIONES.accesorios, e.accesorios)}

    <div id="sec-historia">
    <h2>Historia del equipo <small class="sec">(opcional)</small></h2>
    ${chipsUno('origen', C.OPCIONES.origen, e.origen)}
    <label class="lbl">Cuándo se recibió<input class="campo" type="date" name="recibido_en" value="${e.recibido_en ? soloFecha(e.recibido_en) : ''}"></label>
    <label class="lbl">Qué daño tenía cuando llegó<textarea class="campo" name="danio" rows="2" placeholder="Ej. pantalla rota y batería al 70 %">${esc(e.danio)}</textarea></label>
    <label class="lbl">Qué se le hizo<textarea class="campo" name="arreglo" rows="2" placeholder="Ej. cambio de pantalla OLED y batería nueva">${esc(e.arreglo)}</textarea></label>
    </div>

    <h2>La compra <small class="sec">(solo la ve el taller)</small></h2>
    <div class="dos">${c('proveedor', '¿A quién se le compró?', e.proveedor, 'placeholder="Ej. Distribuidora Centro, Juan (cliente)"')}${c('proveedor_contacto', 'Teléfono o contacto (opcional)', e.proveedor_contacto, 'inputmode="tel"')}</div>
    <div class="dos">${c('costo_compra', 'En cuánto se compró', e.costo_compra ?? '', 'inputmode="numeric" placeholder="$"')}<label class="lbl">Fecha de compra<input class="campo" type="date" name="compra_fecha" value="${e.compra_fecha ? soloFecha(e.compra_fecha) : ''}"></label></div>
    <span class="sec chico">Cómo estaba cuando se compró</span>${chipsUno('estado_compra', C.OPCIONES.estado_compra, e.estado_compra)}
    <div class="fotos" id="cat-facturas"></div>
    <label class="btn sec chico">${icono('camara')} Foto de la factura de compra (opcional)<input type="file" accept="image/*" multiple hidden id="in-factura"></label>

    <h3>Repuestos que se le pusieron</h3>
    <div id="rep-lista" class="pila"></div>
    <button type="button" class="btn sec chico" id="rep-mas">+ Agregar repuesto</button>

    <h2>Precio y garantía</h2>
    ${c('precio', 'Precio de venta *', e.precio || '', 'inputmode="numeric" placeholder="$"')}
    <div class="caja-margen" id="cat-margen"></div>
    <span class="sec chico">Garantía</span>
    <div class="chips envolver" data-uno="garantia">${[[30, '1 mes'], [90, '3 meses'], [180, '6 meses']].map(([d, t]) => `<button type="button" class="chip ${Number(e.garantia_dias ?? 90) === d ? 'on' : ''}" data-v="${d}">${t}</button>`).join('')}</div>

    <h2>¿Ya está listo para vender?</h2>
    <div class="chips envolver" data-uno="estado">${['arreglando', 'disponible', 'reservado'].map((k) => `<button type="button" class="chip ${e.estado === k ? 'on' : ''}" data-v="${k}">${esc(C.ESTADOS_CAT[k])}</button>`).join('')}</div>
    <label class="lbl">Notas internas<textarea class="campo" name="notas" rows="2">${esc(e.notas)}</textarea></label>
    <div class="barra-accion"><button type="button" class="btn sec" id="cat-cancelar">Cancelar</button><button class="btn">${previo ? 'Guardar cambios' : 'Agregar al catálogo'}</button></div>
  </form>`;
  const f = $('#f-cat', el);

  // fotos
  const pintarFotos = async () => {
    const items = [...fotosPrevias.map((x) => ({ id: x.id })), ...nuevas.map((b, i) => ({ id: 'n' + i, blob: b }))];
    if (!principal && items[0]) principal = items[0].id;
    $('#cat-fotos', el).innerHTML = items.map((x) => `<div class="foto ${x.id === principal ? 'principal' : ''}" data-foto="${esc(x.id)}"><span class="cargando"></span><button type="button" class="estrella" aria-label="Usar como foto principal">★</button></div>`).join('');
    for (const x of items) {
      const div = $(`[data-foto="${x.id}"]`, el);
      const b = x.blob || (await N.imagen(x.id));
      if (b && div) { div.insertAdjacentHTML('afterbegin', `<img src="${URL.createObjectURL(b)}" alt="">`); div.querySelector('.cargando')?.remove(); }
    }
  };
  pintarFotos();
  $('#in-cat', el).addEventListener('change', async (ev) => {
    for (const a of ev.target.files) nuevas.push(await comprimir(a));
    ev.target.value = '';
    pintarFotos();
  });
  $('#cat-fotos', el).addEventListener('click', (ev) => {
    const s = ev.target.closest('.estrella');
    if (!s) return;
    principal = s.closest('[data-foto]').dataset.foto;
    $$('[data-foto]', el).forEach((d) => d.classList.toggle('principal', d.dataset.foto === principal));
  });

  // chips: uno solo o varios
  el.addEventListener('click', (ev) => {
    const ch = ev.target.closest('[data-uno] .chip, [data-varios] .chip');
    if (!ch) return;
    if (ch.parentElement.dataset.uno) {
      const ya = ch.classList.contains('on');
      $$('.chip', ch.parentElement).forEach((x) => x.classList.remove('on'));
      if (!ya || ['garantia', 'estado', 'origen', 'tipo'].includes(ch.parentElement.dataset.uno)) ch.classList.add('on');   // tocar de nuevo desmarca
    } else ch.classList.toggle('on');
    margenTxt();
  });
  $('#todo-ok', el).addEventListener('click', () => $$('[data-varios="pruebas"] .chip', el).forEach((x) => x.classList.add('on')));
  const uno = (g) => $(`[data-uno="${g}"] .chip.on`, el)?.dataset.v || '';
  const varios = (g) => $$(`[data-varios="${g}"] .chip.on`, el).map((x) => x.dataset.v);
  // repuestos que se le pusieron (cada uno con su costo)
  const filaRep = (r = {}) => `<div class="rep-fila"><input class="campo" data-r="nombre" value="${esc(r.nombre || '')}" placeholder="Ej. Pantalla OLED, batería"><input class="campo" data-r="costo" inputmode="numeric" value="${r.costo ? M.pesos(r.costo) : ''}" placeholder="$"><button type="button" class="chip-x" aria-label="Quitar">×</button></div>`;
  const iniciales = (e.repuestos_agregados || []).length ? e.repuestos_agregados : (Number(e.costo_arreglo) ? [{ nombre: 'Arreglo', costo: e.costo_arreglo }] : []);
  $('#rep-lista', el).innerHTML = iniciales.map(filaRep).join('');
  $('#rep-mas', el).addEventListener('click', () => { $('#rep-lista', el).insertAdjacentHTML('beforeend', filaRep()); $('#rep-lista .rep-fila:last-child input', el).focus(); });
  $('#rep-lista', el).addEventListener('click', (ev) => { if (ev.target.closest('.chip-x')) { ev.target.closest('.rep-fila').remove(); margenTxt(); } });
  $('#rep-lista', el).addEventListener('input', () => margenTxt());
  $('#rep-lista', el).addEventListener('focusout', (ev) => { if (ev.target.dataset.r === 'costo' && ev.target.value) ev.target.value = M.pesos(numero(ev.target.value)); });
  const repuestosForm = () => $$('#rep-lista .rep-fila', el).map((d) => ({ nombre: $('[data-r="nombre"]', d).value.trim(), costo: numero($('[data-r="costo"]', d).value) || 0 })).filter((r) => r.nombre || r.costo);
  // factura de compra
  const pintarFacturas = async () => {
    const items = [...facturasPrevias.map((x) => ({ id: x.id })), ...facturasNuevas.map((b) => ({ blob: b }))];
    $('#cat-facturas', el).innerHTML = '';
    for (const x of items) { const b = x.blob || (await N.imagen(x.id)); if (b) $('#cat-facturas', el).insertAdjacentHTML('beforeend', `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""><small>Factura</small></div>`); }
  };
  pintarFacturas();
  $('#in-factura', el).addEventListener('change', async (ev) => { for (const a of ev.target.files) facturasNuevas.push(await comprimir(a)); ev.target.value = ''; pintarFacturas(); });
  const pintarTipo = () => {
    const nuevo = uno('tipo') === 'nuevo';
    $('#sec-historia', el).hidden = nuevo;
    $('#ayuda-tipo', el).textContent = nuevo ? 'Celular nuevo comprado a un proveedor para revenderlo. Anota a quién se le compró, en cuánto, y la factura.' : 'Celular usado: llegó dañado y se arregló, o se le compró a un cliente.';
  };
  el.addEventListener('click', (ev) => { if (ev.target.closest('[data-uno="tipo"]')) pintarTipo(); });
  const margenTxt = () => {
    const reps = repuestosForm();
    const m = C.margen({ costo_compra: numero(f.costo_compra.value), repuestos_agregados: reps, precio: numero(f.precio.value) });
    const compra = numero(f.costo_compra.value), enRep = reps.reduce((s, r) => s + r.costo, 0);
    $('#cat-margen', el).innerHTML = (compra || enRep || numero(f.precio.value)) ? `<dl class="datos">
      <dt>Compra</dt><dd>${M.pesos(compra)}</dd>
      <dt>Repuestos</dt><dd>${M.pesos(enRep)}</dd>
      <dt>Invertido</dt><dd><b>${M.pesos(m.costo)}</b></dd>
      ${numero(f.precio.value) ? `<dt>Precio de venta</dt><dd>${M.pesos(numero(f.precio.value))}</dd><dt>Ganancia</dt><dd class="${m.ganancia < 0 ? 'rojo' : 'verde'}"><b>${M.pesos(m.ganancia)}</b>${m.porcentaje != null ? ` · margen ${m.porcentaje} %` : ''}</dd>` : ''}
    </dl>` : '';
  };
  for (const k of ['costo_compra', 'precio']) {
    f[k].addEventListener('input', margenTxt);
    f[k].addEventListener('blur', () => { if (f[k].value) f[k].value = M.pesos(numero(f[k].value)); });
  }
  margenTxt(); pintarTipo();
  const ayudaBat = () => { $('#ayuda-bat', el).textContent = C.esIphone({ marca: f.marca.value, modelo: f.modelo.value }) ? 'En iPhone: Ajustes › Batería › Estado y carga (salud y ciclos).' : 'En Android: anota la salud si el equipo la muestra.'; };
  f.marca.addEventListener('input', ayudaBat); f.modelo.addEventListener('input', ayudaBat);
  $('#cat-cancelar', el).addEventListener('click', () => history.back());

  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!f.modelo.value.trim()) return toast('Escribe el modelo', 'error');
    const estadoElegido = previo?.estado === 'vendido' ? 'vendido' : (uno('estado') || 'arreglando');
    if (['disponible', 'reservado'].includes(estadoElegido)) {
      const falta = C.faltaParaVender({ modelo: f.modelo.value, marca: f.marca.value, almacenamiento: uno('almacenamiento'), precio: numero(f.precio.value) }, fotosPrevias.length + nuevas.length);
      if (falta.length) return toast(`${C.textoFalta(falta)} O guárdalo como “En arreglo” mientras tanto.`, 'error');
    }
    const salud = f.bat_salud.value.trim();
    if (salud && (numero(salud) > 100)) return toast('La salud de la batería va de 0 a 100 %', 'error');
    const num = (k) => (f[k].value.trim() ? numero(f[k].value) : null);
    const datos = {
      ...(previo || {}),
      marca: f.marca.value.trim(), modelo: f.modelo.value.trim(), color: f.color.value.trim(),
      procesador: f.procesador.value.trim(), sistema: f.sistema.value.trim(),
      almacenamiento: uno('almacenamiento'), ram: uno('ram'), red: uno('red'),
      imei: f.imei.value.trim(), imei2: f.imei2.value.trim(),
      pantalla: uno('pantalla'), pantalla_detalle: f.pantalla_detalle.value.trim(),
      bateria: { salud: salud ? numero(salud) : null, ciclos: f.bat_ciclos.value.trim() ? numero(f.bat_ciclos.value) : null, tipo: uno('bat_tipo') },
      estetica: uno('estetica'), detalles_esteticos: f.detalles_esteticos.value.trim(),
      pruebas: varios('pruebas'), accesorios: varios('accesorios'),
      origen: uno('origen'), recibido_en: deSoloFecha(f.recibido_en.value), danio: f.danio.value.trim(), arreglo: f.arreglo.value.trim(),
      tipo: uno('tipo') || 'usado',
      proveedor: f.proveedor.value.trim(), proveedor_contacto: f.proveedor_contacto.value.trim(),
      compra_fecha: deSoloFecha(f.compra_fecha.value), estado_compra: uno('estado_compra'),
      repuestos_agregados: repuestosForm(),
      costo_compra: num('costo_compra'), costo_arreglo: repuestosForm().reduce((s, r) => s + r.costo, 0) || null, precio: num('precio'),
      garantia_dias: Number(uno('garantia')) || C.GARANTIA_DIAS,
      estado: estadoElegido,
      notas: f.notas.value.trim(),
    };
    if (!previo) {
      const n = await N.siguienteNumero('catalogo');
      Object.assign(datos, { id: N.id(), numero: numeroOrden(N.estado.dispositivo.letra, n, 'C'), creado_en: N.ahora(), creado_por: N.estado.dispositivo?.nombre || '' });
    }
    if (datos.estado === 'disponible' && !datos.disponible_en) datos.disponible_en = N.ahora();
    const g = await N.guardar('catalogo', datos);
    const ids = new Map();
    for (const [i, b] of nuevas.entries()) ids.set('n' + i, (await N.guardarImagen(b, { tabla: 'catalogo', id: g.id }, 'catalogo')).id);
    for (const b of facturasNuevas) await N.guardarImagen(b, { tabla: 'catalogo', id: g.id }, 'factura_compra', 'Factura de compra');
    const fp = ids.get(principal) || (fotosPrevias.some((x) => x.id === principal) ? principal : '') || ids.get('n0') || fotosPrevias[0]?.id || '';
    if (fp !== g.foto_principal) await N.guardar('catalogo', { ...(await db.obtener('catalogo', g.id)), foto_principal: fp });
    toast(previo ? 'Ficha actualizada' : 'Celular agregado al catálogo', 'ok');
    location.replace('#/catalogo/' + g.id);
  });
}
