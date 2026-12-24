'use strict';
/* bluetube music — konto YouTube Music: visitorData, klient YTMusic, logowanie cookie */

const fs = require('fs');
const path = require('path');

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
    let setOk = 0;
    let setFail = 0;
    for (const part of String(cookieHeader).split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const name = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1);
      try {
        await cookies.set({ url: 'https://music.youtube.com/', domain: '.youtube.com', path: '/', secure: true, httpOnly: true, name, value });
        setOk += 1;
      } catch (err) {
        setFail += 1;
        if (setFail <= 3) loginLog(`cookie set fail ${name}: ${err?.message || err}`);
      }
    }
    loginLog(`prepareApiSession: ${setOk} ok, ${setFail} fail`);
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
  let menuShapeLogged = false;
  const getAccountInfoSafe = async (yt, signal) => {
    try {
      const info = await yt.getAccountInfo({ signal });
      if (info && typeof info === 'object') return info;
    } catch (_) {}
    try {
      const data = await yt.request('account/account_menu', {}, { signal });
      if (!menuShapeLogged) {
        menuShapeLogged = true;
        const raw = JSON.stringify(data);
        loginLog(`account_menu keys: ${Object.keys(data || {}).join(',')} | has accountName=${raw.includes('accountName')} activeHeader=${raw.includes('activeAccountHeaderRenderer')} len=${raw.length}`);
        try { fs.writeFileSync(path.join(userData(), 'account-menu-dump.json'), raw.slice(0, 200000)); } catch (_) {}
      }
      return accountInfoFromMenu(data);
    } catch (err) {
      if (!menuShapeLogged) {
        menuShapeLogged = true;
        loginLog(`account_menu error: ${err?.message || err}`);
      }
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
  let loginBusy = false;
  let loginPollTimer = null;

  // sesja logowania na osobnej, trwałej partycji — ciastka Google zostają
  // między uruchomieniami i potrafią odświeżyć sesję bez hasła
  const getLoginSession = () => {
    if (!loginSession) {
      loginSession = session.fromPartition(LOGIN_PARTITION);
      // Bez nadawania User-Agent: Wavy loguje się do Google w czystym
      // Electronowym UA i Google to przepuszcza. Podmieniony UA w nagłówku
      // przy Electronowym navigator.userAgent to niespójność, na której
      // Google wywala logowanie ("Ta przeglądarka lub aplikacja może nie
      // być bezpieczna").
    }
    return loginSession;
  };

  const stopLoginWatch = () => {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
    if (loginWindow && !loginWindow.isDestroyed()) loginWindow.close();
    loginWindow = null;
    loginBusy = false;
  };

  const openLogin = async () => {
    if (loginWindow && !loginWindow.isDestroyed()) {
      loginWindow.focus();
      return true;
    }
    const ls = getLoginSession();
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
    loginWindow.on('closed', () => {
      if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
      loginWindow = null;
      loginBusy = false;
      sendToMain?.('yt:login-state', { state: 'idle' });
    });
    // Partycja zostaje trwała: zapamiętane ciastka Google mogą odświeżyć
    // sesję bez wpisywania hasła. Strona music.youtube.com sama przekieruje
    // na logowanie Google, a po zalogowaniu zapisze ciastka YouTube —
    // polling zbiera je, a completeLogin sprawdza, czy API je przyjmuje.
    loginPollTimer = setInterval(() => { if (loginWindow && !loginWindow.isDestroyed()) tryFinishLogin(); }, 1500);
    loginWindow.loadURL('https://music.youtube.com/').catch(() => {});
    sendToMain?.('yt:login-state', { state: 'waiting' });
    return true;
  };

  const authHeadersFromCookies = async () => {
    const ls = getLoginSession();
    const ytCookies = (await ls.cookies.get({ domain: 'youtube.com' })).map((c) => `${c.name}=${c.value}`);
    const seen = new Set();
    const uniq = ytCookies.filter((part) => {
      const name = part.split('=')[0];
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    });
    return {
      cookie: sanitizeAuthCookie(uniq.join('; ')),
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
      const yt = new YTMusic({
        auth: headers,
        ...clientOptions(visitorData),
      });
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

  /* __Secure-3PAPISID to wariant third-party (kontekst accounts.google.com) —
     SAPISIDHASH liczony z niego pod origin music.youtube.com jest odrzucany
     i API zwraca zalogowane-out menu. Wycinamy go, zostaje SAPISID /
     __Secure-1PAPISID, z których hash jest poprawny. */
  const sanitizeAuthCookie = (cookie) =>
    String(cookie || '')
      .split(';')
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith('__Secure-3PAPISID='))
      .join('; ');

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
