'use strict';
/* bluetube music — konto YouTube Music: visitorData, klient YTMusic, logowanie cookie */

const fs = require('fs');
const path = require('path');

const LOGIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const VISITOR_TTL_MS = 24 * 60 * 60 * 1000;

module.exports = function createYtAuth({ app, net, session, shell, BrowserWindow, YTMusic, extractVisitorData, getMainWindow, sendToMain }) {
  const userData = () => app.getPath('userData');
  const authFile = () => path.join(userData(), 'account.json');
  const visitorFile = () => path.join(userData(), 'visitor.json');

  let ytmusic = null;
  let clientPromise = null;
  let currentAccount = null;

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
    visitorPromise = net.fetch('https://music.youtube.com', {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': LOGIN_UA },
    })
      .then(async (res) => {
        const html = await res.text();
        const vd = extractVisitorData?.(html) || html.match(/["']VISITOR_DATA["']\s*:\s*["']([^"']+)["']/)?.[1] || 'test';
        try { fs.writeFileSync(visitorFile(), JSON.stringify({ data: vd, at: Date.now() })); } catch (_) {}
        return vd;
      })
      .catch(() => 'test')
      .finally(() => { visitorPromise = null; });
    return visitorPromise;
  };

  const getVisitorData = () => {
    const cached = readCachedVisitor();
    if (cached) {
      // nieświeży cache: zwracamy go od razu, a świeży vd dobierzemy w tle
      if (Date.now() - cached.at >= VISITOR_TTL_MS) fetchVisitorData().catch(() => {});
      return Promise.resolve(cached.data);
    }
    return fetchVisitorData();
  };

  /* ---------- klient ---------- */
  const client = () => {
    if (clientPromise) return clientPromise;
    clientPromise = (async () => {
      const visitorData = await getVisitorData();
      const options = { timeoutMs: 60000, retry: 2, ...(visitorData ? { visitorData } : {}) };
      try {
        if (fs.existsSync(authFile())) ytmusic = await YTMusic.fromAuthFile(authFile(), options);
        else ytmusic = new YTMusic(options);
      } catch (_) {
        try { fs.unlinkSync(authFile()); } catch (_) {}
        ytmusic = new YTMusic(options);
      }
      return ytmusic;
    })();
    return clientPromise;
  };

  const replaceClient = (instance) => {
    ytmusic = instance;
    clientPromise = Promise.resolve(instance);
  };

  /* ---------- okno logowania ---------- */
  const LOGIN_PARTITION = 'login';
  let loginSession = null;
  let loginWindow = null;
  let loginCookieHandler = null;
  let loginBusy = false;
  let loginPollTimer = null;

  // osobna sesja w pamięci dla okna logowania — zawsze czyste logowanie Google,
  // bez zapamiętanych kont i innych danych logowania
  const getLoginSession = () => {
    if (!loginSession) {
      loginSession = session.fromPartition(LOGIN_PARTITION);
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
      fs.writeFileSync(authFile(), JSON.stringify(headers));
      replaceClient(yt);
      stopLoginWatch();
      sendToMain?.('yt:account-ready', currentAccount);
      return true;
    } catch (_) {
      return false;
    } finally {
      loginBusy = false;
    }
  };

  const openLogin = async () => {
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
    try { fs.unlinkSync(authFile()); } catch (_) {}
    await session.defaultSession.clearStorageData({ storages: ['cookies'] });
    if (loginSession) await loginSession.clearStorageData().catch(() => {});
    const visitorData = await getVisitorData();
    replaceClient(new YTMusic({ timeoutMs: 60000, retry: 2, visitorData }));
    return true;
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('yt:login', () => openLogin());
    ipcMain.handle('yt:logout', () => logout());
    ipcMain.handle('yt:account', async () => {
      try {
        currentAccount = await (await client()).getAccountInfo();
        return currentAccount;
      } catch (_) {
        return null;
      }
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
