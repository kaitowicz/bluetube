/* global miniPlayer */

const $ = (sel) => document.querySelector(sel);
const art = $('#art');
const titleEl = $('#title');
const artistEl = $('#artist');
const fill = $('#fill');
const progressEl = $('#progress');
const playBtn = $('#play');

let duration = 0;
let currentArt = '';

const fmt = (sec) => {
  if (!isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

function applyOpts(opts) {
  if (!opts) return;
  if (opts.accent) document.documentElement.style.setProperty('--accent', opts.accent);
  // krycie ustawia main.js przez win.setOpacity na calym oknie - nie podwajamy tu
  document.body.classList.toggle('no-art', opts.art === false);
  document.body.classList.toggle('no-progress', opts.progress === false);
}

function render(state) {
  applyOpts(state?.opts);
  if (!state || state.clear) {
    titleEl.textContent = 'bluetube music';
    artistEl.textContent = window.t ? window.t('nothingPlaying') : 'Nic nie jest odtwarzane';
    if (currentArt !== 'icon.png') { art.src = 'icon.png'; currentArt = 'icon.png'; }
    playBtn.textContent = '▶';
    fill.style.width = '0%';
    duration = 0;
    return;
  }
  titleEl.textContent = state.title || (window.t ? window.t('untitled') : 'Bez tytułu');
  artistEl.textContent = state.artist || '';
  const nextArt = state.art || 'icon.png';
  if (nextArt !== currentArt) { art.src = nextArt; currentArt = nextArt; }
  playBtn.textContent = state.playing ? '❚❚' : '▶';
  duration = Number(state.duration) || 0;
  const pct = duration > 0 ? Math.min(100, Math.max(0, (Number(state.position) || 0) / duration * 100)) : 0;
  fill.style.width = `${pct}%`;
  progressEl.title = `${fmt(state.position)} / ${fmt(duration)}`;
}

window.miniPlayer.onState(render);

playBtn.onclick = () => window.miniPlayer.command('playpause');
$('#next').onclick = () => window.miniPlayer.command('next');
$('#prev').onclick = () => window.miniPlayer.command('prev');
$('#restore').onclick = () => window.miniPlayer.command('restore');
$('#close').onclick = () => window.miniPlayer.command('close');
art.onclick = () => window.miniPlayer.command('restore');

progressEl.onclick = (e) => {
  const rect = progressEl.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  window.miniPlayer.command(`seek:${ratio}`);
};

/* podwójne kliknięcie w tło przywraca pełne okno */
document.querySelector('.mini').addEventListener('dblclick', (e) => {
  if (e.target.closest('button') || e.target === art || e.target === progressEl) return;
  window.miniPlayer.command('restore');
});
