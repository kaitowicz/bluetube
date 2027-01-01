'use strict';
/* bluetube music — proces główny Electrona.
 * Cienki punkt startowy: okna, tray, IPC okna i spinanie modułów z ./main/.
 */

const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain, session, net, shell, dialog, screen, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const { YTMusic, extractVisitorData } = require('yt-music-node');
const discord = require('./discord');

const createModCatalog = require('./main/mod-catalog');
const createNpServer = require('./main/np-server');
const createYtAuth = require('./main/yt-auth');
const createYtMedia = require('./main/yt-media');
const createYtLibrary = require('./main/yt-library');
const createSpotifyImport = require('./main/spotify-import');
const createLastfm = require('./main/lastfm');
const createListenbrainz = require('./main/listenbrainz');
const createOverlay = require('./main/overlay');
const { toPlainNotes } = require('./main/update-notes');

const execFileAsync = promisify(execFile);

// --expose-gc daje rendererowi window.gc() — po schowaniu do traya zwalniamy
// nieużywane obiekty, zamiast czekać na rzadkie pełne GC.
app.commandLine.appendSwitch('js-flags', '--expose-gc');

const T0 = Date.now();
const lap = (label) => console.log(`[boot] ${label}: ${Date.now() - T0}ms`);
lap('main-loaded');

let mainWindow;
let miniWindow;
let tray = null;
let isQuitting = false;
let miniState = null;

const getMainWindow = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
const sendToMain = (channel, ...args) => getMainWindow()?.webContents.send(channel, ...args);

/* ---------- ui.json (stan okna, mini playera) ---------- */
const uiFile = () => path.join(app.getPath('userData'), 'ui.json');
const loadUi = () => {
  try { return JSON.parse(fs.readFileSync(uiFile(), 'utf8')) || {}; } catch (_) { return {}; }
};
const saveUi = (patch) => {
  try { fs.writeFileSync(uiFile(), JSON.stringify({ ...loadUi(), ...patch })); } catch (_) {}
};

const showMainWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
};

// Okno schowane do traya: włączamy throttling rAF/timerów i renderer może
// zwolnić pamięć (cache, DOM, nieaktywny bufor audio). Po pokazaniu wracamy
// do trybu bez throttlingu, żeby nic nie przycinało odtwarzania i UI.
const setMainWindowHidden = (hidden) => {
  const win = getMainWindow();
  if (!win) return;
  try { win.webContents.setBackgroundThrottling(hidden); } catch (_) {}
  try { win.webContents.send('win:visibility', !hidden); } catch (_) {}
};

const createTray = () => {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromPath(path.join(__dirname, 'icon.ico')) : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('bluetube music');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Otwórz bluetube music', click: showMainWindow },
    { type: 'separator' },
    { label: 'Zakończ', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', showMainWindow);
};

/* ---------- moduły domenowe ---------- */
const modCatalog = createModCatalog({
  getUserDataDir: () => app.getPath('userData'),
  net,
  shell,
  dialog,
  execFileAsync,
  getMainWindow,
  sendToMain,
});

const auth = createYtAuth({
  app,
  net,
  session,
  shell,
  BrowserWindow,
  YTMusic,
  extractVisitorData,
  getMainWindow,
  sendToMain,
});

const media = createYtMedia({
  app,
  net,
  shell,
  dialog,
  getMainWindow,
  getAuthFilePath: () => auth.authFile,
  getClient: auth.client,
  loginUserAgent: auth.loginUserAgent,
});

const library = createYtLibrary({
  app,
  dialog,
  getMainWindow,
  getClient: auth.client,
});

const spotifyImport = createSpotifyImport({
  getClient: auth.client,
  getMainWindow,
  sendToMain,
});

const np = createNpServer({
  rendererDir: path.join(__dirname, 'renderer'),
  getWThemesCss: modCatalog.wthemesCss,
});

const lastfm = createLastfm({ app, net, shell, getMainWindow, sendToMain });
const listenbrainz = createListenbrainz({ app, net, version: app.getVersion() });

const overlay = createOverlay({
  app,
  BrowserWindow,
  screen,
  globalShortcut,
  getMainWindow,
  getOthemeCss: (id) => modCatalog.modCss('otheme', id),
});

/* ---------- przyciski podglądu na pasku zadań (Windows, setThumbarButtons) ---------- */
const IS_WINDOWS = process.platform === 'win32';
const THUMBAR_ICON_DIR = path.join(__dirname, 'assets', 'thumbar');
const DEFAULT_THUMBAR_LABELS = {
  prev: 'Poprzedni utwór',
  play: 'Odtwarzaj',
  pause: 'Pauza',
  next: 'Następny utwór',
  quit: 'Zamknij bluetube',
};
let thumbarState = { hasTrack: false, playing: false, labels: { ...DEFAULT_THUMBAR_LABELS } };

const thumbarIcon = (name) => {
  const img = nativeImage.createFromPath(path.join(THUMBAR_ICON_DIR, `${name}.png`));
  return img.isEmpty() ? img : img.resize({ width: 16, height: 16, quality: 'best' });
};

const buildThumbarButtons = () => {
  const { hasTrack, playing, labels } = thumbarState;
  return [
    {
      tooltip: labels.quit,
      icon: thumbarIcon('power'),
      click: () => { isQuitting = true; app.quit(); },
    },
    {
      tooltip: labels.prev,
      icon: thumbarIcon('prev'),
      enabled: hasTrack,
      click: () => sendToMain('win:thumbar-command', 'prev'),
    },
    {
      tooltip: playing ? labels.pause : labels.play,
      icon: thumbarIcon(playing ? 'pause' : 'play'),
      click: () => sendToMain('win:thumbar-command', 'playpause'),
    },
    {
      tooltip: labels.next,
      icon: thumbarIcon('next'),
      enabled: hasTrack,
      click: () => sendToMain('win:thumbar-command', 'next'),
    },
  ];
};

const applyThumbar = () => {
  if (!IS_WINDOWS) return;
  const win = getMainWindow();
  if (!win) return;
  try { win.setThumbarButtons(buildThumbarButtons()); } catch (_) {}
};

/* ---------- okno główne ---------- */
const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 650,
    icon: path.join(__dirname, 'icon.ico'),
    backgroundColor: '#071b3c',
    frame: false,
    thickFrame: true,
    alwaysOnTop: !!loadUi().alwaysOnTop,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  applyThumbar();
  // Renderer ma w preload całe API aplikacji. Obca strona otwarta w tym oknie
  // dostałaby to samo API, więc blokujemy nawigację poza pliki aplikacji i window.open.
  const appRoot = path.join(__dirname, 'renderer') + path.sep;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (/^https?:$/.test(u.protocol)) shell.openExternal(url);
    } catch (_) {}
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    const local = target.startsWith(pathToFileURL(appRoot).href);
    if (!local) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.on('did-finish-load', () => lap('did-finish-load'));
  mainWindow.once('ready-to-show', () => lap('ready-to-show'));
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
    }
  });
  // nakładka w grach chowa się, gdy okno bluetube jest aktywne na wierzchu albo zminimalizowane
  const syncOverlayFocus = () => {
    overlay.setMainActive(!!mainWindow && !mainWindow.isDestroyed() && (mainWindow.isFocused() || mainWindow.isMinimized()));
  };
  mainWindow.on('focus', syncOverlayFocus);
  mainWindow.on('blur', syncOverlayFocus);
  mainWindow.on('minimize', syncOverlayFocus);
  mainWindow.on('restore', syncOverlayFocus);
  mainWindow.on('hide', () => {
    overlay.setMainActive(false);
    overlay.setSuspended?.(true);
    setMainWindowHidden(true);
  });
  mainWindow.on('show', () => {
    syncOverlayFocus();
    overlay.setSuspended?.(false);
    setMainWindowHidden(false);
  });
  mainWindow.on('maximize', () => sendToMain('win:max-state', true));
  mainWindow.on('unmaximize', () => sendToMain('win:max-state', false));
  // X w titlebarze = schowaj do traya (apka gra dalej w tle);
  // prawdziwe zamknięcie tylko przez tray menu / power button / app.quit()
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    closeMiniWindow();
  });
};

/* ---------- IPC okna ---------- */
ipcMain.handle('win:app-version', () => app.getVersion());
ipcMain.handle('win:minimize', () => getMainWindow()?.minimize());
ipcMain.handle('win:toggle-maximize', () => {
  const win = getMainWindow();
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.handle('win:close', () => getMainWindow()?.close());
ipcMain.handle('win:set-always-on-top', (_e, on) => {
  const enabled = !!on;
  saveUi({ alwaysOnTop: enabled });
  getMainWindow()?.setAlwaysOnTop(enabled, 'floating');
  return enabled;
});
ipcMain.handle('win:get-always-on-top', () => !!loadUi().alwaysOnTop);
ipcMain.handle('win:quit', () => { isQuitting = true; app.quit(); return true; });
ipcMain.on('win:thumbar-state', (_e, state) => {
  const labels = state?.labels && typeof state.labels === 'object' ? state.labels : {};
  thumbarState = {
    hasTrack: !!state?.hasTrack,
    playing: !!state?.playing,
    labels: {
      prev: String(labels.prev || DEFAULT_THUMBAR_LABELS.prev),
      play: String(labels.play || DEFAULT_THUMBAR_LABELS.play),
      pause: String(labels.pause || DEFAULT_THUMBAR_LABELS.pause),
      next: String(labels.next || DEFAULT_THUMBAR_LABELS.next),
      quit: String(labels.quit || DEFAULT_THUMBAR_LABELS.quit),
    },
  };
  applyThumbar();
});

/* ---------- mini player ---------- */
const MINI_W = 368;
const MINI_H = 136;

const closeMiniWindow = () => {
  if (miniWindow && !miniWindow.isDestroyed()) miniWindow.close();
};

const miniOpacity = (pct) => Math.min(1, Math.max(0.35, Number(pct) / 100));
const applyMiniOpts = (opts) => {
  if (!opts || !miniWindow || miniWindow.isDestroyed()) return;
  if (typeof opts.alwaysOnTop === 'boolean') miniWindow.setAlwaysOnTop(opts.alwaysOnTop, 'floating');
  if (Number.isFinite(Number(opts.opacity))) miniWindow.setOpacity(miniOpacity(opts.opacity));
};
const persistMiniOpts = (opts) => {
  if (!opts || typeof opts !== 'object') return;
  if (JSON.stringify(loadUi().miniOpts) === JSON.stringify(opts)) return;
  saveUi({ miniOpts: opts });
};

const createMiniWindow = () => {
  if (miniWindow && !miniWindow.isDestroyed()) return miniWindow;
  const { workArea } = screen.getPrimaryDisplay();
  const saved = loadUi().miniBounds;
  const x = Number.isFinite(saved?.x) ? saved.x : workArea.x + workArea.width - MINI_W - 24;
  const y = Number.isFinite(saved?.y) ? saved.y : workArea.y + workArea.height - MINI_H - 24;
  miniWindow = new BrowserWindow({
    width: MINI_W,
    height: MINI_H,
    x,
    y,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    show: false,
    title: 'bluetube mini',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload-mini.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  // 'floating' trzyma okienko nad zwykłymi oknami (ale nie nad fullscreenem)
  applyMiniOpts(loadUi().miniOpts || { alwaysOnTop: true, opacity: 100 });
  miniWindow.loadFile(path.join(__dirname, 'renderer', 'mini.html'));
  miniWindow.once('ready-to-show', () => {
    if (!miniWindow || miniWindow.isDestroyed()) return;
    miniWindow.showInactive();
    if (miniState) miniWindow.webContents.send('mini:state', miniState);
  });
  miniWindow.on('moved', () => {
    if (!miniWindow || miniWindow.isDestroyed()) return;
    const b = miniWindow.getBounds();
    saveUi({ miniBounds: { x: b.x, y: b.y } });
  });
  miniWindow.on('closed', () => {
    miniWindow = null;
    sendToMain('mini:open-state', false);
  });
  sendToMain('mini:open-state', true);
  return miniWindow;
};

ipcMain.handle('mini:toggle', () => {
  if (miniWindow && !miniWindow.isDestroyed()) { closeMiniWindow(); return false; }
  createMiniWindow();
  return true;
});
ipcMain.handle('mini:close', () => { closeMiniWindow(); return false; });
ipcMain.handle('mini:is-open', () => !!(miniWindow && !miniWindow.isDestroyed()));
ipcMain.on('mini:state', (_e, state) => {
  miniState = state;
  applyMiniOpts(state?.opts);
  persistMiniOpts(state?.opts);
  if (miniWindow && !miniWindow.isDestroyed()) miniWindow.webContents.send('mini:state', state);
});
ipcMain.on('mini:command', (_e, cmd) => {
  if (cmd === 'close') { closeMiniWindow(); return; }
  if (cmd === 'restore') {
    const win = getMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    closeMiniWindow();
    return;
  }
  sendToMain('mini:command', cmd);
});

/* ---------- IPC modułów ---------- */
modCatalog.registerIpc(ipcMain);
auth.registerIpc(ipcMain);
library.registerIpc(ipcMain);
spotifyImport.registerIpc(ipcMain);
media.registerIpc(ipcMain);
lastfm.registerIpc(ipcMain);
listenbrainz.registerIpc(ipcMain);
overlay.registerIpc(ipcMain);

ipcMain.on('discord:presence', (_e, data) => { discord.update(data).catch(() => {}); });
ipcMain.handle('discord:get-config', () => discord.getConfig());
ipcMain.handle('discord:set-config', (_e, cfg) => discord.setConfig(cfg || {}));

ipcMain.handle('np:set-enabled', async (_e, on) => {
  if (on) await np.start();
  else np.stop();
  return true;
});
ipcMain.handle('np:get-config', () => ({ enabled: np.running, url: np.url() }));
ipcMain.handle('np:ensure', () => np.start());
ipcMain.on('np:update', (_e, data) => np.broadcast(data));

/* ---------- start aplikacji ---------- */
// jedna instancja — drugie odpalenie tylko fokusuje istniejące okno (jak Discord)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

app.whenReady().then(async () => {
  lap('whenReady');
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': auth.loginUserAgent } });
  });
  // aplikacja nie używa mikrofonu, kamery, powiadomień ani lokalizacji — odrzucamy te zgody.
  // Zostawiamy tylko zapis do schowka (przycisk „kopiuj link”).
  const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  createWindow();
  createTray();
  lap('window-created');
  discord.init();
  lastfm.init();
  listenbrainz.init();
  // client YTMusic inicjalizuje się w tle — nie blokuje otwarcia okna;
  // IPC handlery same zawołają client() gdy będą potrzebne
  auth.client().then(() => {
    lap('ytmusic-ready');
    console.log('[yt-dlp] runtime JS:', media.stats().jsRuntime || 'brak (zainstaluj Node.js 22+)');
  }).catch(() => {});

  // Auto-update: tylko w zbudowanej aplikacji — updater czyta latest.yml
  // z GitHub Releases (publish config w package.json) i porównuje z package.json version.
  if (app.isPackaged && fs.existsSync(path.join(process.resourcesPath || '', 'app-update.yml'))) {
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.autoDownload = false; // pobieranie dopiero po kliknięciu w modalu
      const sendUpdate = (state) => sendToMain('update:event', state);
      autoUpdater.on('error', () => {});
      autoUpdater.on('update-available', (info) => {
        // GitHub podaje notatki jako HTML — renderer dostaje czysty tekst
        sendUpdate({ status: 'available', version: info?.version, notes: toPlainNotes(info?.releaseNotes) });
      });
      autoUpdater.on('download-progress', (p) => sendUpdate({ status: 'downloading', percent: Math.round(p?.percent || 0) }));
      autoUpdater.on('update-not-available', () => sendUpdate({ status: 'idle' }));
      autoUpdater.on('update-downloaded', () => sendUpdate({ status: 'downloaded', version: autoUpdater.updateInfo?.version }));
      ipcMain.handle('update:download', async () => {
        sendUpdate({ status: 'downloading', percent: 0 }); // natychmiastowy feedback w UI
        try { await autoUpdater.downloadUpdate(); return true; } catch (_) { return false; }
      });
      ipcMain.handle('update:install', () => {
        try { isQuitting = true; autoUpdater.quitAndInstall(); return true; } catch (_) { return false; }
      });
      autoUpdater.checkForUpdates().catch(() => {});
    } catch (_) {}
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  // z trayem apka przeżywa zamknięcie okna — quit tylko przy isQuitting
  // (tray menu / power button / autoUpdater.quitAndInstall)
  if (process.platform !== 'darwin' && (!tray || isQuitting)) app.quit();
});
app.on('before-quit', () => {
  discord.destroy();
  auth.cleanup();
  media.cleanup();
  lastfm.cleanup();
  listenbrainz.cleanup();
  overlay.cleanup();
  np.stop();
  tray?.destroy();
  tray = null;
});
