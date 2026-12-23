// Utilidades de interfaz.
export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function toast(texto, tipo = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + tipo;
  t.textContent = texto;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('ver'));
  setTimeout(() => { t.classList.remove('ver'); setTimeout(() => t.remove(), 300); }, 2600);
}

/** Hoja inferior (bottom sheet) con contenido HTML. Devuelve el elemento y una función para cerrar. */
export function hoja(html, { alCerrar } = {}) {
  const fondo = document.createElement('div');
  fondo.className = 'hoja-fondo';
  fondo.innerHTML = `<div class="hoja" role="dialog" aria-modal="true"><div class="hoja-asa"></div><button type="button" class="hoja-x" data-cerrar aria-label="Cerrar">×</button>${html}</div>`;
  document.body.appendChild(fondo);
  requestAnimationFrame(() => fondo.classList.add('ver'));
  const cerrar = () => {
    fondo.classList.remove('ver');
    setTimeout(() => fondo.remove(), 250);
    alCerrar?.();
  };
  fondo.addEventListener('click', (e) => { if (e.target === fondo || e.target.closest('[data-cerrar]')) cerrar(); });
  return { el: fondo.querySelector('.hoja'), cerrar };
}

export function confirmar(texto, si = 'Sí', no = 'Cancelar') {
  return new Promise((ok) => {
    const { el, cerrar } = hoja(`<p class="hoja-texto">${esc(texto)}</p>
      <div class="fila-botones"><button class="btn sec" data-r="0">${esc(no)}</button><button class="btn" data-r="1">${esc(si)}</button></div>`,
    { alCerrar: () => ok(false) });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { ok(b.dataset.r === '1'); cerrar(); }
    });
  });
}

export function pedirTexto(titulo, { tipo = 'text', placeholder = '', valor = '', boton = 'Aceptar', modo = 'text' } = {}) {
  return new Promise((ok) => {
    let listo = false;
    const { el, cerrar } = hoja(`<h3>${esc(titulo)}</h3>
      <form class="pila"><input class="campo" type="${tipo}" inputmode="${modo}" placeholder="${esc(placeholder)}" value="${esc(valor)}" autocomplete="off">
      <button class="btn">${esc(boton)}</button></form>`, { alCerrar: () => { if (!listo) ok(null); } });
    const inp = el.querySelector('input');
    setTimeout(() => inp.focus(), 250);
    el.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault(); listo = true; ok(inp.value); cerrar();
    });
  });
}

/** Reduce una foto a máx. 1600 px en JPEG para que suba rápido por Wi-Fi. */
export async function comprimir(archivo, max = 1600, calidad = 0.8) {
  try {
    const bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob((b) => ok(b || archivo), 'image/jpeg', calidad));
  } catch {
    return archivo;
  }
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
export function tiempoRelativo(ms) {
  if (!ms) return 'nunca';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 0) {
    const f = -s;
    if (f < 3600) return `en ${Math.round(f / 60)} min`;
    if (f < 86400) return `en ${Math.round(f / 3600)} h`;
    return 'en ' + plural(Math.round(f / 86400), 'día', 'días');
  }
  if (s < 60) return 'hace un momento';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return 'hace ' + plural(Math.round(s / 86400), 'día', 'días');
}

/** yyyy-mm-ddThh:mm local para <input type=datetime-local> */
export function aInputFecha(ms) {
  if (!ms) return '';
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}
export function deInputFecha(v) {
  return v ? new Date(v).getTime() : null;
}

export function numero(v) {
  const n = Number(String(v ?? '').replace(/[^\d]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export const ICONOS = {
  inicio: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  avisos: '<path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0"/>',
  mas: '<path d="M12 5v14M5 12h14"/>',
  ventas: '<path d="M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm3 15h4"/>',
  ajustes: '<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  atras: '<path d="M15 18l-6-6 6-6"/>',
  camara: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
  wa: '<path d="M20 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-4.2A8.5 8.5 0 1 1 20 11.5z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .9c-1-.5-2.3-1.8-2.8-2.8l.9-1-1-2z"/>',
  correo: '<path d="M3 6h18v12H3z"/><path d="M3 7l9 6 9-6"/>',
  compartir: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/>',
  buscar: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.7-4.3M4 13a8 8 0 0 0 14.7 4.3"/><path d="M20 4v5h-5M4 20v-5h5"/>',
  reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  editar: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  pesos: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
  tecnico: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  repuestos: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
};
export function icono(nombre, clase = '') {
  return `<svg class="ico ${clase}" viewBox="0 0 24 24" aria-hidden="true">${ICONOS[nombre] || ''}</svg>`;
}
