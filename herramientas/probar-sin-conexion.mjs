// Prueba que la app abre SIN conexión gracias al service worker.
// Abre Edge o Chrome sin ventana, carga la app, corta la red y recarga.
// Uso (con el servidor encendido):  node herramientas/probar-sin-conexion.mjs [url]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_APP = process.argv[2] || 'http://127.0.0.1:8780/';
const NAVEGADORES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const exe = NAVEGADORES.find(existsSync);
if (!exe) { console.error('No se encontró Edge ni Chrome'); process.exit(2); }
const perfil = mkdtempSync(join(tmpdir(), 'moviltec-sw-'));
const PUERTO = 9333;
const nav = spawn(exe, ['--headless=new', `--remote-debugging-port=${PUERTO}`, `--user-data-dir=${perfil}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, id = 0;
const pendientes = new Map();
function enviar(method, params = {}, sessionId) {
  return new Promise((ok, mal) => {
    const n = ++id;
    pendientes.set(n, { ok, mal });
    ws.send(JSON.stringify({ id: n, method, params, sessionId }));
  });
}

let codigo = 1;
try {
  let info;
  for (let i = 0; i < 40 && !info; i++) {
    try { info = await (await fetch(`http://127.0.0.1:${PUERTO}/json/version`)).json(); } catch { await esperar(250); }
  }
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pendientes.has(m.id)) {
      const p = pendientes.get(m.id); pendientes.delete(m.id);
      m.error ? p.mal(new Error(m.error.message)) : p.ok(m.result);
    }
  });
  const { targetId } = await enviar('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await enviar('Target.attachToTarget', { targetId, flatten: true });
  const evaluar = async (expr) => (await enviar('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await enviar('Network.enable', {}, sessionId);
  await enviar('Page.enable', {}, sessionId);
  await enviar('Page.navigate', { url: URL_APP }, sessionId);
  await esperar(1500);
  const sw = await evaluar(`(async () => { const r = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 8000))]); await new Promise(r => setTimeout(r, 800)); const c = await caches.keys(); const n = c.length ? (await (await caches.open(c[0])).keys()).length : 0; return { activo: !!r?.active, cache: c, archivos: n }; })()`);
  console.log('Service worker:', JSON.stringify(sw));
  await enviar('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sessionId);
  await enviar('Page.reload', { ignoreCache: false }, sessionId);
  await esperar(2500);
  const pantalla = await evaluar(`({ titulo: document.title, cargo: !!document.querySelector('.nav') && !document.querySelector('#vista')?.textContent.includes('Cargando'), texto: document.querySelector('#vista')?.innerText.slice(0, 80), enLinea: navigator.onLine })`);
  console.log('Sin conexión:', JSON.stringify(pantalla));
  if (sw?.activo && sw.archivos >= 15 && pantalla?.cargo) { console.log('OK: la app abre sin conexión.'); codigo = 0; }
  else console.log('FALLÓ: la app no abrió sin conexión.');
} catch (e) {
  console.error('Error:', e.message);
} finally {
  try { ws?.close(); } catch { /* */ }
  nav.kill();
  await esperar(800);
  try { rmSync(perfil, { recursive: true, force: true }); } catch { /* el navegador puede tardar en soltar el perfil */ }
  process.exit(codigo);
}
