/* Generatory animacji tła i wizualizera z palety. */
const { rgb } = require('./css');

const head = (kind, id, desc) =>
  `/*\n * Mod ${kind}: ${id} — ${desc}\n` +
  ` * Kontrakt: ${kind === 'animacja' ? `drawMod_${id}(t, ctx, env) + resetMod_${id}(env)` : `drawViz_${id}(t, ctx, env)`}.\n` +
  ` * env = { W, H, DPR, mouse?: {x,y}, theme: () => {blobs,dust,stars,viz}${kind === 'animacja' ? '' : ', viz: { vals, peaks, energy, level, playing, bars }'} }\n */\n`;

/* ---------------- animacje ---------------- */

const ANIMS = {
  snow: (n, id, p) => `${head('animacja', id, 'padający śnieg i lodowe smugi')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}';
let flakes = [];

function resetMod_${id}(env) {
  flakes = [];
  const n = Math.min(220, Math.max(60, Math.floor((env.W * env.H) / 9000)));
  for (let i = 0; i < n; i++) {
    flakes.push({
      x: Math.random() * env.W, y: Math.random() * env.H,
      r: 0.8 + Math.random() * 2.6, vy: 12 + Math.random() * 46, vx: -8 + Math.random() * 16,
      a: 0.2 + Math.random() * 0.6, ph: Math.random() * 6.2832,
    });
  }
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const f of flakes) {
    f.y += f.vy / 60;
    f.x += (f.vx + Math.sin(t * 0.9 + f.ph) * 10) / 60;
    if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; }
    if (f.x < -8) f.x = W + 8; else if (f.x > W + 8) f.x = -8;
    const tw = 0.6 + 0.4 * Math.sin(t * 2 + f.ph);
    ctx.globalAlpha = f.a * tw;
    ctx.fillStyle = 'rgb(' + B + ')';
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill();
    if (f.r > 2.2) {
      ctx.strokeStyle = 'rgba(' + A + ',.45)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(f.x - f.r * 2.2, f.y); ctx.lineTo(f.x + f.r * 2.2, f.y);
      ctx.moveTo(f.x, f.y - f.r * 2.2); ctx.lineTo(f.x, f.y + f.r * 2.2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
`,
  sparks: (n, id, p) => `${head('animacja', id, 'unoszące się iskry i żar')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}', C = '${rgb(p.a2).join(',')}';
let sparks = [];

function resetMod_${id}(env) {
  sparks = [];
  const n = Math.min(180, Math.max(40, Math.floor((env.W * env.H) / 14000)));
  for (let i = 0; i < n; i++) sparks.push({
    x: Math.random() * env.W, y: Math.random() * env.H,
    r: 0.7 + Math.random() * 2.2, vy: -(14 + Math.random() * 52), vx: (Math.random() - 0.5) * 16,
    a: 0.25 + Math.random() * 0.6, ph: Math.random() * 6.2832, hot: Math.random() < 0.25,
  });
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  ctx.globalCompositeOperation = 'lighter';
  for (const s of sparks) {
    s.y += s.vy / 60;
    s.x += (s.vx + Math.sin(t * 1.5 + s.ph) * 12) / 60;
    if (s.y < -10) { s.y = H + 10; s.x = Math.random() * W; }
    if (s.x < -10) s.x = W + 10; else if (s.x > W + 10) s.x = -10;
    const fl = 0.5 + 0.5 * Math.sin(t * 6 + s.ph);
    const col = s.hot ? B : A;
    const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 5);
    g.addColorStop(0, 'rgba(' + col + ',' + (s.a * fl) + ')');
    g.addColorStop(0.4, 'rgba(' + A + ',' + (s.a * 0.28 * fl) + ')');
    g.addColorStop(1, 'rgba(' + A + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(s.x - s.r * 5, s.y - s.r * 5, s.r * 10, s.r * 10);
  }
  ctx.globalCompositeOperation = 'source-over';
}
`,
  petals: (n, id, p) => `${head('animacja', id, 'opadające płatki wiśni')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}';
let petals = [];

function resetMod_${id}(env) {
  petals = [];
  const n = Math.min(90, Math.max(26, Math.floor((env.W * env.H) / 26000)));
  for (let i = 0; i < n; i++) petals.push({
    x: Math.random() * env.W, y: Math.random() * env.H,
    s: 4 + Math.random() * 6, vy: 18 + Math.random() * 34, vx: 10 + Math.random() * 26,
    rot: Math.random() * 6.2832, spin: (Math.random() - 0.5) * 2.4, a: 0.35 + Math.random() * 0.5,
  });
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  for (const q of petals) {
    q.y += q.vy / 60;
    q.x += (q.vx + Math.sin(t * 1.1 + q.rot) * 18) / 60;
    q.rot += q.spin / 60;
    if (q.y > H + 12) { q.y = -12; q.x = Math.random() * W; }
    if (q.x > W + 12) q.x = -12;
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(q.rot);
    ctx.globalAlpha = q.a;
    ctx.fillStyle = 'rgb(' + (q.s > 7 ? A : B) + ')';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(q.s * 0.6, -q.s * 0.6, q.s * 1.5, -q.s * 0.1, q.s * 0.9, q.s * 0.7);
    ctx.bezierCurveTo(q.s * 0.3, q.s * 0.9, -q.s * 0.2, q.s * 0.4, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
`,
  coins: (n, id, p) => `${head('animacja', id, 'złote bliki i drobinki')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}';
let glints = [];

function resetMod_${id}(env) {
  glints = [];
  const n = Math.min(120, Math.max(30, Math.floor((env.W * env.H) / 18000)));
  for (let i = 0; i < n; i++) glints.push({
    x: Math.random() * env.W, y: Math.random() * env.H,
    s: 2 + Math.random() * 6, vy: -(6 + Math.random() * 22), vx: (Math.random() - 0.5) * 10,
    a: 0.2 + Math.random() * 0.55, ph: Math.random() * 6.2832,
  });
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  ctx.globalCompositeOperation = 'lighter';
  for (const g of glints) {
    g.y += g.vy / 60;
    g.x += (g.vx + Math.sin(t * 0.8 + g.ph) * 8) / 60;
    if (g.y < -10) { g.y = H + 10; g.x = Math.random() * W; }
    if (g.x < -10) g.x = W + 10; else if (g.x > W + 10) g.x = -10;
    const k = 0.45 + 0.55 * Math.sin(t * 2.6 + g.ph);
    const len = g.s * (0.6 + k);
    ctx.globalAlpha = g.a * k;
    ctx.strokeStyle = 'rgb(' + B + ')';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(g.x - len, g.y); ctx.lineTo(g.x + len, g.y);
    ctx.moveTo(g.x, g.y - len); ctx.lineTo(g.x, g.y + len);
    ctx.stroke();
    ctx.fillStyle = 'rgb(' + A + ')';
    ctx.beginPath(); ctx.arc(g.x, g.y, 1.1, 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
`,
  blades: (n, id, p) => `${head('animacja', id, 'czerwone smugi i ślady pazurów')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}';
let claws = [];

function resetMod_${id}(env) {
  claws = [];
  const n = Math.min(26, Math.max(8, Math.floor(env.W / 60)));
  for (let i = 0; i < n; i++) claws.push({
    x: Math.random() * env.W, y: Math.random() * env.H,
    len: 60 + Math.random() * 180, a: 0.06 + Math.random() * 0.16,
    sp: 30 + Math.random() * 90, tilt: 0.5 + Math.random() * 0.6,
  });
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const c of claws) {
    c.x -= c.sp / 60;
    if (c.x < -c.len * 2) { c.x = W + c.len * 2; c.y = Math.random() * H; }
    ctx.globalAlpha = c.a;
    for (let k = 0; k < 3; k++) {
      const off = k * 7;
      ctx.strokeStyle = k === 1 ? 'rgb(' + B + ')' : 'rgb(' + A + ')';
      ctx.lineWidth = k === 1 ? 2.4 : 1.3;
      ctx.beginPath();
      ctx.moveTo(c.x + off, c.y + off * 0.4);
      ctx.quadraticCurveTo(c.x + c.len * 0.5, c.y - c.len * c.tilt * 0.5 + off, c.x + c.len, c.y - c.len * c.tilt + off * 1.4);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
`,
  ribbon: (n, id, p) => `${head('animacja', id, 'falujące holograficzne wstęgi')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}', C = '${rgb(p.a2).join(',')}';
let bands = [];

function resetMod_${id}(env) {
  bands = [];
  const n = Math.min(7, Math.max(3, Math.floor(env.H / 120)));
  for (let i = 0; i < n; i++) bands.push({
    y: ((i + 0.5) / n) * env.H, amp: 18 + Math.random() * 46,
    sp: 0.25 + Math.random() * 0.5, ph: Math.random() * 6.2832, th: 10 + Math.random() * 30,
    col: [A, B, C][i % 3], a: 0.1 + Math.random() * 0.16,
  });
}

function drawMod_${id}(t, ctx, env) {
  const { W } = env;
  ctx.globalCompositeOperation = 'lighter';
  for (const b of bands) {
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(' + b.col + ',0)');
    g.addColorStop(0.35, 'rgba(' + b.col + ',' + b.a + ')');
    g.addColorStop(0.65, 'rgba(' + b.col + ',' + b.a + ')');
    g.addColorStop(1, 'rgba(' + b.col + ',0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = b.th;
    ctx.beginPath();
    for (let x = -20; x <= W + 20; x += 20) {
      const y = b.y + Math.sin(x / 220 + t * b.sp + b.ph) * b.amp + Math.cos(x / 90 - t * b.sp * 0.7) * 8;
      if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}
`,
  grid: (n, id, p) => `${head('animacja', id, 'pikselowa siatka i spadające znaki')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}';
const GLYPHS = '01<>[]{}/\\\\|=+*#';
let cols = [];

function resetMod_${id}(env) {
  cols = [];
  const step = 26;
  const n = Math.max(8, Math.floor(env.W / step));
  for (let i = 0; i < n; i++) {
    const len = 4 + Math.floor(Math.random() * 12);
    const chars = [];
    for (let k = 0; k < len; k++) chars.push(GLYPHS[Math.floor(Math.random() * GLYPHS.length)]);
    cols.push({ x: i * step + 6, y: Math.random() * env.H, sp: 20 + Math.random() * 70, chars, len });
  }
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  ctx.font = '12px ui-monospace, monospace';
  ctx.textBaseline = 'top';
  // siatka
  ctx.strokeStyle = 'rgba(' + A + ',.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < W; x += 26) { ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, H); }
  for (let y = (t * 14) % 26; y < H; y += 26) { ctx.moveTo(0, y + .5); ctx.lineTo(W, y + .5); }
  ctx.stroke();
  // kolumny znaków
  for (const c of cols) {
    c.y += c.sp / 60;
    if (c.y > H + c.len * 16) { c.y = -c.len * 16; c.x = Math.round(Math.random() * (W / 26)) * 26 + 6; }
    for (let k = 0; k < c.len; k++) {
      const y = c.y - k * 16;
      if (y < -16 || y > H) continue;
      const fade = 1 - k / c.len;
      ctx.fillStyle = k === 0 ? 'rgb(' + B + ')' : 'rgba(' + A + ',' + (0.15 + 0.7 * fade) + ')';
      const ch = c.chars[(k + Math.floor(t * 6)) % c.len];
      ctx.fillText(ch, c.x, y);
    }
  }
}
`,
  sun: (n, id, p) => `${head('animacja', id, 'zachód słońca nad falującym horyzontem')}const A = '${rgb(p.accent).join(',')}', B = '${rgb(p.hi).join(',')}', C = '${rgb(p.a2).join(',')}';
let stars = [];

function resetMod_${id}(env) {
  stars = [];
  const n = Math.min(90, Math.max(24, Math.floor(env.W / 14)));
  for (let i = 0; i < n; i++) stars.push({ x: Math.random() * env.W, y: Math.random() * env.H * 0.5, r: Math.random() * 1.4 + 0.3, ph: Math.random() * 6.2832 });
}

function drawMod_${id}(t, ctx, env) {
  const { W, H } = env;
  const hy = H * 0.62;
  // gwiazdy
  for (const s of stars) {
    ctx.globalAlpha = 0.15 + 0.5 * Math.abs(Math.sin(t * 1.2 + s.ph));
    ctx.fillStyle = 'rgb(' + B + ')';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // słońce
  const sx = W * 0.5, sy = hy - H * 0.04, sr = Math.min(W, H) * 0.16;
  const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr * 2.4);
  g.addColorStop(0, 'rgba(' + B + ',.95)');
  g.addColorStop(0.22, 'rgba(' + A + ',.55)');
  g.addColorStop(1, 'rgba(' + A + ',0)');
  ctx.fillStyle = g;
  ctx.fillRect(sx - sr * 2.4, sy - sr * 2.4, sr * 4.8, sr * 4.8);
  ctx.fillStyle = 'rgba(' + B + ',.9)';
  ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 6.2832); ctx.fill();
  // pasy na słońcu
  ctx.fillStyle = 'rgba(' + C + ',.35)';
  for (let i = 0; i < 4; i++) {
    const y = sy + sr * (0.15 + i * 0.2);
    ctx.fillRect(sx - sr, y, sr * 2, 2 + i);
  }
  // horyzont
  ctx.strokeStyle = 'rgba(' + A + ',.55)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(W, hy); ctx.stroke();
  // fale
  ctx.fillStyle = 'rgba(' + A + ',.18)';
  for (let k = 0; k < 6; k++) {
    const y = hy + 8 + k * 12;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const yy = y + Math.sin(x / 60 + t * (0.6 + k * 0.15) + k) * (2 + k);
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.lineTo(W, y + 8); ctx.lineTo(0, y + 8); ctx.closePath(); ctx.fill();
  }
}
`,
};

/* ---------------- wizualizery ---------------- */

const VIZ = {
  snowbars: (id, p) => `${head('wizualizer', id, 'lodowe słupki ze szronem')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 4, bw = (W - gap * (N - 1)) / N;
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, 'rgba(${rgb(p.accent).join(',')},.95)');
  g.addColorStop(0.6, 'rgba(${rgb(p.hi).join(',')},.85)');
  g.addColorStop(1, 'rgba(255,255,255,.95)');
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(3, v * H * 0.92);
    const x = i * (bw + gap);
    const r = Math.min(8, bw / 2);
    ctx.globalAlpha = 0.35 + 0.65 * v;
    ctx.fillStyle = g;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, H - h, bw, h, [r, r, 0, 0]); else ctx.rect(x, H - h, bw, h);
    ctx.fill();
    if (v > 0.5) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.4 * Math.sin(t * 5 + i)) + ')';
      ctx.fillRect(x + bw / 2 - 1, H - h + 3, 2, h * 0.5);
    }
  }
  ctx.globalAlpha = 1;
}
`,
  sparks: (id, p) => `${head('wizualizer', id, 'płomienne słupki')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 3, bw = (W - gap * (N - 1)) / N;
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, 'rgba(${rgb(p.a2).join(',')},.95)');
  g.addColorStop(0.45, 'rgba(${rgb(p.accent).join(',')},.92)');
  g.addColorStop(1, 'rgba(${rgb(p.hi).join(',')},.95)');
  ctx.fillStyle = g;
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.45);
    const h = Math.max(2, v * H * 0.95);
    const x = i * (bw + gap);
    const wob = Math.sin(t * 3.4 + i * 0.7) * h * 0.05 * v;
    ctx.globalAlpha = 0.4 + 0.6 * v;
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x, H - h * 0.7);
    ctx.quadraticCurveTo(x + bw / 2, H - h - wob, x + bw, H - h * 0.7);
    ctx.lineTo(x + bw, H);
    ctx.closePath();
    ctx.fill();
    if (v > 0.55) {
      ctx.globalAlpha = 0.5 + 0.5 * v;
      ctx.fillStyle = 'rgba(${rgb(p.hi).join(',')},.9)';
      ctx.beginPath(); ctx.arc(x + bw / 2, H - h - wob, 1.6, 0, 6.2832); ctx.fill();
      ctx.fillStyle = g;
    }
  }
  ctx.globalAlpha = 1;
}
`,
  petals: (id, p) => `${head('wizualizer', id, 'słupki z płatków')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 5, bw = Math.min(16, (W - gap * (N - 1)) / N);
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(4, v * H * 0.92);
    const x = i * (bw + gap);
    const cx = x + bw / 2;
    const rot = Math.sin(t * 2 + i * 0.9) * 0.35;
    ctx.save();
    ctx.translate(cx, H - h / 2);
    ctx.rotate(rot);
    ctx.globalAlpha = 0.45 + 0.55 * v;
    ctx.fillStyle = i % 2 ? 'rgba(${rgb(p.accent).join(',')},.9)' : 'rgba(${rgb(p.hi).join(',')},.9)';
    ctx.beginPath();
    ctx.ellipse(0, 0, bw * 0.52, h / 2, 0, 0, 6.2832);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
`,
  coins: (id, p) => `${head('wizualizer', id, 'złote słupki z połyskiem')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 4, bw = (W - gap * (N - 1)) / N;
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, 'rgba(${rgb(p.a2).join(',')},.95)');
  g.addColorStop(0.5, 'rgba(${rgb(p.accent).join(',')},.95)');
  g.addColorStop(1, 'rgba(${rgb(p.hi).join(',')},1)');
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(2, v * H * 0.94);
    const x = i * (bw + gap);
    ctx.globalAlpha = 0.4 + 0.6 * v;
    ctx.fillStyle = g;
    ctx.fillRect(x, H - h, bw, h);
    const shine = ((t * 0.35 + i * 0.13) % 1);
    ctx.fillStyle = 'rgba(255,255,255,' + (0.18 * v) + ')';
    ctx.fillRect(x, H - h * (0.2 + shine * 0.7), bw, Math.max(1, h * 0.06));
  }
  ctx.globalAlpha = 1;
}
`,
  blades: (id, p) => `${head('wizualizer', id, 'ostre ostrza')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 3, bw = (W - gap * (N - 1)) / N;
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, 'rgba(${rgb(p.a2).join(',')},.95)');
  g.addColorStop(0.55, 'rgba(${rgb(p.accent).join(',')},.92)');
  g.addColorStop(1, 'rgba(${rgb(p.hi).join(',')},.95)');
  ctx.fillStyle = g;
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.45);
    const h = Math.max(2, v * H * 0.95);
    const x = i * (bw + gap);
    ctx.globalAlpha = 0.38 + 0.62 * v;
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + bw * 0.25, H - h);
    ctx.lineTo(x + bw * 0.75, H - h * 0.86);
    ctx.lineTo(x + bw, H - h * 0.15);
    ctx.lineTo(x + bw, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
`,
  ribbon: (id, p) => `${head('wizualizer', id, 'tęczowe wstęgi')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const gap = 2, bw = (W - gap * (N - 1)) / N;
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(2, v * H * 0.9);
    const x = i * (bw + gap);
    const hue = (i / N) * 360 + t * 40;
    const g = ctx.createLinearGradient(x, H, x, H - h);
    g.addColorStop(0, 'hsla(' + hue + ',85%,62%,.25)');
    g.addColorStop(1, 'hsla(' + ((hue + 60) % 360) + ',95%,78%,.95)');
    ctx.globalAlpha = 0.4 + 0.6 * v;
    ctx.fillStyle = g;
    ctx.fillRect(x, H - h, bw, h);
  }
  ctx.globalAlpha = 1;
  const bar = ctx.createLinearGradient(0, 0, W, 0);
  bar.addColorStop(0, 'rgba(${rgb(p.hi).join(',')},.5)');
  bar.addColorStop(0.5, 'rgba(${rgb(p.accent).join(',')},.5)');
  bar.addColorStop(1, 'rgba(${rgb(p.a2).join(',')},.5)');
  ctx.fillStyle = bar;
  const energy = env.viz.energy || 0;
  ctx.fillRect(0, H - 2, W * Math.min(1, 0.4 + energy), 2);
}
`,
  blocks: (id, p) => `${head('wizualizer', id, 'bloki 8-bit')}const PX_${id.toUpperCase()} = 10;

function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const px = PX_${id.toUpperCase()};
  const gap = 6, bw = (W - gap * (N - 1)) / N;
  const base = H * 0.9;
  ctx.fillStyle = 'rgba(${rgb(p.a2).join(',')},.35)';
  for (let x = 0; x < W; x += px) ctx.fillRect(x, base, px - 1, 2);
  for (let i = 0; i < N; i++) {
    const v = Math.min(1, vals[i] * 1.4);
    const h = Math.max(px, v * H * 0.78);
    const x = i * (bw + gap);
    const rows = Math.floor(h / px);
    for (let r = 0; r < rows; r++) {
      const y = base - (r + 1) * px;
      const fade = 1 - r / (rows + 1);
      const col = r === rows - 1 ? '234,255,242' : r % 3 === 0 ? '${rgb(p.a2).join(',')}' : '${rgb(p.accent).join(',')}';
      ctx.fillStyle = 'rgba(' + col + ',' + (0.4 + 0.55 * fade) + ')';
      ctx.fillRect(x + 1, y + 1, bw - 2, px - 2);
    }
  }
}
`,
  sun: (id, p) => `${head('wizualizer', id, 'promienie słońca')}function drawViz_${id}(t, ctx, env) {
  const { W, H } = env;
  const { vals, bars: N } = env.viz;
  const cx = W / 2, cy = H;
  const R = Math.min(W, H) * 1.15;
  const g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
  g.addColorStop(0, 'rgba(${rgb(p.hi).join(',')},.3)');
  g.addColorStop(1, 'rgba(${rgb(p.accent).join(',')},0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const n = Math.min(N, 48);
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, vals[i] * 1.5);
    const a0 = Math.PI + (i / n) * Math.PI;
    const a1 = a0 + (Math.PI / n) * 0.7;
    const r0 = R * 0.28;
    const r1 = R * (0.4 + 0.55 * v);
    const grd = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    grd.addColorStop(0, 'rgba(${rgb(p.accent).join(',')},.02)');
    grd.addColorStop(1, 'rgba(${rgb(p.hi).join(',')},' + (0.15 + 0.75 * v) + ')');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
    ctx.arc(cx, cy, r1, a0, a1);
    ctx.lineTo(cx + Math.cos(a1) * r0, cy + Math.sin(a1) * r0);
    ctx.arc(cx, cy, r0, a1, a0, true);
    ctx.closePath();
    ctx.fill();
  }
}
`,
};

const animJs = (id, theme) => ANIMS[theme.anim](null, id, theme.p);
const vizJs = (id, theme) => VIZ[theme.viz](id, theme.p);

module.exports = { animJs, vizJs, ANIMS, VIZ };
