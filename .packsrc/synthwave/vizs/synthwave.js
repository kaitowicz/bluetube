/*
 * Mod wizualizera: synthwave — neonowe słupki z gradientem
 * magenta→cyjan, poświata, zaokrąglone „szklane" czubki
 * i odbicie na podłodze siatki.
 * Kontrakt: drawViz_synthwave(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
function drawViz_synthwave(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const cA = vz[0] || '255,46,154';
  const cB = vz[1] || '0,229,255';
  const cC = vz[2] || '123,47,247';

  const base = VH * 0.9;
  const span = VH * 0.74;
  const gap = 5;
  const bw = (VW - gap * (BARS - 1)) / BARS;
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);

  ctx.globalCompositeOperation = 'lighter';

  // odbicie — przygaszone, odwrócone
  ctx.save();
  ctx.globalAlpha = 0.14;
  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(2, v * span);
    const x = i * (bw + gap) + bw / 2;
    const g = ctx.createLinearGradient(0, base, 0, base + h * 0.5);
    g.addColorStop(0, `rgba(${cA},0.6)`);
    g.addColorStop(1, `rgba(${cB},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, base + h * 0.25, bw * 0.5, h * 0.25, 0, 0, 6.2832);
    ctx.fill();
  }
  ctx.restore();

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.45);
    const h = Math.max(3, v * span + pulse * 1.5 * v);
    const x = i * (bw + gap);
    const wob = Math.sin(t * 3 + i * 0.55) * 2 * v;
    const top = base - h + wob;

    // neonowy gradient: fiolet -> magenta -> cyjan u góry
    const grad = ctx.createLinearGradient(0, top, 0, base);
    grad.addColorStop(0, `rgba(${cB},${0.9})`);
    grad.addColorStop(0.35, `rgba(${cA},${0.75 + 0.25 * v})`);
    grad.addColorStop(1, `rgba(${cC},${0.25 + 0.3 * v})`);

    ctx.shadowColor = `rgba(${cA},0.8)`;
    ctx.shadowBlur = 8 + 14 * v;
    ctx.fillStyle = grad;
    const r = Math.min(bw / 2, 5);
    ctx.beginPath();
    ctx.roundRect(x, top, bw, base - top + 2, [r, r, 0, 0]);
    ctx.fill();
    ctx.shadowBlur = 0;

    // jasny „kapelusz" na czubku
    ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.45 * v})`;
    ctx.beginPath();
    ctx.ellipse(x + bw / 2, top + 2, bw * 0.32, 2.5, 0, 0, 6.2832);
    ctx.fill();
  }

  // linia horyzontu — neon
  ctx.strokeStyle = `rgba(${cA},0.5)`;
  ctx.lineWidth = 1.5;
  ctx.shadowColor = `rgba(${cA},0.9)`;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(0, base + 0.5);
  ctx.lineTo(VW, base + 0.5);
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
