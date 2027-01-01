'use strict';
/* bluetube music — import playlisty ze Spotify na YouTube Music.
 *
 * Kod pobierania playlisty (melody-shift/melody_shift.py) oraz dopasowania
 * utworów (ten plik) przeniesiony z projektu Melody Shift
 * (https://github.com/OwaisSafa/melody-shift, autor: Owais Safa / Mythicspecter).
 * Licencja MIT — patrz LICENSE-MELODY-SHIFT. Powered by Melody Shift.
 *
 * Przepływ: binarka melody-shift.exe pobiera playlistę Spotify i zwraca JSON
 * w formacie importu bluetube ({name, tracks:[{title, artist, album, duration}]}).
 * Aplikacja wyszukuje utwory w YouTube Music (scoring z Melody Shift), tworzy
 * nową playlistę na koncie i dodaje znalezione utwory.
 */

const path = require('path');
const { execFile, execFileSync } = require('child_process');

const SPOTIFY_URL_RE = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/[A-Za-z0-9]+|spotify:playlist:[A-Za-z0-9]+)/i;
const SEARCH_CONCURRENCY = 3;
const ADD_BATCH_SIZE = 50;
const BINARY_TIMEOUT_MS = 180000;
const DESCRIPTORS = ['remix', 'live', 'karaoke', 'instrumental', 'cover', 'slowed', 'reverb', 'sped up', 'edit'];

/* ---------- normalizacja i scoring (port z Melody Shift, transfer_worker.py) ---------- */

function normalizeTitle(title) {
  if (!title) return '';
  let t = String(title).toLowerCase();
  t = t.replace(/^\d+[\s\-.]+/, '');
  const noBrackets = t.replace(/[([][^)\]]*[)\]]/g, '');
  if (noBrackets.trim()) t = noBrackets;
  t = t.replace(/ - /g, ' ').replace(/ : /g, ' ');
  t = t.replace(/\b(feat|ft|with)\b.*/, '');
  t = t.replace(/[^\p{L}\p{N}_\s]/gu, '');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

function normalizeArtist(artist) {
  if (!artist) return '';
  let a = String(artist).toLowerCase();
  a = a.replace(/\$/g, 's');
  a = a.replace(/\b(and|with|vs|x|&)\b/g, ' ');
  a = a.replace(/[^\p{L}\p{N}_\s]/gu, ' ');
  a = a.replace(/\s+/g, ' ').trim();
  return a;
}

// odpowiednik difflib.SequenceMatcher.ratio() — podobieństwo 0..1 (Levenshtein)
function similarity(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  if (s === t) return 1;
  if (!s.length || !t.length) return 0;
  let prev = new Array(t.length + 1);
  let cur = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  const distance = prev[t.length];
  return 1 - distance / Math.max(s.length, t.length);
}

function parseDurationSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const str = String(value ?? '').trim();
  if (!str) return 0;
  if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
  const parts = str.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

const artistNames = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean);
  return [String(value)];
};

// score 0-100 (tytuł 50 + artysta 30 + album 30 + czas 10 - kary), jak w Melody Shift
function calculateMatchScore(sp, candidate) {
  let score = 0;
  const log = [];
  const spName = String(sp.title || '');
  const spArtists = artistNames(sp.artists).length ? artistNames(sp.artists) : artistNames(sp.artist);
  const spArtistsLower = spArtists.map((a) => a.toLowerCase());
  const spPrimaryArtist = spArtists[0] || '';
  const spAlbum = String(sp.album || '');
  const spDuration = Number(sp.durationSec) || 0;

  const ytName = String(candidate.title || '');
  const ytArtists = artistNames(candidate.artists).map((a) => a.toLowerCase());
  const ytAlbum = String(candidate.album || '');
  const ytDuration = Number(candidate.durationSec) || 0;

  const spNorm = normalizeTitle(spName);
  const ytNorm = normalizeTitle(ytName);

  // 1. Tytuł (max 50)
  let titleScore = 0;
  if (spNorm && spNorm === ytNorm) {
    titleScore = 50;
    log.push('Exact title (+50)');
  } else {
    const ratio = similarity(spNorm, ytNorm);
    if (ratio > 0.8) {
      titleScore = Math.trunc(40 * ratio);
      log.push(`Fuzzy title ${ratio.toFixed(2)} (+${titleScore})`);
    } else if (spNorm && ytNorm && (spNorm.includes(ytNorm) || ytNorm.includes(spNorm))) {
      titleScore = 30;
      log.push('Partial title (+30)');
    }
  }
  score += titleScore;

  // 2. Artysta (max 30)
  if (ytArtists.length) {
    const spPrimaryNorm = normalizeArtist(spPrimaryArtist);
    const ytPrimaryNorm = normalizeArtist(ytArtists[0]);
    const primaryRatio = similarity(spPrimaryNorm, ytPrimaryNorm);
    if (spPrimaryNorm && (spPrimaryNorm === ytPrimaryNorm || primaryRatio > 0.85)) {
      score += 30;
      log.push('Primary artist (+30)');
    } else if (spArtistsLower.some((a) => ytArtists.map(normalizeArtist).includes(normalizeArtist(a)))) {
      score += 20;
      log.push('Secondary artist (+20)');
    } else if (spArtistsLower.some((a) => ytName.toLowerCase().includes(normalizeArtist(a)))) {
      score += 20;
      log.push('Artist in title (+20)');
    } else if (titleScore === 50) {
      score -= 10;
      log.push('Artist mismatch (-10)');
    } else {
      score -= 20;
      log.push('Artist mismatch (-20)');
    }
  }

  // 3. Album (max 30)
  if (spAlbum && ytAlbum) {
    const spAlbumNorm = normalizeTitle(spAlbum);
    const ytAlbumNorm = normalizeTitle(ytAlbum);
    if (spAlbumNorm === ytAlbumNorm) {
      score += 30;
      log.push('Album match (+30)');
    } else if (spAlbumNorm && ytAlbumNorm && (spAlbumNorm.includes(ytAlbumNorm) || ytAlbumNorm.includes(spAlbumNorm))) {
      score += 15;
      log.push('Partial album match (+15)');
    }
  }

  // 4. Czas (max 10)
  if (ytDuration > 0 && spDuration > 0) {
    const diff = Math.abs(spDuration - ytDuration);
    if (diff <= 5) {
      score += 10;
      log.push('Exact duration (+10)');
    } else if (diff <= 15) {
      score += 5;
      log.push('Close duration (+5)');
    } else if (diff > 45) {
      score -= 20;
      log.push('Duration mismatch (-20)');
    }
  }

  // 5. Wersje specjalne (remix, live, cover…)
  const spLower = spName.toLowerCase();
  const ytLower = ytName.toLowerCase();
  for (const desc of DESCRIPTORS) {
    if (spLower.includes(desc) !== ytLower.includes(desc)) {
      score -= 40;
      log.push(`Descriptor mismatch: ${desc} (-40)`);
    }
  }

  // 6. Cover „Originally performed by”
  if (ytLower.includes('originally performed by') || ytLower.includes('made famous by')) {
    const spPrimaryNorm = normalizeArtist(spPrimaryArtist);
    const ytPrimaryNorm = ytArtists[0] ? normalizeArtist(ytArtists[0]) : '';
    const primaryRatio = similarity(spPrimaryNorm, ytPrimaryNorm);
    const isPrimaryMatch = spPrimaryNorm && (spPrimaryNorm === ytPrimaryNorm || primaryRatio > 0.85);
    if (!isPrimaryMatch) {
      score -= 50;
      log.push('Cover indicator (-50)');
    }
  }

  return { score, titleScore, log };
}

const isGoodMatch = ({ score, titleScore }) => score >= 60 || (titleScore >= 40 && score >= 20);

/* ---------- dane od binarki Melody Shift ---------- */

const parseSpotifyUrl = (value) => SPOTIFY_URL_RE.test(String(value || '').trim());

const normalizeSpotifyTrack = (track) => {
  if (!track || typeof track !== 'object') return null;
  const title = String(track.title || track.name || '').trim();
  if (!title) return null;
  const artist = String(track.artist || track.author || artistNames(track.artists).join(', ')).trim();
  const album = String((typeof track.album === 'string' ? track.album : track.album?.name) || '').trim();
  const durationSec = Number(track.durationSec || track.duration_seconds) || parseDurationSeconds(track.duration);
  return {
    title,
    artist,
    artists: artist ? [artist, ...artist.split(/,\s*/).map((s) => s.trim()).filter(Boolean)] : [],
    album,
    durationSec,
  };
};

// JSON z importu bluetube / Melody Shift → lista utworów do wyszukania
const tracksFromJson = (data) => {
  const raw = Array.isArray(data) ? data : (data?.tracks || data?.items || data?.songs || data?.links || []);
  return (Array.isArray(raw) ? raw : []).map(normalizeSpotifyTrack).filter(Boolean);
};

/* ---------- wyszukiwanie w YouTube Music ---------- */

const flattenResults = (items = [], out = []) => {
  for (const item of items) {
    if (!item) continue;
    if (Array.isArray(item)) { flattenResults(item, out); continue; }
    if (typeof item === 'object' && item.videoId) out.push(item);
    if (Array.isArray(item?.contents)) flattenResults(item.contents, out);
    if (Array.isArray(item?.items)) flattenResults(item.items, out);
  }
  return out;
};

const toCandidate = (item) => ({
  videoId: item.videoId,
  title: item.title || '',
  artists: artistNames(item.artists?.length ? item.artists : item.author).map((a) => a).filter(Boolean),
  album: item.album?.name || (typeof item.album === 'string' ? item.album : '') || '',
  durationSec: parseDurationSeconds(item.duration_seconds ?? item.length ?? item.duration),
  raw: item,
});

async function matchTrack(yt, sp) {
  const primaryArtist = sp.artists[0] || sp.artist || '';
  const search = async (query, filter, limit) => {
    try {
      const res = await yt.search(query, { filter, limit });
      return flattenResults(Array.isArray(res) ? res : (res?.results || [])).map(toCandidate);
    } catch (_) {
      return [];
    }
  };
  const pickBest = (candidates) => {
    let best = null;
    for (const cand of candidates) {
      const result = calculateMatchScore(sp, cand);
      if (!best || result.score > best.result.score) best = { candidate: cand, result };
    }
    return best;
  };

  let candidates = primaryArtist ? await search(`${sp.title} by ${primaryArtist}`, 'songs', 10) : await search(sp.title, 'songs', 10);
  if (!candidates.length) candidates = await search(`${sp.title} ${primaryArtist}`.trim(), 'songs', 5);
  let best = pickBest(candidates);

  if (!best || best.result.score < 60) {
    const videos = await search(`${sp.title} ${primaryArtist}`.trim(), 'videos', 5);
    const bestVideo = pickBest(videos);
    if (bestVideo && (!best || bestVideo.result.score > best.result.score)) best = bestVideo;
  }

  if (best && isGoodMatch(best.result)) return { ...best.candidate, score: best.result.score };
  return null;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

/* ---------- binarka Melody Shift ---------- */

function findBinary() {
  const override = process.env.BLUETUBE_MELODY_SHIFT_BIN;
  if (override) return override;
  const name = process.platform === 'win32' ? 'melody-shift.exe' : 'melody-shift';
  const dirs = [
    path.join(process.resourcesPath || '', 'bin'),
    path.join(__dirname, '..', 'vendor', 'bin'),
  ];
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (candidate && dir && require('fs').existsSync(candidate)) return candidate;
  }
  return '';
}

function killProcessTree(child) {
  if (!child) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return;
    }
  } catch (_) {}
  try { child.kill(); } catch (_) {}
}

function runMelodyShiftBinary(url, onSpawn) {
  return new Promise((resolve, reject) => {
    const bin = findBinary();
    if (!bin) {
      reject(new Error('Brak binarki Melody Shift (melody-shift.exe). Zbuduj ją skryptem melody-shift/build.ps1.'));
      return;
    }
    const child = execFile(bin, [url], {
      timeout: BINARY_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      const text = String(stdout || '').trim();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (_) {}
      if (parsed && parsed.error) {
        reject(new Error(String(parsed.error)));
        return;
      }
      if (error && !parsed) {
        if (error.killed || /timed? ?out/i.test(String(error.message || ''))) {
          reject(new Error('Pobieranie playlisty ze Spotify trwało zbyt długo. Spróbuj ponownie.'));
          return;
        }
        const detail = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
        reject(new Error(detail || 'Nie udało się pobrać playlisty ze Spotify.'));
        return;
      }
      if (!parsed || !Array.isArray(parsed.tracks)) {
        reject(new Error('Binarka Melody Shift zwróciła nieprawidłowe dane.'));
        return;
      }
      resolve(parsed);
    });
    if (typeof onSpawn === 'function') onSpawn(child);
  });
}

module.exports = function createSpotifyImport({ getClient, getMainWindow, sendToMain, runBinary }) {
  const progress = (payload) => {
    if (typeof sendToMain === 'function') sendToMain('yt:spotify-progress', payload);
    else getMainWindow?.()?.webContents?.send('yt:spotify-progress', payload);
  };
  let running = false;
  let cancelled = false;
  let activeChild = null;
  const cancelledError = () => {
    const err = new Error('Import anulowany.');
    err.cancelled = true;
    return err;
  };
  const run = runBinary
    ? runBinary
    : (url) => runMelodyShiftBinary(url, (child) => { activeChild = child; });

  const cancelSpotifyImport = () => {
    if (!running) return false;
    cancelled = true;
    killProcessTree(activeChild);
    activeChild = null;
    return true;
  };

  const addInBatches = async (yt, playlistId, videoIds, onBatch) => {
    let lastError = null;
    let added = 0;
    for (let i = 0; i < videoIds.length; i += ADD_BATCH_SIZE) {
      if (cancelled) throw cancelledError();
      const batch = videoIds.slice(i, i + ADD_BATCH_SIZE);
      try {
        await yt.addPlaylistItems(playlistId, { videoIds: batch });
      } catch (error) {
        lastError = error;
        try {
          await yt.addPlaylistItems(playlistId, { videoIds: batch });
          lastError = null;
        } catch (retryError) {
          lastError = retryError;
          throw lastError;
        }
      }
      added += batch.length;
      if (typeof onBatch === 'function') onBatch(added);
    }
    return true;
  };

  const importSpotifyPlaylist = async (url) => {
    if (!parseSpotifyUrl(url)) throw new Error('Nieprawidłowy link do playlisty Spotify.');
    if (running) throw new Error('Import playlisty ze Spotify już trwa.');
    running = true;
    cancelled = false;
    try {
      progress({ stage: 'fetch' });
      const data = await run(String(url).trim());
      if (cancelled) throw cancelledError();
      activeChild = null;
      const tracks = tracksFromJson(data);
      if (!tracks.length) throw new Error('Playlista Spotify nie zawiera utworów.');
      const name = String(data.name || 'Import ze Spotify').trim().slice(0, 150) || 'Import ze Spotify';
      const truncated = !!data.truncated;
      const total = tracks.length;
      progress({ stage: 'search-start', name, total, sourceTotal: Number(data.total) || total });

      const yt = await getClient();
      progress({ stage: 'playlist', name });
      const playlistId = await yt.createPlaylist(name, '', { privacyStatus: 'PRIVATE' });
      const playlist = typeof playlistId === 'string' ? playlistId : (playlistId?.playlistId || playlistId?.id || playlistId?.browseId || '');
      if (!playlist) throw new Error('Nie udało się utworzyć playlisty na koncie YouTube Music.');

      let done = 0;
      const matches = await mapWithConcurrency(tracks, SEARCH_CONCURRENCY, async (sp) => {
        if (cancelled) throw cancelledError();
        const found = await matchTrack(yt, sp);
        if (cancelled) throw cancelledError();
        done++;
        progress({ stage: 'search', current: done, total, title: sp.title, artist: sp.artist, ok: !!(found && found.videoId), ytTitle: found?.title || '' });
        return { sp, found };
      });
      if (cancelled) throw cancelledError();

      const added = [];
      const notFound = [];
      const videoIds = [];
      const seen = new Set();
      for (const { sp, found } of matches) {
        if (found && found.videoId) {
          added.push({ title: sp.title, artist: sp.artist, videoId: found.videoId, ytTitle: found.title || '' });
          if (!seen.has(found.videoId)) {
            seen.add(found.videoId);
            videoIds.push(found.videoId);
          }
        } else {
          notFound.push({ title: sp.title, artist: sp.artist });
        }
      }

      if (videoIds.length) {
        progress({ stage: 'add', current: 0, total: videoIds.length });
        await addInBatches(yt, playlist, videoIds, (current) => {
          progress({ stage: 'add', current, total: videoIds.length });
        });
      }
      if (cancelled) throw cancelledError();

      const result = {
        name,
        playlistId: playlist,
        total,
        truncated,
        added,
        notFound,
        sourceTotal: Number(data.total) || total,
      };
      progress({ stage: 'done', name, total, added: added.length, notFound: notFound.length, truncated });
      return result;
    } catch (error) {
      if (cancelled || error?.cancelled) {
        progress({ stage: 'cancelled' });
        return { cancelled: true };
      }
      throw error;
    } finally {
      running = false;
      cancelled = false;
      activeChild = null;
    }
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('yt:spotify-import', (_e, url) => importSpotifyPlaylist(url));
    ipcMain.handle('yt:spotify-cancel', () => cancelSpotifyImport());
  };

  return { registerIpc, importSpotifyPlaylist, cancelSpotifyImport };
};

module.exports._internals = {
  parseSpotifyUrl,
  normalizeTitle,
  normalizeArtist,
  similarity,
  parseDurationSeconds,
  calculateMatchScore,
  isGoodMatch,
  normalizeSpotifyTrack,
  tracksFromJson,
  findBinary,
};
