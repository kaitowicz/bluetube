/* bluetube music — equalizer (8-pasmowy, Web Audio), osobny moduł UI
   API: window.EQManager = { init(getEls), ensureReady(), setOpen(open), sync() } */

(() => {
  const $ = (sel) => document.querySelector(sel);

  const EQ_FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 14000];
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0, 0, 0, 0],
    bass: [7, 6, 4, 2, 0, 0, 0, 0],
    rock: [5, 3, -2, -3, 1, 4, 5, 4],
    vocal: [-2, -1, 0, 3, 5, 4, 2, 0],
    electronic: [5, 4, 1, -1, 2, 4, 6, 5],
    jazz: [4, 2, 1, 2, -1, 1, 3, 4],
  };

  let eqContext = null;
  let eqEnabled = window.getSettings?.().playback?.eqEnabled === true;
  const storedEqGains = window.getSettings?.().playback?.eqGains || EQ_PRESETS.flat;
  let eqGains = EQ_FREQUENCIES.map((_, index) => {
    const gain = Number(storedEqGains[index]);
    return Number.isFinite(gain) ? Math.max(-12, Math.min(12, gain)) : 0;
  });
  const eqGraphs = new WeakMap();
  const eqFilterChains = [];
  let getEls = () => [];

  const eqFrequencyLabel = (freq) => (freq >= 1000 ? `${freq / 1000}k` : `${freq}`);

  function eqApplyGains() {
    eqFilterChains.forEach((filters) => {
      filters.forEach((filter, index) => {
        if (!filter) return;
        const gain = eqEnabled ? (eqGains[index] || 0) : 0;
        if (eqContext) filter.gain.setTargetAtTime(gain, eqContext.currentTime, 0.015);
      });
    });
  }

  function eqBuildGraph(el) {
    if (!el) return null;
    if (eqGraphs.has(el)) return eqGraphs.get(el);
    if (!eqContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      try { eqContext = new AudioContextClass(); } catch (_) { return null; }
    }
    let source;
    try {
      source = eqContext.createMediaElementSource(el);
    } catch (_) {
      // element już podpięty do innego grafu (np. po hot-reloadzie) — nie wywalamy audio
      return null;
    }
    const filters = EQ_FREQUENCIES.map((frequency, index) => {
      const filter = eqContext.createBiquadFilter();
      filter.type = index === 0 ? 'lowshelf' : index === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      filter.frequency.value = frequency;
      filter.Q.value = 1.1;
      filter.gain.value = eqEnabled ? (eqGains[index] || 0) : 0;
      return filter;
    });
    source.connect(filters[0]);
    for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
    filters[filters.length - 1].connect(eqContext.destination);
    const graph = { source, filters };
    eqGraphs.set(el, graph);
    eqFilterChains.push(filters);
    return graph;
  }

  async function eqEnsureReady() {
    // Przy wyłączonym EQ dźwięk ma iść prosto z <audio> — NIE budujemy grafu.
    // Zbudowany graf podłącza element do AudioContext, a zawieszony kontekst
    // (autoplay policy) daje całkowitą ciszę.
    if (!eqEnabled) {
      if (eqContext?.state === 'suspended') { try { await eqContext.resume(); } catch (_) {} }
      eqApplyGains();
      return;
    }
    const els = (getEls() || []).filter(Boolean);
    els.forEach((el) => eqBuildGraph(el));
    if (eqContext?.state === 'suspended') { try { await eqContext.resume(); } catch (_) {} }
    eqApplyGains();
  }

  let eqSaveTimer = 0;
  function eqSave() {
    if (eqSaveTimer) return;
    eqSaveTimer = setTimeout(() => {
      eqSaveTimer = 0;
      window.saveSettings?.({ playback: { eqEnabled, eqGains } });
    }, 300);
  }

  function eqRenderBands() {
    const container = $('#eqBands');
    if (!container) return;
    container.innerHTML = EQ_FREQUENCIES.map((frequency, index) => `
      <div class="eq-band">
        <output id="eqVal${index}" for="eqRange${index}">${eqGains[index] > 0 ? '+' : ''}${eqGains[index]} dB</output>
        <input id="eqRange${index}" type="range" min="-12" max="12" step="1" value="${eqGains[index] || 0}" aria-label="${eqFrequencyLabel(frequency)} Hz" />
        <label for="eqRange${index}">${eqFrequencyLabel(frequency)}</label>
      </div>
    `).join('');
    EQ_FREQUENCIES.forEach((_, index) => {
      const range = $(`#eqRange${index}`);
      if (!range) return;
      range.oninput = () => {
        const gain = Number(range.value);
        eqGains[index] = gain;
        $(`#eqVal${index}`).textContent = `${gain > 0 ? '+' : ''}${gain} dB`;
        range.style.background = `linear-gradient(90deg,var(--blue) ${((gain + 12) / 24) * 100}%,rgba(var(--accent-hi-rgb),.16) ${((gain + 12) / 24) * 100}%)`;
        eqApplyGains();
        const preset = $('#eqPreset');
        if (preset) preset.value = '';
        eqSave();
      };
      const gain = eqGains[index] || 0;
      range.style.background = `linear-gradient(90deg,var(--blue) ${((gain + 12) / 24) * 100}%,rgba(var(--accent-hi-rgb),.16) ${((gain + 12) / 24) * 100}%)`;
    });
    eqSyncEnabled();
  }

  function eqSyncEnabled() {
    const box = $('#eqEnabled');
    if (box) box.checked = eqEnabled;
    $('#eqBtn')?.classList.toggle('active', eqEnabled || !!$('#equalizerPanel')?.classList.contains('open'));
    const status = $('#equalizerStatus');
    if (status) status.textContent = window.t?.(eqEnabled ? 'eqOn' : 'eqOff') || '';
    eqApplyGains();
  }

  function eqSetPreset(name) {
    const preset = EQ_PRESETS[name];
    if (!preset) return;
    eqGains = preset.slice();
    eqEnabled = true;
    eqRenderBands();
    eqSave();
    eqApplyGains();
    eqEnsureReady();
  }

  function eqSetOpen(open) {
    const panel = $('#equalizerPanel');
    const btn = $('#eqBtn');
    panel?.classList.toggle('open', open);
    panel?.setAttribute('aria-hidden', open ? 'false' : 'true');
    btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn?.classList.toggle('active', open || eqEnabled);
    if (open) eqEnsureReady();
  }

  function bindUi() {
    eqRenderBands();
    const on = $('#eqEnabled');
    if (on) on.onchange = (e) => {
      eqEnabled = e.target.checked;
      eqSyncEnabled();
      eqSave();
      eqEnsureReady();
    };
    const preset = $('#eqPreset');
    if (preset) preset.onchange = (e) => eqSetPreset(e.target.value);
    const reset = $('#eqReset');
    if (reset) reset.onclick = () => {
      eqGains = EQ_PRESETS.flat.slice();
      eqEnabled = false;
      const p = $('#eqPreset');
      if (p) p.value = 'flat';
      eqRenderBands();
      eqSave();
    };
    const btn = $('#eqBtn');
    if (btn) btn.onclick = () => eqSetOpen(!$('#equalizerPanel')?.classList.contains('open'));
    document.addEventListener('pointerdown', (event) => {
      if (!$('#equalizerPanel')?.classList.contains('open')) return;
      if (!event.target.closest('#equalizerPanel') && !event.target.closest('#eqBtn')) eqSetOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') eqSetOpen(false);
    });
  }

  function init(getElements) {
    getEls = typeof getElements === 'function' ? getElements : () => [];
    bindUi();
  }

  window.EQManager = { init, ensureReady: eqEnsureReady, setOpen: eqSetOpen, sync: eqSyncEnabled };
})();
