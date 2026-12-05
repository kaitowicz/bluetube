/*
 * Mod animacji: aurora — dryfujące plamy światła + unoszące się pyłki.
 * Kontrakt: drawMod_aurora(t, ctx, env) + resetMod_aurora(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
let blobs = [];
let parts = [];

function resetMod_aurora(env) {
  const theme = env.theme();
  blobs = (theme.blobs || []).map(([c, amp, sp, ph]) => ({
    c, amp, sp, ph,
    ax: amp * (0.8 + Math.random() * 0.5),
    ay: amp * (0.7 + Math.random() * 0.5),
    px: (Math.random() - 0.5) * 0.3,
    py: (Math.random() - 0.5) * 0.3,
  }));
  parts = [];
  const n = Math.min(120, Math.max(40, Math.floor((env.W * env.H) / 14000)));
  const dust = theme.dust || [];
  for (let i = 0; i < n; i++) {
    parts.push({
      x: Math.random() * env.W,
      y: Math.random() * env.H,
      r: Math.random() * 1.6 + 0.4,
      vy: -(Math.random() * 0.22 + 0.05),
      vx: (Math.random() - 0.5) * 0.14,
      a: Math.random() * 0.4 + 0.08,
      c: dust[Math.floor(Math.random() * dust.length)],
      ph: Math.random() * Math.PI * 2,
    });
  }
}

function drawMod_aurora(t, ctx, env) {
  const { W, H, mouse } = env;
  ctx.globalCompositeOperation = 'lighter';

  const mx = (mouse.x - 0.5) * 40;
  const my = (mouse.y - 0.5) * 40;
  const R = Math.max(W, H);

  for (const b of blobs) {
    const x = (0.5 + b.px + Math.sin(t * b.sp + b.ph) * b.ax) * W + mx * 0.15;
    const y = (0.45 + b.py + Math.cos(t * b.sp * 0.8 + b.ph * 1.7) * b.ay) * H + my * 0.15;
    const r = b.amp * R;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${b.c},0.17)`);
    g.addColorStop(0.6, `rgba(${b.c},0.07)`);
    g.addColorStop(1, `rgba(${b.c},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  for (const p of parts) {
    p.x += p.vx;
    p.y += p.vy;
    if (p.y < -4) { p.y = H + 4; p.x = Math.random() * W; }
    if (p.x < -4) p.x = W + 4;
    else if (p.x > W + 4) p.x = -4;
    const tw = 0.55 + 0.45 * Math.sin(t * 1.8 + p.ph);
    ctx.globalAlpha = p.a * tw;
    ctx.fillStyle = `rgb(${p.c})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, 6.2832);
    ctx.fill();
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
