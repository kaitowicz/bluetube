/* global ytmusic */

const $ = (sel) => document.querySelector(sel);
const content = $('#content');
const audioA = $('#audio');
const audioB = document.createElement('audio');
audioB.preload = 'auto';
window.__audioEls = [audioA, audioB];
let audio = audioA;
const hasMediaSession = 'mediaSession' in navigator;
let lastPosSync = 0;
const XF_MS = 1600;
const queuePanel = $('#queuePanel');
const queueList = $('#queueList');

const state = {
  queue: [],
  index: -1,
  current: null,
  shuffle: false,
  repeat: 'off', // off | all | one
  loading: false,
  loggedIn: false,
};

const safe = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const thumb = (item) => item.thumbnail || item.thumbnails?.[0]?.url || '';
const artistOf = (item) => item.artists?.[0]?.name || item.artist || item.author || '';
const durOf = (item) => item.length || item.duration || '';
const itemData = (item) => encodeURIComponent(JSON.stringify(item));

/* ---------- Cache zakładek (localStorage + TTL, instant paint + refresh) ---------- */
let activeView = 'home';
const CACHE_PREFIX = 'bluetube:cache:';
const VIEW_TTL = { home: 10 * 60e3, playlists: 10 * 60e3, liked: 3 * 60e3, history: 3 * 60e3, search: 5 * 60e3 };
const cacheRead = (key) => {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
};
const cacheWrite = (key, v) => {
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v })); } catch (_) {}
};
const cacheFresh = (key, ttl) => {
  const c = cacheRead(key);
  return c && Date.now() - c.t < ttl ? c.v : null;
};
const cacheClearAll = () => {
  try { Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch (_) {}
};

const toastEl = $('#toast');
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

const shuffled = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function addToQueue(item) {
  if (!item?.videoId) return;
  if (state.queue.some((t) => t.videoId === item.videoId)) { toast(t('alreadyInQueue')); return; }
  state.queue.push(item);
  renderQueue();
  toast(t('addedToQueue', { title: item.title || t('track') }));
}

const cardHtml = (item) => `
  <article class="card" data-item="${itemData(item)}">
    <img src="${safe(thumb(item))}" alt="" loading="lazy" />
    <div class="card-title">${safe(item.title)}</div>
    <div class="card-sub">${safe(artistOf(item) || item.views || 'YouTube Music')}</div>
  </article>`;

const rowHtml = (item, opts = {}) => `
  <article class="row ${opts.playing ? 'playing' : ''}" data-item="${itemData(item)}">
    <img src="${safe(thumb(item))}" alt="" loading="lazy" />
    <div class="row-main">
      <div class="row-title">${safe(item.title)}</div>
      <div class="row-sub">${safe(artistOf(item) || item.views || '')}</div>
    </div>
    <span class="row-dur">${safe(durOf(item))}</span>
    <button class="row-more" data-i18n-title="more" title="${safe(t('more'))}">⋯</button>
    <button class="row-add" data-i18n-title="addToQueue" title="${safe(t('addToQueue'))}">＋</button>
    <span class="row-play">${opts.playing ? '♫' : '▶'}</span>
  </article>`;

/* ---------- Rendering ---------- */

function setView(name) {
  activeView = name;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
}

async function view(name) {
  setView(name);
  content.innerHTML = `<div class="skeleton">${safe(t('loading'))}</div>`;
  try {
    if (name === 'home') return renderHome();
    if (name === 'playlists') return renderPlaylists();
    if (name === 'liked') return renderLiked();
    if (name === 'history') return renderHistory();
    if (name === 'downloads') return renderDownloads();
    if (name === 'search') return renderSearchPrompt();
  } catch (err) {
    content.innerHTML = `<div class="empty">${safe(err.message)}</div>`;
  }
}

function bindItems() {
  content.querySelectorAll('[data-item]').forEach((el) => {
    el.onclick = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      if (e.target.closest('.row-more')) { openTrackMenu(item, undefined, undefined, e.target.closest('.row-more')); return; }
      openItem(item);
    };
    el.oncontextmenu = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (!item?.videoId) return;
      e.preventDefault();
      openTrackMenu(item, e.clientX, e.clientY);
    };
  });
}

function bindQueueRows(tracks, root = content) {
  root.querySelectorAll('.row').forEach((el) => {
    el.onclick = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      if (e.target.closest('.row-more')) { openTrackMenu(item, undefined, undefined, e.target.closest('.row-more')); return; }
      const idx = tracks.findIndex((t) => (t.videoId || '') === (item.videoId || ''));
      playQueue(tracks, idx < 0 ? 0 : idx);
    };
    el.oncontextmenu = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (!item?.videoId) return;
      e.preventDefault();
      openTrackMenu(item, e.clientX, e.clientY);
    };
  });
}

function paintHome(sections) {
  const flat = sections.flatMap((s) => (s.contents || s.items || []).map((it) => ({ ...it, section: s.title })));
  const playlists = flat.filter((i) => i.playlistId || i.type === 'playlist').slice(0, 18);
  const songs = flat.filter((i) => i.videoId).slice(0, 18);

  content.innerHTML = `
    <div class="hero">
      <div>
        <h1>Witaj w bluetube<br/>music</h1>
        <p>${safe(t('homeTagline'))}</p>
      </div>
      <img class="hero-art" src="${safe(thumb(playlists[0] || songs[0] || {}))}" alt="" />
    </div>
    ${playlists.length ? `<div class="section"><div class="section-head"><h2>${safe(t('playlistsForYou'))}</h2></div><div class="card-grid">${playlists.map(cardHtml).join('')}</div></div>` : ''}
    ${songs.length ? `<div class="section"><div class="section-head"><h2>${safe(t('worthListening'))}</h2></div><div class="row-list">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div></div>` : ''}
    ${!playlists.length && !songs.length ? `<div class="empty">${safe(t('noData'))}</div>` : ''}
  `;
  bindItems();
}

async function renderHome() {
  const key = 'home';
  const hit = cacheFresh(key, VIEW_TTL.home);
  if (hit) paintHome(hit);
  try {
    const sections = await ytmusic.home();
    cacheWrite(key, sections);
    if (activeView === 'home') paintHome(sections);
  } catch (err) {
    if (!hit) throw err;
  }
}

function paintPlaylists(items) {
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('yourPlaylists'))}</h1><p>${safe(t('playlistsFromAccount'))}</p></div></div>
    ${items.length ? `<div class="card-grid">${items.map(cardHtml).join('')}</div>` : `<div class="empty">${safe(t('noPlaylists'))}</div>`}
  `;
  bindItems();
}

async function renderPlaylists() {
  const key = 'playlists';
  const hit = cacheFresh(key, VIEW_TTL.playlists);
  if (hit) paintPlaylists(hit);
  try {
    const items = await ytmusic.playlists();
    cacheWrite(key, items);
    if (activeView === 'playlists') paintPlaylists(items);
  } catch (err) {
    if (!hit) throw err;
  }
}

function paintLiked(liked) {
  const tracks = liked.tracks || [];
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('likedSongs'))}</h1><p>${safe(t('likedCount', { n: tracks.length }))}</p></div></div>
    ${tracks.length ? `<div class="row-list">${tracks.map((t) => rowHtml(t, { playing: isCurrent(t) })).join('')}</div>` : `<div class="empty">${safe(t('noLiked'))}</div>`}
  `;
  bindQueueRows(tracks);
}

async function renderLiked() {
  const key = 'liked';
  const hit = cacheFresh(key, VIEW_TTL.liked);
  if (hit) paintLiked(hit);
  try {
    const liked = await ytmusic.liked();
    cacheWrite(key, liked);
    if (activeView === 'liked') paintLiked(liked);
  } catch (err) {
    if (!hit) throw err;
  }
}

function paintHistory(items) {
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('historyTitle'))}</h1><p>${safe(t('historySub'))}</p></div></div>
    ${items.length ? `<div class="row-list">${items.map((t) => rowHtml(t, { playing: isCurrent(t) })).join('')}</div>` : `<div class="empty">${safe(t('noHistory'))}</div>`}
  `;
  bindQueueRows(items);
}

async function renderHistory() {
  const key = 'history';
  const hit = cacheFresh(key, VIEW_TTL.history);
  if (hit) paintHistory(hit);
  try {
    const items = await ytmusic.history();
    cacheWrite(key, items);
    if (activeView === 'history') paintHistory(items);
  } catch (err) {
    if (!hit) throw err;
  }
}

const fmtSize = (bytes) => {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

async function renderDownloads() {
  const files = await ytmusic.downloads();
  const items = files.map((f) => ({
    videoId: f.videoId || '',
    title: f.title,
    artist: '',
    thumbnail: '',
    duration: fmtSize(f.size),
    localUrl: f.url,
    file: f.file,
    size: f.size,
    mtime: f.mtime,
  }));
  content.innerHTML = `
    <div class="hero">
      <div><h1>${safe(t('downloadsTitle'))}</h1><p>${safe(t('downloadsSub', { n: files.length }))}</p></div>
      <button class="btn btn-ghost" id="openDlFolder">▤ ${safe(t('openFolder'))}</button>
    </div>
    ${files.length ? `<div class="row-list">${files.map((f, i) => `
      <article class="row" data-i="${i}">
        <div class="row-main" style="display:flex;align-items:center;gap:15px;min-width:0;flex:1">
          <span style="width:56px;height:56px;flex:none;border-radius:10px;background:linear-gradient(135deg,rgba(56,189,248,.25),rgba(47,143,255,.15));border:1px solid var(--line);display:grid;place-items:center;font-size:22px">♫</span>
          <div style="min-width:0">
            <div class="row-title">${safe(f.title)}</div>
            <div class="row-sub">MP3 · ${safe(fmtSize(f.size))} · ${safe(new Date(f.mtime).toLocaleDateString())}</div>
          </div>
        </div>
        <span class="row-dur">${safe(f.videoId ? 'YT' : '')}</span>
        <button class="row-del" data-i="${i}" title="${safe(t('remove'))}">✕</button>
        <span class="row-play">▶</span>
      </article>`).join('')}</div>` : `<div class="empty">${safe(t('noDownloads'))}</div>`}
  `;
  $('#openDlFolder').onclick = () => ytmusic.openDownloads();
  content.querySelectorAll('.row').forEach((el) => {
    const i = Number(el.dataset.i);
    el.onclick = async (e) => {
      if (e.target.closest('.row-del')) {
        const f = files[i];
        if (!f) return;
        try { await ytmusic.deleteDownload(f.file); renderDownloads(); }
        catch (err) { toast(err.message || t('error')); }
        return;
      }
      playQueue(items, i);
    };
  });
}

function renderSearchPrompt() {
  content.innerHTML = `<div class="empty">${safe(t('searchPrompt'))}</div>`;
}

function paintSearch(query, results) {
  const songs = results.filter((r) => r.videoId);
  const others = results.filter((r) => !r.videoId);
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('resultsFor', { q: query }))}</h1><p>${safe(t('resultsStats', { s: songs.length, o: others.length }))}</p></div></div>
    ${songs.length ? `<div class="section"><div class="section-head"><h2>${safe(t('songs'))}</h2></div><div class="row-list">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div></div>` : ''}
    ${others.length ? `<div class="section"><div class="section-head"><h2>${safe(t('playlistsArtists'))}</h2></div><div class="card-grid">${others.map(cardHtml).join('')}</div></div>` : ''}
    ${!results.length ? `<div class="empty">${safe(t('nothingFound'))}</div>` : ''}
  `;
  bindQueueRows(songs);
  content.querySelectorAll('.card-grid [data-item]').forEach((el) => {
    el.onclick = () => openItem(JSON.parse(decodeURIComponent(el.dataset.item)));
  });
}

async function renderSearch(query) {
  const key = `search:${query.toLowerCase()}`;
  const hit = cacheFresh(key, VIEW_TTL.search);
  if (hit) paintSearch(query, hit);
  try {
    const results = await ytmusic.search(query, { limit: 40 });
    cacheWrite(key, results);
    if (activeView === 'search') paintSearch(query, results);
  } catch (err) {
    if (!hit) throw err;
  }
}

async function openItem(item) {
  try {
    if (item.videoId) {
      const next = await ytmusic.upNext(item.videoId);
      const queue = next.tracks?.length ? next.tracks : [item];
      if (next.lyricsId || next.relatedId) {
        infoCache[item.videoId] = { lyricsId: next.lyricsId, relatedId: next.relatedId };
      }
      playQueue(queue, 0);
      return;
    }
    const id = item.playlistId || item.id || item.browseId || '';
    const artistId = item.channelId || (id.startsWith('UC') ? id : '');
    if (artistId) return renderArtist(artistId);
    const isAlbum = item.type === 'album' || /^(OLAK|MPRE)/.test(id);
    const isPlaylist = !isAlbum && (item.type === 'playlist' || /^(RD|PL|VL|FL)/.test(id));
    if (isAlbum || isPlaylist) {
      const p = isAlbum ? await ytmusic.album(id) : await ytmusic.playlist(id);
      const tracks = p.tracks || [];
      content.innerHTML = `
        <div class="hero">
          <img class="hero-art" src="${safe(thumb(p) || thumb(tracks[0] || {}))}" alt="" />
          <div>
            <h1>${safe(p.title)}</h1>
            <p>${safe(artistOf(p) || t('playlist'))} · ${safe(t('tracksCount', { n: tracks.length }))}</p>
            <div style="margin-top:14px;display:flex;gap:10px">
              <button class="btn btn-primary" id="playAll">▶ ${safe(t('playAll'))}</button>
              <button class="btn btn-ghost" id="shuffleAll">⇄ ${safe(t('shuffleBtn'))}</button>
            </div>
          </div>
        </div>
        <div class="row-list">${tracks.map((t) => rowHtml(t, { playing: isCurrent(t) })).join('')}</div>
      `;
      $('#playAll').onclick = () => playQueue(tracks, 0);
      $('#shuffleAll').onclick = () => playQueue(shuffled(tracks), 0);
      bindQueueRows(tracks);
      return;
    }
    // artysta / inne -> szukaj podobnych
    const results = await ytmusic.search(item.title || '', { filter: 'songs', limit: 30 });
    renderSearchResultsOnly(results);
  } catch (err) {
    toast(err.message || t('error'));
  }
}

async function renderArtist(channelId) {
  const a = await ytmusic.artist(channelId);
  const songs = a.songs || [];
  const stat = [a.monthlyListeners && `${a.monthlyListeners} ${t('monthlyListeners')}`, a.subscribers].filter(Boolean).join(' · ');

  content.innerHTML = `
    <div class="hero">
      <img class="hero-art artist-art" src="${safe(a.thumbnail)}" alt="" />
      <div>
        <h1>${safe(a.name)}</h1>
        <p>${safe(stat || t('artist'))}</p>
        <div style="margin-top:14px;display:flex;gap:10px">
          ${songs.length ? `<button class="btn btn-primary" id="artistPlay">▶ ${safe(t('play'))}</button><button class="btn btn-ghost" id="artistShuffle">⇄ ${safe(t('shuffleBtn'))}</button>` : ''}
        </div>
      </div>
    </div>
    ${songs.length ? `<div class="section"><div class="section-head"><h2>${safe(t('topSongs'))}</h2></div><div class="row-list" id="artistSongs">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div></div>` : ''}
    ${a.albums?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('albums'))}</h2></div><div class="card-grid">${a.albums.map(cardHtml).join('')}</div></div>` : ''}
    ${a.videos?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('videos'))}</h2></div><div class="row-list" id="artistVideos">${a.videos.map((v) => rowHtml(v, { playing: isCurrent(v) })).join('')}</div></div>` : ''}
    ${a.related?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('relatedArtists'))}</h2></div><div class="card-grid">${a.related.map(cardHtml).join('')}</div></div>` : ''}
    ${!songs.length && !a.albums?.length ? `<div class="empty">${safe(t('noArtistData'))}</div>` : ''}
  `;
  if (songs.length) {
    $('#artistPlay').onclick = () => playQueue(songs, 0);
    $('#artistShuffle').onclick = () => playQueue(shuffled(songs), 0);
    bindQueueRows(songs, $('#artistSongs'));
  }
  if (a.videos?.length) bindQueueRows(a.videos, $('#artistVideos'));
  content.querySelectorAll('.card-grid [data-item]').forEach((el) => {
    el.onclick = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      openItem(item);
    };
  });
}

function renderSearchResultsOnly(songs) {
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('similarSongs'))}</h1><p>${safe(t('searchResults'))}</p></div></div>
    <div class="row-list">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div>
  `;
  bindQueueRows(songs);
}

/* ---------- Playback ---------- */

const infoCache = {};
async function trackInfo(videoId) {
  if (!infoCache[videoId]) {
    infoCache[videoId] = await ytmusic.watchInfo(videoId).catch(() => ({ lyricsId: null }));
  }
  return infoCache[videoId];
}

function isCurrent(item) {
  return state.current && item.videoId && item.videoId === state.current.videoId;
}

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function playQueue(tracks, start = 0) {
  if (!switchReady()) return;
  state.queue = (tracks || []).filter((t) => t.videoId || t.localUrl);
  if (!state.queue.length) return;
  state.index = Math.max(0, Math.min(start, state.queue.length - 1));
  if (state.shuffle) state.index = Math.floor(Math.random() * state.queue.length);
  await loadCurrent();
  renderQueue();
}

async function playIndex(i, force = false) {
  if (!force && !switchReady()) return;
  if (i < 0 || i >= state.queue.length) return;
  state.index = i;
  await loadCurrent();
  renderQueue();
}

const xfadeBar = $('#xfadeBar');
const SWITCH_COOLDOWN_MS = 5000;
let loadSeq = 0;
let pendingLoads = 0;
let lastSwitchAt = 0;
let noSwitchFx = false;
const switchReady = () => performance.now() - lastSwitchAt >= SWITCH_COOLDOWN_MS;

function showSwitchUI(prev, cur) {
  const t1 = prev ? thumb(prev) : '';
  $('#xfArt1').style.display = t1 ? '' : 'none';
  if (t1) $('#xfArt1').src = t1;
  $('#xfTitle1').textContent = prev?.title || t('track');
  $('#xfArtist1').textContent = prev ? artistOf(prev) : '';
  const t2 = thumb(cur);
  $('#xfArt2').style.display = t2 ? '' : 'none';
  if (t2) $('#xfArt2').src = t2;
  $('#xfTitle2').textContent = cur?.title || '';
  $('#xfArtist2').textContent = artistOf(cur);
  xfadeBar.querySelector('.xf-label').textContent = t('switching');
  xfadeBar.classList.remove('hidden');
}

async function loadCurrent() {
  const item = state.queue[state.index];
  if (!item) return;
  lastSwitchAt = performance.now();
  pendingLoads++;
  const seq = ++loadSeq;
  const prevItem = state.current;
  state.current = item;
  const switchTimer = noSwitchFx ? null : setTimeout(() => { if (seq === loadSeq) showSwitchUI(prevItem, item); }, 40);
  document.querySelector('.player').classList.add('loading');
  try {
    const url = item.localUrl || await ytmusic.stream(item.videoId);
    if (seq !== loadSeq) return;
    const prevEl = audio;
    const nextEl = prevEl === audioA ? audioB : audioA;
    const wasPlaying = !prevEl.paused && !prevEl.ended && !!prevEl.getAttribute('src');
    nextEl.src = url;
    nextEl.muted = prevEl.muted;
    nextEl.volume = wasPlaying ? 0 : volLevel;
    if (pendingSeek != null && pendingSeek > 0) {
      const st = pendingSeek;
      nextEl.addEventListener('loadedmetadata', () => { nextEl.currentTime = st; }, { once: true });
    }
    pendingSeek = null;
    await nextEl.play().catch(() => {});
    clearTimeout(switchTimer);
    if (seq !== loadSeq) { nextEl.pause(); return; }
    audio = nextEl;
    xfadeBar.classList.add('hidden');
    if (item.videoId) ytmusic.trackPlay?.(item.videoId).catch(() => {});

    $('#title').textContent = item.title || t('untitled');
    $('#artist').textContent = artistOf(item);
    $('#art').src = thumb(item);
    $('#duration').textContent = durOf(item) || '0:00';
    $('#currentTime').textContent = '0:00';
    $('#progressFill').style.width = '0%';
    updateLikeBtn();
    setupMarquee($('#title'), item.title || t('untitled'));
    setupMarquee($('#artist'), artistOf(item));
    activeLyric = -1;
    if (!lyricsPanel.classList.contains('hidden')) loadLyricsFor(item);

    if (wasPlaying) {
      fadeTo(prevEl, prevEl.volume, 0, XF_MS, () => prevEl.pause());
      fadeTo(nextEl, 0, volLevel, XF_MS, () => { nextEl.volume = volLevel; });
    }
    updatePlayIcon();
  } catch (err) {
    clearTimeout(switchTimer);
    xfadeBar.classList.add('hidden');
    document.querySelector('.player').classList.remove('loading');
    toast(err.message || t('couldNotPlay'));
    if (seq === loadSeq) next();
    return;
  } finally {
    pendingLoads--;
  }
  document.querySelector('.player').classList.remove('loading');
  markPlayingRows();
  prefetchNext();
}

function prefetchNext() {
  if (!state.queue.length) return;
  const depth = Math.min(3, state.queue.length - 1);
  for (let k = 1; k <= depth; k++) {
    let ni = state.index + k;
    if (ni >= state.queue.length) {
      if (state.repeat === 'all') ni -= state.queue.length;
      else break;
    }
    const id = state.queue[ni]?.videoId;
    if (id) ytmusic.streamPrefetch(id).catch(() => {});
  }
}

function updatePlayIcon() {
  $('#playBtn').textContent = audio.paused ? '▶' : '❚❚';
  updateMediaSession();
}

function fadeTo(el, from, to, dur, done) {
  const t0 = performance.now();
  (function step(now) {
    const k = Math.min(1, (now - t0) / dur);
    const e = k * k * (3 - 2 * k); // smoothstep
    el.volume = from + (to - from) * e;
    if (k < 1) requestAnimationFrame(step);
    else done?.();
  })(t0);
}

function markPlayingRows() {
  document.querySelectorAll('.row').forEach((el) => {
    try {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      el.classList.toggle('playing', isCurrent(item));
    } catch (_) {}
  });
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (!auto && !switchReady()) return;
  if (state.repeat === 'one' && auto) { loadCurrent(); return; }
  let ni;
  if (state.shuffle) {
    ni = Math.floor(Math.random() * state.queue.length);
    if (state.queue.length > 1 && ni === state.index) ni = (ni + 1) % state.queue.length;
  } else {
    ni = state.index + 1;
    if (ni >= state.queue.length) {
      if (state.repeat === 'all' || !auto) ni = 0;
      else { audio.pause(); updatePlayIcon(); return; }
    }
  }
  playIndex(ni, auto);
}

function prev() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (state.index > 0) playIndex(state.index - 1);
}

/* audio events — both elements share handlers; `audio` always points to the active one */
function wireAudioEvents(el) {
  el.addEventListener('play', updatePlayIcon);
  el.addEventListener('pause', updatePlayIcon);
  el.addEventListener('ended', (e) => { if (e.target === audio && pendingLoads === 0) next(true); });
  el.addEventListener('loadedmetadata', (e) => {
    $('#duration').textContent = fmt(e.target.duration);
  });
  el.addEventListener('waiting', () => document.querySelector('.player').classList.add('loading'));
  el.addEventListener('playing', () => document.querySelector('.player').classList.remove('loading'));
  el.addEventListener('error', (e) => {
    if (e.target !== audio) return;
    document.querySelector('.player').classList.remove('loading');
    if (state.current?.videoId) toast(t('audioError'));
  });
}
wireAudioEvents(audioA);
wireAudioEvents(audioB);

let lastUiTick = 0;
(function progressLoop(now) {
  if (audio.duration) {
    $('#progressFill').style.width = `${(audio.currentTime / audio.duration) * 100}%`;
  }
  if (now - lastUiTick > 250) {
    lastUiTick = now;
    $('#currentTime').textContent = fmt(audio.currentTime);
    highlightLyric();
  }
  if (hasMediaSession && isFinite(audio.duration) && audio.duration > 0 && now - lastPosSync > 1000) {
    lastPosSync = now;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.currentTime, audio.duration - 0.001),
      });
    } catch (_) {}
  }
  requestAnimationFrame(progressLoop);
})();

/* controls */
$('#playBtn').onclick = () => { if (audio.paused) audio.play(); else audio.pause(); };
$('#nextBtn').onclick = () => next(false);
$('#prevBtn').onclick = () => prev();
$('#shuffleBtn').onclick = () => {
  state.shuffle = !state.shuffle;
  $('#shuffleBtn').classList.toggle('active', state.shuffle);
};
$('#repeatBtn').onclick = () => {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  $('#repeatBtn').classList.toggle('active', state.repeat !== 'off');
  $('#repeatBtn').textContent = state.repeat === 'one' ? '↻1' : '↻';
  $('#repeatBtn').title = t(`repeat${state.repeat === 'off' ? 'Off' : state.repeat === 'all' ? 'All' : 'One'}`);
};
let volLevel = 0.8;
function syncVolumeUI() {
  $('#volume').value = Math.round(volLevel * 100);
  $('#volume').style.setProperty('--val', `${$('#volume').value}%`);
  $('#muteBtn').textContent = audio.muted ? '🔇' : '🔊';
}
$('#volume').oninput = (e) => {
  volLevel = e.target.value / 100;
  audio.volume = volLevel;
  e.target.style.setProperty('--val', `${e.target.value}%`);
  if (audio.muted && volLevel > 0) audio.muted = false;
  $('#muteBtn').textContent = audio.muted ? '🔇' : '🔊';
};
$('#volume').style.setProperty('--val', '80%');
$('#muteBtn').onclick = () => {
  audio.muted = !audio.muted;
  syncVolumeUI();
};
audioA.volume = volLevel;

/* ---------- Media Session — Bluetooth / klawisze multimedialne ---------- */

function updateMediaSession() {
  if (!hasMediaSession) return;
  try {
    if (!state.current?.videoId) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      return;
    }
    const src = thumb(state.current);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: state.current.title || t('untitled'),
      artist: artistOf(state.current),
      album: 'bluetube music',
      artwork: src ? [{ src, sizes: '480x480', type: 'image/jpeg' }] : [],
    });
    navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  } catch (_) {}
}

// next/prev omijają cooldown przełączania — przyciski BT nie powinny go blokować
function btNext() {
  if (!state.queue.length) return;
  let ni;
  if (state.shuffle) {
    ni = Math.floor(Math.random() * state.queue.length);
    if (state.queue.length > 1 && ni === state.index) ni = (ni + 1) % state.queue.length;
  } else {
    ni = state.index + 1;
    if (ni >= state.queue.length) ni = state.repeat === 'all' ? 0 : state.index;
  }
  playIndex(ni, true);
}
function btPrev() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (state.index > 0) playIndex(state.index - 1, true);
}

if (hasMediaSession) {
  const ms = navigator.mediaSession;
  const safeSeek = (pos) => {
    const d = audio.duration;
    if (isFinite(d) && d > 0) audio.currentTime = Math.min(d, Math.max(0, pos));
  };
  ms.setActionHandler('play', () => audio.play());
  ms.setActionHandler('pause', () => audio.pause());
  ms.setActionHandler('stop', () => audio.pause());
  ms.setActionHandler('previoustrack', btPrev);
  ms.setActionHandler('nexttrack', btNext);
  ms.setActionHandler('seekbackward', () => safeSeek(audio.currentTime - 10));
  ms.setActionHandler('seekforward', () => safeSeek(audio.currentTime + 10));
  ms.setActionHandler('seekto', (d) => { if (d?.seekTime != null) safeSeek(d.seekTime); });
}

/* progress seek */
const seek = (e) => {
  const rect = $('#progressBar').getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  if (audio.duration) audio.currentTime = ratio * audio.duration;
};
$('#progressBar').addEventListener('click', seek);

/* queue panel */
let dragIndex = -1;
let justDragged = false;

function renderQueue() {
  if (!state.queue.length) {
    queueList.innerHTML = `<div class="empty" style="padding:30px">${safe(t('queueEmpty'))}</div>`;
    return;
  }
  queueList.innerHTML = state.queue.map((item, i) => `
    <div class="queue-item ${i === state.index ? 'current' : ''}" data-i="${i}">
      <img src="${safe(thumb(item))}" alt="" />
      <div class="q-main">
        <div class="q-title">${safe(item.title)}</div>
        <div class="q-artist">${safe(artistOf(item))}</div>
      </div>
      <button class="q-remove" data-i="${i}" title="${safe(t('remove'))}">✕</button>
    </div>
  `).join('');
  const clearDropMarks = () => queueList.querySelectorAll('.drop-before,.drop-after')
    .forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  queueList.querySelectorAll('.queue-item').forEach((el) => {
    el.draggable = true;
    el.ondragstart = (e) => {
      dragIndex = Number(el.dataset.i);
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragIndex));
    };
    el.ondragend = () => {
      el.classList.remove('dragging');
      clearDropMarks();
      dragIndex = -1;
    };
    el.ondragover = (e) => {
      if (dragIndex < 0) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      el.classList.toggle('drop-before', !after);
      el.classList.toggle('drop-after', after);
      e.dataTransfer.dropEffect = 'move';
    };
    el.ondragleave = () => el.classList.remove('drop-before', 'drop-after');
    el.ondrop = (e) => {
      e.preventDefault();
      clearDropMarks();
      if (dragIndex < 0) return;
      const targetItem = state.queue[Number(el.dataset.i)];
      const r = el.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      const curId = state.queue[state.index]?.videoId;
      const [moved] = state.queue.splice(dragIndex, 1);
      let to = state.queue.indexOf(targetItem);
      if (to < 0) to = state.queue.length;
      else if (after) to += 1;
      state.queue.splice(to, 0, moved);
      state.index = curId ? state.queue.findIndex((t) => t.videoId === curId) : -1;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      renderQueue();
      markPlayingRows();
    };
    el.onclick = (e) => {
      if (justDragged) return;
      if (e.target.classList.contains('q-remove')) return;
      playIndex(Number(el.dataset.i));
    };
  });
  queueList.querySelectorAll('.q-remove').forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation();
      const i = Number(el.dataset.i);
      state.queue.splice(i, 1);
      if (state.index >= state.queue.length) state.index = state.queue.length - 1;
      else if (i < state.index) state.index--;
      renderQueue();
      markPlayingRows();
    };
  });
}

$('#queueToggle').onclick = () => queuePanel.classList.toggle('hidden');
$('#clearQueue').onclick = () => { state.queue = []; state.index = -1; state.current = null; renderQueue(); updateMediaSession(); };

/* like button — real rating via YouTube Music */
function updateLikeBtn() {
  const liked = !!state.current?.liked;
  $('#likeBtn').classList.toggle('active', liked);
  $('#likeBtn').textContent = liked ? '♥' : '♡';
}
$('#likeBtn').onclick = async () => {
  const v = state.current?.videoId;
  if (!v) { toast(t('pickTrack')); return; }
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  const next = !state.current.liked;
  try {
    await ytmusic.rateSong(v, next ? 'LIKE' : 'INDIFFERENT');
    try { localStorage.removeItem(CACHE_PREFIX + 'liked'); } catch (_) {}
    state.current.liked = next;
    updateLikeBtn();
    toast(next ? t('addedToLiked') : t('removedFromLiked'));
  } catch (err) {
    toast(err.message || t('error'));
  }
};

/* ---------- Track context menu: share / playlist / download ---------- */

let ctxMenu = null;
function closeCtxMenu() {
  ctxMenu?.remove();
  ctxMenu = null;
}

function openTrackMenu(item, x, y, anchor) {
  if (!item?.videoId) return;
  closeCtxMenu();
  ctxMenu = document.createElement('div');
  ctxMenu.className = 'ctx-menu';

  const mk = (icon, key, fn) => {
    const b = document.createElement('button');
    b.className = 'ctx-item';
    b.innerHTML = `<span class="ctx-ic">${icon}</span><span>${safe(t(key))}</span>`;
    b.onclick = () => { closeCtxMenu(); fn(); };
    return b;
  };

  ctxMenu.append(
    mk('↗', 'share', () => shareTrack(item)),
    mk('≡', 'addToPlaylist', () => openPlaylistPicker(item)),
    mk('⤓', 'download', () => downloadTrack(item, false)),
    mk('⇩', 'exportMp3', () => downloadTrack(item, true)),
  );
  document.body.appendChild(ctxMenu);

  const mw = ctxMenu.offsetWidth;
  const mh = ctxMenu.offsetHeight;
  let mx = x;
  let my = y;
  if (mx === undefined || my === undefined) {
    const r = anchor?.getBoundingClientRect?.() || { right: window.innerWidth / 2, bottom: 0, top: 0 };
    mx = r.right - mw;
    my = r.bottom + 6;
  }
  if (mx + mw > window.innerWidth - 8) mx = window.innerWidth - mw - 8;
  if (mx < 8) mx = 8;
  if (my + mh > window.innerHeight - 8) my = Math.max(8, my - mh - 12);
  ctxMenu.style.left = `${mx}px`;
  ctxMenu.style.top = `${my}px`;
}

document.addEventListener('click', (e) => {
  if (ctxMenu && !e.target.closest('.ctx-menu') && !e.target.closest('.row-more')) closeCtxMenu();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtxMenu(); });
window.addEventListener('blur', closeCtxMenu);

async function shareTrack(item) {
  const url = `https://music.youtube.com/watch?v=${encodeURIComponent(item.videoId)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast(t('linkCopied'));
  } catch (_) {
    toast(url);
  }
}

async function downloadTrack(item, exportMode) {
  try {
    toast(`${t('downloading')} ${item.title || ''}`.trim());
    const r = await ytmusic.download({ videoId: item.videoId, title: item.title, exportMode });
    if (r?.canceled) return;
    toast(t('downloadDone'));
  } catch (err) {
    toast(err.message || t('downloadFailed'));
  }
}

ytmusic.onDlProgress?.(({ pct }) => {
  if (pct < 100) toast(`${t('downloading')} ${Math.floor(pct)}%`);
});

/* ---------- Add to playlist ---------- */

const playlistModal = $('#playlistModal');
const playlistList = $('#playlistList');
let playlistTarget = null;

const closePlaylistModal = () => playlistModal.classList.add('hidden');
$('#playlistCancel').onclick = closePlaylistModal;
$('#playlistModal .modal-backdrop').onclick = closePlaylistModal;

async function openPlaylistPicker(item) {
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  playlistTarget = item;
  $('#newPlaylistName').value = '';
  playlistList.innerHTML = `<div class="empty" style="padding:20px">${safe(t('loading'))}</div>`;
  playlistModal.classList.remove('hidden');
  try {
    const pls = await ytmusic.playlists();
    playlistList.innerHTML = pls.length
      ? pls.map((p) => `<button class="pl-item" data-id="${safe(p.playlistId || p.id)}"><span class="pl-ic">☰</span><span class="pl-name">${safe(p.title)}</span></button>`).join('')
      : `<div class="empty" style="padding:20px">${safe(t('noPlaylists'))}</div>`;
    playlistList.querySelectorAll('.pl-item').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await ytmusic.addToPlaylist(b.dataset.id, [playlistTarget.videoId]);
          toast(t('addedToPlaylist'));
          closePlaylistModal();
        } catch (err) {
          toast(err.message || t('error'));
          b.disabled = false;
        }
      };
    });
  } catch (err) {
    playlistList.innerHTML = `<div class="empty" style="padding:20px">${safe(err.message || t('error'))}</div>`;
  }
}

$('#newPlaylistBtn').onclick = async () => {
  const name = $('#newPlaylistName').value.trim();
  if (!name || !playlistTarget) return;
  try {
    const id = await ytmusic.createPlaylist(name);
    if (id) await ytmusic.addToPlaylist(id, [playlistTarget.videoId]);
    toast(t('addedToPlaylist'));
    closePlaylistModal();
  } catch (err) {
    toast(err.message || t('error'));
  }
};

/* ---------- Lyrics ---------- */

const lyricsPanel = $('#lyricsPanel');
const lyricsBody = $('#lyricsBody');
let lyricsLines = [];
let activeLyric = -1;

$('#lyricsBtn').onclick = () => {
  const open = !lyricsPanel.classList.contains('hidden');
  lyricsPanel.classList.toggle('hidden');
  $('#lyricsBtn').classList.toggle('active', open);
  if (open) loadLyricsFor(state.current);
};
$('#lyricsClose').onclick = () => {
  lyricsPanel.classList.add('hidden');
  $('#lyricsBtn').classList.remove('active');
  lyricsLines = [];
  activeLyric = -1;
};

async function loadLyricsFor(item) {
  lyricsLines = [];
  activeLyric = -1;
  if (!item?.videoId) {
    lyricsBody.innerHTML = `<div class="empty" style="padding:30px">${safe(t('noTrack'))}</div>`;
    return;
  }
  lyricsBody.innerHTML = `<div class="skeleton">${safe(t('loadingLyrics'))}</div>`;
  try {
    const info = await trackInfo(item.videoId);
    if (state.current?.videoId !== item.videoId) return;
    if (!info?.lyricsId) {
      lyricsBody.innerHTML = `<div class="empty" style="padding:30px">${safe(t('noLyricsForTrack'))}</div>`;
      return;
    }
    const l = await ytmusic.lyrics(info.lyricsId);
    if (state.current?.videoId !== item.videoId) return;
    if (!l) {
      lyricsBody.innerHTML = `<div class="empty" style="padding:30px">${safe(t('noLyrics'))}</div>`;
      return;
    }
    if (l.timed?.length) {
      lyricsLines = l.timed;
      lyricsBody.innerHTML = lyricsLines
        .map((ln, i) => `<div class="lyric-line" data-i="${i}">${safe(ln.text)}</div>`)
        .join('');
      lyricsBody.querySelectorAll('.lyric-line').forEach((el) => {
        el.onclick = () => {
          const ln = lyricsLines[Number(el.dataset.i)];
          if (ln) audio.currentTime = ln.start_time / 1000;
        };
      });
      highlightLyric();
    } else {
      lyricsLines = [];
      lyricsBody.innerHTML = `<div class="lyrics-plain">${safe(l.plain || '').replace(/\n/g, '<br>')}</div>`;
    }
  } catch (err) {
    lyricsBody.innerHTML = `<div class="empty" style="padding:30px">${safe(err.message || t('error'))}</div>`;
  }
}

function highlightLyric() {
  if (!lyricsLines.length) return;
  const ms = audio.currentTime * 1000;
  let idx = -1;
  for (let i = 0; i < lyricsLines.length; i++) {
    if (ms >= lyricsLines[i].start_time && ms <= lyricsLines[i].end_time) { idx = i; break; }
  }
  if (idx === -1) {
    for (let i = lyricsLines.length - 1; i >= 0; i--) {
      if (ms >= lyricsLines[i].start_time) { idx = i; break; }
    }
  }
  if (idx === activeLyric) return;
  activeLyric = idx;
  lyricsBody.querySelectorAll('.lyric-line').forEach((el, i) => {
    el.classList.toggle('active', i === idx);
  });
  const act = lyricsBody.querySelector('.lyric-line.active');
  if (act) act.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/* ---------- Ostatnio odtwarzane (zapamiętywanie) ---------- */

const STORE_KEY = 'bluetube:last';
let pendingSeek = null;

const persistState = () => {
  try {
    if (!state.current?.videoId) { localStorage.removeItem(STORE_KEY); return; }
    localStorage.setItem(STORE_KEY, JSON.stringify({
      queue: state.queue.map((t) => ({
        videoId: t.videoId, title: t.title, artist: artistOf(t),
        thumbnail: thumb(t), duration: durOf(t), liked: !!t.liked, localUrl: t.localUrl,
      })),
      index: state.index,
      time: audio.currentTime || 0,
    }));
  } catch (_) {}
};
setInterval(persistState, 5000);
window.addEventListener('beforeunload', persistState);

async function restoreLast() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    const q = (saved.queue || []).filter((t) => t?.videoId);
    if (!q.length) return false;
    state.queue = q;
    state.index = Math.min(Math.max(0, saved.index || 0), q.length - 1);
    pendingSeek = saved.time > 0 ? saved.time : null;
    noSwitchFx = true;
    await loadCurrent();
    noSwitchFx = false;
    renderQueue();
    if (audio.paused) audio.play().catch(() => {});
    return true;
  } catch (_) {
    return false;
  }
}

/* ---------- Marquee z fade przy krawędziach ---------- */

function setupMarquee(el, txt) {
  requestAnimationFrame(() => {
    el.classList.remove('marquee');
    el.textContent = txt;
    if (el.scrollWidth <= el.clientWidth + 4) return;
    const half = document.createElement('span');
    half.className = 'mq-half';
    half.textContent = `${txt}    `;
    el.innerHTML = '';
    el.appendChild(half);
    el.appendChild(half.cloneNode(true));
    const copyWidth = el.scrollWidth / 2;
    el.style.setProperty('--dur', `${Math.max(5, copyWidth / 55)}s`);
    el.classList.add('marquee');
  });
}

/* ---------- Keyboard shortcuts ---------- */

// blur buttons after click so Space doesn't re-trigger them
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) b.blur();
});

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
    e.preventDefault();
    $('#playBtn').click();
  } else if (e.key === 'ArrowRight') {
    audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
  } else if (e.key === 'ArrowLeft') {
    audio.currentTime = Math.max(0, audio.currentTime - 5);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    audio.volume = Math.min(1, audio.volume + 0.05);
    syncVolumeUI();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    audio.volume = Math.max(0, audio.volume - 0.05);
    syncVolumeUI();
  } else if (e.key === 'n' || e.key === 'N') {
    next(false);
  } else if (e.key === 'p' || e.key === 'P') {
    prev();
  }
});

/* search */
let searchTimer;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) return;
  searchTimer = setTimeout(async () => {
    setView('search');
    try { await renderSearch(q); }
    catch (err) { content.innerHTML = `<div class="empty">${safe(err.message)}</div>`; }
  }, 450);
});
$('#searchInput').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const q = e.target.value.trim();
  if (!q) return;
  setView('search');
  try { await renderSearch(q); }
  catch (err) { content.innerHTML = `<div class="empty">${safe(err.message)}</div>`; }
});

/* nav */
document.querySelectorAll('.nav-item').forEach((b) => { b.onclick = () => view(b.dataset.view); });

/* account */
const setAccount = (account) => {
  $('#accountBox')?.classList.remove('loading');
  const name = account?.accountName || account?.name || t('guest');
  const photo = account?.accountPhotoUrl || '';
  $('#accountName').textContent = name;
  $('#accountStatus').textContent = account ? (account.channelHandle || t('signedIn')) : t('signedOut');
  const avatar = $('#avatar');
  if (photo) avatar.innerHTML = `<img src="${safe(photo)}" alt="" />`;
  else avatar.textContent = name[0].toUpperCase();
  $('#loginBtn').textContent = account ? t('logout') : t('login');
  state.loggedIn = !!account;
};

const logoutModal = $('#logoutModal');
const openLogoutModal = () => logoutModal.classList.remove('hidden');
const closeLogoutModal = () => logoutModal.classList.add('hidden');

$('#loginBtn').onclick = async () => {
  if (state.loggedIn) {
    openLogoutModal();
  } else {
    await ytmusic.login();
  }
};
$('#logoutCancel').onclick = closeLogoutModal;
$('#logoutModal .modal-backdrop').onclick = closeLogoutModal;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !logoutModal.classList.contains('hidden')) closeLogoutModal();
});
$('#logoutConfirm').onclick = async () => {
  closeLogoutModal();
  cacheClearAll();
  await ytmusic.logout();
  setAccount(null);
  view('home');
};

ytmusic.onAccountReady?.((account) => {
  cacheClearAll();
  setAccount(account);
  view('home');
});

/* titlebar */
$('#tbMin').onclick = () => ytmusic.win?.minimize();
$('#tbClose').onclick = () => ytmusic.win?.close();
$('#tbMax').onclick = () => ytmusic.win?.toggleMaximize();
document.querySelector('.tb-drag').addEventListener('dblclick', () => ytmusic.win?.toggleMaximize());
ytmusic.win?.onMaxState?.((max) => {
  $('#tbMax').textContent = max ? '❐' : '▢';
  $('#tbMax').classList.toggle('maximized', max);
});

/* autoscale — proporcjonalny zoom UI względem szerokości okna */
const DESIGN_W = 1280;
function applyAutoScale() {
  const z = Math.min(1.25, Math.max(0.72, window.innerWidth / DESIGN_W));
  document.documentElement.style.zoom = z;
  document.documentElement.style.setProperty('--ui-zoom', z);
}
window.addEventListener('resize', applyAutoScale);
applyAutoScale();

/* init */
(async () => {
  const accountBox = $('#accountBox');
  accountBox?.classList.add('loading');
  $('#accountStatus').textContent = t('loadingAccount');
  setAccount(await ytmusic.account());
  const restored = await restoreLast();
  if (!restored) view('home');
})();
