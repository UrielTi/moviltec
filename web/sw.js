// Service worker: guarda la app en el celular para abrirla aunque el PC esté apagado o lejos.
// Los datos no pasan por aquí (van en IndexedDB); la API nunca se guarda en caché.
//
// Este archivo casi nunca cambia. Las versiones nuevas de la app NO dependen de él: la app le pide
// que baje los archivos de la versión del PC desde cualquier dirección donde el PC responda
// (Wi-Fi, Tailscale…), aunque la dirección donde se instaló la app ya no sirva. Así no hay que
// volver a escanear el QR cuando cambia la IP del PC.
const CARGADOR = 3;            // sube solo si cambia este archivo
const META = 'moviltec-meta';  // guarda cuál versión está activa

let activaMem = '';
const cmpVersion = (a, b) => {
  const pa = a.replace(/^moviltec-v/, '').split('.').map(Number), pb = b.replace(/^moviltec-v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
async function activa() {
  if (activaMem) return activaMem;
  const r = await (await caches.open(META)).match('/activa');
  const nombre = r ? await r.text() : '';
  const ks = await caches.keys();
  if (nombre && ks.includes(nombre)) return (activaMem = nombre);
  // versiones de antes (un caché por versión): la más nueva
  return (activaMem = ks.filter((k) => k.startsWith('moviltec-v')).sort(cmpVersion).pop() || '');
}

/** Baja completa la versión de la app que tiene el PC en `base` ('' = esta misma dirección). */
async function traer(base) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 90000);
  try {
    const m = await fetch(base + '/api/app', { cache: 'no-store', signal: ctl.signal }).then((r) => {
      if (!r.ok) throw new Error('el PC respondió ' + r.status);
      return r.json();
    });
    if (!m?.version || !Array.isArray(m.archivos) || !m.archivos.length) throw new Error('el PC no mandó la lista de archivos');
    const nombre = 'moviltec-v' + m.version;
    if (nombre === await activa()) return { version: m.version, ya: true };
    // todo se baja primero; solo si llegó completo pasa a ser la versión activa (nunca queda mezclada)
    const bajados = [];
    for (const f of m.archivos) {
      const r = await fetch(base + f, { cache: 'reload', mode: base ? 'cors' : 'same-origin', signal: ctl.signal });
      if (!r.ok) throw new Error(`no llegó ${f} (${r.status})`);
      bajados.push([f, new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } })]);
    }
    await caches.delete(nombre);
    const c = await caches.open(nombre);
    for (const [f, r] of bajados) {
      await c.put(f, r.clone());
      if (f === '/index.html') await c.put('/', r.clone());
    }
    await (await caches.open(META)).put('/activa', new Response(nombre));
    activaMem = nombre;
    for (const k of await caches.keys()) if (k.startsWith('moviltec-v') && k !== nombre) await caches.delete(k);
    return { version: m.version };
  } finally { clearTimeout(t); }
}

self.addEventListener('install', (e) => {
  // si ya hay una versión guardada, sigue sirviendo aunque ahora no se pueda bajar nada
  e.waitUntil(traer('').catch(async (err) => { if (!(await activa())) throw err; }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d === 'activar') return self.skipWaiting();
  if (d.tipo === 'version') {
    e.waitUntil(activa().then((n) => e.source?.postMessage({ tipo: 'version', id: d.id, version: n.replace(/^moviltec-v/, ''), cargador: CARGADOR })));
  }
  if (d.tipo === 'traer') {
    const base = typeof d.base === 'string' && /^https?:\/\/[^/]+$/.test(d.base) && d.base !== location.origin ? d.base : '';
    e.waitUntil(traer(base)
      .then((r) => e.source?.postMessage({ tipo: 'traido', id: d.id, ...r }))
      .catch((err) => e.source?.postMessage({ tipo: 'error', id: d.id, motivo: err.name === 'AbortError' ? 'tardó demasiado' : String(err.message || err) })));
  }
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (['/admin', '/instalar', '/ca.crt', '/sw.js'].includes(url.pathname)) return;
  const clave = e.request.mode === 'navigate' ? '/index.html' : url.pathname;
  // la copia guardada de la versión activa (rápido y sin conexión)
  e.respondWith(activa().then(async (n) => {
    const guardada = n && await (await caches.open(n)).match(clave);
    if (guardada) return guardada;
    const r = await fetch(e.request).catch(() => null);
    return r || new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }));
});

// tocar el aviso de "queda 1 hora" abre la orden
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = './' + (e.notification.data?.url || '');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ls) => {
    const c = ls[0];
    if (c) { c.navigate?.(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
