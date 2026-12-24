'use strict';
/* bluetube music — konto YouTube Music: visitorData, klient YTMusic, logowanie cookie */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// UA musi pasować do wersji Chromium w Electronie — inaczej Google potrafi
// zawieszać logowanie i odrzucać ciasteczka sesji.
const CHROME_VERSION = process.versions.chrome || '131.0.0.0';
const LOGIN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
const VISITOR_TTL_MS = 24 * 60 * 60 * 1000;
const CLIENT_TIMEOUT_MS = 15000;
const CLIENT_RETRY = 2;
const ACCOUNT_TIMEOUT_MS = 15000;

module.exports = function createYtAuth({ app, net, session, shell, BrowserWindow, YTMusic, extractVisitorData, getMainWindow, sendToMain }) {
  const userData = () => app.getPath('userData');
  const authFile = () => path.join(userData(), 'account.json');
  const accountInfoFile = () => path.join(userData(), 'account-info.json');
  const visitorFile = () => path.join(userData(), 'visitor.json');

  let ytmusic = null;
  let clientPromise = null;
  let currentAccount = null;
  let accountRefreshPromise = null;

  /* ---------- cache danych konta (żeby start nie czekał na sieć) ---------- */
  const readAccountCache = () => {
    try {
      const j = JSON.parse(fs.readFileSync(accountInfoFile(), 'utf8'));
      if (j?.account && typeof j.account === 'object') return j;
    } catch (_) {}
    return null;
  };
  const writeAccountCache = (account) => {
    if (!account || typeof account !== 'object') return;
    try { fs.writeFileSync(accountInfoFile(), JSON.stringify({ at: Date.now(), account })); } catch (_) {}
  };
  const clearAccountCache = () => {
    try { fs.unlinkSync(accountInfoFile()); } catch (_) {}
  };

  // diagnostyka logowania do pliku — Google bywa kapryśne, a błędy i tak są połykane
  const loginLog = (msg) => {
    try { fs.appendFileSync(path.join(userData(), 'login-debug.log'), `${new Date().toISOString()} ${msg}\n`); } catch (_) {}
  };

  /* ---------- plik logowania (account.json) ---------- */
  const readAuthFile = () => {
    if (!fs.existsSync(authFile())) return null;
    try {
      const j = JSON.parse(fs.readFileSync(authFile(), 'utf8'));
      if (j && typeof j === 'object' && typeof j.cookie === 'string' && j.cookie) return j;
    } catch (_) {}
    // Tylko uszkodzony/niepełny plik usuwamy. Błędy sieci nie mogą wylogowywać.
    try { fs.unlinkSync(authFile()); } catch (_) {}
    return null;
  };

  /* ---------- visitorData (cache na dysku, ważny ~24 h) ---------- */
  const readCachedVisitor = () => {
    try {
      const j = JSON.parse(fs.readFileSync(visitorFile(), 'utf8'));
      if (j?.data && Number(j.at) > 0) return j;
    } catch (_) {}
    return null;
  };

  let visitorPromise = null;
  const fetchVisitorData = () => {
    if (visitorPromise) return visitorPromise;
    visitorPromise = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await net.fetch('https://music.youtube.com', {
            signal: AbortSignal.timeout(20000),
            headers: { 'User-Agent': LOGIN_UA },
          });
          const html = await res.text();
          const vd = extractVisitorData?.(html) || html.match(/["']VISITOR_DATA["']\s*:\s*["']([^"']+)["']/)?.[1] || '';
          if (!vd) continue;
          try { fs.writeFileSync(visitorFile(), JSON.stringify({ data: vd, at: Date.now() })); } catch (_) {}
          return vd;
        } catch (_) {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
        }
      }
      return null;
    })().finally(() => { visitorPromise = null; });
    return visitorPromise;
  };

  const getVisitorData = () => {
    const cached = readCachedVisitor();
    if (cached) {
      // nieświeży cache (albo zapasowy 'test'): zwracamy od razu, świeży w tle
      if (cached.data === 'test' || Date.now() - cached.at >= VISITOR_TTL_MS) fetchVisitorData().catch(() => {});
      return Promise.resolve(cached.data);
    }
    // Strona główna music.youtube.com potrafi wisieć na słabym łączu.
    // visitorData nie może blokować startu konta — czekamy chwilę, potem 'test'.
    const fallback = new Promise((resolve) => {
      const timer = setTimeout(() => resolve('test'), 1200);
      if (typeof timer.unref === 'function') timer.unref();
    });
    return Promise.race([fetchVisitorData().then((v) => v || 'test'), fallback]);
  };

  /* ---------- sieć klienta YTMusic przez Electron net.fetch (Chromium) ----------
     Node'owy fetch (undici) ma twardy timeout połączenia ~10 s i na słabych
     łączach do Google kończył się "fetch failed" / timeoutami. net.fetch
     korzysta ze stosu Chromium i systemowego proxy — działa tak jak przeglądarka.
     Ciasteczka logowania trafiają do koszyka sesji, bo net.fetch nie honoruje
     ręcznego nagłówka Cookie. */
  const apiFetch = (input, init) => {
    const opts = { ...(init || {}), credentials: 'include' };
    if (typeof net?.fetch === 'function') return net.fetch(input, opts);
    return fetch(input, opts);
  };

  const clearApiSessionCookies = async () => {
    const cookies = session?.defaultSession?.cookies;
    if (!cookies || typeof cookies.get !== 'function') return;
    try {
      const list = await cookies.get({});
      for (const c of list || []) {
        const domain = String(c.domain || '');
        if (!domain.includes('youtube.com') && !domain.includes('google.com')) continue;
        const host = domain.replace(/^\./, '');
        try { await cookies.remove(`https://${host}${c.path || '/'}`, c.name); } catch (_) {}
      }
    } catch (_) {}
  };

  const prepareApiSession = async (cookieHeader) => {
    const cookies = session?.defaultSession?.cookies;
    if (!cookies || typeof cookies.set !== 'function') return;
    await clearApiSessionCookies();
    if (!cookieHeader) return;
    for (const part of String(cookieHeader).split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const name = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1);
      try {
        await cookies.set({ url: 'https://music.youtube.com/', domain: '.youtube.com', path: '/', secure: true, httpOnly: true, name, value });
      } catch (_) {}
    }
  };

  /* ---------- klient ---------- */
  const clientOptions = (visitorData) => ({
    timeoutMs: CLIENT_TIMEOUT_MS,
    retry: CLIENT_RETRY,
    userAgent: LOGIN_UA,
    fetch: apiFetch,
    ...(visitorData ? { visitorData } : {}),
  });

  const buildClient = async () => {
    const visitorData = await getVisitorData();
    const options = clientOptions(visitorData);
    // Ciasteczka z trwałej sesji logowania bywają świeższe niż account.json
    // (Google rotuje __Secure-1PSIDTS). Jeśli są, zapisujemy je do pliku.
    let headers = null;
    try {
      const fromSession = await authHeadersFromCookies();
      if (fromSession?.cookie && /(?:^|;\s*)(SAPISID|LOGIN_INFO)=/.test(fromSession.cookie)) headers = fromSession;
    } catch (_) {}
    if (!headers) headers = readAuthFile();
    if (headers) {
      try {
        const saved = JSON.parse(fs.readFileSync(authFile(), 'utf8'));
        if (saved?.cookie !== headers.cookie) fs.writeFileSync(authFile(), JSON.stringify(headers));
      } catch (_) {
        try { fs.writeFileSync(authFile(), JSON.stringify(headers)); } catch (_) {}
      }
    }
    await prepareApiSession(headers?.cookie || '');
    try {
      if (headers) return await YTMusic.fromAuthFile(authFile(), options);
      return new YTMusic(options);
    } catch (_) {
      // Konstruktor nie łączy się z siecią — jeśli i tak rzucił, plik jest zły.
      clearAccountCache();
      try { fs.unlinkSync(authFile()); } catch (_) {}
      await prepareApiSession('');
      return new YTMusic(options);
    }
  };

  const client = () => {
    if (clientPromise) return clientPromise;
    clientPromise = buildClient().catch((error) => { clientPromise = null; throw error; });
    return clientPromise;
  };

  const replaceClient = (instance) => {
    ytmusic = instance;
    clientPromise = Promise.resolve(instance);
  };

  /* ---------- dane konta ---------- */
  // YouTube co chwilę przebudowuje account_menu — raz odpowiedź była w
  // actions[0].openPopupAction.popup.multiPageMenuRenderer, innym razem sam
  // renderer wraca na top-level. Szukamy nagłówka konta na dowolnej głębokości.
  const findDeep = (node, key) => {
    if (!node || typeof node !== 'object') return undefined;
    if (Object.prototype.hasOwnProperty.call(node, key)) return node[key];
    for (const value of Object.values(node)) {
      const found = findDeep(value, key);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const runsText = (runs) => {
    if (typeof runs === 'string') return runs;
    return Array.isArray(runs?.runs) ? runs.runs.map((r) => r?.text || '').join('') : '';
  };
  const bestThumb = (t) => {
    const list = t?.thumbnails || [];
    return list.slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
  };
  const accountInfoFromMenu = (data) => {
    let header = findDeep(data, 'activeAccountHeaderRenderer');
    if (!header || typeof header !== 'object') {
      // struktura bez nagłówka — próbujemy złapać pola po ich kluczach
      header = {
        accountName: findDeep(data, 'accountName'),
        channelHandle: findDeep(data, 'channelHandle'),
        accountPhoto: findDeep(data, 'accountPhoto'),
      };
    }
    const info = {
      accountName: runsText(header.accountName),
      channelHandle: runsText(header.channelHandle),
      accountPhotoUrl: bestThumb(header.accountPhoto),
    };
    return info.accountName || info.channelHandle || info.accountPhotoUrl ? info : null;
  };
  const getAccountInfoSafe = async (yt, signal) => {
    try {
      const info = await yt.getAccountInfo({ signal });
      if (info && typeof info === 'object') return info;
    } catch (_) {}
    try {
      const data = await yt.request('account/account_menu', {}, { signal });
      return accountInfoFromMenu(data);
    } catch (_) {
      return null;
    }
  };

  /* ---------- pobieranie danych konta ---------- */
  const fetchAccountSafe = async () => {
    try {
      const yt = await client();
      const account = await getAccountInfoSafe(yt, AbortSignal.timeout(ACCOUNT_TIMEOUT_MS));
      if (account && typeof account === 'object') {
        currentAccount = account;
        writeAccountCache(account);
        return account;
      }
    } catch (_) {}
    return null;
  };

  const refreshAccountInBackground = () => {
    if (accountRefreshPromise) return accountRefreshPromise;
    accountRefreshPromise = (async () => {
      try {
        const yt = await client();
        const account = await getAccountInfoSafe(yt, AbortSignal.timeout(ACCOUNT_TIMEOUT_MS));
        if (!account || (!account.accountName && !account.name)) return;
        const previous = readAccountCache()?.account || currentAccount;
        currentAccount = account;
        writeAccountCache(account);
        if (previous && JSON.stringify(previous) !== JSON.stringify(account)) {
          sendToMain?.('yt:account-ready', account);
        }
      } catch (_) {
        // Błąd sieci nie wylogowuje — zostaje cache konta i plik logowania.
      } finally {
        accountRefreshPromise = null;
      }
    })();
    return accountRefreshPromise;
  };

  /* ---------- okno logowania ---------- */
  // Trwała partycja: ciasteczka Google zostają między uruchomieniami i mogą
  // odświeżyć sesję, nawet gdy account.json ma starszy token.
  const LOGIN_PARTITION = 'persist:login';
  let loginSession = null;
  let loginWindow = null;
  let loginCookieHandler = null;
  let loginBusy = false;
  let loginPollTimer = null;

  // osobna sesja dla okna logowania — zawsze czyste logowanie Google,
  // bez zapamiętanych kont i innych danych logowania
  const getLoginSession = () => {
    if (!loginSession) {
      loginSession = session.fromPartition(LOGIN_PARTITION);
      // Sam nagłówek User-Agent nie wystarcza: w JS strony navigator.userAgent
      // nadal zawierał "Electron/...", a Google blokuje wtedy logowanie
      // ("Ta przeglądarka lub aplikacja może nie być bezpieczna").
      loginSession.setUserAgent?.(LOGIN_UA);
      loginSession.webRequest.onBeforeSendHeaders((details, callback) => {
        callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': LOGIN_UA } });
      });
    }
    return loginSession;
  };

  const stopLoginWatch = () => {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
    if (loginCookieHandler && loginSession) {
      loginSession.cookies.removeListener('changed', loginCookieHandler);
      loginCookieHandler = null;
    }
    if (loginWindow && !loginWindow.isDestroyed()) loginWindow.close();
    loginWindow = null;
    if (browserChild || browserCdp || browserProfileDir) closeBrowser();
    loginBusy = false;
  };

  const openLogin = async () => {
    if (browserChild) {
      sendToMain?.('yt:login-state', { state: 'waiting' });
      return true;
    }
    if (loginWindow && !loginWindow.isDestroyed()) {
      loginWindow.focus();
      return true;
    }
    const exe = findSystemBrowser();
    if (exe) return openBrowserLogin(exe);
    return openElectronLogin();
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

  const completeLogin = async (headers) => {
    if (loginBusy) return false;
    loginBusy = true;
    try {
      if (!headers?.cookie) return false;
      if (!headers.cookie.includes('SAPISID') && !headers.cookie.includes('LOGIN_INFO')) return false;
      const visitorData = await getVisitorData();
      await prepareApiSession(headers.cookie);
      const yt = new YTMusic({ auth: headers, ...clientOptions(visitorData) });
      const account = await getAccountInfoSafe(yt, AbortSignal.timeout(ACCOUNT_TIMEOUT_MS));
      if (!account || typeof account !== 'object') { loginLog('completeLogin: getAccountInfo puste'); return false; }
      currentAccount = account;
      fs.writeFileSync(authFile(), JSON.stringify(headers));
      writeAccountCache(currentAccount);
      replaceClient(yt);
      stopLoginWatch();
      sendToMain?.('yt:account-ready', currentAccount);
      return true;
    } catch (err) {
      loginLog(`completeLogin error: ${err?.message || err}`);
      return false;
    } finally {
      loginBusy = false;
    }
  };

  const tryFinishLogin = async () => {
    if (loginBusy) return false;
    const headers = await authHeadersFromCookies().catch(() => null);
    if (!headers) return false;
    return completeLogin(headers);
  };

  /* ---------- logowanie w normalnej przeglądarce (Chrome/Edge) ----------
     Google blokuje okno Electrona ("Ta przeglądarka lub aplikacja może nie
     być bezpieczna"). Dlatego otwieramy prawdziwą przeglądarkę z osobnym,
     tymczasowym profilem i portem debugowania. Po zalogowaniu czytamy z niej
     ciasteczka sesji (już odszyfrowane) i przenosimy je do programu. */
  const findSystemBrowser = () => {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    const list = process.platform === 'win32'
      ? [
          path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/google-chrome-stable'];
    return list.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } }) || null;
  };

  let browserChild = null;
  let browserCdp = null;
  let browserProfileDir = null;

  const removeBrowserProfile = () => {
    if (!browserProfileDir) return;
    const dir = browserProfileDir;
    browserProfileDir = null;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  };

  const closeBrowser = () => {
    try { browserCdp?.close?.(); } catch (_) {}
    browserCdp = null;
    const child = browserChild;
    browserChild = null;
    if (child) {
      try { child.kill(); } catch (_) {}
      setTimeout(removeBrowserProfile, 1200);
    } else {
      removeBrowserProfile();
    }
  };

  const connectCdp = (wsUrl) => new Promise((resolve, reject) => {
    if (typeof WebSocket !== 'function') { reject(new Error('brak WebSocket')); return; }
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { reject(e); return; }
    let seq = 0;
    const pending = new Map();
    const timer = setTimeout(() => { try { ws.close(); } catch (_) {} reject(new Error('CDP timeout')); }, 5000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve({
        send: (method, params, sessionId) => new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, { res, rej });
          try { ws.send(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }
          catch (e) { pending.delete(id); rej(e); }
        }),
        close: () => { try { ws.close(); } catch (_) {} },
      });
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error.message || 'CDP error'));
          else p.res(msg.result);
        }
      } catch (_) {}
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP connect')); };
  });

  const headersFromCdpCookies = (cookies) => {
    const yt = [];
    const gg = [];
    for (const c of cookies || []) {
      const domain = String(c.domain || '');
      if (!domain.includes('youtube.com') && !domain.includes('google.com')) continue;
      const part = `${c.name}=${c.value}`;
      if (domain.includes('youtube.com')) yt.push(part);
      else if (!yt.some((x) => x.split('=')[0] === c.name) && !gg.some((x) => x.split('=')[0] === c.name)) gg.push(part);
    }
    const cookie = [...yt, ...gg].join('; ');
    if (!cookie) return null;
    return {
      cookie,
      'user-agent': LOGIN_UA,
      origin: 'https://music.youtube.com',
      referer: 'https://music.youtube.com/',
    };
  };

  const openBrowserLogin = async (exe) => {
    const profileDir = path.join(os.tmpdir(), `bluetube-login-${Date.now()}`);
    fs.mkdirSync(profileDir, { recursive: true });
    browserProfileDir = profileDir;
    const args = [
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      // sam port debugowania ustawia navigator.webdriver=true, a Google odrzuca
      // wtedy logowanie ("Ta przeglądarka lub aplikacja może nie być bezpieczna")
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=520,760',
      'https://music.youtube.com/',
    ];
    const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
    browserChild = child;
    sendToMain?.('yt:login-state', { state: 'waiting' });

    child.on('exit', () => {
      if (browserChild !== child) return;
      browserChild = null;
      try { browserCdp?.close?.(); } catch (_) {}
      browserCdp = null;
      if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
      removeBrowserProfile();
      sendToMain?.('yt:login-state', { state: 'idle' });
    });

    // czekamy na port debugowania zapisany przez przeglądarkę
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    let portInfo = null;
    for (let i = 0; i < 100; i++) {
      if (browserChild !== child) return true;
      try {
        const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/).filter(Boolean);
        if (lines[0] && lines[1]) { portInfo = { port: lines[0], wsPath: lines[1] }; break; }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!portInfo) {
      sendToMain?.('yt:login-state', { state: 'idle' });
      closeBrowser();
      return true;
    }
    try {
      browserCdp = await connectCdp(`ws://127.0.0.1:${portInfo.port}${portInfo.wsPath}`);
    } catch (_) {
      sendToMain?.('yt:login-state', { state: 'idle' });
      closeBrowser();
      return true;
    }

    let cdpSession = null;
    let cdpTargetId = null;
    // sesja CDP jest ważna tylko dla jednego targetu — jeśli strona się zamknie
    // albo sign-in przeniesie się w nową kartę, trzeba podepnąć się ponownie
    const ensureCdpPage = async () => {
      const { targetInfos } = await browserCdp.send('Target.getTargets');
      const page = (targetInfos || []).find((t) => t.type === 'page' && t.url && !t.url.startsWith('chrome'));
      if (!page) return false;
      if (cdpSession && cdpTargetId === page.targetId) return true;
      try { await browserCdp.send('Target.detachFromTarget', { sessionId: cdpSession }); } catch (_) {}
      const att = await browserCdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
      cdpSession = att.sessionId;
      cdpTargetId = page.targetId;
      await browserCdp.send('Network.enable', {}, cdpSession);
      return true;
    };
    let loggedCookiesOnce = false;
    const pollCookies = async () => {
      if (browserChild !== child || !browserCdp) return;
      if (loginBusy) return;
      try {
        if (!(await ensureCdpPage())) return;
        const { cookies } = await browserCdp.send('Network.getAllCookies', {}, cdpSession);
        const headers = headersFromCdpCookies(cookies);
        if (!headers) return;
        if (!loggedCookiesOnce) {
          loggedCookiesOnce = true;
          loginLog(`cookies: ${(cookies || []).length} total; header names: ${Object.keys(headers).join(',')}; cookie len ${headers.cookie.length}; hasSAPISID=${headers.cookie.includes('SAPISID')} hasLOGIN=${headers.cookie.includes('LOGIN_INFO')}`);
        }
        if (!headers.cookie.includes('SAPISID') && !headers.cookie.includes('LOGIN_INFO')) return;
        const ok = await completeLogin(headers);
        loginLog(`completeLogin -> ${ok}`);
      } catch (err) {
        cdpSession = null;
        cdpTargetId = null;
        loginLog(`poll error: ${err?.message || err}`);
      }
    };
    loginPollTimer = setInterval(pollCookies, 1200);
    setTimeout(pollCookies, 1500);
    return true;
  };

  const openElectronLogin = async () => {
    if (loginWindow && !loginWindow.isDestroyed()) {
      loginWindow.focus();
      return true;
    }
    const ls = getLoginSession();
    await ls.clearStorageData();
    loginWindow = new BrowserWindow({
      width: 460,
      height: 640,
      parent: getMainWindow?.() || undefined,
      modal: true,
      title: 'Zaloguj się — bluetube music',
      icon: path.join(__dirname, '..', 'icon.ico'),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, session: ls },
    });
    loginWindow.setMenuBarVisibility(false);
    loginWindow.webContents.setUserAgent(LOGIN_UA);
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
      sendToMain?.('yt:login-state', { state: 'idle' });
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
    sendToMain?.('yt:login-state', { state: 'waiting' });
    return true;
  };

  const logout = async () => {
    currentAccount = null;
    stopLoginWatch();
    clearAccountCache();
    try { fs.unlinkSync(authFile()); } catch (_) {}
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
    if (loginSession) await loginSession.clearStorageData().catch(() => {});
    await prepareApiSession('');
    const visitorData = await getVisitorData();
    replaceClient(new YTMusic(clientOptions(visitorData)));
    return true;
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('yt:login', () => openLogin());
    ipcMain.handle('yt:logout', () => logout());
    ipcMain.handle('yt:account', async () => {
      const cached = readAccountCache();
      if (cached?.account) {
        let hasAuth = fs.existsSync(authFile());
        if (!hasAuth) {
          try {
            const fromSession = await authHeadersFromCookies();
            hasAuth = !!(fromSession?.cookie && /(?:^|;\s*)(SAPISID|LOGIN_INFO)=/.test(fromSession.cookie));
          } catch (_) {}
        }
        if (hasAuth) {
          currentAccount = cached.account;
          refreshAccountInBackground();
          return cached.account;
        }
        clearAccountCache();
      }
      return fetchAccountSafe();
    });
  };

  return {
    client,
    getVisitorData,
    registerIpc,
    getAccount: () => currentAccount,
    get authFile() { return authFile(); },
    loginUserAgent: LOGIN_UA,
    cleanup: () => stopLoginWatch(),
  };
};
