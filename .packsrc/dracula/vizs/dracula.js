/*
 * Mod wizualizera: dracula — „płomienie" świec: każdy słupek FFT to
 * kształt płomienia (łza) z gradientem fiolet→róż, drżący od t,
 * z jaśniejszym rdzeniem. Gotycki klimat.
 * Kontrakt: drawViz_dracula(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
function drawViz_dracula(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const cA = vz[0] || '189,147,249'; // purple
  const cB = vz[1] || '255,121,198'; // pink
  const cC = vz[2] || '139,233,253'; // cyan

  const base = VH * 0.9;
  const span = VH * 0.72;
  const gap = 6;
  const bw = (VW - gap * (BARS - 1)) / BARS;

  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.5);
    const h = Math.max(4, v * span);
    const x = i * (bw + gap);
    const cx = x + bw / 2;
    const flick = 1 + Math.sin(t * 11 + i * 1.9) * 0.06 + Math.sin(t * 23 + i * 0.7) * 0.04;
    const hh = h * flick;
    const w = bw * (0.75 + 0.25 * Math.sin(t * 7 + i));
    const top = base - hh;

    // kształt płomienia: podstawa szeroka, grot smukły, falująca
    const sway = Math.sin(t * 5 + i * 0.9) * w * 0.12;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, base);
    ctx.bezierCurveTo(cx - w / 2, base - hh * 0.45, cx - w * 0.28 + sway, top + hh * 0.28, cx + sway, top);
    ctx.bezierCurveTo(cx + w * 0.28 + sway, top + hh * 0.28, cx + w / 2, base - hh * 0.45, cx + w / 2, base);
    ctx.closePath();

    const g = ctx.createLinearGradient(0, top, 0, base);
    g.addColorStop(0, `rgba(${cC},${0.5 + 0.4 * v})`);
    g.addColorStop(0.4, `rgba(${cB},${0.55 + 0.35 * v})`);
    g.addColorStop(1, `rgba(${cA},${0.3 + 0.3 * v})`);
    ctx.fillStyle = g;
    ctx.fill();

    // rdzeń
    ctx.fillStyle = `rgba(255,235,255,${0.25 + 0.5 * v})`;
    ctx.beginPath();
    ctx.ellipse(cx + sway * 0.5, base - hh * 0.3, w * 0.16, hh * 0.16, 0, 0, 6.2832);
    ctx.fill();
  }

  // świeczki — linia bazy
  ctx.strokeStyle = 'rgba(189,147,249,0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, base + 0.5);
  ctx.lineTo(VW, base + 0.5);
  ctx.stroke();

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
