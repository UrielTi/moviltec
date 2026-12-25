// Deudas y gastos fijos: anotar, pagar (con foto del comprobante), recordar y cuánto generar.
import * as N from './nucleo.js';
import * as db from './db.js';
import * as M from './mensajes.js';
import { CATEGORIAS, estadoDeuda, planDePago, pagadoEntre } from './deudas-datos.js';
import { resumen, resumenRepuestos, periodo } from './metricas.js';
import { $, $$, esc, toast, hoja, confirmar, comprimir, numero, icono, aInputFecha, deInputFecha } from './ui.js';
import { titulo } from './app.js';
import { pestanas } from './equipo.js';

const DIA = 86400000;
const textoVence = (e) => {
  if (e.estado === 'pagada') return 'Pagada';
  if (e.estado === 'pausada') return 'Pausada';
  if (!e.vence) return 'Sin fecha';
  const f = M.fecha(e.vence).split(',')[0];
  if (e.estado === 'vencida') return `Venció el ${f} (hace ${Math.max(1, -e.dias)} ${-e.dias === 1 ? 'día' : 'días'})`;
  if (e.dias <= 0) return `Vence hoy`;
  return `Vence el ${f} (en ${e.dias} ${e.dias === 1 ? 'día' : 'días'})`;
};
const CLASE = { vencida: 'rojo', pronto: 'naranja', al_dia: 'verde', pagada: 'verde', pausada: 'sec' };

export async function vistaDeudas(el) {
  titulo('Deudas y gastos fijos');
  const ahora = N.ahora();
  const deudas = await N.lista('deudas');
  const plan = planDePago(deudas, ahora);
  // lo que ha entrado este mes, para saber cuánto falta
  const mes = periodo('mes', ahora);
  const [ordenes, eventos, ventas, repuestos] = await Promise.all([N.lista('ordenes'), N.lista('eventos'), N.lista('ventas'), N.lista('repuestos')]);
  const r = resumen({ ordenes, eventos, ventas }, mes.desde, mes.hasta);
  const rep = resumenRepuestos({ repuestos, eventos, ordenes }, mes.desde, mes.hasta);
  const pagadoMes = pagadoEntre(deudas, mes.desde, mes.hasta);
  const entro = r.cobrado + r.ventas.total;
  const queda = entro - rep.invertido - pagadoMes;
  // primero se cubre lo vencido con lo que queda; lo demás se reparte por día según la fecha de cada pago
  const disponible = Math.max(0, queda);
  const cubreVencido = Math.min(disponible, plan.vencido);
  const faltaVencido = plan.vencido - cubreVencido;
  const restante = plan.total - plan.vencido;
  const faltaResto = Math.max(0, restante - (disponible - cubreVencido));
  const porDiaResto = plan.items.filter((i) => i.estado !== 'vencida').reduce((s, i) => s + i.porDia, 0);
  const metaDia = restante ? Math.ceil(porDiaResto * faltaResto / restante) : 0;
  const falta = faltaVencido + faltaResto;
  const hoy = new Date(ahora);
  const diasMes = Math.max(1, Math.ceil((new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1).getTime() - ahora) / DIA));
  const lista = deudas.map((d) => ({ d, e: estadoDeuda(d, ahora) }))
    .sort((a, b) => ({ vencida: 0, pronto: 1, al_dia: 2, pagada: 3, pausada: 4 }[a.e.estado] - { vencida: 0, pronto: 1, al_dia: 2, pagada: 3, pausada: 4 }[b.e.estado]) || (a.e.vence || Infinity) - (b.e.vence || Infinity));

  el.innerHTML = `${pestanas('deudas')}
    ${deudas.length ? `<div class="tarjeta-plana plan-deudas">
      <h3>Lo que tienes que generar</h3>
      <div class="stats">
        <div class="stat ${plan.vencido ? 'alerta' : ''}">${esc(M.pesos(plan.total))}<small>Vence en 30 días</small></div>
        <div class="stat ${metaDia ? '' : 'ok'}">${esc(M.pesos(metaDia))}<small>Meta por día</small></div>
        <div class="stat">${esc(M.pesos(plan.mensual))}<small>Fijo al mes</small></div>
      </div>
      ${plan.vencido ? `<p class="rojo">Hay ${esc(M.pesos(plan.vencido))} vencidos: págalos primero.</p>` : ''}
      <dl class="datos">
        <dt>Este mes entró</dt><dd>${esc(M.pesos(entro))}</dd>
        <dt>Repuestos del mes</dt><dd>− ${esc(M.pesos(rep.invertido))}</dd>
        <dt>Deudas pagadas este mes</dt><dd>− ${esc(M.pesos(pagadoMes))}</dd>
        <dt>Te queda</dt><dd class="${queda < 0 ? 'rojo' : 'verde'}">${esc(M.pesos(queda))}</dd>
      </dl>
      <p class="consejo">${falta > 0
        ? `💡 Con lo que te queda te faltan <b>${esc(M.pesos(falta))}</b> para lo que vence en 30 días.${faltaVencido ? ` Hoy necesitas <b>${esc(M.pesos(faltaVencido))}</b> para lo vencido.` : plan.vencido ? ` Paga ya lo vencido (${esc(M.pesos(plan.vencido))}) con lo que tienes.` : ''}${metaDia ? ` Para lo que viene, apunta a <b>${esc(M.pesos(metaDia))} de ganancia al día</b> (${esc(M.pesos(metaDia * 7))} por semana) y sepáralo apenas entre.` : ''}`
        : `💡 Con lo que te queda ya cubres lo que vence en 30 días. Separa ya esos ${esc(M.pesos(plan.total))} para que no se gasten, y lo que sobre ahórralo para el próximo mes (${esc(M.pesos(plan.mensual))} fijos).`}
        ${plan.mensual ? ` Tus gastos fijos piden <b>${esc(M.pesos(plan.porDiaMensual))} diarios</b>; quedan ${diasMes} días de este mes.` : ''}</p>
    </div>` : ''}
    <p class="sec chico">${icono('candado', 'mini')} Son tuyas: solo las ves en este celular. Quedan guardadas en el PC del taller, así que si cambias de celular no se pierden (en el PC: Panel › Deudas de cada usuario › Pasar).</p>
    <a class="btn" href="#/deudas/nueva">+ Anotar deuda o gasto</a>
    <div class="lista">${lista.length ? lista.map(({ d, e }) => `
      <div class="tt deuda ${e.estado === 'vencida' ? 'tt-atrasada' : e.estado === 'pronto' ? 'tt-alerta' : ''}">
        <a class="tt-cuerpo" href="#/deuda/${esc(d.id)}">
          <div class="tt-info">
            <div class="t-fila"><span class="tt-equipo">${esc(d.nombre)}</span><b>${esc(M.pesos(d.monto))}</b></div>
            <div class="tt-cliente">${esc(d.categoria || 'Otro')}${d.frecuencia === 'mensual' ? ` · cada mes, el día ${esc(d.dia_pago)}` : ' · un solo pago'}${d.acreedor ? ' · ' + esc(d.acreedor) : ''}</div>
            <div class="tt-fila"><span class="${CLASE[e.estado]}">${icono('reloj', 'mini')} ${esc(textoVence(e))}</span></div>
            ${e.pagado > 0 && e.falta ? `<div class="tt-fila"><span class="pill-rep ok">Abonado ${esc(M.pesos(e.pagado))}</span><span class="naranja">Falta ${esc(M.pesos(e.falta))}</span></div>` : ''}
            ${e.falta && e.estado !== 'pausada' && e.vence && e.estado !== 'vencida' ? `<div class="sec chico">Para llegar: ${esc(M.pesos(Math.ceil(e.falta / Math.max(1, e.dias))))} por día</div>` : ''}
          </div>
        </a>
        ${e.falta && e.estado !== 'pausada' ? `<div class="tt-acciones"><button class="btn chico" data-pagar="${esc(d.id)}">Registrar pago</button></div>` : ''}
      </div>`).join('') : '<div class="vacio">¿Cambiaste de celular? Tus deudas siguen en el PC: ábrelo en el Panel › Deudas de cada usuario y pásalas a este celular.<br><br>Anota aquí el arriendo, los servicios, préstamos o lo que debas pagar. Te recuerda unos días antes y te dice cuánto generar.</div>'}</div>`;

  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-pagar]');
    if (!b) return;
    if (await pagarDeuda(b.dataset.pagar)) vistaDeudas(el);
  });
}

/** Hoja para pagar (completo o un abono) con foto del comprobante. */
export function pagarDeuda(id) {
  return new Promise(async (listo) => {
    const d = await db.obtener('deudas', id);
    const e = estadoDeuda(d, N.ahora());
    let foto = null, hecho = false;
    const { el: h, cerrar } = hoja(`<h3>Pagar ${esc(d.nombre)}</h3>
      <p class="sec">${esc(textoVence(e))} · falta ${esc(M.pesos(e.falta))}</p>
      <label class="lbl">¿Cuánto pagas?<input class="campo grande" id="pg-monto" inputmode="numeric" value="${e.falta || ''}"></label>
      <div class="chips envolver" id="pg-metodo">${M.METODOS_PAGO.map((m, i) => `<button type="button" class="chip ${i ? '' : 'on'}" data-v="${esc(m)}">${esc(m)}</button>`).join('')}</div>
      <label class="btn sec">${icono('camara')} Foto del comprobante (opcional)<input type="file" accept="image/*" hidden id="pg-foto"></label>
      <p class="sec chico" id="pg-foto-txt"></p>
      <button class="btn" id="pg-ok">Guardar pago</button>`, { alCerrar: () => listo(hecho) });
    $('#pg-metodo', h).addEventListener('click', (ev) => { const c = ev.target.closest('.chip'); if (!c) return; $$('#pg-metodo .chip', h).forEach((x) => x.classList.toggle('on', x === c)); });
    $('#pg-foto', h).addEventListener('change', async (ev) => { if (ev.target.files[0]) { foto = await comprimir(ev.target.files[0]); $('#pg-foto-txt', h).textContent = 'Foto lista ✓'; } });
    $('#pg-ok', h).addEventListener('click', async () => {
      const monto = numero($('#pg-monto', h).value);
      if (!monto) return toast('Escribe cuánto pagas', 'error');
      const actual = await db.obtener('deudas', id);
      const ahora = N.ahora();
      const pago = { id: N.id(), periodo: e.periodo, monto, metodo: $('#pg-metodo .on', h)?.dataset.v || 'Efectivo', fecha: ahora, autor: N.estado.dispositivo?.nombre || '' };
      if (foto) pago.foto_id = (await N.guardarImagen(foto, { tabla: 'deudas', id }, 'comprobante', `Pago ${pago.periodo}`)).id;
      await N.guardar('deudas', { ...actual, pagos: [...(actual.pagos || []), pago] });
      hecho = true;
      toast(monto >= e.falta ? `${d.nombre}: pagado ✓` : `Abono de ${M.pesos(monto)} guardado`, 'ok');
      cerrar();
    });
  });
}

export async function vistaDeudaForm(el, id) {
  const previa = id ? await db.obtener('deudas', id) : null;
  const d = previa || { frecuencia: 'mensual', categoria: 'Arriendo', aviso_dias: 5, dia_pago: new Date(N.ahora()).getDate(), activa: true };
  titulo(previa ? d.nombre : 'Anotar deuda o gasto', true);
  const fotos = previa ? await N.fotosDe(id) : [];
  const nuevas = [];
  const e = previa ? estadoDeuda(previa, N.ahora()) : null;
  el.innerHTML = `<form class="pila" id="f-deuda" novalidate>
    <label class="lbl">¿Qué es? *<input class="campo" name="nombre" value="${esc(d.nombre || '')}" placeholder="Ej. Arriendo del local, Luz, Préstamo de Pedro" required></label>
    <div class="chips envolver" id="d-cat">${CATEGORIAS.map((c) => `<button type="button" class="chip ${d.categoria === c ? 'on' : ''}" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <label class="lbl">Valor *<input class="campo grande" name="monto" inputmode="numeric" value="${d.monto || ''}" placeholder="$"></label>
    <div class="chips" id="d-frec"><button type="button" class="chip ${d.frecuencia === 'mensual' ? 'on' : ''}" data-v="mensual">Cada mes</button><button type="button" class="chip ${d.frecuencia === 'unica' ? 'on' : ''}" data-v="unica">Un solo pago</button></div>
    <label class="lbl" id="l-dia">Día del mes en que se paga<input class="campo" name="dia_pago" inputmode="numeric" value="${esc(d.dia_pago || '')}" placeholder="Ej. 5"></label>
    <label class="lbl" id="l-vence">Fecha límite<input class="campo" type="datetime-local" name="vence" value="${aInputFecha(d.vence)}"></label>
    ${previa ? '' : `<label class="check" id="l-ya"><input type="checkbox" name="ya_pagado"> Lo de este mes ya está pagado</label>`}
    <label class="lbl">Recordarme cuántos días antes<input class="campo" name="aviso_dias" inputmode="numeric" value="${esc(d.aviso_dias ?? 5)}"></label>
    <label class="lbl">¿A quién se le paga? (opcional)<input class="campo" name="acreedor" value="${esc(d.acreedor || '')}" placeholder="Ej. Don Jorge, Enel, Claro"></label>
    <label class="lbl">Notas (opcional)<textarea class="campo" name="notas" rows="2" placeholder="Número de cuenta, referencia de pago…">${esc(d.notas || '')}</textarea></label>
    <h3>Facturas o comprobantes</h3>
    <div class="fotos" id="d-fotos">${fotos.map((f) => `<div class="foto" data-fid="${esc(f.id)}"><span class="cargando"></span><small>${esc(f.nota || (f.tipo === 'comprobante' ? 'Comprobante' : 'Factura'))}</small></div>`).join('')}</div>
    <label class="btn sec">${icono('camara')} Agregar foto de factura<input type="file" accept="image/*" multiple hidden id="d-in-fotos"></label>
    ${previa ? `<label class="check"><input type="checkbox" name="pausada" ${d.activa === false ? 'checked' : ''}> Pausada (ya no se paga, no recordar)</label>` : ''}
    ${previa && (previa.pagos || []).length ? `<div class="tarjeta-plana"><h3>Pagos</h3><ol class="historial">${[...previa.pagos].reverse().map((p) => `<li><b>${esc(M.pesos(p.monto))} · ${esc(p.metodo || '')}</b><small>${esc(p.periodo === 'unica' ? '' : 'Mes ' + p.periodo + ' · ')}${esc(M.fecha(p.fecha))}${p.autor ? ' · ' + esc(p.autor) : ''}</small></li>`).join('')}</ol></div>` : ''}
    <div class="fila-botones">${previa && e?.falta ? '<button type="button" class="btn sec" id="d-pagar">Registrar pago</button>' : ''}<button class="btn">${previa ? 'Guardar cambios' : 'Guardar'}</button></div>
    ${previa ? '<button type="button" class="btn sec peligro" id="d-borrar">Eliminar</button>' : ''}
  </form>`;
  const f = $('#f-deuda', el);
  const pintarFrec = () => {
    const m = $('#d-frec .on', el)?.dataset.v === 'mensual';
    $('#l-dia', el).hidden = !m; $('#l-vence', el).hidden = m;
    if ($('#l-ya', el)) $('#l-ya', el).hidden = !m;
  };
  const chipsUno = (sel) => $(sel, el).addEventListener('click', (ev) => { const c = ev.target.closest('.chip'); if (!c) return; $$(sel + ' .chip', el).forEach((x) => x.classList.toggle('on', x === c)); pintarFrec(); });
  chipsUno('#d-cat'); chipsUno('#d-frec'); pintarFrec();
  for (const div of $$('[data-fid]', el)) N.imagen(div.dataset.fid).then((b) => { if (b) div.innerHTML = `<img src="${URL.createObjectURL(b)}" alt="">` + div.innerHTML.replace('<span class="cargando"></span>', ''); });
  $('#d-in-fotos', el).addEventListener('change', async (ev) => {
    for (const a of ev.target.files) {
      const b = await comprimir(a); nuevas.push(b);
      $('#d-fotos', el).insertAdjacentHTML('beforeend', `<div class="foto"><img src="${URL.createObjectURL(b)}" alt=""><small>Nueva</small></div>`);
    }
    ev.target.value = '';
  });
  $('#d-pagar', el)?.addEventListener('click', async () => { if (await pagarDeuda(id)) vistaDeudaForm(el, id); });
  $('#d-borrar', el)?.addEventListener('click', async () => {
    if (!(await confirmar(`¿Eliminar "${d.nombre}" y sus pagos? No se puede deshacer.`, 'Eliminar'))) return;
    await N.guardar('deudas', { ...previa, borrado: 1 });
    toast('Eliminada', 'ok'); location.hash = '#/deudas';
  });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const frecuencia = $('#d-frec .on', el)?.dataset.v || 'mensual';
    const monto = numero(f.monto.value), dia = numero(f.dia_pago.value), vence = deInputFecha(f.vence.value);
    if (!f.nombre.value.trim()) return toast('Escribe qué es', 'error');
    if (!monto) return toast('Escribe el valor', 'error');
    if (frecuencia === 'mensual' && (dia < 1 || dia > 31)) return toast('El día de pago va del 1 al 31', 'error');
    if (frecuencia === 'unica' && !vence) return toast('Escoge la fecha límite', 'error');
    const ahora = N.ahora();
    const datos = {
      ...(previa || { id: N.id(), creado_en: ahora, registrado_por: N.estado.dispositivo?.nombre || '', pagos: [],
        dueno_id: N.estado.dispositivo?.id || '', dueno: N.estado.dispositivo?.nombre || '' }),
      nombre: f.nombre.value.trim(), categoria: $('#d-cat .on', el)?.dataset.v || 'Otro', monto, frecuencia,
      dia_pago: frecuencia === 'mensual' ? dia : null, vence: frecuencia === 'unica' ? vence : null,
      aviso_dias: Math.min(30, numero(f.aviso_dias.value)), acreedor: f.acreedor.value.trim(), notas: f.notas.value.trim(),
      activa: !(f.pausada?.checked),
    };
    if (!previa && frecuencia === 'mensual' && f.ya_pagado?.checked) {
      // empieza a contar desde el próximo mes
      const h = new Date(ahora); datos.desde = new Date(h.getFullYear(), h.getMonth() + 1, 1).getTime();
    } else if (!previa) datos.desde = ahora;
    const g = await N.guardar('deudas', datos);
    for (const b of nuevas) await N.guardarImagen(b, { tabla: 'deudas', id: g.id }, 'factura', 'Factura');
    toast('Guardado', 'ok');
    location.hash = '#/deudas';
  });
}

/** Deudas que hay que recordar (vencidas o dentro de sus días de aviso). */
export async function deudasPorRecordar(ahora = N.ahora()) {
  return (await N.lista('deudas')).map((d) => ({ d, e: estadoDeuda(d, ahora) })).filter(({ e }) => e.estado === 'vencida' || e.estado === 'pronto');
}
