'use strict';
/* bluetube music — integracja ListenBrainz: token użytkownika, now playing,
 * scrobbling z kolejką offline i trwałym zapisem połączenia.
 * Token zapisuje się tylko lokalnie w <userData>/listenbrainz-session.json.
 * API: https://listenbrainz.org/docs/api/ (validate-token, submit-listens).
 */

const fs = require('fs');
const path = require('path');

const API_URL = 'https://api.listenbrainz.org/1/';
const REQUEST_TIMEOUT_MS = 12000;
const RETRY_MS = 60 * 1000;
const MAX_QUEUE = 500;
const SCROBBLE_BATCH = 50;

const makeError = (code, message, status) => {
  const err = new Error(message || code);
  err.code = code;
  if (status !== undefined) err.httpStatus = status;
  return err;
};

const cleanText = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// token bywa kopiowany z prefiksem "Token ", cudzysłowami albo spacjami
const cleanToken = (value) => cleanText(value, 500)
  .replace(/^["']+|["']+$/g, '')
  .replace(/^authorization\s*:\s*/i, '')
  .replace(/^token\s+/i, '')
  .replace(/^["']+|["']+$/g, '')
  .trim();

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

module.exports = function createListenbrainz({ app, net, fetchImpl, version, retryMs } = {}) {
  const userData = () => app.getPath('userData');
  const sessionFile = () => path.join(userData(), 'listenbrainz-session.json');
  const queueFile = () => path.join(userData(), 'listenbrainz-queue.json');
  const retryDelay = Math.max(1, Number(retryMs) || RETRY_MS);
  const clientVersion = String(version || (typeof app?.getVersion === 'function' ? app.getVersion() : '') || '');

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

  /* ---------- sesja (token + nazwa użytkownika) ---------- */
  const readSession = () => {
    const s = readJson(sessionFile(), null);
    if (s && typeof s === 'object' && typeof s.token === 'string' && s.token) return s;
    return null;
  };
  const writeSession = (session) => writeJson(sessionFile(), session);
  const clearSession = () => {
    try { fs.unlinkSync(sessionFile()); } catch (_) {}
  };
  const isConnected = () => !!readSession();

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

  /* ---------- HTTP do ListenBrainz ---------- */
  const doFetch = (url, init) => {
    if (typeof fetchImpl === 'function') return fetchImpl(url, init);
    if (typeof net?.fetch === 'function') return net.fetch(url, init);
    return fetch(url, init);
  };

  const apiCall = async (path, { method = 'GET', token, body } = {}) => {
    const headers = { Authorization: `Token ${token}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await doFetch(API_URL + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw makeError('network', error?.message || 'Błąd sieci');
    }
    let data = null;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      if (!res.ok) throw makeError(res.status === 401 ? 'invalid_token' : res.status === 429 ? 'rate_limited' : 'network', `HTTP ${res.status}`, res.status);
      throw makeError('api_error', 'Nieprawidłowa odpowiedź ListenBrainz');
    }
    if (res.status === 401) {
      if (/verified email/i.test(String(data?.error || ''))) throw makeError('email_unverified', data?.error || 'Konto MetaBrainz nie ma potwierdzonego e-maila', res.status);
      throw makeError('invalid_token', data?.error || 'Nieprawidłowy token', res.status);
    }
    if (res.status === 429) throw makeError('rate_limited', data?.error || 'Zbyt wiele zapytań', res.status);
    if (!res.ok) throw makeError('api_error', data?.error || `HTTP ${res.status}`, res.status);
    return data || {};
  };

  const trackMetadata = (item) => {
    const md = { artist_name: item.artist, track_name: item.title };
    if (item.album) md.release_name = item.album;
    const info = {
      media_player: 'bluetube music',
      submission_client: 'bluetube music',
    };
    if (clientVersion) info.submission_client_version = clientVersion;
    if (item.duration) info.duration_ms = item.duration * 1000;
    md.additional_info = info;
    return md;
  };

  const listenOf = (item) => ({ listened_at: item.timestamp, track_metadata: trackMetadata(item) });

  /* ---------- status ---------- */
  const status = () => {
    const session = readSession();
    return {
      connected: !!session,
      username: session?.username || '',
      pending: readQueue().length,
      lastError,
    };
  };

  /* ---------- łączenie: sprawdź token i zapisz ---------- */
  const connect = (tokenInput) => {
    if (authRun) return authRun;
    authRun = (async () => {
      const token = cleanToken(typeof tokenInput === 'string' ? tokenInput : tokenInput?.token);
      if (!token) return { ok: false, code: 'missing_token' };
      try {
        const res = await apiCall('validate-token', { token });
        if (!res?.valid || !res?.user_name) throw makeError('invalid_token', 'Nieprawidłowy token');
        writeSession({ token, username: cleanText(res.user_name, 100), at: Date.now() });
        lastError = null;
        flushQueue().catch(() => {});
        return { ok: true, status: status() };
      } catch (error) {
        lastError = error.code || 'api_error';
        return { ok: false, code: error.code || 'api_error', detail: error.message };
      }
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
    const session = readSession();
    if (!session) return { ok: false, code: 'not_connected' };
    try {
      await apiCall('submit-listens', {
        method: 'POST',
        token: session.token,
        body: { listen_type: 'playing_now', payload: [{ track_metadata: trackMetadata(item) }] },
      });
      lastError = null;
      return { ok: true };
    } catch (error) {
      lastError = error.code || 'api_error';
      return { ok: false, code: error.code || 'api_error', detail: error.message };
    }
  };

  /* ---------- scrobbling z kolejką offline ---------- */
  const isRetryable = (error) => {
    if (!error) return false;
    if (error.code === 'network' || error.code === 'rate_limited' || error.code === 'email_unverified') return true;
    return error.code === 'api_error' && Number(error.httpStatus) >= 500;
  };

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
    const session = readSession();
    if (!session) return { ok: false, code: 'not_connected' };
    try {
      await apiCall('submit-listens', {
        method: 'POST',
        token: session.token,
        body: { listen_type: 'single', payload: [listenOf(item)] },
      });
      lastError = null;
      return { ok: true };
    } catch (error) {
      if (isRetryable(error)) {
        enqueue(item);
        lastError = error.code === 'email_unverified' ? 'email_unverified' : 'queued';
        scheduleRetry();
        return { ok: false, queued: true, code: lastError, pending: readQueue().length };
      }
      lastError = error.code || 'api_error';
      return { ok: false, code: error.code || 'api_error', detail: error.message };
    }
  };

  const flushQueue = () => {
    if (flushing) return flushing;
    const session = readSession();
    if (!session) return Promise.resolve({ ok: false, code: 'not_connected', pending: readQueue().length });
    flushing = (async () => {
      let sent = 0;
      while (true) {
        const queue = readQueue();
        if (!queue.length) break;
        const batch = queue.slice(0, SCROBBLE_BATCH);
        try {
          await apiCall('submit-listens', {
            method: 'POST',
            token: session.token,
            body: { listen_type: 'import', payload: batch.map(listenOf) },
          });
          writeQueue(readQueue().slice(batch.length));
          sent += batch.length;
        } catch (error) {
          const retryable = isRetryable(error);
          const queueCode = error.code === 'email_unverified' ? 'email_unverified' : 'queued';
          lastError = retryable ? queueCode : (error.code || 'api_error');
          if (retryable) scheduleRetry();
          return retryable
            ? { ok: false, queued: true, code: queueCode, pending: readQueue().length, sent }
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
    ipcMain.handle('lb:get-status', () => status());
    ipcMain.handle('lb:connect', (_e, token) => connect(token));
    ipcMain.handle('lb:disconnect', () => disconnect());
    ipcMain.handle('lb:scrobble', (_e, payload) => scrobble(payload));
    ipcMain.handle('lb:flush', () => flushQueue());
    ipcMain.on('lb:now-playing', (_e, payload) => { nowPlaying(payload).catch(() => {}); });
  };

  return {
    registerIpc,
    status,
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

module.exports._internals = { sanitizeTrack };
