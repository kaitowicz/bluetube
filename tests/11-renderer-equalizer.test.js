'use strict';
const path = require('path');
const { test, ok, equal, deepEqual, flush } = require('./lib/harness');
const { loadScripts, createDocument, createElement } = require('./lib/env');
const root = path.join(__dirname, '..');
const EQ = path.join(root, 'renderer', 'lib', 'equalizer.js');
const rel = path.relative(root, EQ).replace(/\\/g, '/');

function setup(ops = {}) {
  const document = createDocument();
  // kontener pasm ma istnieć; pozostałe elementy tworzymy na żądanie w rejestrze
  const eqBands = createElement('div');
  eqBands.id = 'eqBands';
  let eqBandsHtml = '';
  Object.defineProperty(eqBands, 'innerHTML', {
    get: () => eqBandsHtml,
    set: (v) => {
      eqBandsHtml = String(v);
      const re = /<(input|output)\b([^>]*)>([^<]*)/gi;
      let m;
      while ((m = re.exec(eqBandsHtml))) {
        const id = m[2].match(/\bid="([^"]+)"/)?.[1];
        if (!id) continue;
        const el = document._ensureId(id);
        if (m[1].toLowerCase() === 'input') {
          const val = m[2].match(/\bvalue="([^"]*)"/)?.[1];
          if (val !== undefined) el.value = val;
        } else {
          el.textContent = m[3];
        }
      }
    },
  });
  document._ids.set('eqBands', eqBands);
  document.querySelector = (sel) => {
    if (sel && sel.startsWith('#') && /^#[\w-]+$/.test(sel)) {
      if (sel === '#equalizerPanel') return ops.panel || null;
      return document._ensureId(sel.slice(1));
    }
    return null;
  };
  const settings = {
    playback: {
      eqEnabled: ops.eqEnabled ?? false,
      eqGains: ops.eqGains || [3, -4, 0, 12, -12, 100, 'x', 2],
    },
  };
  const saved = [];
  const created = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = { kind: 'destination' };
      this.resumed = 0;
      this.sources = [];
      this.filters = [];
      created.push(this);
    }
    resume() { this.resumed++; this.state = 'running'; return Promise.resolve(); }
    createMediaElementSource(el) {
      const s = { el, connects: [], connect(n) { this.connects.push(n); } };
      this.sources.push(s);
      return s;
    }
    createBiquadFilter() {
      const f = {
        type: 'peaking', frequency: { value: 0 }, Q: { value: 0 },
        gain: { value: 0, setTargetAtTime(v) { this.target = v; } },
        connects: [], connect(n) { this.connects.push(n); },
      };
      this.filters.push(f);
      return f;
    }
  }
  const audioEl = { id: 'audio' };
  const env = loadScripts([rel], {
    document,
    manualTimers: true,
    globals: {
      getSettings: () => settings,
      saveSettings: (patch) => saved.push(patch),
      t: (key) => `t:${key}`,
      AudioContext: FakeAudioContext,
      ytmusic: {},
    },
  });
  return { env, document, saved, created, audioEl, settings, eqBands, timers: env._timers };
}

test(82, 'equalizer: EQManager jest wystawiony i init renderuje 8 pasm z wartościami z ustawień', () => {
  const { env, eqBands, document } = setup({ eqEnabled: true, eqGains: [3, -4, 0, 12, -12, 100, 'x', 2] });
  ok(env.EQManager && typeof env.EQManager.init === 'function');
  ok(typeof env.EQManager.ensureReady === 'function');
  ok(typeof env.EQManager.setOpen === 'function');
  ok(typeof env.EQManager.sync === 'function');
  env.EQManager.init(() => []);
  ok(eqBands.innerHTML.includes('id="eqRange0"'), 'pasm 0 musi być wyrenderowane');
  ok(eqBands.innerHTML.includes('id="eqRange7"'), 'pasm 7 musi być wyrenderowane');
  equal((eqBands.innerHTML.match(/class="eq-band"/g) || []).length, 8);
  equal(String(document._ensureId('eqRange0').value), '3');
  equal(String(document._ensureId('eqRange1').value), '-4');
  equal(String(document._ensureId('eqRange3').value), '12');
  equal(String(document._ensureId('eqRange4').value), '-12');
  equal(String(document._ensureId('eqRange5').value), '12', 'gain 100 musi być ograniczony do 12');
  equal(String(document._ensureId('eqRange6').value), '0', 'NaN -> 0');
  equal(String(document._ensureId('eqRange7').value), '2');
  equal(document._ensureId('eqVal0').textContent, '+3 dB');
  equal(document._ensureId('eqVal1').textContent, '-4 dB');
  equal(document._ensureId('eqVal2').textContent, '0 dB');
  equal(document._ensureId('eqEnabled').checked, true);
  equal(document._ensureId('equalizerStatus').textContent, 't:eqOn');
});

test(83, 'equalizer: przy wyłączonym EQ nie buduje grafu AudioContext', async () => {
  const { env, created, audioEl } = setup({ eqEnabled: false });
  env.EQManager.init(() => [audioEl]);
  await env.EQManager.ensureReady();
  equal(created.length, 0, 'wyłączony EQ nie może tworzyć AudioContext (ryzyko ciszy)');
});

test(84, 'equalizer: przy włączonym EQ buduje 8 filtrów w łańcuchu i ustawia wzmocnienia', async () => {
  const { env, created, audioEl } = setup({ eqEnabled: true, eqGains: [1, 2, 3, 4, 5, 6, 7, 8] });
  env.EQManager.init(() => [audioEl]);
  await env.EQManager.ensureReady();
  equal(created.length, 1);
  const filters = created[0].filters;
  equal(filters.length, 8);
  for (let i = 0; i < 8; i++) {
    equal(filters[i].frequency.value, [60, 170, 310, 600, 1000, 3000, 6000, 14000][i]);
    equal(filters[i].Q.value, 1.1);
    equal(filters[i].gain.value, i + 1);
    if (i < 7) equal(filters[i].connects[0], filters[i + 1], `filtr ${i} musi łączyć się z ${i + 1}`);
  }
  equal(filters[7].connects[0], created[0].destination, 'ostatni filtr ma iść do destination');
  equal(created[0].sources[0].connects[0], filters[0], 'źródło ma iść do pierwszego filtra');
  // ponowne ensureReady nie tworzy nowego kontekstu ani grafu
  await env.EQManager.ensureReady();
  equal(created.length, 1);
  equal(created[0].filters.length, 8, 'filtry nie mogą powstać drugi raz');
});

test(85, 'equalizer: eqApplyGains zeruje wzmocnienia po wyłączeniu i ustawia preset bass', async () => {
  const { env, audioEl, document, saved, timers, created } = setup({ eqEnabled: true });
  env.EQManager.init(() => [audioEl]);
  await env.EQManager.ensureReady();
  const filters = created[0].filters;
  equal(filters.length, 8, 'graf musi mieć 8 filtrów');
  equal(filters[0].type, 'lowshelf');
  equal(filters[7].type, 'highshelf');
  equal(filters[3].type, 'peaking');
  equal(filters[0].frequency.value, 60);
  equal(filters[7].frequency.value, 14000);
  equal(filters[0].gain.value, 3, 'początkowy gain pochodzi z ustawień');
  // preset bass ustawia 8 wartości i włącza EQ
  const preset = document._ensureId('eqPreset');
  preset.value = 'bass';
  preset.onchange({ target: { value: 'bass' } });
  await env.EQManager.ensureReady();
  equal(filters[0].gain.target, 7);
  equal(filters[1].gain.target, 6);
  equal(filters[2].gain.target, 4);
  equal(filters[7].gain.target, 0);
  equal(document._ensureId('eqEnabled').checked, true);
  // wyłączenie EQ zeruje gainy wszystkich filtrów
  const enable = document._ensureId('eqEnabled');
  enable.onchange({ target: { checked: false } });
  await env.EQManager.ensureReady();
  equal(filters[0].gain.target, 0);
  equal(filters[1].gain.target, 0);
  equal(document._ensureId('equalizerStatus').textContent, 't:eqOff');
  // zapis ustawień jest odłożony (debounce 300 ms)
  equal(saved.length, 0);
  timers.flushTimers(300);
  equal(saved.length, 1);
  ok(saved[0].playback && Array.isArray(saved[0].playback.eqGains));
  equal(saved[0].playback.eqEnabled, false);
  deepEqual(Array.from(saved[0].playback.eqGains), [7, 6, 4, 2, 0, 0, 0, 0]);
});

test(86, 'equalizer: reset wyłącza EQ i ustawia płaskie pasma, nieznany preset jest ignorowany', async () => {
  const { env, audioEl, document } = setup({ eqEnabled: true, eqGains: [1, 2, 3, 4, 5, 6, 7, 8] });
  env.EQManager.init(() => [audioEl]);
  const preset = document._ensureId('eqPreset');
  preset.value = 'flat';
  preset.onchange({ target: { value: 'nie-ma' } });
  equal(String(document._ensureId('eqRange0').value), '1', 'nieznany preset nie może zmieniać pasm');
  preset.onchange({ target: { value: 'rock' } });
  equal(String(document._ensureId('eqRange0').value), '5');
  equal(String(document._ensureId('eqRange2').value), '-2');
  const reset = document._ensureId('eqReset');
  reset.onclick();
  equal(preset.value, 'flat');
  equal(String(document._ensureId('eqRange0').value), '0');
  equal(String(document._ensureId('eqRange3').value), '0');
  equal(document._ensureId('eqEnabled').checked, false);
  equal(document._ensureId('equalizerStatus').textContent, 't:eqOff');
});

test(87, 'equalizer: setOpen przełącza panel, aria oraz zamyka Escape i kliknięciem poza panel', async () => {
  const panel = createElement('div');
  panel.id = 'equalizerPanel';
  const { env, audioEl, document } = setup({ withPanel: true, panel });
  env.EQManager.init(() => [audioEl]);
  env.EQManager.setOpen(true);
  ok(panel.classList.contains('open'));
  equal(panel.getAttribute('aria-hidden'), 'false');
  equal(document._ensureId('eqBtn').getAttribute('aria-expanded'), 'true');
  ok(document._ensureId('eqBtn').classList.contains('active'));
  // Escape zamyka
  document.dispatch('keydown', { key: 'Escape' });
  ok(!panel.classList.contains('open'));
  equal(panel.getAttribute('aria-hidden'), 'true');
  equal(document._ensureId('eqBtn').getAttribute('aria-expanded'), 'false');
  // klik poza panelem zamyka, klik w panel nie
  env.EQManager.setOpen(true);
  document.dispatch('pointerdown', { target: { closest: (sel) => (sel === '#equalizerPanel' ? panel : null) } });
  ok(panel.classList.contains('open'), 'klik w panel nie może zamykać');
  document.dispatch('pointerdown', { target: { closest: () => null } });
  ok(!panel.classList.contains('open'), 'klik poza panelem musi zamykać');
  // inny klawisz nie zamyka
  env.EQManager.setOpen(true);
  document.dispatch('keydown', { key: 'Enter' });
  ok(panel.classList.contains('open'));
});

test(88, 'equalizer: suwak zmienia gain, czyści preset, ogranicza zakres i zapisuje ustawienia', () => {
  const { env, document, saved, timers } = setup({ eqEnabled: true });
  env.EQManager.init(() => []);
  const range = document._ensureId('eqRange2');
  range.value = '5';
  range.oninput();
  equal(document._ensureId('eqVal2').textContent, '+5 dB');
  equal(document._ensureId('eqPreset').value, '', 'ręczna zmiana czyści wybrany preset');
  range.value = '-5';
  range.oninput();
  equal(document._ensureId('eqVal2').textContent, '-5 dB');
  timers.flushTimers(300);
  equal(saved.length, 1);
  deepEqual(Array.from(saved[0].playback.eqGains), [3, -4, -5, 12, -12, 12, 0, 2]);
});
