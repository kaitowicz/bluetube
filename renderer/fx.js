/* global window, document */
(() => {
  'use strict';

  const audio = document.getElementById('audio');
  const viz = document.getElementById('viz');
  const bg = document.getElementById('bgCanvas');
  const fxCfg = window.getSettings?.() || {};
  // cały wygląd podmieniamy na żywo (poll co ~0.5s) — żadna zmiana
  // w Ustawieniach nie wymaga przeładowania okna
  let BG_ON = fxCfg.appearance?.bg !== false;
  let BG_STYLE = fxCfg.appearance?.bgStyle || 'aurora';
  let BG_THEME = fxCfg.appearance?.btheme || fxCfg.appearance?.bgTheme || 'ocean';
  let VIZ_STYLE = fxCfg.appearance?.vizStyle || 'bars';
  let VIZ_SENS = (fxCfg.appearance?.vizSensitivity ?? 100) / 100;
  const vizDynamics = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(10, Math.max(0, n / 100)) : 0.5;
  };
  let VIZ_DYNAMICS = vizDynamics(fxCfg.appearance?.vizDynamics ?? 50);
  let bgPoll = -1;

  let VIZ_ON = fxCfg.appearance?.viz !== false;
  let CRACKS_ON = fxCfg.appearance?.cracks === true;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  /* ================= ambient background — silnik modów =================
   * Motywy (palety) i animacje tła to pliki modów:
   *   mods/bthemes/<id>.json — { id, name, blobs, dust, stars, viz }
   *   mods/anims/<id>.js   — drawMod_<id>(t, ctx, env) [+ resetMod_<id>(env)]
   *   mods/vizs/<id>.js    — drawViz_<id>(t, ctx, env) [+ resetViz_<id>(env)]
   * env = { W, H, DPR, mouse:{x,y}, theme:()=>paleta }
   * Dla wizualizerów env = { W, H, DPR, theme, viz:{ vals, peaks, energy, level, playing, bars } }
   * (W/H = rozmiar canvasa wizualizera, vals/peaks = Float32Array długości bars)
   * Wbudowane mods/ (przy main.js) i zainstalowane userData/mods —
   * lista i zawartość przychodzą przez IPC (window.ytmusic.mods). */

  const bctx = bg.getContext('2d');
  let W = 0;
  let H = 0;
  const mouse = { x: 0.5, y: 0.5 };

  // awaryjna paleta, gdyby mody się nie wczytały (kopia ocean)
  const FALLBACK_THEME = {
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
  };
  const THEMES = { ocean: FALLBACK_THEME };
  const animDraws = {};
  const animResets = {};
  const animNames = {};
  const vizDraws = {};
  const vizResets = {};
  const vizNames = {};

  const normalizeTheme = (j) => ({
    blobs: Array.isArray(j.blobs) ? j.blobs : [],
    dust: Array.isArray(j.dust) ? j.dust : [],
    stars: Array.isArray(j.stars) ? j.stars : [],
    viz: Array.isArray(j.viz) ? j.viz : [],
  });

  async function loadMods() {
    // reset rejestrów — loadMods może być wołany ponownie po imporcie/usunięciu modów
    for (const k of Object.keys(THEMES)) delete THEMES[k];
    THEMES.ocean = FALLBACK_THEME;
    for (const k of Object.keys(animDraws)) delete animDraws[k];
    for (const k of Object.keys(animResets)) delete animResets[k];
    for (const k of Object.keys(animNames)) delete animNames[k];
    for (const k of Object.keys(vizDraws)) delete vizDraws[k];
    for (const k of Object.keys(vizResets)) delete vizResets[k];
    for (const k of Object.keys(vizNames)) delete vizNames[k];
    let list = [];
    try { list = (await window.ytmusic?.mods?.list?.()) || []; } catch (_) {}
    await Promise.all(list.map(async (m) => {
      let src = null;
      try { src = await window.ytmusic.mods.read(m.path); } catch (_) {}
      if (src == null) return;
      if (m.kind === 'btheme') {
        try {
          const j = JSON.parse(src);
          THEMES[m.id] = normalizeTheme(j);
        } catch (_) {}
      } else if (m.kind === 'anim') {
        try {
          // eval w scope globalnym — plik definiuje drawMod_<id>/resetMod_<id>
          (0, eval)(src);
          const fn = globalThis[`drawMod_${m.id}`];
          if (typeof fn === 'function') {
            animDraws[m.id] = fn;
            animNames[m.id] = m.name || m.id;
            const rs = globalThis[`resetMod_${m.id}`];
            if (typeof rs === 'function') animResets[m.id] = rs;
          }
        } catch (_) {}
      } else if (m.kind === 'viz') {
        try {
          // eval w scope globalnym — plik definiuje drawViz_<id>/resetViz_<id>
          (0, eval)(src);
          const fn = globalThis[`drawViz_${m.id}`];
          if (typeof fn === 'function') {
            vizDraws[m.id] = fn;
            vizNames[m.id] = m.name || m.id;
            const rs = globalThis[`resetViz_${m.id}`];
            if (typeof rs === 'function') vizResets[m.id] = rs;
          }
        } catch (_) {}
      }
    }));
    window.__modsDebug = {
      themes: Object.keys(THEMES),
      anims: Object.keys(animDraws),
      vizs: Object.keys(vizDraws),
      total: list.length,
    };
  }
  // hot-reload modów bez przeładowywania okna (import/usunięcie w Ustawieniach)
  window.__fxReloadMods = async () => {
    await loadMods();
    resetAllAnims();
    resetAllViz();
  };

  const theme = () => THEMES[BG_THEME] || THEMES.ocean || FALLBACK_THEME;

  const env = {
    get W() { return W; },
    get H() { return H; },
    DPR,
    mouse,
    theme,
  };

  function resetAllAnims() {
    for (const id of Object.keys(animResets)) {
      try { animResets[id](env); } catch (_) {}
    }
  }

  function resetAllViz() {
    for (const id of Object.keys(vizResets)) {
      try { vizResets[id](vizEnv); } catch (_) {}
    }
  }

  function pollBg(t) {
    if (t - bgPoll < 0.5) return;
    bgPoll = t;
    const a = window.getSettings?.().appearance;
    if (!a) return;
    BG_ON = a.bg !== false;
    BG_STYLE = a.bgStyle || 'aurora';
    VIZ_STYLE = a.vizStyle || 'bars';
    VIZ_SENS = (a.vizSensitivity ?? 100) / 100;
    VIZ_DYNAMICS = vizDynamics(a.vizDynamics ?? 50);
    const nextVizOn = a.viz !== false;
    if (nextVizOn !== VIZ_ON) {
      VIZ_ON = nextVizOn;
      viz.style.display = VIZ_ON ? '' : 'none';
      if (VIZ_ON) resizeViz();
      else { vctx.clearRect(0, 0, VW, VH); clearCracks(); }
    }
    CRACKS_ON = a.cracks === true;
    const nextBtheme = a.btheme || a.bgTheme;
    if (nextBtheme && nextBtheme !== BG_THEME) {
      BG_THEME = nextBtheme;
      // paleta zmienia się na żywo — reset cząstek zależnych od kolorów
      resetAllAnims();
    }
  }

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
    resetAllAnims();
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
    const fn = animDraws[BG_STYLE] || animDraws.aurora;
    if (fn) {
      try { fn(t, bctx, env); } catch (_) {}
    }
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

  // env dla modów wizualizera — W/H i pola viz aktualizowane co klatkę
  const vizEnv = {
    W: 0, H: 0, DPR,
    theme,
    viz: { vals, peaks, energy: 0, level: 0, playing: false, bars: BARS },
  };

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
    resetAllViz();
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
      const responseDynamics = Math.min(1, VIZ_DYNAMICS);
      const fastDynamics = Math.max(0, (VIZ_DYNAMICS - 1) / 9);
      const target = Math.min(1, (hasReal ? Math.max(realVals[i] * 1.3, synth * 0.35) : synth) * VIZ_SENS);
      const riseResponse = VIZ_DYNAMICS > 1 ? 0.9 + 0.09 * fastDynamics : 0.1 + 0.8 * responseDynamics;
      const fallResponse = VIZ_DYNAMICS > 1 ? 0.26 + 0.69 * fastDynamics : 0.02 + 0.24 * responseDynamics;
      const response = target > vals[i] ? riseResponse : fallResponse;
      vals[i] += (target - vals[i]) * response;
      level += vals[i];
    }
    level /= BARS;

    if (level < 0.015 && !playing) return; // pauza — kreski zostają zamrożone, reset dopiero przy zmianie utworu

    // max hold na szczyt + armed/disarmed: słupek musi opaść poniżej progu,
    // żeby przy następnym podejściu do góry znowu pękło — działa zawsze, nie tylko na rekordzie
    for (let i = 0; i < BARS; i++) {
      const v = Math.min(1, vals[i] * 1.35);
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
    }

    vizEnv.W = VW;
    vizEnv.H = VH;
    vizEnv.viz.energy = energy;
    vizEnv.viz.level = level;
    vizEnv.viz.playing = playing;
    const vfn = vizDraws[VIZ_STYLE] || vizDraws.bars;
    if (vfn) {
      try { vfn(t, vctx, vizEnv); } catch (_) {}
    } else {
      drawBarsFallback();
    }
    drawCracks();
  }

  // awaryjny styl — klasyczne słupki, gdyby żaden mod wizualizera się nie wczytał
  function drawBarsFallback() {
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

  /* pęknięcia na osobnym, wyższym canvasie — mogą wspinać się ponad UI */
  function drawCracks() {
    if (!CRACKS_ON) { clearCracks(); return; }
    if (!cctx || !crackCv) return;
    const CW = crackCv.clientWidth || VW;
    const CH = crackCv.clientHeight || 900;
    cctx.clearRect(0, 0, CW, CH);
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
      // dół crackCv = dół viz, więc szczyt słupka ląduje na CH - h
      // pozycja x znormalizowana — pasuje do każdego stylu wizualizera
      const cx = ((i + 0.5) / BARS) * CW;
      const cy = CH - h;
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

  // okno w trayu — zamykamy kontekst audio wizualizera i puszczamy pamięć canvasów
  window.__fxReleaseHidden = () => {
    try { resetVizAudio(); } catch (_) {}
    try {
      if (bg) { bg.width = 0; bg.height = 0; }
      if (viz) { viz.width = 0; viz.height = 0; }
      if (crackCv) { crackCv.width = 0; crackCv.height = 0; }
    } catch (_) {}
  };

  let wasHidden = false;
  function tick(now) {
    if (document.hidden) {
      wasHidden = true;
      requestAnimationFrame(tick);
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      resizeBg();
      resizeViz();
    }
    try {
      drawBg(now / 1000);
      drawViz(now / 1000);
    } catch (_) {
      // błąd w jednej klatce nie może ubić pętli — bez tego wizualizer zamierał na zawsze
    }
    requestAnimationFrame(tick);
  }

  // najpierw wczytaj mody (IPC), potem odpal silnik
  (async () => {
    await loadMods();
    resizeBg();
    resizeViz();
    viz.style.display = VIZ_ON ? '' : 'none';
    requestAnimationFrame(tick);
  })();
})();
