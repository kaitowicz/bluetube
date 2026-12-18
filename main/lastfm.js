'use strict';
/* bluetube music — integracja Last.fm: logowanie przez przeglądarkę (OAuth),
 * now playing, scrobbling z kolejką offline i trwałym zapisem sesji.
 * Klucze API NIE są wpisane w kodzie — pochodzą z:
 *   1) zmiennych środowiskowych BLUETUBE_LASTFM_API_KEY / BLUETUBE_LASTFM_API_SECRET,
 *   2) pliku <userData>/lastfm-config.json ({"apiKey":"...","apiSecret":"..."}),
 *   3) pliku lastfm.config.json w katalogu aplikacji (lokalny, poza repo).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API_URL = 'https://ws.audioscrobbler.com/2.0/';
const AUTH_URL = 'https://www.last.fm/api/auth/';
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const AUTH_POLL_MS = 2000;
const REQUEST_TIMEOUT_MS = 12000;
const RETRY_MS = 60 * 1000;
const MAX_QUEUE = 500;
const SCRIBBLE_BATCH = 50;

const md5 = (value) => crypto.createHash('md5').update(String(value), 'utf8').digest('hex');

// api_sig wg dokumentacji Last.fm: posortowane klucze (bez format/api_sig) jako "kluczwartość" + sekret
const signParams = (params, secret) => {
  const keys = Object.keys(params || {})
    .filter((k) => k !== 'format' && k !== 'api_sig' && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort();
  return md5(keys.map((k) => `${k}${params[k]}`).join('') + secret);
};

const makeError = (code, message, lastfmError) => {
  const err = new Error(message || code);
  err.code = code;
  if (lastfmError !== undefined) err.lastfmError = lastfmError;
  return err;
};

const cleanText = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const sanitizeTrack = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  const title = cleanText(payload.title ?? payload.track);
  const artist = cleanText(payload.artist);
  if (!title || !artist) return null;
  const out = { title, artist };
  const album = cleanText(payload.album);
  if (album) out.album = album;
  const duration = Math.round(Number(payload.duration));
  if (Number.isFinite(duration) && duration > 0) out.duration = duration;
  const timestamp = Math.round(Number(payload.timestamp));
  out.timestamp = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Math.floor(Date.now() / 1000);
  return out;
};

module.exports = function createLastfm({ app, net, shell, env = process.env, fetchImpl, authTimeoutMs, authPollMs, retryMs } = {}) {
  const userData = () => app.getPath('userData');
  const configFile = () => path.join(userData(), 'lastfm-config.json');
  const sessionFile = () => path.join(userData(), 'lastfm-session.json');
  const queueFile = () => path.join(userData(), 'lastfm-queue.json');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const requestTimeout = REQUEST_TIMEOUT_MS;
  const pollMs = Math.max(1, Number(authPollMs) || AUTH_POLL_MS);
  const timeoutMs = Math.max(1, Number(authTimeoutMs) || AUTH_TIMEOUT_MS);
  const retryDelay = Math.max(1, Number(retryMs) || RETRY_MS);

  let lastError = null;
  let retryTimer = null;
  let flushing = null;
  let authRun = null;

  const readJson = (file, fallback) => {
    try {
      if (!fs.existsSync(file)) return fallback;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return parsed ?? fallback;
    } catch (_) {
      return fallback;
    }
  };
  const writeJson = (file, value) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(value), 'utf8');
      return true;
    } catch (_) {
      return false;
    }
  };

  /* ---------- konfiguracja aplikacji Last.fm (bez kluczy w repo) ---------- */
  const loadConfig = () => {
    let cfg = {};
    const fromUser = readJson(configFile(), null);
    if (fromUser && typeof fromUser === 'object') cfg = fromUser;
    if (!cfg.apiKey || !cfg.apiSecret) {
      const fromApp = readJson(path.join(__dirname, '..', 'lastfm.config.json'), null);
      if (fromApp && typeof fromApp === 'object') cfg = { ...fromApp, ...cfg };
    }
    const envKey = cleanText(env.BLUETUBE_LASTFM_API_KEY || env.LASTFM_API_KEY, 200);
    const envSecret = cleanText(env.BLUETUBE_LASTFM_API_SECRET || env.LASTFM_API_SECRET, 200);
    const fileKey = cleanText(cfg.apiKey, 200);
    const fileSecret = cleanText(cfg.apiSecret, 200);
    const apiKey = envKey || fileKey;
    const apiSecret = envSecret || fileSecret;
    return { apiKey, apiSecret, configured: !!(apiKey && apiSecret), storedApiKey: fileKey, storedSecret: fileSecret };
  };

  // zapis kluczy aplikacji z Ustawień (lokalnie w userData, poza repozytorium)
  const setConfig = (patch) => {
    const cfg = loadConfig();
    const apiKey = cleanText(patch?.apiKey, 200) || cfg.storedApiKey;
    const apiSecret = cleanText(patch?.apiSecret, 200) || cfg.storedSecret;
    if (!apiKey || !apiSecret) return { ok: false, code: 'not_configured', status: status() };
    writeJson(configFile(), { apiKey, apiSecret });
    lastError = null;
    return { ok: true, status: status() };
  };

  /* ---------- sesja (token użytkownika) ---------- */
  const readSession = () => {
    const s = readJson(sessionFile(), null);
    if (s && typeof s === 'object' && typeof s.sessionKey === 'string' && s.sessionKey) return s;
    return null;
  };
  const writeSession = (session) => writeJson(sessionFile(), session);
  const clearSession = () => {
    try { fs.unlinkSync(sessionFile()); } catch (_) {}
  };
  const isConnected = () => loadConfig().configured && !!readSession();

  /* ---------- kolejka scrobbli (przetrwa brak internetu) ---------- */
  const readQueue = () => {
    const q = readJson(queueFile(), []);
    return Array.isArray(q) ? q.filter((it) => it && typeof it === 'object' && it.title && it.artist) : [];
  };
  const writeQueue = (items) => writeJson(queueFile(), items);
  const enqueue = (item) => {
    const q = readQueue();
    q.push(item);
    while (q.length > MAX_QUEUE) q.shift();
    writeQueue(q);
  };

  /* ---------- HTTP do Last.fm ---------- */
  const doFetch = (url, init) => {
    if (typeof fetchImpl === 'function') return fetchImpl(url, init);
    if (typeof net?.fetch === 'function') return net.fetch(url, init);
    return fetch(url, init);
  };

  const apiCall = async (method, params) => {
    const cfg = loadConfig();
    if (!cfg.configured) throw makeError('not_configured', 'Brak kluczy aplikacji Last.fm');
    const all = { ...(params || {}), method, api_key: cfg.apiKey, format: 'json' };
    all.api_sig = signParams(all, cfg.apiSecret);
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(all)) {
      if (v === undefined || v === null) continue;
      body.append(k, String(v));
    }
    let res;
    try {
      res = await doFetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(requestTimeout),
      });
    } catch (error) {
      throw makeError('network', error?.message || 'Błąd sieci');
    }
    let data = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      if (!res.ok) throw makeError('network', `HTTP ${res.status}`);
      throw makeError('api_error', 'Nieprawidłowa odpowiedź Last.fm');
    }
    if (data && data.error) {
      const code = Number(data.error);
      const kind = code === 9 || code === 4 ? 'session'
        : code === 14 || code === 15 ? 'auth_denied'
          : 'api_error';
      throw makeError(kind, data.message || `Last.fm error ${code}`, code);
    }
    if (!res.ok && res.status !== 200) throw makeError('network', `HTTP ${res.status}`);
    return data || {};
  };

  const isRetryable = (error) => {
    if (!error) return false;
    if (error.code === 'network') return true;
    return error.code === 'api_error' && [8, 11, 16, 29].includes(Number(error.lastfmError));
  };

  /* ---------- status ---------- */
  const status = () => {
    const cfg = loadConfig();
    const session = readSession();
    return {
      configured: cfg.configured,
      connected: !!(cfg.configured && session),
      username: session?.username || '',
      apiKey: cfg.storedApiKey || (env.BLUETUBE_LASTFM_API_KEY || env.LASTFM_API_KEY || ''),
      hasSecret: !!(cfg.storedSecret || env.BLUETUBE_LASTFM_API_SECRET || env.LASTFM_API_SECRET),
      pending: readQueue().length,
      lastError,
    };
  };

  /* ---------- logowanie OAuth (przeglądarka + polling getSession) ---------- */
  const connect = () => {
    if (authRun) return authRun;
    authRun = (async () => {
      const cfg = loadConfig();
      if (!cfg.configured) return { ok: false, code: 'not_configured' };
      let token = '';
      try {
        const res = await apiCall('auth.getToken', {});
        token = cleanText(res?.token, 200);
      } catch (error) {
        lastError = error.code || 'auth';
        return { ok: false, code: error.code || 'auth', detail: error.message };
      }
      if (!token) {
        lastError = 'auth';
        return { ok: false, code: 'auth' };
      }
      const url = `${AUTH_URL}?api_key=${encodeURIComponent(cfg.apiKey)}&token=${encodeURIComponent(token)}`;
      try { await shell?.openExternal?.(url); } catch (_) {}

      const deadline = Date.now() + timeoutMs;
      while (Date.now() <= deadline) {
        try {
          const res = await apiCall('auth.getSession', { token });
          const s = res?.session;
          if (s?.key) {
            writeSession({ sessionKey: String(s.key), username: cleanText(s.name, 100), at: Date.now() });
            lastError = null;
            flushQueue().catch(() => {});
            return { ok: true, status: status() };
          }
        } catch (error) {
          const lfm = Number(error?.lastfmError);
          if (lfm === 14) {
            // token jeszcze nie zatwierdzony przez użytkownika w przeglądarce
          } else if (lfm === 15) {
            lastError = 'auth_timeout';
            return { ok: false, code: 'auth_timeout' };
          } else if (error?.code === 'network') {
            // chwilowy brak sieci — próbujemy do końca czasu logowania
          } else {
            lastError = error?.code || 'auth';
            return { ok: false, code: error?.code === 'session' ? 'auth' : (error?.code || 'auth'), detail: error?.message };
          }
        }
        if (Date.now() + pollMs > deadline) break;
        await sleep(pollMs);
      }
      lastError = 'auth_timeout';
      return { ok: false, code: 'auth_timeout' };
    })().finally(() => { authRun = null; });
    return authRun;
  };

  const disconnect = () => {
    clearSession();
    lastError = null;
    return true;
  };

  /* ---------- now playing ---------- */
  const nowPlaying = async (payload) => {
    const item = sanitizeTrack(payload);
    if (!item) return { ok: false, code: 'invalid_track' };
    if (!isConnected()) return { ok: false, code: 'not_connected' };
    const session = readSession();
    const params = { artist: item.artist, track: item.title, sk: session.sessionKey };
    if (item.album) params.album = item.album;
    if (item.duration) params.duration = item.duration;
    try {
      await apiCall('track.updateNowPlaying', params);
      lastError = null;
      return { ok: true };
    } catch (error) {
      lastError = error.code || 'api_error';
      return { ok: false, code: error.code || 'api_error', detail: error.message };
    }
  };

  /* ---------- scrobbling z kolejką offline ---------- */
  const scheduleRetry = () => {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flushQueue().then((res) => {
        if (res && res.pending > 0 && res.queued) scheduleRetry();
      }).catch(() => scheduleRetry());
    }, retryDelay);
    if (typeof retryTimer.unref === 'function') retryTimer.unref();
  };

  const scrobble = async (payload) => {
    const item = sanitizeTrack(payload);
    if (!item) return { ok: false, code: 'invalid_track' };
    if (!isConnected()) return { ok: false, code: 'not_connected' };
    const session = readSession();
    const params = { artist: item.artist, track: item.title, timestamp: item.timestamp, sk: session.sessionKey };
    if (item.album) params.album = item.album;
    if (item.duration) params.duration = item.duration;
    try {
      const res = await apiCall('track.scrobble', params);
      lastError = null;
      const ignored = Number(res?.scrobbles?.['@attr']?.ignored || 0);
      return { ok: true, ignored };
    } catch (error) {
      if (isRetryable(error)) {
        enqueue(item);
        lastError = 'queued';
        scheduleRetry();
        return { ok: false, queued: true, code: 'queued', pending: readQueue().length };
      }
      lastError = error.code || 'api_error';
      return { ok: false, code: error.code || 'api_error', detail: error.message };
    }
  };

  const flushQueue = () => {
    if (flushing) return flushing;
    if (!isConnected()) return Promise.resolve({ ok: false, code: 'not_connected', pending: readQueue().length });
    flushing = (async () => {
      const session = readSession();
      let sent = 0;
      while (true) {
        const queue = readQueue();
        if (!queue.length) break;
        const batch = queue.slice(0, SCRIBBLE_BATCH);
        const params = { sk: session.sessionKey };
        batch.forEach((it, i) => {
          params[`artist[${i}]`] = it.artist;
          params[`track[${i}]`] = it.title;
          params[`timestamp[${i}]`] = String(it.timestamp);
          if (it.album) params[`album[${i}]`] = it.album;
          if (it.duration) params[`duration[${i}]`] = String(it.duration);
        });
        try {
          await apiCall('track.scrobble', params);
          writeQueue(readQueue().slice(batch.length));
          sent += batch.length;
        } catch (error) {
          const retryable = isRetryable(error);
          lastError = retryable ? 'queued' : (error.code || 'api_error');
          if (retryable) scheduleRetry();
          return retryable
            ? { ok: false, queued: true, code: 'queued', pending: readQueue().length, sent }
            : { ok: false, code: error.code || 'api_error', detail: error.message, pending: readQueue().length, sent };
        }
      }
      lastError = null;
      return { ok: true, sent, pending: 0 };
    })().finally(() => { flushing = null; });
    return flushing;
  };

  const init = () => {
    if (!isConnected()) return;
    flushQueue().then((res) => {
      if (res && res.pending > 0 && res.queued) scheduleRetry();
    }).catch(() => {});
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('lastfm:get-status', () => status());
    ipcMain.handle('lastfm:set-config', (_e, patch) => setConfig(patch));
    ipcMain.handle('lastfm:connect', () => connect());
    ipcMain.handle('lastfm:disconnect', () => disconnect());
    ipcMain.handle('lastfm:scrobble', (_e, payload) => scrobble(payload));
    ipcMain.handle('lastfm:flush', () => flushQueue());
    ipcMain.on('lastfm:now-playing', (_e, payload) => { nowPlaying(payload).catch(() => {}); });
  };

  return {
    registerIpc,
    status,
    setConfig,
    connect,
    disconnect,
    nowPlaying,
    scrobble,
    flushQueue,
    init,
    cleanup: () => {
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    },
  };
};

module.exports._internals = { signParams, sanitizeTrack };
