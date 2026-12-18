'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, ok, equal, deepEqual, rejects } = require('./lib/harness');
const root = path.join(__dirname, '..');

const createMedia = require(path.join(root, 'main', 'yt-media.js'));
const { polishStreamError, ytdlpErrorText, pickAudioUrl, parseDownloadName } = createMedia._internals;

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test(37, 'yt-media: polishStreamError tłumaczy typowe błędy yt-dlp', () => {
  equal(polishStreamError(''), 'Nie udało się pobrać strumienia audio.');
  ok(/niedostępny/.test(polishStreamError('ERROR: This video is unavailable')));
  ok(/niedostępny/.test(polishStreamError('Video unavailable')));
  ok(/zalogowania/.test(polishStreamError('Sign in to confirm you are not a bot')));
  ok(/zalogowania/.test(polishStreamError('This video is age-restricted')));
  ok(/Brak dostępnego formatu/.test(polishStreamError('Requested format is not available')));
  ok(/nie odpowiedział na czas/.test(polishStreamError('socket timed out')));
  ok(/nie odpowiedział na czas/.test(polishStreamError('process killed')));
  ok(/Node\.js 22/.test(polishStreamError('JavaScript runtime ejs not found')) || /Node\.js/.test(polishStreamError('No JS runtime')));
  equal(polishStreamError('jakiś inny błąd'), 'jakiś inny błąd');
  equal(polishStreamError(null), 'Nie udało się pobrać strumienia audio.');
});

test(38, 'yt-media: ytdlpErrorText wybiera linię ERROR, ostatnią linię, timeout i komunikat ogólny', () => {
  equal(ytdlpErrorText({ stderr: 'WARNING: coś\nERROR: Video unavailable\nDodatkowy tekst', stdout: '' }), 'Video unavailable');
  equal(ytdlpErrorText({ stderr: '', stdout: 'pierwsza\nostatnia linia\n' }), 'ostatnia linia');
  equal(ytdlpErrorText({ stderr: '', stdout: '', killed: true }), 'timeout — YouTube nie odpowiedział na czas');
  equal(ytdlpErrorText({ stderr: '', stdout: '', signal: 'SIGKILL' }), 'timeout — YouTube nie odpowiedział na czas');
  equal(ytdlpErrorText({ message: 'Command failed: yt-dlp -g https://...' }), 'yt-dlp zakończył się błędem');
  equal(ytdlpErrorText({ stderr: 'ERROR:   coś złego   ' }), 'coś złego');
});

test(39, 'yt-media: pickAudioUrl wybiera najlepszy bitrate, omija signatureCipher i respektuje limit', () => {
  const song = {
    streamingData: {
      formats: [{ url: 'video-url', mimeType: 'video/mp4', bitrate: 999000 }],
      adaptiveFormats: [
        { url: 'a-128', mimeType: 'audio/mp4', bitrate: 128000 },
        { url: 'a-256', mimeType: 'audio/mp4', bitrate: 256000 },
        { url: 'a-320-webm', mimeType: 'audio/webm', bitrate: 320000 },
        { url: 'a-cipher', mimeType: 'audio/mp4', bitrate: 512000, signatureCipher: 'x' },
        { url: 'a-64', mimeType: 'audio/mp4', bitrate: 64000 },
      ],
    },
  };
  equal(pickAudioUrl(song), 'a-256', 'domyślnie najwyższy m4a bez cipher');
  equal(pickAudioUrl(song, 128), 'a-128');
  equal(pickAudioUrl(song, 256), 'a-256');
  equal(pickAudioUrl(song, 48), 'a-64', 'brak formatu <= limitu -> najniższy dostępny');
  // fallback: tylko webm audio bez m4a
  const webmOnly = { streamingData: { adaptiveFormats: [{ url: 'w1', mimeType: 'audio/webm', bitrate: 160000 }, { url: 'w2', mimeType: 'audio/webm', bitrate: 90000 }] } };
  equal(pickAudioUrl(webmOnly), 'w1');
  equal(pickAudioUrl(webmOnly, 100), 'w2');
  // playerResponse + brak audio -> używa formatów wideo
  equal(pickAudioUrl({ playerResponse: { streamingData: { formats: [{ url: 'v1', mimeType: 'video/mp4', bitrate: 500000 }] } } }), 'v1');
  equal(pickAudioUrl({}), '');
  equal(pickAudioUrl(null), '');
  equal(pickAudioUrl({ streamingData: { adaptiveFormats: [{ mimeType: 'audio/mp4', bitrate: 1000 }, { url: 'x', signatureCipher: 'y' }] } }), '');
});

test(40, 'yt-media: parseDownloadName wyciąga tytuł i videoId z nazwy pliku', () => {
  deepEqual(parseDownloadName('Utwór [aaaaaaaaaaa].mp3'), { title: 'Utwór', videoId: 'aaaaaaaaaaa' });
  deepEqual(parseDownloadName('Utwór [z nawiasem] [bbbbbbbbbbb].MP3'), { title: 'Utwór [z nawiasem]', videoId: 'bbbbbbbbbbb' });
  deepEqual(parseDownloadName('Bez id.mp3'), { title: 'Bez id', videoId: '' });
  deepEqual(parseDownloadName('.mp3'), { title: '.mp3', videoId: '' });
  const noTitle = parseDownloadName('[ccccccccccc].mp3');
  equal(noTitle.videoId, 'ccccccccccc');
  ok(noTitle.title.length > 0);
  deepEqual(parseDownloadName('Sam tytuł'), { title: 'Sam tytuł', videoId: '' });
});

function setupMedia(ops = {}) {
  const ipc = new Map();
  const musicDir = ops.musicDir || tmp('bt-music-');
  const app = { getPath: (name) => (name === 'music' ? musicDir : tmp('bt-other-')) };
  const factory = ops.factory || createMedia;
  const media = factory({
    app,
    net: ops.net || { fetch: async () => { throw new Error('net off'); } },
    shell: { openPath: async () => '', trashItem: async () => {} },
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    getMainWindow: () => null,
    getAuthFilePath: () => path.join(tmp('bt-auth-'), 'account.json'),
    getClient: ops.getClient,
    loginUserAgent: 'UA-TEST',
  });
  media.registerIpc({ handle: (ch, fn) => ipc.set(ch, fn) });
  const invoke = (ch, ...args) => ipc.get(ch)(null, ...args);
  return { media, ipc, invoke, musicDir };
}

test(41, 'yt-media: IPC yt:stream i yt:download odrzucają nieprawidłowy videoId', async () => {
  const { invoke } = setupMedia();
  await rejects(() => invoke('yt:stream', 'zle'), /Nieprawidłowy identyfikator utworu/);
  await rejects(() => invoke('yt:stream', ''), /Nieprawidłowy identyfikator utworu/);
  await rejects(() => invoke('yt:download', { videoId: 'zle', title: 'X' }), /Brak videoId/);
  await rejects(() => invoke('yt:download', null), /Brak videoId/);
  equal(await invoke('yt:stream-invalidate', 'aaaaaaaaaaa'), true);
});

test(42, 'yt-media: yt:download-delete blokuje ścieżki poza folderem pobrań', async () => {
  const { invoke } = setupMedia();
  await rejects(() => invoke('yt:download-delete', 'C:\\Windows\\System32\\calc.exe'), /Nieprawidłowa ścieżka/);
  await rejects(() => invoke('yt:download-delete', ''), /Nieprawidłowa ścieżka/);
  await rejects(() => invoke('yt:download-delete', null), /Nieprawidłowa ścieżka/);
  await rejects(() => invoke('yt:download-delete', path.join(os.tmpdir(), 'x.mp3')), /Nieprawidłowa ścieżka/);
});

test(43, 'yt-media: yt:downloads listuje tylko MP3 z folderu, parsuje nazwy i sortuje od najnowszych', async () => {
  const musicDir = tmp('bt-music-');
  const dir = path.join(musicDir, 'bluetube');
  fs.mkdirSync(dir, { recursive: true });
  const f1 = path.join(dir, 'Starszy [aaaaaaaaaaa].mp3');
  const f2 = path.join(dir, 'Nowszy [bbbbbbbbbbb].mp3');
  const f3 = path.join(dir, 'Bez id.mp3');
  const other = path.join(dir, 'notatka.txt');
  fs.writeFileSync(f1, 'a');
  fs.writeFileSync(f2, 'bb');
  fs.writeFileSync(f3, 'ccc');
  fs.writeFileSync(other, 'x');
  const old = new Date(2020, 0, 1);
  const mid = new Date(2021, 0, 1);
  const now = new Date(2022, 0, 1);
  fs.utimesSync(f1, old, old);
  fs.utimesSync(f2, mid, mid);
  fs.utimesSync(f3, now, now);
  const { invoke } = setupMedia({ musicDir });
  const list = await invoke('yt:downloads');
  equal(list.length, 3);
  deepEqual(list.map((x) => x.title), ['Bez id', 'Nowszy', 'Starszy']);
  equal(list[1].videoId, 'bbbbbbbbbbb');
  equal(list[0].videoId, '');
  equal(list[0].size, 3);
  ok(list[0].url.startsWith('file:///'));
  ok(list[1].file.endsWith('Nowszy [bbbbbbbbbbb].mp3'));
  // pusty/nieistniejący folder
  const { invoke: invEmpty } = setupMedia({ musicDir: tmp('bt-music-') });
  deepEqual(await invEmpty('yt:downloads'), []);
});

test(44, 'yt-media: stats zwraca poprawny kształt i cleanup działa bez błędów', () => {
  const { media } = setupMedia();
  const s = media.stats();
  equal(typeof s.streams, 'number');
  equal(typeof s.inflight, 'number');
  equal(typeof s.failures, 'number');
  ok('jsRuntime' in s);
  media.cleanup();
  media.dropCookieCache();
});

test(45, 'yt-media: yt:stream używa sprawdzonego adresu z API, gdy yt-dlp zawiedzie', async () => {
  // Wymuszamy szybki fallback: podstawiamy execFile, żeby yt-dlp od razu zwracał błąd.
  const cp = require('child_process');
  const modPath = path.join(root, 'main', 'yt-media.js');
  const freshRequire = (mockExec) => {
    const cacheKey = require.resolve(modPath);
    const origExec = cp.execFile;
    delete require.cache[cacheKey];
    if (mockExec) cp.execFile = mockExec;
    try { return require(modPath); } finally { cp.execFile = origExec; }
  };
  const mockFail = (_cmd, _args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const err = new Error('mock yt-dlp failure');
    err.stderr = 'ERROR: mock yt-dlp failure';
    process.nextTick(() => cb(err, '', err.stderr));
  };
  const fetched = [];
  const net = {
    fetch: async (url) => {
      fetched.push(url);
      return { ok: true, status: 206 };
    },
  };
  const { invoke } = setupMedia({
    factory: freshRequire(mockFail),
    net,
    getClient: async () => ({
      getSong: async () => ({
        streamingData: {
          adaptiveFormats: [{ url: 'https://rr1.googlevideo.com/audio?itag=140', mimeType: 'audio/mp4', bitrate: 128000 }],
        },
      }),
    }),
  });
  const id = 'ddddddddddd';
  const url = await invoke('yt:stream', id, 128);
  equal(url, 'https://rr1.googlevideo.com/audio?itag=140');
  ok(fetched.some((u) => u.includes('googlevideo')), 'adres z API ma być sprawdzony jednym żądaniem Range');
  const before = fetched.length;
  equal(await invoke('yt:stream', id, 128), url);
  equal(fetched.length, before, 'cache strumienia musi działać');
  await invoke('yt:stream-invalidate', id);
  equal(await invoke('yt:stream', id, 128), url);
  ok(fetched.length > before, 'po invalidate adres musi być pobrany ponownie');
  equal(await invoke('yt:stream-prefetch', '', 128), true);

  // gdy i yt-dlp, i API zawiodą, błąd jest przetłumaczony i trafia do cooldownu
  const fresh2 = freshRequire((_cmd, _args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const err = new Error('mock');
    err.stderr = 'ERROR: This video is unavailable';
    process.nextTick(() => cb(err, '', err.stderr));
  });
  const failInvoke = setupMedia({
    factory: fresh2,
    net: { fetch: async () => ({ ok: false, status: 403 }) },
    getClient: async () => ({ getSong: async () => ({ streamingData: { adaptiveFormats: [{ url: 'https://rr1.googlevideo.com/x', mimeType: 'audio/mp4', bitrate: 128000 }] } }) }),
  }).invoke;
  await rejects(() => failInvoke('yt:stream', 'eeeeeeeeeee', 128), /niedostępny/);
  await rejects(() => failInvoke('yt:stream', 'eeeeeeeeeee', 128), /niedostępny/);
});
