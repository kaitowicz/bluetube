/* bluetube music — ustawienia użytkownika (localStorage) */
(() => {
  const KEY = 'bluetube:settings';
  const DEFAULTS = {
    lang: 'auto', // auto | pl | en
    discord: { enabled: true },
    playback: { volume: 80, normalize: false, eqEnabled: false, eqGains: [0, 0, 0, 0, 0, 0, 0, 0] },
    mini: { alwaysOnTop: true, opacity: 100, accent: '#38bdf8', art: true, progress: true },
    overlay: { enabled: false, opacity: 90, position: 'top-right', shortcut: 'CommandOrControl+Alt+O', hideFromCapture: true },
    appearance: { bg: true, viz: true, cracks: false, bgStyle: 'aurora', btheme: 'ocean', vizStyle: 'bars', vizSensitivity: 100, vizDynamics: 50, theme: '' },
    widget: { enabled: false, cover: true, artist: true, progress: true, time: true, eq: true, accent: '#38bdf8', scale: 1, theme: 'minimal', refreshMs: 250 },
  };

  const merge = (base, patch) => {
    const out = { ...base };
    for (const k of Object.keys(patch || {})) {
      const v = patch[k];
      out[k] = (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object')
        ? { ...base[k], ...v }
        : v;
    }
    return out;
  };

  window.getSettings = () => {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) {}
    const s = merge(DEFAULTS, stored);
    const a = s.appearance || {};
    if (a.bgTheme !== undefined && a.btheme === undefined) a.btheme = a.bgTheme;
    if (a.accentTheme !== undefined && a.theme === undefined) a.theme = a.accentTheme;
    delete a.bgTheme;
    delete a.accentTheme;
    return s;
  };

  window.saveSettings = (patch) => {
    const next = merge(window.getSettings(), patch);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  };
})();
