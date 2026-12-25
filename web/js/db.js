// Almacenamiento local del celular (IndexedDB). Todo lo del día queda aquí aunque no haya PC.
const NOMBRE = 'moviltec';
const VERSION = 4;   // 2: repuestos · 3: catálogo de celulares para vender · 4: deudas
export const STORES = ['ordenes', 'eventos', 'fotos', 'ventas', 'config', 'archivos', 'meta', 'repuestos', 'catalogo', 'deudas'];

let _db;
export function abrir() {
  if (_db) return Promise.resolve(_db);
  return new Promise((ok, mal) => {
    const r = indexedDB.open(NOMBRE, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'meta' ? 'k' : 'id' });
      }
    };
    r.onsuccess = () => { _db = r.result; ok(_db); };
    r.onerror = () => mal(r.error);
  });
}

function tx(store, modo, fn) {
  return abrir().then((db) => new Promise((ok, mal) => {
    const t = db.transaction(store, modo);
    const s = t.objectStore(store);
    let res;
    const p = fn(s);
    if (p) p.onsuccess = () => { res = p.result; };
    t.oncomplete = () => ok(res);
    t.onerror = () => mal(t.error);
    t.onabort = () => mal(t.error || new Error('Transacción cancelada'));
  }));
}

export const obtener = (store, id) => tx(store, 'readonly', (s) => s.get(id));
export const todos = (store) => tx(store, 'readonly', (s) => s.getAll());
export const poner = (store, obj) => tx(store, 'readwrite', (s) => s.put(obj));
export const quitar = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));

/** Varias escrituras en una sola transacción (atómico). */
export function ponerVarios(store, lista) {
  return abrir().then((db) => new Promise((ok, mal) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const o of lista) s.put(o);
    t.oncomplete = () => ok();
    t.onerror = () => mal(t.error);
  }));
}

export async function meta(k, porDefecto = null) {
  const r = await obtener('meta', k);
  return r ? r.v : porDefecto;
}
export const ponerMeta = (k, v) => poner('meta', { k, v });

/** Pide al navegador que no borre los datos si falta espacio. */
export async function pedirPersistencia() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}
