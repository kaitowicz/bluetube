/*
 * Mod animacji: bmw — zdjęcie BMW M2 CS (niebieska) jako tło:
 * wolny Ken Burns (zoom+pan), winieta, unoszący się kurz/srebrny
 * pył i delikatny sweep światła. Pełne dna → pełne przejście.
 * Kontrakt: drawMod_bmw(t, ctx, env) + resetMod_bmw(env).
 * env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
 */
const BMW_IMG = 'https://raw.githubusercontent.com/kaitowicz/bluetube-mods/main/assets/bmw.webp';
let bmImg = null, bmImgOk = false;
let bmDust = [];

function resetMod_bmw(env) {
  if (!bmImg) {
    bmImg = new Image();
    bmImg.onload = () => { bmImgOk = true; resetMod_bmw(env); };
    bmImg.onerror = () => { bmImgOk = false; };
    bmImg.src = BMW_IMG;
    return;
  }
  if (!bmDust.length) {
    for (let i = 0; i < 60; i++) {
      bmDust.push({
        x: Math.random(), y: Math.random(),
        r: 0.4 + Math.random() * 1.4,
        vy: 0.008 + Math.random() * 0.03,
        vx: (Math.random() - 0.5) * 0.015,
        ph: Math.random() * Math.PI * 2,
        a: 0.08 + Math.random() * 0.25,
      });
    }
  }
}

function drawMod_bmw(t, ctx, env) {
  const { W, H, mouse } = env;
  resetMod_bmw(env);

  // fallback — gdy obrazek się nie załadował
  if (!bmImgOk) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0b1120');
    g.addColorStop(0.5, '#1a2c52');
    g.addColorStop(1, '#0b1120');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // sylwetka nerek BMW złożona z elips
    ctx.fillStyle = 'rgba(200,215,240,0.06)';
    for (const kx of [0.42, 0.58]) {
      ctx.beginPath();
      ctx.ellipse(W * kx, H * 0.62, W * 0.055, H * 0.16, 0, 0, 6.2832);
      ctx.fill();
    }
    return;
  }

  // --- zdjęcie: cover + Ken Burns ---
  const iw = bmImg.naturalWidth, ih = bmImg.naturalHeight;
  const cover = Math.max(W / iw, H / ih);
  const zoom = 1.08 + Math.sin(t * 0.05) * 0.035;      // 1.045..1.115
  const dw = iw * cover * zoom, dh = ih * cover * zoom;
  const panX = Math.sin(t * 0.03) * W * 0.02 + (mouse.x - 0.5) * W * 0.015;
  const panY = Math.cos(t * 0.04) * H * 0.012 + (mouse.y - 0.5) * H * 0.01;
  const dx = (W - dw) / 2 + panX;
  const dy = (H - dh) / 2 + panY;
  ctx.drawImage(bmImg, dx, dy, dw, dh);

  // --- srebrny kurz ---
  ctx.globalCompositeOperation = 'lighter';
  for (const p of bmDust) {
    p.y += p.vy / 60;
    p.x += p.vx / 60 + Math.sin(t * 0.6 + p.ph) * 0.00012;
    if (p.y > 1.05) { p.y = -0.05; p.x = Math.random(); }
    if (p.x < -0.02) p.x = 1.02; else if (p.x > 1.02) p.x = -0.02;
    const tw = 0.5 + 0.5 * Math.sin(t * 1.4 + p.ph * 3);
    ctx.globalAlpha = p.a * tw;
    ctx.fillStyle = 'rgb(210,225,245)';
    ctx.beginPath();
    ctx.arc(p.x * W, p.y * H, p.r, 0, 6.2832);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // --- sweep światła co ~9s ---
  const cyc = t % 9;
  if (cyc < 1.6) {
    const k = cyc / 1.6;
    const sx = -W * 0.4 + k * W * 1.8;
    const grad = ctx.createLinearGradient(sx - W * 0.12, 0, sx + W * 0.12, H);
    const a = Math.sin(k * Math.PI) * 0.07;
    grad.addColorStop(0, 'rgba(190,215,255,0)');
    grad.addColorStop(0.5, `rgba(190,215,255,${a})`);
    grad.addColorStop(1, 'rgba(190,215,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  // --- winiety: góra ciemniejsza + dół pod UI ---
  const top = ctx.createLinearGradient(0, 0, 0, H * 0.3);
  top.addColorStop(0, 'rgba(5,10,20,0.5)');
  top.addColorStop(1, 'rgba(5,10,20,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, H * 0.3);
  const bot = ctx.createLinearGradient(0, H * 0.55, 0, H);
  bot.addColorStop(0, 'rgba(5,10,20,0)');
  bot.addColorStop(1, 'rgba(5,10,20,0.6)');
  ctx.fillStyle = bot;
  ctx.fillRect(0, H * 0.55, W, H * 0.45);
}
