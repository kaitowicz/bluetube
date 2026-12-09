/*
 * Mod wizualizera: dino — „pixel blocks": słupki zbudowane z
 * kwadratowych klocków (8-bit), różowo-fuksjowe z białymi
 * pikselami na czubku. Wysokość z FFT.
 * Kontrakt: drawViz_dino(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
const DN_PX = 10; // rozmiar "piksela"

function drawViz_dino(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const cA = vz[0] || '255,93,162';
  const cB = vz[1] || '199,125,255';
  const cC = vz[2] || '255,158,207';

  const base = VH * 0.9;
  const span = VH * 0.74;
  const gap = 6;
  const bw = (VW - gap * (BARS - 1)) / BARS;

  ctx.globalCompositeOperation = 'source-over';

  // ziemia — pikselowa linia
  ctx.fillStyle = 'rgba(199,125,255,0.3)';
  for (let x = 0; x < VW; x += DN_PX) {
    ctx.fillRect(x, base, DN_PX - 1, 2);
  }

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(DN_PX, v * span);
    const x = i * (bw + gap);
    const wob = Math.sin(t * 4 + i * 0.8) * 2 * v;
    const top = base - h + wob;

    // kolumna z klocków — kwantyzacja do siatki DN_PX
    const rows = Math.floor((base - top) / DN_PX);
    for (let r = 0; r < rows; r++) {
      const y = base - (r + 1) * DN_PX;
      const isTop = r === rows - 1;
      const fade = 1 - r / (rows + 1);
      let col = r % 3 === 0 ? cB : cA;
      if (isTop) col = '255,240,248';
      ctx.fillStyle = `rgba(${col},${isTop ? 0.95 : 0.35 + 0.55 * fade})`;
      // klocek zmaleje dla efektu piksela
      ctx.fillRect(x + 1, y + 1, bw - 2, DN_PX - 2);
      // ciemniejsza krawędź prawego boku — głębia
      ctx.fillStyle = `rgba(60,10,45,${0.25 * fade})`;
      ctx.fillRect(x + bw - 3, y + 1, 2, DN_PX - 2);
    }

    // głowa — "oczy" dino na czubku
    if (v > 0.35) {
      ctx.fillStyle = `rgba(${cC},${0.5 + 0.5 * v})`;
      ctx.fillRect(x + bw * 0.2, top - DN_PX * 0.6, bw * 0.18, DN_PX * 0.5);
      ctx.fillRect(x + bw * 0.62, top - DN_PX * 0.6, bw * 0.18, DN_PX * 0.5);
    }
  }

  ctx.globalAlpha = 1;
}
