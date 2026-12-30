// Ingreso de equipos, detalle de la orden, estados, novedades y mensajes al cliente.
import { puntos } from './taller.js';
import { FALLAS } from './metricas.js';
import * as N from './nucleo.js';
import * as db from './db.js';
import * as C from './cripto.js';
import * as M from './mensajes.js';
import { mensajeCatalogo } from './catalogo-datos.js';
import { numeroOrden } from './sync-core.js';
import { $, $$, esc, toast, hoja, confirmar, pedirTexto, comprimir, tiempoRelativo, aInputFecha, deInputFecha, numero, icono } from './ui.js';
import { dibujador, mostrar as mostrarPatron } from './patron.js';
import { panelFirma } from './firma.js';
import { clavePIN, titulo } from './app.js';
import { formRepuesto, listaRepuestos, activarLista } from './repuestos.js';
import { margenOrden, pagoVigente, entregasDobles, abonoTrasQuitar, entregaSinReflejar } from './metricas.js';

const TIPOS = [['reparacion', 'Reparación'], ['diagnostico', 'Solo diagnóstico'], ['garantia', 'Garantía (reparación anterior)']];
const MARCAS = ['Samsung', 'Apple', 'Xiaomi', 'Motorola', 'Huawei', 'Oppo', 'Realme', 'Tecno', 'Infinix', 'Honor', 'ZTE', 'Vivo', 'Google Pixel'];
const ACCESORIOS = ['Cargador', 'Cable', 'Estuche', 'Vidrio templado', 'Caja', 'Lápiz'];
const { CHEQUEO } = M;
const PASOS = ['Cliente', 'Equipo', 'Estado', 'Desbloqueo', 'Falla y valor', 'Firma'];

function chips(nombre, opciones, valor, multiple = false) {
  const vals = multiple ? (valor || []) : [valor];
  return `<div class="chips envolver" data-chips="${nombre}" ${multiple ? 'data-multi' : ''}>${opciones.map((o) => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    return `<button type="button" class="chip ${vals.includes(v) ? 'on' : ''}" data-v="${esc(v)}">${esc(t)}</button>`;
  }).join('')}</div>`;
}
function leerChips(raiz, nombre) {
  const g = $(`[data-chips="${nombre}"]`, raiz);
  const on = $$('.chip.on', g).map((c) => c.dataset.v);
  return g.hasAttribute('data-multi') ? on : (on[0] || '');
}
function activarChips(raiz) {
  raiz.addEventListener('click', (e) => {
    const c = e.target.closest('[data-chips] .chip');
    if (!c) return;
    const g = c.parentElement;
    if (g.hasAttribute('data-multi')) c.classList.toggle('on');
    else { const ya = c.classList.contains('on'); $$('.chip', g).forEach((x) => x.classList.remove('on')); if (!ya) c.classList.add('on'); }
    g.dispatchEvent(new Event('cambio', { bubbles: true }));
  });
}

// ====================== INGRESO / EDICIÓN ======================
export async function vistaIngreso(el, idOrden, { completo = false, garantiaDe = '' } = {}) {
  const cfg = await N.config();
  const previa = idOrden ? await db.obtener('ordenes', idOrden) : null;
  // Reingreso por garantía: se copian cliente, equipo, clave y lo que dejó; la falla y el chequeo son nuevos.
  const origen = !previa && garantiaDe ? await db.obtener('ordenes', garantiaDe) : null;
  // Rápido: una sola pantalla con lo esencial (nombre, equipo, falla, clave, valor). El resto se
  // agrega después con "Editar datos" o desde el ingreso completo.
  const rapido = !previa && !completo;
  titulo(previa ? `Editar ${previa.numero}` : origen ? `Reingreso de ${origen.numero}` : rapido ? 'Ingreso rápido' : 'Ingreso completo', true);
  const o = previa ? structuredClone(previa) : origen ? {
    tipo: 'garantia', orden_anterior: origen.numero, orden_anterior_id: origen.id,
    cliente: structuredClone(origen.cliente || {}), equipo: structuredClone(origen.equipo || {}),
    recepcion: {}, accesorios: [], sim: origen.sim, memoria: origen.memoria,
    desbloqueo: structuredClone(origen.desbloqueo || { tipo: 'ninguno' }),
    estado: 'recibido', garantia_dias: cfg.garantia_dias, monto: 0, tecnico: origen.tecnico || '', fotos_nuevas: [],
  } : {
    tipo: 'reparacion', cliente: {}, equipo: {}, recepcion: {}, accesorios: [], desbloqueo: { tipo: 'ninguno' },
    estado: 'recibido', garantia_dias: cfg.garantia_dias, fotos_nuevas: [],
  };
  o.fotos_nuevas = [];
  let desbloqueoTexto = '';        // valor en claro solo en memoria mientras se edita
  let desbloqueoCambiado = false;
  let paso = 0;
  const pasos = previa ? PASOS.slice(0, 5) : PASOS;
  // marcas escritas a mano en ingresos anteriores quedan como píldoras (con × por si se escribieron mal)
  const ocultas = new Set((await db.meta('marcas_ocultas', [])).map((m) => m.toLowerCase()));
  const conocida = (m) => MARCAS.some((x) => x.toLowerCase() === m.toLowerCase());
  const extras = [...new Set((await N.lista('ordenes', { conAnulados: true })).map((x) => (x.equipo?.marca || '').trim())
    .filter((m) => m && !conocida(m) && !ocultas.has(m.toLowerCase())))].sort();
  let firma = null;

  el.innerHTML = `${previa ? '' : `<div class="chips modo"><a class="chip ${rapido ? 'on' : ''}" href="#/ingreso">Rápido</a><a class="chip ${rapido ? '' : 'on'}" href="#/ingreso/completo">Completo (chequeo, firma)</a></div>`}
    <div class="pasos" id="pasos" ${rapido ? 'hidden' : ''}>${pasos.map((p, i) => `<span data-i="${i}">${i + 1}. ${p}</span>`).join('')}</div>
    <form id="f-ing" class="pila ${rapido ? 'rapido' : ''}" novalidate autocomplete="off">
    <section data-paso="0" class="pila">
      <h2 class="sc">Tipo de ingreso</h2>
      <div class="sc">${chips('tipo', TIPOS, o.tipo)}</div>
      <label class="lbl" id="lbl-ant" ${o.tipo === 'garantia' ? '' : 'hidden'}>Número de la orden anterior<input class="campo" name="orden_anterior" value="${esc(o.orden_anterior)}" placeholder="Ej. A-0012"></label>
      <h2>Cliente</h2>
      <label class="lbl">WhatsApp (opcional)<input class="campo" name="c_whatsapp" type="tel" inputmode="tel" value="${esc(o.cliente.whatsapp)}" placeholder="300 123 4567"></label>
      <div id="cli-previo"></div>
      <label class="lbl">Nombre *<input class="campo" name="c_nombre" value="${esc(o.cliente.nombre)}" autocapitalize="words" required></label>
      <label class="lbl sc">Correo (opcional)<input class="campo" name="c_correo" type="email" inputmode="email" value="${esc(o.cliente.correo)}"></label>
      <label class="lbl sc">Cédula (opcional)<input class="campo" name="c_documento" inputmode="numeric" value="${esc(o.cliente.documento)}"></label>
      <label class="lbl sc">Otro contacto (opcional)<input class="campo" name="c_otro" value="${esc(o.cliente.otro_contacto)}" placeholder="Ej. Hermana Laura 310 555 1234"></label>
      <p class="sec chico sc">El WhatsApp y el correo son opcionales: si el cliente deja su único celular, regístralo sin contacto o anota el de un familiar.</p>
    </section>
    <section data-paso="1" class="pila" hidden>
      <h2>Equipo</h2>
      ${chips('marca', [...MARCAS, ...extras], o.equipo.marca)}
      <label class="lbl">Marca (o toca una arriba)<input class="campo" name="e_marca" value="${esc(o.equipo.marca)}" autocapitalize="words"></label>
      <label class="lbl">Modelo<input class="campo" name="e_modelo" value="${esc(o.equipo.modelo)}" placeholder="Ej. Galaxy A52, iPhone 13"></label>
      <label class="lbl sc">Color<input class="campo" name="e_color" value="${esc(o.equipo.color)}"></label>
      <label class="lbl sc">IMEI o serie<input class="campo" name="e_imei" inputmode="numeric" value="${esc(o.equipo.imei)}" placeholder="Marca *#06# en el equipo"></label>
      <h3 class="sc">Accesorios que deja</h3>
      <div class="sc">${chips('accesorios', ACCESORIOS, o.accesorios, true)}</div>
      <div class="dos sc">
        <label class="lbl">SIM<select class="campo" name="sim">${['No deja', 'Deja SIM', 'Deja 2 SIM'].map((v) => `<option ${o.sim === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="lbl">Memoria<select class="campo" name="memoria">${['No deja', 'Deja memoria'].map((v) => `<option ${o.memoria === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
    </section>
    <section data-paso="2" class="pila" hidden>
      <h2 class="sc">Estado al recibir</h2>
      ${CHEQUEO.map(([k, t, ops]) => `<div class="chequeo sc"><span>${t}</span>${chips('r_' + k, ops, M.normalizarChequeo(o.recepcion[k]))}</div>`).join('')}
      <label class="lbl sc">Observaciones<textarea class="campo" name="r_obs" rows="2">${esc(o.recepcion.observaciones)}</textarea></label>
      <h3>Fotos del equipo (opcional)</h3>
      <div class="fotos" id="fotos-nuevas"></div>
      <label class="btn sec">${icono('camara')} Tomar o elegir fotos<input type="file" accept="image/*" multiple hidden id="in-fotos"></label>
    </section>
    <section data-paso="3" class="pila" hidden>
      <h2>Desbloqueo</h2>
      ${chips('d_tipo', [['ninguno', 'Sin clave'], ['pin', 'PIN'], ['contrasena', 'Contraseña'], ['patron', 'Patrón']], o.desbloqueo?.tipo || 'ninguno')}
      ${previa?.desbloqueo?.cifrado ? '<p class="sec chico">Ya hay una clave guardada (cifrada). Escribe o dibuja una nueva solo si quieres cambiarla.</p>' : ''}
      <div id="d-texto" hidden><input class="campo grande" name="d_valor" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Escribe la clave"></div>
      <div id="d-patron" hidden><div class="patron" id="patron"></div><p class="sec chico centro" id="patron-txt">Dibuja el patrón con el dedo. El punto grande marca el inicio.</p><button type="button" class="btn sec chico" id="patron-limpiar">Borrar patrón</button></div>
      <p class="sec chico">${icono('candado')} Se guarda cifrada con el PIN de seguridad del taller.</p>
    </section>
    <section data-paso="4" class="pila" hidden>
      <h2>Falla reportada</h2>
      ${chips('fallas', FALLAS, o.fallas || [], true)}
      <textarea class="campo" name="falla" rows="3" placeholder="Qué dice el cliente que le pasa">${esc(o.falla)}</textarea>
      <label class="lbl sc">Diagnóstico<textarea class="campo" name="diagnostico" rows="2">${esc(o.diagnostico)}</textarea></label>
      <label class="lbl sc">Repuestos<input class="campo" name="repuestos" value="${esc(o.repuestos)}"></label>
      <h3>Tiempo estimado</h3>
      <div class="chips envolver" id="atajos-fecha">
        <button type="button" class="chip" data-m="40">40 min</button><button type="button" class="chip" data-m="60">1 hora</button><button type="button" class="chip" data-m="120">2 horas</button>
        <button type="button" class="chip" data-h="hoy">Hoy 6 p. m.</button><button type="button" class="chip" data-h="24">Mañana</button><button type="button" class="chip" data-h="72">3 días</button>
        <button type="button" class="chip" data-otro>Otro tiempo…</button>
      </div>
      <div class="tiempo-otro" id="tiempo-otro" hidden>
        <input class="campo" id="t-cant" inputmode="numeric" placeholder="Ej. 90" aria-label="Cantidad">
        <div class="chips" id="t-unidad"><button type="button" class="chip on" data-u="1">minutos</button><button type="button" class="chip" data-u="60">horas</button><button type="button" class="chip" data-u="1440">días</button></div>
      </div>
      <label class="lbl">Entrega estimada <span class="sec chico">(o escoge fecha y hora)</span><input class="campo" type="datetime-local" name="fecha_estimada" value="${aInputFecha(o.fecha_estimada)}"></label>
      <p class="sec chico" id="t-falta"></p>
      <div class="dos">
        <label class="lbl">Valor a cobrar<input class="campo" name="monto" inputmode="numeric" value="${o.monto || ''}" placeholder="$"></label>
        <label class="lbl">Abono<input class="campo" name="abono" inputmode="numeric" value="${o.abono || ''}" placeholder="$" ${previa ? 'readonly title="Usa Registrar abono en la orden"' : ''}></label>
      </div>
      ${previa ? '<p class="sec chico">Los abonos se registran en la orden (botón Registrar abono) para que quede la forma de pago.</p>' : ''}
      <div class="dos sc">
        <label class="lbl">Invertido (opcional)<input class="campo" name="invertido" inputmode="numeric" value="${o.invertido || ''}" placeholder="Repuestos, $"></label>
        <label class="lbl">Garantía (días)<input class="campo" name="garantia_dias" inputmode="numeric" value="${o.garantia_dias ?? cfg.garantia_dias}"></label>
      </div>
      <div id="abono-metodo" class="pila" ${o.abono && !previa ? '' : 'hidden'}><span class="sec chico">¿Cómo pagó el abono?</span>${chips('metodo_abono', M.METODOS_PAGO, o.metodo_abono || 'Efectivo')}</div>
      <p class="sec chico" id="saldo"></p>
    </section>
    ${previa ? '' : `<section data-paso="5" class="pila" hidden>
      <h2>Condiciones</h2>
      <details class="condiciones-caja" ${rapido ? '' : 'open'}><summary>Ver las condiciones que acepta el cliente</summary><div class="condiciones" id="condiciones"></div></details>
      <label class="check"><input type="checkbox" name="acepta"> El cliente acepta las condiciones y autoriza el tratamiento de sus datos</label>
      <h3>Firma del cliente <span class="sec chico">(opcional)</span></h3>
      <canvas class="firma" id="firma"></canvas>
      <button type="button" class="btn sec chico" id="firma-limpiar">Borrar firma</button>
    </section>`}
    </form>
    <div class="barra-accion"><button class="btn sec" id="b-atras">Atrás</button><button class="btn" id="b-sig">Siguiente</button></div>`;

  const f = $('#f-ing', el);
  // marcas propias: llevan una × para quitarlas
  const grupoMarca = $('[data-chips="marca"]', el);
  const ponerX = (b) => { if (!b.querySelector('.chip-x')) b.insertAdjacentHTML('beforeend', '<span class="chip-x" role="button" aria-label="Quitar marca">×</span>'); };
  $$('.chip', grupoMarca).forEach((b) => { if (!conocida(b.dataset.v)) ponerX(b); });
  grupoMarca.addEventListener('click', async (e) => {
    const x = e.target.closest('.chip-x'); if (!x) return;
    e.stopPropagation();
    const b = x.closest('.chip'), m = b.dataset.v;
    b.remove();
    if (f.e_marca.value.trim().toLowerCase() === m.toLowerCase()) f.e_marca.value = '';
    const l = await db.meta('marcas_ocultas', []);
    if (!l.some((y) => y.toLowerCase() === m.toLowerCase())) await db.ponerMeta('marcas_ocultas', [...l, m]);
  }, true);
  const nombrePropio = (s) => s.trim().replace(/\s+/g, ' ').replace(/(^|\s)(\p{Ll})/gu, (t, a, c) => a + c.toUpperCase());
  f.e_marca.addEventListener('change', async () => {
    const m = nombrePropio(f.e_marca.value);
    $$('.chip', grupoMarca).forEach((c) => c.classList.remove('on'));
    if (!m) return;
    f.e_marca.value = m;
    let b = $$('.chip', grupoMarca).find((c) => c.dataset.v.toLowerCase() === m.toLowerCase());
    if (!b) {
      grupoMarca.insertAdjacentHTML('beforeend', `<button type="button" class="chip" data-v="${esc(m)}">${esc(m)}</button>`);
      b = grupoMarca.lastElementChild; ponerX(b);
      const l = await db.meta('marcas_ocultas', []);   // si se había quitado y se vuelve a escribir, vuelve
      await db.ponerMeta('marcas_ocultas', l.filter((y) => y.toLowerCase() !== m.toLowerCase()));
    }
    b.classList.add('on');
  });
  activarChips(el);

  // tipo de ingreso → orden anterior
  el.addEventListener('cambio', (e) => {
    const g = e.target.dataset.chips;
    if (g === 'tipo') $('#lbl-ant', el).hidden = leerChips(el, 'tipo') !== 'garantia';
    if (g === 'marca') f.e_marca.value = leerChips(el, 'marca');
    if (g === 'd_tipo') pintarDesbloqueo();
    if (g === 'fallas') {
      const sel = leerChips(el, 'fallas');
      const actual = f.falla.value.split(/\s*,\s*/).filter((x) => x && !FALLAS.includes(x));
      f.falla.value = [...sel, ...actual].join(', ');
    }
  });

  // cliente conocido por WhatsApp
  f.c_whatsapp.addEventListener('change', async () => {
    const t = M.telefonoInternacional(f.c_whatsapp.value);
    if (!t || previa) return;
    const prev = (await N.lista('ordenes')).filter((x) => M.telefonoInternacional(x.cliente?.whatsapp) === t).sort((a, b) => b.recibido_en - a.recibido_en);
    if (!prev.length) return;
    const c = prev[0].cliente;
    $('#cli-previo', el).innerHTML = `<button type="button" class="aviso-cliente">Cliente conocido: <b>${esc(c.nombre)}</b> · ${prev.length} ${prev.length === 1 ? 'orden' : 'órdenes'}. Toca para usar sus datos.</button>`;
    $('#cli-previo button', el).onclick = () => {
      f.c_nombre.value = c.nombre || ''; f.c_correo.value = c.correo || ''; f.c_documento.value = c.documento || '';
      $('#cli-previo', el).innerHTML = '';
    };
  });

  // fotos
  const pintarFotos = () => {
    $('#fotos-nuevas', el).innerHTML = o.fotos_nuevas.map((b, i) => `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""><button type="button" data-q="${i}" aria-label="Quitar">×</button></div>`).join('');
  };
  $('#in-fotos', el).addEventListener('change', async (e) => {
    for (const a of e.target.files) o.fotos_nuevas.push(await comprimir(a));
    e.target.value = '';
    pintarFotos();
  });
  $('#fotos-nuevas', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (b) { o.fotos_nuevas.splice(+b.dataset.q, 1); pintarFotos(); }
  });

  // desbloqueo
  let patronCtl = null;
  function pintarDesbloqueo() {
    const t = leerChips(el, 'd_tipo') || 'ninguno';
    $('#d-texto', el).hidden = !(t === 'pin' || t === 'contrasena');
    $('#d-patron', el).hidden = t !== 'patron';
    f.d_valor.setAttribute('inputmode', t === 'pin' ? 'numeric' : 'text');
    f.d_valor.placeholder = t === 'pin' ? 'PIN del equipo' : 'Contraseña del equipo';
    if (t === 'patron' && !patronCtl) {
      patronCtl = dibujador($('#patron', el), (v) => {
        desbloqueoTexto = v; desbloqueoCambiado = true;
        $('#patron-txt', el).textContent = v ? `Patrón: ${v.split('-').length} puntos` : 'Dibuja el patrón con el dedo.';
      });
    }
  }
  f.d_valor.addEventListener('input', () => { desbloqueoTexto = f.d_valor.value; desbloqueoCambiado = true; });
  $('#patron-limpiar', el).addEventListener('click', () => patronCtl?.limpiar());
  pintarDesbloqueo();

  // fecha estimada
  const todos = (sel) => [...el.querySelectorAll(sel)];
  const falta = () => {   // "Listo en 1 h 20 min" para verlo de un vistazo
    const t = deInputFecha(f.fecha_estimada.value);
    const m = t ? Math.ceil((t - Date.now()) / 60000) : null;
    $('#t-falta', el).textContent = m == null ? '' : m <= 0 ? 'Esa hora ya pasó.'
      : `Listo en ${m >= 1440 ? Math.round(m / 1440) + ' día(s)' : m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'}`;
  };
  const marcar = (b) => todos('#atajos-fecha .chip').forEach((c) => c.classList.toggle('on', c === b));
  const enMinutos = (m) => { f.fecha_estimada.value = aInputFecha(Date.now() + m * 60000); falta(); };
  const otro = () => {
    const n = numero($('#t-cant', el).value);
    const u = Number($('#t-unidad .on', el)?.dataset.u || 1);
    if (n > 0) enMinutos(n * u);
  };
  $('#t-cant', el).addEventListener('input', otro);
  $('#t-unidad', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    todos('#t-unidad .chip').forEach((c) => c.classList.toggle('on', c === b)); otro();
  });
  f.fecha_estimada.addEventListener('input', () => { marcar(null); falta(); });
  if (!previa && !o.fecha_estimada) { enMinutos(60); marcar($('[data-m="60"]', el)); }   // lo normal: 1 hora
  else falta();
  $('#atajos-fecha', el).addEventListener('click', (e) => {
    const bo = e.target.closest('[data-otro]');
    if (bo) { marcar(bo); $('#tiempo-otro', el).hidden = false; $('#t-cant', el).focus(); return; }
    const bm = e.target.closest('[data-m]');
    if (bm) { $('#tiempo-otro', el).hidden = true; marcar(bm); enMinutos(Number(bm.dataset.m)); return; }
    const b = e.target.closest('[data-h]');
    if (!b) return;
    $('#tiempo-otro', el).hidden = true;
    marcar(b);
    let d = new Date();
    if (b.dataset.h === 'hoy') d.setHours(18, 0, 0, 0);
    else {
      d = new Date(Date.now() + Number(b.dataset.h) * 3600000);
      if (Number(b.dataset.h) >= 24) d.setHours(17, 0, 0, 0);
    }
    f.fecha_estimada.value = aInputFecha(d.getTime());
    falta();
  });
  const pintarSaldo = () => {
    const m = numero(f.monto.value), a = numero(f.abono.value), inv = numero(f.invertido.value);
    $('#saldo', el).textContent = m ? `Saldo: ${M.pesos(Math.max(0, m - a))}${inv ? ' · Ganancia estimada: ' + M.pesos(m - inv) : ''}` : '';
    if (!previa) $('#abono-metodo', el).hidden = !a;
  };
  ['monto', 'abono', 'invertido'].forEach((k) => f[k].addEventListener('input', pintarSaldo));
  pintarSaldo();

  // condiciones + firma
  const condicionesTexto = () => {
    const extra = [];
    if (leerChips(el, 'r_humedad').startsWith('Sí') || leerChips(el, 'r_humedad').startsWith('Indicador')) extra.push('Equipo mojado: el daño por líquido puede avanzar durante la revisión. No hay garantía sobre fallas distintas a la reparada y el equipo podría no volver a encender.');
    if (leerChips(el, 'r_enciende') === 'No') extra.push('El equipo no enciende: no fue posible revisar pantalla, cámaras, táctil ni otras funciones al recibirlo.');
    if (leerChips(el, 'tipo') === 'diagnostico') extra.push('Solo diagnóstico: el cliente decide si autoriza la reparación después de conocer el valor.');
    if (/leves|fuertes|doblado/i.test(leerChips(el, 'r_golpes')) || leerChips(el, 'r_pantalla') === 'Rota' || leerChips(el, 'r_tapa') === 'Rota') extra.push('Equipo golpeado: al abrirlo pueden aparecer daños ocultos. El taller no responde por fallas causadas por esos golpes.');
    if (leerChips(el, 'r_cuenta') === 'Activa sin acceso') extra.push('El equipo tiene una cuenta iCloud o Google activa sin acceso: algunas pruebas no se pueden hacer y el taller no responde por bloqueos de la cuenta.');
    return [...puntos(cfg.condiciones_ingreso), ...extra, ...puntos(cfg.garantia_condiciones).map((t) => 'Garantía: ' + t)];
  };

  const irA = (i) => {
    if (rapido) {
      $$('section[data-paso]', el).forEach((s) => { s.hidden = false; });   // en la 2 solo se ven las fotos
      $('#b-atras', el).textContent = 'Cancelar';
      $('#b-sig', el).textContent = 'Guardar ingreso';
      $('#condiciones', el).innerHTML = condicionesTexto().map((t) => `<p>${esc(t)}</p>`).join('');
      if (!firma) firma = panelFirma($('#firma', el));
      return;
    }
    paso = Math.max(0, Math.min(pasos.length - 1, i));
    $$('section[data-paso]', el).forEach((s) => { s.hidden = +s.dataset.paso !== paso; });
    $$('#pasos span', el).forEach((s) => s.classList.toggle('on', +s.dataset.i <= paso));
    $('#pasos span.on:last-of-type', el)?.scrollIntoView({ inline: 'center', block: 'nearest' });
    $('#b-atras', el).textContent = paso === 0 ? 'Cancelar' : 'Atrás';
    $('#b-sig', el).textContent = paso === pasos.length - 1 ? 'Guardar ingreso' : 'Siguiente';
    if (pasos[paso] === 'Firma') {
      $('#condiciones', el).innerHTML = condicionesTexto().map((t) => `<p>${esc(t)}</p>`).join('');
      if (!firma) firma = panelFirma($('#firma', el));
    }
    window.scrollTo(0, 0);
  };
  if (!previa) $('#firma-limpiar', el).addEventListener('click', () => firma?.limpiar());

  const validarPaso = () => {
    if (rapido) {   // en el rápido se revisa todo de una vez
      for (const p of [0, 1, 3, 5]) { paso = p; const e = validarUno(); if (e) { paso = 0; return e; } }
      paso = 0;
      return '';
    }
    return validarUno();
  };
  const validarUno = () => {
    if (paso === 0) {
      if (!f.c_nombre.value.trim()) return 'Escribe el nombre del cliente';
      if (f.c_correo.value && !/^\S+@\S+\.\S+$/.test(f.c_correo.value)) return 'Revisa el correo';
    }
    if (paso === 1 && !f.e_marca.value.trim() && !f.e_modelo.value.trim()) return 'Escribe al menos la marca o el modelo';
    if (paso === 3) {
      const t = leerChips(el, 'd_tipo') || 'ninguno';
      const base = previa || origen;   // al editar o en un reingreso, la clave ya guardada sirve
      const hayGuardada = base?.desbloqueo?.cifrado && base.desbloqueo.tipo === t;
      if (t !== 'ninguno' && !desbloqueoTexto && !hayGuardada) return t === 'patron' ? 'Dibuja el patrón' : 'Escribe la clave';
    }
    if (pasos[paso] === 'Firma' && !f.acepta.checked) return 'Marca que el cliente acepta las condiciones';
    return '';
  };

  $('#b-atras', el).addEventListener('click', () => (paso === 0 || rapido ? history.back() : irA(paso - 1)));
  $('#b-sig', el).addEventListener('click', async () => {
    const err = validarPaso();
    if (err) return toast(err, 'error');
    if (!rapido && paso < pasos.length - 1) return irA(paso + 1);
    const b = $('#b-sig', el);
    b.disabled = true;
    try { await guardarOrden(); } catch (e) {
      if (e.message !== 'cancelado') toast(e.message, 'error');
      b.disabled = false;
    }
  });
  $('#pasos', el).addEventListener('click', (e) => {
    const s = e.target.closest('[data-i]');
    if (s && +s.dataset.i < paso) irA(+s.dataset.i);
  });

  async function guardarOrden() {
    const ahora = N.ahora();
    const tipoDesb = leerChips(el, 'd_tipo') || 'ninguno';
    let desbloqueo = { tipo: 'ninguno' };
    if (tipoDesb !== 'ninguno') {
      if (desbloqueoCambiado && desbloqueoTexto) {
        const k = await clavePIN(null, { crearSiFalta: true });
        desbloqueo = { tipo: tipoDesb, cifrado: { ...(await C.cifrar(k.clave, desbloqueoTexto)), sal: k.sal } };
      } else desbloqueo = previa?.desbloqueo || (origen?.desbloqueo?.tipo === tipoDesb ? origen.desbloqueo : { tipo: 'ninguno' });
    }
    const recepcion = { observaciones: f.r_obs.value.trim() };
    for (const [k] of CHEQUEO) recepcion[k] = leerChips(el, 'r_' + k);
    const datos = {
      ...(previa || {}),
      tipo: leerChips(el, 'tipo') || 'reparacion',
      orden_anterior: f.orden_anterior.value.trim(),
      ...(origen ? { orden_anterior_id: origen.id, tecnico: o.tecnico || '' } : {}),
      cliente: { nombre: f.c_nombre.value.trim(), whatsapp: f.c_whatsapp.value.trim(), correo: f.c_correo.value.trim(), documento: f.c_documento.value.trim(), otro_contacto: f.c_otro.value.trim() },
      equipo: { marca: f.e_marca.value.trim(), modelo: f.e_modelo.value.trim(), color: f.e_color.value.trim(), imei: f.e_imei.value.trim() },
      accesorios: leerChips(el, 'accesorios'), sim: f.sim.value, memoria: f.memoria.value,
      recepcion, desbloqueo,
      falla: f.falla.value.trim(), fallas: leerChips(el, 'fallas'), diagnostico: f.diagnostico.value.trim(), repuestos: f.repuestos.value.trim(),
      fecha_estimada: deInputFecha(f.fecha_estimada.value),
      monto: numero(f.monto.value), abono: numero(f.abono.value), invertido: f.invertido.value ? numero(f.invertido.value) : null,
      garantia_dias: numero(f.garantia_dias.value),
    };
    delete datos.fotos_nuevas;
    if (!previa) {
      const n = await N.siguienteNumero('orden');
      Object.assign(datos, {
        id: N.id(), numero: numeroOrden(N.estado.dispositivo.letra, n, cfg.prefijo || ''), estado: 'recibido',
        recibido_en: ahora, recibido_por: N.estado.dispositivo.nombre, acepto_condiciones: true,
        condiciones: condicionesTexto().join('\n'),
      });
    }
    const guardada = await N.guardar('ordenes', datos);
    for (const blob of o.fotos_nuevas) await N.guardarImagen(blob, { tabla: 'ordenes', id: guardada.id }, 'recepcion');
    if (!previa) {
      if (firma && !firma.vacio) await N.guardarImagen(await firma.png(), { tabla: 'ordenes', id: guardada.id }, 'firma');
      // un solo evento por el ingreso (con el abono, si dejó)
      const metodo = leerChips(el, 'metodo_abono') || 'Efectivo';
      await N.guardar('eventos', {
        orden_id: guardada.id, tipo: 'estado', estado: 'recibido', fecha: ahora, autor: N.estado.dispositivo.nombre,
        texto: datos.abono ? `Equipo recibido · abonó ${M.pesos(datos.abono)} (${metodo})` : 'Equipo recibido',
        ...(datos.abono ? { pago_monto: datos.abono, pago_metodo: metodo } : {}),
      });
      if (origen) {   // la orden anterior queda marcada como reingreso, con el enlace a la nueva
        const ant = await db.obtener('ordenes', origen.id);
        await N.guardar('ordenes', { ...ant, estado: 'reingreso', reingreso_id: guardada.id, reingreso_numero: guardada.numero, reingreso_en: ahora });
        await N.guardar('eventos', { orden_id: origen.id, tipo: 'estado', estado: 'reingreso', fecha: ahora, autor: N.estado.dispositivo.nombre,
          texto: `Reingreso por garantía: orden ${guardada.numero}${datos.falla ? ' · ' + datos.falla : ''}` });
      }
      toast(`Orden ${guardada.numero} guardada`, 'ok');
      location.replace(`#/orden/${guardada.id}?nuevo=1`);
    } else {
      if (JSON.stringify(sinMeta(previa)) !== JSON.stringify(sinMeta(guardada))) {
        await N.guardar('eventos', { orden_id: guardada.id, tipo: 'edicion', texto: 'Datos de la orden editados', fecha: ahora, autor: N.estado.dispositivo.nombre });
      }
      toast('Cambios guardados', 'ok');
      history.back();
    }
  }
  irA(0);
}

const sinMeta = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_') && !['actualizado', 'por'].includes(k)));

// ====================== DETALLE ======================
export async function vistaOrden(el, id, q = new URLSearchParams()) {
  const o = await db.obtener('ordenes', id);
  if (!o || o.borrado) { el.innerHTML = '<div class="vacio">Esta orden no existe en este celular.</div>'; titulo('Orden', true); return; }
  titulo(`Orden ${o.numero}`, true);
  const cfg = await N.config();
  const eventos = (await N.lista('eventos')).filter((e) => e.orden_id === id).sort((a, b) => b.fecha - a.fecha);
  const fotos = await N.fotosDe(id);
  const atrasada = M.ESTADOS_ABIERTOS.includes(o.estado) && o.fecha_estimada && o.fecha_estimada < N.ahora();
  const eq = [o.equipo?.marca, o.equipo?.modelo, o.equipo?.color].filter(Boolean).join(' ');
  const rec = o.recepcion || {};
  const recTxt = CHEQUEO.filter(([k]) => rec[k]).map(([k, t]) => `<li><span>${t}</span><b class="${/rota|no|mojado|activ|falla|golpes f|doblado|sin/i.test(rec[k]) && !/^no$|no tiene/i.test(rec[k]) ? 'naranja' : ''}">${esc(rec[k])}</b></li>`).join('');
  const reps = (await N.lista('repuestos')).filter((r) => r.orden_id === id).sort((a, b) => b.fecha - a.fecha);
  const mg = margenOrden(o, reps);
  const conInversion = reps.length || (o.invertido != null && o.invertido !== '');
  const dobles = entregasDobles(eventos).get(id) || [];
  const sinReflejar = entregaSinReflejar(o, eventos);
  const conPago = eventos.filter((e) => Number(e.pago_monto) > 0 && !e.borrado).sort((a, b) => a.fecha - b.fecha);
  const filaPago = (e) => `<li class="${e.pago_anulado ? 'pago-quitado' : ''}"><span><span><b>${esc(M.pesos(e.pago_monto))}</b> · ${esc(e.pago_metodo || 'Efectivo')}</span><small>${esc(M.fecha(e.fecha))}${e.autor ? ' · ' + esc(e.autor) : ''}${e.pago_anulado ? ' · Quitado: ' + esc(e.pago_anulado_motivo || '') : ''}</small></span>${e.pago_anulado ? '' : `<button type="button" class="btn sec chico peligro" data-quitar="${esc(e.id)}">Quitar</button>`}</li>`;

  el.innerHTML = `
    <div class="cabecera-orden">
      <span class="estado grande e-${esc(o.estado)}">${esc(M.ESTADOS[o.estado])}</span>
      ${o.estado === 'demorado' && o.motivo_demora ? `<p class="sec">Motivo: ${esc(o.motivo_demora)}</p>` : ''}
      <p class="${atrasada ? 'rojo' : 'sec'}">${icono('reloj')} ${o.fecha_estimada ? (atrasada ? 'Atrasado: era para ' : 'Entrega estimada: ') + esc(M.fecha(o.fecha_estimada)) : 'Sin fecha estimada'}</p>
      <p class="sec tecnico">${icono('tecnico', 'mini')} Técnico: <b class="${o.tecnico ? '' : 'naranja'}">${esc(o.tecnico || 'sin asignar')}</b> <button type="button" class="btn sec chico" id="b-tecnico">${o.tecnico ? 'Cambiar' : 'Asignar'}</button></p>
      ${o.tipo && o.tipo !== 'reparacion' ? `<p class="etiqueta">${esc(TIPOS.find((t) => t[0] === o.tipo)?.[1] || o.tipo)}${o.orden_anterior ? ' · Orden anterior ' + (o.orden_anterior_id ? `<a class="enlace" href="#/orden/${esc(o.orden_anterior_id)}">${esc(o.orden_anterior)}</a>` : esc(o.orden_anterior)) : ''}</p>` : ''}
    </div>
    ${o.estado === 'anulado' ? `<div class="caja-anulado">
      <b>Ingreso anulado</b>
      <p>${esc(M.fecha(o.anulado_en))}${o.anulado_por ? ' · ' + esc(o.anulado_por) : ''}</p>
      <p>Motivo: ${esc(o.motivo_anulacion || '—')}</p>
      <p class="sec chico">No cuenta en nada (inicio, avisos, métricas ni cierre del día). Queda guardado en el Registro de ingresos.</p>
      <button class="btn" id="b-restaurar">Restaurar este ingreso</button>
    </div>` : `<div class="fila-botones">
      <button class="btn" id="b-estado">Cambiar estado</button>
      <button class="btn sec" id="b-msg">${icono('wa')} Mensaje</button>
    </div>`}
    ${!sinReflejar && (M.ESTADOS_ABIERTOS.includes(o.estado) || M.esListo(o.estado)) ? `<button class="btn ${M.esListo(o.estado) ? '' : 'sec'}" id="b-entregar">Entregar y registrar pago</button>` : ''}
    ${o.estado === 'entregado' ? `<button class="btn sec" id="b-reingreso">${icono('tecnico')} Reingreso por garantía</button>` : ''}
    ${o.reingreso_id ? `<a class="btn sec" href="#/orden/${esc(o.reingreso_id)}">Ver el reingreso ${esc(o.reingreso_numero || '')}</a>` : ''}
    ${o.estado === 'entregado' && o.pago_final ? `<p class="sec chico centro">Pagado ${esc(M.pesos(o.pago_final.monto))} en ${esc(o.pago_final.metodo)} · ${esc(M.fecha(o.entregado_en))}</p>` : ''}
    ${sinReflejar ? `<div class="caja-doble">
      <b>${icono('avisos')} Este equipo ya se entregó</b>
      <p>El historial dice que se entregó el ${esc(M.fecha(sinReflejar.entrega.fecha))}${sinReflejar.entrega.autor ? ' (' + esc(sinReflejar.entrega.autor) + ')' : ''}${pagoVigente(sinReflejar.entrega) ? ` con pago de ${esc(M.pesos(sinReflejar.entrega.pago_monto))} en ${esc(sinReflejar.entrega.pago_metodo || 'Efectivo')}` : ''}, pero aparece como “${esc(M.ESTADOS[o.estado] || o.estado)}”. Pasó porque otro celular mandó una copia vieja.</p>
      <button type="button" class="btn" id="b-corregir">Corregir: dejarlo entregado${sinReflejar.abono !== (Number(o.abono) || 0) ? ' · abono ' + esc(M.pesos(sinReflejar.abono)) : ''}</button>
    </div>` : ''}
    ${dobles.length ? `<div class="caja-doble">
      <b>${icono('avisos')} Se entregó ${dobles.length} veces</b>
      <p>Dos celulares registraron la entrega (uno estaba sin conexión). Revisa cuál pago es el de verdad y quita el otro: deja de sumar en métricas y en el cierre.</p>
      <ul class="pagos-orden">${dobles.map((e) => `<li><span><b>${pagoVigente(e) ? esc(M.pesos(e.pago_monto)) + ' · ' + esc(e.pago_metodo || 'Efectivo') : 'Sin pago'}</b><small>${esc(M.fecha(e.fecha))}${e.autor ? ' · ' + esc(e.autor) : ''}</small></span><button type="button" class="btn sec chico peligro" data-quitar="${esc(e.id)}" data-doble="1">Este no es</button></li>`).join('')}</ul>
    </div>` : ''}
    <div class="rejilla">
    <div class="tarjeta-plana">
      <h3>${esc(o.cliente?.nombre)}</h3>
      <p class="sec">${[o.cliente?.whatsapp, o.cliente?.correo].filter(Boolean).map(esc).join(' · ') || 'Sin contacto (dejó su único celular)'}</p>
      ${o.cliente?.otro_contacto ? `<p class="sec">Otro contacto: ${esc(o.cliente.otro_contacto)}</p>` : ''}
      ${o.cliente?.whatsapp ? `<a class="btn sec chico" href="tel:${esc(o.cliente.whatsapp.replace(/\s/g, ''))}">Llamar</a>` : ''}
    </div>
    <div class="tarjeta-plana">
      <h3>${esc(eq || 'Equipo')}</h3>
      ${o.equipo?.imei ? `<p class="sec">IMEI/serie: <span class="mono">${esc(o.equipo.imei)}</span></p>` : ''}
      ${o.accesorios?.length || o.sim !== 'No deja' || o.memoria !== 'No deja' ? `<p class="sec">Deja: ${esc([...(o.accesorios || []), o.sim !== 'No deja' ? o.sim : '', o.memoria !== 'No deja' ? o.memoria : ''].filter(Boolean).join(', ') || 'nada')}</p>` : ''}
      ${recTxt ? `<ul class="lista-datos">${recTxt}</ul>` : ''}
      ${rec.observaciones ? `<p class="sec">Obs.: ${esc(rec.observaciones)}</p>` : ''}
    </div>
    ${o.desbloqueo?.tipo && o.desbloqueo.tipo !== 'ninguno' ? `<div class="tarjeta-plana">
      <h3>${icono('candado')} Desbloqueo: ${esc({ pin: 'PIN', contrasena: 'Contraseña', patron: 'Patrón' }[o.desbloqueo.tipo])}</h3>
      ${o.desbloqueo.cifrado ? `<div id="desb"></div><div class="fila-botones"><button class="btn sec chico" id="b-ver">Ver (pide PIN)</button><button class="btn sec chico" id="b-borrar-clave">Borrar clave</button></div>` : '<p class="sec">Clave borrada.</p>'}
    </div>` : ''}
    <div class="tarjeta-plana">
      <h3>Falla y diagnóstico</h3>
      <p>${esc(o.falla || '—')}</p>
      ${o.diagnostico ? `<p class="sec">Diagnóstico: ${esc(o.diagnostico)}</p>` : ''}
      ${M.problemasDe(o).length ? `<p class="sec">Otros problemas:</p><ul class="problemas-orden sec">${M.problemasDe(o).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${M.intentosDe(o).length ? `<p class="sec">Lo que se ha intentado:</p><ol class="intentos">${M.intentosDe(o).map((i) => `<li><span class="tachado">${esc(i.antes || '—')}</span> <span class="rojo">· ${esc(i.que_paso || 'No funcionó')}</span>${i.detalle ? `<small class="sec"> · ${esc(i.detalle)}</small>` : ''}<br><small class="sec">${esc(M.fecha(i.fecha))}${i.autor ? ' · ' + esc(i.autor) : ''}${i.monto !== i.monto_antes ? ` · valor ${esc(M.pesos(i.monto_antes))} → ${esc(M.pesos(i.monto))}` : ''}</small></li>`).join('')}</ol>` : ''}
      ${o.estado === 'diagnosticado' ? `<button class="btn sec" id="b-diag">Corregir diagnóstico o valor</button>` : ''}
      ${['diagnosticado', 'esperando_repuesto', 'en_reparacion', 'demorado', 'listo', 'sin_reclamar'].includes(o.estado) ? `<button class="btn sec" id="b-plan">No funcionó: probar otra cosa</button>` : ''}
      ${o.repuestos ? `<p class="sec">Repuestos: ${esc(o.repuestos)}</p>` : ''}
    </div>
    <div class="tarjeta-plana">
      <h3>Valor</h3>
      <dl class="datos">
        <dt>Valor</dt><dd>${o.monto ? M.pesos(o.monto) : 'Por definir'}</dd>
        <dt>Abono</dt><dd>${M.pesos(o.abono)}</dd>
        <dt>Saldo</dt><dd class="${M.saldo(o) ? 'naranja' : ''}">${M.pesos(M.saldo(o))}</dd>
        ${conInversion ? `<dt>Invertido${reps.length ? ' (con repuestos)' : ''}</dt><dd>${M.pesos(mg.invertido)}</dd><dt>Ganancia</dt><dd class="${mg.ganancia < 0 ? 'rojo' : ''}">${M.pesos(mg.ganancia)}${mg.porcentaje != null ? ` · ${mg.porcentaje}%` : ''}</dd>` : ''}
        <dt>Garantía</dt><dd>${Number(o.garantia_dias) || 0} días</dd>
      </dl>
      ${(o.ajustes_precio || []).length ? `<div class="ajustes"><span class="sec chico">Cambios de precio${o.monto_original != null ? ' · precio inicial ' + esc(M.pesos(o.monto_original)) : ''}</span>${o.ajustes_precio.map((a) => `<p class="chico">${esc(textoAjuste(a))}<small class="sec"> · ${esc(M.fecha(a.fecha))}${a.autor ? ' · ' + esc(a.autor) : ''}</small></p>`).join('')}</div>` : ''}
      ${o.estado !== 'entregado' && o.estado !== 'anulado' ? '<button class="btn sec chico" id="b-precio">Cambiar precio (agregado, descuento)</button>' : ''}
      ${conPago.length ? `<span class="sec chico">Pagos</span><ul class="pagos-orden">${conPago.map(filaPago).join('')}</ul>` : ''}
      ${M.saldo(o) > 0 && o.estado !== 'entregado' ? '<button class="btn sec chico" id="b-abono">Registrar abono</button>' : ''}
    </div>
    <div class="tarjeta-plana" id="o-reps">
      <div class="t-fila"><h3>Repuestos</h3><button class="btn chico" id="b-repuesto">+ Repuesto</button></div>
      ${listaRepuestos(reps, { conOrden: false })}
      ${reps.length ? `<p class="sec chico">Total en repuestos: ${M.pesos(mg.repuestos)}</p>` : '<p class="sec chico">Si sales a comprarlo, regístralo aquí: cuánto costó, dónde, a quién y la foto. Les llega a los del taller.</p>'}
    </div>
    <div class="tarjeta-plana">
      <h3>Fotos</h3>
      <div class="fotos" id="fotos">${fotos.map((f) => `<div class="foto" data-fid="${esc(f.id)}"><span class="cargando"></span><small>${esc({ recepcion: 'Al recibir', firma: 'Firma', novedad: 'Novedad', entrega: 'Entrega' }[f.tipo] || f.tipo)}</small></div>`).join('') || '<p class="sec">Sin fotos.</p>'}</div>
      <label class="btn sec chico">${icono('camara')} Agregar fotos<input type="file" accept="image/*" multiple hidden id="in-fotos-o"></label>
    </div>
    <div class="tarjeta-plana">
      <div class="t-fila"><h3>Historial</h3><button class="btn chico" id="b-novedad">+ Novedad</button></div>
      <ol class="historial">${eventos.map((e) => `<li class="h-${esc(e.tipo)}"><b class="${e.pago_anulado || e.entrega_duplicada ? 'tachado' : ''}">${e.tipo === 'mensaje' ? icono('wa', 'mini') + ' ' : ''}${esc(e.texto)}</b><small>${esc(M.fecha(e.fecha))}${e.autor ? ' · ' + esc(e.autor) : ''}</small></li>`).join('')}</ol>
    </div>
    </div>
    <div class="fila-botones"><a class="btn sec" href="#/orden/${esc(o.id)}/editar">${icono('editar')} Editar datos</a>${o.estado !== 'anulado' ? '<button class="btn sec peligro" id="b-anular">Anular ingreso</button>' : ''}</div>
    <p class="sec chico centro">Recibido ${esc(M.fecha(o.recibido_en))}${o.recibido_por ? ' por ' + esc(o.recibido_por) : ''}${o._sucio ? ' · pendiente por subir al PC' : ''}</p>`;

  // fotos (se cargan del celular o del PC)
  for (const div of $$('[data-fid]', el)) {
    N.imagen(div.dataset.fid).then((b) => {
      if (!b) { div.querySelector('.cargando').textContent = 'No disponible'; return; }
      const url = URL.createObjectURL(b);
      div.insertAdjacentHTML('afterbegin', `<img src="${url}" alt="">`);
      div.querySelector('.cargando')?.remove();
      div.onclick = () => hoja(`<img class="foto-grande" src="${url}" alt=""><button class="btn sec" data-cerrar>Cerrar</button>`);
    });
  }
  $('#in-fotos-o', el).addEventListener('change', async (e) => {
    for (const a of e.target.files) await N.guardarImagen(await comprimir(a), { tabla: 'ordenes', id }, 'novedad');
    toast('Fotos guardadas', 'ok');
    vistaOrden(el, id);
  });

  activarLista($('#o-reps', el), () => vistaOrden(el, id));
  $('#b-repuesto', el).addEventListener('click', async () => { if (await formRepuesto({ orden: o })) vistaOrden(el, id); });
  $('#b-estado', el)?.addEventListener('click', () => cambiarEstado(o, el));
  $('#b-tecnico', el).addEventListener('click', async () => { if (await elegirTecnico(o)) vistaOrden(el, id); });
  $('#b-anular', el)?.addEventListener('click', async () => {
    const motivo = await pedirTexto(`¿Por qué se anula ${o.numero}?`, { placeholder: 'Ej. ingreso de prueba, se registró dos veces, el cliente no lo dejó', boton: 'Anular ingreso' });
    if (motivo == null) return;
    if (!motivo.trim()) return toast('Escribe el motivo para anularlo', 'error');
    const actual = await db.obtener('ordenes', o.id);
    const ahora = N.ahora(), quien = N.estado.dispositivo?.nombre || '';
    await N.guardar('ordenes', { ...actual, estado: 'anulado', estado_antes: actual.estado, anulado_en: ahora, anulado_por: quien, motivo_anulacion: motivo.trim() });
    await N.guardar('eventos', { orden_id: o.id, tipo: 'anulado', fecha: ahora, autor: quien, texto: `Ingreso anulado: ${motivo.trim()}` });
    toast(`${o.numero} anulado. Queda en el Registro de ingresos.`, 'ok');
    vistaOrden(el, o.id);
  });
  $('#b-restaurar', el)?.addEventListener('click', async () => {
    const actual = await db.obtener('ordenes', o.id);
    const volver = actual.estado_antes && actual.estado_antes !== 'anulado' ? actual.estado_antes : 'recibido';
    if (!(await confirmar(`¿Restaurar ${o.numero}? Vuelve a "${M.ESTADOS[volver]}" y cuenta otra vez en todo.`, 'Restaurar'))) return;
    const ahora = N.ahora(), quien = N.estado.dispositivo?.nombre || '';
    await N.guardar('ordenes', { ...actual, estado: volver, restaurado_en: ahora, restaurado_por: quien });
    await N.guardar('eventos', { orden_id: o.id, tipo: 'restaurado', fecha: ahora, autor: quien, texto: `Ingreso restaurado (${M.ESTADOS[volver]})` });
    toast(`${o.numero} restaurado`, 'ok');
    vistaOrden(el, o.id);
  });
  $('#b-msg', el)?.addEventListener('click', () => abrirMensajeria({ tipo: 'orden', registro: o, plantilla: M.plantillaPorEstado(o.estado) }));
  $('#b-reingreso', el)?.addEventListener('click', async () => {
    if (await confirmar(`¿Registrar un reingreso por garantía de ${o.numero}? Se copian el cliente y el equipo; anotas la falla nueva.`, 'Sí, registrar')) location.hash = `#/ingreso/completo?garantia=${o.id}`;
  });
  $('#b-entregar', el)?.addEventListener('click', () => entregar(o, () => vistaOrden(el, id)));
  $('#b-novedad', el).addEventListener('click', () => novedad(o, el));
  $('#b-precio', el)?.addEventListener('click', async () => {
    const actual = await db.obtener('ordenes', id);
    const aj = await pedirPrecio(actual);
    if (!aj) return;
    const ahora = N.ahora(), quien = N.estado.dispositivo?.nombre || '';
    const ajuste = { ...aj, fecha: ahora, autor: quien };
    await N.guardar('ordenes', {
      ...actual, monto: aj.despues,
      monto_original: actual.monto_original ?? (Number(actual.monto) || 0),
      ajustes_precio: [...(actual.ajustes_precio || []), ajuste],
    });
    await N.guardar('eventos', { orden_id: id, tipo: 'precio', fecha: ahora, autor: quien, texto: textoAjuste(ajuste) });
    toast(`Nuevo valor: ${M.pesos(aj.despues)}`, 'ok');
    vistaOrden(el, id);
  });
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-quitar]');
    if (!b) return;
    const e = eventos.find((x) => x.id === b.dataset.quitar);
    if (e && (await quitarPago(id, e, !!b.dataset.doble))) vistaOrden(el, id);
  });
  $('#b-plan', el)?.addEventListener('click', () => cambiarPlan(id, el));
  $('#b-diag', el)?.addEventListener('click', async () => {
    const actual = await db.obtener('ordenes', id);
    const d = await pedirDiagnostico(actual);
    if (!d) return;
    await N.guardar('ordenes', { ...actual, ...d });
    await N.guardar('eventos', { orden_id: id, tipo: 'edicion', fecha: N.ahora(), autor: N.estado.dispositivo?.nombre || '', texto: `Diagnóstico corregido: ${d.diagnostico}${d.monto ? ' · total ' + M.pesos(d.monto) : ''}` });
    await vistaOrden(el, id);
    if (M.tieneContacto(actual.cliente) && await confirmar('Diagnóstico guardado. ¿Mandarle al cliente el diagnóstico corregido?', 'Mandar', 'No')) {
      abrirMensajeria({ tipo: 'orden', registro: await db.obtener('ordenes', id), plantilla: 'diagnostico' });
    }
  });
  $('#b-corregir', el)?.addEventListener('click', async () => {
    const actual = await db.obtener('ordenes', id);
    const evs = (await N.lista('eventos')).filter((e) => e.orden_id === id);
    const r = entregaSinReflejar(actual, evs);
    if (!r) return vistaOrden(el, id);
    const e = r.entrega, quien = N.estado.dispositivo?.nombre || '';
    await N.guardar('ordenes', {
      ...actual, estado: 'entregado', entregado_en: e.fecha, abono: r.abono,
      ...(pagoVigente(e) ? { pago_final: { monto: Number(e.pago_monto), metodo: e.pago_metodo || 'Efectivo', fecha: e.fecha } } : {}),
    });
    await N.guardar('eventos', { orden_id: id, tipo: 'correccion', fecha: N.ahora(), autor: quien, texto: `Corregido: vuelve a Entregado (lo había cambiado una copia vieja de otro celular)` });
    toast(`${actual.numero} corregido: entregado`, 'ok');
    vistaOrden(el, id);
  });
  $('#b-abono', el)?.addEventListener('click', async () => {
    const pago = await pedirPago('Registrar abono', M.saldo(o), { sugerir: false });
    if (!pago) return;
    const actual = await db.obtener('ordenes', id);
    await N.guardar('ordenes', { ...actual, abono: (Number(actual.abono) || 0) + pago.monto });
    await N.guardar('eventos', { orden_id: id, tipo: 'pago', texto: `Abono de ${M.pesos(pago.monto)} (${pago.metodo})`, pago_monto: pago.monto, pago_metodo: pago.metodo, fecha: N.ahora(), autor: N.estado.dispositivo.nombre });
    toast('Abono registrado', 'ok');
    vistaOrden(el, id);
  });
  $('#b-ver', el)?.addEventListener('click', async () => {
    try {
      const ci = o.desbloqueo.cifrado;
      const k = await clavePIN(ci.sal);
      const txt = await C.descifrar(k.clave, ci);
      const caja = $('#desb', el);
      if (o.desbloqueo.tipo === 'patron') {
        caja.innerHTML = `<div class="patron chico"></div><p class="sec chico centro">${esc(txt)}</p>`;
        mostrarPatron(caja.querySelector('.patron'), txt);
      } else caja.innerHTML = `<p class="clave mono">${esc(txt)}</p>`;
      setTimeout(() => { caja.innerHTML = ''; }, 60000);
    } catch (e) {
      if (e.message !== 'cancelado') toast(e.name === 'OperationError' ? 'PIN incorrecto' : e.message, 'error');
    }
  });
  $('#b-borrar-clave', el)?.addEventListener('click', async () => {
    if (!(await confirmar('¿Borrar la clave de desbloqueo de este equipo? Recomendado al entregarlo.'))) return;
    await N.guardar('ordenes', { ...(await db.obtener('ordenes', id)), desbloqueo: { tipo: o.desbloqueo.tipo } });
    vistaOrden(el, id);
  });

  if (q.get('nuevo')) {
    history.replaceState(null, '', '#/orden/' + id);
    if (M.tieneContacto(o.cliente) && (await confirmar(`Orden ${o.numero} guardada. ¿Enviarle el comprobante al cliente ahora?`, 'Enviar', 'No, después'))) {
      abrirMensajeria({ tipo: 'orden', registro: o, plantilla: 'recibido' });
    }
  }
  if (q.get('enviar')) {
    history.replaceState(null, '', '#/orden/' + id);
    abrirMensajeria({ tipo: 'orden', registro: o, plantilla: q.get('enviar') });
  }
  if (q.get('demorar')) {
    history.replaceState(null, '', '#/orden/' + id);
    ponerEstado(o, 'demorado', el);
  }
}

function cambiarEstado(o, el) {
  const { el: h, cerrar } = hoja(`<h3>Cambiar estado</h3><div class="estados">${Object.entries(M.ESTADOS).filter(([k]) => k !== 'anulado').map(([k, t]) => `<button class="btn-estado e-${k} ${o.estado === k ? 'actual' : ''}" data-e="${k}">${t}</button>`).join('')}</div>`);
  h.addEventListener('click', (e) => {
    const b = e.target.closest('[data-e]');
    if (!b) return;
    cerrar();
    ponerEstado(o, b.dataset.e, el);
  });
}

/** Nombres de técnicos conocidos: los celulares emparejados y los que ya aparecen en las órdenes. */
export async function tecnicosConocidos() {
  const nombres = new Set((await N.equipo()).filter((d) => !d.revocado).map((d) => d.nombre));
  for (const o of await N.lista('ordenes')) for (const n of [o.tecnico, o.recibido_por]) if (n) nombres.add(n);
  if (N.estado.dispositivo?.nombre) nombres.add(N.estado.dispositivo.nombre);
  return [...nombres].sort((a, b) => a.localeCompare(b));
}

/** Hoja para decir qué técnico arregla el equipo. Devuelve true si cambió. */
export async function elegirTecnico(o) {
  const nombres = await tecnicosConocidos();
  return new Promise((ok) => {
    let listo = false;
    const { el, cerrar } = hoja(`<h3>¿Quién arregla este equipo?</h3>
      <p class="sec chico">${esc(o.numero)} · ${esc([o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' '))}</p>
      <div class="chips envolver">${nombres.map((n) => `<button type="button" class="chip ${n === o.tecnico ? 'on' : ''}" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
      <form class="pila"><label class="lbl">U otro nombre<input class="campo" name="n" value="${esc(o.tecnico || '')}" maxlength="40" placeholder="Nombre del técnico"></label>
      <button class="btn">Guardar técnico</button></form>`, { alCerrar: () => { if (!listo) ok(false); } });
    const f = $('form', el);
    el.addEventListener('click', (e) => { const c = e.target.closest('[data-n]'); if (c) { f.n.value = c.dataset.n; f.requestSubmit(); } });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const n = f.n.value.trim();
      listo = true; cerrar();
      const actual = await db.obtener('ordenes', o.id);
      if (!n || n === actual.tecnico) return ok(false);
      await N.guardar('ordenes', { ...actual, tecnico: n });
      await N.guardar('eventos', { orden_id: o.id, tipo: 'tecnico', texto: `Técnico: ${n}`, fecha: N.ahora(), autor: N.estado.dispositivo?.nombre });
      toast(`Técnico: ${n}`, 'ok');
      ok(true);
    });
  });
}

/** ¿Cuánto más se demora? Minutos, horas o días; devuelve la nueva fecha estimada o null. */
const TIPOS_AJUSTE = [['agregado', 'Se le agregó algo'], ['descuento', 'Descuento'], ['cambio', 'Cambió el precio']];
export function textoAjuste(a) {
  const dif = a.despues - a.antes;
  const cuanto = `${dif >= 0 ? '+' : '−'}${M.pesos(Math.abs(dif))}`;
  const que = a.tipo === 'agregado' ? `Se agregó${a.motivo ? ': ' + a.motivo : ''}` : a.tipo === 'descuento' ? `Descuento${a.porcentaje ? ' del ' + a.porcentaje + '%' : ''}${a.motivo ? ' (' + a.motivo + ')' : ''}` : `Cambió el precio${a.motivo ? ': ' + a.motivo : ''}`;
  return `${que} · ${cuanto} · de ${M.pesos(a.antes)} a ${M.pesos(a.despues)}`;
}

function pedirPrecio(o) {
  return new Promise((listo) => {
    const antes = Number(o.monto) || 0, abonado = Number(o.abono) || 0;
    let tipo = antes ? 'agregado' : 'cambio', unidad = 'pesos', res = null, aceptado = false;
    const { el: h, cerrar } = hoja(`
      <h3>Cambiar el precio</h3>
      <p class="sec">Valor actual: <b>${antes ? esc(M.pesos(antes)) : 'por definir'}</b>${abonado ? ' · abonó ' + esc(M.pesos(abonado)) : ''}</p>
      <div class="chips envolver" id="p-tipo">${TIPOS_AJUSTE.map(([k, t]) => `<button type="button" class="chip ${k === tipo ? 'on' : ''}" data-t="${k}">${t}</button>`).join('')}</div>
      <label class="lbl"><span id="p-lbl"></span><input class="campo grande" id="p-valor" inputmode="numeric" placeholder="$"></label>
      <div class="chips" id="p-unidad" hidden><button type="button" class="chip on" data-u="pesos">En pesos</button><button type="button" class="chip" data-u="pct">En %</button></div>
      <label class="lbl"><span id="p-mlbl"></span><input class="campo" id="p-motivo"></label>
      <p id="p-res" class="sec"></p>
      <div class="fila-botones"><button class="btn sec" data-cerrar>Cancelar</button><button class="btn" id="p-ok">Guardar precio</button></div>`,
    { alCerrar: () => listo(aceptado ? res : null) });
    const pintar = () => {
      $$('#p-tipo .chip', h).forEach((c) => c.classList.toggle('on', c.dataset.t === tipo));
      $('#p-unidad', h).hidden = tipo !== 'descuento';
      $('#p-lbl', h).textContent = tipo === 'agregado' ? '¿Cuánto se suma?' : tipo === 'descuento' ? (unidad === 'pct' ? '¿Qué porcentaje de descuento?' : '¿Cuánto se descuenta?') : 'Nuevo valor total del arreglo';
      $('#p-valor', h).placeholder = tipo === 'descuento' && unidad === 'pct' ? '%' : '$';
      $('#p-mlbl', h).textContent = tipo === 'agregado' ? '¿Qué se le agregó?' : tipo === 'descuento' ? 'Motivo (opcional)' : '¿Por qué cambió?';
      $('#p-motivo', h).placeholder = tipo === 'agregado' ? 'Ej. cambio de batería, vidrio templado' : tipo === 'descuento' ? 'Ej. cliente frecuente' : 'Ej. el repuesto subió, era otra falla';
      const n = numero($('#p-valor', h).value);
      let despues = null, porcentaje = 0;
      if (n > 0 || (tipo === 'cambio' && $('#p-valor', h).value.trim() !== '')) {
        if (tipo === 'agregado') despues = antes + n;
        else if (tipo === 'descuento') { if (unidad === 'pct') { porcentaje = Math.min(n, 100); despues = Math.round(antes * (1 - porcentaje / 100)); } else despues = Math.max(0, antes - n); }
        else despues = n;
      }
      res = despues == null ? null : { tipo, antes, despues, porcentaje, motivo: $('#p-motivo', h).value.trim() };
      const r = $('#p-res', h);
      if (!res) { r.textContent = ''; return; }
      const saldo = despues - abonado;
      r.innerHTML = `Nuevo valor: <b>${esc(M.pesos(despues))}</b> · ${saldo >= 0 ? 'saldo ' + esc(M.pesos(saldo)) : '<span class="rojo">abonó de más: hay que devolverle ' + esc(M.pesos(-saldo)) + '</span>'}`;
    };
    $('#p-tipo', h).addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (!b) return; tipo = b.dataset.t; pintar(); $('#p-valor', h).focus(); });
    $('#p-unidad', h).addEventListener('click', (e) => { const b = e.target.closest('[data-u]'); if (!b) return; unidad = b.dataset.u; $$('#p-unidad .chip', h).forEach((c) => c.classList.toggle('on', c === b)); pintar(); });
    $('#p-valor', h).addEventListener('input', pintar);
    $('#p-motivo', h).addEventListener('input', pintar);
    $('#p-ok', h).addEventListener('click', () => {
      if (!res) return toast('Escribe el valor', 'error');
      if (res.despues === antes) return toast('El precio queda igual', 'error');
      if (tipo !== 'descuento' && !res.motivo) return toast(tipo === 'agregado' ? 'Escribe qué se le agregó' : 'Escribe por qué cambió', 'error');
      aceptado = true; cerrar();
    });
    pintar();
  });
}

function pedirDemora(anterior) {
  return new Promise((listo) => {
    let valor = null, aceptado = false;
    const { el: h, cerrar } = hoja(`
      <h3>¿Cuánto más se demora?</h3>
      <div class="chips envolver" id="d-atajos">
        <button type="button" class="chip" data-m="20">20 min</button><button type="button" class="chip" data-m="30">30 min</button>
        <button type="button" class="chip" data-m="60">1 hora</button><button type="button" class="chip" data-m="120">2 horas</button>
        <button type="button" class="chip" data-m="dia1">Mañana</button><button type="button" class="chip" data-m="dia2">2 días</button><button type="button" class="chip" data-m="dia3">3 días</button>
      </div>
      <p class="sec chico">Los minutos y horas se suman a la hora que se le había dicho al cliente. O escribe cuánto:</p>
      <div class="tiempo-otro"><input class="campo" id="d-cant" inputmode="numeric" placeholder="Ej. 45"><div class="chips" id="d-unidad"><button type="button" class="chip on" data-u="1">minutos</button><button type="button" class="chip" data-u="60">horas</button><button type="button" class="chip" data-u="1440">días</button></div></div>
      <p class="sec" id="d-res">${anterior ? 'Antes: ' + esc(M.fecha(anterior)) : 'Sin fecha estimada'}</p>
      <div class="fila-botones"><button class="btn sec" id="d-no">Sin cambiar la hora</button><button class="btn" id="d-ok">Aceptar</button></div>`,
    { alCerrar: () => listo(aceptado ? valor : null) });
    const base = () => Math.max(Date.now(), anterior || 0);   // se suma a la hora prometida si aún no pasó
    const poner = (t) => { valor = t; $('#d-res', h).textContent = 'Nueva entrega: ' + M.fecha(t); };
    const marcar = (b) => $$('#d-atajos .chip', h).forEach((c) => c.classList.toggle('on', c === b));
    $('#d-atajos', h).addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]'); if (!b) return;
      marcar(b); $('#d-cant', h).value = '';
      if (b.dataset.m.startsWith('dia')) { const d = new Date(Date.now() + Number(b.dataset.m.slice(3)) * 86400000); d.setHours(17, 0, 0, 0); poner(d.getTime()); }
      else poner(base() + Number(b.dataset.m) * 60000);
    });
    const escrito = () => {
      const n = numero($('#d-cant', h).value); const u = Number($('#d-unidad .on', h).dataset.u);
      if (n > 0) { marcar(null); poner(base() + n * u * 60000); }
    };
    $('#d-cant', h).addEventListener('input', escrito);
    $('#d-unidad', h).addEventListener('click', (e) => { const b = e.target.closest('[data-u]'); if (!b) return; $$('#d-unidad .chip', h).forEach((c) => c.classList.toggle('on', c === b)); escrito(); });
    $('#d-no', h).addEventListener('click', () => { aceptado = false; cerrar(); });
    $('#d-ok', h).addEventListener('click', () => { aceptado = true; cerrar(); });
  });
}

/**
 * Hoja del diagnóstico: qué falla tiene, qué otros problemas se encontraron y el total a cobrar.
 * Devuelve { diagnostico, problemas, monto } o null si se cancela.
 */
export function pedirDiagnostico(o) {
  return new Promise((ok) => {
    let listo = false;
    const abono = Number(o.abono) || 0;
    const { el: h, cerrar } = hoja(`<h3>Diagnóstico</h3>
      <form class="pila" novalidate>
        <p class="sec chico">${esc(o.numero || '')} · ${esc([o.equipo?.marca, o.equipo?.modelo].filter(Boolean).join(' '))}${o.falla ? ' · el cliente dijo: ' + esc(o.falla) : ''}</p>
        <span class="lbl">¿Qué falla tiene?</span>
        ${chips('dfallas', FALLAS, FALLAS.filter((x) => String(o.diagnostico || '').split(/\s*,\s*/).includes(x)), true)}
        <textarea class="campo" name="diagnostico" rows="3" placeholder="Ej. pantalla rota y flex de carga dañado">${esc(o.diagnostico || '')}</textarea>
        <label class="lbl">Otros problemas que encontraste (opcional, uno por línea)
          <textarea class="campo" name="problemas" rows="3" placeholder="Ej. batería al 70%&#10;cámara trasera con manchas">${esc(M.problemasDe(o).join('\n'))}</textarea></label>
        <label class="lbl">Total a cobrar<input class="campo grande" name="monto" inputmode="numeric" placeholder="$" value="${Number(o.monto) || ''}"></label>
        <p class="sec diag-total" id="dg-saldo"></p>
        <button class="btn">Guardar diagnóstico</button>
      </form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const f = h.querySelector('form');
    activarChips(h);
    // tocar una falla la agrega al texto (se puede escribir más)
    h.addEventListener('cambio', () => {
      const elegidas = leerChips(h, 'dfallas');
      const libres = f.diagnostico.value.split(/\s*,\s*/).filter((x) => x && !FALLAS.includes(x));
      f.diagnostico.value = [...elegidas, ...libres].join(', ');
    });
    const pintar = () => {
      const total = numero(f.monto.value);
      $('#dg-saldo', h).innerHTML = total ? `<span>Abono ${M.pesos(abono)}</span><b>Saldo ${M.pesos(Math.max(0, total - abono))}</b>` : '';
    };
    f.monto.addEventListener('input', pintar); pintar();
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const diagnostico = f.diagnostico.value.trim();
      if (!diagnostico) return toast('Escribe qué falla tiene', 'error');
      const problemas = f.problemas.value.split('\n').map((x) => x.trim()).filter(Boolean);
      const monto = numero(f.monto.value);
      listo = true; cerrar();
      ok({ diagnostico, problemas, ...(monto ? { monto } : {}) });
    });
  });
}

/**
 * Lo que se intentó no funcionó (o salió malo el repuesto, o apareció otra falla): se anota el intento,
 * qué se va a probar ahora, qué pasa con los repuestos que no sirvieron y si cambia el valor.
 * Devuelve lo que hay que guardar o null si se cancela.
 */
export function pedirCambioPlan(o, reps) {
  return new Promise((ok) => {
    let listo = false;
    const usados = reps.filter((r) => !r.borrado && !r.no_sirvio);
    const montoAntes = Number(o.monto) || 0;
    const { el: h, cerrar } = hoja(`<h3>Probar otra cosa</h3>
      <form class="pila" novalidate>
        <p class="sec chico">${esc(o.numero || '')} · lo que se intentó: <b>${esc(o.diagnostico || o.falla || 'sin diagnóstico')}</b></p>
        <span class="lbl">¿Qué pasó?</span>
        ${chips('quepaso', M.QUE_PASO, 'No funcionó')}
        <textarea class="campo" name="detalle" rows="2" placeholder="Ej. cambiamos el pin y sigue sin cargar"></textarea>
        ${usados.length ? `<span class="lbl">Repuestos de esta orden</span>
          ${usados.map((r) => `<div class="rep-decision"><span><b>${esc(r.descripcion)}</b> <small class="sec">${esc(M.pesos(r.costo))}${r.proveedor ? ' · ' + esc(r.proveedor) : ''}</small></span>
            ${chips('rep_' + r.id, [['queda', 'Sirve, se queda'], ['devuelto', 'No sirvió: lo devuelvo'], ['perdido', 'No sirvió: se perdió']], 'queda')}</div>`).join('')}
          <p class="sec chico">Si lo devuelves al proveedor no cuenta como gasto (ni como deuda si era apartado). Si se perdió, sí cuenta.</p>` : ''}
        <label class="lbl">¿Qué vamos a probar ahora?<textarea class="campo" name="ahora" rows="3" placeholder="Ej. cambiar el IC de carga"></textarea></label>
        <label class="lbl">Total a cobrar<input class="campo grande" name="monto" inputmode="numeric" placeholder="$" value="${montoAntes || ''}"></label>
        <p class="sec chico" id="cp-nota"></p>
        <button class="btn">Guardar y seguir</button>
      </form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const f = h.querySelector('form');
    activarChips(h);
    const nota = () => {
      const nuevo = numero(f.monto.value);
      $('#cp-nota', h).textContent = nuevo && nuevo !== montoAntes
        ? `El valor cambia de ${M.pesos(montoAntes)} a ${M.pesos(nuevo)}: el equipo queda en "Diagnóstico" hasta que el cliente autorice.`
        : 'El valor sigue igual: el equipo sigue en reparación.';
    };
    f.monto.addEventListener('input', nota); nota();
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const ahora = f.ahora.value.trim();
      if (!ahora) return toast('Escribe qué se va a probar ahora', 'error');
      const decisiones = Object.fromEntries(usados.map((r) => [r.id, leerChips(h, 'rep_' + r.id)]).filter(([, v]) => v && v !== 'queda'));
      listo = true; cerrar();
      ok({ que_paso: leerChips(h, 'quepaso') || 'No funcionó', detalle: f.detalle.value.trim(), ahora, monto: numero(f.monto.value) || montoAntes, decisiones });
    });
  });
}

/** Guarda el cambio de plan: intento en la orden, repuestos que no sirvieron, historial y aviso al cliente. */
async function cambiarPlan(id, el) {
  const actual = await db.obtener('ordenes', id);
  const reps = (await N.lista('repuestos')).filter((r) => r.orden_id === id);
  const d = await pedirCambioPlan(actual, reps);
  if (!d) return;
  const quien = N.estado.dispositivo?.nombre || '', ahora = N.ahora();
  const montoAntes = Number(actual.monto) || 0;
  const cambiaValor = d.monto !== montoAntes;
  const intento = { fecha: ahora, autor: quien, antes: actual.diagnostico || actual.falla || '', que_paso: d.que_paso, detalle: d.detalle, ahora: d.ahora, monto_antes: montoAntes, monto: d.monto };
  const devueltos = [];
  for (const [rid, decision] of Object.entries(d.decisiones)) {
    const r = await db.obtener('repuestos', rid);
    if (!r) continue;
    await N.guardar('repuestos', { ...r, no_sirvio: decision, no_sirvio_en: ahora });
    devueltos.push(`${r.descripcion} ${decision === 'devuelto' ? 'se devuelve' : 'se perdió'}`);
  }
  const estado = cambiaValor ? 'diagnosticado' : (M.esListo(actual.estado) ? 'en_reparacion' : actual.estado);
  await N.guardar('ordenes', { ...actual, diagnostico: d.ahora, monto: d.monto, estado, intentos: [...M.intentosDe(actual), intento],
    ...(estado !== actual.estado && M.esListo(actual.estado) ? { listo_en: null } : {}) });
  const texto = `${d.que_paso}: ${intento.antes || 'lo intentado'}${d.detalle ? ` (${d.detalle})` : ''}. Ahora: ${d.ahora}`
    + (devueltos.length ? ` · Repuestos: ${devueltos.join(', ')}` : '') + (cambiaValor ? ` · valor ${M.pesos(montoAntes)} → ${M.pesos(d.monto)}` : '');
  await N.guardar('eventos', { orden_id: id, tipo: 'intento', fecha: ahora, autor: quien, texto });
  if (estado !== actual.estado) await N.guardar('eventos', { orden_id: id, tipo: 'estado', estado, fecha: ahora + 1, autor: quien, texto: M.ESTADOS[estado] });
  await vistaOrden(el, id);
  const o = await db.obtener('ordenes', id);
  if (!M.tieneContacto(o.cliente)) return toast('Cambio guardado', 'ok');
  if (await confirmar(cambiaValor ? 'Cambió el valor. ¿Avisarle al cliente para que autorice?' : 'Cambio guardado. ¿Contarle al cliente?', 'Avisar', 'No avisar')) {
    abrirMensajeria({ tipo: 'orden', registro: o, plantilla: 'cambio' });
  }
}

export async function ponerEstado(o, estado, el, alTerminar = null) {
  const volver = alTerminar || (() => vistaOrden(el, o.id));
  if (estado === 'entregado') return entregar(o, volver);
  const actual = await db.obtener('ordenes', o.id);
  if (actual.estado === estado && estado !== 'demorado' && estado !== 'esperando_repuesto') return toast('El equipo ya está en ese estado');
  const cambios = { estado };
  let texto = M.ESTADOS[estado];
  if (estado === 'diagnosticado') {
    const d = await pedirDiagnostico(actual);
    if (!d) return;
    Object.assign(cambios, d, { diagnosticado_en: N.ahora() });
    texto = `Diagnóstico: ${d.diagnostico}${d.problemas.length ? ` · también: ${d.problemas.join(', ')}` : ''}${d.monto ? ` · total ${M.pesos(d.monto)}` : ''}`;
  }
  if (estado === 'demorado' || estado === 'esperando_repuesto') {
    const motivo = await pedirTexto(estado === 'demorado' ? 'Motivo de la demora' : '¿Qué repuesto se espera?', { valor: actual.motivo_demora || '', placeholder: estado === 'demorado' ? 'Ej. el repuesto llega el viernes' : 'Ej. pantalla original' });
    if (motivo == null || (estado === 'demorado' && !motivo.trim())) return toast('Se necesita el motivo', 'error');
    const nueva = await pedirDemora(actual.fecha_estimada);
    cambios.motivo_demora = motivo.trim();
    if (nueva) cambios.fecha_estimada = nueva;
    texto += motivo ? `: ${motivo.trim()}` : '';
  }
  if (estado === 'reingreso') { location.hash = `#/ingreso/completo?garantia=${o.id}`; return; }
  if (estado === 'listo' || (estado === 'sin_reclamar' && !actual.listo_en)) cambios.listo_en = actual.listo_en && estado === 'sin_reclamar' ? actual.listo_en : N.ahora();
  // quien lo pone en reparación o lo deja listo queda como el técnico (se puede cambiar)
  if (['en_reparacion', 'listo'].includes(estado) && !actual.tecnico) cambios.tecnico = N.estado.dispositivo.nombre;
  if (estado === 'no_reparable') cambios.entregado_en = N.ahora();
  await N.guardar('ordenes', { ...actual, ...cambios });
  await N.guardar('eventos', { orden_id: o.id, tipo: 'estado', estado, texto, fecha: N.ahora(), autor: N.estado.dispositivo.nombre });
  await volver();
  await ofrecerAviso(o.id, estado);
}

/** Avisar es opcional: muchos clientes no pueden leer el mensaje porque su celular es el que está en reparación. */
async function ofrecerAviso(id, estado) {
  const o = await db.obtener('ordenes', id);
  if (!M.tieneContacto(o.cliente)) return toast(`Estado: ${M.ESTADOS[estado]}`, 'ok');
  if (await confirmar(`Estado: ${M.ESTADOS[estado]}. ¿Avisarle al cliente?`, 'Avisar', 'No avisar')) {
    abrirMensajeria({ tipo: 'orden', registro: o, plantilla: M.plantillaPorEstado(estado) });
  }
}

/** Hoja para registrar un pago: monto y forma de pago (como en el inventario). */
function pedirPago(tituloHoja, sugerido, { sugerir = true, extra = '', despues = '', boton = 'Registrar pago' } = {}) {
  return new Promise((ok) => {
    let listo = false;
    const { el: h, cerrar } = hoja(`<h3>${esc(tituloHoja)}</h3>
      <form class="pila" novalidate>${extra}
        <label class="lbl">¿Cuánto paga?<input class="campo grande" name="monto" inputmode="numeric" value="${sugerir && sugerido ? sugerido : ''}" placeholder="$"></label>
        <span class="sec chico">Forma de pago</span>
        <div class="chips envolver" data-chips="metodo">${M.METODOS_PAGO.map((m, i) => `<button type="button" class="chip ${i ? '' : 'on'}" data-v="${esc(m)}">${esc(m)}</button>`).join('')}<button type="button" class="chip" data-v="otra">Otra…</button></div>
        <input class="campo" name="otra" placeholder="¿Cuál? Ej. Daviplata, tarjeta" hidden>${despues}
        <button class="btn">${esc(boton)}</button>
      </form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const f = h.querySelector('form');
    activarChips(h);
    h.addEventListener('cambio', () => { f.otra.hidden = leerChips(h, 'metodo') !== 'otra'; if (!f.otra.hidden) f.otra.focus(); });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const monto = numero(f.monto.value);
      let metodo = leerChips(h, 'metodo') || 'Efectivo';
      if (metodo === 'otra') metodo = f.otra.value.trim();
      if (!metodo) return toast('Escribe la forma de pago', 'error');
      const datos = Object.fromEntries(new FormData(f));
      listo = true; cerrar();
      ok({ monto, metodo, datos });
    });
  });
}

/**
 * Completa el arreglo: el equipo se entrega y queda registrado cuánto pagó y cómo.
 * Guarda un solo evento en el historial con el pago.
 */
/**
 * Quita un pago mal registrado (o una entrega repetida): el pago queda en el historial como
 * quitado, deja de sumar en métricas y cierre, y el abono de la orden se corrige.
 */
export async function quitarPago(ordenId, e, doble = false) {
  const tienePago = pagoVigente(e);
  const motivo = await pedirTexto(tienePago ? `¿Quitar el pago de ${M.pesos(e.pago_monto)} (${e.pago_metodo || 'Efectivo'})?` : '¿Quitar esta entrega repetida?', {
    placeholder: 'Motivo', valor: doble ? 'Entrega registrada dos veces' : '', boton: tienePago ? 'Quitar pago' : 'Quitar',
  });
  if (motivo == null) return false;
  if (!motivo.trim()) { toast('Escribe el motivo', 'error'); return false; }
  const ahora = N.ahora(), quien = N.estado.dispositivo?.nombre || '';
  const actual = await db.obtener('ordenes', ordenId);
  const evs = (await N.lista('eventos')).filter((x) => x.orden_id === ordenId);
  const dobles = entregasDobles(evs).get(ordenId) || [];
  const esDoble = dobles.some((x) => x.id === e.id);
  const cambios = {};
  if (tienePago) cambios.abono = abonoTrasQuitar(actual.abono, evs, e);
  if (esDoble) {
    // la entrega que queda manda: su pago y su fecha
    const queda = dobles.find((x) => x.id !== e.id);
    if (queda) {
      cambios.entregado_en = queda.fecha;
      cambios.pago_final = pagoVigente(queda) ? { monto: Number(queda.pago_monto), metodo: queda.pago_metodo || 'Efectivo', fecha: queda.fecha } : null;
    }
  }
  await N.guardar('eventos', {
    ...e, ...(tienePago ? { pago_anulado: true, pago_anulado_motivo: motivo.trim(), pago_anulado_por: quien, pago_anulado_en: ahora } : {}),
    ...(esDoble ? { entrega_duplicada: true } : {}),
  });
  if (Object.keys(cambios).length) await N.guardar('ordenes', { ...actual, ...cambios });
  await N.guardar('eventos', {
    orden_id: ordenId, tipo: 'pago_quitado', fecha: ahora, autor: quien,
    texto: tienePago ? `Pago quitado: ${M.pesos(e.pago_monto)} (${e.pago_metodo || 'Efectivo'}) · ${motivo.trim()}` : `Entrega repetida quitada · ${motivo.trim()}`,
  });
  toast(tienePago ? 'Pago quitado' : 'Entrega repetida quitada', 'ok');
  return true;
}

/** Sincroniza antes de una acción que no se debe repetir en dos celulares (máx. ~6 s). */
async function alDia() {
  const fin = Date.now() + 6000;
  while (N.estado.sincronizando && Date.now() < fin) await new Promise((r) => setTimeout(r, 200));
  await Promise.race([N.sincronizar().catch(() => {}), new Promise((r) => setTimeout(r, Math.max(0, fin - Date.now())))]);
  return N.estado.enLinea && !N.estado.error;
}

export async function entregar(o, alTerminar) {
  // Primero se trae lo último del PC: si otro celular ya lo entregó, no se registra dos veces.
  const conectado = await alDia();
  const actual = await db.obtener('ordenes', o.id);
  if (actual.estado === 'entregado') {
    const ya = (await N.lista('eventos')).filter((e) => e.orden_id === o.id && e.tipo === 'estado' && e.estado === 'entregado' && !e.borrado).sort((a, b) => b.fecha - a.fecha)[0];
    toast(`${actual.numero} ya está entregado${ya?.autor ? ' por ' + ya.autor : ''}${ya ? ' · ' + M.fecha(ya.fecha) : ''}`, 'error');
    await alTerminar?.();
    return;
  }
  const saldo = M.saldo(actual);
  const tieneClave = !!actual.desbloqueo?.cifrado;
  const pago = await pedirPago(`Entregar ${actual.numero}`, saldo, {
    extra: `${conectado ? '' : '<p class="aviso-sin-conexion">Este celular está sin conexión con el PC. Los demás no verán esta entrega hasta que suba: avísales para que no la registren otra vez.</p>'}<dl class="datos"><dt>Valor</dt><dd>${actual.monto ? M.pesos(actual.monto) : 'Sin definir'}</dd><dt>Ya abonó</dt><dd>${M.pesos(actual.abono)}</dd><dt>Saldo</dt><dd class="naranja">${M.pesos(saldo)}</dd></dl>
      ${actual.monto ? '' : '<label class="lbl">Valor final del arreglo<input class="campo" name="valor" inputmode="numeric" placeholder="$"></label>'}`,
    boton: 'Entregar y registrar pago',
    despues: `<label class="lbl">Invertido en repuestos (opcional)<input class="campo" name="invertido" inputmode="numeric" value="${actual.invertido ?? ''}" placeholder="$"></label>
      ${tieneClave ? '<label class="check"><input type="checkbox" name="borrar_clave" checked> Borrar la clave de desbloqueo al entregar</label>' : ''}`,
  });
  if (!pago) return;
  const ahora = N.ahora();
  const monto = Number(actual.monto) || numero(pago.datos.valor) || 0;
  const cambios = {
    estado: 'entregado', entregado_en: ahora, monto,
    abono: (Number(actual.abono) || 0) + pago.monto,
    pago_final: { monto: pago.monto, metodo: pago.metodo, fecha: ahora },
  };
  if (pago.datos.invertido !== undefined && pago.datos.invertido !== '') cambios.invertido = numero(pago.datos.invertido);
  if (tieneClave && pago.datos.borrar_clave) cambios.desbloqueo = { tipo: actual.desbloqueo.tipo };
  await N.guardar('ordenes', { ...actual, ...cambios });
  await N.guardar('eventos', {
    orden_id: o.id, tipo: 'estado', estado: 'entregado', fecha: ahora, autor: N.estado.dispositivo.nombre,
    texto: pago.monto ? `Entregado · pagó ${M.pesos(pago.monto)} (${pago.metodo})` : 'Entregado',
    ...(pago.monto ? { pago_monto: pago.monto, pago_metodo: pago.metodo } : {}),
  });
  const debe = Math.max(0, monto - cambios.abono);
  toast(debe ? `Entregado. Queda debiendo ${M.pesos(debe)}` : 'Entregado y pagado', debe ? 'error' : 'ok');
  await alTerminar?.();
  await ofrecerAviso(o.id, 'entregado');
}

function novedad(o, el) {
  const blobs = [];
  const { el: h, cerrar } = hoja(`<h3>Novedad para el cliente</h3>
    <form class="pila"><textarea class="campo" name="texto" rows="3" placeholder="Ej. Ya llegó el repuesto, mañana queda listo" required></textarea>
    <div class="fotos" id="nv-fotos"></div>
    <label class="btn sec">${icono('camara')} Agregar fotos<input type="file" accept="image/*" multiple hidden></label>
    <label class="check"><input type="checkbox" name="enviar" checked> Enviar al cliente</label>
    <button class="btn">Guardar novedad</button></form>`);
  h.querySelector('input[type=file]').addEventListener('change', async (e) => {
    for (const a of e.target.files) blobs.push(await comprimir(a));
    h.querySelector('#nv-fotos').innerHTML = blobs.map((b) => `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""></div>`).join('');
  });
  h.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = e.target.texto.value.trim();
    if (!texto) return;
    const ids = [];
    for (const b of blobs) ids.push((await N.guardarImagen(b, { tabla: 'ordenes', id: o.id }, 'novedad', texto)).id);
    await N.guardar('eventos', { orden_id: o.id, tipo: 'novedad', texto, fotos: ids, fecha: N.ahora(), autor: N.estado.dispositivo.nombre });
    const enviar = e.target.enviar.checked;
    cerrar();
    await vistaOrden(el, o.id);
    if (enviar) abrirMensajeria({ tipo: 'orden', registro: await db.obtener('ordenes', o.id), plantilla: 'actualizacion', texto, fotosIds: ids });
  });
}

// ====================== MENSAJERÍA ======================
/**
 * Hoja para enviar un mensaje. WhatsApp no deja adjuntar fotos por enlace, así que las fotos
 * se mandan con "Compartir con fotos" (menú del sistema: el usuario elige WhatsApp o Business).
 */
export async function abrirMensajeria({ tipo, registro, plantilla, texto = '', fotosIds = null }) {
  const cfg = await N.config();
  const plat = M.plataforma();
  const cat = tipo === 'catalogo';   // ofrecer un celular del catálogo: sin destinatario fijo, WhatsApp deja elegir el contacto
  const tel = tipo === 'orden' ? registro.cliente?.whatsapp : cat ? '' : registro.comprador?.whatsapp;
  const correo = tipo === 'orden' ? registro.cliente?.correo : cat ? '' : registro.comprador?.correo;
  const generar = (p) => (tipo === 'orden' ? M.mensajeOrden(p, registro, cfg, { texto }) : cat ? mensajeCatalogo(registro, cfg) : M.mensajeVenta(registro, cfg));
  const asunto = (p) => (tipo === 'orden' ? M.asuntoOrden(p, registro, cfg) : `${cfg.nombre} · Compra ${registro.numero || ''}`);
  const todas = await N.fotosDe(registro.id);
  const fotos = todas.filter((f) => f.tipo !== 'firma');
  // Por defecto van las fotos que tocan: al recibir, cómo llegó el equipo; al entregar, las de entrega;
  // en una novedad, las de la novedad (si no hay de ese tipo, todas). Se pueden quitar o poner tocándolas.
  const tipoFoto = { recibido: 'recepcion', entregado: 'entrega', listo: 'entrega' }[plantilla] || 'novedad';
  const deEseTipo = fotos.filter((f) => f.tipo === tipoFoto);
  const marcadas = new Set(fotosIds || (tipo === 'orden' && deEseTipo.length ? deEseTipo : fotos).map((f) => f.id));
  const puedeArchivos = !!navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'], { type: 'image/jpeg' })], 'x.jpg', { type: 'image/jpeg' })] });
  const preferida = await db.meta('wa_variante', 'auto');

  const { el: h } = hoja(`
    <h3>${cat ? 'Ofrecer este celular' : 'Mensaje al cliente'}</h3>
    ${cat ? '<p class="sec chico">Mándalo a un cliente o súbelo a tus estados. WhatsApp te deja escoger a quién; para que vayan las fotos usa “Compartir con fotos”.</p>' : ''}
    ${tipo === 'orden' ? `<select class="campo" id="m-pl">${Object.entries(M.PLANTILLAS).map(([k, t]) => `<option value="${k}" ${k === plantilla ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}
    <textarea class="campo mensaje" id="m-txt" rows="10"></textarea>
    ${fotos.length ? `<p class="sec chico">${puedeArchivos
      ? (tel ? '<b>1.</b> Toca <b>WhatsApp</b> para mandar el mensaje. <b>2.</b> Vuelve y toca <b>Enviar fotos</b> y elige el mismo chat. (WhatsApp no deja mandar fotos por enlace.)'
        : 'Toca <b>Compartir con fotos</b> y elige WhatsApp.')
      : 'Este navegador no deja compartir fotos: guárdalas y adjúntalas en WhatsApp.'} Toca una foto para quitarla o ponerla.</p>
      <div class="fotos selec" id="m-fotos">${fotos.map((f) => `<div class="foto ${marcadas.has(f.id) ? 'on' : ''}" data-fid="${esc(f.id)}"><span class="cargando"></span></div>`).join('')}</div>` : ''}
    <div class="pila">
      ${tel || cat ? `<div class="fila-botones">
        ${plat === 'otro' ? `<button class="btn wa" data-wa="auto">${icono('wa')} WhatsApp</button>`
        : `<button class="btn wa" data-wa="personal">${icono('wa')} WhatsApp</button><button class="btn wa sec" data-wa="business">${icono('wa')} Business</button>`}
      </div>
      ${tel ? `<p class="sec chico">Al tocar WhatsApp el mensaje queda copiado. Si WhatsApp dice que no pudo consultar el número, busca el chat del cliente y pega el mensaje. <button class="btn sec chico" id="m-num" type="button">Copiar número</button></p>` : ''}` : '<p class="sec chico">El cliente no tiene WhatsApp registrado.</p>'}
      ${puedeArchivos ? `<button class="btn sec" id="m-share">${icono('compartir')} <span id="m-share-txt"></span></button>` : ''}
      ${correo ? `<button class="btn sec" id="m-mail">${icono('correo')} Enviar por correo</button>` : ''}
      <button class="btn sec chico" id="m-copiar">Copiar texto</button>
    </div>
    ${plat === 'ios' ? '<p class="sec chico">En iPhone y iPad, “Business” abre el enlace wa.me: si tienes las dos apps, iOS elige cuál abrir.</p>' : ''}`);
  const txt = $('#m-txt', h);
  txt.value = generar(plantilla);
  $('#m-pl', h)?.addEventListener('change', (e) => { plantilla = e.target.value; txt.value = generar(plantilla); });
  // Las fotos se preparan al abrir: Safari (iPhone/iPad) solo deja compartir si navigator.share se llama
  // enseguida del toque; si antes se espera a leer las fotos, el permiso se pierde y no salen.
  const archivos = new Map();
  const conFotos = () => fotos.length && puedeArchivos && marcadas.size > 0;
  const pintarShare = () => {
    const t = $('#m-share-txt', h);
    if (t) t.textContent = conFotos() ? (tel ? `Enviar fotos (${marcadas.size})` : `Compartir con fotos (${marcadas.size})`) : 'Compartir';
  };
  for (const [i, div] of $$('[data-fid]', h).entries()) {
    N.imagen(div.dataset.fid).then((b) => {
      if (!b) return;
      archivos.set(div.dataset.fid, new File([b], `${registro.numero || 'foto'}-${i + 1}.jpg`, { type: b.type || 'image/jpeg' }));
      div.insertAdjacentHTML('afterbegin', `<img src="${URL.createObjectURL(b)}" alt="">`); div.querySelector('.cargando')?.remove();
    });
    div.addEventListener('click', () => { div.classList.toggle('on'); if (div.classList.contains('on')) marcadas.add(div.dataset.fid); else marcadas.delete(div.dataset.fid); pintarShare(); });
  }
  pintarShare();
  h.querySelector(`[data-wa="${preferida}"]`)?.classList.remove('sec');
  // Tocar varias veces WhatsApp, Business o correo para el mismo aviso deja un solo evento en el historial.
  const registrar = async (canal) => {
    if (cat) return;   // ofrecer un celular no deja historial de orden
    const previo = M.mensajeReciente(await N.lista('eventos'), registro.id, plantilla, N.ahora());
    if (previo) {
      const canales = [...new Set([...(previo.canales || [previo.canal]), canal])];
      if (canales.length === (previo.canales || [previo.canal]).length) return;
      return N.guardar('eventos', { ...previo, canales, texto: M.textoMensaje(plantilla, canales) });
    }
    return N.guardar('eventos', {
      orden_id: registro.id, tipo: 'mensaje', canal, canales: [canal], plantilla,
      texto: M.textoMensaje(plantilla, [canal]), fecha: N.ahora(), autor: N.estado.dispositivo?.nombre,
    });
  };
  const copiarCallado = async (t) => {
    try { await navigator.clipboard.writeText(t); return true; } catch { return false; }
  };
  const abrir = (url) => {
    const a = document.createElement('a');
    a.href = url;
    if (url.startsWith('http')) { a.target = '_blank'; a.rel = 'noopener'; }
    document.body.appendChild(a); a.click(); a.remove();
  };
  h.addEventListener('click', async (e) => {
    const w = e.target.closest('[data-wa]');
    if (w) {
      // Sin ningún await antes de abrir: Safari (iPhone/iPad) bloquea el enlace si se espera algo
      // después del toque, y el botón parece no hacer nada.
      copiarCallado(txt.value);   // si WhatsApp no encuentra el número, se busca el chat y se pega
      abrir(M.enlaceWhatsApp(tel, txt.value, w.dataset.wa, plat));
      db.ponerMeta('wa_variante', w.dataset.wa);
      registrar(w.dataset.wa === 'business' ? 'WhatsApp Business' : 'WhatsApp');
    }
    if (e.target.closest('#m-num')) {
      copiarCallado('+' + M.telefonoInternacional(tel)).then((ok) => toast(ok ? 'Número copiado' : 'No se pudo copiar', ok ? 'ok' : 'error'));
    }
  });
  $('#m-mail', h)?.addEventListener('click', () => { abrir(M.enlaceCorreo(correo, asunto(plantilla), txt.value)); registrar('correo'); });
  $('#m-copiar', h).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(txt.value); toast('Texto copiado', 'ok'); } catch { txt.select(); document.execCommand('copy'); toast('Texto copiado', 'ok'); }
  });
  $('#m-share', h)?.addEventListener('click', async () => {
    // sin ningún await antes de navigator.share (ver arriba)
    const files = [...marcadas].map((fid) => archivos.get(fid)).filter(Boolean);
    if (marcadas.size && files.length < marcadas.size) { toast('Las fotos todavía se están cargando, espera un segundo', 'error'); return; }
    // Con cliente: el mensaje va por el botón WhatsApp y aquí solo las fotos (WhatsApp en iPhone
    // descarta las fotos o el texto si van juntos). Sin cliente fijo (catálogo): fotos y texto.
    const datos = files.length ? (tel ? { files } : { files, text: txt.value }) : { text: txt.value };
    try {
      await navigator.share(datos);
      registrar('compartir');
      if (files.length && !tel) { try { await navigator.clipboard.writeText(txt.value); toast('Texto copiado: si no salió con las fotos, pégalo en el chat', 'ok'); } catch { /* sin portapapeles */ } }
    } catch (er) {
      if (er.name === 'AbortError') return;
      if (files.length && er.name === 'NotAllowedError') toast('Vuelve a tocar el botón para enviar las fotos', 'error');
      else toast('No se pudo compartir: ' + er.message, 'error');
    }
  });
}
