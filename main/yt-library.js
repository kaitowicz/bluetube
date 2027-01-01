'use strict';
/* bluetube music — biblioteka YouTube Music: wyszukiwanie, playlisty, artysta, tekst, oceny */

const fs = require('fs');
const path = require('path');

const VIDEO_ID_RE = /^[\w-]{11}$/;
const SEARCH_FILTERS = new Set(['songs', 'videos', 'albums', 'artists', 'playlists', 'community_playlists', 'featured_playlists', 'profiles', 'podcasts', 'episodes']);
const WATCH_CACHE_TTL_MS = 30000;
const WATCH_TIMEOUT_MS = 10000;
const TRACK_PLAY_DEDUPE_MS = 30000;

const isVideoId = (v) => typeof v === 'string' && VIDEO_ID_RE.test(v);

// videoId z linku (watch?v=, youtu.be/, /shorts/, /embed/) albo goły 11-znakowy id
const vidFromString = (s) => {
  const str = String(s || '');
  if (isVideoId(str)) return str;
  const m = str.match(/[?&]v=([\w-]{11})/) || str.match(/(?:youtu\.be|shorts|embed|live)\/([\w-]{11})/);
  return m ? m[1] : '';
};

const simplify = (item = {}) => ({
  id: item.videoId || item.browseId || item.playlistId || item.channelId || '',
  type: item.resultType || item.item_type || (item.videoId ? 'video' : item.playlistId ? 'playlist' : item.channelId ? 'artist' : 'item'),
  title: item.title || item.artist || 'Bez tytułu',
  artist: item.artists?.[0]?.name || item.author?.name || item.author || item.album?.name || '',
  artistId: item.artists?.[0]?.id || item.author?.id || '',
  album: item.album?.name || (typeof item.album === 'string' ? item.album : '') || item.albumName || '',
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

/* Stara wersja sprawdzała `result.includes(item)` dla każdego elementu (O(n²))
   i mogła dopisać ten sam obiekt dwa razy. Teraz: jeden Set i iteracja po kolei. */
const flatten = (items = [], result = [], seen = new Set()) => {
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const isTrack = !Array.isArray(item) && (item.title || item.artist);
    if (isTrack && !seen.has(item)) { seen.add(item); result.push(item); }
    if (Array.isArray(item.items)) flatten(item.items, result, seen);
    if (Array.isArray(item.contents)) flatten(item.contents, result, seen);
    if (item.thumbnail && !item.thumbnails && !seen.has(item)) { seen.add(item); result.push(item); }
  }
  return result;
};

module.exports = function createLibrary({ app, dialog, fs: fsDep, path: pathDep, getMainWindow, getClient }) {
  const fsimpl = fsDep || fs;
  const pathimpl = pathDep || path;
  const client = getClient;

  const safeCall = async (fn) => {
    try { return await fn(); } catch (error) {
      const raw = String(error?.message || '');
      if (/timed? ?out|abort/i.test(raw) && !raw.startsWith('Nie udało')) {
        throw new Error('YouTube Music nie odpowiedział na czas. Spróbuj ponownie.');
      }
      throw new Error(raw || 'Nie udało się pobrać danych z YouTube Music.');
    }
  };
  const isTimeoutError = (error) => /timed? ?out|abort/i.test(String(error?.message || error || ''));

  /* ---------- czasy utworów (cache + single-flight) ---------- */
  const trackDurationCache = new Map();
  const trackDurationRequests = new Map();
  const TRACK_DURATION_MAX = 1000;
  const durationOf = (videoId) => {
    if (!isVideoId(videoId)) throw new Error('Nieprawidłowy identyfikator utworu.');
    if (trackDurationCache.has(videoId)) return Promise.resolve(trackDurationCache.get(videoId));
    if (trackDurationRequests.has(videoId)) return trackDurationRequests.get(videoId);
    const request = safeCall(async () => {
      const song = await (await client()).getSong(videoId);
      const duration = Number(song?.videoDetails?.lengthSeconds);
      return Number.isFinite(duration) && duration > 0 ? duration : null;
    });
    trackDurationRequests.set(videoId, request);
    return request.then((duration) => {
      if (duration !== null) {
        trackDurationCache.set(videoId, duration);
        while (trackDurationCache.size > TRACK_DURATION_MAX) trackDurationCache.delete(trackDurationCache.keys().next().value);
      }
      return duration;
    }).finally(() => trackDurationRequests.delete(videoId));
  };

  /* ---------- watch playlist: lyricsId/relatedId + kolejka radia ----------
     yt:up-next i yt:watch-info pytają o to samo — jeden wynik na 30 s. */
  const watchCache = new Map();
  const watchPlaylist = (videoId, options = {}) => {
    if (!isVideoId(videoId)) return Promise.reject(new Error('Nieprawidłowy identyfikator utworu.'));
    const key = `${videoId}|${options.radio ? 'radio' : 'up'}`;
    const hit = watchCache.get(key);
    if (hit && Date.now() - hit.at < WATCH_CACHE_TTL_MS) return Promise.resolve(hit.p);
    const p = safeCall(async () => {
      const yt = await client();
      const request = () => yt.getWatchPlaylist({ videoId, ...options, signal: AbortSignal.timeout(WATCH_TIMEOUT_MS) });
      try {
        return await request();
      } catch (error) {
        if (!isTimeoutError(error)) throw error;
        return await request();
      }
    });
    watchCache.set(key, { at: Date.now(), p });
    while (watchCache.size > 40) watchCache.delete(watchCache.keys().next().value);
    p.catch(() => watchCache.delete(key));
    return p;
  };

  /* ---------- historia odsłuchu: bez powtórek dla tego samego utworu ---------- */
  let lastTrackPlay = { videoId: '', at: 0 };
  const markTrackPlayed = async (videoId) => {
    if (!isVideoId(videoId)) return false;
    const now = Date.now();
    if (lastTrackPlay.videoId === videoId && now - lastTrackPlay.at < TRACK_PLAY_DEDUPE_MS) return true;
    lastTrackPlay = { videoId, at: now };
    const y = await client();
    const song = await y.getSong(videoId);
    if (song?.playbackTracking) await y.addHistoryItem({ playbackTracking: song.playbackTracking });
    return true;
  };

  const exportPlaylist = async (data, defaultName) => {
    const win = getMainWindow?.() || null;
    const safe = String(defaultName || 'playlist').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'playlist';
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Eksportuj playlistę do JSON',
      defaultPath: pathimpl.join(app.getPath('documents'), `${safe}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return false;
    fsimpl.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  };

  const importPlaylist = async () => {
    const win = getMainWindow?.() || null;
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Importuj playlistę z JSON',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    try {
      const j = JSON.parse(fsimpl.readFileSync(filePaths[0], 'utf8'));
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
        const str = typeof t === 'string';
        return {
          videoId: vidOf(t),
          title: str ? '' : (t?.title || t?.name || ''),
          artist: str ? '' : (t?.artist || t?.author || t?.artists?.[0]?.name || ''),
          album: str ? '' : (t?.album?.name || t?.album || ''),
          duration: str ? '' : (t?.duration || ''),
          thumbnail: str ? '' : (t?.thumbnail || thumbs?.[thumbs.length - 1]?.url || ''),
        };
      }).filter((t) => t.videoId);
      const name = (!Array.isArray(j) && (j?.name || j?.title)) || pathimpl.basename(filePaths[0], pathimpl.extname(filePaths[0]));
      return { name: String(name).slice(0, 100), tracks };
    } catch (err) {
      return { error: err.message || String(err) };
    }
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('yt:home', () => safeCall(async () => {
      const sections = await (await client()).getHome({ limit: 8 });
      return (Array.isArray(sections) ? sections : [])
        .map((s) => ({ title: s?.title || '', items: flatten([s]).filter((i) => i !== s).map(simplify).filter((i) => i.id) }))
        .filter((s) => s.items.length);
    }));

    ipcMain.handle('yt:search', (_e, query, options = {}) => safeCall(async () => {
      if (!String(query || '').trim()) return [];
      const items = await (await client()).search(query, {
        limit: Math.min(50, Math.max(1, Number(options.limit) || 30)),
        ...(SEARCH_FILTERS.has(options.filter) ? { filter: options.filter } : {}),
      });
      return flatten(items).map(simplify);
    }));

    ipcMain.handle('yt:duration', async (_e, videoId) => {
      if (!isVideoId(String(videoId || ''))) throw new Error('Nieprawidłowy identyfikator utworu.');
      return durationOf(String(videoId));
    });

    ipcMain.handle('yt:playlists', () => safeCall(async () => (await client()).getLibraryPlaylists({ limit: 30 }).then((items) => items.map(simplify))));

    ipcMain.handle('yt:playlist', (_e, id) => {
      if (!id) throw new Error('Brak identyfikatora playlisty.');
      return safeCall(async () => {
        const p = await (await client()).getPlaylist(id, { limit: 200 });
        return { ...simplify(p), tracks: (p.tracks || []).map(simplify) };
      });
    });

    ipcMain.handle('yt:album', (_e, id) => {
      if (!id) throw new Error('Brak identyfikatora albumu.');
      return safeCall(async () => {
        const y = await client();
        const browseId = String(id).startsWith('OLAK') ? await y.getAlbumBrowseId(id) : id;
        const album = await y.getAlbum(browseId);
        return { ...simplify(album), tracks: (album.tracks || []).map(simplify) };
      });
    });

    ipcMain.handle('yt:liked', () => safeCall(async () => {
      const p = await (await client()).getLikedSongs({ limit: 200 });
      return { ...simplify(p), tracks: (p.tracks || []).map(simplify) };
    }));

    ipcMain.handle('yt:up-next', (_e, videoId) => safeCall(async () => {
      const p = await watchPlaylist(videoId);
      return {
        tracks: (p.tracks || []).map(simplify),
        lyricsId: p.lyrics || null,
        relatedId: p.related || null,
      };
    }));

    ipcMain.handle('yt:watch-info', (_e, videoId) => safeCall(async () => {
      const p = await watchPlaylist(videoId);
      return { lyricsId: p.lyrics || null, relatedId: p.related || null };
    }));

    ipcMain.handle('yt:radio', (_e, videoId) => safeCall(async () => {
      const p = await watchPlaylist(videoId, { radio: true });
      return { tracks: (p.tracks || []).map(simplify), radioId: p.playlistId || null };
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
      try { l = await y.getLyrics(browseId, { timestamps: true }); } catch (_) { l = await y.getLyrics(browseId); }
      if (!l) return null;
      if (l.hasTimestamps) return { timed: l.lyrics };
      return { plain: l.lyrics };
    }));

    ipcMain.handle('yt:rate', (_e, videoId, rating) => safeCall(async () => {
      await (await client()).rateSong(videoId, rating);
      return true;
    }));

    ipcMain.handle('yt:track-play', (_e, videoId) => safeCall(() => markTrackPlayed(videoId)));

    ipcMain.handle('yt:add-to-playlist', (_e, playlistId, videoIds) => safeCall(async () => {
      const ids = [...new Set((Array.isArray(videoIds) ? videoIds : []).filter(isVideoId))];
      if (!playlistId || !ids.length) return 'STATUS_SUCCEEDED';
      const res = await (await client()).addPlaylistItems(playlistId, { videoIds: ids });
      return res?.status || 'ok';
    }));

    ipcMain.handle('yt:create-playlist', (_e, title) => safeCall(async () => {
      const clean = String(title || '').trim().slice(0, 150);
      if (!clean) throw new Error('Podaj nazwę playlisty.');
      const res = await (await client()).createPlaylist(clean, '', { privacyStatus: 'PRIVATE' });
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
      const id = String(playlistId || '').replace(/^VL/, '');
      if (!id) throw new Error('Brak identyfikatora playlisty.');
      // Ulubione (LM/LL) to nie zwykła playlista — YouTube odrzuca edycję z błędem 400.
      if (id === 'LM' || id === 'LL') {
        throw new Error('Z playlisty Ulubione usuwa się utwory przez „nie lubię”.');
      }
      const y = await client();
      const okStatus = (res) => {
        const s = res?.status ?? res;
        return typeof s === 'string' ? s.includes('SUCCEEDED') : !!s;
      };
      const isPrecondition = (error) => /HTTP 400|precondition/i.test(String(error?.message || ''));
      const attempt = async (list) => {
        try {
          const res = await y.removePlaylistItems(playlistId, list);
          return { ok: okStatus(res), res };
        } catch (error) {
          if (!isPrecondition(error)) throw error;
          return { ok: false, error };
        }
      };
      const first = await attempt(videos);
      if (first.ok) return first.res?.status || first.res;
      // setVideoId mógł się przedawnić (playlista zmieniona w innym miejscu).
      // Pobieramy świeżą listę i dopasowujemy wpisy jeszcze raz, potem jedna ponowna próba.
      const fresh = await y.getPlaylist(id, { limit: 200 }).catch(() => null);
      const tracks = (fresh?.tracks || []).filter((t) => t.setVideoId);
      const bySet = new Map(tracks.map((t) => [t.setVideoId, t]));
      const freshItems = [];
      for (const item of videos) {
        const found = bySet.get(item.setVideoId) || tracks.find((t) => t.videoId === item.videoId);
        if (found && !freshItems.some((f) => f.setVideoId === found.setVideoId)) {
          freshItems.push({ videoId: found.videoId || item.videoId, setVideoId: found.setVideoId });
        }
      }
      if (freshItems.length) {
        const second = await attempt(freshItems);
        if (second.ok) return second.res?.status || second.res;
      }
      throw new Error('YouTube odrzucił usunięcie utworu z playlisty. Otwórz playlistę ponownie i spróbuj jeszcze raz.');
    }));

    ipcMain.handle('yt:export-playlist', (_e, data, defaultName) => exportPlaylist(data, defaultName));
    ipcMain.handle('yt:import-playlist', () => importPlaylist());

    ipcMain.handle('yt:history', (_e, limit) => safeCall(async () => {
      const items = await (await client()).getHistory();
      return (Array.isArray(items) ? items : []).slice(0, Math.min(200, Math.max(1, Number(limit) || 60))).map(simplify);
    }));
  };

  return { registerIpc, simplify, flatten, isVideoId };
};

module.exports._internals = { simplify, flatten, vidFromString, isVideoId };
