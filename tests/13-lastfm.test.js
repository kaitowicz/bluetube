'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { test, ok, equal, deepEqual } = require('./lib/harness');
const { loadScripts } = require('./lib/env');
const root = path.join(__dirname, '..');

const createLastfm = require(path.join(root, 'main', 'lastfm.js'));
const { signParams, sanitizeTrack } = createLastfm._internals;
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function setup(ops = {}) {
  const userData = ops.userData || tmp('bt-lastfm-');
  const calls = [];
  const opened = [];
  let handler = ops.handler || (async (method, params) => ({ ok: true }));
  const fetchImpl = async (url, init) => {
    const params = Object.fromEntries(new URLSearchParams(init.body));
    const method = params.method;
    calls.push({ url, method, params });
    const out = await handler(method, params, calls.length);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(out),
    };
  };
  const lastfm = createLastfm({
    app: { getPath: () => userData },
    net: { fetch: fetchImpl },
    shell: { openExternal: (u) => { opened.push(u); } },
    env: ops.env === undefined ? { BLUETUBE_LASTFM_API_KEY: 'KEY123', BLUETUBE_LASTFM_API_SECRET: 'SECRET456' } : ops.env,
    fetchImpl,
    authPollMs: ops.authPollMs || 1,
    authTimeoutMs: ops.authTimeoutMs || 200,
    retryMs: ops.retryMs || 50,
  });
  return {
    lastfm, userData, calls, opened,
    setHandler: (fn) => { handler = fn; },
  };
}

test(97, 'lastfm: podpis api_sig sortuje klucze, pomija format/api_sig i używa sekretu', () => {
  const sig = signParams({ method: 'auth.getToken', api_key: 'KEY', format: 'json', api_sig: 'x' }, 'SEC');
  const expected = crypto.createHash('md5').update('api_keyKEYmethodauth.getTokenSEC').digest('hex');
  equal(sig, expected);
  equal(signParams({ b: '', a: '1' }, 'S'), crypto.createHash('md5').update('a1S').digest('hex'));
});

test(98, 'lastfm: bez skonfigurowanych kluczy aplikacja działa normalnie (status connected=false, connect zwraca not_configured)', async () => {
  const s = setup({ env: {} });
  const st = await s.lastfm.status();
  equal(st.configured, false);
  equal(st.connected, false);
  const res = await s.lastfm.connect();
  equal(res.ok, false);
  equal(res.code, 'not_configured');
  equal((await s.lastfm.scrobble({ title: 'T', artist: 'A' })).code, 'not_connected');
  equal((await s.lastfm.nowPlaying({ title: 'T', artist: 'A' })).code, 'not_connected');
  equal(s.calls.length, 0);
});

test(99, 'lastfm: connect otwiera przeglądarkę z tokenem, czeka na autoryzację i zapisuje sesję lokalnie', async () => {
  let sessionCalls = 0;
  const s = setup({
    handler: async (method) => {
      if (method === 'auth.getToken') return { token: 'TOK1' };
      if (method === 'auth.getSession') {
        sessionCalls++;
        if (sessionCalls < 2) return { error: 14, message: 'Token has not been authorized yet' };
        return { session: { name: 'jan', key: 'SK_KEY' } };
      }
      return {};
    },
  });
  const res = await s.lastfm.connect();
  equal(res.ok, true);
  equal(res.status.username, 'jan');
  equal(res.status.connected, true);
  ok(s.opened[0].startsWith('https://www.last.fm/api/auth/?api_key=KEY123&token=TOK1'), s.opened[0]);
  // api_sig obecny w każdym żądaniu
  ok(s.calls.every((c) => /^[a-f0-9]{32}$/.test(c.params.api_sig || '')));
  const file = path.join(s.userData, 'lastfm-session.json');
  ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  equal(saved.sessionKey, 'SK_KEY');
  equal(saved.username, 'jan');
  // po restarcie sesja nadal jest aktywna
  const s2 = setup({ userData: s.userData });
  equal((await s2.lastfm.status()).connected, true);
});

test(100, 'lastfm: connect zwraca czytelny kod błędu przy timeoucie logowania', async () => {
  const s = setup({
    authPollMs: 5,
    authTimeoutMs: 20,
    handler: async (method) => {
      if (method === 'auth.getToken') return { token: 'TOK' };
      return { error: 14, message: 'pending' };
    },
  });
  const res = await s.lastfm.connect();
  equal(res.ok, false);
  equal(res.code, 'auth_timeout');
  equal((await s.lastfm.status()).connected, false);
});

test(101, 'lastfm: nowPlaying wysyła tytuł, artystę, album i czas trwania z podpisem', async () => {
  const s = setup({
    handler: async (method) => {
      if (method === 'auth.getSession') return { session: { name: 'u', key: 'SK' } };
      if (method === 'auth.getToken') return { token: 'T' };
      return {};
    },
  });
  await s.lastfm.connect();
  s.calls.length = 0;
  const res = await s.lastfm.nowPlaying({ title: 'Song', artist: 'Artist', album: 'Album', duration: 215.4, timestamp: 100 });
  equal(res.ok, true);
  equal(s.calls[0].method, 'track.updateNowPlaying');
  equal(s.calls[0].params.sk, 'SK');
  equal(s.calls[0].params.artist, 'Artist');
  equal(s.calls[0].params.track, 'Song');
  equal(s.calls[0].params.album, 'Album');
  equal(s.calls[0].params.duration, '215');
  // brak metadanych -> nie wysyła
  s.calls.length = 0;
  equal((await s.lastfm.nowPlaying({ title: 'Song' })).code, 'invalid_track');
  equal(s.calls.length, 0);
});

test(102, 'lastfm: scrobble offline trafia do kolejki, a po powrocie sieci wysyła się i czyści kolejkę', async () => {
  const s = setup({
    handler: async (method) => {
      if (method === 'auth.getSession') return { session: { name: 'u', key: 'SK' } };
      if (method === 'auth.getToken') return { token: 'T' };
      return {};
    },
  });
  await s.lastfm.connect();
  s.calls.length = 0;
  s.setHandler(async () => { throw new Error('offline'); });
  const res = await s.lastfm.scrobble({ title: 'Queue me', artist: 'Art', album: 'Alb', duration: 200, timestamp: 123456 });
  equal(res.ok, false);
  equal(res.queued, true);
  equal(res.code, 'queued');
  const qfile = path.join(s.userData, 'lastfm-queue.json');
  const queued = JSON.parse(fs.readFileSync(qfile, 'utf8'));
  equal(queued.length, 1);
  equal(queued[0].title, 'Queue me');
  equal(queued[0].timestamp, 123456);
  equal((await s.lastfm.status()).pending, 1);

  s.calls.length = 0;
  s.setHandler(async () => ({ scrobbles: { '@attr': { ignored: 0 } } }));
  const flushed = await s.lastfm.flushQueue();
  equal(flushed.ok, true);
  equal(flushed.sent, 1);
  equal(flushed.pending, 0);
  equal(s.calls[0].method, 'track.scrobble');
  equal(s.calls[0].params['artist[0]'], 'Art');
  equal(s.calls[0].params['track[0]'], 'Queue me');
  equal(s.calls[0].params['album[0]'], 'Alb');
  equal(s.calls[0].params['duration[0]'], '200');
  equal(s.calls[0].params['timestamp[0]'], '123456');
  deepEqual(JSON.parse(fs.readFileSync(qfile, 'utf8')), []);
  s.lastfm.cleanup();
});

test(103, 'lastfm: scrobble online wysyła metadane, a błąd sesji nie ląduje w kolejce', async () => {
  const s = setup({
    handler: async (method) => {
      if (method === 'auth.getSession') return { session: { name: 'u', key: 'SK' } };
      if (method === 'auth.getToken') return { token: 'T' };
      if (method === 'track.scrobble') return { scrobbles: { '@attr': { ignored: 0 } } };
      return {};
    },
  });
  await s.lastfm.connect();
  s.calls.length = 0;
  const okRes = await s.lastfm.scrobble({ title: 'On', artist: 'Line', timestamp: 999 });
  equal(okRes.ok, true);
  equal(s.calls[0].method, 'track.scrobble');
  equal(s.calls[0].params.timestamp, '999');

  s.setHandler(async () => ({ error: 9, message: 'Invalid session key' }));
  const bad = await s.lastfm.scrobble({ title: 'X', artist: 'Y', timestamp: 1000 });
  equal(bad.ok, false);
  equal(bad.queued, undefined);
  equal(bad.code, 'session');
  equal((await s.lastfm.status()).pending, 0);
});

test(105, 'lastfm: klucze API z Ustawień zapisują się lokalnie, a status nie ujawnia sekretu', async () => {
  const s = setup({ env: {} });
  equal((await s.lastfm.status()).configured, false);
  const bad = s.lastfm.setConfig({ apiKey: 'K' });
  equal(bad.ok, false);
  equal(bad.code, 'not_configured');
  const saved = s.lastfm.setConfig({ apiKey: 'UI_KEY', apiSecret: 'UI_SECRET' });
  equal(saved.ok, true);
  equal(saved.status.configured, true);
  equal(saved.status.apiKey, 'UI_KEY');
  equal(saved.status.hasSecret, true);
  ok(!('apiSecret' in saved.status), 'status nie może zwracać sekretu');
  const file = path.join(s.userData, 'lastfm-config.json');
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  equal(onDisk.apiKey, 'UI_KEY');
  equal(onDisk.apiSecret, 'UI_SECRET');
  // zmiana tylko klucza publicznego zachowuje zapisany sekret
  const kept = s.lastfm.setConfig({ apiKey: 'UI_KEY2', apiSecret: '' });
  equal(kept.ok, true);
  equal(kept.status.apiKey, 'UI_KEY2');
  equal(kept.status.hasSecret, true);
  // po restarcie klucze są nadal skonfigurowane
  const s2 = setup({ userData: s.userData, env: {} });
  equal((await s2.lastfm.status()).configured, true);
});

test(104, 'lastfm: disconnect usuwa token, a UI ma polskie i angielskie napisy Last.fm', async () => {
  const s = setup({
    handler: async (method) => {
      if (method === 'auth.getSession') return { session: { name: 'u', key: 'SK' } };
      if (method === 'auth.getToken') return { token: 'T' };
      return {};
    },
  });
  await s.lastfm.connect();
  ok(fs.existsSync(path.join(s.userData, 'lastfm-session.json')));
  equal(await s.lastfm.disconnect(), true);
  ok(!fs.existsSync(path.join(s.userData, 'lastfm-session.json')));
  equal((await s.lastfm.status()).connected, false);
  equal(sanitizeTrack({ title: '  A  ', artist: ' B ' }).title, 'A');

  const keys = ['setLastfm', 'setLastfmConnect', 'setLastfmDisconnect', 'setLastfmConnected', 'setLastfmDisconnected', 'setLastfmApiKey', 'setLastfmApiSecret', 'setLastfmSaveKeys', 'setLastfmKeysSaved', 'lastfmErrNetwork', 'lastfmErrAuth', 'lastfmErrQueued', 'lastfmErrNotConfigured'];
  for (const lang of ['pl', 'en']) {
    const env = loadScripts(['renderer/settings.js', 'renderer/i18n.js'], {
      globals: { navigator: { language: lang } },
      localStorage: { getItem: (k) => (k === 'bluetube:settings' ? JSON.stringify({ lang }) : null), setItem() {}, removeItem() {} },
    });
    for (const key of keys) {
      ok(env.t(key) && env.t(key) !== key, `brak napisu ${key} (${lang})`);
    }
  }
});

test(106, 'lastfm: parser ID3 czyta tytuł, artystę i album z lokalnego MP3', () => {
  const createMedia = require(path.join(root, 'main', 'yt-media.js'));
  const { parseId3 } = createMedia._internals;
  const frame = (id, text) => {
    const payload = Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')]);
    const head = Buffer.alloc(10);
    head.write(id, 0, 4, 'latin1');
    head.writeUInt32BE(payload.length, 4);
    return Buffer.concat([head, payload]);
  };
  const body = Buffer.concat([
    frame('TIT2', 'Lokalny utwór'),
    frame('TPE1', 'Wykonawca'),
    frame('TALB', 'Album Testowy'),
  ]);
  const size = body.length;
  const header = Buffer.from([
    0x49, 0x44, 0x33, 0x03, 0x00, 0x00,
    (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f,
  ]);
  const file = path.join(tmp('bt-id3-'), 'test.mp3');
  fs.writeFileSync(file, Buffer.concat([header, body, Buffer.alloc(32)]));
  const tags = parseId3(file);
  equal(tags.title, 'Lokalny utwór');
  equal(tags.artist, 'Wykonawca');
  equal(tags.album, 'Album Testowy');
  deepEqual(parseId3(path.join(tmp('bt-id3-'), 'brak.mp3')), {});
});
