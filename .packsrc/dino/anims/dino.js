/*
 * Mod animacji: dino — różowy dino-świat: miętowe?? nie — pastelowe
 * różowe niebo, słoneczko, chmurki, dino skaczący przez kaktusy
 * (wszystko w palecie hot-pink/fuksja/fiolet).
 * Kontrakt: drawMod_dino(t, ctx, env) + resetMod_dino(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
let dnSky = null, dnW = 0, dnH = 0;
let dnClouds = [], dnCacti = [];

function dnBuild(env) {
  dnW = env.W; dnH = env.H;
  const c = document.createElement('canvas'); c.width = dnW; c.height = dnH;
  dnSky = c;
  const s = c.getContext('2d');
  const g = s.createLinearGradient(0, 0, 0, dnH);
  g.addColorStop(0, '#2b0f26');
  g.addColorStop(0.55, '#571c40');
  g.addColorStop(1, '#8a2d5c');
  s.fillStyle = g;
  s.fillRect(0, 0, dnW, dnH);
  // słońce-pastylka
  const sx = dnW * 0.78, sy = dnH * 0.2, sr = Math.min(dnW, dnH) * 0.09;
  const sg = s.createRadialGradient(sx, sy, sr * 0.3, sx, sy, sr * 3);
  sg.addColorStop(0, 'rgba(255,220,235,0.95)');
  sg.addColorStop(0.25, 'rgba(255,158,207,0.5)');
  sg.addColorStop(1, 'rgba(255,158,207,0)');
  s.fillStyle = sg;
  s.fillRect(sx - sr * 3, sy - sr * 3, sr * 6, sr * 6);
  s.fillStyle = '#ffe4ef';
  s.beginPath(); s.arc(sx, sy, sr, 0, 6.2832); s.fill();
}

function resetMod_dino(env) {
  dnClouds = [];
  for (let i = 0; i < 4; i++) {
    dnClouds.push({ x: Math.random() * env.W, y: env.H * (0.12 + Math.random() * 0.3), s: 0.6 + Math.random() * 0.8, v: 6 + Math.random() * 10 });
  }
  dnCacti = [];
  for (let i = 0; i < 5; i++) {
    dnCacti.push({ x: Math.random() * env.W * 1.4, s: 0.7 + Math.random() * 0.9, v: 60 + Math.random() * 50 });
  }
  if (!dnSky || dnW !== env.W || dnH !== env.H) dnBuild(env);
}

function dnDino(ctx, x, y, ph, hop) {
  // y = linia stóp; hop 0..1 faza skoku
  const air = Math.sin(hop * Math.PI); // 0 na ziemi, 1 w szczycie
  const sq = 1 - air * 0.12;           // rozciąganie w locie
  const u = 3.2;                        // jednostka
  ctx.save();
  ctx.translate(x, y - air * u * 3.4);
  ctx.scale(1, sq);

  const BODY = '#ff5da2', BELLY = '#ffd6ec', OUT = '#c9187a', DARK = '#8a1157';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = OUT;

  // ogonek
  ctx.fillStyle = BODY;
  ctx.beginPath();
  ctx.moveTo(-u * 4.4, -u * 3.4);
  ctx.quadraticCurveTo(-u * 7.5, -u * 2.2, -u * 8.6, -u * 4.2);
  ctx.quadraticCurveTo(-u * 6.4, -u * 4.6, -u * 4.2, -u * 4.4);
  ctx.closePath();
  ctx.fill(); ctx.stroke();

  // tułów
  ctx.fillStyle = BODY;
  ctx.beginPath();
  ctx.ellipse(-u * 0.4, -u * 3.1, u * 3.6, u * 2.5, -0.12, 0, 6.2832);
  ctx.fill(); ctx.stroke();
  // brzuszek
  ctx.fillStyle = BELLY;
  ctx.beginPath();
  ctx.ellipse(u * 0.2, -u * 2.4, u * 2.3, u * 1.5, -0.1, 0, 6.2832);
  ctx.fill();

  // głowa + pysk
  ctx.fillStyle = BODY;
  ctx.beginPath();
  ctx.ellipse(u * 2.9, -u * 5.1, u * 2.1, u * 1.9, 0, 0, 6.2832);
  ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(u * 4.6, -u * 4.5, u * 1.6, u * 1.1, 0.15, 0, 6.2832);
  ctx.fill(); ctx.stroke();
  // oko
  ctx.fillStyle = '#2b0016';
  ctx.beginPath(); ctx.arc(u * 3.4, -u * 5.6, u * 0.32, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(u * 3.5, -u * 5.7, u * 0.11, 0, 6.2832); ctx.fill();
  // nozdrze
  ctx.fillStyle = DARK;
  ctx.beginPath(); ctx.arc(u * 5.5, -u * 4.6, u * 0.12, 0, 6.2832); ctx.fill();
  // ramię
  ctx.strokeStyle = OUT;
  ctx.beginPath();
  ctx.moveTo(u * 1.4, -u * 3.4);
  ctx.lineTo(u * 2.0, -u * 2.2);
  ctx.stroke();

  // nogi — dwie fazy
  const lp = Math.sin(ph * Math.PI * 2);
  for (const [i, s] of [[0, 1], [1, -1]]) {
    const swing = i === 0 ? lp : -lp;
    const lx = u * (0.6 + i * 1.7) + swing * u * 1.1;
    const lift = Math.max(0, swing) * u * 0.9;
    ctx.fillStyle = BODY;
    ctx.beginPath();
    ctx.roundRect(lx - u * 0.55, -u * 1.9 + lift * 0.4, u * 1.1, u * 1.9 - lift * 0.4, u * 0.4);
    ctx.fill(); ctx.stroke();
    // stopa
    ctx.fillStyle = BELLY;
    ctx.beginPath();
    ctx.roundRect(lx - u * 0.55, -u * 0.7 + lift * 0.4, u * 1.3, u * 0.7, u * 0.3);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function dnCactus(ctx, x, gy, s) {
  const h = 46 * s, w = 16 * s;
  ctx.save();
  ctx.translate(x, gy);
  ctx.scale(s, s);
  ctx.fillStyle = '#c77dff';
  ctx.strokeStyle = '#7a2ea8';
  ctx.lineWidth = 2;
  // pień
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h, w, h, w * 0.45);
  ctx.fill(); ctx.stroke();
  // ramiona
  ctx.beginPath();
  ctx.roundRect(-w * 1.15, -h * 0.72, w * 0.4, h * 0.42, w * 0.2);
  ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(w * 0.75, -h * 0.55, w * 0.4, h * 0.36, w * 0.2);
  ctx.fill(); ctx.stroke();
  // kolce
  ctx.fillStyle = '#fff0f7';
  for (let i = 0; i < 6; i++) {
    const yy = -h + 6 + i * (h - 12) / 6;
    ctx.fillRect(-w * 0.28, yy, 3, 3);
    ctx.fillRect(w * 0.12, yy + 4, 3, 3);
  }
  ctx.restore();
}

function drawMod_dino(t, ctx, env) {
  const { W, H, mouse } = env;
  if (!dnSky || dnW !== W || dnH !== H) { dnBuild(env); resetMod_dino(env); }
  const gy = H * 0.82;

  ctx.drawImage(dnSky, 0, 0);

  // chmurki
  for (const cl of dnClouds) {
    cl.x += cl.v / 60;
    if (cl.x > W + 120) cl.x = -120;
    const cx = cl.x, cy = cl.y + Math.sin(t * 0.7 + cl.x * 0.01) * 4;
    ctx.fillStyle = 'rgba(255,220,235,0.5)';
    for (const [ox, oy, r] of [[0, 0, 16], [18, -6, 20], [38, 0, 15], [18, 5, 18]]) {
      ctx.beginPath();
      ctx.arc(cx + ox * cl.s, cy + oy * cl.s, r * cl.s, 0, 6.2832);
      ctx.fill();
    }
  }

  // ziemia
  ctx.fillStyle = 'rgba(30,10,26,0.85)';
  ctx.fillRect(0, gy, W, H - gy);
  ctx.strokeStyle = 'rgba(255,158,207,0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
  // śmieci na ziemi jadą w lewo
  ctx.fillStyle = 'rgba(255,158,207,0.35)';
  for (let i = 0; i < 12; i++) {
    const dx = ((i * 173 + t * 60) % (W + 80)) - 40;
    ctx.fillRect(W - dx, gy + 8 + (i % 3) * 9, 5, 3);
  }

  // kaktusy
  for (const c of dnCacti) {
    c.x -= c.v / 60;
    if (c.x < -60) { c.x = W + 60 + Math.random() * 200; c.s = 0.7 + Math.random() * 0.9; }
    dnCactus(ctx, c.x, gy, c.s);
  }

  // dino — cykl skoków co ~1.4s
  const hopPh = (t % 1.4) / 1.4;
  const runPh = (t * 6) % 1;
  dnDino(ctx, W * 0.2, gy, runPh, hopPh);
}
