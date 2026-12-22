// Cifrado de contraseñas, PIN y patrones de desbloqueo de los equipos.
// La clave sale del PIN de seguridad del taller (PBKDF2) y nunca se guarda: en la base del PC y
// en los celulares solo queda el texto cifrado (AES-GCM).
const ITER = 210000;
const VERIFICADOR = 'moviltec-ok';

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function disponible() {
  return !!(globalThis.crypto && crypto.subtle);
}

export function nuevaSal() {
  return b64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function derivar(pin, sal) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: deB64(sal), iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function cifrar(clave, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, clave, new TextEncoder().encode(String(texto)));
  return { iv: b64(iv), ct: b64(ct) };
}

export async function descifrar(clave, { iv, ct }) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv) }, clave, deB64(ct));
  return new TextDecoder().decode(pt);
}

export const crearVerificador = (clave) => cifrar(clave, VERIFICADOR);

export async function verificar(clave, verificador) {
  try { return (await descifrar(clave, verificador)) === VERIFICADOR; } catch { return false; }
}
