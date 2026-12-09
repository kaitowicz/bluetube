/*
 * Mod wizualizera: matrix — deszcz binarny: każdy pasma FFT to kolumna
 * spadających „cyfrowych" komórek; wysokość kolumny z_fft, głowa
 * kolumny jaśniejsza, reszta przygaszona. Zielony neon + scanlines.
 * Kontrakt: drawViz_matrix(t, ctx, env).
 * env = { W, H, DPR, theme: () => {blobs,dust,stars,viz},
 *         viz: { vals, peaks, energy, level, playing, bars } }
 */
const MX_CELL = 9;      // wysokość komórki
const MX_GAP = 5;       // odstęp między kolumnami

function drawViz_matrix(t, ctx, env) {
  const { W: VW, H: VH } = env;
  const { vals, bars: BARS } = env.viz;
  const vz = env.theme().viz || [];
  const cHead = vz[0] || '0,255,65';
  const cTail = vz[1] || '57,255,20';
  const cDim = vz[2] || '0,150,60';

  const bw = (VW - MX_GAP * (BARS - 1)) / BARS;
  const maxCells = Math.floor(VH / MX_CELL);
  const speed = 26; // px/s opadania

  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < BARS; i++) {
    const v = Math.min(1, vals[i] * 1.5);
    const lit = Math.max(1, Math.floor(v * maxCells));
    const x = i * (bw + MX_GAP);
    const phase = (t * speed + i * 37) % (VH + MX_CELL * 4);

    for (let k = 0; k < lit; k++) {
      // komórka wspina się od dołu; głowa (ostatnia) jaśniejsza
      const y = VH - k * MX_CELL - (phase % MX_CELL);
      if (y < -MX_CELL || y > VH + MX_CELL) continue;
      const head = k === lit - 1;
      const fade = 1 - k / (lit + 2);
      ctx.fillStyle = head
        ? `rgba(${cHead},${0.45 + 0.55 * fade})`
        : `rgba(${k < lit * 0.4 ? cTail : cDim},${0.55 * fade})`;
      ctx.fillRect(x, y, bw, MX_CELL - 1.5);
    }
  }

  // scanlines
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < VH; y += 4) ctx.fillRect(0, y, VW, 1);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
