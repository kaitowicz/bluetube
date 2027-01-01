'use strict';
/* bluetube music — media: strumień audio (yt-dlp + fallback API) i pobieranie MP3 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { pathToFileURL, fileURLToPath } = require('url');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const STREAM_TTL_MS = 5 * 60 * 60 * 1000;
const STREAM_CACHE_MAX = 120;
const FAIL_COOLDOWN_MS = 5000;
// błędy sieciowe są chwilowe — nie blokujemy nimi utworu na stałe
const TRANSIENT_ERROR_RE = /timeout|timed out|nie odpowiedział na czas|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|getaddrinfo|network|fetch failed|socket|aborted/i;
const STREAM_TOTAL_TIMEOUT_MS = 150000;
const VIDEO_ID_RE = /^[\w-]{11}$/;

const BIN_DIRS = [path.join(process.resourcesPath || '', 'bin'), path.join(__dirname, '..', 'vendor', 'bin')];
const findBin = (name) => BIN_DIRS.map((d) => path.join(d, name)).find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } }) || null;

// Tłumaczy typowe błędy yt-dlp na krótki komunikat dla użytkownika.
const polishStreamError = (text) => {
  const msg = String(text || '');
  if (!msg) return 'Nie udało się pobrać strumienia audio.';
  if (/format is not available|Requested format/i.test(msg)) {
    return 'Brak dostępnego formatu audio dla tego utworu.';
  }
  if (/This video is unavailable|Video unavailable|not available/i.test(msg)) {
    return 'Ten utwór jest niedostępny (usunięty, prywatny lub zablokowany w Twoim kraju).';
  }
  if (/Sign in to confirm|not a bot|confirm your age|age-restricted/i.test(msg)) {
    return 'YouTube wymaga zalogowania. Zaloguj się ponownie i spróbuj jeszcze raz.';
  }
  if (/timed? ?out|ETIMEDOUT|ESOCKETTIMEDOUT|killed/i.test(msg)) {
    return 'YouTube nie odpowiedział na czas. Spróbuj ponownie.';
  }
  if (/Unable to download webpage|Failed to resolve|getaddrinfo|ECONN|ENOTFOUND|network|Connection reset|Remote end closed/i.test(msg)) {
    return 'Nie udało się połączyć z YouTube. Sprawdź połączenie z internetem i spróbuj ponownie.';
  }
  if (/JavaScript runtime|JS runtime|ejs/i.test(msg)) {
    return 'Brak runtime JavaScript dla yt-dlp. Zainstaluj Node.js 22+ i spróbuj ponownie.';
  }
  return msg;
};

/* Wyciąga prawdziwą przyczynę z błędu yt-dlp. execFile ubity przez timeout
   nie ma stderr — wtedy mówimy wprost, że to timeout, zamiast wklejać całe
   polecenie do UI. */
const ytdlpErrorText = (err) => {
  const stderr = String(err?.stderr || '');
  const stdout = String(err?.stdout || '');
  const raw = stderr.trim() ? stderr : stdout;
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errLine = [...lines].reverse().find((l) => /^ERROR:/i.test(l));
  if (errLine) return errLine.replace(/^ERROR:\s*/i, '');
  if (lines.length) return lines[lines.length - 1];
  if (err?.killed || err?.signal) return 'timeout — YouTube nie odpowiedział na czas';
  return String(err?.message || err).replace(/^Command failed:.*$/s, 'yt-dlp zakończył się błędem');
};

const AUDIO_BITRATE_CAPS = [48, 64, 96, 128, 160, 256];
// YouTube podaje realne bitrate'y lekko ponad progi (np. 130 kb/s dla pary 128),
// więc próg dostaje 10% zapasu — inaczej wybór jakości przeskakiwał o tier w górę.
const BITRATE_TOLERANCE = 1.1;
const formatBitrate = (f) => Number(f.bitrate || f.averageBitrate || 0);

const pickAudioUrl = (song, maxAbr = null) => {
  const sd = song?.streamingData || song?.playerResponse?.streamingData || {};
  const formats = [...(sd.adaptiveFormats || []), ...(sd.formats || [])].filter((f) => f && f.url && !f.signatureCipher);
  const audio = formats.filter((f) => !f.mimeType || /^audio/i.test(f.mimeType));
  const list = audio.length ? audio : formats;
  if (!list.length) return '';
  if (maxAbr !== null) {
    const sorted = [...list].sort((a, b) => formatBitrate(a) - formatBitrate(b));
    const cap = maxAbr * 1000 * BITRATE_TOLERANCE;
    const capped = sorted.filter((f) => formatBitrate(f) <= cap);
    return (capped[capped.length - 1] || sorted[0]).url || '';
  }
  list.sort((a, b) => formatBitrate(b) - formatBitrate(a));
  const m4a = list.find((f) => /m4a|mp4/i.test(f.mimeType || ''));
  return (m4a || list[0]).url || '';
};

const normalizeAudioBitrate = (value) => {
  const bitrate = Number(value);
  return AUDIO_BITRATE_CAPS.includes(bitrate) ? bitrate : null;
};
const audioFormatSelector = (maxAbr) => {
  if (maxAbr === null) return 'bestaudio/best';
  const caps = [maxAbr, ...AUDIO_BITRATE_CAPS.filter((cap) => cap > maxAbr)];
  const allowed = (cap) => Math.round(cap * BITRATE_TOLERANCE * 10) / 10;
  return `${caps.map((cap) => `bestaudio[abr<=${allowed(cap)}]`).join('/')}/bestaudio/best`;
};

const parseDownloadName = (file) => {
  const base = String(file).replace(/\.mp3$/i, '');
  const m = base.match(/^(.*?)\s*\[([^\]]+)\]$/);
  return { title: (m ? m[1] : base).trim() || String(file), videoId: m ? m[2] : '' };
};

// Minimalny czytnik tagów ID3v2 (TIT2/TPE1/TPE2/TALB/TLEN) — metadane
// pobranych plików MP3 do scrobbli Last.fm bez dodatkowych zależności.
const decodeId3Text = (payload) => {
  if (!payload || payload.length < 1) return '';
  const enc = payload[0];
  const buf = payload.subarray(1);
  let text = '';
  if (enc === 0) {
    text = buf.toString('latin1');
  } else if (enc === 1) {
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      const swapped = Buffer.from(buf.subarray(2));
      for (let i = 0; i + 1 < swapped.length; i += 2) {
        const t = swapped[i];
        swapped[i] = swapped[i + 1];
        swapped[i + 1] = t;
      }
      text = swapped.toString('utf16le');
    } else {
      const start = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe ? 2 : 0;
      text = buf.subarray(start).toString('utf16le');
    }
  } else if (enc === 2) {
    text = buf.toString('utf16le');
  } else {
    text = buf.toString('utf8');
  }
  return text.replace(/\u0000.*$/s, '').trim();
};

const parseId3 = (file) => {
  const out = {};
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(10);
      if (fs.readSync(fd, head, 0, 10, 0) < 10) return out;
      if (head.toString('latin1', 0, 3) !== 'ID3') return out;
      const ver = head[3];
      if (ver < 3 || ver > 4) return out;
      const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
      if (size <= 0) return out;
      const buf = Buffer.alloc(Math.min(size, 512 * 1024));
      const read = fs.readSync(fd, buf, 0, buf.length, 10);
      let pos = 0;
      while (pos + 10 <= read) {
        const id = buf.toString('latin1', pos, pos + 4);
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        const fsize = ver === 4
          ? ((buf[pos + 4] & 0x7f) << 21) | ((buf[pos + 5] & 0x7f) << 14) | ((buf[pos + 6] & 0x7f) << 7) | (buf[pos + 7] & 0x7f)
          : buf.readUInt32BE(pos + 4);
        if (fsize <= 0 || pos + 10 + fsize > read) break;
        const payload = buf.subarray(pos + 10, pos + 10 + fsize);
        if (id === 'TIT2' || id === 'TPE1' || id === 'TPE2' || id === 'TALB' || id === 'TLEN') {
          const text = decodeId3Text(payload);
          if (text) {
            if (id === 'TIT2') out.title = text;
            else if (id === 'TPE1') out.artist = text;
            else if (id === 'TPE2') out.albumArtist = text;
            else if (id === 'TALB') out.album = text;
            else if (id === 'TLEN') out.tlen = text;
          }
        }
        pos += 10 + fsize;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {}
  return out;
};

module.exports = function createMedia({ app, net, shell, dialog, getMainWindow, getAuthFilePath, getClient, loginUserAgent }) {
  const ytdlpExe = findBin(process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  const ffmpegBundled = findBin(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const ytdlpBase = () => (ytdlpExe ? { cmd: ytdlpExe, prefix: [] } : { cmd: 'python', prefix: ['-m', 'yt_dlp'] });

  /* ---------- runtime JS dla yt-dlp ---------- */
  const isFile = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch (_) { return false; } };
  const findOnPath = (names) => {
    const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of dirs) {
      for (const name of names) {
        const p = path.join(dir, name);
        if (isFile(p)) return p;
      }
    }
    return null;
  };
  let jsRuntime = null;
  const resolveJsRuntime = () => {
    if (jsRuntime !== undefined && jsRuntime !== null) return jsRuntime;
    const exe = process.platform === 'win32' ? 'node.exe' : 'node';
    const candidates = [
      process.env.BLUETUBE_JS_RUNTIME,
      findBin(exe),
      findOnPath([exe]),
      path.join('C:', 'Program Files', 'nodejs', exe),
      path.join('C:', 'Program Files (x86)', 'nodejs', exe),
    ].filter(Boolean);
    const nodePath = candidates.find(isFile);
    if (nodePath) {
      jsRuntime = { path: nodePath, env: {} };
      return jsRuntime;
    }
    // ostatnia deska ratunku: sam Electron udaje node (ELECTRON_RUN_AS_NODE)
    if (isFile(process.execPath)) {
      jsRuntime = { path: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
      return jsRuntime;
    }
    jsRuntime = null;
    return jsRuntime;
  };
  const jsRuntimeArgs = () => {
    const rt = resolveJsRuntime();
    return rt ? ['--js-runtimes', `node:${rt.path}`] : [];
  };

  /* ---------- ciasteczka ---------- */
  let cookieCache = null;
  const removeCookieDir = (dir) => { if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} } };
  const cookieArgs = () => {
    const authFile = getAuthFilePath();
    let auth = null;
    try {
      if (!authFile || !fs.existsSync(authFile)) return null;
      auth = JSON.parse(fs.readFileSync(authFile, 'utf8'));
    } catch (_) { return null; }
    if (!auth?.cookie) return null;
    const ua = auth['user-agent'] || loginUserAgent || 'Mozilla/5.0';
    const sig = `${auth.cookie}|${ua}`;
    // ten sam zestaw ciasteczek przez całą sesję -> jeden plik tymczasowy,
    // zamiast mkdtemp przy każdym odtwarzaniu utworu
    if (cookieCache && cookieCache.sig === sig && fs.existsSync(cookieCache.file)) {
      return { dir: cookieCache.dir, args: ['--cookies', cookieCache.file, '--user-agent', ua] };
    }
    if (cookieCache) { removeCookieDir(cookieCache.dir); cookieCache = null; }
    try {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluetube-cookies-'));
      const file = path.join(dir, 'cookies.txt');
      const lines = auth.cookie.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
        const eq = part.indexOf('=');
        const name = eq === -1 ? part : part.slice(0, eq);
        const value = eq === -1 ? '' : part.slice(eq + 1);
        return `.youtube.com\tTRUE\t/\tTRUE\t0\t${name}\t${value}`;
      });
      fs.writeFileSync(file, ['# Netscape HTTP Cookie File', ...lines].join('\n'));
      cookieCache = { sig, dir, file };
      return { dir, args: ['--cookies', file, '--user-agent', ua] };
    } catch (_) {
      return null;
    }
  };
  const dropCookieCache = () => { if (cookieCache) { removeCookieDir(cookieCache.dir); cookieCache = null; } };

  /* ---------- yt-dlp ---------- */
  const baseArgs = () => [
    ...jsRuntimeArgs(),
    '--no-playlist',
    '--no-warnings',
    // na słabym łączu (ok. 0,5–1 Mb/s) strona i skrypt player YouTube czytają się 20–60 s
    // — krótszy limit przerywał poprawne pobieranie ("Read timed out"), więc 60 s i mało ponowień
    '--socket-timeout', '60',
    '--retries', '2',
    '--extractor-retries', '1',
  ];

  const runYtDlp = (args, videoId, extraArgs = [], useCookies = true) => new Promise((resolve, reject) => {
    const { cmd, prefix } = ytdlpBase();
    const cookieAuth = useCookies ? cookieArgs() : null;
    const rt = resolveJsRuntime();
    const proc = spawn(cmd, [...prefix, ...extraArgs, ...baseArgs(), ...(cookieAuth?.args || []), ...args], {
      windowsHide: true,
      env: { ...process.env, ...(rt?.env || {}), PYTHONIOENCODING: 'utf-8' },
    });
    let errBuf = '';
    const onData = (d) => {
      const s = d.toString();
      const m = s.match(/\[download\]\s+([\d.]+)%/);
      if (m) getMainWindow()?.webContents.send('yt:dl-progress', { videoId, pct: parseFloat(m[1]) });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', (d) => { errBuf += d.toString(); });
    proc.on('error', (error) => reject(error));
    proc.on('close', (code, signal) => {
      if (code === 0) {
        getMainWindow()?.webContents.send('yt:dl-progress', { videoId, pct: 100 });
        resolve();
      } else {
        const err = new Error(errBuf.trim().split(/\r?\n/).filter(Boolean).pop() || `yt-dlp exit ${code}`);
        err.stderr = errBuf;
        err.signal = signal;
        err.killed = signal === 'SIGTERM' || signal === 'SIGKILL';
        reject(err);
      }
    });
  });

  /* ---------- cache strumieni ---------- */
  const streamCache = new Map();
  const inflight = new Map();
  const failures = new Map(); // videoId -> { at, error }
  const streamKey = (videoId, maxAbr) => `${videoId}|${maxAbr ?? 'best'}`;
  const streamCacheFresh = (videoId, maxAbr) => {
    const key = streamKey(videoId, maxAbr);
    const e = streamCache.get(key);
    if (!e) return null;
    const expMs = e.exp ? e.exp * 1000 : e.at + STREAM_TTL_MS;
    if (Date.now() > expMs - 60000) { streamCache.delete(key); return null; }
    streamCache.delete(key);
    streamCache.set(key, e); // odświeżenie pozycji (LRU)
    return e.url;
  };
  const cacheStream = (videoId, maxAbr, url) => {
    let exp = 0;
    try { exp = Number(new URL(url).searchParams.get('expire')) || 0; } catch (_) {}
    const key = streamKey(videoId, maxAbr);
    streamCache.delete(key);
    streamCache.set(key, { url, at: Date.now(), exp });
    while (streamCache.size > STREAM_CACHE_MAX) streamCache.delete(streamCache.keys().next().value);
  };

  /* Adres z API bywa nieużywalny (brak tokenu/PO), więc sprawdzamy go jednym
     krótkim żądaniem zanim oddamy go do odtwarzacza. 200/206 = gra. */
  const isPlayableUrl = async (url) => {
    if (!url || !/^https:\/\//.test(url)) return false;
    // jedno ponowienie tylko dla błędu sieci / 429 / 5xx; 4xx oznacza wygasły adres
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await net.fetch(url, {
          headers: { Range: 'bytes=0-1' },
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return true;
        if (res.status >= 400 && res.status < 500 && res.status !== 429) return false;
      } catch (_) {}
    }
    return false;
  };

  const streamViaApi = async (videoId, maxAbr, signal) => {
    if (!getClient) return '';
    try {
      const client = await getClient();
      const opts = signal ? { signal } : { signal: AbortSignal.timeout(15000) };
      const song = await client.getSong(videoId, opts);
      const url = pickAudioUrl(song, maxAbr);
      if (!url) return '';
      return (await isPlayableUrl(url)) ? url : '';
    } catch (_) {
      return '';
    }
  };

  const streamViaYtDlp = async (videoId, maxAbr, extraArgs, useCookies, timeoutMs, signal) => {
    const watchUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const { cmd, prefix } = ytdlpBase();
    const cookieAuth = useCookies ? cookieArgs() : null;
    const rt = resolveJsRuntime();
    try {
      const { stdout } = await execFileAsync(cmd, [...prefix, ...extraArgs, ...baseArgs(), ...(cookieAuth?.args || []), '-g', '-f', audioFormatSelector(maxAbr), watchUrl], {
        timeout: timeoutMs,
        signal,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, ...(rt?.env || {}) },
      });
      const audioUrl = String(stdout).trim().split(/\r?\n/).filter(Boolean)[0];
      if (!audioUrl) throw new Error('yt-dlp nie zwrócił adresu audio');
      return audioUrl;
    } catch (error) {
      const err = new Error(ytdlpErrorText(error));
      err.cause = error;
      throw err;
    }
  };

  // Szybka ścieżka: klient android bez ciasteczek i bez pobierania dużej strony watch
  // (player_skip) — zwraca adres w kilkanaście sekund nawet na wąskim łączu.
  // Wolna ścieżka (z ciasteczkami, web_music/tv) jest tylko zapasem.
  const FAST_YOUTUBE_ARGS = ['--extractor-args', 'youtube:player_skip=webpage,configs;player_client=android'];
  const STREAM_ATTEMPTS = [
    { extra: FAST_YOUTUBE_ARGS, cookies: false, timeoutMs: 20000 },
    { extra: ['--extractor-args', 'youtube:player_skip=webpage,configs;player_client=web_music,tv'], cookies: true, timeoutMs: 120000 },
  ];

  const resolveStreamUrl = async (videoId, requestedAbr = null) => {
    if (!VIDEO_ID_RE.test(String(videoId || ''))) throw new Error('Nieprawidłowy identyfikator utworu.');
    // pobrany utwór gra od razu z dysku — zero sieci, jak w zwykłym YT Music
    const local = lookupLocalFile(videoId);
    if (local) return local.url;
    const maxAbr = normalizeAudioBitrate(requestedAbr);
    const key = streamKey(videoId, maxAbr);
    const cached = streamCacheFresh(videoId, maxAbr);
    if (cached) return cached;

    const failed = failures.get(key);
    if (failed && Date.now() - failed.at < FAIL_COOLDOWN_MS) throw new Error(failed.error);

    if (inflight.has(key)) return inflight.get(key);

    const task = (async () => {
      // yt-dlp i API ruszają równolegle — wygrywa pierwszy poprawny adres,
      // przegrany proces jest ubijany, żeby nie zabierał pasma na wolnym łączu
      const errors = [];
      const controllers = new Set();
      let settled = false;
      let resolveRace;
      const race = new Promise((resolve) => { resolveRace = resolve; });
      const abortAll = () => {
        for (const c of controllers) { try { c.abort(); } catch (_) {} }
        controllers.clear();
      };
      const accept = (url) => {
        if (!url) return '';
        if (!settled) {
          cacheStream(videoId, maxAbr, url);
          failures.delete(key);
        }
        return url;
      };
      let pending = 2;
      const settle = (url) => {
        if (settled) return;
        if (url) { settled = true; resolveRace(url); return; }
        if (--pending === 0) { settled = true; resolveRace(''); }
      };
      const apiController = new AbortController();
      controllers.add(apiController);
      const apiTask = (async () => {
        try {
          const url = await streamViaApi(videoId, maxAbr, apiController.signal);
          controllers.delete(apiController);
          return settle(accept(url));
        } catch (_) {
          controllers.delete(apiController);
          settle('');
        }
      })();
      const ytDlpTask = (async () => {
        for (const attempt of STREAM_ATTEMPTS) {
          if (settled) return settle('');
          const controller = new AbortController();
          controllers.add(controller);
          try {
            const url = await streamViaYtDlp(videoId, maxAbr, attempt.extra, attempt.cookies, attempt.timeoutMs, controller.signal);
            controllers.delete(controller);
            if (settled) return settle('');
            return settle(accept(url));
          } catch (err) {
            controllers.delete(controller);
            errors.push(err);
            if (settled) return settle('');
          }
        }
        return settle('');
      })();
      const deadline = setTimeout(() => {
        if (settled) return;
        errors.push(new Error('timeout — YouTube nie odpowiedział na czas'));
        settled = true;
        abortAll();
        resolveRace('');
      }, STREAM_TOTAL_TIMEOUT_MS);
      if (typeof deadline.unref === 'function') deadline.unref();
      const winner = await race;
      clearTimeout(deadline);
      settled = true;
      abortAll();
      if (winner) return winner;
      // komunikat: pierwszy błąd jest zwykle najbliższy prawdy, ale format-error słabszy
      const isFormat = (e) => /format is not available|Requested format|Brak dostępnego formatu/i.test(e?.message || '');
      const best = errors.find((e) => !isFormat(e)) || errors[0] || new Error('yt-dlp nie zwrócił adresu audio');
      const message = polishStreamError(best.message);
      // chwilowy brak sieci nie może blokować utworu przez kolejne próby
      if (!TRANSIENT_ERROR_RE.test(String(best.message || ''))) {
        failures.set(key, { at: Date.now(), error: message });
        if (failures.size > 200) failures.delete(failures.keys().next().value);
      }
      const wrapped = new Error(message);
      wrapped.cause = best;
      throw wrapped;
    })();

    inflight.set(key, task);
    try {
      return await task;
    } finally {
      inflight.delete(key);
    }
  };

  /* ---------- ffmpeg / MP3 ---------- */
  let ffmpegPromise = null;
  const getFfmpegExe = () => {
    if (ffmpegBundled) return Promise.resolve(ffmpegBundled);
    if (!ffmpegPromise) {
      ffmpegPromise = execFileAsync('python', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { timeout: 15000, windowsHide: true })
        .then(({ stdout }) => {
          const exe = String(stdout).trim();
          return exe && fs.existsSync(exe) ? exe : null;
        })
        .catch(() => null);
    }
    return ffmpegPromise;
  };

  /* ---------- normalizacja głośności: pomiar LUFS przez ffmpeg + cache ---------- */
  const LOUD_TARGET_LUFS = -14;
  const LOUD_CACHE_MAX = 800;
  let loudnessCache = null;
  const loudnessInflight = new Map();
  const loudnessFile = () => path.join(app.getPath('userData'), 'loudness-cache.json');
  const loadLoudness = () => {
    if (loudnessCache) return loudnessCache;
    try {
      const parsed = JSON.parse(fs.readFileSync(loudnessFile(), 'utf8'));
      loudnessCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { loudnessCache = {}; }
    return loudnessCache;
  };
  const saveLoudness = () => {
    try {
      const cache = loudnessCache || {};
      const keys = Object.keys(cache);
      for (const k of keys.slice(0, Math.max(0, keys.length - LOUD_CACHE_MAX))) delete cache[k];
      fs.writeFileSync(loudnessFile(), JSON.stringify(cache), 'utf8');
    } catch (_) {}
  };
  const loudnessGainFor = (integrated) => {
    if (!Number.isFinite(integrated)) return 1;
    const gain = Math.pow(10, (LOUD_TARGET_LUFS - integrated) / 20);
    return Math.min(1, Math.max(0.25, Math.round(gain * 1000) / 1000));
  };
  const isGooglevideoUrl = (raw) => {
    try {
      const u = new URL(String(raw));
      return u.protocol === 'https:' && /(^|\.)googlevideo\.com$/i.test(u.hostname);
    } catch (_) { return false; }
  };
  // Pierwsze ~30 s utworu wystarcza do stabilnego pomiaru głośności (loudnorm).
  const measureLoudness = async (source) => {
    const ffmpegExe = await getFfmpegExe();
    if (!ffmpegExe || !source) return null;
    let stderr = '';
    try {
      const res = await execFileAsync(ffmpegExe, [
        '-hide_banner', '-nostats', '-i', source, '-t', '30',
        '-af', 'loudnorm=I=-14:TP=-1:LRA=11:print_format=json',
        '-f', 'null', '-',
      ], { timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024 });
      stderr = String(res?.stderr || '');
    } catch (error) {
      stderr = String(error?.stderr || '');
      if (!stderr) return null;
    }
    const match = stderr.match(/"input_i"\s*:\s*"(-?[\d.]+)"/);
    if (!match) return null;
    const integrated = Number(match[1]);
    return Number.isFinite(integrated) ? integrated : null;
  };
  const loudnessFor = async ({ videoId, localUrl, streamUrl } = {}) => {
    const id = String(videoId || '');
    const local = typeof localUrl === 'string' && localUrl.startsWith('file:') ? localUrl : '';
    const key = local ? `local:${local}` : (VIDEO_ID_RE.test(id) ? `yt:${id}` : '');
    if (!key) return null;
    const cache = loadLoudness();
    if (Number.isFinite(cache[key]?.gain)) return cache[key];
    if (loudnessInflight.has(key)) return loudnessInflight.get(key);
    const task = (async () => {
      let source = '';
      if (local) {
        try { source = fileURLToPath(local); } catch (_) { source = ''; }
        if (source && !isFile(source)) return null;
      } else if (isGooglevideoUrl(streamUrl)) {
        source = streamUrl;
      } else {
        source = await resolveStreamUrl(id, null).catch(() => '');
      }
      if (!source) return null;
      const integrated = await measureLoudness(source);
      if (!Number.isFinite(integrated)) return null;
      const entry = { gain: loudnessGainFor(integrated), lufs: Math.round(integrated * 10) / 10 };
      cache[key] = entry;
      saveLoudness();
      return entry;
    })().catch(() => null).finally(() => { loudnessInflight.delete(key); });
    loudnessInflight.set(key, task);
    return task;
  };

  const downloadsDir = () => path.join(app.getPath('music'), 'bluetube');

  /* ---------- indeks pobranych utworów: videoId -> plik (O(1)) ---------- */
  let localIndex = null; // Map<videoId, ścieżka>
  let localWatch = null;
  let localWatchTimer = null;
  const rebuildLocalIndex = () => {
    const map = new Map();
    const dir = downloadsDir();
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!/\.mp3$/i.test(f)) continue;
        const { videoId } = parseDownloadName(f);
        if (VIDEO_ID_RE.test(videoId)) map.set(videoId, path.join(dir, f));
      }
    } catch (_) {}
    localIndex = map;
    return map;
  };
  const closeLocalWatch = () => {
    clearTimeout(localWatchTimer);
    localWatchTimer = null;
    if (localWatch) { try { localWatch.close(); } catch (_) {} localWatch = null; }
  };
  // folder może się zmienić z zewnątrz — watch przebudowuje indeks po zmianie
  const ensureLocalWatch = () => {
    if (localIndex === null) rebuildLocalIndex();
    if (localWatch) return;
    const dir = downloadsDir();
    if (!fs.existsSync(dir)) return;
    try {
      localWatch = fs.watch(dir, () => {
        clearTimeout(localWatchTimer);
        localWatchTimer = setTimeout(() => { try { rebuildLocalIndex(); } catch (_) {} }, 150);
      });
      localWatch.on('error', closeLocalWatch);
    } catch (_) { localWatch = null; }
  };
  const lookupLocalFile = (videoId) => {
    const id = String(videoId || '');
    if (!VIDEO_ID_RE.test(id)) return null;
    ensureLocalWatch();
    let map = localIndex || rebuildLocalIndex();
    let file = map.get(id);
    if (file && !isFile(file)) {
      map = rebuildLocalIndex(); // plik zniknął poza aplikacją
      file = map.get(id);
    }
    return file ? { file, url: pathToFileURL(file).href } : null;
  };

  const isAllowedThumbUrl = (raw) => {
    try {
      const u = new URL(String(raw));
      if (u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      return host === 'i.ytimg.com' || host === 'yt3.ggpht.com' || host.endsWith('.ytimg.com') || host.endsWith('.googleusercontent.com') || host === 'music.youtube.com';
    } catch (_) { return false; }
  };

  const downloadTrack = async (args) => {
    const { videoId, title, exportMode, thumbnail, artist, album } = args || {};
    if (!VIDEO_ID_RE.test(String(videoId || ''))) throw new Error('Brak videoId');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bluetube-'));
    try {
      const cleanTitle = String(title || videoId).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || videoId;
      let outFile;
      if (exportMode) {
        const res = await dialog.showSaveDialog(getMainWindow(), {
          title: 'Eksportuj MP3',
          defaultPath: path.join(app.getPath('music'), `${cleanTitle}.mp3`),
          filters: [{ name: 'MP3', extensions: ['mp3'] }],
        });
        if (res.canceled || !res.filePath) return { canceled: true };
        outFile = res.filePath.toLowerCase().endsWith('.mp3') ? res.filePath : `${res.filePath}.mp3`;
      } else {
        const outDir = downloadsDir();
        fs.mkdirSync(outDir, { recursive: true });
        outFile = path.join(outDir, `${cleanTitle} [${videoId}].mp3`);
      }
      const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      // 1) surowe audio do katalogu temp — stamtąd nie zostaje nic w Music
      const dlArgs = ['--newline', '-f', 'bestaudio/best', '-o', path.join(tmpDir, 'audio.%(ext)s'), url];
      const isFormatError = (e) => /format is not available|Brak dostępnego formatu/i.test(e?.message || '');
      // szybka ścieżka (android, bez ciasteczek) najpierw; wolna z ciasteczkami tylko w zapasie
      try {
        await runYtDlp(dlArgs, videoId, FAST_YOUTUBE_ARGS, false);
      } catch (fastErr) {
        try {
          await runYtDlp(dlArgs, videoId);
        } catch (e) {
          if (!isFormatError(e)) throw e;
          // z ciasteczkami YouTube czasem zwraca tylko formaty DRM — próbujemy bez nich
          await runYtDlp(dlArgs, videoId, [], false);
        }
      }
      const src = fs.readdirSync(tmpDir).map((f) => path.join(tmpDir, f)).find((f) => /\.(webm|m4a|opus|ogg|mp4|aac|mp3|flac)$/i.test(f));
      if (!src) throw new Error('yt-dlp nie zapisał pliku audio');

      // 2) konwersja do MP3 prosto do docelowego pliku
      const ffmpegExe = await getFfmpegExe();
      if (ffmpegExe) {
        // okładka do MP3 jako attached picture (mjpeg + comment="Cover (front)")
        let coverPath = null;
        if (!exportMode) {
          const coverUrls = [
            thumbnail,
            `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
            `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          ].filter((u) => isAllowedThumbUrl(u));
          for (const u of coverUrls) {
            try {
              const res = await net.fetch(String(u), { signal: AbortSignal.timeout(8000) });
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
        const tags = [
          ['title', title],
          ['artist', artist],
          ['album', album],
        ].filter(([, v]) => String(v || '').trim());
        for (const [k, v] of tags) ffArgs.push('-metadata', `${k}=${String(v).replace(/[\r\n]+/g, ' ').trim()}`);
        ffArgs.push('-codec:a', 'libmp3lame', '-q:a', '2', outFile);
        await execFileAsync(ffmpegExe, ffArgs, { timeout: 180000, windowsHide: true });
      } else if (/\.mp3$/i.test(src)) {
        fs.copyFileSync(src, outFile);
      } else {
        throw new Error('Brak ffmpeg — nie można przekonwertować na MP3');
      }
      if (!exportMode) { rebuildLocalIndex(); ensureLocalWatch(); }
      getMainWindow()?.webContents.send('yt:dl-progress', { videoId, pct: 100 });
      return { ok: true, path: outFile };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };

  const listDownloads = () => {
    const dir = downloadsDir();
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const f of fs.readdirSync(dir)) {
      if (!/\.mp3$/i.test(f)) continue;
      const full = path.join(dir, f);
      let st;
      try { st = fs.statSync(full); } catch (_) { continue; } // jeden stat zamiast trzech
      const parsed = parseDownloadName(f);
      const tags = parseId3(full);
      const tlen = Number(tags.tlen);
      const duration = Number.isFinite(tlen) && tlen > 0 ? Math.round(tlen > 10000 ? tlen / 1000 : tlen) : 0;
      out.push({
        title: tags.title || parsed.title,
        videoId: parsed.videoId,
        artist: tags.artist || tags.albumArtist || '',
        album: tags.album || '',
        duration,
        file: full,
        size: st.size,
        mtime: st.mtimeMs,
        url: pathToFileURL(full).href,
      });
    }
    return out.sort((a, b) => b.mtime - a.mtime);
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('yt:stream', async (_e, videoId, maxAbr) => {
      try {
        return await resolveStreamUrl(videoId, maxAbr);
      } catch (error) {
        const msg = String(error?.message || error);
        throw new Error(msg.startsWith('Nie udało się') || msg.startsWith('Nieprawidłowy') ? msg : `Nie udało się pobrać strumienia audio: ${msg}`);
      }
    });

    ipcMain.handle('yt:stream-prefetch', async (_e, videoId, maxAbr) => {
      try {
        const quality = normalizeAudioBitrate(maxAbr);
        if (!videoId || streamCacheFresh(videoId, quality)) return true;
        await resolveStreamUrl(videoId, quality);
        return true;
      } catch (error) {
        console.warn('[yt:stream-prefetch]', videoId, error?.message || error);
        return false;
      }
    });

    // odtwarzacz zgłasza błąd audio -> wyrzucamy zły adres i przy następnej
    // próbie pobieramy nowy (np. przez yt-dlp)
    ipcMain.handle('yt:stream-invalidate', (_e, videoId) => {
      const id = String(videoId || '');
      for (const key of streamCache.keys()) if (key.startsWith(`${id}|`)) streamCache.delete(key);
      for (const key of failures.keys()) if (key.startsWith(`${id}|`)) failures.delete(key);
      return true;
    });

    ipcMain.handle('yt:loudness', (_e, args) => loudnessFor(args || {}));

    ipcMain.handle('yt:download', async (_e, args) => {
      try {
        return await downloadTrack(args);
      } catch (error) {
        throw new Error(`Pobieranie nie powiodło się: ${error?.message || error}`);
      }
    });

    ipcMain.handle('yt:downloads', () => listDownloads());

    ipcMain.handle('yt:download-delete', (_e, file) => {
      const dir = path.resolve(downloadsDir());
      const fp = path.resolve(String(file || ''));
      if (!fp.startsWith(dir + path.sep) || !fs.existsSync(fp)) throw new Error('Nieprawidłowa ścieżka');
      return shell.trashItem(fp).then(() => { rebuildLocalIndex(); return true; });
    });

    ipcMain.handle('yt:downloads-open', () => {
      fs.mkdirSync(downloadsDir(), { recursive: true });
      shell.openPath(downloadsDir());
      return true;
    });
  };

  return {
    registerIpc,
    resolveStreamUrl,
    listDownloads,
    dropCookieCache,
    cleanup: () => { dropCookieCache(); closeLocalWatch(); },
    stats: () => ({ streams: streamCache.size, inflight: inflight.size, failures: failures.size, jsRuntime: resolveJsRuntime()?.path || null, local: localIndex ? localIndex.size : 0 }),
  };
};

module.exports._internals = { polishStreamError, ytdlpErrorText, pickAudioUrl, parseDownloadName, parseId3 };
