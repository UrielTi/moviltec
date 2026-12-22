// Panel de firma con el dedo. Exporta PNG.
export function panelFirma(canvas) {
  const ctx = canvas.getContext('2d');
  let vacio = true, dibujando = false, ult = null;
  const ajustar = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, r.width, r.height);
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    vacio = true;
  };
  ajustar();
  const p = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    dibujando = true; ult = p(e);
    ctx.beginPath(); ctx.arc(ult.x, ult.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill();
    vacio = false;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dibujando) return;
    const q = p(e);
    ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ult = q;
  });
  const fin = () => { dibujando = false; };
  canvas.addEventListener('pointerup', fin);
  canvas.addEventListener('pointercancel', fin);
  return {
    limpiar: ajustar,
    get vacio() { return vacio; },
    png: () => new Promise((ok) => canvas.toBlob(ok, 'image/png')),
  };
}
