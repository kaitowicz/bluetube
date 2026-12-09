/*
 * Mod wizualizera: prism — kryształowe odłamki lodu wznoszące się
 * z linii bazowej; wysokość i jasność z FFT, facetowe krawędzie,
 * gradient lodu i delikatne odbicie w „wodzie".
 * Kontrakt: drawViz_prism(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
function drawViz_prism(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const c = (i) => vz[i] || vz[vz.length - 1] || '125,211,252';

  const base = VH * 0.88;
  const span = VH * 0.72;
  const gap = 4;
  const bw = (VW - gap * (BARS - 1)) / BARS;

  ctx.globalCompositeOperation = 'lighter';

  // odbicie — te same kryształy, odwrócone i przygaszone
  ctx.save();
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.35);
    const h = Math.max(2, v * span);
    const x = i * (bw + gap);
    const cx = x + bw / 2;
    const g = ctx.createLinearGradient(0, base, 0, base + h * 0.5);
    g.addColorStop(0, `rgba(${c(i % vz.length || 0)},0.5)`);
    g.addColorStop(1, `rgba(${c(i % vz.length || 0)},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx, base + 2);
    ctx.lineTo(cx + bw * 0.32, base + h * 0.42);
    ctx.lineTo(cx, base + h * 0.5);
    ctx.lineTo(cx - bw * 0.32, base + h * 0.42);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // kryształy
  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(2.5, v * span);
    const x = i * (bw + gap);
    const cx = x + bw / 2;
    const wob = Math.sin(t * 2 + i * 0.7) * 1.5 * v;
    const top = base - h + wob;

    const col = c(i % Math.max(1, vz.length));
    const grad = ctx.createLinearGradient(0, top, 0, base);
    grad.addColorStop(0, `rgba(255,255,255,${0.55 + 0.4 * v})`);
    grad.addColorStop(0.25, `rgba(${col},${0.5 + 0.4 * v})`);
    grad.addColorStop(1, `rgba(${col},${0.12 + 0.2 * v})`);

    // bryła kryształu: grot -> barki -> podstawa
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx + bw * 0.52, base - h * 0.42);
    ctx.lineTo(cx + bw * 0.40, base);
    ctx.lineTo(cx - bw * 0.40, base);
    ctx.lineTo(cx - bw * 0.52, base - h * 0.42);
    ctx.closePath();
    ctx.fill();

    // fasety — linie od grotu do podstawy
    ctx.strokeStyle = `rgba(224,242,254,${0.10 + 0.25 * v})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx - bw * 0.40, base);
    ctx.moveTo(cx, top);
    ctx.lineTo(cx + bw * 0.40, base);
    ctx.moveTo(cx + bw * 0.52, base - h * 0.42);
    ctx.lineTo(cx - bw * 0.52, base - h * 0.42);
    ctx.stroke();
  }

  // linia bazowa — błyszczący lód
  ctx.strokeStyle = 'rgba(186,230,253,0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, base + 0.5);
  ctx.lineTo(VW, base + 0.5);
  ctx.stroke();

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
