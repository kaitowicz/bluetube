'use strict';
/* bluetube music — nakładka w grach (Windows).
 * Osobne okno zawsze na wierzchu: bez ramki, przezroczyste, bez fokusa,
 * kliknięcia przechodzą do gry (setIgnoreMouseEvents), ukryte w nagraniach
 * (setContentProtection). Pokazuje tylko informacje o utworze — bez przycisków,
 * żeby nie przechwytywać kliknięć.
 */

const path = require('path');

const IS_WINDOWS = process.platform === 'win32';
const OVERLAY_W = 360;
const OVERLAY_H = 84;
const MARGIN = 24;
const DEFAULT_SHORTCUT = 'CommandOrControl+Alt+O';
const POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-center', 'bottom-center'];

module.exports = function createOverlay({ app, BrowserWindow, screen, globalShortcut, preloadPath, htmlPath, getOthemeCss } = {}) {
  let win = null;
  let state = null;
  let opts = { enabled: false, opacity: 90, position: 'top-right', theme: '', hideFromCapture: true };
  let themeId = '';
  let themeCss = '';
  let userHidden = false;
  let mainActive = true;
  let suspended = false; // okno bluetube w trayu — nakładka może być w ogóle zamknięta
  let preview = false;
  let shortcut = '';
  let shortcutOk = false;
  let ipcRegistered = false;
  let lastPosKey = '';
  let lastCaptureHidden = true;

  const clampOpacity = (pct) => {
    const n = Number(pct);
    if (!Number.isFinite(n)) return 0.9;
    return Math.min(1, Math.max(0.25, n / 100));
  };

  const positionBounds = () => {
    let area;
    try { area = screen.getPrimaryDisplay().workArea; }
    catch (_) { area = { x: 0, y: 0, width: OVERLAY_W + MARGIN * 2, height: OVERLAY_H + MARGIN * 2 }; }
    const p = POSITIONS.includes(opts.position) ? opts.position : 'top-right';
    let x;
    let y;
    if (p === 'top-left') { x = area.x + MARGIN; y = area.y + MARGIN; }
    else if (p === 'top-right') { x = area.x + area.width - OVERLAY_W - MARGIN; y = area.y + MARGIN; }
    else if (p === 'bottom-left') { x = area.x + MARGIN; y = area.y + area.height - OVERLAY_H - MARGIN; }
    else if (p === 'bottom-right') { x = area.x + area.width - OVERLAY_W - MARGIN; y = area.y + area.height - OVERLAY_H - MARGIN; }
    else if (p === 'top-center') { x = area.x + Math.round((area.width - OVERLAY_W) / 2); y = area.y + MARGIN; }
    else { x = area.x + Math.round((area.width - OVERLAY_W) / 2); y = area.y + area.height - OVERLAY_H - MARGIN; }
    return { x: Math.round(x), y: Math.round(y), width: OVERLAY_W, height: OVERLAY_H };
  };

  // CSS motywu nakładki (mods/othemes/*.css) — czytany raz na zmianę id motywu
  const currentThemeCss = () => {
    if (opts.theme !== themeId) {
      themeId = opts.theme;
      try { themeCss = themeId && typeof getOthemeCss === 'function' ? (getOthemeCss(themeId) || '') : ''; } catch (_) { themeCss = ''; }
    }
    return themeCss;
  };

  const pushState = () => {
    if (!win || win.isDestroyed()) return;
    // Krycie idzie do renderera (CSS opacity) — setOpacity na przezroczystym oknie
    // w Windows psuje rysowanie i okno staje się niewidoczne.
    try { win.webContents.send('overlay:state', { ...(state || { clear: true }), opacity: clampOpacity(opts.opacity), theme: opts.theme, css: currentThemeCss() }); } catch (_) {}
  };

  const shouldShow = () => IS_WINDOWS && opts.enabled && !suspended && !userHidden && (!mainActive || preview) && !!state && !!(state.title || state.artist);

  const applyVisibility = () => {
    if (!win || win.isDestroyed()) return;
    if (!shouldShow()) {
      if (win.isVisible()) { try { win.hide(); } catch (_) {} }
      return;
    }
    const b = positionBounds();
    const posKey = `${b.x},${b.y}`;
    if (posKey !== lastPosKey) {
      lastPosKey = posKey;
      try { win.setBounds(b); } catch (_) {}
    }
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {}
    if (!win.isVisible()) {
      try { win.showInactive(); } catch (_) { try { win.show(); } catch (_) {} }
    }
    pushState();
  };

  const applyCaptureProtection = () => {
    const hidden = opts.hideFromCapture !== false;
    if (hidden === lastCaptureHidden) return;
    lastCaptureHidden = hidden;
    if (!win || win.isDestroyed()) return;
    try { win.setContentProtection(hidden); } catch (_) {}
  };

  const createWindow = () => {
    if (!IS_WINDOWS) return null;
    if (win && !win.isDestroyed()) return win;
    const b = positionBounds();
    lastPosKey = `${b.x},${b.y}`;
    win = new BrowserWindow({
      ...b,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      title: 'bluetube overlay',
      webPreferences: {
        preload: preloadPath || path.join(__dirname, '..', 'preload-overlay.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    // poziom 'screen-saver' trzyma okno nad grami w oknie pełnoekranowym (borderless)
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {}
    // kliknięcia i ruch myszy przechodzą przez nakładkę do gry
    try { win.setIgnoreMouseEvents(true, { forward: true }); } catch (_) {}
    // ukrycie w nagraniach ekranu / streamach (WDA_EXCLUDEFROMCAPTURE na Windows 10 2004+) — wyłączalne w Ustawieniach
    lastCaptureHidden = opts.hideFromCapture !== false;
    try { win.setContentProtection(lastCaptureHidden); } catch (_) {}
    win.loadFile(htmlPath || path.join(__dirname, '..', 'renderer', 'overlay.html'));
    win.once('ready-to-show', () => { applyVisibility(); });
    win.webContents.on('did-finish-load', () => { pushState(); applyVisibility(); });
    win.on('closed', () => { win = null; });
    return win;
  };

  const update = (data) => {
    if (!data || typeof data !== 'object') return;
    const prevEnabled = opts.enabled;
    if (data.opts && typeof data.opts === 'object') {
      const o = data.opts;
      opts = {
        enabled: !!o.enabled,
        opacity: Number.isFinite(Number(o.opacity)) ? Math.min(100, Math.max(25, Number(o.opacity))) : opts.opacity,
        position: POSITIONS.includes(o.position) ? o.position : opts.position,
        theme: typeof o.theme === 'string' ? o.theme : opts.theme,
        hideFromCapture: o.hideFromCapture !== false,
      };
    }
    if (!prevEnabled && opts.enabled) userHidden = false;
    if (data.clear) state = null;
    else {
      state = {
        title: String(data.title || ''),
        artist: String(data.artist || ''),
        art: String(data.art || ''),
        playing: !!data.playing,
        position: Number(data.position) || 0,
        duration: Number(data.duration) || 0,
      };
    }
    if (!suspended && IS_WINDOWS && opts.enabled && state && (!win || win.isDestroyed())) createWindow();
    applyCaptureProtection();
    applyVisibility();
  };

  // okno bluetube schowane do traya — zamykamy okno nakładki, żeby nie trzymało
  // osobnego procesu renderera w tle; po powrocie tworzymy je znowu z tym samym stanem
  const setSuspended = (active) => {
    const next = !!active;
    if (next === suspended) return;
    suspended = next;
    if (suspended) {
      if (win && !win.isDestroyed()) { try { win.destroy(); } catch (_) {} }
      win = null;
      return;
    }
    if (IS_WINDOWS && opts.enabled && state && (!win || win.isDestroyed())) createWindow();
    applyVisibility();
  };

  // okno bluetube na wierzchu / zminimalizowane — nakładka się chowa
  const setMainActive = (active) => {
    const next = !!active;
    if (next === mainActive) return;
    mainActive = next;
    applyVisibility();
  };

  // podglad na zywo podczas regulacji krycia w Ustawieniach — pokazuje nakladke
  // nawet gdy okno bluetube ma fokus; po zwolnieniu suwaka / zamknieciu Ustawien wraca normalne chowanie
  const setPreview = (active) => {
    const next = !!active;
    if (next === preview) return;
    preview = next;
    applyVisibility();
  };

  const unregisterShortcut = () => {
    if (shortcut && globalShortcut) {
      try { if (globalShortcut.isRegistered(shortcut)) globalShortcut.unregister(shortcut); } catch (_) {}
    }
    shortcutOk = false;
  };

  // tryb nagrywania skrotu w Ustawieniach — zdejmij globalny skrot na czas nagrywania,
  // zeby Electron/Windows nie zjadal wlasnie wciskanej kombinacji
  const setRecording = (active) => {
    if (!IS_WINDOWS || !globalShortcut) return;
    if (active) {
      unregisterShortcut();
    } else if (shortcut && !shortcutOk) {
      setShortcut(shortcut);
    }
  };

  const setShortcut = (accel) => {
    const next = String(accel ?? '').trim();
    if (next === shortcut && (!next || shortcutOk || !IS_WINDOWS)) {
      return { ok: true, supported: IS_WINDOWS, registered: shortcutOk, shortcut };
    }
    unregisterShortcut();
    shortcut = next;
    if (!next) return { ok: true, supported: IS_WINDOWS, registered: false, shortcut };
    if (!IS_WINDOWS || !globalShortcut) return { ok: true, supported: false, registered: false, shortcut };
    try {
      shortcutOk = !!globalShortcut.register(next, () => {
        userHidden = !userHidden;
        applyVisibility();
      });
    } catch (_) {
      shortcutOk = false;
    }
    return { ok: shortcutOk, supported: true, registered: shortcutOk, shortcut };
  };

  const status = () => ({
    supported: IS_WINDOWS,
    registered: shortcutOk,
    shortcut,
    visible: !!(win && !win.isDestroyed() && win.isVisible()),
  });

  const registerIpc = (ipcMain) => {
    if (ipcRegistered || !ipcMain) return;
    ipcRegistered = true;
    ipcMain.on('overlay:state', (_e, data) => update(data));
    ipcMain.on('overlay:set-preview', (_e, on) => setPreview(on));
    ipcMain.on('overlay:set-recording', (_e, on) => setRecording(on));
    ipcMain.handle('overlay:set-shortcut', (_e, accel) => setShortcut(accel));
    ipcMain.handle('overlay:get-status', () => status());
  };

  const cleanup = () => {
    unregisterShortcut();
    if (win && !win.isDestroyed()) {
      try { win.destroy(); } catch (_) {}
    }
    win = null;
  };

  // pierwsza rejestracja skrótu ze skonfigurowaną wartością domyślną dopiero gdy renderer poda ustawienie
  void app;
  void DEFAULT_SHORTCUT;

  return { registerIpc, update, setShortcut, setMainActive, setSuspended, setPreview, setRecording, status, cleanup };
};

module.exports.IS_WINDOWS = IS_WINDOWS;
module.exports.DEFAULT_SHORTCUT = DEFAULT_SHORTCUT;
module.exports.OVERLAY_W = OVERLAY_W;
module.exports.OVERLAY_H = OVERLAY_H;
