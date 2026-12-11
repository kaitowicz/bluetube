/* bluetube music — widget Now Playing dla OBS Browser Source (dane przez SSE) */
(() => {
  const card = document.getElementById('card');
  const art = document.getElementById('art');
  const eq = document.getElementById('eq');
  const titleEl = document.getElementById('title');
  const artistEl = document.getElementById('artist');
  const timeEl = document.getElementById('time');
  const fill = document.getElementById('fill');

  let data = null;
  let showTime = true;
  let refreshInterval = 250;
  let tickTimer = null;

  const applyOpts = (opts = {}) => {
    card.dataset.theme = opts.theme || 'glass';
    art.style.display = opts.cover === false ? 'none' : '';
    eq.classList.toggle('on', opts.eq !== false);
    timeEl.classList.toggle('on', opts.time !== false);
    showTime = opts.time !== false;
    document.getElementById('bar').style.display = opts.progress === false ? 'none' : '';
    if (opts.accent) card.style.setProperty('--acc', opts.accent);
    const scale = Math.min(2, Math.max(0.6, Number(opts.scale) || 1));
    card.style.zoom = scale;
    const nextRefreshInterval = Math.min(1000, Math.max(100, Number(opts.refreshMs) || 250));
    if (nextRefreshInterval !== refreshInterval) {
      refreshInterval = nextRefreshInterval;
      if (tickTimer !== null) {
        clearInterval(tickTimer);
        tickTimer = setInterval(tick, refreshInterval);
      }
    }
  };

  const position = () => {
    if (!data) return 0;
    if (!data.playing) return data.position || 0;
    return (data.position || 0) + (Date.now() - (data.at || Date.now())) / 1000;
  };

  const fmt = (sec) => {
    if (!isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const render = () => {
    if (!data) return;
    applyOpts(data.opts);
    titleEl.textContent = data.title || 'bluetube music';
    artistEl.textContent = data.artist || '—';
    if (data.thumbnail) art.src = data.thumbnail;
  };

  const tick = () => {
    card.classList.toggle('paused', !!data && !data.playing);
    if (data && isFinite(data.duration) && data.duration > 0) {
      const currentPosition = position();
      const p = Math.min(1, currentPosition / data.duration);
      fill.style.width = `${p * 100}%`;
      if (showTime) timeEl.textContent = `${fmt(currentPosition)} / ${fmt(data.duration)}`;
    } else if (showTime) {
      timeEl.textContent = '0:00 / 0:00';
    }
  };

  const apply = (d) => {
    if (d?.opts) applyOpts(d.opts);
    data = d?.clear ? null : d;
    if (data) render();
    else {
      titleEl.textContent = 'bluetube music';
      artistEl.textContent = '—';
      fill.style.width = '0%';
      timeEl.textContent = '0:00 / 0:00';
    }
  };

  // motywy widgetu z modów (mods/wthemes/*.css) — serwer skleja je w jeden arkusz
  fetch('/wthemes.css').then((r) => (r.ok ? r.text() : '')).then((css) => {
    if (!css || !css.trim()) return;
    const st = document.createElement('style');
    st.id = 'wtheme-mods';
    st.textContent = css;
    document.head.appendChild(st);
  }).catch(() => {});

  const es = new EventSource('/events');
  es.onmessage = (e) => {
    try { apply(JSON.parse(e.data)); } catch (_) {}
  };
  es.onerror = () => { /* EventSource sam się łączy ponownie */ };

  tick();
  tickTimer = setInterval(tick, refreshInterval);
})();
