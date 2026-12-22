// Dibujador de patrón 3×3 (como el de Android). Puntos numerados así:
//  1 2 3
//  4 5 6
//  7 8 9
// El resultado es un texto tipo "1-5-9-6". Si el trazo pasa por encima de un punto sin
// tocarlo (por ejemplo de 1 a 3 pasa por 2), ese punto se agrega, igual que en el teléfono.

const POS = (n) => ({ x: ((n - 1) % 3) * 100 + 50, y: Math.floor((n - 1) / 3) * 100 + 50 });

export function intermedio(a, b) {
  const pa = POS(a), pb = POS(b);
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  for (let n = 1; n <= 9; n++) {
    const p = POS(n);
    if (n !== a && n !== b && p.x === mx && p.y === my) return n;
  }
  return null;
}

function svgBase() {
  let s = '<svg viewBox="0 0 300 300" class="patron-svg"><g class="lineas"></g>';
  for (let n = 1; n <= 9; n++) {
    const p = POS(n);
    s += `<circle class="punto" data-n="${n}" cx="${p.x}" cy="${p.y}" r="14"/><circle class="aro" data-n="${n}" cx="${p.x}" cy="${p.y}" r="34"/>`;
  }
  return s + '<line class="guia" x1="0" y1="0" x2="0" y2="0"/></svg>';
}

function pintar(svg, seq, cursor) {
  const g = svg.querySelector('.lineas');
  let html = '';
  for (let i = 1; i < seq.length; i++) {
    const a = POS(seq[i - 1]), b = POS(seq[i]);
    html += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }
  if (seq.length) {
    const ini = POS(seq[0]);
    html += `<circle class="inicio" cx="${ini.x}" cy="${ini.y}" r="22"/>`;
  }
  g.innerHTML = html;
  svg.querySelectorAll('.punto').forEach((c) => c.classList.toggle('activo', seq.includes(+c.dataset.n)));
  const guia = svg.querySelector('.guia');
  if (cursor && seq.length) {
    const u = POS(seq[seq.length - 1]);
    guia.setAttribute('x1', u.x); guia.setAttribute('y1', u.y);
    guia.setAttribute('x2', cursor.x); guia.setAttribute('y2', cursor.y);
    guia.style.display = '';
  } else guia.style.display = 'none';
}

/** Crea el dibujador dentro de `contenedor`. alCambiar(texto) se llama al soltar el dedo. */
export function dibujador(contenedor, alCambiar, inicial = '') {
  contenedor.innerHTML = svgBase();
  const svg = contenedor.querySelector('svg');
  let seq = inicial ? inicial.split('-').map(Number) : [];
  let dibujando = false;
  pintar(svg, seq);

  const punto = (e) => {
    const r = svg.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 300, y: ((e.clientY - r.top) / r.height) * 300 };
  };
  const tocar = (p) => {
    for (let n = 1; n <= 9; n++) {
      const c = POS(n);
      if (Math.hypot(c.x - p.x, c.y - p.y) < 36 && !seq.includes(n)) {
        const ult = seq[seq.length - 1];
        const medio = ult ? intermedio(ult, n) : null;
        if (medio && !seq.includes(medio)) seq.push(medio);
        seq.push(n);
        navigator.vibrate?.(8);
      }
    }
  };
  svg.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    seq = []; dibujando = true;
    const p = punto(e); tocar(p); pintar(svg, seq, p);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!dibujando) return;
    const p = punto(e); tocar(p); pintar(svg, seq, p);
  });
  const fin = () => {
    if (!dibujando) return;
    dibujando = false; pintar(svg, seq);
    alCambiar(seq.length >= 2 ? seq.join('-') : '');
  };
  svg.addEventListener('pointerup', fin);
  svg.addEventListener('pointercancel', fin);
  return { limpiar() { seq = []; pintar(svg, seq); alCambiar(''); } };
}

/** Muestra un patrón guardado (solo lectura), con el inicio marcado. */
export function mostrar(contenedor, texto) {
  contenedor.innerHTML = svgBase();
  const svg = contenedor.querySelector('svg');
  svg.classList.add('solo-lectura');
  pintar(svg, (texto || '').split('-').filter(Boolean).map(Number));
}
