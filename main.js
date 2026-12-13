  const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const http = require('http');
const { promisify } = require('util');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain, session, net, shell, dialog, screen, Tray, Menu, nativeImage } = require('electron');
const { YTMusic, extractVisitorData } = require('yt-music-node');
const discord = require('./discord');

const execFileAsync = promisify(execFile);

const T0 = Date.now();
const lap = (label) => console.log(`[boot] ${label}: ${Date.now() - T0}ms`);
lap('main-loaded');

let mainWindow;
let miniWindow;
let tray = null;
let isQuitting = false;

const showMainWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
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
let miniState = null;
let ytmusic;
// Widget Now Playing — lokalny serwer HTTP + SSE dla OBS Browser Source
let npServer = null;
let npPort = 0;
let lastNpData = null;
const npClients = new Set();
let currentAccount = null;
let loginWindow = null;
let loginCookieHandler = null;
let loginBusy = false;
let loginSession = null;
let loginPollTimer = null;
const LOGIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
// osobna sesja w pamięci dla okna logowania — zawsze czyste logowanie Google,
// bez zapamiętanych kont i innych danych logowania
const getLoginSession = () => {
  if (!loginSession) {
    loginSession = session.fromPartition('login');
    loginSession.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': LOGIN_UA } });
    });
  }
  return loginSession;
};
const authFile = path.join(app.getPath('userData'), 'account.json');
const uiFile = path.join(app.getPath('userData'), 'ui.json');
const loadUi = () => {
  try { return JSON.parse(fs.readFileSync(uiFile, 'utf8')) || {}; } catch (_) { return {}; }
};
const saveUi = (patch) => {
  try { fs.writeFileSync(uiFile, JSON.stringify({ ...loadUi(), ...patch })); } catch (_) {}
};
// visitorData cache'ujemy na dysku (ważny ~24h) — inaczej każdy start apki
// czekałby na fetch music.youtube.com zanim YTMusic zacznie działać
const visitorFile = path.join(app.getPath('userData'), 'visitor.json');
const VISITOR_TTL_MS = 24 * 60 * 60 * 1000;
const readCachedVisitor = () => {
  try {
    const j = JSON.parse(fs.readFileSync(visitorFile, 'utf8'));
    if (j?.data && Number(j.at) > 0) return j;
  } catch (_) {}
  return null;
};
let visitorDataPromise;
const fetchVisitorData = () => {
  visitorDataPromise ||= net.fetch('https://music.youtube.com', { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36' } })
    .then(async (res) => {
      const html = await res.text();
      const vd = extractVisitorData(html) || html.match(/["']VISITOR_DATA["']\s*:\s*["']([^"']+)["']/)?.[1] || 'test';
      try { fs.writeFileSync(visitorFile, JSON.stringify({ data: vd, at: Date.now() })); } catch (_) {}
      return vd;
    })
    .catch(() => 'test')
    .finally(() => { visitorDataPromise = null; });
  return visitorDataPromise;
};
const getVisitorData = () => {
  const cached = readCachedVisitor();
  if (cached) {
    // nieświeży cache: zwracamy go od razu, a świeży vd dobierzemy przy następnym starcie
    if (Date.now() - cached.at >= VISITOR_TTL_MS) fetchVisitorData().catch(() => {});
    return Promise.resolve(cached.data);
  }
  return fetchVisitorData();
};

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
  mainWindow.on('maximize', () => mainWindow.webContents.send('win:max-state', true));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('win:max-state', false));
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

const NP_PORT = 47821;
const npMime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const npHandler = (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  // Serwer słucha na 127.0.0.1, więc widzi go też przeglądarka — obca strona mogłaby
  // odczytać stan odtwarzania przez EventSource. Żądania z obcym Origin odrzucamy.
  const origin = req.headers.origin;
  if (origin) {
    let sameOrigin = false;
    try { sameOrigin = new URL(origin).host === `127.0.0.1:${npPort}`; } catch (_) {}
    if (!sameOrigin) { res.writeHead(403); res.end(); return; }
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
    res.write('retry: 1000\n\n');
    npClients.add(res);
    req.on('close', () => npClients.delete(res));
    if (lastNpData) res.write(`data: ${JSON.stringify(lastNpData)}\n\n`);
    return;
  }
  // scalone arkusze motywów widgetu (mods/wthemes/*.css) — wbudowane + userData
  if (url.pathname === '/wthemes.css') {
    const css = scanMods().filter((m) => m.kind === 'wtheme')
      .map((m) => { try { return `\n/* ${m.id} */\n${fs.readFileSync(m.path, 'utf8')}\n`; } catch (_) { return ''; } })
      .join('');
    res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(css);
    return;
  }
  let rel;
  try {
    rel = url.pathname === '/' ? 'nowplaying.html' : decodeURIComponent(url.pathname.slice(1));
  } catch (_) {
    res.writeHead(400); res.end(); return;
  }
  const rootDir = path.join(__dirname, 'renderer');
  const fp = path.normalize(path.join(rootDir, rel));
  if (!fp.startsWith(rootDir + path.sep) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { 'Content-Type': npMime[path.extname(fp)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(fp).pipe(res);
};
const npUrl = () => (npServer ? `http://127.0.0.1:${npPort}/` : '');
const npBroadcast = (data) => {
  lastNpData = data;
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of npClients) { try { res.write(payload); } catch (_) { npClients.delete(res); } }
};
const startNpServer = () => new Promise((resolve) => {
  if (npServer) return resolve(npUrl());
  const listen = (port) => {
    const srv = http.createServer(npHandler);
    srv.once('error', () => {
      if (port === NP_PORT) listen(0);
      else resolve('');
    });
    srv.listen(port, '127.0.0.1', () => {
      npServer = srv;
      npPort = srv.address().port;
      resolve(npUrl());
    });
  };
  listen(NP_PORT);
});
const stopNpServer = () => {
  for (const res of npClients) { try { res.end(); } catch (_) {} }
  npClients.clear();
  npServer?.close();
  npServer = null;
  npPort = 0;
};

ipcMain.handle('win:minimize', () => mainWindow?.minimize());
ipcMain.handle('win:toggle-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('win:close', () => mainWindow?.close());
ipcMain.handle('win:set-always-on-top', (_e, on) => {
  const enabled = !!on;
  saveUi({ alwaysOnTop: enabled });
  mainWindow?.setAlwaysOnTop(enabled, 'floating');
  return enabled;
});
ipcMain.handle('win:get-always-on-top', () => !!loadUi().alwaysOnTop);

/* ---------- Mini player (osobne okno zawsze na wierzchu) ---------- */
const MINI_W = 368;
const MINI_H = 136;

const sendToMain = (channel, ...args) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
};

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
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    closeMiniWindow();
    return;
  }
  sendToMain('mini:command', cmd);
});

/* ---------- Mody: motywy tła (bthemes/*.json), motywy UI (themes/*.json), animacje (anims/*.js), wizualizery (vizs/*.js), motywy widgetu (wthemes/*.css) ----------
 * Dwa źródła: wbudowane mods/ przy main.js (shipped) i userData/mods (instalowane
 * z zipów). UserData ma pierwszeństwo przy kolizji id.
 * Legacy: themes/*.json z blobs/dust/stars/viz = btheme, cthemes/*.json = theme. */
const userModsDir = path.join(app.getPath('userData'), 'mods');
const builtinModsDir = path.join(__dirname, 'mods');
const MOD_DIRS = [
  { root: builtinModsDir, priority: 0 },
  { root: userModsDir, priority: 1 },
];

const isBgThemeJson = (j) => !!j && typeof j === 'object' && !!(j.blobs || j.dust || j.stars || j.viz);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const isColorThemeJson = (j) => !!j && typeof j === 'object' && (
  (isObj(j.colors) && Object.keys(j.colors).length > 0)
  || (isObj(j.vars) && Object.keys(j.vars).length > 0)
  || HEX_COLOR_RE.test(j.accent || '')
  || HEX_COLOR_RE.test(j.primary || '')
  || HEX_COLOR_RE.test(j.main || '')
);
const jsonThemeKind = (j) => (isBgThemeJson(j) ? 'btheme' : isColorThemeJson(j) ? 'theme' : null);

const scanMods = () => {
  const found = new Map(); // "kind:id" -> entry (późniejszy root nadpisuje)
  for (const { root, priority } of MOD_DIRS) {
    // kolejność ma znaczenie: legacy cthemes/themes ustępują nowym themes/bthemes
    for (const [dir, kind] of [['cthemes', 'theme'], ['themes', 'theme'], ['bthemes', 'btheme'], ['anims', 'anim'], ['vizs', 'viz'], ['wthemes', 'wtheme'], ['qthemes', 'qtheme'], ['pthemes', 'ptheme'], ['langs', 'lang']]) {
      const abs = path.join(root, dir);
      let files = [];
      try { files = fs.readdirSync(abs); } catch (_) { continue; }
      const wantExt = { theme: '.json', btheme: '.json', anim: '.js', viz: '.js', wtheme: '.css', qtheme: '.css', ptheme: '.css', lang: '.json' }[kind];
      for (const f of files) {
        const ext = path.extname(f).toLowerCase();
        if (ext !== wantExt) continue;
        const id = path.basename(f, ext);
        if (!/^[\w-]+$/.test(id)) continue;
        const filePath = path.join(abs, f);
        let parsed = null;
        if (kind === 'theme' || kind === 'btheme' || kind === 'lang') {
          try { parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (_) {}
        }
        let actualKind = kind;
        if (dir === 'cthemes' || dir === 'themes' || dir === 'bthemes') {
          actualKind = jsonThemeKind(parsed) || kind;
        }
        let name = parsed?.name || id;
        if (!parsed && (kind === 'wtheme' || kind === 'qtheme' || kind === 'ptheme')) {
          // nazwa z opcjonalnego markera /* name: ... */ na początku pliku
          try {
            name = fs.readFileSync(filePath, 'utf8').slice(0, 400).match(/\/\*\s*name\s*:\s*([^*]+?)\s*\*\//)?.[1]?.trim() || id;
          } catch (_) {}
        }
        found.set(`${actualKind}:${id}`, { kind: actualKind, id, name, path: filePath, priority });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
};

ipcMain.handle('mods:list', () => scanMods());

ipcMain.handle('mods:read', (_e, filePath) => {
  const resolved = path.resolve(String(filePath || ''));
  const ok = MOD_DIRS.some(({ root }) => resolved.startsWith(path.resolve(root) + path.sep));
  if (!ok || !fs.existsSync(resolved)) return null;
  try { return fs.readFileSync(resolved, 'utf8'); } catch (_) { return null; }
});

// wpisy zip/tar nie mogą uciec poza katalog docelowy (zip-slip)
const isUnsafeArchiveEntry = (name) => {
  const n = String(name || '').replace(/\\/g, '/');
  return !n || n.startsWith('/') || /^[a-zA-Z]:/.test(n) || n.split('/').includes('..');
};

const assertExtractedInside = (dir) => {
  const root = path.resolve(dir);
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) throw new Error(`niebezpieczny link w paczce: ${e.name}`);
      if (e.isDirectory()) walk(p);
      else {
        const real = fs.realpathSync(p);
        if (!real.startsWith(root + path.sep) && real !== root) throw new Error(`plik poza katalogiem: ${e.name}`);
      }
    }
  };
  walk(root);
};

const unzipTo = async (zipPath, destDir) => {
  fs.mkdirSync(destDir, { recursive: true });
  // najpierw listing — odrzucamy archiwa z ../, ścieżkami absolutnymi i literami dysków
  try {
    const { stdout } = await execFileAsync('tar', ['-tf', zipPath], { maxBuffer: 8 * 1024 * 1024 });
    const bad = stdout.split(/\r?\n/).filter(Boolean).find(isUnsafeArchiveEntry);
    if (bad) throw new Error(`niebezpieczna ścieżka w paczce: ${bad}`);
    await execFileAsync('tar', ['-xf', zipPath, '-C', destDir]);
    assertExtractedInside(destDir);
    return;
  } catch (err) {
    if (/niebezpieczna|poza katalogiem/.test(err.message)) throw err;
  }
  // fallback: PowerShell Expand-Archive (starsze systemy bez bsdtar)
  await execFileAsync('powershell', [
    '-NoProfile', '-Command',
    `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
  ]);
  assertExtractedInside(destDir);
};

const collectModFiles = (dir, out = { bthemes: [], themes: [], anims: [], vizs: [], wthemes: [], qthemes: [], pthemes: [], cthemes: [], langs: [] }) => {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectModFiles(p, out);
    else if (e.isFile() && /(^|[\\/])bthemes[\\/][^\\/]+\.json$/i.test(p)) out.bthemes.push(p);
    else if (e.isFile() && /(^|[\\/])themes[\\/][^\\/]+\.json$/i.test(p)) out.themes.push(p);
    else if (e.isFile() && /(^|[\\/])anims[\\/][^\\/]+\.js$/i.test(p)) out.anims.push(p);
    else if (e.isFile() && /(^|[\\/])vizs[\\/][^\\/]+\.js$/i.test(p)) out.vizs.push(p);
    else if (e.isFile() && /(^|[\\/])wthemes[\\/][^\\/]+\.css$/i.test(p)) out.wthemes.push(p);
    else if (e.isFile() && /(^|[\\/])qthemes[\\/][^\\/]+\.css$/i.test(p)) out.qthemes.push(p);
    else if (e.isFile() && /(^|[\\/])pthemes[\\/][^\\/]+\.css$/i.test(p)) out.pthemes.push(p);
    else if (e.isFile() && /(^|[\\/])cthemes[\\/][^\\/]+\.json$/i.test(p)) out.cthemes.push(p);
    else if (e.isFile() && /(^|[\\/])langs[\\/][^\\/]+\.json$/i.test(p)) out.langs.push(p);
  }
  return out;
};

const importModZip = async (zipPath) => {
  const result = { ok: true, bthemes: 0, themes: 0, anims: 0, vizs: 0, wthemes: 0, qthemes: 0, pthemes: 0, langs: 0, errors: [] };
  const tmp = path.join(os.tmpdir(), `bluetube-mods-${Date.now()}`);
  try {
    await unzipTo(zipPath, tmp);
    const files = collectModFiles(tmp);
    // manifest.toml — opcjonalne metadane paczki (name/version)
    try {
      const toml = fs.readFileSync(path.join(tmp, 'manifest.toml'), 'utf8');
      result.pack = {
        name: toml.match(/^name\s*=\s*"([^"]+)"/m)?.[1] || null,
        version: toml.match(/^version\s*=\s*"([^"]+)"/m)?.[1] || null,
      };
    } catch (_) {}
    const installThemeJson = (src) => {
      const destName = path.basename(src);
      try {
        const j = JSON.parse(fs.readFileSync(src, 'utf8'));
        const kind = jsonThemeKind(j);
        if (!kind) throw new Error('nie rozpoznano palety (btheme/theme)');
        const dirName = kind === 'btheme' ? 'bthemes' : 'themes';
        const destDir = path.join(userModsDir, dirName);
        fs.mkdirSync(destDir, { recursive: true });
        fs.copyFileSync(src, path.join(destDir, destName));
        result[dirName]++;
      } catch (err) {
        result.errors.push(`${destName}: ${err.message}`);
      }
    };
    const install = (kind, dirName, list) => {
      const destDir = path.join(userModsDir, dirName);
      fs.mkdirSync(destDir, { recursive: true });
      for (const src of list) {
        const dest = path.join(destDir, path.basename(src));
        try {
          const srcText = fs.readFileSync(src, 'utf8');
          if (kind === 'anim' && !srcText.includes('drawMod_')) throw new Error('brak drawMod_');
          else if (kind === 'viz' && !srcText.includes('drawViz_')) throw new Error('brak drawViz_');
          else if (kind === 'wtheme' && !srcText.includes('data-theme')) throw new Error('brak data-theme');
          else if ((kind === 'qtheme' || kind === 'ptheme') && !srcText.includes('{')) throw new Error('brak reguł CSS');
          else if (kind === 'lang') {
            const j = JSON.parse(srcText);
            if (!j || typeof j.strings !== 'object' || !j.strings) throw new Error('brak obiektu strings');
          }
          fs.copyFileSync(src, dest);
          result[dirName]++;
        } catch (err) {
          result.errors.push(`${path.basename(src)}: ${err.message}`);
        }
      }
    };
    // legacy themes/cthemes normalizujemy do bthemes/themes po treści JSON
    [...files.cthemes, ...files.themes, ...files.bthemes].forEach(installThemeJson);
    install('anim', 'anims', files.anims);
    install('viz', 'vizs', files.vizs);
    install('wtheme', 'wthemes', files.wthemes);
    install('qtheme', 'qthemes', files.qthemes);
    install('ptheme', 'pthemes', files.pthemes);
    install('lang', 'langs', files.langs);
    if (!result.bthemes && !result.themes && !result.anims && !result.vizs && !result.wthemes && !result.qthemes && !result.pthemes && !result.langs) result.ok = false;
  } catch (err) {
    result.ok = false;
    result.errors.push(err.message || String(err));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (result.ok) sendToMain('mods:changed');
  return result;
};

ipcMain.handle('mods:import', async () => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Importuj paczke modów (.zip)',
    filters: [{ name: 'Zip', extensions: ['zip'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths.length) return { ok: false, canceled: true };
  return importModZip(filePaths[0]);
});

/* ---------- Modhub: manifest + pobieranie paczek z URL ---------- */

const MODHUB_MANIFEST_URLS = [
  'https://raw.githubusercontent.com/kaitowicz/bluetube-mods/main/manifest.json',
  'https://raw.githubusercontent.com/kaitowicz/bluetube/main/modhub/manifest.json',
];

ipcMain.handle('mods:hub', async () => {
  let lastErr = '';
  for (const url of MODHUB_MANIFEST_URLS) {
    try {
      const res = await net.fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const j = await res.json();
      return { ok: true, version: Number(j?.version) || 1, mods: Array.isArray(j?.mods) ? j.mods : [] };
    } catch (err) {
      lastErr = String(err?.message || err);
    }
  }
  return { ok: false, error: lastErr || 'network error' };
});

// hosty z których wolno instalować paczki modów (ModHub = GitHub); blokujemy
// też adresy IP z prywatnych sieci, żeby renderer nie mógł skanować LAN-u
const MOD_URL_ALLOWED_HOSTS = [
  'github.com', 'www.github.com', 'raw.githubusercontent.com',
  'objects.githubusercontent.com', 'githubusercontent.com', 'www.githubusercontent.com',
  'kaitowicz.github.io',
];
const isPrivateIp = (host) => {
  const h = host.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0;
  }
  return h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd');
};
const isAllowedHost = (rawHost) => {
  const host = String(rawHost || '').toLowerCase();
  if (!host || isPrivateIp(host)) return false;
  return MOD_URL_ALLOWED_HOSTS.some((d) => host === d || host.endsWith('.' + d));
};
const isAllowedModUrl = (u) => isAllowedHost(u.hostname);

ipcMain.handle('mods:import-url', async (_e, url) => {
  let u;
  try { u = new URL(String(url || '')); } catch (_) { return { ok: false, error: 'nieprawidłowy URL' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, error: 'dozwolone tylko http(s)' };
  if (!isAllowedModUrl(u)) return { ok: false, error: 'host spoza allowlisty (dozwolone: GitHub)' };
  const tmpZip = path.join(os.tmpdir(), `bluetube-mod-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
  const sendPct = (pct) => { try { mainWindow?.webContents.send('mods:dl-progress', { url: u.href, pct }); } catch (_) {} };
  try {
    const res = await net.fetch(u.href, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    // fetch idzie za przekierowaniami — sprawdzamy też host, na którym wylądowaliśmy
    try {
      const finalUrl = new URL(res.url || u.href);
      if (!/^https?:$/.test(finalUrl.protocol) || !isAllowedHost(finalUrl.hostname)) {
        return { ok: false, error: 'przekierowanie na niedozwolony host' };
      }
    } catch (_) { return { ok: false, error: 'nieprawidłowy URL' }; }
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body?.getReader?.();
    if (reader) {
      const ws = fs.createWriteStream(tmpZip);
      let got = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += value?.byteLength || 0;
          ws.write(Buffer.from(value));
          if (total) sendPct(Math.min(99, Math.round((got / total) * 100)));
        }
      } finally { ws.end(); }
      await new Promise((ok, bad) => { ws.once('finish', ok); ws.once('error', bad); });
    } else {
      fs.writeFileSync(tmpZip, Buffer.from(await res.arrayBuffer()));
    }
    sendPct(100);
    return await importModZip(tmpZip);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    fs.rmSync(tmpZip, { force: true });
  }
});

// usuwanie tylko z userData/mods — wbudowane mods/ są nietykalne
ipcMain.handle('mods:remove', (_e, filePath) => {
  const resolved = path.resolve(String(filePath || ''));
  const root = path.resolve(userModsDir) + path.sep;
  if (!resolved.startsWith(root) || !fs.existsSync(resolved)) return false;
  try { fs.rmSync(resolved, { force: true }); sendToMain('mods:changed'); return true; }
  catch (_) { return false; }
});

ipcMain.handle('mods:open-folder', () => {
  fs.mkdirSync(userModsDir, { recursive: true });
  return shell.openPath(userModsDir);
});

let clientPromise = null;
const client = () => {
  clientPromise ||= (async () => {
    const visitorData = await getVisitorData();
    const options = { timeoutMs: 60000, retry: 2, ...(visitorData ? { visitorData } : {}) };
    try {
      if (fs.existsSync(authFile)) ytmusic = await YTMusic.fromAuthFile(authFile, options);
      else ytmusic = new YTMusic(options);
    } catch (e) {
      try { fs.unlinkSync(authFile); } catch (_) {}
      ytmusic = new YTMusic(options);
    }
    return ytmusic;
  })();
  return clientPromise;
};

const safeCall = async (fn) => {
  try { return await fn(); }
  catch (error) {
    throw new Error(error?.message || 'Nie udało się pobrać danych z YouTube Music.');
  }
};

const flatten = (items = [], result = []) => {
  for (const item of items) {
    if (item && typeof item === 'object') {
      if (!Array.isArray(item) && (item.title || item.artist)) result.push(item);
      if (Array.isArray(item.items)) flatten(item.items, result);
      if (Array.isArray(item.contents)) flatten(item.contents, result);
      if (item.thumbnail && !item.thumbnails && !result.includes(item)) result.push(item);
    }
  }
  return result;
};

const simplify = (item = {}) => ({
  id: item.videoId || item.browseId || item.playlistId || item.channelId || '',
  type: item.resultType || item.item_type || (item.videoId ? 'video' : item.playlistId ? 'playlist' : item.channelId ? 'artist' : 'item'),
  title: item.title || item.artist || 'Bez tytułu',
  artist: item.artists?.[0]?.name || item.author?.name || item.author || item.album?.name || '',
  artistId: item.artists?.[0]?.id || item.author?.id || '',
  duration: item.length || item.duration || (item.duration_seconds ? `${Math.floor(item.duration_seconds / 60)}:${String(Math.floor(item.duration_seconds) % 60).padStart(2, '0')}` : ''),
  thumbnail: item.thumbnail?.[0]?.url || item.thumbnails?.[0]?.url || '',
  thumbnails: item.thumbnails || item.thumbnail || [],
  views: item.views || '',
  videoId: item.videoId || '',
  playlistId: item.playlistId || item.browseId || '',
  channelId: item.channelId || '',
  liked: item.likeStatus === 'LIKE' || !!item.liked,
  disliked: item.likeStatus === 'DISLIKE' || !!item.disliked,
  setVideoId: item.setVideoId || '',
  owned: !!item.owned,
  privacy: item.privacy || '',
  description: item.description || '',
});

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
    callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36' } });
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
  // client YTMusic inicjalizuje się w tle — nie blokuje otwarcia okna;
  // IPC handlery same zawołają client() gdy będą potrzebne
  client().then(() => lap('ytmusic-ready')).catch(() => {});
  // Auto-update: tylko w zbudowanej aplikacji — updater czyta latest.yml
  // z GitHub Releases (publish config w package.json) i porównuje z package.json version.
  if (app.isPackaged) {
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.autoDownload = false; // pobieranie dopiero po kliknięciu w modalu
      const sendUpdate = (state) => { try { mainWindow?.webContents.send('update:event', state); } catch (_) {} };
      autoUpdater.on('error', () => {});
      autoUpdater.on('update-available', (info) => {
        const rn = info?.releaseNotes;
        const notes = Array.isArray(rn) ? rn.map((n) => n?.note || '').filter(Boolean).join('\n') : (rn || '');
        sendUpdate({ status: 'available', version: info?.version, notes: String(notes).slice(0, 2000) });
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
app.on('before-quit', () => { discord.destroy(); tray?.destroy(); tray = null; });
ipcMain.handle('win:quit', () => { isQuitting = true; app.quit(); return true; });
ipcMain.on('discord:presence', (_e, data) => { discord.update(data).catch(() => {}); });
ipcMain.handle('discord:get-config', () => discord.getConfig());
ipcMain.handle('discord:set-config', (_e, cfg) => discord.setConfig(cfg || {}));
ipcMain.handle('np:set-enabled', async (_e, on) => {
  if (on) await startNpServer();
  else stopNpServer();
  return true;
});
ipcMain.handle('np:get-config', () => ({ enabled: !!npServer, url: npUrl() }));
ipcMain.handle('np:ensure', async () => startNpServer());
ipcMain.on('np:update', (_e, data) => npBroadcast(data));

ipcMain.handle('yt:home', () => safeCall(async () => {
  const sections = await (await client()).getHome({ limit: 8 });
  return (Array.isArray(sections) ? sections : [])
    .map((s) => ({ title: s?.title || '', items: flatten([s]).filter((i) => i !== s).map(simplify).filter((i) => i.id) }))
    .filter((s) => s.items.length);
}));
const SEARCH_FILTERS = new Set(['songs', 'videos', 'albums', 'artists', 'playlists', 'community_playlists', 'featured_playlists', 'profiles', 'podcasts', 'episodes']);
ipcMain.handle('yt:search', (_e, query, options = {}) => safeCall(async () => (await client()).search(query, {
  limit: Math.min(50, Math.max(1, Number(options.limit) || 30)),
  ...(SEARCH_FILTERS.has(options.filter) ? { filter: options.filter } : {}),
}).then(flatten).then((items) => items.map(simplify))));
const trackDurationCache = new Map();
const trackDurationRequests = new Map();
ipcMain.handle('yt:duration', async (_e, videoId) => {
  const id = String(videoId || '');
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Nieprawidłowy identyfikator utworu.');
  if (trackDurationCache.has(id)) return trackDurationCache.get(id);
  if (trackDurationRequests.has(id)) return trackDurationRequests.get(id);
  const request = safeCall(async () => {
    const song = await (await client()).getSong(id);
    const duration = Number(song?.videoDetails?.lengthSeconds);
    return Number.isFinite(duration) && duration > 0 ? duration : null;
  });
  trackDurationRequests.set(id, request);
  try {
    const duration = await request;
    if (duration !== null) {
      trackDurationCache.set(id, duration);
      if (trackDurationCache.size > 500) trackDurationCache.delete(trackDurationCache.keys().next().value);
    }
    return duration;
  } finally {
    trackDurationRequests.delete(id);
  }
});
ipcMain.handle('yt:playlists', () => safeCall(async () => (await client()).getLibraryPlaylists({ limit: 30 }).then((items) => items.map(simplify))));
ipcMain.handle('yt:playlist', (_e, id) => safeCall(async () => (await client()).getPlaylist(id, { limit: 200 }).then((p) => ({ ...simplify(p), tracks: (p.tracks || []).map(simplify) }))));
ipcMain.handle('yt:album', (_e, id) => safeCall(async () => {
  const y = await client();
  const browseId = String(id).startsWith('OLAK') ? await y.getAlbumBrowseId(id) : id;
  const album = await y.getAlbum(browseId);
  return { ...simplify(album), tracks: (album.tracks || []).map(simplify) };
}));
ipcMain.handle('yt:liked', () => safeCall(async () => (await client()).getLikedSongs({ limit: 200 }).then((p) => ({ ...simplify(p), tracks: (p.tracks || []).map(simplify) }))));
ipcMain.handle('yt:up-next', (_e, videoId) => safeCall(async () => {
  const p = await (await client()).getWatchPlaylist({ videoId });
  return {
    tracks: (p.tracks || []).map(simplify),
    lyricsId: p.lyrics || null,
    relatedId: p.related || null,
  };
}));
ipcMain.handle('yt:watch-info', (_e, videoId) => safeCall(async () => {
  const p = await (await client()).getWatchPlaylist({ videoId });
  return { lyricsId: p.lyrics || null, relatedId: p.related || null };
}));
ipcMain.handle('yt:radio', (_e, videoId) => safeCall(async () => {
  const p = await (await client()).getWatchPlaylist({ videoId, radio: true });
  return {
    tracks: (p.tracks || []).map(simplify),
    radioId: p.playlistId || null,
  };
}));
ipcMain.handle('yt:artist', (_e, channelId) => safeCall(async () => {
  const y = await client();
  const sec = (s) => (s?.results || []).map(simplify);
  const thumbOf = (a) => {
    const th = a?.thumbnails || [];
    return th[th.length - 1]?.url || th[0]?.url || '';
  };
  try {
    const a = await y.getArtist(channelId);
    if (a?.name) {
      return {
        name: a.name,
        kind: 'artist',
        thumbnail: thumbOf(a),
        monthlyListeners: a.monthlyListeners || '',
        subscribers: a.subscribers || '',
        songs: (a.songs?.results || []).map(simplify),
        albums: [...sec(a.albums), ...sec(a.singles)],
        videos: sec(a.videos),
        playlists: sec(a.playlists),
        related: (a.related?.results || []).map((r) => ({ ...simplify(r), channelId: r.browseId || '' })),
      };
    }
  } catch (_) {}
  // zwykły kanał (nie artysta) — getUser zwraca sekcje: playlisty, filmy, albumy.
  // User nie ma miniaturek — awatar bierzemy z getChannel.
  let u = null;
  try { u = await y.getUser(channelId); } catch (_) {}
  let ch = null;
  try { ch = await y.getChannel(channelId); } catch (_) {}
  const chThumb = thumbOf(ch);
  if (!u) {
    if (!ch) throw new Error('channel unavailable');
    return {
      name: ch.title || 'Kanał', kind: 'channel', thumbnail: chThumb,
      monthlyListeners: '', subscribers: '', songs: [], albums: [], videos: [], playlists: [], related: [],
    };
  }
  return {
    name: u.name || ch?.title || 'Kanał',
    kind: 'channel',
    thumbnail: thumbOf(u) || chThumb,
    monthlyListeners: '',
    subscribers: '',
    songs: [],
    albums: [...sec(u.albums), ...sec(u.singles)],
    videos: sec(u.videos),
    playlists: sec(u.playlists),
    related: (u.related?.results || []).map((r) => ({ ...simplify(r), channelId: r.browseId || '' })),
  };
}));
ipcMain.handle('yt:lyrics', (_e, browseId) => safeCall(async () => {
  const y = await client();
  let l = null;
  try { l = await y.getLyrics(browseId, { timestamps: true }); }
  catch (_) { l = await y.getLyrics(browseId); }
  if (!l) return null;
  if (l.hasTimestamps) return { timed: l.lyrics };
  return { plain: l.lyrics };
}));
ipcMain.handle('yt:rate', (_e, videoId, rating) => safeCall(async () => {
  await (await client()).rateSong(videoId, rating);
  return true;
}));
ipcMain.handle('yt:track-play', (_e, videoId) => safeCall(async () => {
  const y = await client();
  const song = await y.getSong(videoId);
  if (song?.playbackTracking) await y.addHistoryItem({ playbackTracking: song.playbackTracking });
  return true;
}));
ipcMain.handle('yt:add-to-playlist', (_e, playlistId, videoIds) => safeCall(async () => {
  const res = await (await client()).addPlaylistItems(playlistId, { videoIds });
  return res?.status || 'ok';
}));
ipcMain.handle('yt:create-playlist', (_e, title) => safeCall(async () => {
  const res = await (await client()).createPlaylist(title, '', { privacyStatus: 'PRIVATE' });
  return typeof res === 'string' ? res : (res?.playlistId || res?.id || res?.browseId || '');
}));
ipcMain.handle('yt:edit-playlist', (_e, playlistId, patch = {}) => safeCall(async () => {
  const opts = {};
  if (patch.title != null) opts.title = String(patch.title).trim().slice(0, 150);
  if (patch.description != null) opts.description = String(patch.description).slice(0, 5000);
  if (['PUBLIC', 'PRIVATE', 'UNLISTED'].includes(patch.privacyStatus)) opts.privacyStatus = patch.privacyStatus;
  if (!Object.keys(opts).length) return 'STATUS_SUCCEEDED';
  const res = await (await client()).editPlaylist(playlistId, opts);
  return res?.status || res;
}));
ipcMain.handle('yt:delete-playlist', (_e, playlistId) => safeCall(async () => {
  const res = await (await client()).deletePlaylist(playlistId);
  return res?.status || res;
}));
ipcMain.handle('yt:playlist-remove', (_e, playlistId, items) => safeCall(async () => {
  const videos = (Array.isArray(items) ? items : [])
    .map((i) => ({ videoId: i?.videoId || null, setVideoId: i?.setVideoId || null }))
    .filter((v) => v.videoId && v.setVideoId);
  if (!videos.length) return 'STATUS_SUCCEEDED';
  const res = await (await client()).removePlaylistItems(playlistId, videos);
  return res?.status || res;
}));

/* ---------- Playlisty: eksport/import JSON ---------- */
const isVideoId = (v) => typeof v === 'string' && /^[\w-]{11}$/.test(v);
// videoId z linku (watch?v=, youtu.be/, /shorts/, /embed/) albo goły 11-znakowy id
const vidFromString = (s) => {
  const str = String(s || '');
  if (isVideoId(str)) return str;
  const m = str.match(/[?&]v=([\w-]{11})/)
    || str.match(/(?:youtu\.be|shorts|embed|live)\/([\w-]{11})/);
  return m ? m[1] : '';
};

ipcMain.handle('yt:export-playlist', async (_e, data, defaultName) => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const safe = String(defaultName || 'playlist').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'playlist';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Eksportuj playlistę do JSON',
    defaultPath: path.join(app.getPath('documents'), `${safe}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  return true;
});

ipcMain.handle('yt:import-playlist', async () => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Importuj playlistę z JSON',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths.length) return null;
  try {
    const j = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    // akceptujemy: {name, links:[url...]} (nasz format), {tracks|items|songs:[...]}
    // albo gołą tablicę stringów/obiektów
    const raw = Array.isArray(j) ? j : (j.links || j.tracks || j.items || j.songs || []);
    const vidOf = (t) => {
      if (typeof t === 'string') return vidFromString(t);
      if (!t || typeof t !== 'object') return '';
      return t.videoId || t.video_id || (isVideoId(t.id) ? t.id : '') || vidFromString(t.url || t.link || '');
    };
    const tracks = (Array.isArray(raw) ? raw : []).map((t) => {
      const thumbs = Array.isArray(t?.thumbnails) ? t.thumbnails : null;
      return {
        videoId: vidOf(t),
        title: typeof t === 'string' ? '' : (t?.title || t?.name || ''),
        artist: typeof t === 'string' ? '' : (t?.artist || t?.author || t?.artists?.[0]?.name || ''),
        album: typeof t === 'string' ? '' : (t?.album?.name || t?.album || ''),
        duration: typeof t === 'string' ? '' : (t?.duration || ''),
        thumbnail: typeof t === 'string' ? '' : (t?.thumbnail || thumbs?.[thumbs.length - 1]?.url || ''),
      };
    }).filter((t) => t.videoId);
    const name = (!Array.isArray(j) && (j?.name || j?.title)) || path.basename(filePaths[0], path.extname(filePaths[0]));
    return { name: String(name).slice(0, 100), tracks };
  } catch (err) {
    return { error: err.message || String(err) };
  }
});

// Bundled binaries (extraResources -> resources/bin, dev -> vendor/bin) z fallbackiem na systemowe.
const BIN_DIRS = [path.join(process.resourcesPath || '', 'bin'), path.join(__dirname, 'vendor', 'bin')];
const findBin = (name) => BIN_DIRS.map((d) => path.join(d, name)).find((p) => fs.existsSync(p)) || null;
const ytdlpExe = findBin('yt-dlp.exe');
const ffmpegBundled = findBin('ffmpeg.exe');
const ytdlpBase = () => (ytdlpExe ? { cmd: ytdlpExe, prefix: [] } : { cmd: 'python', prefix: ['-m', 'yt_dlp'] });

const ytdlpCookieArgs = () => {
  try {
    if (!fs.existsSync(authFile)) return null;
    const auth = JSON.parse(fs.readFileSync(authFile, 'utf8'));
    if (!auth?.cookie) return null;
    const cookieDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluetube-cookies-'));
    const cookieFile = path.join(cookieDir, 'cookies.txt');
    const lines = ['# Netscape HTTP Cookie File', auth.cookie.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
      const eq = part.indexOf('=');
      const name = eq === -1 ? part : part.slice(0, eq);
      const value = eq === -1 ? '' : part.slice(eq + 1);
      return `.youtube.com\tTRUE\t/\tTRUE\t0\t${name}\t${value}`;
    }).join('\n')];
    fs.writeFileSync(cookieFile, lines.join('\n'));
    return { cookieDir, args: ['--cookies', cookieFile, '--user-agent', auth['user-agent'] || LOGIN_UA] };
  } catch (_) {
    return null;
  }
};

const removeCookieDir = (cookieDir) => {
  if (!cookieDir) return;
  try { fs.rmSync(cookieDir, { recursive: true, force: true }); } catch (_) {}
};

const getFfmpegExe = async () => {
  if (ffmpegBundled) return ffmpegBundled;
  try {
    const { stdout } = await execFileAsync('python', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { timeout: 15000 });
    const exe = stdout.trim();
    if (exe && fs.existsSync(exe)) return exe;
  } catch (_) {}
  return null;
};

const runYtDlp = (args, videoId, extraArgs = []) => new Promise((resolve, reject) => {
  const { cmd, prefix } = ytdlpBase();
  const cookieAuth = ytdlpCookieArgs();
  const proc = spawn(cmd, [...prefix, ...extraArgs, ...args, ...(cookieAuth?.args || [])], { windowsHide: true });
  let errBuf = '';
  const onData = (d) => {
    const s = d.toString();
    const m = s.match(/\[download\]\s+([\d.]+)%/);
    if (m) mainWindow?.webContents.send('yt:dl-progress', { videoId, pct: parseFloat(m[1]) });
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', (d) => { onData(d); errBuf += d.toString(); });
  proc.on('error', (error) => {
    removeCookieDir(cookieAuth?.cookieDir);
    reject(error);
  });
  proc.on('close', (code) => {
    removeCookieDir(cookieAuth?.cookieDir);
    if (code === 0) {
      mainWindow?.webContents.send('yt:dl-progress', { videoId, pct: 100 });
      resolve();
    } else {
      reject(new Error(polishStreamError(errBuf.trim().split(/\r?\n/).filter(Boolean).pop()) || `yt-dlp exit ${code}`));
    }
  });
});

ipcMain.handle('yt:download', async (_e, { videoId, title, exportMode, thumbnail }) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluetube-'));
  try {
    if (!videoId) throw new Error('Brak videoId');
    const cleanTitle = String(title || videoId).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || videoId;
    let outFile;
    if (exportMode) {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Eksportuj MP3',
        defaultPath: path.join(app.getPath('music'), `${cleanTitle}.mp3`),
        filters: [{ name: 'MP3', extensions: ['mp3'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      outFile = res.filePath.toLowerCase().endsWith('.mp3') ? res.filePath : `${res.filePath}.mp3`;
    } else {
      const outDir = path.join(app.getPath('music'), 'bluetube');
      fs.mkdirSync(outDir, { recursive: true });
      outFile = path.join(outDir, `${cleanTitle} [${videoId}].mp3`);
    }
    const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    // 1) surowe audio do katalogu temp — stamtąd nie zostaje nic w Music
    const dlArgs = ['--newline', '--js-runtimes', 'node', '--no-playlist', '--no-warnings', '-f', 'bestaudio[ext=m4a]/bestaudio/best', '-o', path.join(tmpDir, 'audio.%(ext)s'), url];
    try {
      await runYtDlp(dlArgs, videoId);
    } catch (e) {
      // część utworów ma puste formaty dla domyślnych klientów — android client zwraca audio
      if (!/format is not available/i.test(e?.message || '')) throw e;
      await runYtDlp(dlArgs, videoId, ['--extractor-args', 'youtube:player_client=android']);
    }
    const src = fs.readdirSync(tmpDir).map((f) => path.join(tmpDir, f)).find((f) => /\.(webm|m4a|opus|ogg|mp4|aac|mp3|flac)$/i.test(f));
    if (!src) throw new Error('yt-dlp nie zapisał pliku audio');
    // 2) konwersja do MP3 prosto do docelowego pliku
    const ffmpegExe = await getFfmpegExe();
    if (ffmpegExe) {
      // okładka do MP3 jako attached picture — pobieramy miniaturkę do temp,
      // a ffmpeg dokleja ją jako drugą ścieżkę (mjpeg + comment="Cover (front)").
      // Fallbacki: jeśli podany URL nie zadziała, próbujemy i.ytimg.com.
      let coverPath = null;
      if (!exportMode) {
        const coverUrls = [
          thumbnail,
          `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        ].filter(Boolean);
        for (const u of coverUrls) {
          try {
            const res = await net.fetch(String(u));
            if (!res.ok) continue;
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length <= 2000) continue;
            coverPath = path.join(tmpDir, 'cover.jpg');
            fs.writeFileSync(coverPath, buf);
            break;
          } catch (_) {}
        }
      }
      const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-i', src];
      if (coverPath) {
        ffArgs.push('-i', coverPath, '-map', '0:a', '-map', '1:v',
          '-c:v', 'mjpeg', '-id3v2_version', '3',
          '-metadata:s:v', 'comment=Cover (front)', '-disposition:v:0', 'attached_pic');
      }
      ffArgs.push('-codec:a', 'libmp3lame', '-q:a', '2', outFile);
      await execFileAsync(ffmpegExe, ffArgs, { timeout: 180000 });
    } else if (/\.mp3$/i.test(src)) {
      fs.copyFileSync(src, outFile);
    } else {
      throw new Error('Brak ffmpeg (imageio-ffmpeg) — nie można przekonwertować na MP3');
    }
    mainWindow?.webContents.send('yt:dl-progress', { videoId, pct: 100 });
    return { ok: true, path: outFile };
  } catch (error) {
    throw new Error(`Pobieranie nie powiodło się: ${error?.message || error}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
const downloadsDir = () => path.join(app.getPath('music'), 'bluetube');

const parseDownloadName = (file) => {
  const base = file.replace(/\.mp3$/i, '');
  const m = base.match(/^(.*?)\s*\[([^\]]+)\]$/);
  return { title: (m ? m[1] : base).trim() || file, videoId: m ? m[2] : '' };
};
ipcMain.handle('yt:downloads', () => {
  const dir = downloadsDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.mp3$/i.test(f))
    .map((f) => {
      const full = path.join(dir, f);
      const { title, videoId } = parseDownloadName(f);
      return {
        title, videoId, file: full, size: fs.statSync(full).size, mtime: fs.statSync(full).mtimeMs,
        url: pathToFileURL(full).href,
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
});
ipcMain.handle('yt:download-delete', (_e, file) => {
  const dir = path.resolve(downloadsDir());
  const fp = path.resolve(String(file || ''));
  if (!fp.startsWith(dir + path.sep) || !fs.existsSync(fp)) throw new Error('Nieprawidłowa ścieżka');
  shell.trashItem(fp);
  return true;
});
ipcMain.handle('yt:downloads-open', () => {
  fs.mkdirSync(downloadsDir(), { recursive: true });
  shell.openPath(downloadsDir());
  return true;
});
ipcMain.handle('yt:history', () => safeCall(async () => {
  const items = await (await client()).getHistory();
  return (Array.isArray(items) ? items : []).slice(0, 60).map(simplify);
}));
const streamCache = new Map();
// googlevideo URL-e wygasają (param expire) — cache'ujemy z TTL ~5h albo do expire z linku
const STREAM_CACHE_TTL_MS = 5 * 60 * 60 * 1000;
const streamCacheFresh = (videoId) => {
  const e = streamCache.get(videoId);
  if (!e) return null;
  const expMs = e.exp ? e.exp * 1000 : e.at + STREAM_CACHE_TTL_MS;
  if (Date.now() > expMs - 60000) { streamCache.delete(videoId); return null; }
  return e.url;
};
const cacheStream = (videoId, url) => {
  if (streamCache.size > 60) streamCache.delete(streamCache.keys().next().value);
  let exp = 0;
  try { exp = Number(new URL(url).searchParams.get('expire')) || 0; } catch (_) {}
  streamCache.set(videoId, { url, at: Date.now(), exp });
};
// Wyciąga czytelny komunikat z błędu yt-dlp (prawdziwa przyczyna jest w stderr).
const ytdlpErrorText = (err) => {
  const raw = String(err?.stderr || '');
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => /^ERROR:/i.test(l));
  if (errLine) return errLine.replace(/^ERROR:\s*/i, '');
  if (lines.length) return lines[lines.length - 1];
  return String(err?.message || err).replace(/^Command failed:.*$/s, 'yt-dlp zakończył się błędem');
};

// Tłumaczy typowe błędy yt-dlp na krótki komunikat dla użytkownika.
const polishStreamError = (text) => {
  const msg = String(text || '');
  if (/This video is unavailable|Video unavailable/i.test(msg)) {
    return 'Ten utwór jest niedostępny (usunięty, prywatny lub zablokowany w Twoim kraju).';
  }
  if (/Sign in to confirm|not a bot|confirm your age|age-restricted/i.test(msg)) {
    return 'YouTube wymaga zalogowania. Zaloguj się ponownie i spróbuj jeszcze raz.';
  }
  if (/format is not available|Requested format/i.test(msg)) {
    return 'Brak dostępnego formatu audio dla tego utworu.';
  }
  if (/timed? ?out|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(msg)) {
    return 'YouTube nie odpowiedział na czas. Spróbuj ponownie.';
  }
  return msg;
};

const getStreamUrl = async (videoId, args) => {
  const watchUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const { cmd, prefix } = ytdlpBase();
  const cookieAuth = ytdlpCookieArgs();
  try {
    const { stdout } = await execFileAsync(cmd, [...prefix, '--js-runtimes', 'node', '-g', '--no-playlist', '--no-warnings', ...args, ...(cookieAuth?.args || []), '-f', 'bestaudio[ext=m4a]/bestaudio/best', watchUrl], { timeout: 90000, maxBuffer: 1024 * 1024 });
    const audioUrl = stdout.trim().split(/\r?\n/)[0];
    if (!audioUrl) throw new Error('yt-dlp nie zwrócił adresu audio');
    return audioUrl;
  } catch (error) {
    // Pełne polecenie i stderr tylko do logu, nigdy do UI.
    console.error('[yt-dlp] stream failed:', videoId, '\n' + String(error?.stderr || error?.message || error));
    const wrapped = new Error(polishStreamError(ytdlpErrorText(error)));
    wrapped.cause = error;
    throw wrapped;
  } finally {
    removeCookieDir(cookieAuth?.cookieDir);
  }
};

// Próbuje android client, potem domyślnego; zachowuje pierwszy błąd, gdy oba zawiodą.
const getStreamUrlWithFallback = async (videoId) => {
  try {
    return await getStreamUrl(videoId, ['--extractor-args', 'youtube:player_client=android']);
  } catch (firstError) {
    try {
      return await getStreamUrl(videoId, []);
    } catch (_) {
      throw firstError;
    }
  }
};

ipcMain.handle('yt:stream', async (_e, videoId) => {
  try {
    const cached = streamCacheFresh(videoId);
    if (cached) return cached;
    const audioUrl = await getStreamUrlWithFallback(videoId);
    cacheStream(videoId, audioUrl);
    return audioUrl;
  } catch (error) {
    const msg = String(error?.message || error);
    throw new Error(msg.startsWith('Nie udało się') ? msg : `Nie udało się pobrać strumienia audio: ${msg}`);
  }
});
ipcMain.handle('yt:stream-prefetch', async (_e, videoId) => {
  try {
    if (!videoId || streamCacheFresh(videoId)) return true;
    const audioUrl = await getStreamUrlWithFallback(videoId);
    cacheStream(videoId, audioUrl);
    return true;
  } catch (error) {
    console.error('[yt:stream-prefetch]', videoId, error?.message || error);
    return false;
  }
});
ipcMain.handle('yt:account', async () => {
  try {
    currentAccount = await (await client()).getAccountInfo();
    return currentAccount;
  } catch (_) {
    return null;
  }
});
const stopLoginWatch = () => {
  if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
  if (loginCookieHandler && loginSession) {
    loginSession.cookies.removeListener('changed', loginCookieHandler);
    loginCookieHandler = null;
  }
  if (loginWindow && !loginWindow.isDestroyed()) loginWindow.close();
  loginWindow = null;
  loginBusy = false;
};

const authHeadersFromCookies = async () => {
  const ls = getLoginSession();
  const ytCookies = (await ls.cookies.get({ domain: 'youtube.com' })).map((c) => `${c.name}=${c.value}`);
  const googleCookies = (await ls.cookies.get({ domain: 'google.com' })).map((c) => `${c.name}=${c.value}`);
  const seen = new Set(ytCookies.map((part) => part.split('=')[0]));
  return {
    cookie: [...ytCookies, ...googleCookies.filter((part) => !seen.has(part.split('=')[0]))].join('; '),
    'user-agent': LOGIN_UA,
    origin: 'https://music.youtube.com',
    referer: 'https://music.youtube.com/',
  };
};

const tryFinishLogin = async () => {
  if (loginBusy) return false;
  loginBusy = true;
  try {
    const [headers, visitorData] = await Promise.all([authHeadersFromCookies(), getVisitorData()]);
    if (!headers.cookie.includes('SAPISID') && !headers.cookie.includes('LOGIN_INFO')) return false;
    const yt = new YTMusic({ auth: headers, timeoutMs: 60000, retry: 2, visitorData });
    currentAccount = await yt.getAccountInfo();
    fs.writeFileSync(authFile, JSON.stringify(headers));
    ytmusic = yt;
    clientPromise = Promise.resolve(yt);
    stopLoginWatch();
    mainWindow.webContents.send('yt:account-ready', currentAccount);
    return true;
  } catch (_) {
    return false;
  } finally {
    loginBusy = false;
  }
};

ipcMain.handle('yt:login', async () => {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return true;
  }
  const ls = getLoginSession();
  await ls.clearStorageData();
  loginWindow = new BrowserWindow({
    width: 460,
    height: 640,
    parent: mainWindow,
    modal: true,
    title: 'Zaloguj się — bluetube music',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, session: ls },
  });
  loginWindow.setMenuBarVisibility(false);
  loginWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (/^https?:$/.test(new URL(url).protocol)) shell.openExternal(url);
    } catch (_) {}
    return { action: 'deny' };
  });
  let harvestNavigated = false;
  loginWindow.on('closed', () => {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
    if (loginCookieHandler && ls) {
      ls.cookies.removeListener('changed', loginCookieHandler);
      loginCookieHandler = null;
    }
    loginWindow = null;
    loginBusy = false;
    mainWindow?.webContents.send('yt:login-state', { state: 'idle' });
  });
  loginCookieHandler = (_event, cookie, _cause, removed) => {
    if (removed) return;
    if (!cookie.domain.includes('youtube.com') && !cookie.domain.includes('google.com')) return;
    // po zalogowaniu do Google wskakujemy na music.youtube.com, żeby zebrać ciasteczka YT
    if (!harvestNavigated && cookie.domain.includes('.google.com') && ['SID', 'HSID', 'SSID', 'APISID'].includes(cookie.name)) {
      harvestNavigated = true;
      setTimeout(() => {
        if (loginWindow && !loginWindow.isDestroyed()) loginWindow.loadURL('https://music.youtube.com/');
      }, 800);
      return;
    }
    tryFinishLogin();
  };
  ls.cookies.on('changed', loginCookieHandler);
  // polling — wyłapuje dojrzałe ciastka szybciej niż same eventy nawigacji
  loginPollTimer = setInterval(() => { if (loginWindow && !loginWindow.isDestroyed()) tryFinishLogin(); }, 800);
  loginWindow.webContents.on('did-stop-loading', () => {
    const url = loginWindow?.webContents.getURL() || '';
    if (url.includes('music.youtube.com')) setTimeout(tryFinishLogin, 600);
  });
  loginWindow.loadURL('https://accounts.google.com/');
  mainWindow?.webContents.send('yt:login-state', { state: 'waiting' });
  return true;
});
ipcMain.handle('yt:logout', async () => {
  currentAccount = null;
  stopLoginWatch();
  try { fs.unlinkSync(authFile); } catch (_) {}
  await session.defaultSession.clearStorageData({ storages: ['cookies'] });
  if (loginSession) await loginSession.clearStorageData().catch(() => {});
  const visitorData = await getVisitorData();
  ytmusic = new YTMusic({ timeoutMs: 60000, retry: 2, visitorData });
  clientPromise = Promise.resolve(ytmusic);
  return true;
});
