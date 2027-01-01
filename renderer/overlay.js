/* bluetube music — nakładka w grach (tylko odczyt stanu z procesu głównego) */
const $ = (sel) => document.querySelector(sel);
const art = $('#art');
const titleEl = $('#title');
const artistEl = $('#artist');
const fill = $('#fill');
const timeEl = $('#time');
const overlayEl = $('.overlay');

// motyw nakładki z modów (mods/othemes/*.css) — proces główny dosyła CSS w stanie
let currentThemeCss = null;
function applyTheme(state) {
  if (!state || typeof state.css !== 'string') return;
  if (state.css === currentThemeCss) return;
  currentThemeCss = state.css;
  let el = document.getElementById('mod-otheme-css');
  if (!state.css.trim()) { el?.remove(); return; }
  if (!el) { el = document.createElement('style'); el.id = 'mod-otheme-css'; document.head.appendChild(el); }
  el.textContent = state.css;
}

let currentArt = '';
const fmtTime = (sec) => {
  if (!isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

function render(state) {
  applyTheme(state);
  if (overlayEl && state && Number.isFinite(Number(state.opacity))) {
    overlayEl.style.opacity = String(Math.min(1, Math.max(0.25, Number(state.opacity))));
  }
  if (!state || state.clear) {
    titleEl.textContent = '';
    artistEl.textContent = '';
    fill.style.width = '0%';
    if (timeEl) timeEl.textContent = '0:00 / 0:00';
    return;
  }
  titleEl.textContent = state.title || (window.t ? window.t('untitled') : 'Bez tytułu');
  artistEl.textContent = state.artist || '';
  const nextArt = state.art || 'icon.png';
  if (nextArt !== currentArt) { art.src = nextArt; currentArt = nextArt; }
  const duration = Number(state.duration) || 0;
  const position = Number(state.position) || 0;
  const pct = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  fill.style.width = `${pct}%`;
  if (timeEl) timeEl.textContent = `${fmtTime(position)} / ${fmtTime(duration)}`;
}

window.overlay?.onState?.(render);
