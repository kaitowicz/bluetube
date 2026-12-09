/*
 * Mod animacji: dracula — gotycka noc: fioletowe niebo, wielki
 * blady księżyc, gwiazdy, dryfujące chmury, nietoperze w locie
 * i sporadyczne błyskawice z poświatą.
 * Kontrakt: drawMod_dracula(t, ctx, env) + resetMod_dracula(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
let drSky = null, drW = 0, drH = 0;
let drStars = [], drBats = [], drBolts = [];

function drBuild(env) {
  drW = env.W; drH = env.H;
  const c = document.createElement('canvas'); c.width = drW; c.height = drH;
  drSky = c;
  const s = c.getContext('2d');

  const sky = s.createLinearGradient(0, 0, 0, drH);
  sky.addColorStop(0, '#07060f');
  sky.addColorStop(0.5, '#141126');
  sky.addColorStop(0.8, '#241a3d');
  sky.addColorStop(1, '#2e1f47');
  s.fillStyle = sky;
  s.fillRect(0, 0, drW, drH);

  // księżyc
  const mx = drW * 0.72, my = drH * 0.22, mr = Math.min(drW, drH) * 0.075;
  const halo = s.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 6);
  halo.addColorStop(0, 'rgba(230,220,255,0.4)');
  halo.addColorStop(0.3, 'rgba(190,170,240,0.14)');
  halo.addColorStop(1, 'rgba(190,170,240,0)');
  s.fillStyle = halo;
  s.fillRect(mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
  s.fillStyle = '#efe8ff';
  s.beginPath(); s.arc(mx, my, mr, 0, 6.2832); s.fill();
  s.fillStyle = 'rgba(160,140,210,0.3)';
  s.beginPath(); s.arc(mx - mr * 0.3, my - mr * 0.15, mr * 0.16, 0, 6.2832); s.fill();
  s.beginPath(); s.arc(mx + mr * 0.28, my + mr * 0.3, mr * 0.12, 0, 6.2832); s.fill();

  // mgła na dole
  const fog = s.createLinearGradient(0, drH * 0.7, 0, drH);
  fog.addColorStop(0, 'rgba(30,20,50,0)');
  fog.addColorStop(1, 'rgba(46,32,74,0.55)');
  s.fillStyle = fog;
  s.fillRect(0, drH * 0.7, drW, drH * 0.3);
}

function resetMod_dracula(env) {
  const theme = env.theme();
  const cols = (theme.stars && theme.stars.length ? theme.stars : ['230,220,255', '200,190,255']);
  drStars = [];
  const ns = Math.min(130, Math.max(50, Math.floor((env.W * env.H) / 17000)));
  for (let i = 0; i < ns; i++) {
    drStars.push({
      x: Math.random() * env.W, y: Math.random() * env.H * 0.65,
      r: Math.random() * 1.2 + 0.3,
      ph: Math.random() * Math.PI * 2,
      sp: 0.4 + Math.random() * 1.3,
      c: cols[Math.floor(Math.random() * cols.length)],
    });
  }
  drBats = [];
  const nb = 7;
  for (let i = 0; i < nb; i++) {
    drBats.push({
      x0: Math.random(), y0: 0.15 + Math.random() * 0.4,
      sp: 0.008 + Math.random() * 0.02,
      dir: Math.random() < 0.5 ? 1 : -1,
      ph: Math.random() * Math.PI * 2,
      s: 0.7 + Math.random() * 0.9,
    });
  }
  drBolts = [];
  if (!drSky || drW !== env.W || drH !== env.H) drBuild(env);
}

function drBolt(ctx, x, y, w, h) {
  // losowa błyskawica — łamana linia
  ctx.beginPath();
  let cx = x, cy = y;
  ctx.moveTo(cx, cy);
  const segs = 7;
  for (let i = 1; i <= segs; i++) {
    cx = x + (Math.random() - 0.5) * w * (i / segs);
    cy = y + (h * i) / segs;
    ctx.lineTo(cx, cy);
  }
  ctx.stroke();
}

function drawMod_dracula(t, ctx, env) {
  const { W, H } = env;
  if (!drSky || drW !== W || drH !== H) { drBuild(env); resetMod_dracula(env); }

  ctx.drawImage(drSky, 0, 0);

  // gwiazdy
  for (const st of drStars) {
    const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * st.sp + st.ph));
    ctx.globalAlpha = tw * 0.8;
    ctx.fillStyle = `rgb(${st.c})`;
    ctx.fillRect(st.x, st.y, st.r, st.r);
  }
  ctx.globalAlpha = 1;

  // błyskawice — cykl co ~6.5s, 2-3 rozgałęzione
  const cyc = t % 6.5;
  if (cyc < 0.28) {
    const a = Math.sin((cyc / 0.28) * Math.PI);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(220,225,255,${0.85 * a})`;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(160,180,255,0.9)';
    ctx.shadowBlur = 18;
    const bx = W * (0.25 + 0.5 * ((t * 7.3) % 1));
    drBolt(ctx, bx, 0, W * 0.06, H * 0.5);
    drBolt(ctx, bx + W * 0.02, H * 0.12, W * 0.04, H * 0.3);
    // poświata nieba
    ctx.fillStyle = `rgba(180,190,255,${0.08 * a})`;
    ctx.fillRect(0, 0, W, H * 0.6);
    ctx.restore();
  }

  // nietoperze — sylwetki z machającymi skrzydłami
  const bz = H * 0.045;
  for (const b of drBats) {
    let x = ((b.x0 + t * b.sp * b.dir) % 1.3) * W;
    if (x < -W * 0.15) x += W * 1.45;
    const y = H * b.y0 + Math.sin(t * 1.7 + b.ph) * H * 0.03;
    const flap = Math.sin(t * 9 + b.ph) * 0.9;
    const sc = bz * b.s;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(b.dir, 1);
    ctx.fillStyle = 'rgba(8,6,18,0.92)';
    ctx.beginPath();
    // tułów
    ctx.ellipse(0, 0, sc * 0.28, sc * 0.5, 0, 0, 6.2832);
    // skrzydła — dwie śmigające "łopatki"
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(1, side);
      ctx.rotate(side * (0.5 + flap * 0.45));
      ctx.beginPath();
      ctx.moveTo(0, -sc * 0.15);
      ctx.quadraticCurveTo(sc * 1.6, -sc * (0.9 + flap * 0.3), sc * 2.4, -sc * 0.5);
      ctx.quadraticCurveTo(sc * 1.5, -sc * 0.2, sc * 0.4, sc * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // uszy
    ctx.beginPath();
    ctx.moveTo(-sc * 0.12, -sc * 0.45);
    ctx.lineTo(-sc * 0.05, -sc * 0.75);
    ctx.lineTo(sc * 0.02, -sc * 0.45);
    ctx.moveTo(sc * 0.12, -sc * 0.45);
    ctx.lineTo(sc * 0.05, -sc * 0.75);
    ctx.lineTo(-sc * 0.02, -sc * 0.45);
    ctx.fill();
    ctx.restore();
  }
}
