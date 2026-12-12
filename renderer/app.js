/* global ytmusic */

const $ = (sel) => document.querySelector(sel);
const content = $('#content');
const audioA = $('#audio');
const audioB = document.createElement('audio');
audioB.preload = 'auto';
window.__audioEls = [audioA, audioB];
let audio = audioA;
const TRACK_DURATION_KEY = 'bluetube:track-durations';
const trackDurations = new Map();
try {
  const storedDurations = JSON.parse(localStorage.getItem(TRACK_DURATION_KEY) || '[]');
  if (Array.isArray(storedDurations)) storedDurations.forEach(([id, seconds]) => {
    if (typeof id === 'string' && Number.isFinite(seconds) && seconds > 0) trackDurations.set(id, seconds);
  });
} catch (_) {}
const durationRequests = new Set();
const durationQueue = [];
let activeDurationRequests = 0;
const durationObservers = new WeakMap();
const hasMediaSession = 'mediaSession' in navigator;
let lastPosSync = 0;
const XF_MS = 1600;
const queuePanel = $('#queuePanel');
const queueList = $('#queueList');
const miniBtn = $('#miniBtn');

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

const safe = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const thumb = (item) => item.thumbnail || item.thumbnails?.[0]?.url || '';
const artistOf = (item) => item.artists?.[0]?.name || item.artist || item.author || '';
// nazwa artysty jako klikalny link do profilu (jak w YT Music)
const artistLink = (item) => {
  const name = artistOf(item);
  if (!name) return '';
  const id = item.artistId || item.channelId || '';
  return id
    ? `<span class="artist-link" data-artist="${safe(id)}">${safe(name)}<svg class="artist-go" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M14 3v10l3.2-1.69l.22-.03c.29 0 .55.12.74.32l.74.77l-4.9 4.2c-.26.27-.61.43-1 .43H6.5c-.77 0-1.5-.7-1.5-1.5v-4.36c0-.61.35-1.14.85-1.34l4.94-2.2L12 7.47V3a1 1 0 0 1 1-1a1 1 0 0 1 1 1M5 19h8v3H5z"/></svg></span>`
    : safe(name);
};
const durOf = (item) => {
  const cached = item?.videoId && trackDurations.get(item.videoId);
  const raw = cached || item?.length || item?.duration || item?.duration_seconds || item?.durationSeconds || '';
  const value = typeof raw === 'object' ? raw?.seconds ?? raw?.totalSeconds : raw;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) {
    const seconds = Math.floor(Number(value));
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${minutes}:${String(remainder).padStart(2, '0')}`;
  }
  if (typeof value !== 'string') return '';
  const parts = value.trim().split(':');
  if ((parts.length !== 2 && parts.length !== 3) || parts.some((part) => !/^\d+$/.test(part))) return value;
  const numbers = parts.map(Number);
  if (numbers.at(-1) >= 60 || (numbers.length === 3 && numbers[1] >= 60)) return value;
  return numbers.length === 3
    ? `${numbers[0]}:${String(numbers[1]).padStart(2, '0')}:${String(numbers[2]).padStart(2, '0')}`
    : `${numbers[0]}:${String(numbers[1]).padStart(2, '0')}`;
};
const itemData = (item) => encodeURIComponent(JSON.stringify(item));

function updateTrackDuration(videoId, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  trackDurations.delete(videoId);
  trackDurations.set(videoId, seconds);
  while (trackDurations.size > 500) trackDurations.delete(trackDurations.keys().next().value);
  try { localStorage.setItem(TRACK_DURATION_KEY, JSON.stringify([...trackDurations])); } catch (_) {}
  const formatted = durOf({ videoId });
  document.querySelectorAll('[data-duration-id]').forEach((el) => {
    if (el.dataset.durationId !== videoId) return;
    const label = el.querySelector('.row-dur, .q-duration');
    if (label) label.textContent = formatted;
  });
}

function pumpDurationQueue() {
  while (activeDurationRequests < 3 && durationQueue.length) {
    const videoId = durationQueue.shift();
    activeDurationRequests++;
    Promise.resolve().then(() => {
      if (typeof window.ytmusic?.trackDuration !== 'function') throw new Error('Brak obsługi pobierania czasu utworu.');
      return window.ytmusic.trackDuration(videoId);
    })
      .then((seconds) => updateTrackDuration(videoId, Number(seconds)))
      .catch((err) => console.warn(`Nie udało się pobrać czasu utworu ${videoId}:`, err))
      .finally(() => {
        activeDurationRequests--;
        durationRequests.delete(videoId);
        pumpDurationQueue();
      });
  }
}

function observeTrackDurations(root) {
  if (!root) return;
  const observerRoot = root === content || content.contains(root) ? content : root;
  durationObservers.get(observerRoot)?.disconnect();
  const targets = observerRoot.querySelectorAll('[data-duration-id]');
  if (!targets.length) return;
  if (!('IntersectionObserver' in window)) {
    targets.forEach((el) => requestTrackDuration(el.dataset.durationId));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      requestTrackDuration(entry.target.dataset.durationId);
    });
  }, { root: observerRoot, rootMargin: '120px' });
  durationObservers.set(observerRoot, observer);
  targets.forEach((el) => {
    if (!trackDurations.has(el.dataset.durationId)) observer.observe(el);
    else {
      const label = el.querySelector('.row-dur, .q-duration');
      if (label) label.textContent = durOf({ videoId: el.dataset.durationId });
    }
  });
}

function requestTrackDuration(videoId) {
  if (!videoId || trackDurations.has(videoId) || durationRequests.has(videoId)) return;
  durationRequests.add(videoId);
  durationQueue.push(videoId);
  pumpDurationQueue();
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
const CACHE_PREFIX = 'bluetube:cache:';
const VIEW_TTL = { home: 10 * 60e3, playlists: 10 * 60e3, liked: 3 * 60e3, history: 3 * 60e3, search: 5 * 60e3 };
const cacheMemory = new Map();
const tabLoads = new Map();
let cacheGeneration = 0;
const cacheRead = (key) => {
  if (cacheMemory.has(key)) return cacheMemory.get(key);
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const c = JSON.parse(raw);
    cacheMemory.set(key, c);
    return c;
  } catch (_) { return null; }
};
const cacheWrite = (key, v) => {
  const c = { t: Date.now(), v };
  cacheMemory.set(key, c);
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(c)); } catch (_) {}
};
const cacheFresh = (key, ttl) => {
  const c = cacheRead(key);
  return c && Date.now() - c.t < ttl ? c.v : null;
};
const cacheClearAll = () => {
  cacheGeneration++;
  cacheMemory.clear();
  tabLoads.clear();
  try { Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch (_) {}
};

// Jeden odświeżany zestaw danych na zakładkę. Świeży cache jest zwracany
// natychmiast; nieświeży jest najpierw malowany, a potem cicho odświeżany.
function loadTabData(key, ttl, fetcher, painter) {
  const fresh = cacheFresh(key, ttl);
  if (fresh) {
    painter?.(fresh);
    return Promise.resolve(fresh);
  }

  const stale = cacheRead(key)?.v;
  if (stale) painter?.(stale);
  if (tabLoads.has(key)) return tabLoads.get(key);

  const generation = cacheGeneration;
  const load = (async () => {
    try {
      const value = await fetcher();
      if (generation === cacheGeneration) {
        cacheWrite(key, value);
        painter?.(value);
      }
      return value;
    } catch (err) {
      if (stale) return stale;
      throw err;
    } finally {
      if (tabLoads.get(key) === load) tabLoads.delete(key);
    }
  })();
  tabLoads.set(key, load);
  return load;
}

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

function setView(name) {
  activeView = name;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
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
  navPush({ kind: 'view', name });
  setView(name);
  if (name !== 'search') {
    const cached = cacheRead(name)?.v;
    if (!cached) content.innerHTML = `<div class="skeleton">${safe(t('loading'))}</div>`;
  } else {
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
      <button class="btn btn-ghost" id="importPlaylistBtn">⇧ ${safe(t('importPlaylist'))}</button>
    </div>
    ${items.length ? `<div class="card-grid">${items.map(cardHtml).join('')}</div>` : `<div class="empty">${safe(t('noPlaylists'))}</div>`}
  `;
  bindItems();
  $('#importPlaylistBtn').onclick = importPlaylistFlow;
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
    artist: '',
    thumbnail: dlThumb(f),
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
  const s = window.getSettings();
  const widgetRefreshMs = Math.min(1000, Math.max(100, Number(s.widget.refreshMs) || 250));
  const vizDynamics = Math.min(1000, Math.max(0, Number(s.appearance.vizDynamics) || 0));
  let dcfg = { enabled: s.discord.enabled, clientId: '', connected: false };
  try {
    const c = await ytmusic.discordGetConfig?.();
    if (c) dcfg = { ...dcfg, ...c };
  } catch (_) {}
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
    ? mods.map((m) => `<div class="set-row set-mod-row"><span>${safe(modLabel(m))}</span><span class="set-val">${safe(t({ anim: 'modsAnimKind', viz: 'modsVizKind', btheme: 'modsBthemeKind', wtheme: 'modsWthemeKind', qtheme: 'modsQthemeKind', ptheme: 'modsPthemeKind', theme: 'modsThemeKind', lang: 'modsLangKind' }[m.kind] || 'modsThemeKind'))}</span>${m.priority === 1 ? `<button class="btn btn-ghost btn-sm set-mod-del" data-path="${safe(m.path)}">${safe(t('modsRemove'))}</button>` : `<span class="set-note">${safe(t('modsBuiltin'))}</span>`}</div>`).join('')
    : `<p class="set-desc">${safe(t('modsEmpty'))}</p>`;
  content.innerHTML = `
    <div class="hero"><div><h1>${safe(t('nav_settings'))}</h1></div></div>
    <div class="settings">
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
        <input id="setDiscordId" class="set-input" type="text" autocomplete="off" spellcheck="false" placeholder="1528401512886440241" value="${safe(dcfg.clientId)}" />
        <div class="set-row set-actions">
          <button id="setDiscordSave" class="btn btn-primary btn-sm">${safe(t('setDiscordSave'))}</button>
          <span id="setDiscordStatus" class="set-status ${dcfg.connected ? 'ok' : ''}">${safe(dcfg.connected ? t('setDiscordConnected') : dcfg.clientId ? t('setDiscordOff') : t('setDiscordNeedId'))}</span>
        </div>
      </section>
      <section class="set-card">
        <h3>${safe(t('setPlayback'))}</h3>
        <div class="set-row"><label for="setVolume">${safe(t('setDefaultVolume'))}</label><span id="setVolVal" class="set-val">${s.playback.volume}%</span></div>
        <input id="setVolume" class="set-range" type="range" min="0" max="100" value="${s.playback.volume}" />
      </section>
      <section class="set-card">
        <h3>${safe(t('setAppearance'))}</h3>
        <label class="set-check"><input type="checkbox" id="setBg" ${s.appearance.bg ? 'checked' : ''} /> ${safe(t('setAnimatedBg'))}</label>
        <div class="set-row" id="setBgStyleRow" style="display:${s.appearance.bg ? 'flex' : 'none'}"><label for="setBgStyle">${safe(t('setBgStyle'))}</label>
          <select id="setBgStyle" class="set-input">
            ${modOptions(styleList, s.appearance.bgStyle)}
          </select>
        </div>
        <div class="set-row" id="setBgThemeRow" style="display:${s.appearance.bg ? 'flex' : 'none'}"><label for="setBgTheme">${safe(t('setBgTheme'))}</label>
          <select id="setBgTheme" class="set-input">
            ${modOptions(bthemeList, s.appearance.btheme)}
          </select>
        </div>
        <label class="set-check"><input type="checkbox" id="setViz" ${s.appearance.viz ? 'checked' : ''} /> ${safe(t('setVisualizer'))}</label>
        <div class="set-row" id="setVizStyleRow" style="display:${s.appearance.viz ? 'flex' : 'none'}"><label for="setVizStyle">${safe(t('setVizStyle'))}</label>
          <select id="setVizStyle" class="set-input">
            ${modOptions(vizStyleList, s.appearance.vizStyle)}
          </select>
        </div>
        <div id="setVizSensWrap" style="display:${s.appearance.viz ? 'block' : 'none'}">
          <div class="set-row"><label for="setVizSens">${safe(t('setVizSensitivity'))}</label><span id="setVizSensVal" class="set-val">${s.appearance.vizSensitivity ?? 100}%</span></div>
          <input id="setVizSens" class="set-range" type="range" min="50" max="200" step="5" value="${s.appearance.vizSensitivity ?? 100}" />
          <div class="set-row"><label for="setVizDynamics">${safe(t('setVizDynamics'))}</label><span id="setVizDynamicsVal" class="set-val">${vizDynamics}%</span></div>
          <input id="setVizDynamics" class="set-range" type="range" min="0" max="1000" step="10" value="${vizDynamics}" />
          <p class="set-desc">${safe(t('setVizDynamicsHint'))}</p>
        </div>
        <label class="set-check" id="setCracksRow" style="display:${s.appearance.viz ? 'flex' : 'none'}"><input type="checkbox" id="setCracks" ${s.appearance.cracks ? 'checked' : ''} /> ${safe(t('setCracks'))}</label>
        <div class="set-row"><label for="setQueueTheme">${safe(t('setQueueTheme'))}</label>
          <select id="setQueueTheme" class="set-input">
            <option value="">${safe(t('themeDefault'))}</option>
            ${qthemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.queueTheme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
            ${s.appearance.queueTheme && !qthemeMods.some((o) => o.id === s.appearance.queueTheme) ? `<option value="${safe(s.appearance.queueTheme)}" selected>${safe(s.appearance.queueTheme)}</option>` : ''}
          </select>
        </div>
        <div class="set-row"><label for="setPlayerTheme">${safe(t('setPlayerTheme'))}</label>
          <select id="setPlayerTheme" class="set-input">
            <option value="">${safe(t('themeDefault'))}</option>
            ${pthemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.playerTheme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
            ${s.appearance.playerTheme && !pthemeMods.some((o) => o.id === s.appearance.playerTheme) ? `<option value="${safe(s.appearance.playerTheme)}" selected>${safe(s.appearance.playerTheme)}</option>` : ''}
          </select>
        </div>
        <div class="set-row"><label for="setTheme">${safe(t('setUiTheme'))}</label>
          <select id="setTheme" class="set-input">
            <option value="">${safe(t('themeDefault'))}</option>
            ${colorThemeMods.map((o) => `<option value="${safe(o.id)}" ${o.id === (s.appearance.theme || '') ? 'selected' : ''}>${safe(o.name || o.id)}</option>`).join('')}
            ${s.appearance.theme && !colorThemeMods.some((o) => o.id === s.appearance.theme) ? `<option value="${safe(s.appearance.theme)}" selected>${safe(s.appearance.theme)}</option>` : ''}
          </select>
        </div>
        <div class="set-row set-actions" style="margin-top:14px">
          <button id="setModsImport" class="btn btn-primary btn-sm">${safe(t('modsImport'))}</button>
          <button id="setModsHub" class="btn btn-ghost btn-sm">${safe(t('modsBrowse'))}</button>
          <button id="setModsFolder" class="btn btn-ghost btn-sm">${safe(t('modsOpenFolder'))}</button>
        </div>
        <div class="set-mod-list">${modRows}</div>
        <p class="set-desc set-note">${safe(t('setReload'))} ${safe(t('modsReload'))}</p>
      </section>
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
    </div>`;

  $('#setLang').onchange = (e) => {
    window.saveSettings({ lang: e.target.value });
    location.reload();
  };

  $('#setDiscordSave').onclick = async () => {
    const enabled = $('#setDiscordOn').checked;
    const clientId = $('#setDiscordId').value.trim();
    try {
      const cfg = await ytmusic.discordSetConfig({ enabled, clientId });
      window.saveSettings({ discord: { enabled: cfg.enabled } });
      $('#setDiscordStatus').textContent = cfg.connected ? t('setDiscordConnected') : cfg.clientId ? t('setDiscordOff') : t('setDiscordNeedId');
      $('#setDiscordStatus').classList.toggle('ok', !!cfg.connected);
      if (cfg.enabled) syncDiscord();
      else ytmusic.discordPresence({ clear: true });
      toast(t('setDiscordSaved'));
    } catch (err) {
      toast(err.message || t('error'));
    }
  };

  $('#setVolume').oninput = (e) => {
    const v = Number(e.target.value);
    $('#setVolVal').textContent = `${v}%`;
    window.saveSettings({ playback: { volume: v } });
    volLevel = v / 100;
    audio.volume = volLevel;
    audio.muted = false;
    syncVolumeUI();
  };

  const reloadOnChange = (id, key) => {
    $(id).onchange = (e) => {
      window.saveSettings({ appearance: { [key]: e.target.checked } });
      location.reload();
    };
  };
  // bg i styl tła przełączają się na żywo (fx.js polluje settings) — bez reloadu
  $('#setBg').onchange = (e) => {
    window.saveSettings({ appearance: { bg: e.target.checked } });
    $('#setBgStyleRow').style.display = e.target.checked ? 'flex' : 'none';
    $('#setBgThemeRow').style.display = e.target.checked ? 'flex' : 'none';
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
  reloadOnChange('#setViz', 'viz');
  reloadOnChange('#setCracks', 'cracks');
  // motywy kolejki i playera — CSS modów wstrzykiwany na żywo, bez reloadu
  $('#setQueueTheme').onchange = (e) => {
    window.saveSettings({ appearance: { queueTheme: e.target.value } });
    refreshSkinMods();
  };
  $('#setPlayerTheme').onchange = (e) => {
    window.saveSettings({ appearance: { playerTheme: e.target.value } });
    refreshSkinMods();
  };
  $('#setTheme').onchange = (e) => {
    window.saveSettings({ appearance: { theme: e.target.value } });
    refreshTheme();
  };
  enhanceSelect($('#setQueueTheme'));
  enhanceSelect($('#setPlayerTheme'));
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
      if (r.ok) toast(`${t('modsImported')}: ${r.bthemes + r.themes + r.anims + (r.vizs || 0) + (r.wthemes || 0) + (r.qthemes || 0) + (r.pthemes || 0)}`);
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
    const kindLabel = (k) => t({ theme: 'modsThemeKind', btheme: 'modsBthemeKind', anim: 'modsAnimKind', viz: 'modsVizKind', wtheme: 'modsWthemeKind', qtheme: 'modsQthemeKind', ptheme: 'modsPthemeKind', lang: 'modsLangKind' }[k] || 'modsThemeKind');
    const cb = Date.now();
    const shotUrl = (u) => `${u}${u.includes('?') ? '&' : '?'}v=${cb}`;
    modHubDlCards.clear();
    modHubList.innerHTML = `<div class="modhub-grid">${r.mods.map((m, i) => {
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
            const n = (res.bthemes || 0) + (res.themes || 0) + res.anims + (res.vizs || 0) + (res.wthemes || 0) + (res.qthemes || 0) + (res.pthemes || 0) + (res.langs || 0);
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

async function renderSearch(query, filter = '') {
  const key = `search:${query.toLowerCase()}:${filter}`;
  return loadTabData(key, VIEW_TTL.search, () => ytmusic.search(query, filter ? { filter, limit: 50 } : { limit: 40 }), (results) => {
    if (activeView === 'search') paintSearch(query, results, filter);
  });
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
      const next = await ytmusic.upNext(item.videoId);
      const queue = next.tracks?.length ? next.tracks : [item];
      if (next.lyricsId || next.relatedId) {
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
let loadFailStreak = 0; // kolejne nieudane próby odtwarzania — chroni przed zapętlaniem przy awarii całej kolejki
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
  eqEnsureReady();
  lastSwitchAt = performance.now();
  pendingLoads++;
  const seq = ++loadSeq;
  const prevItem = state.current;
  state.current = item;
  const switchTimer = noSwitchFx ? null : setTimeout(() => { if (seq === loadSeq) showSwitchUI(prevItem, item); }, 40);
  document.querySelector('.player').classList.add('loading');
  try {
    let url = item.localUrl;
    // URL streamu przetrzymany w localStorage — pomija wolne wywołanie yt-dpła
    // przy szybkim restarcie aplikacji (sprawdzamy parametr expire w linku)
    if (!url && lastStreamUrl?.videoId === item.videoId && streamUrlFresh(lastStreamUrl.url)) {
      url = lastStreamUrl.url;
    }
    if (!url) {
      url = await ytmusic.stream(item.videoId);
      lastStreamUrl = item.videoId ? { videoId: item.videoId, url } : null;
    }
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
    loadFailStreak = 0;
    xfadeBar.classList.add('hidden');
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
      fadeTo(nextEl, 0, volLevel, XF_MS, () => { nextEl.volume = volLevel; });
    }
    updatePlayIcon();
  } catch (err) {
    clearTimeout(switchTimer);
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
  syncDiscord();
  syncNowPlaying();
  syncMini();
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
  document.querySelectorAll('.row').forEach((el) => {
    try {
      const item = JSON.parse(decodeURIComponent(el.dataset.item));
      el.classList.toggle('playing', isCurrent(item));
    } catch (_) {}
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
  el.addEventListener('ended', (e) => { if (e.target === audio && pendingLoads === 0) next(true); });
  el.addEventListener('loadedmetadata', (e) => {
    $('#duration').textContent = fmt(e.target.duration);
    if (e.target === audio) { syncDiscord(); syncNowPlaying(); syncMini(); }
  });
  el.addEventListener('seeked', () => { if (el === audio) { syncDiscord(); syncNowPlaying(); syncMini(); } });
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
let lastMiniSync = 0;
(function progressLoop(now) {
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
  if (now - lastMiniSync > 500) { lastMiniSync = now; syncMini(); }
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
function syncVolumeUI() {
  $('#volume').value = Math.round(volLevel * 100);
  $('#volume').style.setProperty('--val', `${$('#volume').value}%`);
  $('#muteBtn').classList.toggle('muted', audio.muted);
}
$('#volume').oninput = (e) => {
  volLevel = e.target.value / 100;
  audio.volume = volLevel;
  e.target.style.setProperty('--val', `${e.target.value}%`);
  if (audio.muted && volLevel > 0) audio.muted = false;
  syncVolumeUI();
};
syncVolumeUI();
$('#muteBtn').onclick = () => {
  audio.muted = !audio.muted;
  syncVolumeUI();
};
audioA.volume = volLevel;

/* Equalizer */
const EQ_FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 14000];
const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0],
  bass: [7, 6, 4, 2, 0, 0, 0, 0],
  rock: [5, 3, -2, -3, 1, 4, 5, 4],
  vocal: [-2, -1, 0, 3, 5, 4, 2, 0],
  electronic: [5, 4, 1, -1, 2, 4, 6, 5],
  jazz: [4, 2, 1, 2, -1, 1, 3, 4],
};
let eqContext = null;
let eqEnabled = window.getSettings?.().playback?.eqEnabled === true;
const storedEqGains = window.getSettings?.().playback?.eqGains || EQ_PRESETS.flat;
let eqGains = EQ_FREQUENCIES.map((_, index) => {
  const gain = Number(storedEqGains[index]);
  return Number.isFinite(gain) ? Math.max(-12, Math.min(12, gain)) : 0;
});
const eqGraphs = new WeakMap();
const eqFilterChains = [];

function eqFrequencyLabel(freq) {
  return freq >= 1000 ? `${freq / 1000}k` : `${freq}`;
}

function eqApplyGains() {
  eqFilterChains.forEach((filters) => {
    filters.forEach((filter, index) => {
      if (!filter) return;
      const gain = eqEnabled ? (eqGains[index] || 0) : 0;
      if (eqContext) filter.gain.setTargetAtTime(gain, eqContext.currentTime, 0.015);
    });
  });
}

function eqBuildGraph(el) {
  if (eqGraphs.has(el)) return eqGraphs.get(el);
  if (!eqContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    eqContext = new AudioContextClass();
  }
  const source = eqContext.createMediaElementSource(el);
  const filters = EQ_FREQUENCIES.map((frequency, index) => {
    const filter = eqContext.createBiquadFilter();
    filter.type = index === 0 || index === EQ_FREQUENCIES.length - 1 ? 'lowshelf' : 'peaking';
    if (index === EQ_FREQUENCIES.length - 1) filter.type = 'highshelf';
    filter.frequency.value = frequency;
    filter.Q.value = 1.1;
    filter.gain.value = eqEnabled ? (eqGains[index] || 0) : 0;
    return filter;
  });
  source.connect(filters[0]);
  for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
  filters[filters.length - 1].connect(eqContext.destination);
  const graph = { source, filters };
  eqGraphs.set(el, graph);
  eqFilterChains.push(filters);
  return graph;
}

async function eqEnsureReady() {
  eqBuildGraph(audioA);
  eqBuildGraph(audioB);
  if (eqContext?.state === 'suspended') {
    try { await eqContext.resume(); } catch (_) {}
  }
  eqApplyGains();
}

function eqRenderBands() {
  const container = $('#eqBands');
  container.innerHTML = EQ_FREQUENCIES.map((frequency, index) => `
    <div class="eq-band">
      <output id="eqVal${index}" for="eqRange${index}">${eqGains[index] > 0 ? '+' : ''}${eqGains[index]} dB</output>
      <input id="eqRange${index}" type="range" min="-12" max="12" step="1" value="${eqGains[index] || 0}" aria-label="${eqFrequencyLabel(frequency)} Hz" />
      <label for="eqRange${index}">${eqFrequencyLabel(frequency)}</label>
    </div>
  `).join('');
  EQ_FREQUENCIES.forEach((_, index) => {
    const range = $(`#eqRange${index}`);
    range.oninput = () => {
      const gain = Number(range.value);
      eqGains[index] = gain;
      $(`#eqVal${index}`).textContent = `${gain > 0 ? '+' : ''}${gain} dB`;
      range.style.background = `linear-gradient(90deg,var(--blue) ${((gain + 12) / 24) * 100}%,rgba(var(--accent-hi-rgb),.16) ${((gain + 12) / 24) * 100}%)`;
      eqApplyGains();
      $('#eqPreset').value = '';
      eqSave();
    };
    const gain = eqGains[index] || 0;
    range.style.background = `linear-gradient(90deg,var(--blue) ${((gain + 12) / 24) * 100}%,rgba(var(--accent-hi-rgb),.16) ${((gain + 12) / 24) * 100}%)`;
  });
  eqSyncEnabled();
}

function eqSave() {
  window.saveSettings({ playback: { eqEnabled, eqGains } });
}

function eqSyncEnabled() {
  $('#eqEnabled').checked = eqEnabled;
  $('#eqBtn').classList.toggle('active', eqEnabled);
  $('#equalizerStatus').textContent = t(eqEnabled ? 'eqOn' : 'eqOff');
  eqApplyGains();
}

function eqSetPreset(name) {
  const preset = EQ_PRESETS[name];
  if (!preset) return;
  eqGains = preset.slice();
  eqEnabled = true;
  eqRenderBands();
  eqSave();
  eqApplyGains();
  eqEnsureReady();
}

eqRenderBands();
$('#eqEnabled').onchange = (e) => {
  eqEnabled = e.target.checked;
  eqSyncEnabled();
  eqSave();
  eqEnsureReady();
};
$('#eqPreset').onchange = (e) => eqSetPreset(e.target.value);
$('#eqReset').onclick = () => {
  eqGains = EQ_PRESETS.flat.slice();
  eqEnabled = false;
  $('#eqPreset').value = 'flat';
  eqRenderBands();
  eqSave();
};

function eqSetOpen(open) {
  $('#equalizerPanel').classList.toggle('open', open);
  $('#equalizerPanel').setAttribute('aria-hidden', open ? 'false' : 'true');
  $('#eqBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  $('#eqBtn').classList.toggle('active', open || eqEnabled);
  if (open) eqEnsureReady();
}
$('#eqBtn').onclick = () => eqSetOpen(!$('#equalizerPanel').classList.contains('open'));
document.addEventListener('pointerdown', (event) => {
  if (!$('#equalizerPanel').classList.contains('open')) return;
  if (!event.target.closest('#equalizerPanel') && !event.target.closest('#eqBtn')) eqSetOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') eqSetOpen(false);
});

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

function syncMini() {
  if (!window.ytmusic?.mini) return;
  const cur = state.current;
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
  if (!qSelMode) qSelMode = true; // ctrl+klik włącza tryb, żeby było widać checkboxy
  syncQSelUI();
  renderQueue();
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
  state.queue = []; state.index = -1; state.current = null; renderQueue(); updateMediaSession(); syncDiscord(); syncNowPlaying();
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
    try { localStorage.removeItem(CACHE_PREFIX + 'liked'); } catch (_) {}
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

  const mk = (icon, key, fn) => {
    const b = document.createElement('button');
    b.className = 'ctx-item';
    b.innerHTML = `<span class="ctx-ic">${icon}</span><span>${safe(t(key))}</span>`;
    b.onclick = () => { closeCtxMenu(); fn(); };
    return b;
  };

  if (includeRatings) {
    ctxMenu.append(
      mk('↑', 'like', () => rateTrack(item, item.liked ? 'INDIFFERENT' : 'LIKE')),
      mk('↓', 'dislike', () => rateTrack(item, item.disliked ? 'INDIFFERENT' : 'DISLIKE')),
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
    const r = await ytmusic.download({ videoId: item.videoId, title: item.title, exportMode, thumbnail: exportMode ? null : coverUrl });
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

/* ---------- Motyw UI (mody JSON: mods/themes, legacy mods/cthemes) ---------- */
const hexRgb = (hex) => {
  let h = String(hex || '').trim();
  if (!h.startsWith('#')) return null;
  h = h.slice(1);
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};
const colorToRgb = (value) => {
  const v = String(value || '').trim();
  const rgb = hexRgb(v);
  if (rgb) return rgb;
  const m = v.match(/^rgba?\(([^)]+)\)$/i);
  if (!m) return null;
  const parts = m[1].split(',').map((p) => parseFloat(p)).filter((n) => Number.isFinite(n));
  if (parts.length < 3) return null;
  return parts.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n)))).join(',');
};
const normalizeHex = (value) => {
  const v = String(value || '').trim();
  if (!v.startsWith('#')) return null;
  let h = v.slice(1);
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(h) ? `#${h}` : null;
};
const shadeHex = (hex, f) => {
  const n = parseInt(normalizeHex(hex)?.slice(1) || '0', 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v + (f > 0 ? (255 - v) * f : v * f))));
  return `#${((c(n >> 16 & 255) << 16) | (c(n >> 8 & 255) << 8) | c(n & 255)).toString(16).padStart(6, '0')}`;
};
const THEME_COLOR_ALIASES = {
  primary: 'blue',
  primary2: 'blue-2',
  'primary-2': 'blue-2',
  main: 'blue',
  main2: 'blue-2',
  'main-2': 'blue-2',
  blue2: 'blue-2',
  secondary: 'accent2',
  'secondary-2': 'accent2',
  'accent-2': 'accent2',
  highlight: 'accent',
  highlight2: 'accent-hi',
  'highlight-2': 'accent-hi',
  background: 'bg',
  background2: 'bg-2',
  'background-2': 'bg-2',
};
const cleanThemeKey = (key) => {
  const k = String(key || '').trim().toLowerCase();
  const alias = THEME_COLOR_ALIASES[k] || k;
  return alias.replace(/[^a-z0-9_-]/g, '');
};
let appliedThemeVars = [];
const clearThemeVars = () => {
  const r = document.documentElement.style;
  appliedThemeVars.forEach((name) => r.removeProperty(name));
  appliedThemeVars = [];
};
async function refreshTheme() {
  clearThemeVars();
  const want = window.getSettings?.().appearance?.theme || '';
  if (!want) return;
  let j = null;
  try {
    const mods = (await ytmusic.mods?.list?.()) || [];
    const m = mods.find((x) => x.kind === 'theme' && x.id === want);
    if (m) j = JSON.parse((await ytmusic.mods.read(m.path)) || 'null');
  } catch (_) {}
  if (!j || typeof j !== 'object') return;

  const colors = {};
  const legacy = { accent: 'accent', accent2: 'accent2', accentHi: 'accent-hi', 'accent-hi': 'accent-hi', primary: 'blue', primary2: 'blue-2', 'primary-2': 'blue-2', main: 'blue', main2: 'blue-2', 'main-2': 'blue-2' };
  for (const [from, to] of Object.entries(legacy)) {
    if (typeof j[from] === 'string' && j[from]) colors[to] = j[from];
  }
  if (j.colors && typeof j.colors === 'object') {
    for (const [k, v] of Object.entries(j.colors)) {
      const key = cleanThemeKey(k);
      if (key && typeof v === 'string' && v.trim()) colors[key] = v.trim();
    }
  }
  const vars = {};
  if (j.vars && typeof j.vars === 'object') {
    for (const [k, v] of Object.entries(j.vars)) {
      const name = String(k || '').trim();
      if (name && v != null) vars[name.startsWith('--') ? name : `--${name}`] = String(v);
    }
  }
  if (!Object.keys(colors).length && !Object.keys(vars).length) return;

  // dokończ typowe pary kolorów, gdy mod podaje tylko jeden kolor
  const accent = normalizeHex(colors.accent);
  const blue = normalizeHex(colors.blue);
  if (accent) {
    colors['accent-hi'] ||= shadeHex(accent, 0.35);
    colors.accent2 ||= shadeHex(accent, 0.45);
  }
  if (blue) {
    colors['blue-2'] ||= shadeHex(blue, 0.18);
    colors['blue-deep'] ||= shadeHex(blue, -0.28);
    colors['blue-mid'] ||= shadeHex(blue, -0.12);
  } else if (accent) {
    colors.blue ||= shadeHex(accent, -0.18);
    colors['blue-2'] ||= shadeHex(accent, 0.18);
    colors['blue-deep'] ||= shadeHex(accent, -0.38);
    colors['blue-mid'] ||= shadeHex(accent, -0.28);
  }

  const r = document.documentElement.style;
  const setVar = (name, value) => {
    const cssName = name.startsWith('--') ? name : `--${name}`;
    r.setProperty(cssName, value);
    appliedThemeVars.push(cssName);
  };
  for (const [key, value] of Object.entries(colors)) {
    setVar(key, value);
    if (key.endsWith('-rgb')) continue;
    const rgb = colorToRgb(value);
    if (rgb) {
      setVar(`${key}-rgb`, rgb);
      if (key === 'blue-2') setVar('blue2-rgb', rgb);
      if (key === 'accent2') {
        setVar('violet', value);
        setVar('violet-rgb', rgb);
      }
    }
  }
  for (const [name, value] of Object.entries(vars)) setVar(name, value);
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
    try { localStorage.removeItem(CACHE_PREFIX + 'playlists'); } catch (_) {}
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

async function removeFromPlaylist(playlistId, item) {
  try {
    await ytmusic.playlistRemove(playlistId, [item]);
    toast(t('removedFromPlaylist'));
    openItem({ playlistId, type: 'playlist' });
  } catch (err) {
    toast(err.message || t('error'));
  }
}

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
        videoId: t.videoId, title: t.title, artist: artistOf(t),
        artistId: t.artistId || t.channelId || '', type: t.type || '',
        thumbnail: thumb(t), duration: durOf(t), liked: !!t.liked, disliked: !!t.disliked, localUrl: t.localUrl,
      })),
      index: state.index,
      time: audio.currentTime || 0,
      streamUrl: lastStreamUrl,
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
    navPush({ kind: 'search', q });
    setView('search');
    try { await renderSearch(q); }
    catch (err) { content.innerHTML = `<div class="empty">${safe(err.message)}</div>`; }
  }, 450);
});
$('#searchInput').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const q = e.target.value.trim();
  if (!q) return;
  navPush({ kind: 'search', q });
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
  loginWaiting = false;
  cacheClearAll();
  setAccount(account);
  view('home');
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
