/*
 * Mod wizualizera: bars — klasyczne słupki z gradientu.
 * Kontrakt: drawViz_bars(t, ctx, env) [+ resetViz_bars(env)].
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 * vals/peaks to Float32Array długości bars, wartości ~0..1.
 */
function drawViz_bars(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const c = (i) => vz[i] || vz[vz.length - 1] || '56,189,248';

  const grad = ctx.createLinearGradient(0, VH, 0, 0);
  grad.addColorStop(0, `rgba(${c(0)},0.95)`);
  grad.addColorStop(0.55, `rgba(${c(1)},0.9)`);
  grad.addColorStop(1, `rgba(${c(2)},0.95)`);
  ctx.fillStyle = grad;

  const gap = 3;
  const bw = (VW - gap * (BARS - 1)) / BARS;

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.35);
    const h = Math.max(1.5, v * VH * 0.94);
    const x = i * (bw + gap);
    ctx.globalAlpha = 0.3 + 0.7 * v;
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(x, VH - h, bw, h, [3, 3, 0, 0]);
      ctx.fill();
    } else {
      ctx.fillRect(x, VH - h, bw, h);
    }
  }
  ctx.globalAlpha = 1;
}
