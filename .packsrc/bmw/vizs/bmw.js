/*
 * Mod wizualizera: bmw — „nerki" / chromowane listwy: słupki jak
 * elementy atrapy — pionowe, ze srebrnym gradientem i niebieską
 * poświatą na grzebieniach.
 * Kontrakt: drawViz_bmw(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
function drawViz_bmw(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const cA = vz[0] || '77,141,255';
  const cB = vz[1] || '192,200,220';

  const base = VH * 0.9;
  const span = VH * 0.72;
  const gap = 6;
  const bw = (VW - gap * (BARS - 1)) / BARS;

  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(4, v * span);
    const x = i * (bw + gap);
    const top = base - h;

    // srebrna listwa — gradient pionowy
    const g = ctx.createLinearGradient(0, top, 0, base);
    g.addColorStop(0, `rgba(${cB},${0.85})`);
    g.addColorStop(0.5, `rgba(${cA},${0.55 + 0.3 * v})`);
    g.addColorStop(1, `rgba(30,45,80,${0.5})`);
    ctx.fillStyle = g;
    const r = Math.min(bw * 0.3, 4);
    ctx.beginPath();
    ctx.roundRect(x, top, bw, base - top + 1, [r, r, 0, 0]);
    ctx.fill();

    // błyszcząca krawędź lewa — „chrom"
    ctx.fillStyle = `rgba(230,240,255,${0.35 + 0.4 * v})`;
    ctx.fillRect(x + 1, top + 1, 1.6, base - top - 2);

    // niebieska korona na szczycie przy głośnym paśmie
    if (v > 0.55) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 5 + i * 0.8);
      ctx.fillStyle = `rgba(${cA},${0.4 + 0.5 * v * pulse})`;
      ctx.beginPath();
      ctx.ellipse(x + bw / 2, top, bw * 0.55, 2.5, 0, 0, 6.2832);
      ctx.fill();
      ctx.shadowColor = `rgba(${cA},0.9)`;
      ctx.shadowBlur = 10 * v;
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  // podstawa — linia atrapy
  ctx.strokeStyle = 'rgba(160,180,220,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, base + 0.5);
  ctx.lineTo(VW, base + 0.5);
  ctx.stroke();

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
