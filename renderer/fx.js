/* global window, document */
(() => {
  'use strict';

  const audio = document.getElementById('audio');
  const viz = document.getElementById('viz');
  const bg = document.getElementById('bgCanvas');
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  /* ================= ambient background ================= */

  const bctx = bg.getContext('2d');
  let W = 0;
  let H = 0;
  const mouse = { x: 0.5, y: 0.5 };
  const blobs = [];
  const parts = [];

  const BLOB_DEFS = [
    ['47,143,255', 0.46, 0.10, 0.3],
    ['56,189,248', 0.40, 0.07, 2.4],
    ['99,102,241', 0.44, 0.055, 4.1],
    ['14,165,233', 0.32, 0.13, 1.2],
    ['37,99,235', 0.38, 0.085, 5.6],
  ];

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
        c: Math.random() < 0.55 ? '56,189,248' : '47,143,255',
        ph: Math.random() * Math.PI * 2,
      });
    }
  }

  function initBlobs() {
    blobs.length = 0;
    for (const [c, amp, sp, ph] of BLOB_DEFS) {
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
    bctx.clearRect(0, 0, W, H);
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

  /* ================= spectrum visualizer ================= */

  /* ---------- real audio analysis (Web Audio captureStream) ---------- */

  const audioEls = () => window.__audioEls || [audio];
  let actx = null;
  let analyser = null;
  let freqData = null;
  let audioOK = false;

  function initAudio() {
    if (actx) { if (actx.state === 'suspended') actx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      actx = new AC();
      analyser = actx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.82;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -25;
      freqData = new Uint8Array(analyser.frequencyBinCount);
      for (const el of audioEls()) {
        try {
          const stream = el.captureStream ? el.captureStream() : el.mozCaptureStream?.();
          if (stream) actx.createMediaStreamSource(stream).connect(analyser);
        } catch (_) {}
      }
      audioOK = true;
    } catch (_) {
      audioOK = false;
    }
  }
  ['pointerdown', 'keydown'].forEach((ev) =>
    window.addEventListener(ev, () => { if (actx?.state === 'suspended') actx.resume().catch(() => {}); }, { passive: true })
  );

  const vctx = viz.getContext('2d');
  const BARS = 64;
  const vals = new Float32Array(BARS);
  const phases = new Float32Array(BARS);
  for (let i = 0; i < BARS; i++) phases[i] = Math.random() * Math.PI * 2;
  let energy = 0;
  let VW = 0;
  let VH = 0;
  let wasPlaying = false;
  const realVals = new Float32Array(BARS);

  function resizeViz() {
    VW = viz.clientWidth || 300;
    VH = viz.clientHeight || 34;
    viz.width = Math.round(VW * DPR);
    viz.height = Math.round(VH * DPR);
    vctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function drawViz(t) {
    const els = audioEls();
    const playing = els.some((el) => el && !el.paused && !el.ended && el.getAttribute('src'));
    if (playing !== wasPlaying) {
      wasPlaying = playing;
      document.body.classList.toggle('is-playing', playing);
    }
    if (playing && !actx) initAudio();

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
      hasReal = sum / BARS > 0.02;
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

    if (level < 0.015 && !playing) return;

    const grad = vctx.createLinearGradient(0, VH, 0, 0);
    grad.addColorStop(0, 'rgba(56,189,248,0.95)');
    grad.addColorStop(0.55, 'rgba(96,165,250,0.9)');
    grad.addColorStop(1, 'rgba(167,139,250,0.95)');
    vctx.fillStyle = grad;

    const gap = 3;
    const bw = (VW - gap * (BARS - 1)) / BARS;

    for (let i = 0; i < BARS; i++) {
      const v = Math.min(1, vals[i] * 1.35);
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
  }

  /* ================= main loop ================= */

  function tick(now) {
    const t = now / 1000;
    drawBg(t);
    drawViz(t);
    requestAnimationFrame(tick);
  }

  resizeBg();
  initBlobs();
  resizeViz();
  requestAnimationFrame(tick);
})();
