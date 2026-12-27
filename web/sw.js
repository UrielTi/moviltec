// Service worker: guarda la app en el celular para abrirla aunque el PC esté apagado o lejos.
// Los datos no pasan por aquí (van en IndexedDB); la API nunca se guarda en caché.
const VERSION = 'moviltec-v1.8.1';   // igual a VERSION de servidor/moviltec.py: al cambiar, los celulares se actualizan
const ARCHIVOS = [
  '/', '/index.html', '/app.css', '/manifest.webmanifest',
  '/js/app.js', '/js/nucleo.js', '/js/db.js', '/js/sync-core.js', '/js/mensajes.js', '/js/cripto.js',
  '/js/ui.js', '/js/ordenes.js', '/js/ventas.js', '/js/patron.js', '/js/firma.js', '/js/taller.js', '/js/metricas.js', '/js/repuestos.js', '/js/equipo.js', '/js/catalogo.js', '/js/catalogo-datos.js', '/js/deudas.js', '/js/deudas-datos.js',
  '/temas.css', '/iconos/icono.svg', '/iconos/logo.png', '/iconos/favicon.png', '/iconos/icono-180.png', '/iconos/icono-192.png', '/iconos/icono-512.png',
];

// Cada versión se guarda completa y de una sola vez (sin la caché HTTP): nunca quedan archivos de
// dos versiones mezclados, que dejarían la app en blanco.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (['/admin', '/instalar', '/ca.crt'].includes(url.pathname)) return;
  const clave = e.request.mode === 'navigate' ? '/index.html' : url.pathname;
  // La copia guardada de esta versión (rápido y sin conexión). Lo nuevo llega solo con una versión
  // nueva del service worker, que trae todos los archivos juntos.
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const guardada = await cache.match(clave);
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
