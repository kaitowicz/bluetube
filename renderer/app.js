/* global ytmusic */

const $ = (sel) => document.querySelector(sel);
const content = $('#content');
const audioA = $('#audio');
const audioB = document.createElement('audio');
audioB.preload = 'auto';
window.__audioEls = [audioA, audioB];
let audio = audioA;
const PLAYBACK_BITRATE_TIERS = [48, 64, 96, 128, 160, 256];
let playbackWaitTimer = null;
// efektywny limit bitrate'u dla odtwarzanego utworu (adaptacja przy buforowaniu)
let playbackQualityCap = null;
const getPlaybackMaxAbr = () => {
  const connection = navigator.connection;
  if (!connection) return null;
  if (connection.saveData) return 64;
  const downlink = Number(connection.downlink);
  if (Number.isFinite(downlink) && downlink > 0) {
    if (downlink <= 0.5) return 48;
    if (downlink <= 1) return 64;
    if (downlink <= 2) return 96;
    if (downlink <= 4) return 128;
    if (downlink <= 8) return 160;
    return 256;
  }
  return ({ 'slow-2g': 48, '2g': 64, '3g': 96, '4g': 160 })[connection.effectiveType] ?? null;
};
// equalizer żyje w osobnym module (renderer/lib/equalizer.js)
EQManager.init(() => [audioA, audioB]);
const hasMediaSession = 'mediaSession' in navigator;
let lastPosSync = 0;
const XF_MS = 1600;
// minimalny czas widoczności ekranu przełączania — bez tego znikał, gdy
// adres strumienia wracał z cache/API szybciej niż zdążył się pokazać
const XFADE_MIN_SHOW_MS = 1100;
const queuePanel = $('#queuePanel');
const queueList = $('#queueList');
const miniBtn = $('#miniBtn');
// panel tekstu piosenki — deklaracje na górze, bo pętla postępu i loadCurrent
// sięgają do nich zanim dojdzie do sekcji Lyrics (kolejność TDZ)
const lyricsPanel = $('#lyricsPanel');
const lyricsBody = $('#lyricsBody');
let lyricsLines = [];
let activeLyric = -1;

const state = {
  queue: [],
  index: -1,
  current: null,
  shuffle: false,
  repeat: 'off', // off | all | one
  loading: false,
  loggedIn: false,
  userName: '',
};

/* ---------- Last.fm (now playing + scrobbling z progiem połowy utworu / 4 min) ---------- */
const lastfmState = {
  status: { configured: false, connected: false, username: '', apiKey: '', hasSecret: false, pending: 0 },
  track: null,
};
const lastfmErrorKey = (code) => ({
  not_configured: 'lastfmErrNotConfigured',
  network: 'lastfmErrNetwork',
  auth: 'lastfmErrAuth',
  auth_timeout: 'lastfmErrAuthTimeout',
  auth_denied: 'lastfmErrAuthDenied',
  session: 'lastfmErrSession',
  api_error: 'lastfmErrApi',
  queued: 'lastfmErrQueued',
  not_connected: 'lastfmErrNotConnected',
  invalid_track: 'lastfmErrInvalidTrack',
}[code] || 'lastfmErrApi');

async function refreshLastfmStatus() {
  try {
    const st = await window.ytmusic?.lastfmGetStatus?.();
    if (st && typeof st === 'object') lastfmState.status = { ...lastfmState.status, ...st };
  } catch (_) {}
  if (lastfmState.status?.connected && lastfmState.track && !lastfmState.track.nowPlayingSent) lastfmSendNowPlaying();
  return lastfmState.status;
}

/* ---------- ListenBrainz (now playing + scrobbling, ten sam próg co Last.fm) ---------- */
const lbState = {
  status: { connected: false, username: '', pending: 0 },
};
let scTab = 'lastfm'; // aktywna zakładka w karcie Last.fm / ListenBrainz
let settingsSection = 'general'; // aktywna kategoria w Ustawieniach
const lbErrorKey = (code) => ({
  missing_token: 'lbErrMissingToken',
  invalid_token: 'lbErrInvalidToken',
  network: 'lbErrNetwork',
  api_error: 'lbErrApi',
  rate_limited: 'lbErrQueued',
  queued: 'lbErrQueued',
  email_unverified: 'lbErrEmailUnverified',
  not_connected: 'lbErrNotConnected',
  invalid_track: 'lbErrInvalidTrack',
}[code] || 'lbErrApi');
async function refreshLbStatus() {
  try {
    const st = await window.ytmusic?.lbGetStatus?.();
    if (st && typeof st === 'object') lbState.status = { ...lbState.status, ...st };
  } catch (_) {}
  if (lbState.status?.connected && lastfmState.track && !lastfmState.track.lbNowPlayingSent) lastfmSendNowPlaying();
  return lbState.status;
}

const parseDurationSeconds = (value) => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.round(value);
  const str = String(value || '').trim();
  if (!/^\d+(?::\d{1,2}){1,2}$/.test(str)) return 0;
  const parts = str.split(':').map(Number);
  if (parts.at(-1) >= 60 || (parts.length === 3 && parts[1] >= 60)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};

const lastfmTrackMeta = (item) => {
  const title = String(item?.title || '').trim();
  const artist = String(artistOf(item) || '').trim();
  const album = String((typeof albumOf === 'function' ? albumOf(item) : '') || '').trim();
  const dur = Number.isFinite(audio?.duration) && audio.duration > 0
    ? Math.round(audio.duration)
    : parseDurationSeconds(durOf(item));
  return { title, artist, album, duration: dur > 0 ? dur : 0 };
};

function lastfmSendNowPlaying() {
  const tr = lastfmState.track;
  if (!tr) return;
  if (!tr.title || !tr.artist) return;
  const payload = {
    title: tr.title,
    artist: tr.artist,
    ...(tr.album ? { album: tr.album } : {}),
    ...(tr.duration > 0 ? { duration: tr.duration } : {}),
  };
  if (lastfmState.status?.connected && !tr.nowPlayingSent) {
    tr.nowPlayingSent = true;
    try { window.ytmusic?.lastfmNowPlaying?.(payload); } catch (_) {}
  }
  if (lbState.status?.connected && !tr.lbNowPlayingSent) {
    tr.lbNowPlayingSent = true;
    try { window.ytmusic?.lbNowPlaying?.(payload); } catch (_) {}
  }
}

function lastfmOnTrack(item) {
  const meta = lastfmTrackMeta(item);
  const key = item?.videoId || item?.localUrl || `${meta.title}|${meta.artist}`;
  lastfmState.track = {
    key,
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    duration: meta.duration,
    timestamp: Math.floor(Date.now() / 1000),
    playedMs: 0,
    scrobbled: false,
    nowPlayingSent: false,
    lbNowPlayingSent: false,
    lastTick: performance.now(),
  };
  lastfmSendNowPlaying();
}

function lastfmScrobbleTrack() {
  const tr = lastfmState.track;
  if (!tr || tr.scrobbled) return;
  if (!tr.title || !tr.artist) { tr.scrobbled = true; return; }
  if (!lastfmState.status?.connected && !lbState.status?.connected) return;
  tr.scrobbled = true;
  const payload = {
    title: tr.title,
    artist: tr.artist,
    ...(tr.album ? { album: tr.album } : {}),
    ...(tr.duration > 0 ? { duration: tr.duration } : {}),
    timestamp: tr.timestamp,
  };
  if (lastfmState.status?.connected) {
    Promise.resolve(window.ytmusic?.lastfmScrobble?.(payload))
      .then((res) => {
        if (!res) return;
        if (res.queued) { toast(t('lastfmErrQueued')); return; }
        if (res.ok === false) toast(t(lastfmErrorKey(res.code)));
      })
      .catch(() => { toast(t('lastfmErrNetwork')); });
  }
  if (lbState.status?.connected) {
    Promise.resolve(window.ytmusic?.lbScrobble?.(payload))
      .then((res) => {
        if (!res) return;
        if (res.queued) { toast(t(lbErrorKey(res.code))); return; }
        if (res.ok === false) toast(t(lbErrorKey(res.code)));
      })
      .catch(() => { toast(t('lbErrNetwork')); });
  }
}

function lastfmTick(now) {
  const tr = lastfmState.track;
  if (!tr) return;
  const dt = now - (tr.lastTick || now);
  tr.lastTick = now;
  if (tr.scrobbled || !audio.src || audio.paused || audio.ended || pendingLoads > 0) return;
  if (dt > 0 && dt < 2000) tr.playedMs += dt;
  const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : tr.duration || 0;
  if (dur > 0) tr.duration = Math.round(dur);
  const thresholdMs = (dur > 0 ? Math.min(dur * 0.5, 240) : 240) * 1000;
  if (tr.playedMs >= thresholdMs) lastfmScrobbleTrack();
}

/* custom dropdown — opakowuje <select>: ukrywa go i rysuje przycisk + menu.
   Menu to portal do <body> z position:fixed — zawsze na wierzchu, bez
   przycinania przez kontenery z transformem/backdrop-filter.
   Po wyborze ustawia select.value i odpala 'change', więc handlery
   on-change działają bez zmian. Włącza się raz na select (dataset.csel). */

// zamyka wszystkie otwarte menu; target = element kliknięty (klik w menu/btn
// go nie zamyka). Czyści też sieroty — menu selectów usuniętych z DOM
// (np. po prze-renderowaniu Ustawień).
function closeCSelectMenus(target) {
  document.querySelectorAll('.cselect-menu').forEach((m) => {
    if (!m._wrap || !m._wrap.isConnected) { m.remove(); return; }
    if (!m.classList.contains('open')) return;
    if (target && (m === target || m.contains(target) || m._wrap.contains(target))) return;
    m.classList.remove('open');
    m._wrap.classList.remove('open');
  });
}
if (!document._cselDocBound) {
  document._cselDocBound = 1;
  document.addEventListener('click', (e) => closeCSelectMenus(e.target));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCSelectMenus(null); });
  // scroll wewnątrz samego menu nie powinien go zamykać
  document.addEventListener('scroll', (e) => {
    if (!e.target?.closest?.('.cselect-menu')) closeCSelectMenus(null);
  }, true);
}

function enhanceSelect(sel) {
  if (!sel || sel.dataset.csel) return;
  sel.dataset.csel = '1';
  const wrap = document.createElement('div');
  wrap.className = 'cselect';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cselect-btn';
  btn.innerHTML = '<span class="cselect-label"></span><span class="cselect-chev">▾</span>';
  const menu = document.createElement('div');
  menu.className = 'cselect-menu';
  menu._wrap = wrap;
  document.body.appendChild(menu);
  const items = [];
  const buildItems = () => {
    menu.innerHTML = '';
    items.length = 0;
    for (const opt of sel.options) {
      const it = document.createElement('div');
      it.className = 'cselect-opt';
      it.textContent = opt.textContent;
      it.dataset.v = opt.value;
      it.onclick = () => pick(opt.value);
      menu.appendChild(it);
      items.push(it);
    }
  };
  buildItems();
  const label = btn.querySelector('.cselect-label');
  const sync = () => {
    const opt = sel.selectedOptions?.[0] || sel.options[sel.selectedIndex];
    label.textContent = opt ? opt.textContent : '';
    items.forEach((it) => it.classList.toggle('sel', it.dataset.v === sel.value));
  };
  const close = () => { menu.classList.remove('open'); wrap.classList.remove('open'); };
  const open = () => {
    closeCSelectMenus(null);
    sync();
    // pozycja fixed względem viewportu — z flipem w górę, gdy brak miejsca na dole
    const r = btn.getBoundingClientRect();
    const estH = Math.min(280, items.length * 39 + 12);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8));
    const below = r.bottom + 6;
    const flip = below + estH > window.innerHeight - 8;
    const top = flip ? Math.max(8, r.top - 6 - estH) : below;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.width = `${r.width}px`;
    menu.style.transformOrigin = flip ? 'bottom center' : 'top center';
    menu.classList.add('open');
    wrap.classList.add('open');
  };
  const pick = (v) => {
    if (sel.value !== v) {
      sel.value = v;
      sel.dispatchEvent(new Event('change'));
    }
    sync();
    close();
  };
  btn.onclick = (e) => { e.stopPropagation(); menu.classList.contains('open') ? close() : open(); };
  btn.onkeydown = (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } };
  sel._cselSync = sync;
  // przebudowa pozycji menu po dynamicznej zmianie <option> (np. mody widgetu)
  sel._cselRebuild = () => { buildItems(); sync(); };
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  wrap.appendChild(btn);
  sel.classList.add('cselect-native');
  sync();
}

/* ---------- Cache zakładek (localStorage + TTL, instant paint + refresh) ---------- */
let activeView = 'home';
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

function playNext(item) {
  if (!item?.videoId) return;
  if (state.queue.some((t) => t.videoId === item.videoId)) { toast(t('alreadyInQueue')); return; }
  const insertAt = state.index >= 0 ? state.index + 1 : 0;
  state.queue.splice(insertAt, 0, item);
  renderQueue();
  toast(t('addedToQueue', { title: item.title || t('track') }));
}

const cardHtml = (item) => `
  <article class="card" data-item="${itemData(item)}">
    <span class="thumb"><img src="${safe(thumb(item))}" alt="" loading="lazy" /></span>
    <div class="card-title">${safe(item.title)}</div>
    <div class="card-sub">${artistOf(item) ? artistLink(item) : safe(item.views || 'YouTube Music')}</div>
  </article>`;

const rowHtml = (item, opts = {}) => `
  <article class="row ${opts.playing ? 'playing' : ''}" data-item="${itemData(item)}" ${item.videoId ? `data-duration-id="${safe(item.videoId)}"` : ''}>
    <span class="thumb"><img src="${safe(thumb(item))}" alt="" loading="lazy" /></span>
    <div class="row-main">
      <div class="row-title">${safe(item.title)}</div>
      <div class="row-sub">${artistOf(item) ? artistLink(item) : safe(item.views || '')}</div>
    </div>
    <span class="row-dur">${safe(durOf(item))}</span>
    <button class="row-more" data-i18n-title="more" title="${safe(t('more'))}">⋯</button>
    <button class="row-add" data-i18n-title="addToQueue" title="${safe(t('addToQueue'))}">＋</button>
    <span class="row-play">${opts.playing ? '♫' : '▶'}</span>
  </article>`;

/* ---------- Rendering ---------- */

const navMorphEl = document.querySelector('.nav-morph');
const navListEl = document.querySelector('.nav');
const navReduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let navMorphInit = false;
function placeNavMorph(instant) {
  if (!navMorphEl || !navListEl) return;
  const act = navListEl.querySelector('.nav-item.active');
  if (!act || !act.offsetWidth) { navMorphEl.classList.remove('ready'); return; }
  if (instant) navMorphEl.classList.add('no-anim');
  navMorphEl.style.left = `${act.offsetLeft}px`;
  navMorphEl.style.top = `${act.offsetTop}px`;
  navMorphEl.style.width = `${act.offsetWidth}px`;
  navMorphEl.style.height = `${act.offsetHeight}px`;
  navMorphEl.classList.add('ready');
  if (instant) { void navMorphEl.offsetWidth; navMorphEl.classList.remove('no-anim'); }
}
if (navListEl) {
  new ResizeObserver(() => placeNavMorph(true)).observe(navListEl);
  window.addEventListener('resize', () => placeNavMorph(true));
}
function setView(name) {
  const prev = activeView;
  activeView = name;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (!navMorphInit) { placeNavMorph(true); navMorphInit = true; }
  else {
    placeNavMorph(false);
    if (!navReduceMotion && navMorphEl && prev !== name) {
      navMorphEl.classList.remove('flying');
      void navMorphEl.offsetWidth;
      navMorphEl.classList.add('flying');
      setTimeout(() => navMorphEl.classList.remove('flying'), 560);
    }
  }
}

/* ----------Historia nawigacji (mysz: wstecz / w przód) ---------- */
const navHist = { list: [], idx: -1 };
let navRestoring = false;
const navKey = (e) => (e.kind === 'view' ? `v:${e.name}` : e.kind === 'search' ? `s:${e.q}` : `i:${e.item.videoId || e.item.playlistId || e.item.channelId || e.item.title}`);
function navPush(entry) {
  if (navRestoring) return;
  const key = navKey(entry);
  const cur = navHist.list[navHist.idx];
  if (cur && navKey(cur) === key) return;
  navHist.list.length = navHist.idx + 1;
  navHist.list.push(entry);
  navHist.idx++;
  if (navHist.list.length > 100) { navHist.list.shift(); navHist.idx--; }
  navSyncBtns();
}
function navSyncBtns() {
  $('#tbBack')?.classList.toggle('tb-off', navHist.idx <= 0);
  $('#tbFwd')?.classList.toggle('tb-off', navHist.idx >= navHist.list.length - 1);
}
async function navGo(dir) {
  const ni = navHist.idx + dir;
  if (ni < 0 || ni >= navHist.list.length) return;
  navHist.idx = ni;
  const e = navHist.list[ni];
  navRestoring = true;
  try {
    if (e.kind === 'view') await view(e.name);
    else if (e.kind === 'search') { setView('search'); await renderSearch(e.q); }
    else await openItem(e.item);
  } catch (_) {}
  navRestoring = false;
  navSyncBtns();
}
document.addEventListener('mouseup', (e) => {
  if (e.button === 3) navGo(-1);
  else if (e.button === 4) navGo(1);
});

async function view(name) {
  if (name !== 'settings') {
    setOverlayPreview(false);
    try { window.__stopOverlayShortcutRecording?.(); } catch (_) {}
  }
  navPush({ kind: 'view', name });
  setView(name);
  if (name !== 'search') {
    const cached = cacheRead(name)?.v;
    if (!cached) content.innerHTML = `<div class="skeleton">${safe(t('loading'))}</div>`;
  } else {
    searchSeq++;
    content.innerHTML = `<div class="empty">${safe(t('searchPrompt'))}</div>`;
  }
  try {
    if (name === 'home') return renderHome();
    if (name === 'playlists') return renderPlaylists();
    if (name === 'liked') return renderLiked();
    if (name === 'history') return renderHistory();
    if (name === 'downloads') return renderDownloads();
    if (name === 'settings') return renderSettings();
    if (name === 'search') return renderSearchPrompt();
  } catch (err) {
    content.innerHTML = `<div class="empty">${safe(err.message)}</div>`;
  }
}

function bindItems() {
  content.querySelectorAll('[data-item]').forEach((el) => {
    el.onclick = (e) => {
      const art = e.target.closest('.artist-link');
      if (art) { openItem({ channelId: art.dataset.artist, title: art.textContent }); return; }
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      if (e.target.closest('.row-more')) { openTrackMenu(item, undefined, undefined, e.target.closest('.row-more')); return; }
      if (item.videoId) flashEl(el);
      openItem(item);
    };
    el.oncontextmenu = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (!item?.videoId) return;
      e.preventDefault();
      openTrackMenu(item, e.clientX, e.clientY);
    };
  });
  observeTrackDurations(content);
}

function bindQueueRows(tracks, root = content, plCtx = null) {
  root.querySelectorAll('.row').forEach((el) => {
    el.onclick = (e) => {
      const art = e.target.closest('.artist-link');
      if (art) { openItem({ channelId: art.dataset.artist, title: art.textContent }); return; }
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      if (e.target.closest('.row-more')) { openTrackMenu(item, undefined, undefined, e.target.closest('.row-more'), plCtx); return; }
      flashEl(el);
      // videoId może być pusty (pobrane pliki) — klucz: videoId > localUrl > tytuł+artysta
      const keyOf = (x) => x?.videoId || x?.localUrl || `${x?.title}|${artistOf(x)}`;
      const idx = tracks.findIndex((t) => keyOf(t) === keyOf(item));
      playQueue(tracks, idx < 0 ? 0 : idx);
    };
    el.oncontextmenu = (e) => {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (!item?.videoId) return;
      e.preventDefault();
      openTrackMenu(item, e.clientX, e.clientY, undefined, plCtx);
    };
  });
  observeTrackDurations(root);
}

/* Tytuły sekcji z YouTube Music przychodzą po angielsku — mapujemy znane na klucze i18n */
const SECTION_I18N = [
  ['quick picks', 'secQuickPicks'],
  ['mixed for you', 'secMixedForYou'],
  ['your mixes', 'secYourMixes'],
  ['new releases', 'secNewReleases'],
  ['listen again', 'secListenAgain'],
  ['from your favorite artists', 'secFromFavorites'],
  ['deep cuts for you', 'secDeepCuts'],
  ['because you listened to', 'secBecause'],
  ['recommended', 'secRecommended'],
  ['trending songs for you', 'secTrendingSongs'],
  ['trending', 'secTrending'],
  ['new to you', 'secNewToYou'],
  ['your favorite genres', 'secFavoriteGenres'],
  ['forgotten favorites', 'secForgottenFavorites'],
  ['your daily discover for you', 'secDailyDiscover'],
  ['daily discover for you', 'secDailyDiscover'],
  ['your daily discover', 'secDailyDiscover'],
  ['daily discover', 'secDailyDiscover'],
  ['discover for you', 'secDailyDiscover'],
  ['take it easy', 'secTakeItEasy'],
  ['song mixes', 'secSongMixes'],
  ['all hits', 'secAllHits'],
  ["today's biggest hits", 'secTopHits'],
  ['featured playlists for you', 'secFeaturedPlaylists'],
  ['on repeat', 'secOnRepeat'],
  ['listen together', 'secListenTogether'],
  ['music videos for you', 'secMusicVideos'],
];
const sectionTitle = (raw) => {
  const title = String(raw || '').trim();
  if (!title) return '';
  const lower = title.toLowerCase();
  for (const [prefix, key] of SECTION_I18N) {
    if (lower === prefix) return t(key);
    if (lower.startsWith(prefix + ' ')) return `${t(key)} ${title.slice(prefix.length).trim()}`;
  }
  return title;
};

function paintHome(sections) {
  const flat = sections.flatMap((s) => s.items || s.contents || []);
  const featured = flat.find((i) => i.videoId) || flat[0] || {};

  const hour = new Date().getHours();
  const greetKey = hour < 12 ? 'greetMorning' : hour < 18 ? 'greetAfternoon' : 'greetEvening';
  const firstName = (state.userName || '').trim().split(/\s+/)[0];
  const greet = t(greetKey) + (firstName ? `, ${firstName}` : '');
  const dateStr = new Date().toLocaleDateString(LANG === 'pl' ? 'pl-PL' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long' });

  const tiles = [
    ['liked', '♡', 'nav_liked'],
    ['history', '◷', 'nav_history'],
    ['downloads', '⤓', 'nav_downloads'],
    ['playlists', '☰', 'nav_playlists'],
  ];

  const shelves = sections.map((s) => {
    const items = s.items || s.contents || [];
    const songs = items.filter((i) => i.videoId).slice(0, 6);
    const cards = items.filter((i) => !i.videoId).slice(0, 14);
    if (!songs.length && !cards.length) return '';
    return `
      <div class="section">
        <div class="section-head"><h2>${safe(sectionTitle(s.title))}</h2></div>
        ${songs.length ? `<div class="row-list">${songs.map((x) => rowHtml(x, { playing: isCurrent(x) })).join('')}</div>` : ''}
        ${cards.length ? `<div class="shelf">${cards.map(cardHtml).join('')}</div>` : ''}
      </div>`;
  }).join('');

  content.innerHTML = `
    <div class="hero home-hero">
      <div class="hero-main">
        <p class="hero-date">${safe(dateStr)}</p>
        <h1>${safe(greet)}</h1>
        <p>${safe(t('homeTagline'))}</p>
        <div class="qa-grid">
          ${tiles.map(([viewName, icon, i18n]) => `
            <button class="qa-tile" data-goto="${viewName}"><i>${icon}</i><span>${safe(t(i18n))}</span></button>`).join('')}
        </div>
      </div>
      ${featured.id ? `
      <article class="hero-art-wrap" data-item="${itemData(featured)}">
        <span class="thumb"><img class="hero-art" src="${safe(thumb(featured))}" alt="" /></span>
        ${featured.videoId ? '<span class="hero-play">▶</span>' : ''}
      </article>` : ''}
    </div>
    ${shelves || `<div class="empty">${safe(t('noData'))}</div>`}
  `;
  bindItems();
  content.querySelectorAll('[data-goto]').forEach((b) => { b.onclick = () => view(b.dataset.goto); });
}

async function renderHome() {
  const key = 'home';
  return loadTabData(key, VIEW_TTL.home, () => ytmusic.home(), (sections) => {
    if (activeView === 'home') paintHome(sections);
  });
}

function paintPlaylists(items) {
  content.innerHTML = `
    <div class="hero">
      <div><h1>${safe(t('yourPlaylists'))}</h1><p>${safe(t('playlistsFromAccount'))}</p></div>
      <div class="hero-actions">
        <button class="btn btn-ghost" id="importPlaylistBtn">⇧ ${safe(t('importPlaylist'))}</button>
        <button class="btn btn-primary" id="spotifyImportBtn">♪ ${safe(t('spotifyImport'))}</button>
      </div>
    </div>
    ${items.length ? `<div class="card-grid">${items.map(cardHtml).join('')}</div>` : `<div class="empty">${safe(t('noPlaylists'))}</div>`}
  `;
  bindItems();
  $('#importPlaylistBtn').onclick = importPlaylistFlow;
  $('#spotifyImportBtn').onclick = openSpotifyImportFlow;
}

// import playlisty z pliku JSON -> nowa playlista na koncie + utwory w paczkach
async function importPlaylistFlow() {
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  let r = null;
  try { r = await ytmusic.importPlaylist(); } catch (err) { toast(err.message || t('error')); return; }
  if (!r) return; // anulowano w dialogu
  if (r.error) { toast(`${t('importBadFile')}: ${r.error}`); return; }
  const videoIds = [...new Set((r.tracks || []).map((t) => t.videoId).filter(Boolean))];
  if (!videoIds.length) { toast(t('importNoTracks')); return; }
  try {
    const id = await ytmusic.createPlaylist(r.name || 'Import');
    if (!id) throw new Error('create playlist failed');
    for (let i = 0; i < videoIds.length; i += 100) {
      await ytmusic.addToPlaylist(id, videoIds.slice(i, i + 100));
    }
    toast(t('importDone', { name: r.name }));
    view('playlists');
  } catch (err) {
    toast(err.message || t('error'));
  }
}

/* ---------- import playlisty ze Spotify (binarka Melody Shift + scoring) ---------- */
const spotifyModal = $('#spotifyModal');
const spotifyUrlInput = $('#spotifyUrl');
const spotifyStartBtn = $('#spotifyStart');
const spotifyCloseBtn = $('#spotifyClose');
const spotifyProgressEl = $('#spotifyProgress');
const spotifyBarFill = $('#spotifyBarFill');
const spotifyProgressText = $('#spotifyProgressText');
const spotifyResultEl = $('#spotifyResult');
const spotifyCreditLogo = $('#spotifyCreditLogo');
const SPOTIFY_CREDIT_LOGO_URL = 'https://kaitowicz.github.io/bluetube/melody-shift-logo.ico';
let spotifyCreditLogoTried = false;
let spotifyImporting = false;
let spotifyProgressBound = false;
let spotifyFetchTimer = null;
let spotifyFetchSeconds = 0;
let spotifyLastAddCurrent = -1;

const closeSpotifyModal = () => { if (!spotifyImporting) spotifyModal.classList.add('hidden'); };
$('#spotifyModal .modal-backdrop').onclick = closeSpotifyModal;

function spotifySetCloseLabel(key) {
  spotifyCloseBtn.textContent = t(key);
}

spotifyCloseBtn.onclick = () => {
  if (!spotifyImporting) { closeSpotifyModal(); return; }
  if (spotifyCloseBtn.dataset.cancelling) return;
  spotifyCloseBtn.dataset.cancelling = '1';
  spotifySetCloseLabel('spotifyCancelling');
  if (window.ytmusic.spotifyCancel) window.ytmusic.spotifyCancel().catch(() => {});
};

function spotifyStopFetchTimer() {
  if (spotifyFetchTimer) { clearInterval(spotifyFetchTimer); spotifyFetchTimer = null; }
}

function spotifyLogReset() {
  if (spotifyProgressText) spotifyProgressText.textContent = '';
}

function spotifyLogAppend(line) {
  if (!spotifyProgressText) return;
  spotifyProgressText.textContent = line;
}

function spotifySetProgress(pct, indeterminate) {
  spotifyProgressEl.classList.remove('hidden');
  spotifyProgressEl.classList.toggle('indeterminate', !!indeterminate);
  spotifyBarFill.style.width = indeterminate ? '100%' : `${Math.max(0, Math.min(100, pct))}%`;
}

function spotifyHandleProgress(p) {
  if (!spotifyImporting || !p) return;
  if (p.stage === 'fetch') {
    spotifySetProgress(0, true);
    spotifyLogReset();
    spotifyLogAppend(t('spotifyLogFetching'));
    spotifyFetchSeconds = 0;
    spotifyStopFetchTimer();
    spotifyFetchTimer = setInterval(() => {
      if (!spotifyImporting) { spotifyStopFetchTimer(); return; }
      spotifyFetchSeconds += 2;
      spotifyLogAppend(t('spotifyFetchingElapsed', { sec: spotifyFetchSeconds }));
    }, 2000);
  } else if (p.stage === 'search-start') {
    spotifyStopFetchTimer();
    spotifySetProgress(5, false);
    spotifyLogAppend(t('spotifyLogSearchStart', { total: p.total || 0 }));
  } else if (p.stage === 'search' && p.total) {
    const pct = 5 + Math.round((p.current / p.total) * 85);
    spotifySetProgress(pct, false);
    if (p.ok === true) spotifyLogAppend(t('spotifyLogFound', { current: p.current, total: p.total, title: p.title || '', artist: p.artist || '', yt: p.ytTitle || p.title || '' }));
    else if (p.ok === false) spotifyLogAppend(t('spotifyLogNotFound', { current: p.current, total: p.total, title: p.title || '', artist: p.artist || '' }));
    else spotifyLogAppend(t('spotifySearching', { current: p.current, total: p.total, title: p.title || '' }));
  } else if (p.stage === 'playlist') {
    spotifyLogAppend(t('spotifyLogPlaylist', { name: p.name || '' }));
  } else if (p.stage === 'add') {
    const total = p.total || 1;
    const pct = 90 + Math.round(((p.current || 0) / total) * 9);
    spotifySetProgress(pct, false);
    if ((p.current || 0) !== spotifyLastAddCurrent) {
      spotifyLastAddCurrent = p.current || 0;
      if (spotifyLastAddCurrent === 0) spotifyLogAppend(t('spotifyLogAddStart', { total }));
      else spotifyLogAppend(t('spotifyLogAdd', { current: spotifyLastAddCurrent, total }));
    }
  } else if (p.stage === 'done') {
    spotifyStopFetchTimer();
    spotifySetProgress(100, false);
    spotifyLogAppend(t('spotifyLogDone', { added: p.added || 0, total: p.total || 0, missing: p.notFound || 0 }));
  } else if (p.stage === 'cancelled') {
    spotifyStopFetchTimer();
    spotifySetProgress(0, false);
    spotifyLogAppend(t('spotifyCancelled'));
  }
}

function paintSpotifyResult(r) {
  const added = r.added || [];
  const missing = r.notFound || [];
  spotifyResultEl.innerHTML = `
    <div class="spotify-summary">${safe(t('spotifySummary', { done: added.length, total: r.total, missing: missing.length }))}</div>
    ${added.length ? `<div class="spotify-list-title">${safe(t('spotifyAddedTitle', { n: added.length }))}</div>
      <ul class="spotify-list">${added.map((a) => `<li>✓ ${safe(a.title)} — ${safe(a.artist)}</li>`).join('')}</ul>` : ''}
    ${missing.length ? `<div class="spotify-list-title">${safe(t('spotifyMissingTitle', { n: missing.length }))}</div>
      <ul class="spotify-list spotify-missing">${missing.map((a) => `<li>✕ ${safe(a.title)} — ${safe(a.artist)}</li>`).join('')}</ul>` : ''}
  `;
  spotifyResultEl.classList.remove('hidden');
}

function loadSpotifyCreditLogo() {
  if (!spotifyCreditLogo || spotifyCreditLogoTried) return;
  spotifyCreditLogoTried = true;
  spotifyCreditLogo.onload = () => spotifyCreditLogo.classList.remove('is-hidden');
  spotifyCreditLogo.onerror = () => spotifyCreditLogo.classList.add('is-hidden');
  spotifyCreditLogo.src = SPOTIFY_CREDIT_LOGO_URL;
}

function openSpotifyImportFlow() {
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  loadSpotifyCreditLogo();
  spotifyUrlInput.value = '';
  spotifyResultEl.classList.add('hidden');
  spotifyResultEl.innerHTML = '';
  spotifyStopFetchTimer();
  spotifyProgressEl.classList.add('hidden');
  spotifyBarFill.style.width = '0%';
  spotifyProgressEl.classList.remove('indeterminate');
  spotifyLogReset();
  spotifyStartBtn.hidden = false;
  spotifyStartBtn.disabled = false;
  delete spotifyCloseBtn.dataset.cancelling;
  spotifyCloseBtn.disabled = false;
  spotifySetCloseLabel('close');
  if (!spotifyProgressBound && window.ytmusic.onSpotifyProgress) {
    window.ytmusic.onSpotifyProgress(spotifyHandleProgress);
    spotifyProgressBound = true;
  }
  spotifyModal.classList.remove('hidden');
  spotifyUrlInput.focus();
}

spotifyStartBtn.onclick = async () => {
  if (spotifyImporting) return;
  const url = spotifyUrlInput.value.trim();
  if (!url) { toast(t('spotifyBadUrl')); return; }
  spotifyImporting = true;
  spotifyStartBtn.disabled = true;
  spotifyStartBtn.hidden = true;
  delete spotifyCloseBtn.dataset.cancelling;
  spotifyCloseBtn.disabled = false;
  spotifySetCloseLabel('cancel');
  spotifyResultEl.classList.add('hidden');
  spotifyLastAddCurrent = -1;
  spotifyLogReset();
  spotifySetProgress(0, true);
  spotifyLogAppend(t('spotifyLogFetching'));
  let succeeded = false;
  try {
    const r = await ytmusic.spotifyImport(url);
    if (r && r.cancelled) {
      spotifyStopFetchTimer();
      spotifyProgressEl.classList.add('hidden');
      spotifySetCloseLabel('close');
      toast(t('spotifyCancelled'));
      return;
    }
    succeeded = true;
    spotifyStopFetchTimer();
    spotifySetProgress(100, false);
    paintSpotifyResult(r);
    toast(t('spotifyImportDone', { name: r.name || '' }));
    if (activeView === 'playlists') view('playlists');
  } catch (err) {
    spotifyStopFetchTimer();
    spotifyProgressEl.classList.add('hidden');
    toast(err.message || t('error'));
  } finally {
    spotifyStopFetchTimer();
    spotifyImporting = false;
    delete spotifyCloseBtn.dataset.cancelling;
    spotifySetCloseLabel('close');
    spotifyCloseBtn.disabled = false;
    spotifyStartBtn.disabled = false;
    spotifyStartBtn.hidden = succeeded;
  }
};

async function renderPlaylists() {
  const key = 'playlists';
  return loadTabData(key, VIEW_TTL.playlists, () => ytmusic.playlists(), (items) => {
    if (activeView === 'playlists') paintPlaylists(items);
  });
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
  return loadTabData(key, VIEW_TTL.liked, () => ytmusic.liked(), (liked) => {
    if (activeView === 'liked') paintLiked(liked);
  });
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
  return loadTabData(key, VIEW_TTL.history, () => ytmusic.history(), (items) => {
    if (activeView === 'history') paintHistory(items);
  });
}

const fmtSize = (bytes) => {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

async function renderDownloads() {
  const files = await ytmusic.downloads();
  // okładka prosto z i.ytimg.com po videoId z nazwy pliku — ta sama grafika,
  // którą osadzamy w MP3 przy pobieraniu
  const dlThumb = (f) => (f.videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(f.videoId)}/hqdefault.jpg` : '');
  const items = files.map((f) => ({
    videoId: f.videoId || '',
    title: f.title,
    artist: f.artist || '',
    album: f.album || '',
    thumbnail: dlThumb(f),
    duration: f.duration || '',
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
          ${dlThumb(f)
            ? `<span class="thumb"><img src="${safe(dlThumb(f))}" alt="" loading="lazy" /></span>`
            : `<span style="width:56px;height:56px;flex:none;border-radius:10px;background:linear-gradient(135deg,rgba(56,189,248,.25),rgba(47,143,255,.15));border:1px solid var(--line);display:grid;place-items:center;font-size:22px">♫</span>`}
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

async function renderSettings() {
  setOverlayPreview(false);
  try { window.__stopOverlayShortcutRecording?.(); } catch (_) {}
  const s = window.getSettings();
  const widgetRefreshMs = Math.min(1000, Math.max(100, Number(s.widget.refreshMs) || 250));
  const vizDynamics = Math.min(1000, Math.max(0, Number(s.appearance.vizDynamics) || 0));
  let dcfg = { enabled: s.discord.enabled, clientId: '', connected: false };
  try {
    const c = await ytmusic.discordGetConfig?.();
    if (c) dcfg = { ...dcfg, ...c };
  } catch (_) {}
  let lcfg = { ...lastfmState.status };
  try {
    const c = await ytmusic.lastfmGetStatus?.();
    if (c) lcfg = { ...lcfg, ...c };
  } catch (_) {}
  lastfmState.status = { ...lastfmState.status, ...lcfg };
  let lbcfg = { ...lbState.status };
  try {
    const c = await ytmusic.lbGetStatus?.();
    if (c) lbcfg = { ...lbcfg, ...c };
  } catch (_) {}
  lbState.status = { ...lbState.status, ...lbcfg };
  // mody tła (motywy .json + animacje .js) — selecty budowane dynamicznie
  let mods = [];
  try { mods = (await ytmusic.mods?.list?.()) || []; } catch (_) {}
  if (!Array.isArray(mods)) mods = [];
  const BUILTIN_STYLE_KEYS = { aurora: 'bgStyleAurora', galaxy: 'bgStyleGalaxy', matrix: 'bgStyleMatrix', stars: 'bgStyleStars', wave: 'bgStyleWave', ember: 'bgStyleEmber', rain: 'bgStyleRain', beams: 'bgStyleBeams' };
  const BUILTIN_BTHEME_KEYS = { ocean: 'themeOcean', nebula: 'themeNebula', sunset: 'themeSunset', mono: 'themeMono' };
  const BUILTIN_VIZ_KEYS = { bars: 'vizStyleBars', wave: 'vizStyleWave', dots: 'vizStyleDots', mirror: 'vizStyleMirror' };
  const kindKey = (m) => (m.kind === 'anim' ? BUILTIN_STYLE_KEYS[m.id] : m.kind === 'viz' ? BUILTIN_VIZ_KEYS[m.id] : m.kind === 'btheme' ? BUILTIN_BTHEME_KEYS[m.id] : null);
  const modLabel = (m) => {
    const key = kindKey(m);
    return key ? t(key) : (m.name || m.id);
  };
  const animMods = mods.filter((m) => m.kind === 'anim');
  const bthemeMods = mods.filter((m) => m.kind === 'btheme');
  const colorThemeMods = mods.filter((m) => m.kind === 'theme');
  const vizMods = mods.filter((m) => m.kind === 'viz');
  const qthemeMods = mods.filter((m) => m.kind === 'qtheme');
  const pthemeMods = mods.filter((m) => m.kind === 'ptheme');
  const othemeMods = mods.filter((m) => m.kind === 'otheme');
  const styleList = animMods.length ? animMods : Object.keys(BUILTIN_STYLE_KEYS).map((id) => ({ kind: 'anim', id, name: t(BUILTIN_STYLE_KEYS[id]) }));
  const bthemeList = bthemeMods.length ? bthemeMods : Object.keys(BUILTIN_BTHEME_KEYS).map((id) => ({ kind: 'btheme', id, name: t(BUILTIN_BTHEME_KEYS[id]) }));
  const vizStyleList = vizMods.length ? vizMods : Object.keys(BUILTIN_VIZ_KEYS).map((id) => ({ kind: 'viz', id, name: t(BUILTIN_VIZ_KEYS[id]) }));
  // zapisany wybór zawsze widoczny, nawet gdy mod zniknął z dysku
  const modOptions = (list, current) => {
    const items = current && !list.some((o) => o.id === current) ? [...list, { id: current, name: current }] : list;
    return items.map((o) => `<option value="${safe(o.id)}" ${o.id === current ? 'selected' : ''}>${safe(modLabel(o))}</option>`).join('');
  };
  const langMods = mods.filter((m) => m.kind === 'lang');
  const modRows = mods.length
    ? mods.map((m) => `<div class="set-row set-mod-row"><span>${safe(modLabel(m))}</span><span class="set-val">${safe(t({ anim: 'modsAnimKind', viz: 'modsVizKind', btheme: 'modsBthemeKind', wtheme: 'modsWthemeKind', qtheme: 'modsQthemeKind', ptheme: 'modsPthemeKind', otheme: 'modsOthemeKind', theme: 'modsThemeKind', lang: 'modsLangKind' }[m.kind] || 'modsThemeKind'))}</span>${m.priority === 1 ? `<button class="btn btn-ghost btn-sm set-mod-del" data-path="${safe(m.path)}">${safe(t('modsRemove'))}</button>` : `<span class="set-note">${safe(t('modsBuiltin'))}</span>`}</div>`).join('')
    : `<p class="set-desc">${safe(t('modsEmpty'))}</p>`;
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('nav_settings'))}</h1><p>${safe(t('settingsSub'))}</p></div></div>
    <div class="settings-shell">
      <nav class="settings-nav" role="tablist">
        <span class="settings-morph" aria-hidden="true"></span>
        <button type="button" class="settings-tile" data-set-nav="general" role="tab"><span class="st-icon">⚙</span><span class="st-body"><strong>${safe(t('setNavGeneral'))}</strong><small>${safe(t('setNavGeneralDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="playback" role="tab"><span class="st-icon">▶</span><span class="st-body"><strong>${safe(t('setPlayback'))}</strong><small>${safe(t('setPlaybackDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="appearance" role="tab"><span class="st-icon">✦</span><span class="st-body"><strong>${safe(t('setAppearance'))}</strong><small>${safe(t('setAppearanceDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="scrobbling" role="tab"><span class="st-icon">♫</span><span class="st-body"><strong>${safe(t('setNavScrobbling'))}</strong><small>${safe(t('setScrobblingDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="widget" role="tab"><span class="st-icon">◉</span><span class="st-body"><strong>${safe(t('setWidget'))}</strong><small>${safe(t('setWidgetDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="mini" role="tab"><span class="st-icon">▣</span><span class="st-body"><strong>${safe(t('setMini'))}</strong><small>${safe(t('setMiniDesc'))}</small></span></button>
        <button type="button" class="settings-tile" data-set-nav="overlay" role="tab"><span class="st-icon">◱</span><span class="st-body"><strong>${safe(t('setOverlayShort'))}</strong><small>${safe(t('setOverlayDesc'))}</small></span></button>
      </nav>
      <div class="settings-panels">
      <div class="set-panel" data-set-panel="general">
        <div class="set-panel-head"><span class="set-panel-icon">⚙</span><div><h2>${safe(t('setNavGeneral'))}</h2><p>${safe(t('setNavGeneralDesc'))}</p></div></div>
      <section class="set-card">
        <h3>${safe(t('setLanguage'))}</h3>
        <select id="setLang" class="set-input">
          <option value="auto" ${s.lang === 'auto' ? 'selected' : ''}>${safe(t('langAuto'))}</option>
          <option value="pl" ${s.lang === 'pl' ? 'selected' : ''}>Polski</option>
          <option value="en" ${s.lang === 'en' ? 'selected' : ''}>English</option>
          ${langMods.map((m) => `<option value="${safe(m.id)}" ${s.lang === m.id ? 'selected' : ''}>${safe(m.name || m.id)}</option>`).join('')}
          ${s.lang && !['auto', 'pl', 'en'].includes(s.lang) && !langMods.some((m) => m.id === s.lang) ? `<option value="${safe(s.lang)}" selected>${safe(s.lang)}</option>` : ''}
        </select>
      </section>
      <section class="set-card">
        <h3>${safe(t('setDiscord'))}</h3>
        <p class="set-desc">${safe(t('setDiscordSub'))}</p>
        <label class="set-check"><input type="checkbox" id="setDiscordOn" ${dcfg.enabled ? 'checked' : ''} /> ${safe(t('setDiscordOn'))}</label>
        <div class="set-row set-actions">
          <span id="setDiscordStatus" class="set-status ${dcfg.connected ? 'ok' : ''}">${safe(dcfg.connected ? t('setDiscordConnected') : t('setDiscordOff'))}</span>
        </div>
      </section>
      </div>
      <div class="set-panel" data-set-panel="scrobbling">
        <div class="set-panel-head"><span class="set-panel-icon">♫</span><div><h2>${safe(t('setNavScrobbling'))}</h2><p>${safe(t('setScrobblingDesc'))}</p></div></div>
      <section class="set-card">
        <div class="set-tabs" role="tablist">
          <span class="set-tab-morph" aria-hidden="true"></span>
          <button type="button" class="set-tab ${scTab === 'lastfm' ? 'active' : ''}" data-sc-tab="lastfm" role="tab" aria-selected="${scTab === 'lastfm'}">${safe(t('setLastfm'))}</button>
          <button type="button" class="set-tab ${scTab === 'listenbrainz' ? 'active' : ''}" data-sc-tab="listenbrainz" role="tab" aria-selected="${scTab === 'listenbrainz'}">${safe(t('setListenbrainz'))}</button>
        </div>
        <div class="set-tab-panel" data-sc-panel="lastfm" style="display:${scTab === 'lastfm' ? '' : 'none'}">
        <p class="set-desc">${safe(t('setLastfmSub'))}</p>
        <div class="set-row" style="flex-direction:column;align-items:stretch;gap:6px">
          <label for="setLastfmKey">${safe(t('setLastfmApiKey'))}</label>
          <input id="setLastfmKey" class="set-input" type="text" autocomplete="off" spellcheck="false" value="${safe(lcfg.apiKey || '')}" placeholder="API key" />
        </div>
        <div class="set-row" style="flex-direction:column;align-items:stretch;gap:6px;margin-top:12px">
          <label for="setLastfmSecret">${safe(t('setLastfmApiSecret'))}</label>
          <input id="setLastfmSecret" class="set-input" type="password" autocomplete="new-password" spellcheck="false" value="" placeholder="${safe(lcfg.hasSecret ? t('setLastfmSecretSaved') : 'API secret')}" />
        </div>
        <div class="set-row set-actions">
          <button id="setLastfmSave" class="btn btn-ghost btn-sm">${safe(t('setLastfmSaveKeys'))}</button>
          <span id="setLastfmKeyStatus" class="set-status ${lcfg.configured ? 'ok' : ''}">${safe(lcfg.configured ? t('setLastfmConfigured') : t('setLastfmNotConfigured'))}</span>
        </div>
        <p class="set-desc set-note">${safe(t('setLastfmKeysHint'))}</p>
        <div class="set-row set-actions" style="margin-top:12px">
          ${lcfg.connected
            ? `<button id="setLastfmDisconnect" class="btn btn-ghost btn-sm">${safe(t('setLastfmDisconnect'))}</button>`
            : `<button id="setLastfmConnect" class="btn btn-primary btn-sm" ${lcfg.configured ? '' : 'disabled'}>${safe(t('setLastfmConnect'))}</button>`}
          <span id="setLastfmStatus" class="set-status ${lcfg.connected ? 'ok' : ''}">${safe(lcfg.connected ? t('setLastfmConnected', { user: lcfg.username || 'Last.fm' }) : lcfg.configured ? t('setLastfmDisconnected') : t('setLastfmNotConfigured'))}</span>
        </div>
        ${lcfg.pending > 0 ? `<p class="set-desc set-note">${safe(t('setLastfmPending', { n: lcfg.pending }))}</p>` : ''}
        <p id="setLastfmMsg" class="set-desc set-msg" style="display:none"></p>
        </div>
        <div class="set-tab-panel" data-sc-panel="listenbrainz" style="display:${scTab === 'listenbrainz' ? '' : 'none'}">
          <p class="set-desc">${safe(t('setListenbrainzSub'))}</p>
          <div class="set-row" style="flex-direction:column;align-items:stretch;gap:6px">
            <label for="setLbToken">${safe(t('setLbToken'))}</label>
            <input id="setLbToken" class="set-input" type="password" autocomplete="off" spellcheck="false" value="" placeholder="${safe(t('setLbTokenPlaceholder'))}" />
          </div>
          <p class="set-desc set-note">${safe(t('setLbTokenHint'))}</p>
          <div class="set-row set-actions" style="margin-top:12px">
            ${lbcfg.connected
              ? `<button id="setLbDisconnect" class="btn btn-ghost btn-sm">${safe(t('setLbDisconnect'))}</button>`
              : `<button id="setLbConnect" class="btn btn-primary btn-sm">${safe(t('setLbConnect'))}</button>`}
            <span id="setLbStatus" class="set-status ${lbcfg.connected ? 'ok' : ''}">${safe(lbcfg.connected ? t('setLbConnected', { user: lbcfg.username || 'ListenBrainz' }) : t('setLbDisconnected'))}</span>
          </div>
          ${lbcfg.pending > 0 ? `<p class="set-desc set-note">${safe(t('setLbPending', { n: lbcfg.pending }))}</p>` : ''}
          ${lbcfg.lastError === 'email_unverified' ? `<p class="set-desc set-note">${safe(t('lbErrEmailUnverified'))}</p>` : ''}
          <p id="setLbMsg" class="set-desc set-msg" style="display:none"></p>
        </div>
      </section>
      </div>
      <div class="set-panel" data-set-panel="playback">
        <div class="set-panel-head"><span class="set-panel-icon">▶</span><div><h2>${safe(t('setPlayback'))}</h2><p>${safe(t('setPlaybackDesc'))}</p></div></div>
      <section class="set-card">
        <h3>${safe(t('setPlayback'))}</h3>
        <div class="set-row"><label for="setVolume">${safe(t('setDefaultVolume'))}</label><span id="setVolVal" class="set-val">${s.playback.volume}%</span></div>
        <input id="setVolume" class="set-range" type="range" min="0" max="100" value="${s.playback.volume}" />
        <label class="set-check"><input type="checkbox" id="setNormalize" ${s.playback.normalize ? 'checked' : ''} /> ${safe(t('setNormalize'))}</label>
        <p class="set-desc set-note">${safe(t('setNormalizeHint'))}</p>
      </section>
      </div>
      <div class="set-panel set-panel-appearance" data-set-panel="appearance">
        <div class="set-panel-head"><span class="set-panel-icon">✦</span><div><h2>${safe(t('setAppearance'))}</h2><p>${safe(t('setAppearanceDesc'))}</p></div></div>
      <section class="set-card set-card-box">
        <h3 data-icon="◐">${safe(t('setCardBackground'))}</h3>
        <p class="set-desc">${safe(t('setCardBackgroundDesc'))}</p>
        <label class="set-check"><input type="checkbox" id="setBg" ${s.appearance.bg ? 'checked' : ''} /> ${safe(t('setAnimatedBg'))}</label>
        <div id="setBgOpts" class="set-subgroup" style="display:${s.appearance.bg ? 'block' : 'none'}">
          <div class="set-field">
            <div class="set-row"><label for="setBgStyle">${safe(t('setBgStyle'))}</label>
              <select id="setBgStyle" class="set-input">
                ${modOptions(styleList, s.appearance.bgStyle)}
              </select>
            </div>
            <p class="set-hint">${safe(t('setBgStyleHint'))}</p>
          </div>
          <div class="set-field">
            <div class="set-row"><label for="setBgTheme">${safe(t('setBgTheme'))}</label>
              <select id="setBgTheme" class="set-input">
                ${modOptions(bthemeList, s.appearance.btheme)}
              </select>
            </div>
            <p class="set-hint">${safe(t('setBgThemeHint'))}</p>
          </div>
        </div>
      </section>
      <section class="set-card set-card-box">
        <h3 data-icon="▥">${safe(t('setCardVisualizer'))}</h3>
        <p class="set-desc">${safe(t('setCardVisualizerDesc'))}</p>
        <label class="set-check"><input type="checkbox" id="setViz" ${s.appearance.viz ? 'checked' : ''} /> ${safe(t('setVisualizer'))}</label>
        <div id="setVizOpts" class="set-subgroup" style="display:${s.appearance.viz ? 'block' : 'none'}">
          <div class="set-field">
            <div class="set-row"><label for="setVizStyle">${safe(t('setVizStyle'))}</label>
              <select id="setVizStyle" class="set-input">
                ${modOptions(vizStyleList, s.appearance.vizStyle)}
              </select>
            </div>
            <p class="set-hint">${safe(t('setVizStyleHint'))}</p>
          </div>
          <div class="set-field">
            <div class="set-row"><label for="setVizSens">${safe(t('setVizSensitivity'))}</label><span id="setVizSensVal" class="set-val">${s.appearance.vizSensitivity ?? 100}%</span></div>
            <input id="setVizSens" class="set-range" type="range" min="50" max="200" step="5" value="${s.appearance.vizSensitivity ?? 100}" />
            <p class="set-hint">${safe(t('setVizSensitivityHint'))}</p>
          </div>
          <div class="set-field">
            <div class="set-row"><label for="setVizDynamics">${safe(t('setVizDynamics'))}</label><span id="setVizDynamicsVal" class="set-val">${vizDynamics}%</span></div>
            <input id="setVizDynamics" class="set-range" type="range" min="0" max="1000" step="10" value="${vizDynamics}" />
            <p class="set-hint">${safe(t('setVizDynamicsHint'))}</p>
          </div>
          <label class="set-check" id="setCracksRow"><input type="checkbox" id="setCracks" ${s.appearance.cracks ? 'checked' : ''} /> ${safe(t('setCracks'))}</label>
          <p class="set-hint">${safe(t('setCracksHint'))}</p>
        </div>
      </section>
      <section class="set-card set-card-box">
        <h3 data-icon="◫">${safe(t('setCardWindows'))}</h3>
        <p class="set-desc">${safe(t('setCardWindowsDesc'))}</p>
        <div class="set-field">
          <div class="set-row"><label for="setTheme">${safe(t('setUiTheme'))}</label>
            <select id="setTheme" class="set-input">
              <option value="">${safe(t('themeDefault'))}</option>
              ${colorThemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.theme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
              ${s.appearance.theme && !colorThemeMods.some((o) => o.id === s.appearance.theme) ? `<option value="${safe(s.appearance.theme)}" selected>${safe(s.appearance.theme)}</option>` : ''}
            </select>
          </div>
          <p class="set-hint">${safe(t('setThemeHint'))}</p>
        </div>
        <div class="set-field">
          <div class="set-row"><label for="setPlayerTheme">${safe(t('setPlayerTheme'))}</label>
            <select id="setPlayerTheme" class="set-input">
              <option value="">${safe(t('themeDefault'))}</option>
              ${pthemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.playerTheme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
              ${s.appearance.playerTheme && !pthemeMods.some((o) => o.id === s.appearance.playerTheme) ? `<option value="${safe(s.appearance.playerTheme)}" selected>${safe(s.appearance.playerTheme)}</option>` : ''}
            </select>
          </div>
          <p class="set-hint">${safe(t('setPlayerThemeHint'))}</p>
        </div>
        <div class="set-field">
          <div class="set-row"><label for="setQueueTheme">${safe(t('setQueueTheme'))}</label>
            <select id="setQueueTheme" class="set-input">
              <option value="">${safe(t('themeDefault'))}</option>
              ${qthemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.queueTheme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
              ${s.appearance.queueTheme && !qthemeMods.some((o) => o.id === s.appearance.queueTheme) ? `<option value="${safe(s.appearance.queueTheme)}" selected>${safe(s.appearance.queueTheme)}</option>` : ''}
            </select>
          </div>
          <p class="set-hint">${safe(t('setQueueThemeHint'))}</p>
        </div>
        <div class="set-field">
          <div class="set-row"><label for="setOverlayTheme">${safe(t('setOverlayTheme'))}</label>
            <select id="setOverlayTheme" class="set-input">
              <option value="">${safe(t('themeDefault'))}</option>
              ${othemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.overlayTheme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
              ${s.appearance.overlayTheme && !othemeMods.some((o) => o.id === s.appearance.overlayTheme) ? `<option value="${safe(s.appearance.overlayTheme)}" selected>${safe(s.appearance.overlayTheme)}</option>` : ''}
            </select>
          </div>
          <p class="set-hint">${safe(t('setOverlayThemeHint'))}</p>
        </div>
      </section>
      <section class="set-card set-card-box">
        <h3 data-icon="✚">${safe(t('setCardMods'))}</h3>
        <p class="set-desc">${safe(t('setCardModsDesc'))}</p>
        <div class="set-row set-actions" style="margin-top:0">
          <button id="setModsImport" class="btn btn-primary btn-sm">${safe(t('modsImport'))}</button>
          <button id="setModsHub" class="btn btn-ghost btn-sm">${safe(t('modsBrowse'))}</button>
          <button id="setModsFolder" class="btn btn-ghost btn-sm">${safe(t('modsOpenFolder'))}</button>
        </div>
        <div class="set-mod-list">${modRows}</div>
        <p class="set-desc set-note">${safe(t('setReloadHint'))}</p>
      </section>
      </div>
      <div class="set-panel" data-set-panel="widget">
        <div class="set-panel-head"><span class="set-panel-icon">◉</span><div><h2>${safe(t('setWidget'))}</h2><p>${safe(t('setWidgetDesc'))}</p></div></div>
      <section class="set-card">
        <h3>${safe(t('setWidget'))}</h3>
        <p class="set-desc">${safe(t('setWidgetSub'))}</p>
        <label class="set-check"><input type="checkbox" id="setWidgetOn" ${s.widget.enabled ? 'checked' : ''} /> ${safe(t('setWidgetOn'))}</label>
        <div class="set-row"><label for="setWidgetRefresh">${safe(t('setWidgetRefresh'))}</label><span id="setWidgetRefreshVal" class="set-val">${widgetRefreshMs} ms</span></div>
        <input id="setWidgetRefresh" class="set-range" type="range" min="100" max="1000" step="50" value="${widgetRefreshMs}" />
        <p class="set-desc">${safe(t('setWidgetRefreshHint'))}</p>
        <div class="set-row" id="setWidgetUrlRow" style="display:none;margin-top:8px">
          <input id="setWidgetUrl" class="set-input" type="text" readonly value="" />
          <button id="setWidgetCopy" class="btn btn-ghost btn-sm">${safe(t('setWidgetCopy'))}</button>
        </div>
        <button id="setWidgetEdit" class="btn btn-ghost btn-sm" style="margin-top:12px">${safe(t('setWidgetEdit'))}</button>
        <p class="set-desc set-note">${safe(t('setWidgetHint'))}</p>
      </section>
      </div>
      <div class="set-panel" data-set-panel="mini">
        <div class="set-panel-head"><span class="set-panel-icon">▣</span><div><h2>${safe(t('setMini'))}</h2><p>${safe(t('setMiniDesc'))}</p></div></div>
      <section class="set-card">
        <h3>${safe(t('setMini'))}</h3>
        <p class="set-desc">${safe(t('setMiniSub'))}</p>
        <label class="set-check"><input type="checkbox" id="setMiniOnTop" ${s.mini.alwaysOnTop ? 'checked' : ''} /> ${safe(t('setMiniOnTop'))}</label>
        <div class="set-row"><label for="setMiniOpacity">${safe(t('setMiniOpacity'))}</label><span id="setMiniOpacityVal" class="set-val">${s.mini.opacity}%</span></div>
        <input id="setMiniOpacity" class="set-range" type="range" min="35" max="100" value="${s.mini.opacity}" />
        <div class="set-row"><label for="setMiniAccent">${safe(t('setMiniAccent'))}</label><input id="setMiniAccent" class="set-color" type="color" value="${safe(s.mini.accent)}" /></div>
        <label class="set-check"><input type="checkbox" id="setMiniArt" ${s.mini.art ? 'checked' : ''} /> ${safe(t('setMiniArt'))}</label>
        <label class="set-check"><input type="checkbox" id="setMiniProgress" ${s.mini.progress ? 'checked' : ''} /> ${safe(t('setMiniProgress'))}</label>
        <p class="set-desc set-note">${safe(t('setMiniHint'))}</p>
      </section>
      </div>
      <div class="set-panel" data-set-panel="overlay">
        <div class="set-panel-head"><span class="set-panel-icon">◱</span><div><h2>${safe(t('setOverlay'))}</h2><p>${safe(t('setOverlayDesc'))}</p></div></div>
      <section class="set-card">
        <h3>${safe(t('setOverlay'))}</h3>
        <p class="set-desc">${safe(t('setOverlaySub'))}</p>
        <label class="set-check"><input type="checkbox" id="setOverlayOn" ${s.overlay.enabled ? 'checked' : ''} /> ${safe(t('setOverlayOn'))}</label>
        <label class="set-check"><input type="checkbox" id="setOverlayHideCapture" ${s.overlay.hideFromCapture !== false ? 'checked' : ''} /> ${safe(t('setOverlayHideCapture'))}</label>
        <div class="set-row"><label for="setOverlayOpacity">${safe(t('setOverlayOpacity'))}</label><span id="setOverlayOpacityVal" class="set-val">${s.overlay.opacity}%</span></div>
        <input id="setOverlayOpacity" class="set-range" type="range" min="25" max="100" value="${s.overlay.opacity}" />
        <div class="set-row"><label for="setOverlayPosition">${safe(t('setOverlayPosition'))}</label>
          <select id="setOverlayPosition" class="set-input">
            ${[['top-left', 'overlayPosTopLeft'], ['top-right', 'overlayPosTopRight'], ['bottom-left', 'overlayPosBottomLeft'], ['bottom-right', 'overlayPosBottomRight'], ['top-center', 'overlayPosTopCenter'], ['bottom-center', 'overlayPosBottomCenter']].map(([id, key]) => `<option value="${id}" ${s.overlay.position === id ? 'selected' : ''}>${safe(t(key))}</option>`).join('')}
          </select>
        </div>
        <div class="set-row"><label>${safe(t('setOverlayShortcut'))}</label><span id="setOverlayShortcutStatus" class="set-status"></span></div>
        <div class="set-shortcut-row">
          <button type="button" id="setOverlayShortcut" class="set-input set-shortcut-btn"></button>
          <button type="button" id="setOverlayShortcutClear" class="btn btn-ghost btn-sm">${safe(t('setOverlayShortcutClear'))}</button>
        </div>
        <p class="set-desc set-note">${safe(t('setOverlayHint'))}</p>
      </section>
      </div>
      </div>
    </div>`;

  const morphEl = content.querySelector('.settings-morph');
  const navEl = content.querySelector('.settings-nav');
  const panelsEl = content.querySelector('.settings-panels');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tabMorphEl = content.querySelector('.set-tab-morph');
  const tabsEl = content.querySelector('.set-tabs');
  let tabMorphInit = false;
  const placeTabMorph = (instant) => {
    if (!tabMorphEl || !tabsEl) return;
    const act = tabsEl.querySelector('.set-tab.active');
    if (!act || !act.offsetWidth) { tabMorphEl.classList.remove('ready'); return; }
    if (instant) tabMorphEl.classList.add('no-anim');
    tabMorphEl.style.left = `${act.offsetLeft}px`;
    tabMorphEl.style.width = `${act.offsetWidth}px`;
    tabMorphEl.classList.add('ready');
    if (instant) { void tabMorphEl.offsetWidth; tabMorphEl.classList.remove('no-anim'); }
  };
  let morphInit = false;
  const placeMorph = (instant) => {
    if (!morphEl || !navEl) return;
    const act = navEl.querySelector('.settings-tile.active');
    if (!act) return;
    if (instant) morphEl.classList.add('no-anim');
    morphEl.style.left = `${act.offsetLeft}px`;
    morphEl.style.top = `${act.offsetTop}px`;
    morphEl.style.width = `${act.offsetWidth}px`;
    morphEl.style.height = `${act.offsetHeight}px`;
    morphEl.classList.add('ready');
    if (instant) { void morphEl.offsetWidth; morphEl.classList.remove('no-anim'); }
  };
  const selectSettingsSection = (name) => {
    if (!content.querySelector(`[data-set-panel="${name}"]`)) name = 'general';
    const changed = settingsSection !== name;
    const prevPanel = content.querySelector(`[data-set-panel="${settingsSection}"]`);
    const prevH = prevPanel && !prevPanel.hidden ? prevPanel.offsetHeight : 0;
    settingsSection = name;
    content.querySelectorAll('[data-set-nav]').forEach((b) => {
      const on = b.dataset.setNav === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    const animate = changed && !reduceMotion && prevPanel && prevH > 0;
    let ghost = null;
    if (animate) {
      panelsEl.querySelectorAll('.morph-ghost').forEach((g) => g.remove());
      ghost = prevPanel.cloneNode(true);
      ghost.removeAttribute('data-set-panel');
      ghost.removeAttribute('hidden');
      ghost.classList.add('morph-ghost');
      ghost.style.height = `${prevH}px`;
      ghost.addEventListener('animationend', () => ghost.remove(), { once: true });
      panelsEl.appendChild(ghost);
      panelsEl.style.transition = 'none';
      panelsEl.style.height = `${prevH}px`;
    } else {
      clearTimeout(panelsEl._morphTimer);
      panelsEl.style.transition = '';
      panelsEl.style.height = '';
      panelsEl.querySelectorAll('.morph-ghost').forEach((g) => g.remove());
    }
    content.querySelectorAll('[data-set-panel]').forEach((p) => {
      p.hidden = p.dataset.setPanel !== name;
    });
    if (animate) {
      const nextPanel = content.querySelector(`[data-set-panel="${name}"]`);
      const nextH = nextPanel ? nextPanel.offsetHeight : 0;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          panelsEl.style.transition = '';
          panelsEl.style.height = `${nextH}px`;
        });
      });
      clearTimeout(panelsEl._morphTimer);
      panelsEl._morphTimer = setTimeout(() => {
        panelsEl.style.height = '';
        panelsEl.style.transition = '';
        panelsEl.querySelectorAll('.morph-ghost').forEach((g) => g.remove());
      }, 620);
    }
    if (!morphInit) { placeMorph(true); morphInit = true; }
    else {
      placeMorph(false);
      if (!reduceMotion && morphEl) {
        morphEl.classList.remove('flying');
        void morphEl.offsetWidth;
        morphEl.classList.add('flying');
        setTimeout(() => morphEl.classList.remove('flying'), 600);
      }
    }
    if (name === 'scrobbling') {
      requestAnimationFrame(() => { placeTabMorph(!tabMorphInit); tabMorphInit = true; });
    }
  };
  if (navEl) new ResizeObserver(() => placeMorph(true)).observe(navEl);
  window.addEventListener('resize', () => { placeMorph(true); placeTabMorph(true); });
  content.querySelectorAll('[data-set-nav]').forEach((b) => {
    b.onclick = () => selectSettingsSection(b.dataset.setNav);
  });
  selectSettingsSection(settingsSection);
  if (!window.__setCheckMorph) {
    window.__setCheckMorph = true;
    document.addEventListener('change', (e) => {
      const inp = e.target;
      if (!inp || !inp.matches || !inp.matches('.set-check input[type="checkbox"]')) return;
      const lab = inp.closest('.set-check');
      if (!lab || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      lab.classList.remove('pop');
      void lab.offsetWidth;
      lab.classList.add('pop');
      setTimeout(() => lab.classList.remove('pop'), 520);
    });
  }

  $('#setLang').onchange = (e) => {
    window.saveSettings({ lang: e.target.value });
    location.reload();
  };

  $('#setDiscordOn').onchange = async (e) => {
    const enabled = e.target.checked;
    try {
      const cfg = await ytmusic.discordSetConfig({ enabled });
      window.saveSettings({ discord: { enabled: cfg.enabled } });
      const statusEl = $('#setDiscordStatus');
      if (statusEl) {
        statusEl.textContent = cfg.connected ? t('setDiscordConnected') : t('setDiscordOff');
        statusEl.classList.toggle('ok', !!cfg.connected);
      }
      if (cfg.enabled) syncDiscord();
      else ytmusic.discordPresence({ clear: true });
    } catch (err) {
      e.target.checked = !enabled;
      toast(err.message || t('error'));
    }
  };

  const setLastfmMsg = (text, isErr) => {
    const el = $('#setLastfmMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? '' : 'none';
    el.classList.toggle('err', !!isErr);
  };

  $('#setLastfmSave').onclick = async () => {
    const apiKey = $('#setLastfmKey').value.trim();
    const apiSecret = $('#setLastfmSecret').value.trim();
    if (!apiKey || (!apiSecret && !lastfmState.status?.hasSecret)) {
      const msg = t('lastfmErrNotConfigured');
      setLastfmMsg(msg, true);
      toast(msg);
      return;
    }
    try {
      const res = await ytmusic.lastfmSetConfig?.({ apiKey, apiSecret });
      if (!res?.ok) {
        const msg = t(lastfmErrorKey(res?.code));
        setLastfmMsg(msg, true);
        toast(msg);
        return;
      }
      lastfmState.status = { ...lastfmState.status, ...(res.status || {}) };
      $('#setLastfmSecret').value = '';
      $('#setLastfmSecret').placeholder = t('setLastfmSecretSaved');
      const keyStatus = $('#setLastfmKeyStatus');
      if (keyStatus) { keyStatus.textContent = t('setLastfmKeysSaved'); keyStatus.classList.add('ok'); }
      const connectBtn = $('#setLastfmConnect');
      if (connectBtn) connectBtn.disabled = !lastfmState.status.configured;
      const statusEl = $('#setLastfmStatus');
      if (statusEl) {
        statusEl.textContent = lastfmState.status.connected
          ? t('setLastfmConnected', { user: lastfmState.status.username || 'Last.fm' })
          : lastfmState.status.configured ? t('setLastfmDisconnected') : t('setLastfmNotConfigured');
        statusEl.classList.toggle('ok', !!lastfmState.status.connected);
      }
      setLastfmMsg(t('setLastfmKeysSaved'), false);
      toast(t('setLastfmKeysSaved'));
    } catch (err) {
      const msg = err?.message || t('lastfmErrNotConfigured');
      setLastfmMsg(msg, true);
      toast(msg);
    }
  };

  const lastfmConnectBtn = $('#setLastfmConnect');
  if (lastfmConnectBtn) {
    lastfmConnectBtn.onclick = async () => {
      lastfmConnectBtn.disabled = true;
      const statusEl = $('#setLastfmStatus');
      const prevText = statusEl.textContent;
      statusEl.textContent = t('setLastfmConnecting');
      statusEl.classList.remove('ok');
      setLastfmMsg('', false);
      try {
        const res = await ytmusic.lastfmConnect?.();
        if (res?.ok) {
          lastfmState.status = { ...lastfmState.status, ...(res.status || {}) };
          await refreshLastfmStatus();
          toast(t('setLastfmConnected', { user: lastfmState.status.username || 'Last.fm' }));
          renderSettings();
          return;
        }
        const msg = t(lastfmErrorKey(res?.code || 'auth'));
        statusEl.textContent = prevText;
        statusEl.classList.toggle('ok', !!lastfmState.status.connected);
        setLastfmMsg(msg, true);
        toast(msg);
      } catch (_) {
        const msg = t('lastfmErrAuth');
        statusEl.textContent = prevText;
        setLastfmMsg(msg, true);
        toast(msg);
      }
      lastfmConnectBtn.disabled = false;
    };
  }
  const lastfmDisconnectBtn = $('#setLastfmDisconnect');
  if (lastfmDisconnectBtn) {
    lastfmDisconnectBtn.onclick = async () => {
      try {
        await ytmusic.lastfmDisconnect?.();
        lastfmState.status = { ...lastfmState.status, connected: false, username: '' };
        await refreshLastfmStatus();
        toast(t('setLastfmLoggedOut'));
        renderSettings();
      } catch (_) {
        toast(t('lastfmErrApi'));
      }
    };
  }

  /* ---------- karta Last.fm / ListenBrainz: przełączanie zakładek + obsługa ListenBrainz ---------- */
  content.querySelectorAll('[data-sc-tab]').forEach((btn) => {
    btn.onclick = () => {
      if (scTab === btn.dataset.scTab) return;
      scTab = btn.dataset.scTab;
      content.querySelectorAll('[data-sc-tab]').forEach((b) => {
        const on = b.dataset.scTab === scTab;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      content.querySelectorAll('[data-sc-panel]').forEach((p) => {
        p.style.display = p.dataset.scPanel === scTab ? '' : 'none';
      });
      const nextP = content.querySelector(`[data-sc-panel="${scTab}"]`);
      if (nextP && !reduceMotion) {
        nextP.classList.remove('sc-morph');
        void nextP.offsetWidth;
        nextP.classList.add('sc-morph');
        setTimeout(() => nextP.classList.remove('sc-morph'), 600);
      }
      tabMorphInit = true;
      if (tabMorphEl) {
        placeTabMorph(false);
        if (!reduceMotion) {
          tabMorphEl.classList.remove('flying');
          void tabMorphEl.offsetWidth;
          tabMorphEl.classList.add('flying');
          setTimeout(() => tabMorphEl.classList.remove('flying'), 520);
        }
      }
    };
  });

  const setLbMsg = (text, isErr) => {
    const el = $('#setLbMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? '' : 'none';
    el.classList.toggle('err', !!isErr);
  };

  const lbConnectBtn = $('#setLbConnect');
  if (lbConnectBtn) {
    lbConnectBtn.onclick = async () => {
      const token = ($('#setLbToken')?.value || '').trim();
      if (!token) {
        const msg = t('lbErrMissingToken');
        setLbMsg(msg, true);
        toast(msg);
        return;
      }
      lbConnectBtn.disabled = true;
      const statusEl = $('#setLbStatus');
      const prevText = statusEl.textContent;
      statusEl.textContent = t('setLbConnecting');
      statusEl.classList.remove('ok');
      setLbMsg('', false);
      try {
        const res = await ytmusic.lbConnect?.(token);
        if (res?.ok) {
          lbState.status = { ...lbState.status, ...(res.status || {}) };
          await refreshLbStatus();
          toast(t('setLbConnected', { user: lbState.status.username || 'ListenBrainz' }));
          renderSettings();
          return;
        }
        const msg = t(lbErrorKey(res?.code || 'api_error'));
        statusEl.textContent = prevText;
        statusEl.classList.toggle('ok', !!lbState.status.connected);
        setLbMsg(msg, true);
        toast(msg);
      } catch (_) {
        const msg = t('lbErrNetwork');
        statusEl.textContent = prevText;
        setLbMsg(msg, true);
        toast(msg);
      }
      lbConnectBtn.disabled = false;
    };
  }
  const lbDisconnectBtn = $('#setLbDisconnect');
  if (lbDisconnectBtn) {
    lbDisconnectBtn.onclick = async () => {
      try {
        await ytmusic.lbDisconnect?.();
        lbState.status = { ...lbState.status, connected: false, username: '' };
        await refreshLbStatus();
        toast(t('setLbLoggedOut'));
        renderSettings();
      } catch (_) {
        toast(t('lbErrApi'));
      }
    };
  }

  $('#setVolume').oninput = (e) => {
    const v = Number(e.target.value);
    $('#setVolVal').textContent = `${v}%`;
    window.saveSettings({ playback: { volume: v } });
    volLevel = v / 100;
    audio.volume = effectiveVolume();
    audio.muted = false;
    syncVolumeUI();
  };

  $('#setNormalize').onchange = (e) => {
    window.saveSettings({ playback: { normalize: e.target.checked } });
    normEnabled = !!e.target.checked;
    applyNormalizedVolume(false);
    if (normEnabled && state.current) requestLoudness(state.current, audio.src);
  };

  // cały wygląd przełącza się na żywo (fx.js polluje settings) — bez reloadu okna
  $('#setBg').onchange = (e) => {
    window.saveSettings({ appearance: { bg: e.target.checked } });
    $('#setBgOpts').style.display = e.target.checked ? 'block' : 'none';
  };
  $('#setBgStyle').onchange = (e) => window.saveSettings({ appearance: { bgStyle: e.target.value } });
  $('#setBgTheme').onchange = (e) => window.saveSettings({ appearance: { btheme: e.target.value } });
  // styl wizualizera i czułość przełączają się na żywo (fx.js polluje settings)
  $('#setVizStyle').onchange = (e) => window.saveSettings({ appearance: { vizStyle: e.target.value } });
  $('#setVizSens').oninput = (e) => {
    const v = Number(e.target.value);
    $('#setVizSensVal').textContent = `${v}%`;
    window.saveSettings({ appearance: { vizSensitivity: v } });
  };
  $('#setVizDynamics').oninput = (e) => {
    const v = Number(e.target.value);
    $('#setVizDynamicsVal').textContent = `${v}%`;
    window.saveSettings({ appearance: { vizDynamics: v } });
  };
  $('#setViz').onchange = (e) => {
    window.saveSettings({ appearance: { viz: e.target.checked } });
    $('#setVizOpts').style.display = e.target.checked ? 'block' : 'none';
  };
  $('#setCracks').onchange = (e) => window.saveSettings({ appearance: { cracks: e.target.checked } });
  // motywy kolejki i playera — CSS modów wstrzykiwany na żywo, bez reloadu
  $('#setQueueTheme').onchange = (e) => {
    window.saveSettings({ appearance: { queueTheme: e.target.value } });
    refreshSkinMods();
  };
  $('#setPlayerTheme').onchange = (e) => {
    window.saveSettings({ appearance: { playerTheme: e.target.value } });
    refreshSkinMods();
  };
  $('#setOverlayTheme').onchange = (e) => {
    window.saveSettings({ appearance: { overlayTheme: e.target.value } });
    syncOverlay(true);
  };
  $('#setTheme').onchange = (e) => {
    window.saveSettings({ appearance: { theme: e.target.value } });
    refreshTheme();
  };
  enhanceSelect($('#setQueueTheme'));
  enhanceSelect($('#setPlayerTheme'));
  enhanceSelect($('#setOverlayTheme'));
  enhanceSelect($('#setTheme'));
  enhanceSelect($('#setLang'));
  enhanceSelect($('#setBgStyle'));
  enhanceSelect($('#setBgTheme'));
  enhanceSelect($('#setVizStyle'));

  // mody tła — import paczki .zip, otwarcie folderu, usuwanie zainstalowanych
  $('#setModsImport').onclick = async () => {
    try {
      const r = await ytmusic.mods?.import?.();
      if (!r || r.canceled) return;
      if (r.ok) toast(`${t('modsImported')}: ${r.bthemes + r.themes + r.anims + (r.vizs || 0) + (r.wthemes || 0) + (r.qthemes || 0) + (r.pthemes || 0) + (r.othemes || 0)}`);
      else toast(r.errors?.[0] ? `${t('modsBadFile')}: ${r.errors[0]}` : t('modsNothingFound'));
      renderSettings();
    } catch (err) {
      toast(err.message || t('error'));
    }
  };
  $('#setModsFolder').onclick = () => { ytmusic.mods?.openFolder?.(); };

  // modhub — lista paczek z manifestu, pobieranie i import po kliknięciu
  const modHubModal = $('#modHubModal');
  const modHubList = $('#modHubList');
  const lightbox = $('#lightbox');
  const lightboxImg = $('#lightboxImg');
  const lightboxCap = $('#lightboxCap');
  const openLightbox = (src, cap) => {
    lightboxImg.src = src;
    lightboxCap.textContent = cap || '';
    lightbox.classList.remove('hidden');
  };
  const closeLightbox = () => { lightbox.classList.add('hidden'); lightboxImg.src = ''; };
  lightbox.onclick = closeLightbox;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });
  const closeModHub = () => modHubModal.classList.add('hidden');
  $('#modHubClose').onclick = closeModHub;
  modHubModal.querySelector('.modal-backdrop').onclick = closeModHub;
  $('#setModsHub').onclick = async () => {
    modHubModal.classList.remove('hidden');
    modHubList.innerHTML = `<div class="empty">${safe(t('loading'))}</div>`;
    let r;
    try { r = await ytmusic.mods?.hub?.(); } catch (_) { r = null; }
    if (!r?.ok) {
      modHubList.innerHTML = `<div class="empty">${safe(t('modsHubFail'))}${r?.error ? ` — ${safe(r.error)}` : ''}</div>`;
      return;
    }
    if (!r.mods.length) { modHubList.innerHTML = `<div class="empty">${safe(t('modsHubEmpty'))}</div>`; return; }
    let installed = new Set();
    try { installed = new Set(((await ytmusic.mods?.list?.()) || []).map((m) => `${m.kind}:${m.id}`)); } catch (_) {}
    // manifest v1: theme=bg, ctheme=accent; v2+: btheme=bg, theme=UI
    const hubKind = (k) => (Number(r.version) >= 2 ? k : (k === 'theme' ? 'btheme' : k === 'ctheme' ? 'theme' : k));
    const kindLabel = (k) => t({ theme: 'modsThemeKind', btheme: 'modsBthemeKind', anim: 'modsAnimKind', viz: 'modsVizKind', wtheme: 'modsWthemeKind', qtheme: 'modsQthemeKind', ptheme: 'modsPthemeKind', otheme: 'modsOthemeKind', lang: 'modsLangKind' }[k] || 'modsThemeKind');
    const cb = Date.now();
    const shotUrl = (u) => `${u}${u.includes('?') ? '&' : '?'}v=${cb}`;
    // filtr po kategoriach (kind z manifestu) — select w prawym górnym rogu popupu
    const KIND_ORDER = ['theme', 'btheme', 'anim', 'viz', 'wtheme', 'qtheme', 'ptheme', 'otheme', 'lang'];
    const kindsInHub = [...new Set(r.mods.map((m) => hubKind(m.kind)))].sort((a, b) => {
      const ia = KIND_ORDER.indexOf(a);
      const ib = KIND_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    const filterSel = $('#modHubFilter');
    filterSel.innerHTML = `<option value="">${safe(t('modsHubAll'))} (${r.mods.length})</option>` +
      kindsInHub.map((k) => `<option value="${safe(k)}">${safe(kindLabel(k))} (${r.mods.filter((m) => hubKind(m.kind) === k).length})</option>`).join('');
    filterSel.value = '';
    filterSel._cselRebuild?.();
    enhanceSelect(filterSel);
    filterSel._cselSync?.();

    const paintHub = (filter) => {
      const items = r.mods.map((m, i) => ({ m, i })).filter(({ m }) => !filter || hubKind(m.kind) === filter);
      modHubDlCards.clear();
      if (!items.length) { modHubList.innerHTML = `<div class="empty">${safe(t('modsHubEmpty'))}</div>`; return; }
      modHubList.innerHTML = `<div class="modhub-grid">${items.map(({ m, i }) => {
      const name = m.name || m.id || `mod ${i + 1}`;
      const mk = hubKind(m.kind);
      // w paczce nazwa pliku to m.id bez prefiksu kind (np. theme-bmw -> bmw.json),
      // więc sprawdzamy oba warianty klucza "kind:id"
      const stripPrefix = (id) => String(id || '').replace(new RegExp(`^(${mk}|${m.kind})-`), '');
      const isInst = installed.has(`${mk}:${m.id}`) || installed.has(`${mk}:${stripPrefix(m.id)}`);
      return `
      <div class="mh-card">
        ${isInst ? `<span class="mh-badge">${safe(t('modsInstalled'))}</span>` : ''}
        ${m.shot
          ? `<img class="mh-shot" src="${safe(shotUrl(m.shot))}" alt="" loading="lazy" data-shot="${safe(shotUrl(m.shot))}" data-cap="${safe(name)}" />`
          : `<div class="mh-shot-empty">▣</div>`}
        <div class="mh-body">
          <div class="mh-info">
            <div class="mh-name">${safe(name)}</div>
            <div class="mh-meta"><span>${safe(kindLabel(mk))}</span>${m.version ? `<span>v${safe(m.version)}</span>` : ''}${m.size ? `<span>${safe(m.size)}</span>` : ''}</div>
            ${m.desc ? `<div class="mh-desc">${safe(m.desc)}</div>` : ''}
          </div>
          <button class="btn btn-primary btn-sm mh-get" data-i="${i}" data-url="${safe(m.url || '')}">${safe(t('modsGet'))}</button>
        </div>
        <div class="mh-prog"><i></i></div>
      </div>`;
      }).join('')}</div>`;
      modHubList.querySelectorAll('.mh-shot[data-shot]').forEach((img) => {
        img.onclick = () => openLightbox(img.dataset.shot, img.dataset.cap);
      });
      modHubList.querySelectorAll('.mh-get').forEach((btn) => {
      const card = btn.closest('.mh-card');
      if (btn.dataset.url) {
        modHubDlCards.set(btn.dataset.url, {
          btn,
          card,
          prog: card?.querySelector('.mh-prog'),
          fill: card?.querySelector('.mh-prog i'),
        });
      }
      btn.onclick = async () => {
        const m = r.mods[Number(btn.dataset.i)];
        if (!m?.url) { toast(t('modsHubFail')); return; }
        btn.disabled = true;
        btn.textContent = '…';
        try {
          const res = await ytmusic.mods.importUrl(m.url);
          card?.querySelector('.mh-prog')?.classList.remove('on');
          if (res?.ok) {
            const n = (res.bthemes || 0) + (res.themes || 0) + res.anims + (res.vizs || 0) + (res.wthemes || 0) + (res.qthemes || 0) + (res.pthemes || 0) + (res.othemes || 0) + (res.langs || 0);
            toast(`${t('modsImported')}: ${n}`);
            if (card && !card.querySelector('.mh-badge')) {
              card.insertAdjacentHTML('afterbegin', `<span class="mh-badge">${safe(t('modsInstalled'))}</span>`);
            }
            renderSettings();
          } else {
            toast(res?.errors?.[0] ? `${t('modsBadFile')}: ${res.errors[0]}` : (res?.error || t('modsNothingFound')));
            btn.disabled = false;
            btn.textContent = t('modsGet');
          }
        } catch (err) {
          card?.querySelector('.mh-prog')?.classList.remove('on');
          toast(err.message || t('error'));
          btn.disabled = false;
          btn.textContent = t('modsGet');
        }
      };
      });
    };
    filterSel.onchange = () => paintHub(filterSel.value);
    paintHub('');
  };
  content.querySelectorAll('.set-mod-del').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const ok = await ytmusic.mods?.remove?.(btn.dataset.path);
        if (ok) { toast(t('modsRemoved')); renderSettings(); }
        else toast(t('error'));
      } catch (err) { toast(err.message || t('error')); }
    };
  });

  // widget Now Playing (OBS Browser Source)
  const refreshWidgetUrl = async () => {
    try {
      const cfg = await ytmusic.npGetConfig?.();
      const row = $('#setWidgetUrlRow');
      if (cfg?.url) {
        row.style.display = 'flex';
        $('#setWidgetUrl').value = cfg.url;
      } else {
        row.style.display = 'none';
      }
    } catch (_) {}
  };
  refreshWidgetUrl();
  $('#setWidgetCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#setWidgetUrl').value);
      toast(t('linkCopied'));
    } catch (_) {}
  };
  $('#setWidgetOn').onchange = async (e) => {
    const on = e.target.checked;
    window.saveSettings({ widget: { enabled: on } });
    try { await ytmusic.npSetEnabled?.(on); } catch (_) {}
    await refreshWidgetUrl();
    if (on) syncNowPlaying();
  };
  $('#setWidgetRefresh').oninput = (e) => {
    const refreshMs = Number(e.target.value);
    $('#setWidgetRefreshVal').textContent = `${refreshMs} ms`;
    window.saveSettings({ widget: { refreshMs } });
    syncNowPlaying();
  };
  $('#setWidgetEdit').onclick = openWidgetEditor;

  // mini player — zmiany działają od razu (syncMini wysyła opcje do okienka)
  $('#setMiniOnTop').onchange = (e) => { window.saveSettings({ mini: { alwaysOnTop: e.target.checked } }); syncMini(); };
  $('#setMiniOpacity').oninput = (e) => {
    const v = Number(e.target.value);
    $('#setMiniOpacityVal').textContent = `${v}%`;
    window.saveSettings({ mini: { opacity: v } });
    syncMini();
  };
  $('#setMiniAccent').oninput = (e) => { window.saveSettings({ mini: { accent: e.target.value } }); syncMini(); };
  $('#setMiniArt').onchange = (e) => { window.saveSettings({ mini: { art: e.target.checked } }); syncMini(); };
  $('#setMiniProgress').onchange = (e) => { window.saveSettings({ mini: { progress: e.target.checked } }); syncMini(); };

  // nakładka w grach — zmiany działają od razu (syncOverlay wysyła opcje i stan)
  $('#setOverlayOn').onchange = (e) => {
    window.saveSettings({ overlay: { enabled: e.target.checked } });
    lastOverlayKey = '';
    syncOverlay();
  };
  $('#setOverlayHideCapture').onchange = (e) => {
    window.saveSettings({ overlay: { hideFromCapture: e.target.checked } });
    lastOverlayKey = '';
    syncOverlay();
  };
  const overlayOpacity = $('#setOverlayOpacity');
  overlayOpacity.onpointerdown = () => setOverlayPreview(true);
  overlayOpacity.oninput = (e) => {
    const v = Number(e.target.value);
    $('#setOverlayOpacityVal').textContent = `${v}%`;
    window.saveSettings({ overlay: { opacity: v } });
    setOverlayPreview(true);
    syncOverlay();
  };
  overlayOpacity.onchange = () => setOverlayPreview(false);
  $('#setOverlayPosition').onchange = (e) => {
    window.saveSettings({ overlay: { position: e.target.value } });
    syncOverlay();
  };
  // nagrywanie skrótu (jak w Discordzie): klik → naciśnij kombinację → zapis i rejestracja od razu; Esc anuluje
  const shortcutBtn = $('#setOverlayShortcut');
  const shortcutClear = $('#setOverlayShortcutClear');
  const shortcutStatus = $('#setOverlayShortcutStatus');
  let recordingShortcut = false;

  const setShortcutStatus = (ok, text) => {
    if (!shortcutStatus) return;
    shortcutStatus.textContent = text || '';
    shortcutStatus.classList.toggle('ok', !!ok);
    shortcutStatus.classList.toggle('err', ok === false);
  };
  const paintShortcutBtn = () => {
    if (!shortcutBtn) return;
    const sc = window.getSettings?.().overlay?.shortcut || '';
    shortcutBtn.classList.toggle('recording', recordingShortcut);
    shortcutBtn.textContent = recordingShortcut ? t('setOverlayShortcutRecording') : (sc ? formatShortcut(sc) : t('setOverlayShortcutRecord'));
  };
  const saveOverlayShortcut = async (shortcut) => {
    window.saveSettings({ overlay: { shortcut } });
    paintShortcutBtn();
    if (!shortcut) { setShortcutStatus(null, ''); return; }
    const res = await applyOverlayShortcut(shortcut);
    if (res && res.supported === false) {
      setShortcutStatus(false, t('setOverlayWinOnly'));
    } else {
      const ok = !!res?.ok;
      setShortcutStatus(ok, t(ok ? 'setOverlayShortcutSaved' : 'setOverlayShortcutFail'));
    }
  };
  const onShortcutKey = (e) => {
    if (e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' || e.code === 'Escape') {
      stopShortcutRecording();
      return;
    }
    if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph'].includes(e.key)) return; // sama modyfikacja — czekamy na klawisz
    const accel = eventToAccelerator(e);
    if (!accel) return;
    stopShortcutRecording();
    saveOverlayShortcut(accel);
  };
  function stopShortcutRecording() {
    if (!recordingShortcut) return;
    recordingShortcut = false;
    window.removeEventListener('keydown', onShortcutKey, true);
    try { window.ytmusic?.overlay?.setRecording?.(false); } catch (_) {}
    paintShortcutBtn();
  }
  window.__stopOverlayShortcutRecording = () => { if (recordingShortcut) stopShortcutRecording(); };
  if (shortcutBtn) {
    paintShortcutBtn();
    shortcutBtn.onclick = () => {
      if (recordingShortcut) { stopShortcutRecording(); return; }
      recordingShortcut = true;
      shortcutBtn.classList.add('recording');
      shortcutBtn.textContent = t('setOverlayShortcutRecording');
      setShortcutStatus(null, '');
      try { window.ytmusic?.overlay?.setRecording?.(true); } catch (_) {}
      window.addEventListener('keydown', onShortcutKey, true);
    };
  }
  if (shortcutClear) {
    shortcutClear.onclick = () => { stopShortcutRecording(); saveOverlayShortcut(''); };
  }
  enhanceSelect($('#setOverlayPosition'));
}

function renderSearchPrompt() {
  content.innerHTML = `<div class="empty">${safe(t('searchPrompt'))}</div>`;
}

const SEARCH_TABS = [
  { id: '', label: 'searchAll' },
  { id: 'songs', label: 'songs' },
  { id: 'videos', label: 'videos' },
  { id: 'albums', label: 'albums' },
  { id: 'artists', label: 'artists' },
  { id: 'playlists', label: 'playlists' },
];

function paintSearch(query, results, filter = '') {
  const songs = results.filter((r) => r.videoId);
  const others = results.filter((r) => !r.videoId);
  const tabLabel = (id) => SEARCH_TABS.find((tb) => tb.id === id)?.label || 'playlistsArtists';
  const rowsTitle = filter === 'videos' ? t('videos') : t('songs');
  const cardsTitle = filter ? t(tabLabel(filter)) : t('playlistsArtists');
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('resultsFor', { q: query }))}</h1><p>${safe(t('resultsStats', { s: songs.length, o: others.length }))}</p></div></div>
    <div class="chips">${SEARCH_TABS.map((tb) => `<button class="chip ${tb.id === filter ? 'active' : ''}" data-f="${tb.id}">${safe(t(tb.label))}</button>`).join('')}</div>
    ${songs.length ? `<div class="section"><div class="section-head"><h2>${safe(rowsTitle)}</h2></div><div class="row-list">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div></div>` : ''}
    ${others.length ? `<div class="section"><div class="section-head"><h2>${safe(cardsTitle)}</h2></div><div class="card-grid">${others.map(cardHtml).join('')}</div></div>` : ''}
    ${!results.length ? `<div class="empty">${safe(t('nothingFound'))}</div>` : ''}
  `;
  content.querySelectorAll('.chip').forEach((el) => {
    el.onclick = () => { if (el.dataset.f !== filter) renderSearch(query, el.dataset.f); };
  });
  bindQueueRows(songs);
  content.querySelectorAll('.card-grid [data-item]').forEach((el) => {
    el.onclick = (e) => {
      const art = e.target.closest('.artist-link');
      if (art) { openItem({ channelId: art.dataset.artist, title: art.textContent }); return; }
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (item.videoId) flashEl(el);
      openItem(item);
    };
  });
}

let searchSeq = 0;
async function renderSearch(query, filter = '') {
  // Późny wynik starszego zapytania (krótszej frazy) nie może nadpisać nowszego.
  const seq = ++searchSeq;
  const key = `search:${query.toLowerCase()}:${filter}`;
  try {
    return await loadTabData(key, VIEW_TTL.search, () => ytmusic.search(query, filter ? { filter, limit: 50 } : { limit: 40 }), (results) => {
      if (seq === searchSeq && activeView === 'search') paintSearch(query, results, filter);
    });
  } catch (err) {
    if (seq === searchSeq && activeView === 'search') content.innerHTML = `<div class="empty">${safe(err.message)}</div>`;
    throw err;
  }
}

/* cache szczegółów playlist/albumów + prefetch przy najechaniu na kartę —
 * klik po najechaniu renderuje od razu, bez czekania na sieć */
const detailCache = new Map(); // 'pl:'/'al:' + id -> {at, v}
const detailInflight = new Map(); // key -> Promise (deduplikacja równoległych fetchy)
const DETAIL_TTL = 10 * 60e3;
const detailKindOf = (item) => {
  const id = item.playlistId || item.id || item.browseId || '';
  const isAlbum = item.type === 'album' || /^(OLAK|MPRE)/.test(id);
  const isPlaylist = !isAlbum && (item.type === 'playlist' || /^(RD|PL|VL|FL)/.test(id));
  return { id, isAlbum, isPlaylist };
};
const fetchDetail = (item) => {
  const { id, isAlbum, isPlaylist } = detailKindOf(item);
  if (!id || (!isAlbum && !isPlaylist)) return Promise.resolve(null);
  const key = `${isAlbum ? 'al' : 'pl'}:${id}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < DETAIL_TTL) return Promise.resolve(hit.v);
  if (detailInflight.has(key)) return detailInflight.get(key);
  const pr = (isAlbum ? ytmusic.album(id) : ytmusic.playlist(id))
    .then((p) => {
      detailCache.set(key, { at: Date.now(), v: p });
      if (detailCache.size > 120) detailCache.delete(detailCache.keys().next().value);
      return p;
    })
    .catch(() => null)
    .finally(() => detailInflight.delete(key));
  detailInflight.set(key, pr);
  return pr;
};
const prefetchItemDetail = (item) => { if (item && !item.videoId) fetchDetail(item).catch(() => {}); };
// hover prefetch — najechanie na kartę playlisty/albumu odpala fetch w tle
content.addEventListener('mouseover', (e) => {
  const card = e.target.closest('.card[data-item]');
  if (!card || card.__pf) return;
  card.__pf = 1;
  try { prefetchItemDetail(JSON.parse(decodeURIComponent(card.dataset.item))); } catch (_) {}
});

async function openItem(item) {
  if (!item.videoId) navPush({ kind: 'item', item }); // tylko elementy zmieniające stronę (playlisty, artyści)
  try {
    if (item.videoId) {
      // Gdy „up next” nie odpowie na czas, i tak odtwarzamy kliknięty utwór
      // zamiast blokować odtwarzanie błędem timeoutu.
      let next = null;
      try { next = await ytmusic.upNext(item.videoId); } catch (_) { next = null; }
      const queue = next?.tracks?.length ? next.tracks : [item];
      if (next?.lyricsId || next?.relatedId) {
        infoCache[item.videoId] = { at: Date.now(), v: { lyricsId: next.lyricsId, relatedId: next.relatedId } };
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
      const p = await fetchDetail(item);
      if (!p) throw new Error(t('error'));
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
              ${isPlaylist ? `<button class="btn btn-ghost" id="exportJson">⇩ ${safe(t('exportJson'))}</button>` : ''}
              ${isPlaylist && p.owned ? `<button class="btn btn-ghost" id="editPlaylistBtn">✎ ${safe(t('editPlaylist'))}</button>` : ''}
            </div>
          </div>
        </div>
        <div class="row-list">${tracks.map((t) => rowHtml(t, { playing: isCurrent(t) })).join('')}</div>
      `;
      $('#playAll').onclick = () => playQueue(tracks, 0);
      $('#shuffleAll').onclick = () => playQueue(shuffled(tracks), 0);
      const exportBtn = $('#exportJson');
      if (exportBtn) exportBtn.onclick = async () => {
        const data = {
          name: p.title || 'playlist',
          links: tracks.filter((t) => t.videoId)
            .map((t) => `https://music.youtube.com/watch?v=${t.videoId}`),
        };
        try {
          if (await ytmusic.exportPlaylist(data, p.title)) toast(t('exportDone'));
        } catch (err) {
          toast(err.message || t('error'));
        }
      };
      const editBtn = $('#editPlaylistBtn');
      if (editBtn) editBtn.onclick = () => openEditPlaylist(p, id);
      bindQueueRows(tracks, content, isPlaylist && p.owned ? { playlistId: id } : null);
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
  const hasContent = songs.length || a.albums?.length || a.videos?.length || a.playlists?.length;

  content.innerHTML = `
    <div class="hero">
      <img class="hero-art artist-art" src="${safe(a.thumbnail)}" alt="" />
      <div>
        <h1>${safe(a.name)}</h1>
        <p>${safe(stat || (a.kind === 'channel' ? t('channel') : t('artist')))}</p>
        <div style="margin-top:14px;display:flex;gap:10px">
          ${songs.length ? `<button class="btn btn-primary" id="artistPlay">▶ ${safe(t('play'))}</button><button class="btn btn-ghost" id="artistShuffle">⇄ ${safe(t('shuffleBtn'))}</button>` : ''}
        </div>
      </div>
    </div>
    ${songs.length ? `<div class="section"><div class="section-head"><h2>${safe(t('topSongs'))}</h2></div><div class="row-list" id="artistSongs">${songs.map((s) => rowHtml(s, { playing: isCurrent(s) })).join('')}</div></div>` : ''}
    ${a.albums?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('albums'))}</h2></div><div class="card-grid">${a.albums.map(cardHtml).join('')}</div></div>` : ''}
    ${a.videos?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('videos'))}</h2></div><div class="row-list" id="artistVideos">${a.videos.map((v) => rowHtml(v, { playing: isCurrent(v) })).join('')}</div></div>` : ''}
    ${a.playlists?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('playlists'))}</h2></div><div class="card-grid">${a.playlists.map(cardHtml).join('')}</div></div>` : ''}
    ${a.related?.length ? `<div class="section"><div class="section-head"><h2>${safe(t('relatedArtists'))}</h2></div><div class="card-grid">${a.related.map(cardHtml).join('')}</div></div>` : ''}
    ${!hasContent ? `<div class="empty">${safe(t('noArtistData'))}</div>` : ''}
  `;
  if (songs.length) {
    $('#artistPlay').onclick = () => playQueue(songs, 0);
    $('#artistShuffle').onclick = () => playQueue(shuffled(songs), 0);
    bindQueueRows(songs, $('#artistSongs'));
  }
  if (a.videos?.length) bindQueueRows(a.videos, $('#artistVideos'));
  content.querySelectorAll('.card-grid [data-item]').forEach((el) => {
    el.onclick = (e) => {
      const art = e.target.closest('.artist-link');
      if (art) { openItem({ channelId: art.dataset.artist, title: art.textContent }); return; }
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      if (e.target.closest('.row-add')) { addToQueue(item); return; }
      if (item.videoId) flashEl(el);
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
const INFO_CACHE_TTL = 30 * 60e3; // watchInfo (lyricsId/relatedId) — 30 min
async function trackInfo(videoId) {
  const c = infoCache[videoId];
  if (c && Date.now() - c.at < INFO_CACHE_TTL) return c.v;
  const v = await ytmusic.watchInfo(videoId).catch(() => ({ lyricsId: null }));
  infoCache[videoId] = { at: Date.now(), v };
  // prosty LRU — cache rośnie bez limitu przy długich sesjach
  const keys = Object.keys(infoCache);
  if (keys.length > 200) delete infoCache[keys[0]];
  return v;
}

function isCurrent(item) {
  if (!state.current) return false;
  if (item.videoId) return item.videoId === state.current.videoId;
  return !!(item.localUrl && item.localUrl === state.current.localUrl);
}

async function playQueue(tracks, start) {
  if (!switchReady()) return;
  state.queue = (tracks || []).filter((t) => t.videoId || t.localUrl);
  if (!state.queue.length) return;
  const hasStart = Number.isInteger(start);
  const picked = Math.max(0, Math.min(hasStart ? start : 0, state.queue.length - 1));
  // klik w konkretny wiersz zawsze gra ten wiersz; losujemy tylko start bez wskazania
  state.index = state.shuffle && !hasStart ? Math.floor(Math.random() * state.queue.length) : picked;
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
// blokada tylko przed podwójnym startem; klik użytkownika nie może czekać 5 s
const SWITCH_COOLDOWN_MS = 250;
let loadSeq = 0;
let pendingLoads = 0;
let lastSwitchAt = 0;
let lastErrorRetry = 0;
let noSwitchFx = false;
let loadFailStreak = 0; // kolejne nieudane próby odtwarzania — chroni przed zapętlaniem przy awarii całej kolejki
const switchReady = () => performance.now() - lastSwitchAt >= SWITCH_COOLDOWN_MS;

let switchShownAt = 0;
function showSwitchUI(prev, cur) {
  switchShownAt = performance.now();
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

const isLocalUrl = (u) => /^file:/i.test(String(u || ''));

async function loadCurrent() {
  const item = state.queue[state.index];
  if (!item) return;
  EQManager.ensureReady();
  lastSwitchAt = performance.now();
  pendingLoads++;
  const seq = ++loadSeq;
  const prevItem = state.current;
  if (prevItem !== item) playbackQualityCap = null;
  state.current = item;
  // pokazujemy od razu — strumień z cache/API wraca szybciej niż stary timer 40 ms,
  // a wcześniej clearTimeout w ścieżce sukcesu kasował nakładkę i nigdy się nie pokazywała
  if (!noSwitchFx) showSwitchUI(prevItem, item);
  document.querySelector('.player').classList.add('loading');
  try {
    let url = item.localUrl;
    // URL streamu przetrzymany w localStorage — pomija wolne wywołanie yt-dpła
    // przy szybkim restarcie aplikacji (sprawdzamy parametr expire w linku)
    const maxAbr = item.videoId ? (playbackQualityCap ?? getPlaybackMaxAbr()) : null;
    if (!url && lastStreamUrl?.videoId === item.videoId && (lastStreamUrl.maxAbr ?? null) === maxAbr && streamUrlFresh(lastStreamUrl.url)) {
      url = lastStreamUrl.url;
    }
    if (!url) {
      url = await ytmusic.stream(item.videoId, maxAbr);
      // lokalny plik nie ma "expire" — nie zapamiętujemy go jako linku streamu
      lastStreamUrl = item.videoId && !isLocalUrl(url) ? { videoId: item.videoId, url, maxAbr } : null;
    }
    if (seq !== loadSeq) return;
    const prevEl = audio;
    const nextEl = prevEl === audioA ? audioB : audioA;
    const wasPlaying = !prevEl.paused && !prevEl.ended && !!prevEl.getAttribute('src');
    nextEl.src = url;
    nextEl.muted = prevEl.muted;
    const nextTarget = volLevel * normGainOf(item);
    nextEl.volume = wasPlaying ? 0 : nextTarget;
    if (pendingSeek != null && pendingSeek > 0) {
      const st = pendingSeek;
      nextEl.addEventListener('loadedmetadata', () => { nextEl.currentTime = st; }, { once: true });
    }
    pendingSeek = null;
    await nextEl.play().catch(() => {});
    if (seq !== loadSeq) { nextEl.pause(); return; }
    audio = nextEl;
    loadFailStreak = 0;
    hideSwitchUI(seq);
    if (normEnabled) requestLoudness(item, url);
    // watchdog: element twierdzi, że gra, ale nie leci ani sekunda (np. adres
    // bez ważnego tokenu). Wtedy czyścimy adres i próbujemy jeszcze raz.
    if (item.videoId && !item.localUrl && !isLocalUrl(url)) {
      const startedAt = nextEl.currentTime;
      setTimeout(() => {
        if (seq !== loadSeq || audio !== nextEl) return;
        if (nextEl.paused || nextEl.currentTime > startedAt + 0.5) return;
        if (performance.now() - lastErrorRetry < 15000) return;
        lastErrorRetry = performance.now();
        if (lastStreamUrl?.videoId === item.videoId) lastStreamUrl = null;
        ytmusic.streamInvalidate?.(item.videoId).catch(() => {});
        toast(t('audioError'));
        loadCurrent().catch(() => {});
      }, 7000);
    }
    if (item.videoId) ytmusic.trackPlay?.(item.videoId).catch(() => {});

    $('#title').textContent = item.title || t('untitled');
    $('#artist').textContent = artistOf(item);
    $('#art').src = thumb(item);
    $('#duration').textContent = durOf(item) || '0:00';
    $('#currentTime').textContent = '0:00';
    $('#progressFill').style.width = '0%';
    $('#progressBuffer').style.width = '0%';
    updateLikeBtn();
    setupMarquee($('#title'), item.title || t('untitled'));
    setupMarquee($('#artist'), artistOf(item));
    activeLyric = -1;
    if (!lyricsPanel.classList.contains('hidden')) loadLyricsFor(item);

    if (wasPlaying) {
      fadeTo(prevEl, prevEl.volume, 0, XF_MS, () => prevEl.pause());
      fadeTo(nextEl, 0, nextTarget, XF_MS, () => { nextEl.volume = nextTarget; });
    }
    lastfmOnTrack(item);
    updatePlayIcon();
  } catch (err) {
    xfadeBar.classList.add('hidden');
    document.querySelector('.player').classList.remove('loading');
    toast(err.message || t('couldNotPlay'));
    // auto=true omija cooldown — ostatni przełącz właśnie wystartował
    if (seq === loadSeq) {
      loadFailStreak++;
      if (loadFailStreak < Math.max(1, state.queue.length)) next(true);
      else { audio.pause(); updatePlayIcon(); loadFailStreak = 0; }
    }
    return;
  } finally {
    pendingLoads--;
  }
  document.querySelector('.player').classList.remove('loading');
  markPlayingRows();
  prefetchNext();
}

// nakładka gaśnie nie szybciej niż po XFADE_MIN_SHOW_MS; seq chroni przed
// ukryciem nowszej nakładki przez spóźniony stary load
function hideSwitchUI(seq) {
  if (seq !== undefined && seq !== loadSeq) return;
  const elapsed = switchShownAt ? performance.now() - switchShownAt : XFADE_MIN_SHOW_MS;
  const wait = Math.max(0, XFADE_MIN_SHOW_MS - elapsed);
  setTimeout(() => {
    if (seq !== undefined && seq !== loadSeq) return;
    xfadeBar.classList.add('hidden');
  }, wait);
}

function prefetchNext() {
  if (!state.queue.length) return;
  if (state.current?.localUrl) return; // plik z dysku nie potrzebuje strumienia
  const depth = Math.min(2, state.queue.length - 1);
  for (let k = 1; k <= depth; k++) {
    let ni = state.index + k;
    if (ni >= state.queue.length) {
      if (state.repeat === 'all') ni -= state.queue.length;
      else break;
    }
    const id = state.queue[ni]?.videoId;
    if (id) ytmusic.streamPrefetch(id, getPlaybackMaxAbr()).catch(() => {});
  }
}

async function switchCurrentQuality(maxAbr) {
  const item = state.current;
  if (!item?.videoId || item.localUrl || isLocalUrl(audio.src) || audio.paused) return;
  const load = loadSeq;
  const url = await ytmusic.stream(item.videoId, maxAbr);
  if (load !== loadSeq || state.current !== item || audio.paused) return;
  // Zapamiętaj wybraną jakość dla tego utworu — loadCurrent musi użyć tego
  // samego limitu, inaczej nadpisałby go jakością z navigator.connection
  // i obniżenie przy buforowaniu wracało do najwyższego bitrate'u.
  playbackQualityCap = maxAbr;
  lastStreamUrl = isLocalUrl(url) ? null : { videoId: item.videoId, url, maxAbr };
  pendingSeek = audio.currentTime;
  await loadCurrent();
}

let playbackQualityTimer = null;
let playbackQualityRequest = 0;
const schedulePlaybackQualityUpdate = () => {
  if (!navigator.connection?.addEventListener) return;
  clearTimeout(playbackQualityTimer);
  const request = ++playbackQualityRequest;
  const update = async () => {
    if (request !== playbackQualityRequest) return;
    if (pendingLoads) {
      playbackQualityTimer = setTimeout(update, 500);
      return;
    }
    const item = state.current;
    if (!item?.videoId || item.localUrl || isLocalUrl(audio.src) || audio.paused) return;
    const maxAbr = getPlaybackMaxAbr();
    if (lastStreamUrl?.videoId === item.videoId && (lastStreamUrl?.maxAbr ?? null) === maxAbr) return;
    try {
      await switchCurrentQuality(maxAbr);
    } catch (error) {
      console.warn('[playback-quality]', error?.message || error);
    }
  };
  playbackQualityTimer = setTimeout(update, 1200);
};
navigator.connection?.addEventListener?.('change', () => {
  playbackQualityCap = null;
  schedulePlaybackQualityUpdate();
});

function updatePlayIcon() {
  $('#playBtn').textContent = audio.paused ? '▶' : '❚❚';
  updateMediaSession();
  syncDiscord();
  syncNowPlaying();
  syncMini();
  syncOverlay();
  syncThumbar();
}

/* Discord Rich Presence */
function syncDiscord() {
  if (!window.ytmusic?.discordPresence) return;
  if (window.getSettings?.().discord?.enabled === false) return;
  const cur = state.current;
  if (!cur) { ytmusic.discordPresence({ clear: true }); return; }
  ytmusic.discordPresence({
    title: cur.title || '',
    artist: artistOf(cur),
    thumbnail: thumb(cur),
    videoId: cur.videoId,
    playing: !audio.paused,
    position: isFinite(audio.currentTime) ? audio.currentTime : 0,
    duration: isFinite(audio.duration) ? audio.duration : 0,
  });
}

/* Widget Now Playing dla OBS */
function syncNowPlaying() {
  if (!window.ytmusic?.npUpdate) return;
  const cur = state.current;
  const w = window.getSettings?.().widget || {};
  const opts = {
    cover: w.cover !== false,
    artist: w.artist !== false,
    progress: w.progress !== false,
    time: w.time !== false,
    eq: w.eq !== false,
    accent: w.accent || '#38bdf8',
    scale: w.scale ?? 1,
    theme: w.theme || 'minimal',
    refreshMs: w.refreshMs ?? 250,
  };
  if (!cur) { ytmusic.npUpdate({ clear: true, opts }); return; }
  ytmusic.npUpdate({
    title: cur.title || '',
    artist: artistOf(cur),
    thumbnail: thumb(cur),
    videoId: cur.videoId || '',
    playing: !audio.paused,
    position: isFinite(audio.currentTime) ? audio.currentTime : 0,
    duration: isFinite(audio.duration) ? audio.duration : 0,
    at: Date.now(),
    opts,
  });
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
  // bez JSON.parse każdego wiersza — wiersze z videoId mają data-duration-id
  const curId = state.current?.videoId || '';
  document.querySelectorAll('.row').forEach((el) => {
    const vid = el.dataset.durationId || '';
    el.classList.toggle('playing', !!curId && vid === curId);
  });
}

// niebieski ptaszek na środku okładki po kliknięciu (~2 s, klasa .just-played)
function flashEl(el) {
  if (!el) return;
  el.classList.remove('just-played');
  void el.offsetWidth; // restart animacji przy szybkim kolejnym kliknięciu
  el.classList.add('just-played');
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
  el.addEventListener('ended', (e) => {
    if (e.target !== audio || pendingLoads !== 0) return;
    if (sleepOnTrackEnd()) return;
    next(true);
  });
  el.addEventListener('loadedmetadata', (e) => {
    $('#duration').textContent = fmt(e.target.duration);
    if (e.target === audio) {
      syncDiscord(); syncNowPlaying(); syncMini(); syncOverlay();
      if (lastfmState.track && Number.isFinite(e.target.duration) && e.target.duration > 0) {
        lastfmState.track.duration = Math.round(e.target.duration);
      }
      lastfmSendNowPlaying();
    }
  });
  el.addEventListener('seeked', () => { if (el === audio) { syncDiscord(); syncNowPlaying(); syncMini(); syncOverlay(); } });
  el.addEventListener('waiting', (e) => {
    document.querySelector('.player').classList.add('loading');
    if (e.target !== audio) return;
    clearTimeout(playbackWaitTimer);
    const downgrade = () => {
      if (e.target !== audio || audio.paused) return;
      if (pendingLoads) {
        playbackWaitTimer = setTimeout(downgrade, 500);
        return;
      }
      const currentAbr = lastStreamUrl?.maxAbr ?? getPlaybackMaxAbr() ?? 256;
      const maxAbr = [...PLAYBACK_BITRATE_TIERS].reverse().find((tier) => tier < currentAbr);
      if (maxAbr === undefined) return;
      switchCurrentQuality(maxAbr).catch((error) => {
        console.warn('[playback-quality]', error?.message || error);
      });
    };
    playbackWaitTimer = setTimeout(downgrade, 3500);
  });
  el.addEventListener('playing', (e) => {
    if (e.target === audio) {
      clearTimeout(playbackWaitTimer);
      lastfmSendNowPlaying();
    }
    document.querySelector('.player').classList.remove('loading');
  });
  el.addEventListener('error', (e) => {
    if (e.target !== audio) return;
    document.querySelector('.player').classList.remove('loading');
    const cur = state.current;
    if (!cur?.videoId) return;
    // wygasły/zerwany strumień: jedna ponowna próba z nowym adresem audio
    const now = performance.now();
    if (!cur.localUrl && now - lastErrorRetry > 15000) {
      lastErrorRetry = now;
      if (lastStreamUrl?.videoId === cur.videoId) lastStreamUrl = null;
      // adres z cache mógł być nieużywalny — czyścimy go w procesie głównym,
      // żeby kolejna próba pobrała świeży (albo przez yt-dlp)
      ytmusic.streamInvalidate?.(cur.videoId).catch(() => {});
      loadCurrent().catch(() => {});
      return;
    }
    toast(t('audioError'));
  });
}
wireAudioEvents(audioA);
wireAudioEvents(audioB);

let lastUiTick = 0;
let lastMiniSync = 0;
(function progressLoop(now) {
  lastfmTick(now);
  if (audio.duration) {
    $('#progressFill').style.width = `${(audio.currentTime / audio.duration) * 100}%`;
  }
  if (now - lastUiTick > 250) {
    lastUiTick = now;
    $('#currentTime').textContent = fmt(audio.currentTime);
    const buf = audio.buffered;
    if (buf && buf.length && audio.duration) {
      $('#progressBuffer').style.width = `${Math.min(100, (buf.end(buf.length - 1) / audio.duration) * 100)}%`;
    }
    highlightLyric();
  }
  if (now - lastMiniSync > 500) { lastMiniSync = now; syncMini(); syncOverlay(); }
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
let volLevel = Math.min(1, Math.max(0, (window.getSettings?.().playback?.volume ?? 80) / 100));

/* ---------- Normalizacja głośności (pomiar LUFS w procesie głównym) ---------- */
let normEnabled = !!window.getSettings?.().playback?.normalize;
const normGains = new Map();
const normKeyOf = (item) => (!item ? '' : item.localUrl ? `local:${item.localUrl}` : (item.videoId ? `yt:${item.videoId}` : ''));
const normGainOf = (item) => {
  if (!normEnabled || !item) return 1;
  const g = normGains.get(normKeyOf(item));
  return Number.isFinite(g) ? g : 1;
};
const effectiveVolume = () => Math.min(1, Math.max(0, volLevel * normGainOf(state.current)));
function applyNormalizedVolume(ramp) {
  if (!audio.src) return;
  const target = effectiveVolume();
  if (ramp) fadeTo(audio, audio.volume, target, 350);
  else audio.volume = target;
}
async function requestLoudness(item, url) {
  const key = normKeyOf(item);
  if (!key || normGains.has(key)) return;
  const localUrl = item.localUrl || (isLocalUrl(url) ? url : '');
  const streamUrl = localUrl ? '' : url;
  try {
    const res = await window.ytmusic?.loudness?.({ videoId: item.videoId || '', localUrl, streamUrl });
    if (res && Number.isFinite(res.gain)) {
      normGains.set(key, res.gain);
      if (normEnabled && state.current === item) applyNormalizedVolume(true);
    }
  } catch (_) {}
}

/* ---------- Sleep timer ---------- */
const sleepState = { mode: null, until: 0, tracksLeft: 0 };
let sleepInterval = null;
const sleepRemainingLabel = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
function sleepPaint() {
  const btn = $('#sleepBtn');
  const status = $('#sleepStatus');
  const panel = $('#sleepPanel');
  if (!btn || !status) return;
  btn.classList.toggle('active', !!sleepState.mode || !!panel?.classList.contains('open'));
  if (sleepState.mode === 'minutes') status.textContent = sleepRemainingLabel(sleepState.until - Date.now());
  else if (sleepState.mode === 'tracks') status.textContent = t('sleepTracksLeft', { n: sleepState.tracksLeft });
  else if (sleepState.mode === 'end') status.textContent = t('sleepEnd');
  else status.textContent = '';
  panel?.querySelectorAll('[data-sleep]').forEach((b) => {
    const opt = b.dataset.sleep;
    const on = (opt === 'end' && sleepState.mode === 'end')
      || (opt.startsWith('tracks:') && sleepState.mode === 'tracks' && Number(opt.slice(7)) === sleepState.tracksLeft);
    b.classList.toggle('active', !!on);
  });
}
function sleepClear() {
  if (sleepInterval) { clearInterval(sleepInterval); sleepInterval = null; }
  sleepState.mode = null;
  sleepState.until = 0;
  sleepState.tracksLeft = 0;
  sleepPaint();
}
function sleepStop() {
  sleepClear();
  audio.pause();
  toast(t('sleepStops'));
}
// wołane przy końcu utworu; zwraca true, gdy timer przerwał odtwarzanie
function sleepOnTrackEnd() {
  if (sleepState.mode === 'end') { sleepStop(); return true; }
  if (sleepState.mode === 'tracks') {
    sleepState.tracksLeft -= 1;
    if (sleepState.tracksLeft <= 0) { sleepStop(); return true; }
    sleepPaint();
  }
  return false;
}
function sleepSet(option) {
  sleepClear();
  if (!option || option === 'off') return;
  if (option === 'end') {
    sleepState.mode = 'end';
    toast(t('sleepSetEnd'));
  } else if (option.startsWith('tracks:')) {
    sleepState.mode = 'tracks';
    sleepState.tracksLeft = Math.max(1, Number(option.slice(7)) || 1);
    toast(t('sleepSetTracks', { n: sleepState.tracksLeft }));
  } else {
    const min = Number(option);
    if (!(min > 0)) return;
    sleepState.mode = 'minutes';
    sleepState.until = Date.now() + min * 60000;
    sleepInterval = setInterval(() => {
      if (Date.now() >= sleepState.until) sleepStop();
      else sleepPaint();
    }, 500);
    toast(t('sleepSetMinutes', { n: min }));
  }
  sleepPaint();
}
const sleepClosePanel = () => {
  const panel = $('#sleepPanel');
  if (!panel) return;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  $('#sleepBtn')?.setAttribute('aria-expanded', 'false');
  sleepPaint();
};
(function wireSleepTimer() {
  const btn = $('#sleepBtn');
  const panel = $('#sleepPanel');
  if (!btn || !panel) return;
  btn.onclick = () => {
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    panel.setAttribute('aria-hidden', String(!open));
    btn.setAttribute('aria-expanded', String(open));
    sleepPaint();
  };
  panel.querySelectorAll('[data-sleep]').forEach((optBtn) => {
    optBtn.onclick = () => {
      const opt = optBtn.dataset.sleep;
      if (sleepState.mode === 'minutes' && opt === String(Math.round((sleepState.until - Date.now()) / 60000))) sleepClear();
      else sleepSet(opt);
      sleepClosePanel();
    };
  });
  $('#sleepOff').onclick = () => { sleepClear(); sleepClosePanel(); };
  document.addEventListener('click', (event) => {
    if (!panel.classList.contains('open')) return;
    if (event.target.closest('#sleepPanel') || event.target.closest('#sleepBtn')) return;
    sleepClosePanel();
  });
  sleepPaint();
})();

function syncVolumeUI() {
  $('#volume').value = Math.round(volLevel * 100);
  $('#volume').style.setProperty('--val', `${$('#volume').value}%`);
  $('#muteBtn').classList.toggle('muted', audio.muted);
}
$('#volume').oninput = (e) => {
  volLevel = e.target.value / 100;
  audio.volume = effectiveVolume();
  e.target.style.setProperty('--val', `${e.target.value}%`);
  if (audio.muted && volLevel > 0) audio.muted = false;
  syncVolumeUI();
};
syncVolumeUI();
$('#muteBtn').onclick = () => {
  audio.muted = !audio.muted;
  syncVolumeUI();
};
audioA.volume = effectiveVolume();

/* ---------- Mini player ---------- */
function miniOpts() {
  const m = window.getSettings?.().mini || {};
  return {
    alwaysOnTop: m.alwaysOnTop !== false,
    opacity: Number.isFinite(m.opacity) ? m.opacity : 100,
    accent: m.accent || '#38bdf8',
    art: m.art !== false,
    progress: m.progress !== false,
  };
}

let lastMiniKey = '';
function syncMini() {
  if (!window.ytmusic?.mini) return;
  const cur = state.current;
  // pętla odtwarzania woła to 2x/s — wysyłamy IPC tylko gdy stan naprawdę się zmienił
  const key = cur ? `${cur.videoId || cur.localUrl}|${audio.paused}|${Math.round((audio.currentTime || 0) * 2)}` : 'none';
  if (key === lastMiniKey) return;
  lastMiniKey = key;
  const opts = miniOpts();
  if (!cur) { ytmusic.mini.update({ clear: true, opts }); return; }
  ytmusic.mini.update({
    opts,
    title: cur.title || '',
    artist: artistOf(cur),
    art: thumb(cur),
    playing: !audio.paused,
    position: isFinite(audio.currentTime) ? audio.currentTime : 0,
    duration: isFinite(audio.duration) ? audio.duration : 0,
  });
}

/* ---------- przyciski na podglądzie okna na pasku zadań (Windows) ---------- */
let lastThumbarKey = '';
function syncThumbar() {
  if (!window.ytmusic?.win?.updateThumbar) return;
  const hasTrack = !!state.current;
  const playing = hasTrack && !audio.paused;
  const labels = {
    prev: t('thumbPrev'),
    play: t('thumbPlay'),
    pause: t('thumbPause'),
    next: t('thumbNext'),
    quit: t('thumbQuit'),
  };
  const key = `${hasTrack}|${playing}|${window.LANG}|${labels.prev}|${labels.play}|${labels.pause}|${labels.next}|${labels.quit}`;
  if (key === lastThumbarKey) return;
  lastThumbarKey = key;
  ytmusic.win.updateThumbar({ hasTrack, playing, labels });
}

if (window.ytmusic?.win?.onThumbarCommand) {
  ytmusic.win.onThumbarCommand((cmd) => {
    if (cmd === 'playpause') {
      if (!audio.src) return;
      if (audio.paused) audio.play(); else audio.pause();
    } else if (cmd === 'next') next(false);
    else if (cmd === 'prev') prev();
  });
}
/* ---------- Nakładka w grach (Windows) ---------- */
function overlayOpts() {
  const o = window.getSettings?.().overlay || {};
  return {
    enabled: !!o.enabled,
    opacity: Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 90,
    position: o.position || 'top-right',
    theme: window.getSettings?.().appearance?.overlayTheme || '',
    hideFromCapture: o.hideFromCapture !== false,
  };
}

let lastOverlayKey = '';
function syncOverlay(force = false) {
  if (!window.ytmusic?.overlay?.update) return;
  const cur = state.current;
  const opts = overlayOpts();
  // stan wysyłamy tylko gdy naprawdę się zmienił (pętla odtwarzania woła 2x/s)
  const key = cur
    ? `${cur.videoId || cur.localUrl}|${audio.paused}|${Math.round((audio.currentTime || 0) * 2)}|${opts.enabled}|${opts.opacity}|${opts.position}|${opts.theme}|${opts.hideFromCapture}`
    : `none|${opts.enabled}|${opts.opacity}|${opts.position}|${opts.theme}|${opts.hideFromCapture}`;
  if (!force && key === lastOverlayKey) return;
  lastOverlayKey = key;
  if (!cur) { ytmusic.overlay.update({ clear: true, opts }); return; }
  ytmusic.overlay.update({
    opts,
    title: cur.title || '',
    artist: artistOf(cur),
    art: thumb(cur),
    playing: !audio.paused,
    position: isFinite(audio.currentTime) ? audio.currentTime : 0,
    duration: isFinite(audio.duration) ? audio.duration : 0,
  });
}

// czytelny zapis skrótu: "Ctrl + Alt + O"
function formatShortcut(accel) {
  return String(accel || '').split('+').map((p) => p.trim()).filter(Boolean).map((p) => {
    const k = p.toLowerCase();
    if (k === 'commandorcontrol' || k === 'cmdorctrl' || k === 'control' || k === 'ctrl' || k === 'command' || k === 'cmd') return (k === 'command' || k === 'cmd') ? 'Cmd' : 'Ctrl';
    if (k === 'alt' || k === 'option') return 'Alt';
    if (k === 'shift') return 'Shift';
    if (k === 'super' || k === 'meta' || k === 'win') return 'Win';
    return p.length === 1 ? p.toUpperCase() : p;
  }).join(' + ');
}

// zdarzenie klawiatury -> akcelerator Electrona (Control+Alt+O)
function eventToAccelerator(e) {
  const code = e.code || '';
  const map = {
    Space: 'Space', Tab: 'Tab', Enter: 'Return', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
    Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Equal: '=', Minus: '-', Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
    Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`',
  };
  let key = '';
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (map[code]) key = map[code];
  if (!key) {
    const k = e.key || '';
    if (/^[a-z0-9]$/i.test(k)) key = k.toUpperCase();
    else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(k)) key = k.toUpperCase();
  }
  if (!key) return null;
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  if (!mods.length && !/^F\d+$/.test(key)) return null; // wymagamy modyfikatora (poza klawiszami F)
  return [...mods, key].join('+');
}

function applyOverlayShortcut(accel) {
  if (!window.ytmusic?.overlay?.setShortcut) return Promise.resolve(null);
  return Promise.resolve(ytmusic.overlay.setShortcut(accel)).catch(() => null);
}

// podglad nakladki na zywo podczas przesuwania suwaka krycia (nawet gdy bluetube ma fokus)
let overlayPreviewActive = false;
function setOverlayPreview(on) {
  const next = !!on;
  if (next === overlayPreviewActive) return;
  overlayPreviewActive = next;
  try { window.ytmusic?.overlay?.setPreview?.(next); } catch (_) {}
}
window.addEventListener('pointerup', () => setOverlayPreview(false));
window.addEventListener('pointercancel', () => setOverlayPreview(false));

if (window.ytmusic?.overlay) {
  syncOverlay(true);
  applyOverlayShortcut(window.getSettings?.().overlay?.shortcut || 'CommandOrControl+Alt+O');
}

if (miniBtn) {
  miniBtn.onclick = () => ytmusic.mini?.toggle();
  syncMini(); // wyślij zapisane opcje mini playera od razu po starcie
  ytmusic.mini?.isOpen?.().then((open) => miniBtn.classList.toggle('active', !!open)).catch(() => {});
  ytmusic.mini?.onOpenState?.((open) => miniBtn.classList.toggle('active', !!open));
  ytmusic.mini?.onCommand?.((cmd) => {
    if (cmd === 'playpause') { if (audio.paused) audio.play(); else audio.pause(); }
    else if (cmd === 'next') btNext();
    else if (cmd === 'prev') btPrev();
    else if (cmd.startsWith('seek:')) {
      const ratio = Number(cmd.slice(5));
      if (isFinite(ratio) && audio.duration) {
        audio.currentTime = Math.min(audio.duration, Math.max(0, ratio) * audio.duration);
      }
    }
  });
}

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
    if (ni >= state.queue.length) {
      if (state.repeat === 'all') ni = 0;
      else { audio.pause(); updatePlayIcon(); return; }
    }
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

/* podpowiedź z czasem pod kursorem na pasku postępu — cyfry przesuwają się jak licznik */
const progressTip = $('#progressTip');
let tipCells = [];
let tipText = '';
function buildTip(text) {
  progressTip.textContent = '';
  tipCells = [];
  tipText = text;
  for (const ch of text) {
    const cell = document.createElement('span');
    cell.className = 'pt-c' + (ch === ':' ? ' pt-colon' : '');
    const v = document.createElement('span');
    v.className = 'pt-v';
    v.textContent = ch;
    cell.appendChild(v);
    progressTip.appendChild(cell);
    tipCells.push({ cell, v, ch });
  }
}
function setTipText(text) {
  if (text === tipText) return;
  if (!tipText || text.length !== tipText.length) { buildTip(text); return; }
  for (let i = 0; i < text.length; i++) {
    const c = tipCells[i];
    if (c.ch === text[i]) continue;
    const up = !/[0-9]/.test(c.ch) || !/[0-9]/.test(text[i]) ? true : text[i] > c.ch;
    const oldV = c.v;
    oldV.classList.add(up ? 'pt-out-up' : 'pt-out-down');
    const newV = document.createElement('span');
    newV.className = 'pt-v ' + (up ? 'pt-in-up' : 'pt-in-down');
    newV.textContent = text[i];
    c.cell.appendChild(newV);
    c.v = newV;
    c.ch = text[i];
    setTimeout(() => oldV.remove(), 240);
  }
  tipText = text;
}
$('#progressBar').addEventListener('mousemove', (e) => {
  const dur = audio.duration;
  if (!isFinite(dur) || dur <= 0) { progressTip.classList.remove('show'); return; }
  const rect = $('#progressBar').getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const sec = Math.min(dur, ratio * dur);
  setTipText(fmt(sec));
  progressTip.style.left = `${ratio * 100}%`;
  progressTip.classList.add('show');
});
$('#progressBar').addEventListener('mouseleave', () => progressTip.classList.remove('show'));

/* nazwa w titlebarze zamienia się w numer wersji po najechaniu */
(() => {
  const tbTitle = document.querySelector('.tb-title');
  if (!tbTitle) return;
  const label = tbTitle.textContent.trim();
  let ver = '';
  let hovering = false;
  let releaseTimer = 0;

  const plainWrap = (animated) => {
    const s = document.createElement('span');
    s.className = 'tb-swap' + (animated ? ' tb-abs tb-in' : '');
    s.textContent = label;
    return s;
  };
  const verWrap = () => {
    const wrap = document.createElement('span');
    wrap.className = 'tb-swap tb-abs';
    [...`v${ver}`].forEach((ch, i) => {
      const cell = document.createElement('span');
      cell.className = 'pt-c' + (ch === '.' ? ' pt-colon' : '');
      const v = document.createElement('span');
      v.className = 'pt-v';
      v.textContent = ch;
      v.style.animation = `ptInUp .22s cubic-bezier(.22,1,.36,1) ${i * 28}ms both`;
      cell.appendChild(v);
      wrap.appendChild(cell);
    });
    return wrap;
  };
  const swapTo = (next) => {
    const old = tbTitle.querySelector('.tb-swap:not(.tb-out)');
    if (old) {
      old.classList.remove('tb-in');
      old.classList.add('tb-out');
      setTimeout(() => old.remove(), 220);
    }
    tbTitle.appendChild(next);
    setTimeout(() => {
      if (next.isConnected && !next.classList.contains('tb-out')) next.classList.remove('tb-abs');
    }, 220);
  };

  tbTitle.textContent = '';
  tbTitle.appendChild(plainWrap(false));

  window.ytmusic?.version?.().then((v) => { ver = String(v || ''); if (hovering && ver) swapTo(verWrap()); }).catch(() => {});

  tbTitle.addEventListener('mouseenter', () => {
    hovering = true;
    clearTimeout(releaseTimer);
    if (!tbTitle.style.width) tbTitle.style.width = `${tbTitle.offsetWidth}px`;
    if (ver) swapTo(verWrap());
  });
  tbTitle.addEventListener('mouseleave', () => {
    hovering = false;
    swapTo(plainWrap(true));
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => { if (!hovering) tbTitle.style.width = ''; }, 320);
  });
})();

/* queue panel */
let dragIndex = -1;
let justDragged = false;

/* multiselect — zaznaczone elementy to referencje obiektów z state.queue,
   więc przeżywają reorder/usunięcia i kolejne renderQueue() */
const qSel = new Set();
let qSelMode = false;

const selectedQueueItems = () => state.queue.filter((t) => qSel.has(t) && t.videoId);
// UI zaznaczania pokazujemy gdy tryb ☑ jest włączony ALBO coś jest zaznaczone (np. po Ctrl+klik)
const qSelActive = () => qSelMode || qSel.size > 0;

function updateQSelBar() {
  $('#queueSelCount').textContent = t('qsCount', { n: qSel.size });
  const has = qSel.size > 0;
  $('#qsPlaylist').disabled = !has;
  $('#qsDownload').disabled = !has;
  $('#qsRemove').disabled = !has;
}

function syncQSelUI() {
  const active = qSelActive();
  $('#queueSelect').classList.toggle('active', active);
  $('#queueSelect').title = t(qSelMode ? 'done' : 'queueSelect');
  $('#queueSelBar').classList.toggle('hidden', !active);
  updateQSelBar();
}

function setQSelMode(on) {
  qSelMode = !!on;
  if (!qSelMode) qSel.clear();
  syncQSelUI();
  renderQueue();
}

function toggleQSel(item) {
  if (qSel.has(item)) qSel.delete(item); else qSel.add(item);
  if (!qSelMode) {
    // pierwszy ctrl+klik włącza tryb — dopiero wtedy potrzebne są checkboxy
    qSelMode = true;
    syncQSelUI();
    renderQueue();
    return;
  }
  syncQSelUI();
  const idx = state.queue.indexOf(item);
  const row = idx >= 0 ? queueList.querySelector(`.queue-item[data-i="${idx}"]`) : null;
  row?.classList.toggle('selected', qSel.has(item));
}

function renderQueue() {
  if (!state.queue.length) {
    queueList.innerHTML = `<div class="empty" style="padding:30px">${safe(t('queueEmpty'))}</div>`;
    return;
  }
  const selUi = qSelActive();
  queueList.innerHTML = state.queue.map((item, i) => `
    <div class="queue-item ${i === state.index ? 'current' : ''} ${selUi ? 'sel-mode' : ''} ${qSel.has(item) ? 'selected' : ''}" data-i="${i}" ${item.videoId ? `data-duration-id="${safe(item.videoId)}"` : ''}>
      ${selUi ? '<span class="q-check">✓</span>' : ''}
      <span class="thumb"><img src="${safe(thumb(item))}" alt="" /></span>
      <div class="q-main">
        <div class="q-title">${safe(item.title)}</div>
        <div class="q-artist">${safe(artistOf(item))}</div>
      </div>
      <span class="q-duration">${safe(durOf(item))}</span>
      <button class="q-remove" data-i="${i}" title="${safe(t('remove'))}">✕</button>
    </div>
  `).join('');
  const clearDropMarks = () => queueList.querySelectorAll('.drop-before,.drop-after')
    .forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  queueList.querySelectorAll('.queue-item').forEach((el) => {
    el.draggable = !selUi;
    el.ondragstart = (e) => {
      if (selUi) { e.preventDefault(); return; }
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
      const curItem = state.current;
      const [moved] = state.queue.splice(dragIndex, 1);
      let to = state.queue.indexOf(targetItem);
      if (to < 0) to = state.queue.length;
      else if (after) to += 1;
      state.queue.splice(to, 0, moved);
      // track po referencji obiektu — działa też dla utworów bez videoId (np. pobrane pliki)
      const ni = curItem ? state.queue.indexOf(curItem) : -1;
      if (ni >= 0) state.index = ni;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      renderQueue();
      markPlayingRows();
    };
    el.onclick = (e) => {
      if (justDragged) return;
      if (e.target.classList.contains('q-remove')) return;
      const idx = Number(el.dataset.i);
      if (selUi || e.ctrlKey || e.metaKey) {
        toggleQSel(state.queue[idx]);
        return;
      }
      flashEl(el);
      playIndex(idx);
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
  observeTrackDurations(queueList);
}

$('#queueToggle').onclick = () => { queuePanel.classList.toggle('hidden'); fitSkinPanels(); };
$('#queueSelect').onclick = () => setQSelMode(!qSelMode);
$('#qsDone').onclick = () => setQSelMode(false);
$('#qsPlaylist').onclick = () => {
  const items = selectedQueueItems();
  if (items.length) openPlaylistPicker(items);
};
$('#qsDownload').onclick = async () => {
  const items = selectedQueueItems();
  if (!items.length || items.length !== qSel.size) toast(t('qsNoVideo'));
  for (let i = 0; i < items.length; i++) {
    toast(`${t('downloading')} ${i + 1}/${items.length}`);
    await downloadTrack(items[i], false);
  }
};
$('#qsRemove').onclick = () => {
  const curItem = state.queue[state.index];
  const curIdx = state.queue.indexOf(curItem);
  const curRemoved = curItem && qSel.has(curItem);
  state.queue = state.queue.filter((t) => !qSel.has(t));
  qSel.clear();
  // aktualny utwór usunięty z kolejki -> index wskazuje na to, co wskoczyło na jego miejsce
  state.index = curRemoved ? Math.min(Math.max(0, curIdx), state.queue.length - 1) : state.queue.indexOf(curItem);
  renderQueue();
  markPlayingRows();
  updateQSelBar();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && qSelActive()) setQSelMode(false);
});
$('#clearQueue').onclick = () => {
  if (qSelMode) setQSelMode(false);
  state.queue = []; state.index = -1; state.current = null; renderQueue(); updateMediaSession(); syncDiscord(); syncNowPlaying(); syncOverlay(); syncThumbar();
};

/* like/dislike — real rating via YouTube Music (LIKE / DISLIKE / INDIFFERENT) */
function updateLikeBtn() {
  $('#likeBtn').classList.toggle('active', !!state.current?.liked);
  $('#dislikeBtn').classList.toggle('active', !!state.current?.disliked);
}
const rateTrack = async (item, rating) => {
  const v = item?.videoId;
  if (!v) { toast(t('pickTrack')); return; }
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  try {
    await ytmusic.rateSong(v, rating);
    cacheRemove('liked');
    const liked = rating === 'LIKE';
    const disliked = rating === 'DISLIKE';
    item.liked = liked;
    item.disliked = disliked;
    state.queue.forEach((track) => {
      if (track.videoId === v) {
        track.liked = liked;
        track.disliked = disliked;
      }
    });
    content.querySelectorAll('[data-item]').forEach((el) => {
      try {
        const track = JSON.parse(decodeURIComponent(el.dataset.item));
        if (track.videoId === v) {
          track.liked = liked;
          track.disliked = disliked;
          el.dataset.item = encodeURIComponent(JSON.stringify(track));
        }
      } catch (_) {}
    });
    if (state.current?.videoId === v) {
      state.current.liked = liked;
      state.current.disliked = disliked;
      updateLikeBtn();
    }
    toast(rating === 'LIKE' ? t('addedToLiked') : rating === 'DISLIKE' ? t('dislikedTrack') : t('ratingCleared'));
  } catch (err) {
    toast(err.message || t('error'));
  }
};
const rateCurrent = (rating) => rateTrack(state.current, rating);
$('#likeBtn').onclick = () => rateCurrent(state.current?.liked ? 'INDIFFERENT' : 'LIKE');
$('#dislikeBtn').onclick = () => rateCurrent(state.current?.disliked ? 'INDIFFERENT' : 'DISLIKE');
$('#trackMenuBtn').onclick = (e) => {
  if (!state.current?.videoId) { toast(t('pickTrack')); return; }
  openTrackMenu(state.current, undefined, undefined, e.currentTarget, null, false);
};

/* ---------- Track context menu: share / playlist / download ---------- */

let ctxMenu = null;
function closeCtxMenu() {
  ctxMenu?.remove();
  ctxMenu = null;
}

function openTrackMenu(item, x, y, anchor, plCtx = null, includeRatings = true) {
  if (!item?.videoId) return;
  closeCtxMenu();
  ctxMenu = document.createElement('div');
  ctxMenu.className = 'ctx-menu';

  const head = document.createElement('div');
  head.className = 'ctx-head';
  const art = document.createElement('img');
  art.className = 'ctx-head-art';
  const artUrl = thumb(item);
  art.style.display = artUrl ? '' : 'none';
  art.src = artUrl;
  art.alt = '';
  const copy = document.createElement('div');
  copy.className = 'ctx-head-copy';
  const title = document.createElement('div');
  title.className = 'ctx-head-title';
  title.textContent = item.title || t('track');
  const artist = document.createElement('div');
  artist.className = 'ctx-head-artist';
  artist.textContent = artistOf(item);
  copy.append(title, artist);
  head.append(art, copy);
  ctxMenu.append(head);

  const divider = () => {
    const el = document.createElement('div');
    el.className = 'ctx-divider';
    return el;
  };

  const mk = (icon, key, fn) => {
    const b = document.createElement('button');
    b.className = 'ctx-item';
    b.type = 'button';
    b.innerHTML = `<span class="ctx-ic">${icon}</span><span>${safe(t(key))}</span>`;
    b.onclick = () => { closeCtxMenu(); fn(); };
    return b;
  };

  if (includeRatings) {
    ctxMenu.append(
      mk('↑', 'like', () => rateTrack(item, item.liked ? 'INDIFFERENT' : 'LIKE')),
      mk('↓', 'dislike', () => rateTrack(item, item.disliked ? 'INDIFFERENT' : 'DISLIKE')),
      divider(),
      mk('▶', 'playNext', () => playNext(item)),
      mk('＋', 'addToQueue', () => addToQueue(item)),
      divider(),
    );
  }
  ctxMenu.append(
    mk('↗', 'share', () => shareTrack(item)),
    mk('◉', 'playRadio', () => playRadio(item)),
    mk('≡', 'addToPlaylist', () => openPlaylistPicker(item)),
    mk('⤓', 'download', () => downloadTrack(item, false)),
    mk('⇩', 'exportMp3', () => downloadTrack(item, true)),
  );
  // kontekst playlisty — tylko własne playlisty z setVideoId da się edytować
  if (plCtx?.playlistId && item.setVideoId) {
    ctxMenu.append(divider());
    ctxMenu.append(mk('−', 'removeFromPlaylist', () => removeFromPlaylist(plCtx.playlistId, item)));
  }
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
  if (ctxMenu && !e.target.closest('.ctx-menu') && !e.target.closest('.row-more') && !e.target.closest('#trackMenuBtn')) closeCtxMenu();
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

/* Radio — kolejka generowana przez YouTube Music na bazie utworu */
async function playRadio(item) {
  if (!item?.videoId) return;
  try {
    const r = await ytmusic.radio(item.videoId);
    const tracks = (r?.tracks || []).filter((t) => t.videoId && t.videoId !== item.videoId);
    if (!tracks.length) throw new Error(t('noData'));
    playQueue([item, ...tracks], 0);
  } catch (err) {
    toast(err.message || t('error'));
  }
}

async function downloadTrack(item, exportMode) {
  try {
    toast(`${t('downloading')} ${item.title || ''}`.trim());
    // okładka tylko przy pobieraniu do folderu — wybieramy największą dostępną miniaturkę
    const coverUrl = (item.thumbnails || [])
      .map((t) => (typeof t === 'string' ? { url: t } : t))
      .sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || thumb(item);
    const r = await ytmusic.download({
      videoId: item.videoId,
      title: item.title,
      artist: artistOf(item),
      album: typeof albumOf === 'function' ? albumOf(item) : '',
      exportMode,
      thumbnail: exportMode ? null : coverUrl,
    });
    if (r?.canceled) return;
    toast(t('downloadDone'));
  } catch (err) {
    toast(err.message || t('downloadFailed'));
  }
}

ytmusic.onDlProgress?.(({ pct }) => {
  if (pct < 100) toast(`${t('downloading')} ${Math.floor(pct)}%`);
});

// auto-update — modal z postępem pobierania + status w pasku tytułu
(() => {
  const modal = $('#updateModal');
  const tbTitle = document.querySelector('.tb-title');
  if (!modal || !ytmusic.update?.onEvent) return;
  const titleEl = $('#updateModalTitle');
  const textEl = $('#updateModalText');
  const fill = $('#updateProgFill');
  const actionBtn = $('#updateAction');
  const notesEl = $('#updateModalNotes');
  let phase = 'available';
  let version = '';
  let notes = '';
  let percent = 0;
  // proces główny wysyła już czysty tekst; to druga zapora na wypadek HTML
  const plainNotes = (raw) => {
    let s = raw;
    if (typeof s === 'string' && (s.trim().startsWith('[') || s.trim().startsWith('{'))) {
      try { s = JSON.parse(s); } catch (_) { /* zwykły tekst */ }
    }
    if (Array.isArray(s)) s = s.map((n) => (typeof n === 'string' ? n : n?.note || '')).filter(Boolean).join('\n');
    return String(s || '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\s*li[^>]*>/gi, '\n• ')
      .replace(/<\s*(br|\/p|\/div|\/h[1-6]|\/tr|\/ul|\/ol)\s*\/?>/gi, '\n')
      .replace(/<\s*\/?[a-z][^>]*>/gi, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const hide = () => {
    modal.classList.add('hidden');
    if (tbTitle) tbTitle.textContent = 'bluetube music';
  };
  const render = () => {
    notesEl.textContent = notes ? `${t('updateWhatsNew')}\n${notes}` : '';
    notesEl.classList.toggle('hidden', !notes);
    if (phase === 'available') {
      titleEl.textContent = t('updateAvailableTitle');
      textEl.textContent = t('updateAvailableText', { v: version });
      fill.style.width = '0%';
      actionBtn.textContent = t('updateDownloadBtn');
      actionBtn.disabled = false;
    } else if (phase === 'downloading') {
      titleEl.textContent = t('updateAvailableTitle');
      textEl.textContent = `${t('updateDownloadingText', { v: version })} ${percent}%`;
      actionBtn.textContent = t('updateDownloadBtn');
      actionBtn.disabled = true;
    } else {
      titleEl.textContent = t('updateDownloadedTitle');
      textEl.textContent = t('updateDownloadedText', { v: version });
      fill.style.width = '100%';
      actionBtn.textContent = t('updateInstallBtn');
      actionBtn.disabled = false;
    }
  };
  const show = () => { modal.classList.remove('hidden'); render(); };
  actionBtn.onclick = async () => {
    if (phase === 'downloaded') { await ytmusic.update.install?.(); return; }
    // natychmiastowy feedback — nie czekamy na pierwszy progress event
    phase = 'downloading'; percent = 0;
    if (tbTitle) tbTitle.textContent = t('updateDownloading', { pct: 0 });
    show();
    const ok = await ytmusic.update.download?.();
    if (!ok) {
      phase = 'available'; percent = 0;
      actionBtn.disabled = false;
      show();
      toast(t('error'));
    }
  };
  $('#updateLater').onclick = hide;
  modal.querySelector('.modal-backdrop').onclick = hide;
  ytmusic.update.onEvent((s) => {
    if (s.status === 'available') {
      phase = 'available'; version = s.version || ''; notes = s.notes || ''; percent = 0; show();
    } else if (s.status === 'downloading') {
      phase = 'downloading'; percent = s.percent || 0;
      if (tbTitle) tbTitle.textContent = t('updateDownloading', { pct: percent });
      if (!modal.classList.contains('hidden')) { fill.style.width = `${percent}%`; render(); }
    } else if (s.status === 'downloaded') {
      phase = 'downloaded'; version = s.version || version;
      if (tbTitle) tbTitle.textContent = t('updateReady');
      show();
    } else if (s.status === 'idle') {
      hide();
    }
  });
})();

// modhub — pasek postępu pobierania paczki + oznaczenie "zainstalowano"
const modHubDlCards = new Map(); // url -> { btn, prog, fill, card }
ytmusic.onModDlProgress?.(({ url, pct }) => {
  const c = modHubDlCards.get(url);
  if (!c) return;
  if (pct >= 100) {
    if (c.fill) c.fill.style.width = '100%';
    return;
  }
  c.prog?.classList.add('on');
  if (c.fill) c.fill.style.width = `${pct}%`;
  if (c.btn) c.btn.textContent = `${Math.floor(pct)}%`;
});

/* ---------- Add to playlist ---------- */

const playlistModal = $('#playlistModal');
const playlistList = $('#playlistList');
let playlistVideoIds = [];

const closePlaylistModal = () => playlistModal.classList.add('hidden');
$('#playlistCancel').onclick = closePlaylistModal;
$('#playlistModal .modal-backdrop').onclick = closePlaylistModal;

// item = pojedynczy utwór albo tablica utworów (multiselect z kolejki)
async function openPlaylistPicker(item) {
  if (!state.loggedIn) { toast(t('loginToLike')); return; }
  const arr = Array.isArray(item) ? item : [item];
  playlistVideoIds = arr.map((i) => i?.videoId).filter(Boolean);
  if (!playlistVideoIds.length) return;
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
          await ytmusic.addToPlaylist(b.dataset.id, playlistVideoIds);
          dropPlaylistDetail(b.dataset.id);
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
  if (!name || !playlistVideoIds.length) return;
  try {
    const id = await ytmusic.createPlaylist(name);
    if (id) await ytmusic.addToPlaylist(id, playlistVideoIds);
    dropPlaylistDetail(id);
    toast(t('addedToPlaylist'));
    closePlaylistModal();
  } catch (err) {
    toast(err.message || t('error'));
  }
};

/* ---------- Motywy kolejki i playera (mody CSS: mods/qthemes, mods/pthemes) ---------- */
const SKIN_MODS = [
  { kind: 'qtheme', setting: 'queueTheme', styleId: 'mod-qtheme-css' },
  { kind: 'ptheme', setting: 'playerTheme', styleId: 'mod-ptheme-css' },
];
async function refreshSkinMods() {
  const a = window.getSettings?.().appearance || {};
  let mods = null;
  for (const { kind, setting, styleId } of SKIN_MODS) {
    const want = a[setting];
    let css = '';
    if (want) {
      try {
        mods ||= (await ytmusic.mods?.list?.()) || [];
        const m = mods.find((x) => x.kind === kind && x.id === want);
        if (m) css = (await ytmusic.mods.read(m.path)) || '';
      } catch (_) {}
    }
    let el = document.getElementById(styleId);
    if (!css) { el?.remove(); continue; }
    if (!el) { el = document.createElement('style'); el.id = styleId; document.head.appendChild(el); }
    el.textContent = css;
  }
  fitSkinPanels();
}

// auto-dopasowanie do motywu: kolejka — jeśli motyw poszerza zawartość ponad
// szerokość panelu (np. queue-list 320px w panelu 300px), panel sam rośnie;
// player — jeśli treść jest wyższa niż ustawiona wysokość, przechodzi na auto.
function fitSkinPanels() {
  const panel = queuePanel;
  const player = document.querySelector('.player');
  panel.style.width = '';
  if (player) player.style.height = '';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    try {
      if (!panel.classList.contains('hidden')) {
        const need = Math.max(
          panel.querySelector('.queue-head')?.offsetWidth || 0,
          panel.querySelector('.queue-list')?.offsetWidth || 0,
        );
        if (need > panel.clientWidth + 2) panel.style.width = `${need + 2}px`;
      }
      if (player && player.scrollHeight - player.clientHeight > 2) player.style.height = 'auto';
    } catch (_) {}
  }));
}

/* ---------- Edycja playlisty (własne playlisty na koncie) ---------- */

const editPlaylistModal = $('#editPlaylistModal');
let editingPlaylistId = null;
let epDeleteArmed = false;

const closeEditPlaylistModal = () => {
  editPlaylistModal.classList.add('hidden');
  epDeleteArmed = false;
  $('#epDelete').textContent = t('deletePlaylist');
};

function openEditPlaylist(p, playlistId) {
  editingPlaylistId = playlistId;
  epDeleteArmed = false;
  $('#epDelete').textContent = t('deletePlaylist');
  $('#epTitle').value = p.title || '';
  $('#epDesc').value = p.description || '';
  $('#epPrivacy').value = ['PUBLIC', 'PRIVATE', 'UNLISTED'].includes(p.privacy) ? p.privacy : 'PRIVATE';
  editPlaylistModal.classList.remove('hidden');
}

$('#epCancel').onclick = closeEditPlaylistModal;
$('#editPlaylistModal .modal-backdrop').onclick = closeEditPlaylistModal;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !editPlaylistModal.classList.contains('hidden')) closeEditPlaylistModal();
});
enhanceSelect($('#epPrivacy'));

$('#epSave').onclick = async () => {
  if (!editingPlaylistId) return;
  const patch = {
    title: $('#epTitle').value,
    description: $('#epDesc').value,
    privacyStatus: $('#epPrivacy').value,
  };
  try {
    await ytmusic.editPlaylist(editingPlaylistId, patch);
    toast(t('playlistSaved'));
    closeEditPlaylistModal();
    cacheRemove('playlists');
    openItem({ playlistId: editingPlaylistId, type: 'playlist' });
  } catch (err) {
    toast(err.message || t('error'));
  }
};

// usunięcie jest nieodwracalne — podwójne kliknięcie w przycisk (arm)
$('#epDelete').onclick = async () => {
  if (!editingPlaylistId) return;
  if (!epDeleteArmed) {
    epDeleteArmed = true;
    $('#epDelete').textContent = t('deletePlaylistConfirm');
    return;
  }
  try {
    await ytmusic.deletePlaylist(editingPlaylistId);
    toast(t('playlistDeleted'));
    closeEditPlaylistModal();
    cacheClearAll();
    view('playlists');
  } catch (err) {
    toast(err.message || t('error'));
    closeEditPlaylistModal();
  }
};

const dropPlaylistDetail = (playlistId) => {
  const id = String(playlistId || '');
  if (!id) return;
  detailCache.delete(`pl:${id}`);
  detailCache.delete(`pl:${id.replace(/^VL/, '')}`);
  detailCache.delete(`pl:VL${id.replace(/^VL/, '')}`);
};

async function removeFromPlaylist(playlistId, item) {
  try {
    await ytmusic.playlistRemove(playlistId, [item]);
    dropPlaylistDetail(playlistId);
    toast(t('removedFromPlaylist'));
    openItem({ playlistId, type: 'playlist' });
  } catch (err) {
    dropPlaylistDetail(playlistId);
    toast(err.message || t('error'));
  }
}

/* ---------- Lyrics ---------- */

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
let lastStreamUrl = null;

// googlevideo URL-e mają parametr expire (unix seconds) — używamy tylko gdy
// link jest jeszcze ważny (z zapasem 30 s); bez expire traktujemy jako nieważny
const streamUrlFresh = (url) => {
  try {
    const exp = Number(new URL(url).searchParams.get('expire'));
    return Number.isFinite(exp) && exp * 1000 > Date.now() + 30000;
  } catch (_) {
    return false;
  }
};

const persistState = () => {
  try {
    if (!state.current) { localStorage.removeItem(STORE_KEY); return; }
    localStorage.setItem(STORE_KEY, JSON.stringify({
      queue: state.queue.map((t) => ({
        videoId: t.videoId, title: t.title, artist: artistOf(t), album: typeof albumOf === 'function' ? albumOf(t) : '',
        artistId: t.artistId || t.channelId || '', type: t.type || '',
        thumbnail: thumb(t), duration: durOf(t), liked: !!t.liked, disliked: !!t.disliked, localUrl: t.localUrl,
      })),
      index: state.index,
      time: audio.currentTime || 0,
      streamUrl: lastStreamUrl,
    }));
  } catch (_) {}
};
setInterval(persistState, 15000);
window.addEventListener('beforeunload', persistState);

async function restoreLast() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    const q = (saved.queue || []).filter((t) => t?.videoId || t?.localUrl);
    if (!q.length) return false;
    state.queue = q;
    state.index = Math.min(Math.max(0, saved.index || 0), q.length - 1);
    pendingSeek = saved.time > 0 ? saved.time : null;
    lastStreamUrl = saved.streamUrl || null;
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
    volLevel = Math.min(1, volLevel + 0.05);
    audio.volume = effectiveVolume();
    syncVolumeUI();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    volLevel = Math.max(0, volLevel - 0.05);
    audio.volume = effectiveVolume();
    syncVolumeUI();
  } else if (e.key === 'n' || e.key === 'N') {
    next(false);
  } else if (e.key === 'p' || e.key === 'P') {
    prev();
  }
});

/* search */
let searchTimer;
// Błąd pokazuje renderSearch; spóźniony wynik starszej frazy jest ignorowany przez searchSeq.
const runSearch = async (q) => {
  navPush({ kind: 'search', q });
  setView('search');
  try { await renderSearch(q); } catch (_) {}
};
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) return;
  searchTimer = setTimeout(() => runSearch(q), 450);
});
$('#searchInput').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) return;
  runSearch(q);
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
  $('#loginBtn').disabled = false;
  state.loggedIn = !!account;
  state.userName = account ? name : '';
  // setAccount może dojechać po kliknięciu „Zaloguj" (fetch konta z opóźnieniem)
  // — nie może zgasić stanu „Logowanie…"
  if (loginWaiting) {
    $('#accountName').textContent = '…';
    $('#accountBox')?.classList.add('loading');
    $('#accountStatus').textContent = t('loggingIn');
    $('#loginBtn').textContent = t('loggingIn');
    $('#loginBtn').disabled = true;
  }
};

const logoutModal = $('#logoutModal');
const openLogoutModal = () => logoutModal.classList.remove('hidden');
const closeLogoutModal = () => logoutModal.classList.add('hidden');

const showLoginWaiting = () => {
  loginWaiting = true;
  $('#accountName').textContent = '…';
  $('#accountBox')?.classList.add('loading');
  $('#accountStatus').textContent = t('loggingIn');
  $('#loginBtn').textContent = t('loggingIn');
  $('#loginBtn').disabled = true;
};

$('#loginBtn').onclick = async () => {
  if (state.loggedIn) {
    openLogoutModal();
  } else {
    showLoginWaiting();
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

/* widget editor modal — podgląd na żywo przez lokalny serwer SSE */
const widgetModal = $('#widgetModal');
const widgetFrame = $('#widgetFrame');
let widgetEditorBound = false;

const widgetSave = (patch) => {
  window.saveSettings({ widget: patch });
  syncNowPlaying();
};

// rekomendowany rozmiar źródła w OBS — bazowo 400×100, skaluje się razem z ustawieniem „Rozmiar"
const updateObsSizeHint = () => {
  const scale = Number($('#wScale')?.value || 100) / 100;
  $('#wObsSize').textContent = t('setWidgetObsSize', { w: Math.round(400 * scale), h: Math.round(100 * scale) });
};

// motywy widgetu: wbudowany tylko Minimalny — reszta (glass/neon/liquid/...)
// to mody wtheme (*.css z mods/ i paczek mod-packs/wtheme-*.zip)
const WIDGET_BUILTIN_THEMES = [
  ['minimal', 'themeMinimal'],
];
async function fillWidgetThemes() {
  const sel = $('#wTheme');
  if (!sel) return;
  let mods = [];
  try { mods = ((await ytmusic.mods?.list?.()) || []).filter((m) => m.kind === 'wtheme'); } catch (_) {}
  const cur = window.getSettings().widget.theme || 'minimal';
  sel.innerHTML = [
    ...WIDGET_BUILTIN_THEMES.map(([id, key]) => ({ id, name: t(key) })),
    ...mods.map((m) => ({ id: m.id, name: m.name || m.id })),
  ].map((o) => `<option value="${safe(o.id)}" ${o.id === cur ? 'selected' : ''}>${safe(o.name)}</option>`).join('');
  sel._cselRebuild?.();
}

async function openWidgetEditor() {
  await fillWidgetThemes();
  const w = window.getSettings().widget;
  $('#wCover').checked = w.cover !== false;
  $('#wArtist').checked = w.artist !== false;
  $('#wProgress').checked = w.progress !== false;
  $('#wTime').checked = w.time !== false;
  $('#wEq').checked = w.eq !== false;
  $('#wTheme').value = w.theme || 'minimal';
  $('#wTheme')._cselSync?.();
  enhanceSelect($('#wTheme'));
  $('#wAccent').value = w.accent || '#38bdf8';
  const pct = Math.round((w.scale ?? 1) * 100);
  $('#wScale').value = pct;
  $('#wScaleVal').textContent = `${pct}%`;
  updateObsSizeHint();
  widgetModal.classList.remove('hidden');
  ytmusic.npEnsure?.().then((url) => {
    if (url && widgetFrame.src !== url) widgetFrame.src = url;
  }).catch(() => {});
}

function bindWidgetEditor() {
  if (widgetEditorBound) return;
  widgetEditorBound = true;
  const close = () => {
    widgetModal.classList.add('hidden');
    // serwer potrzebny tylko do podglądu — jeśli widget jest wyłączony, wyłączamy go po zamknięciu
    if (!window.getSettings().widget.enabled) ytmusic.npSetEnabled?.(false).catch(() => {});
  };
  $('#widgetClose').onclick = close;
  widgetModal.querySelector('.modal-backdrop').onclick = close;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !widgetModal.classList.contains('hidden')) close();
  });
  $('#wCover').onchange = (e) => widgetSave({ cover: e.target.checked });
  $('#wArtist').onchange = (e) => widgetSave({ artist: e.target.checked });
  $('#wProgress').onchange = (e) => widgetSave({ progress: e.target.checked });
  $('#wTime').onchange = (e) => widgetSave({ time: e.target.checked });
  $('#wEq').onchange = (e) => widgetSave({ eq: e.target.checked });
  $('#wTheme').onchange = (e) => widgetSave({ theme: e.target.value });
  $('#wAccent').oninput = (e) => widgetSave({ accent: e.target.value });
  $('#wScale').oninput = (e) => {
    const pct = Number(e.target.value);
    $('#wScaleVal').textContent = `${pct}%`;
    updateObsSizeHint();
    widgetSave({ scale: pct / 100 });
  };
}
bindWidgetEditor();

ytmusic.onAccountReady?.((account) => {
  const wasWaiting = loginWaiting;
  loginWaiting = false;
  if (!account) { setAccount(null); return; }
  // cache i powrót na Home tylko po świeżym logowaniu; ciche odświeżenie
  // konta w tle nie może kasować cache zakładek ani przeskakiwać widoku.
  if (wasWaiting) { cacheClearAll(); view('home'); }
  setAccount(account);
});

// okno logowania Google — pokazujemy „Logowanie…" zamiast Gość/Zaloguj,
// a po zamknięciu bez sukcesu wracamy do stanu gościa
let loginWaiting = false;
ytmusic.onLoginState?.((s) => {
  if (s.state === 'waiting') {
    showLoginWaiting();
  } else if (s.state === 'idle' && loginWaiting) {
    loginWaiting = false;
    setAccount(null);
  }
});

/* titlebar */
$('#tbBack').onclick = () => navGo(-1);
$('#tbFwd').onclick = () => navGo(1);
$('#tbMin').onclick = () => ytmusic.win?.minimize();
$('#tbClose').onclick = () => ytmusic.win?.close();
$('#tbQuit').onclick = () => ytmusic.win?.quit();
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

/* ---------- oszczędzanie pamięci, gdy okno jest schowane do traya ---------- */
// Cache w pamięci czyścimy od razu (localStorage zostaje). Po 30 s bez
// odtwarzania zwalniamy też drzewo DOM zakładki i nieaktywny bufor audio;
// po powrocie z traya treść jest odtwarzana z pamięci podręcznej.
let trayTimer = 0;
let contentDropped = false;
const releaseAudioBuffer = (el) => {
  if (!el || el === audio) return;
  try { el.pause(); el.removeAttribute('src'); el.load(); } catch (_) {}
};
const dropContentForTray = () => {
  if (contentDropped) return;
  contentDropped = true;
  content.innerHTML = '';
  for (const key of Object.keys(infoCache)) delete infoCache[key];
  detailCache.clear();
  releaseAudioBuffer(audioA);
  releaseAudioBuffer(audioB);
  try { window.__fxReleaseHidden?.(); } catch (_) {}
  try { window.gc?.(); } catch (_) {}
};
async function restoreContentFromTray() {
  if (!contentDropped) return;
  contentDropped = false;
  if (!navHist.list.length) { await view('home'); return; }
  navRestoring = true;
  try {
    const e = navHist.list[navHist.idx];
    if (e.kind === 'view') await view(e.name);
    else if (e.kind === 'search') { setView('search'); await renderSearch(e.q); }
    else await openItem(e.item);
  } catch (_) {}
  navRestoring = false;
  navSyncBtns();
}
window.ytmusic?.win?.onVisibility?.((visible) => {
  clearTimeout(trayTimer);
  if (visible) { restoreContentFromTray(); return; }
  cacheTrimMemory();
  try { window.gc?.(); } catch (_) {}
  trayTimer = setTimeout(() => { if (audio.paused) dropContentForTray(); }, 30000);
});

/* init */
// paczka językowa wybrana w Ustawieniach -> pobierz plik moda do localStorage
// (i18n czyta stamtąd przy starcie); zmiana treści = jeden reload
async function ensureLangPack() {
  const code = window.getSettings?.().lang;
  if (!code || ['auto', 'pl', 'en'].includes(code)) return;
  try {
    const mods = (await ytmusic.mods?.list?.()) || [];
    const pack = mods.find((m) => m.kind === 'lang' && m.id === code);
    if (!pack) { window.saveSettings({ lang: 'auto' }); return; }
    const raw = await ytmusic.mods.read(pack.path);
    if (!raw) return;
    if (localStorage.getItem(`bluetube:lang:${code}`) !== raw) {
      localStorage.setItem(`bluetube:lang:${code}`, raw);
      location.reload();
    }
  } catch (_) {}
}

(async () => {
  // nowy/usunięty mod -> przeładuj rejestry fx.js na żywo, bez reloadu okna
  ytmusic.mods?.onChanged?.(() => {
    window.__fxReloadMods?.();
    refreshSkinMods();
    refreshTheme();
    if (activeView === 'settings') renderSettings();
    ensureLangPack();
  });
  refreshSkinMods();
  refreshTheme();
  refreshLastfmStatus();
  refreshLbStatus();
  await ensureLangPack();
  const accountBox = $('#accountBox');
  accountBox?.classList.add('loading');
  $('#accountStatus').textContent = t('loadingAccount');
  // konto i wznowienie odtwarzania lecą równolegle — restore nie czeka na account
  const accountP = ytmusic.account();
  const restored = await restoreLast();
  setAccount(await accountP);
  if (!restored) view('home');
  // Pobierz dane najczęściej używanych zakładek podczas bezczynności.
  // Pierwsze przejście będzie więc natychmiastowe, bez blokowania startu.
  setTimeout(() => {
    const warmups = [
      ['home', VIEW_TTL.home, () => ytmusic.home()],
      ['playlists', VIEW_TTL.playlists, () => ytmusic.playlists()],
      ['liked', VIEW_TTL.liked, () => ytmusic.liked()],
      ['history', VIEW_TTL.history, () => ytmusic.history()],
    ];
    (async () => {
      for (let i = 0; i < warmups.length; i++) {
        if (i) await new Promise((resolve) => setTimeout(resolve, 350));
        const [key, ttl, fetcher] = warmups[i];
        try { await loadTabData(key, ttl, fetcher, null); } catch (_) {}
      }
    })();
  }, 1200);
  if (window.getSettings?.().widget?.enabled) {
    ytmusic.npSetEnabled?.(true).then(() => syncNowPlaying()).catch(() => {});
  }
})();
