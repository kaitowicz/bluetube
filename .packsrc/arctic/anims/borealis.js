/*
 * Mod animacji: borealis — arktyczna mega-scena:
 *   polarnocielny gradient nieba + zorza (3 warstwy fal), gwiazdy,
 *   księżyc z poświatą, grzbiet gór z Path2D (składnia SVG),
 *   szron na grzbietach i opady śniegu. Kolory z motywu tła (viz/dust).
 * Kontrakt: drawMod_borealis(t, ctx, env) + resetMod_borealis(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
let borStars = [];
let borSnow = [];
let borSky = null;
let borRidge = null;
let borW = 0, borH = 0;

// grzbiet gór — ścieżka SVG w jednostkach 0..1 (x, y jako ułamek wysokości)
const BOR_RIDGE_D =
  'M0,0.86 L0.045,0.80 L0.09,0.845 L0.14,0.74 L0.19,0.80 L0.25,0.70 ' +
  'L0.31,0.775 L0.38,0.66 L0.45,0.75 L0.52,0.645 L0.585,0.73 L0.65,0.60 ' +
  'L0.715,0.72 L0.78,0.63 L0.845,0.74 L0.91,0.68 L0.955,0.77 L1,0.70 ' +
  'L1,1 L0,1 Z';

function borBuild(env) {
  borW = env.W; borH = env.H;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // --- niebo: polarnocielny gradient + poświata zorzy u góry ---
  borSky = mk(borW, borH);
  const s = borSky.getContext('2d');
  const sky = s.createLinearGradient(0, 0, 0, borH);
  sky.addColorStop(0, '#01040c');
  sky.addColorStop(0.45, '#04101f');
  sky.addColorStop(0.75, '#0a2438');
  sky.addColorStop(1, '#0d2f47');
  s.fillStyle = sky;
  s.fillRect(0, 0, borW, borH);

  // księżyc + halo
  const mx = borW * 0.76, my = borH * 0.20, mr = Math.min(borW, borH) * 0.055;
  const halo = s.createRadialGradient(mx, my, mr * 0.3, mx, my, mr * 7);
  halo.addColorStop(0, 'rgba(214,236,255,0.5)');
  halo.addColorStop(0.25, 'rgba(160,210,250,0.16)');
  halo.addColorStop(1, 'rgba(160,210,250,0)');
  s.fillStyle = halo;
  s.fillRect(mx - mr * 7, my - mr * 7, mr * 14, mr * 14);
  s.fillStyle = '#e8f4ff';
  s.beginPath(); s.arc(mx, my, mr, 0, 6.2832); s.fill();
  // cienie na księżycu (kratery)
  s.fillStyle = 'rgba(140,175,215,0.35)';
  s.beginPath(); s.arc(mx - mr * 0.3, my - mr * 0.2, mr * 0.18, 0, 6.2832); s.fill();
  s.beginPath(); s.arc(mx + mr * 0.25, my + mr * 0.3, mr * 0.14, 0, 6.2832); s.fill();
  s.beginPath(); s.arc(mx + mr * 0.1, my - mr * 0.45, mr * 0.1, 0, 6.2832); s.fill();

  // --- grzbiet gór (Path2D ze ścieżki SVG) + śnieżne czuby ---
  borRidge = mk(borW, borH);
  const r = borRidge.getContext('2d');
  const path = new Path2D(BOR_RIDGE_D);
  r.save();
  r.translate(0, 0);
  r.scale(borW, borH);
  const ridgeGrad = r.createLinearGradient(0, 0.55, 0, 1);
  ridgeGrad.addColorStop(0, '#07182c');
  ridgeGrad.addColorStop(1, '#020610');
  r.fillStyle = ridgeGrad;
  r.fill(path);
  // linia grzbietu — oblodzony brzeg
  r.strokeStyle = 'rgba(200,230,255,0.55)';
  r.lineWidth = 2.2 / Math.max(borW, borH) * borH * 0.0016 + 0.0012;
  r.stroke(path);
  // śnieżne czuby: jaśniejsze pasmo tuż pod linią grzbietu
  r.save();
  r.clip(path);
  r.fillStyle = 'rgba(214,236,255,0.30)';
  r.fillRect(0, 0, borW, borH * 0.16);
  const fade = r.createLinearGradient(0, borH * 0.1, 0, borH * 0.3);
  fade.addColorStop(0, 'rgba(4,10,24,0)');
  fade.addColorStop(1, 'rgba(4,10,24,0.9)');
  r.fillStyle = fade;
  r.fillRect(0, borH * 0.1, borW, borH * 0.25);
  r.restore();
  r.restore();
}

function resetMod_borealis(env) {
  const theme = env.theme();
  const cols = (theme.stars && theme.stars.length ? theme.stars : ['224,247,255', '186,230,253']);
  borStars = [];
  const ns = Math.min(160, Math.max(60, Math.floor((env.W * env.H) / 16000)));
  for (let i = 0; i < ns; i++) {
    borStars.push({
      x: Math.random() * env.W, y: Math.random() * env.H * 0.7,
      r: Math.random() * 1.3 + 0.3,
      ph: Math.random() * Math.PI * 2,
      sp: 0.6 + Math.random() * 1.6,
      c: cols[Math.floor(Math.random() * cols.length)],
    });
  }
  borSnow = [];
  const scols = (theme.dust && theme.dust.length ? theme.dust : ['200,230,255']).concat(cols);
  const nf = Math.min(140, Math.max(50, Math.floor((env.W * env.H) / 14000)));
  for (let i = 0; i < nf; i++) {
    const d = Math.random();
    borSnow.push({
      x: Math.random() * env.W, y: Math.random() * env.H,
      r: 0.5 + d * d * 2.2,
      vy: 0.3 + d * 1.3 + Math.random() * 0.5,
      ph: Math.random() * Math.PI * 2,
      sway: 14 + d * 40,
      sp: 0.4 + Math.random() * 0.8,
      a: 0.2 + d * 0.5,
      c: scols[Math.floor(Math.random() * scols.length)],
    });
  }
  if (!borSky || borW !== env.W || borH !== env.H) borBuild(env);
}

function drawMod_borealis(t, ctx, env) {
  const { W, H, mouse } = env;
  if (!borSky || borW !== W || borH !== H) { borBuild(env); resetMod_borealis(env); }

  const mx = (mouse.x - 0.5) * 10;
  const my = (mouse.y - 0.5) * 6;

  // niebo + grzbiet (lekki paralaksa)
  ctx.drawImage(borSky, mx * 0.3, my * 0.2);
  ctx.drawImage(borRidge, mx * 0.6, my * 0.35);

  // zorza — 3 warstwy fal, additive
  const vz = env.theme().viz || [];
  const aur = (vz.length ? vz : ['45,212,191', '52,211,153', '125,211,252', '167,139,250']);
  ctx.globalCompositeOperation = 'lighter';
  const ribbons = [
    { y: 0.30, amp: 0.05, sp: 0.22, ph: 0.0, ci: 0, a: 0.16, w: 0.10 },
    { y: 0.24, amp: 0.04, sp: 0.16, ph: 2.2, ci: 1, a: 0.12, w: 0.14 },
    { y: 0.18, amp: 0.035, sp: 0.28, ph: 4.4, ci: 3, a: 0.09, w: 0.18 },
  ];
  for (const rb of ribbons) {
    const col = aur[rb.ci % aur.length];
    const grad = ctx.createLinearGradient(0, H * (rb.y - rb.w), 0, H * (rb.y + rb.w));
    grad.addColorStop(0, `rgba(${col},0)`);
    grad.addColorStop(0.5, `rgba(${col},${rb.a})`);
    grad.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-20, H);
    for (let x = -20; x <= W + 20; x += 8) {
      const y = H * rb.y
        + Math.sin(x * 0.004 + t * rb.sp + rb.ph) * H * rb.amp
        + Math.sin(x * 0.011 - t * rb.sp * 0.7 + rb.ph * 1.9) * H * rb.amp * 0.5
        + Math.sin(t * 0.3 + rb.ph) * H * 0.008;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W + 20, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  // gwiazdy — migotanie
  for (const st of borStars) {
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * st.sp + st.ph));
    ctx.globalAlpha = tw * 0.9;
    ctx.fillStyle = `rgb(${st.c})`;
    ctx.fillRect(st.x + mx * 0.5, st.y + my * 0.4, st.r, st.r);
  }
  ctx.globalAlpha = 1;

  // śnieg
  ctx.globalCompositeOperation = 'lighter';
  for (const f of borSnow) {
    f.y += f.vy;
    if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
    const x = f.x + Math.sin(t * f.sp + f.ph) * f.sway + mx * (0.4 + f.r * 0.2);
    let wx = x % (W + 30);
    if (wx < -15) wx += W + 30;
    ctx.globalAlpha = f.a * (0.7 + 0.3 * Math.sin(t * 2 + f.ph));
    ctx.fillStyle = `rgb(${f.c})`;
    ctx.beginPath();
    ctx.arc(wx - 15, f.y + my * 0.5, f.r, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
