/*
 * Mod animacji: synthwave — retrowizja: gradient nieba fiolet→róż,
 * wielkie pasiaste słońce nad horyzontem, perspektywiczna siatka
 * podłogi jadąca w stronę widza, gwiazdy i góry.
 * Kontrakt: drawMod_synthwave(t, ctx, env) + resetMod_synthwave(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
let swSky = null, swW = 0, swH = 0;
let swStars = [];

function swBuild(env) {
  swW = env.W; swH = env.H;
  const mk = () => { const c = document.createElement('canvas'); c.width = swW; c.height = swH; return c; };
  swSky = mk();
  const s = swSky.getContext('2d');

  // niebo: indigo -> fiolet -> róż u horyzontu
  const hz = swH * 0.62;
  const sky = s.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#07011a');
  sky.addColorStop(0.45, '#1d0a45');
  sky.addColorStop(0.8, '#4a1163');
  sky.addColorStop(1, '#8a1e6e');
  s.fillStyle = sky;
  s.fillRect(0, 0, swW, hz + 2);

  // słońce — cyjanowo-różowe pasy (retro)
  const sunR = Math.min(swW, swH) * 0.21;
  const sx = swW * 0.62, sy = hz - sunR * 0.15;
  const sg = s.createLinearGradient(0, sy - sunR, 0, sy + sunR);
  sg.addColorStop(0, '#ffe259');
  sg.addColorStop(0.5, '#ff7ac8');
  sg.addColorStop(1, '#ff2e9a');
  s.save();
  s.beginPath(); s.arc(sx, sy, sunR, 0, 6.2832); s.clip();
  s.fillStyle = sg;
  s.fillRect(sx - sunR, sy - sunR, sunR * 2, sunR * 2);
  // pasy — coraz grubsze ku dołowi
  s.fillStyle = 'rgba(13,2,33,0.92)';
  let yy = sy - sunR * 0.1, th = sunR * 0.045;
  while (yy < sy + sunR) {
    s.fillRect(sx - sunR, yy, sunR * 2, th);
    yy += th * 2.4;
    th *= 1.35;
  }
  s.restore();
  // poświata słońca
  const glow = s.createRadialGradient(sx, sy, sunR * 0.4, sx, sy, sunR * 2.4);
  glow.addColorStop(0, 'rgba(255,46,154,0.28)');
  glow.addColorStop(1, 'rgba(255,46,154,0)');
  s.fillStyle = glow;
  s.fillRect(sx - sunR * 2.4, sy - sunR * 2.4, sunR * 4.8, sunR * 4.8);

  // pasmo gór pod horyzontem
  s.fillStyle = '#0a0220';
  s.beginPath();
  s.moveTo(0, hz);
  const peaks = [[0.08,0.5],[0.16,0.3],[0.24,0.55],[0.33,0.35],[0.42,0.6],[0.5,0.4],[0.6,0.62],[0.7,0.38],[0.8,0.58],[0.9,0.42],[1,0.55]];
  for (const [px, py] of peaks) s.lineTo(swW * px, hz - swH * 0.02 * (1 - py) - swH * 0.015 * py);
  s.lineTo(swW, hz); s.lineTo(0, hz);
  s.fill();
}

function resetMod_synthwave(env) {
  const theme = env.theme();
  const cols = (theme.stars && theme.stars.length ? theme.stars : ['255,200,230', '200,180,255']);
  swStars = [];
  const ns = Math.min(140, Math.max(50, Math.floor((env.W * env.H) / 18000)));
  for (let i = 0; i < ns; i++) {
    swStars.push({
      x: Math.random() * env.W, y: Math.random() * env.H * 0.6,
      r: Math.random() * 1.2 + 0.3,
      ph: Math.random() * Math.PI * 2,
      sp: 0.5 + Math.random() * 1.4,
      c: cols[Math.floor(Math.random() * cols.length)],
    });
  }
  if (!swSky || swW !== env.W || swH !== env.H) swBuild(env);
}

function drawMod_synthwave(t, ctx, env) {
  const { W, H, mouse } = env;
  if (!swSky || swW !== W || swH !== H) { swBuild(env); resetMod_synthwave(env); }
  const hz = H * 0.62;
  const vx = W * 0.5, vy = hz;

  ctx.drawImage(swSky, 0, 0);

  // gwiazdy
  for (const st of swStars) {
    const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * st.sp + st.ph));
    ctx.globalAlpha = tw * 0.85;
    ctx.fillStyle = `rgb(${st.c})`;
    ctx.fillRect(st.x, st.y, st.r, st.r);
  }
  ctx.globalAlpha = 1;

  // siatka podłogi — linie promieniowe + horyzontalne jadące do widza
  const vz = env.theme().viz || [];
  const gridC = vz[0] || '255,46,154';
  const gridC2 = vz[1] || '0,229,255';
  ctx.save();
  ctx.beginPath(); ctx.rect(0, hz, W, H - hz); ctx.clip();

  // promienie
  ctx.strokeStyle = `rgba(${gridC},0.4)`;
  ctx.lineWidth = 1;
  const rays = 24;
  for (let i = 0; i <= rays; i++) {
    const x = vx + (i / rays - 0.5) * W * 2.6;
    ctx.beginPath(); ctx.moveTo(vx, vy); ctx.lineTo(x, H + 40); ctx.stroke();
  }
  // poziome — głębia rośnie kwadratowo
  const speed = 0.22;
  for (let i = 0; i < 14; i++) {
    const d = ((t * speed + i / 14) % 1);
    const y = vy + (H - vy + 60) * Math.pow(d, 2.4);
    const a = 0.15 + 0.5 * d;
    ctx.strokeStyle = `rgba(${i % 2 ? gridC2 : gridC},${a})`;
    ctx.lineWidth = 1 + d * 1.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();

  // blask horyzontu
  const hzGlow = ctx.createLinearGradient(0, hz - H * 0.05, 0, hz + H * 0.1);
  hzGlow.addColorStop(0, 'rgba(255,46,154,0)');
  hzGlow.addColorStop(0.5, `rgba(${gridC},0.18)`);
  hzGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hzGlow;
  ctx.fillRect(0, hz - H * 0.05, W, H * 0.15);
}
