/* global window, document */
(() => {
  'use strict';

  const audio = document.getElementById('audio');
  const viz = document.getElementById('viz');
  const bg = document.getElementById('bgCanvas');
  const fxCfg = window.getSettings?.() || {};
  // bg + bgStyle podmieniamy na żywo (poll co ~0.5s) — zmiana w Ustawieniach
  // nie wymaga przeładowania okna; viz/cracks dalej wymagają reloadu
  let BG_ON = fxCfg.appearance?.bg !== false;
  let BG_STYLE = fxCfg.appearance?.bgStyle || 'aurora';
  let BG_THEME = fxCfg.appearance?.bgTheme || 'ocean';
  let bgPoll = -1;
  function pollBg(t) {
    if (t - bgPoll < 0.5) return;
    bgPoll = t;
    const a = window.getSettings?.().appearance;
    if (!a) return;
    BG_ON = a.bg !== false;
    BG_STYLE = a.bgStyle || 'aurora';
    if (a.bgTheme && a.bgTheme !== BG_THEME) {
      BG_THEME = a.bgTheme;
      // paleta zmienia się na żywo — przesiadkuj ziarna elementów zależnych od kolorów
      try { initBlobs(); seedParticles(); seedStars(); } catch (_) {}
    }
  }
  const VIZ_ON = fxCfg.appearance?.viz !== false;
  const CRACKS_ON = fxCfg.appearance?.cracks === true;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  /* ================= ambient background ================= */

  const bctx = bg.getContext('2d');
  let W = 0;
  let H = 0;
  const mouse = { x: 0.5, y: 0.5 };
  const blobs = [];
  const parts = [];
  const gStars = [];   // galaktyka — gwiazdy w polarach (r, kąt, rozmiar, migotanie)
  const mDrops = [];   // matrix — deszcz znaków
  const sStars = [];   // pole gwiazd — migoczące punkty z dryfem
  const eEmbers = [];  // żar — unoszące się iskry
  const rDrops = [];   // deszcz — pionowe smugi światła

  /* motywy kolorystyczne — każdy definiuje paletę blobów, pyłku, gwiazd i wizualizera */
  const THEME_DEFS = {
    ocean: {
      blobs: [
        ['47,143,255', 0.46, 0.10, 0.3],
        ['56,189,248', 0.40, 0.07, 2.4],
        ['99,102,241', 0.44, 0.055, 4.1],
        ['14,165,233', 0.32, 0.13, 1.2],
        ['37,99,235', 0.38, 0.085, 5.6],
      ],
      dust: ['56,189,248', '47,143,255'],
      stars: ['200,225,255', '190,160,255'],
      viz: ['56,189,248', '96,165,250', '167,139,250'],
    },
    nebula: { // niebieski + fioletowy + czerwony
      blobs: [
        ['59,130,246', 0.46, 0.10, 0.3],
        ['168,85,247', 0.44, 0.075, 2.4],
        ['239,68,68', 0.40, 0.065, 4.1],
        ['34,211,238', 0.34, 0.12, 1.2],
        ['244,114,182', 0.36, 0.09, 5.6],
      ],
      dust: ['96,165,250', '192,132,252', '248,113,113'],
      stars: ['147,197,253', '216,180,254', '252,165,165'],
      viz: ['59,130,246', '168,85,247', '239,68,68'],
    },
    sunset: {
      blobs: [
        ['251,146,60', 0.46, 0.10, 0.3],
        ['244,114,182', 0.44, 0.075, 2.4],
        ['167,139,250', 0.42, 0.065, 4.1],
        ['239,68,68', 0.36, 0.12, 1.2],
        ['250,204,21', 0.34, 0.09, 5.6],
      ],
      dust: ['251,146,60', '244,114,182', '250,204,21'],
      stars: ['254,215,170', '251,207,232', '221,214,254'],
      viz: ['251,146,60', '244,114,182', '167,139,250'],
    },
    mono: {
      blobs: [
        ['226,232,240', 0.44, 0.10, 0.3],
        ['148,163,184', 0.40, 0.075, 2.4],
        ['100,116,139', 0.42, 0.065, 4.1],
        ['203,213,225', 0.34, 0.12, 1.2],
        ['71,85,105', 0.36, 0.09, 5.6],
      ],
      dust: ['226,232,240', '148,163,184', '203,213,225'],
      stars: ['241,245,249', '203,213,225'],
      viz: ['226,232,240', '148,163,184', '100,116,139'],
    },
  };
  const theme = () => THEME_DEFS[BG_THEME] || THEME_DEFS.ocean;

  function resizeBg() {
    W = window.innerWidth;
    H = window.innerHeight;
    // zoom na <html> skaluje renderowanie — canvas nigdy nie może być
    // węższy niż viewport (inaczej tło ucina się z prawej)
    const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const cover = Math.max(1, 1 / z);
    bg.style.width = `${Math.ceil(W * cover)}px`;
    bg.style.height = `${Math.ceil(H * cover)}px`;
    bg.width = Math.round(W * DPR);
    bg.height = Math.round(H * DPR);
    bctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    seedParticles();
    seedGalaxy();
    seedMatrix();
    seedStars();
    seedEmbers();
    seedRain();
  }

  function seedParticles() {
    parts.length = 0;
    const n = Math.min(120, Math.max(40, Math.floor((W * H) / 14000)));
    for (let i = 0; i < n; i++) {
      parts.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: Math.random() * 1.6 + 0.4,
        vy: -(Math.random() * 0.22 + 0.05),
        vx: (Math.random() - 0.5) * 0.14,
        a: Math.random() * 0.4 + 0.08,
        c: theme().dust[Math.floor(Math.random() * theme().dust.length)],
        ph: Math.random() * Math.PI * 2,
      });
    }
  }

  function seedGalaxy() {
    gStars.length = 0;
    const n = Math.min(2000, Math.max(600, Math.floor((W * H) / 900)));
    const arms = 3;
    for (let i = 0; i < n; i++) {
      const arm = i % arms;
      // gęstsze jądro — r rośnie nieliniowo od środka
      const r = Math.pow(Math.random(), 0.55);
      const ang = r * Math.PI * 2.6 + (arm * Math.PI * 2) / arms
        + (Math.random() - 0.5) * (0.55 - r * 0.4);
      gStars.push({
        r, ang,
        spread: (1 - r) * 0.3 + 0.04,
        size: 0.5 + Math.random() * (1.4 - r),
        tw: Math.random() * Math.PI * 2,
        tws: Math.random() * 2 + 0.6,
        arm,
      });
    }
  }

  const M_GLYPHS = '0123456789ABCDEF<>/\\|=+*';
  function seedMatrix() {
    mDrops.length = 0;
    const step = 20;
    const cols = Math.ceil(W / step) + 1;
    for (let i = 0; i < cols; i++) {
      mDrops.push({
        x: i * step + step / 2,
        y: Math.random() * -H,
        v: 60 + Math.random() * 160,      // px/s
        len: 8 + Math.floor(Math.random() * 18),
        ch: Math.floor(Math.random() * M_GLYPHS.length),
        chT: 0,
        bright: Math.random() < 0.25,
      });
    }
  }

  function seedStars() {
    sStars.length = 0;
    const n = Math.min(500, Math.max(150, Math.floor((W * H) / 3200)));
    for (let i = 0; i < n; i++) {
      sStars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: Math.random() * 1.5 + 0.4,
        vy: -(Math.random() * 0.12 + 0.02),
        vx: (Math.random() - 0.5) * 0.05,
        a: Math.random() * 0.7 + 0.2,
        tw: Math.random() * Math.PI * 2,
        tws: Math.random() * 1.5 + 0.4,
        c: theme().stars[Math.floor(Math.random() * theme().stars.length)],
      });
    }
  }

  function seedEmbers() {
    eEmbers.length = 0;
    const n = Math.min(160, Math.max(50, Math.floor((W * H) / 16000)));
    const cols = theme().dust;
    for (let i = 0; i < n; i++) {
      eEmbers.push({
        x: Math.random() * W,
        y: Math.random() * (H + 60),
        v: 24 + Math.random() * 70,          // px/s wznoszenia
        drift: (Math.random() - 0.5) * 18,
        r: Math.random() * 1.8 + 0.6,
        ph: Math.random() * Math.PI * 2,
        c: cols[Math.floor(Math.random() * cols.length)],
      });
    }
  }

  function seedRain() {
    rDrops.length = 0;
    const step = Math.max(70, Math.floor(W / 16));
    const cols = Math.ceil(W / step) + 1;
    for (let i = 0; i < cols; i++) {
      rDrops.push({
        x: i * step + Math.random() * step * 0.5,
        y: Math.random() * -(H + 300),
        v: 500 + Math.random() * 500,        // px/s
        len: 30 + Math.random() * 90,
        ph: Math.random() * Math.PI * 2,
      });
    }
  }

  function initBlobs() {
    blobs.length = 0;
    for (const [c, amp, sp, ph] of theme().blobs) {
      blobs.push({
        c, amp, sp, ph,
        ax: amp * (0.8 + Math.random() * 0.5),
        ay: amp * (0.7 + Math.random() * 0.5),
        px: (Math.random() - 0.5) * 0.3,
        py: (Math.random() - 0.5) * 0.3,
      });
    }
  }

  window.addEventListener('resize', () => { resizeBg(); resizeViz(); });
  window.addEventListener('mousemove', (e) => {
    mouse.x = e.clientX / Math.max(1, W);
    mouse.y = e.clientY / Math.max(1, H);
  });
  document.addEventListener('mouseleave', () => { mouse.x = 0.5; mouse.y = 0.5; });

  function drawBg(t) {
    pollBg(t);
    if (!BG_ON) { bctx.clearRect(0, 0, W, H); return; }
    bctx.clearRect(0, 0, W, H);
    if (BG_STYLE === 'galaxy') drawGalaxy(t);
    else if (BG_STYLE === 'matrix') drawMatrix(t);
    else if (BG_STYLE === 'stars') drawStars(t);
    else if (BG_STYLE === 'wave') drawWave(t);
    else if (BG_STYLE === 'ember') drawEmber(t);
    else if (BG_STYLE === 'rain') drawRain(t);
    else if (BG_STYLE === 'beams') drawBeams(t);
    else drawAurora(t);
  }

  /* aurora — dryfujące plamy światła + unoszące się pyłki */
  function drawAurora(t) {
    bctx.globalCompositeOperation = 'lighter';

    const mx = (mouse.x - 0.5) * 40;
    const my = (mouse.y - 0.5) * 40;
    const R = Math.max(W, H);

    for (const b of blobs) {
      const x = (0.5 + b.px + Math.sin(t * b.sp + b.ph) * b.ax) * W + mx * 0.15;
      const y = (0.45 + b.py + Math.cos(t * b.sp * 0.8 + b.ph * 1.7) * b.ay) * H + my * 0.15;
      const r = b.amp * R;
      const g = bctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${b.c},0.17)`);
      g.addColorStop(0.6, `rgba(${b.c},0.07)`);
      g.addColorStop(1, `rgba(${b.c},0)`);
      bctx.fillStyle = g;
      bctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    for (const p of parts) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -4) { p.y = H + 4; p.x = Math.random() * W; }
      if (p.x < -4) p.x = W + 4;
      else if (p.x > W + 4) p.x = -4;
      const tw = 0.55 + 0.45 * Math.sin(t * 1.8 + p.ph);
      bctx.globalAlpha = p.a * tw;
      bctx.fillStyle = `rgb(${p.c})`;
      bctx.beginPath();
      bctx.arc(p.x, p.y, p.r, 0, 6.2832);
      bctx.fill();
    }

    bctx.globalAlpha = 1;
    bctx.globalCompositeOperation = 'source-over';
  }

  /* galaktyka — wirujący spiralny dysk gwiazd, jaśniejsze jądro */
  function drawGalaxy(t) {
    bctx.globalCompositeOperation = 'lighter';
    const cx = W * 0.5, cy = H * 0.46;
    const R = Math.min(W, H) * 0.62;

    // jądro — ciepłe, gęste światło w centrum
    const coreR = R * 0.28;
    const cg = bctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    cg.addColorStop(0, 'rgba(255,240,214,0.30)');
    cg.addColorStop(0.4, 'rgba(255,190,140,0.12)');
    cg.addColorStop(1, 'rgba(255,160,120,0)');
    bctx.fillStyle = cg;
    bctx.fillRect(cx - coreR, cy - coreR, coreR * 2, coreR * 2);

    for (const st of gStars) {
      // wewnętrzne gwiazdy krążą szybciej — differential rotation
      const a = st.ang + t * 0.055 * (1.5 - st.r);
      const dist = st.r * R * (1 + st.spread * 0.6);
      const x = cx + Math.cos(a) * dist;
      const y = cy + Math.sin(a) * dist * 0.42; // spłaszczony dysk
      const tw = 0.6 + 0.4 * Math.sin(t * st.tws + st.tw);
      const alpha = (0.85 - st.r * 0.45) * tw;
      bctx.globalAlpha = alpha;
      bctx.fillStyle = st.r < 0.12 ? 'rgb(255,238,205)'
        : st.r < 0.45 ? 'rgb(175,210,255)' : 'rgb(190,150,255)';
      const sz = st.size * (st.r < 0.12 ? 1.6 : 1);
      bctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
    }
    bctx.globalAlpha = 1;
    bctx.globalCompositeOperation = 'source-over';
  }

  /* matrix — deszcz znaków spadający pionowymi strumieniami */
  function drawMatrix(t) {
    bctx.font = '13px Consolas, monospace';
    bctx.textAlign = 'center';
    const rowH = 15;
    const span = H + 220;
    for (const d of mDrops) {
      const head = (d.y + t * d.v) % span - 110;
      for (let k = d.len; k >= 0; k--) {
        const y = head - k * rowH;
        if (y < -rowH || y > H + rowH) continue;
        const gi = (d.ch + Math.floor(t * 7) + k * 3 + d.x) % M_GLYPHS.length;
        if (k === 0) {
          bctx.fillStyle = 'rgba(235,255,255,0.95)';
        } else {
          const fade = 1 - k / d.len;
          bctx.fillStyle = `rgba(56,189,248,${(0.55 * fade * fade).toFixed(3)})`;
        }
        bctx.fillText(M_GLYPHS[gi], d.x, y);
      }
    }
    bctx.textAlign = 'left';
  }

  /* gwiazdy — migoczące pole punktów z powolnym dryfem */
  function drawStars(t) {
    bctx.globalCompositeOperation = 'lighter';
    for (const p of sStars) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -4) { p.y = H + 4; p.x = Math.random() * W; }
      if (p.x < -4) p.x = W + 4;
      else if (p.x > W + 4) p.x = -4;
      const tw = 0.5 + 0.5 * Math.sin(t * p.tws + p.tw);
      bctx.globalAlpha = p.a * tw;
      bctx.fillStyle = `rgb(${p.c})`;
      bctx.beginPath();
      bctx.arc(p.x, p.y, p.r, 0, 6.2832);
      bctx.fill();
    }
    bctx.globalAlpha = 1;
    bctx.globalCompositeOperation = 'source-over';
  }

  /* fala — warstwy sinusoidalnych fal wypełniających ekran */
  function drawWave(t) {
    bctx.globalCompositeOperation = 'lighter';
    const cols = theme().dust;
    const layers = 5;
    for (let l = 0; l < layers; l++) {
      const c = cols[l % cols.length];
      const baseY = H * (0.35 + l * 0.14);
      const amp = H * (0.05 + 0.02 * l);
      const k = 0.006 + l * 0.0016;
      const sp = 0.35 + l * 0.12;
      const ph = l * 1.7;
      bctx.beginPath();
      bctx.moveTo(-10, H + 10);
      for (let x = -10; x <= W + 10; x += 22) {
        const y = baseY
          + Math.sin(x * k + t * sp + ph) * amp
          + Math.sin(x * k * 2.3 - t * sp * 0.7 + ph * 2) * amp * 0.35;
        bctx.lineTo(x, y);
      }
      bctx.lineTo(W + 10, H + 10);
      bctx.closePath();
      const g = bctx.createLinearGradient(0, baseY - amp * 1.6, 0, H);
      g.addColorStop(0, `rgba(${c},0)`);
      g.addColorStop(0.45, `rgba(${c},${0.14 - l * 0.015})`);
      g.addColorStop(1, `rgba(${c},${0.05 - l * 0.006})`);
      bctx.fillStyle = g;
      bctx.fill();
    }
    bctx.globalCompositeOperation = 'source-over';
  }

  /* żar — iskry unoszące się z syneidalnym dryfem, poświatą i smugą ruchu */
  function drawEmber(t) {
    bctx.globalCompositeOperation = 'lighter';
    const span = H + 80;
    for (const e of eEmbers) {
      const y = H + 40 - ((e.y + t * e.v) % span);
      if (y < -30 || y > H + 50) continue;
      // suchy dryf — sinus zamiast dryfu liniowego (wcześniej cząstki uciekały w bok)
      const x = e.x + Math.sin(t * 0.9 + e.ph) * 22 + Math.sin(t * 0.31 + e.ph * 2.3) * 10;
      const tw = 0.5 + 0.5 * Math.sin(t * 2.6 + e.ph * 3);
      const alpha = (0.3 + 0.7 * tw) * 0.85;
      const r = e.r * (0.8 + 0.6 * tw);

      // smuga ruchu za iskierką
      bctx.strokeStyle = `rgba(${e.c},${(alpha * 0.35).toFixed(3)})`;
      bctx.lineWidth = r * 0.9;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(x, y + r * 5);
      bctx.lineTo(x, y + r * 1.6);
      bctx.stroke();

      // jądro + poświata
      const g = bctx.createRadialGradient(x, y, 0, x, y, r * 4);
      g.addColorStop(0, `rgba(${e.c},${alpha})`);
      g.addColorStop(0.35, `rgba(${e.c},${(alpha * 0.45).toFixed(3)})`);
      g.addColorStop(1, `rgba(${e.c},0)`);
      bctx.fillStyle = g;
      bctx.beginPath();
      bctx.arc(x, y, r * 4, 0, 6.2832);
      bctx.fill();
      bctx.fillStyle = `rgba(255,255,255,${(alpha * 0.85).toFixed(3)})`;
      bctx.beginPath();
      bctx.arc(x, y, r * 0.55, 0, 6.2832);
      bctx.fill();
    }
    bctx.globalAlpha = 1;
    bctx.lineCap = 'butt';
    bctx.globalCompositeOperation = 'source-over';
  }

  /* deszcz — szybkie pionowe smugi światła opadające z pochyleniem */
  function drawRain(t) {
    bctx.lineCap = 'round';
    const span = H + 320;
    const cols = theme().dust;
    for (let i = 0; i < rDrops.length; i++) {
      const d = rDrops[i];
      const y = (d.y + t * d.v) % span - 160;
      if (y > H + 40) continue;
      const c = cols[i % cols.length];
      const slant = Math.sin(t * 0.4 + d.ph) * 6;
      bctx.strokeStyle = `rgba(${c},0.35)`;
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.moveTo(d.x + slant, y - d.len);
      bctx.lineTo(d.x, y);
      bctx.stroke();
      bctx.strokeStyle = `rgba(255,255,255,0.5)`;
      bctx.beginPath();
      bctx.moveTo(d.x + slant * 0.4, y - d.len * 0.25);
      bctx.lineTo(d.x, y);
      bctx.stroke();
    }
    bctx.lineCap = 'butt';
  }

  /* promienie — wolno obracające się smugi światła (god rays) z górnego środka */
  function drawBeams(t) {
    if (!bctx.createConicGradient) return drawAurora(t);
    bctx.globalCompositeOperation = 'lighter';
    const cols = theme().dust;
    const cx = W * 0.5, cy = -H * 0.15;
    const SPOKES = 14;
    const g = bctx.createConicGradient(t * 0.045, cx, cy);
    // naprzemienne jasne/ciemne sekcje — efekt promieni
    for (let i = 0; i < SPOKES * 2; i++) {
      const f = i / (SPOKES * 2);
      const c = cols[i % cols.length];
      const a = i % 2 === 0 ? 0.10 + 0.04 * Math.sin(t * 0.5 + i) : 0;
      g.addColorStop(f, `rgba(${c},${a.toFixed(3)})`);
    }
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, W, H);
    // drugi, wolniejszy i słabszy zestaw promieni w przeciwną stronę
    const g2 = bctx.createConicGradient(-t * 0.028, W * 0.8, H * 1.1);
    for (let i = 0; i < SPOKES * 2; i++) {
      const f = i / (SPOKES * 2);
      const c = cols[(i + 1) % cols.length];
      const a = i % 2 === 0 ? 0.05 : 0;
      g2.addColorStop(f, `rgba(${c},${a.toFixed(3)})`);
    }
    bctx.fillStyle = g2;
    bctx.fillRect(0, 0, W, H);
    bctx.globalCompositeOperation = 'source-over';
  }

  /* ================= spectrum visualizer ================= */

  /* ---------- real audio analysis (Web Audio captureStream) ---------- */

  const audioEls = () => window.__audioEls || [audio];
  let actx = null;
  let analyser = null;
  let freqData = null;
  let audioOK = false;
  let lastInitTry = 0;
  const hooks = new Map(); // el -> { node, track }

  function hookEl(el) {
    if (!actx || !analyser || hooks.has(el)) return;
    try {
      const stream = el.captureStream ? el.captureStream() : el.mozCaptureStream?.();
      const track = stream?.getAudioTracks?.()[0];
      if (!stream || !track) return;
      const node = actx.createMediaStreamSource(stream);
      node.connect(analyser);
      hooks.set(el, { node, track });
      // track potrafi umrzeć (np. capture podpięty zanim element dostał src) — odpinamy,
      // a hookEl podepnie się ponownie przy następnym 'playing'
      track.addEventListener('ended', () => {
        try { node.disconnect(); } catch (_) {}
        hooks.delete(el);
      }, { once: true });
    } catch (_) {}
  }

  const boundEls = new WeakSet();
  function initAudio() {
    const now = performance.now();
    if (now - lastInitTry < 800) return;
    lastInitTry = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!actx) {
        actx = new AC();
        analyser = actx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.82;
        analyser.minDecibels = -85;
        analyser.maxDecibels = -25;
        freqData = new Uint8Array(analyser.frequencyBinCount);
        audioOK = false;
      }
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      for (const el of audioEls()) {
        if (!el || boundEls.has(el)) continue;
        boundEls.add(el);
        const onPlay = () => {
          hookEl(el);
          if (actx?.state === 'suspended') actx.resume().catch(() => {});
        };
        el.addEventListener('playing', onPlay);
        el.addEventListener('play', onPlay);
        // nowy utwór = nowy src — pełny reset wizualizera (fresh capture + AudioContext)
        el.addEventListener('loadstart', resetVizAudio);
        hookEl(el);
      }
      audioOK = !!analyser;
    } catch (_) {
      audioOK = false;
    }
  }
  ['pointerdown', 'keydown'].forEach((ev) =>
    window.addEventListener(ev, () => { if (actx?.state === 'suspended') actx.resume().catch(() => {}); }, { passive: true })
  );

  const vctx = viz.getContext('2d');
  const crackCv = document.getElementById('crackCv');
  const cctx = crackCv ? crackCv.getContext('2d') : null;
  const BARS = 64;
  const vals = new Float32Array(BARS);
  const peaks = new Float32Array(BARS);
  const crackArms = new Float32Array(BARS);
  const crackGrow = new Float32Array(BARS);
  const armed = new Float32Array(BARS).fill(1);
  const phases = new Float32Array(BARS);
  const hash = (n) => { const x = Math.sin(n) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < BARS; i++) phases[i] = Math.random() * Math.PI * 2;
  let energy = 0;
  let VW = 0;
  let VH = 0;
  let wasPlaying = false;
  const realVals = new Float32Array(BARS);
  let lastFreqAvg = 0;

  // pełny reload capture path — wywoływany na 'loadstart' każdego elementu audio
  function resetVizAudio() {
    peaks.fill(0); crackArms.fill(0); crackGrow.fill(0); armed.fill(1);
    for (const hk of hooks.values()) { try { hk.node.disconnect(); } catch (_) {} }
    hooks.clear();
    try { actx?.close?.().catch(() => {}); } catch (_) {}
    actx = null; analyser = null; freqData = null; audioOK = false; lastInitTry = 0;
  }

  window.__vizDebug = () => ({
    playing: wasPlaying, audioOK, actxState: actx?.state,
    hooks: hooks.size, freqAvg: +lastFreqAvg.toFixed(3),
  });

  function resizeViz() {
    VW = viz.clientWidth || 300;
    VH = viz.clientHeight || 34;
    viz.width = Math.round(VW * DPR);
    viz.height = Math.round(VH * DPR);
    vctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (crackCv && cctx) {
      crackCv.width = Math.round((crackCv.clientWidth || VW) * DPR);
      crackCv.height = Math.round((crackCv.clientHeight || 900) * DPR);
      cctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
  }

  const clearCracks = () => {
    if (!cctx || !crackCv) return;
    cctx.clearRect(0, 0, crackCv.clientWidth || VW, crackCv.clientHeight || 900);
  };

  function drawViz(t) {
    if (!VIZ_ON) { vctx.clearRect(0, 0, VW, VH); clearCracks(); return; }
    const els = audioEls();
    const playing = els.some((el) => el && !el.paused && !el.ended && (el.currentSrc || el.src));
    if (playing !== wasPlaying) {
      wasPlaying = playing;
      document.body.classList.toggle('is-playing', playing);
    }
    if (playing) {
      initAudio();
      for (const el of els) {
        if (!el) continue;
        const hk = hooks.get(el);
        if (hk && hk.track.readyState === 'ended') {
          try { hk.node.disconnect(); } catch (_) {}
          hooks.delete(el);
        }
        if (!el.paused && !hooks.has(el)) hookEl(el);
      }
    }

    vctx.clearRect(0, 0, VW, VH);
    vctx.fillStyle = 'rgba(120,180,255,0.16)';
    vctx.fillRect(0, VH - 1, VW, 1);

    energy += ((playing ? 1 : 0) - energy) * (playing ? 0.12 : 0.05);
    const beat = playing ? 0.72 + 0.28 * Math.sin(t * 4.6) : 0;

    let hasReal = false;
    if (audioOK && freqData && playing) {
      analyser.getByteFrequencyData(freqData);
      const bins = analyser.frequencyBinCount;
      let sum = 0;
      for (let i = 0; i < BARS; i++) {
        const k = Math.pow(i / BARS, 1.7);
        const bin = Math.min(bins - 1, 2 + Math.floor(k * bins * 0.72));
        const v = freqData[bin] / 255;
        realVals[i] = v;
        sum += v;
      }
      lastFreqAvg = sum / BARS;
      hasReal = lastFreqAvg > 0.02;
    }

    let level = 0;
    for (let i = 0; i < BARS; i++) {
      const wgt = 1 - (i / BARS) * 0.55;
      const p = phases[i];
      const s = Math.sin(t * 2.2 + p) * 0.5
        + Math.sin(t * 4.7 + p * 1.71) * 0.32
        + Math.sin(t * 9.1 + p * 0.53) * 0.18;
      const shaped = 0.12 + 0.88 * Math.max(0, s);
      const synth = shaped * wgt * energy * beat * (0.75 + 0.25 * Math.sin(t * 0.9 + i * 0.35));
      const target = hasReal ? Math.max(realVals[i] * 1.3, synth * 0.35) : synth;
      vals[i] += (target - vals[i]) * (target > vals[i] ? 0.5 : 0.14);
      level += vals[i];
    }
    level /= BARS;

    if (level < 0.015 && !playing) return; // pauza — kreski zostają zamrożone, reset dopiero przy zmianie utworu

    const vz = theme().viz;
    const grad = vctx.createLinearGradient(0, VH, 0, 0);
    grad.addColorStop(0, `rgba(${vz[0]},0.95)`);
    grad.addColorStop(0.55, `rgba(${vz[1]},0.9)`);
    grad.addColorStop(1, `rgba(${vz[2]},0.95)`);
    vctx.fillStyle = grad;

    const gap = 3;
    const bw = (VW - gap * (BARS - 1)) / BARS;

    for (let i = 0; i < BARS; i++) {
      const v = Math.min(1, vals[i] * 1.35);
      // max hold na szczyt + armed/disarmed: słupek musi opaść poniżej progu,
      // żeby przy następnym podejściu do góry znowu pękło — działa zawsze, nie tylko na rekordzie
      if (v > peaks[i]) peaks[i] = v;
      if (CRACKS_ON && v > 0.75) {
        if (armed[i]) {
          crackArms[i] = Math.min(60, crackArms[i] + 2);
          crackGrow[i] = 0.3;
          armed[i] = 0;
        }
      } else if (v < 0.55) {
        armed[i] = 1;
      }
      crackGrow[i] += ((crackArms[i] > 0 ? 1 : 0) - crackGrow[i]) * 0.18;
      const h = Math.max(1.5, v * VH * 0.94);
      const x = i * (bw + gap);
      const y = VH - h;
      vctx.globalAlpha = 0.3 + 0.7 * v;
      if (vctx.roundRect) {
        vctx.beginPath();
        vctx.roundRect(x, y, bw, h, [3, 3, 0, 0]);
        vctx.fill();
      } else {
        vctx.fillRect(x, y, bw, h);
      }
    }
    vctx.globalAlpha = 1;
    drawCracks();
  }

  /* pęknięcia na osobnym, wyższym canvasie — mogą wspinać się ponad UI */
  function drawCracks() {
    if (!CRACKS_ON) { clearCracks(); return; }
    if (!cctx || !crackCv) return;
    const W = crackCv.clientWidth || VW;
    const H = crackCv.clientHeight || 900;
    cctx.clearRect(0, 0, W, H);
    const gap = 3;
    const bw = (W - gap * (BARS - 1)) / BARS;
    cctx.strokeStyle = 'rgba(226,240,255,0.85)';
    cctx.lineWidth = 1;
    cctx.lineCap = 'round';
    cctx.lineJoin = 'round';
    for (let i = 0; i < BARS; i++) {
      const arms = Math.floor(crackArms[i]);
      if (arms <= 0 || crackGrow[i] <= 0.05) continue;
      // kotwica na szczycie (peak hold) — kreski nie jeżdżą za słupkiem,
      // tylko rosną gdy słupek znów dobije do góry
      const pv = Math.min(1, peaks[i]);
      const h = Math.max(1.5, pv * VH * 0.94);
      // dół crackCv = dół viz, więc szczyt słupka ląduje na H - h
      const cx = i * (bw + gap) + bw / 2;
      const cy = H - h;
      for (let a = 0; a < arms; a++) {
        const seed = i * 131 + a * 57;
        const baseAng = -Math.PI / 2 + (hash(seed) - 0.5) * 2.9;
        const totalLen = (12 + hash(seed + 1) * 34) * crackGrow[i] * (0.5 + a * 0.14) * (1 + Math.min(crackArms[i], 60) * 0.04);
        const steps = 4;
        let px = cx;
        let py = cy;
        let ang = baseAng;
        cctx.globalAlpha = (0.85 - a * 0.06) * crackGrow[i];
        cctx.beginPath();
        cctx.moveTo(px, py);
        for (let s = 0; s < steps; s++) {
          ang += (hash(seed + 2 + s) - 0.5) * 1.35;
          const seg = totalLen / steps * (0.7 + hash(seed + 6 + s) * 0.6);
          px += Math.cos(ang) * seg;
          py += Math.sin(ang) * seg;
          cctx.lineTo(px, py);
          // odnogi jak w szkle
          if (hash(seed + 10 + s) > 0.72 && s > 0) {
            const ba = ang + (hash(seed + 20 + s) - 0.5) * 2;
            const bl = seg * (0.4 + hash(seed + 30 + s) * 0.5);
            cctx.moveTo(px, py);
            cctx.lineTo(px + Math.cos(ba) * bl, py + Math.sin(ba) * bl);
            cctx.moveTo(px, py);
          }
        }
        cctx.stroke();
      }
    }
    cctx.globalAlpha = 1;
  }

  /* ================= main loop ================= */

  function tick(now) {
    try {
      drawBg(now / 1000);
      drawViz(now / 1000);
    } catch (_) {
      // błąd w jednej klatce nie może ubić pętli — bez tego wizualizer zamierał na zawsze
    }
    requestAnimationFrame(tick);
  }

  resizeBg();
  initBlobs();
  resizeViz();
  viz.style.display = VIZ_ON ? '' : 'none';
  requestAnimationFrame(tick);
})();
