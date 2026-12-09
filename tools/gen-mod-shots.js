/* Generator podglądów modów — renderuje mockup per kind i zapisuje PNG do mods-screenshots/.
 * Uruchomienie: npx electron tools/gen-mod-shots.js
 * Dla każdego mod-packs/<pack>.zip: anim/viz -> canvas z prawdziwym JS modu,
 * btheme -> animowane tło (JSON blobs/dust/stars/viz), theme -> paleta UI
 * (colors/vars + mini UI; stary format JSON-a z blobs jest traktowany jako btheme),
 * ctheme -> legacy: tylko akcent koloru, qtheme/ptheme -> fragment appki,
 * wtheme -> kartę widgetu. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PACKS = path.join(ROOT, 'mod-packs');
const OUT = path.join(ROOT, 'mods-screenshots');
const TMP = path.join(__dirname, '.shotstmp');
const STYLES_CSS = 'file:///' + path.join(ROOT, 'renderer', 'styles.css').replace(/\\/g, '/');
const AURORA_JS = path.join(ROOT, 'mods', 'anims', 'aurora.js');
const NP_HTML = path.join(ROOT, 'renderer', 'nowplaying.html');

const OCEAN = {
  blobs: [
    ['47,143,255', 0.46, 0.10, 0.3],
    ['56,189,248', 0.40, 0.07, 2.4],
    ['99,102,241', 0.44, 0.055, 4.1],
    ['14,165,233', 0.32, 0.13, 1.2],
    ['37,99,235', 0.38, 0.085, 5.6],
  ],
  dust: ['56,189,248', '47,143,255'],
  stars: ['200,225,255', '190,160,255'],
  viz: ['56,189,248', '96,165,250', '167,139,250'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extract(zipPath, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  try { execFileSync('tar', ['--force-local', '-xf', zipPath, '-C', dest]); }
  catch (_) {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`]);
  }
}

function findModFile(dir, kind) {
  const sub = { anim: 'anims', viz: 'vizs', btheme: 'bthemes', theme: 'themes', ctheme: 'cthemes', qtheme: 'qthemes', ptheme: 'pthemes', wtheme: 'wthemes', lang: 'langs' }[kind];
  const d = path.join(dir, sub);
  if (!fs.existsSync(d)) return null;
  const f = fs.readdirSync(d).find((x) => /\.(js|css|json)$/i.test(x));
  return f ? { file: path.join(d, f), id: path.basename(f).replace(/\.(js|css|json)$/i, '') } : null;
}

/* ---------- harness builders ---------- */

const hexRgb = (h) => {
  h = (h || '#38bdf8').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};
const mixHex = (a, b, t) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.substr(i, 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.substr(i, 2), 16));
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
};

function page(title, inner, extraCss = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>html,body{margin:0;height:100%;background:#04081a;color:#e8eefc;font-family:'Segoe UI',system-ui,sans-serif;overflow:hidden}${extraCss}</style>
</head><body>${inner}</body></html>`;
}

function harnessAnim(src, id) {
  return page('anim', `<canvas id="cv" style="position:fixed;inset:0"></canvas><script>
const OCEAN=${JSON.stringify(OCEAN)};
const W=960,H=540,DPR=1;
const cv=document.getElementById('cv');cv.width=W*DPR;cv.height=H*DPR;
const ctx=cv.getContext('2d');ctx.setTransform(DPR,0,0,DPR,0,0);
const env={W,H,DPR,mouse:{x:.5,y:.5},theme:()=>OCEAN};
${src}
const fn=globalThis['drawMod_${id}'],rs=globalThis['resetMod_${id}'];
if(rs)rs(env);
if(fn){(async()=>{for(let i=0;i<240;i++){ctx.globalCompositeOperation='source-over';ctx.fillStyle='#04081a';ctx.fillRect(0,0,W,H);fn(i/60,ctx,env);if(i%30===29)await new Promise(r=>setTimeout(r,140));}window.__ready=1;})()}else{window.__ready=1;}
</script>`);
}

function harnessViz(src, id) {
  return page('viz', `<canvas id="cv" style="position:fixed;inset:0"></canvas><script>
const OCEAN=${JSON.stringify(OCEAN)};
const W=960,H=220,DPR=1,BARS=64;
const cv=document.getElementById('cv');cv.width=W*DPR;cv.height=H*DPR;
const ctx=cv.getContext('2d');ctx.setTransform(DPR,0,0,DPR,0,0);
const vals=new Float32Array(BARS),peaks=new Float32Array(BARS);
const vizEnv={W,H,DPR,theme:()=>OCEAN,viz:{vals,peaks,energy:.85,level:.6,playing:true,bars:BARS}};
${src}
const fn=globalThis['drawViz_${id}'],rs=globalThis['resetViz_${id}'];
if(rs)rs(vizEnv);
if(fn){
  for(let i=0;i<64;i++){
    for(let b=0;b<BARS;b++){
      vals[b]=Math.max(0,Math.min(1,.5+.5*Math.sin(b*.32+i*.09)+.28*Math.sin(b*.11-i*.21)+.12*Math.sin(b*.53+i*.4)));
    }
    vizEnv.viz.level=vals.reduce((a,v)=>a+v,0)/BARS;
    ctx.globalCompositeOperation='source-over';
    ctx.fillStyle='#071029';ctx.fillRect(0,0,W,H);
    fn(i/60,ctx,vizEnv);
  }
}
window.__ready=1;
</script>`);
}

function harnessBtheme(themeJson) {
  return page('btheme', `<canvas id="cv" style="position:fixed;inset:0"></canvas><script>
const T=${JSON.stringify(themeJson)};
const OCEAN=${JSON.stringify(OCEAN)};
const W=960,H=540,DPR=1;
const cv=document.getElementById('cv');cv.width=W*DPR;cv.height=H*DPR;
const ctx=cv.getContext('2d');ctx.setTransform(DPR,0,0,DPR,0,0);
const env={W,H,DPR,mouse:{x:.5,y:.5},theme:()=>T};
${fs.existsSync(AURORA_JS) ? fs.readFileSync(AURORA_JS, 'utf8') : ''}
const fn=globalThis.drawMod_aurora,rs=globalThis.resetMod_aurora;
if(rs)rs(env);
if(fn){for(let i=0;i<240;i++){ctx.globalCompositeOperation='source-over';ctx.fillStyle='#04081a';ctx.fillRect(0,0,W,H);fn(i/60,ctx,env);}}
window.__ready=1;
</script>`);
}

/* theme = pełna paleta UI: colors{klucz= nazwa zmiennej CSS bez --} + opcjonalne vars.
 * Legacy accent/accent2 nadal mapowane na --accent/--accent2. */
function harnessTheme(j) {
  const colors = { ...(j.colors || {}) };
  if (colors.accent === undefined && j.accent) colors.accent = j.accent;
  if (colors.accent2 === undefined && j.accent2) colors.accent2 = j.accent2;
  const extraVars = j.vars || {};
  const isHex = (v) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(v).trim());
  const decls = [];
  for (const [k, v] of Object.entries(colors)) {
    decls.push(`--${k}:${v}`);
    if (isHex(v)) decls.push(`--${k}-rgb:${hexRgb(v)}`);
  }
  for (const [k, v] of Object.entries(extraVars)) {
    decls.push(`${String(k).startsWith('--') ? k : '--' + k}:${v}`);
  }
  const swatches = Object.entries(colors).map(([k, v]) => {
    const rgb = isHex(v) ? hexRgb(v) : null;
    return `<div class="sw">
      <div class="chip" style="background:${String(v).replace(/"/g, '')}"></div>
      <div class="swk">${k}</div>
      <div class="swv">${v}${rgb ? `<span>rgb(${rgb})</span>` : ''}</div>
    </div>`;
  }).join('');
  const pills = Object.entries(extraVars).map(([k, v]) =>
    `<span class="varpill">${String(k).startsWith('--') ? k : '--' + k}: ${v}</span>`).join('');
  const inner = `
<div id="shot">
  <div class="head">
    <div class="dot" style="background:var(--accent,#38bdf8);box-shadow:0 0 18px var(--accent,#38bdf8)"></div>
    <h1>${j.name || j.id || 'Theme'}</h1>
    <span class="sub">motyw UI</span>
  </div>
  <div class="swgrid">${swatches || '<div class="empty">brak wpisów w colors — tylko vars</div>'}</div>
  ${pills ? `<div class="varrow">${pills}</div>` : ''}
  <div class="uibox">
    <div class="uilabel">podgląd UI</div>
    <div class="uicard">
      <div class="uicard-head">
        <div class="dot sm" style="background:var(--accent,#38bdf8)"></div>
        <strong style="color:var(--text,#e8eefc)">${j.name || j.id || 'Przykładowy utwór'}</strong>
        <span class="uimuted">3:24 / 4:10</span>
      </div>
      <div class="uibtns">
        <button class="btnp" style="background:var(--accent,#38bdf8);color:var(--on-accent,#fff)">Odtwórz</button>
        <button class="btng" style="border-color:rgba(var(--accent-rgb,56,189,248),.5);color:var(--accent,#38bdf8)">Dodaj</button>
      </div>
      <div class="uibar"><div class="uifill" style="width:62%;background:linear-gradient(90deg,var(--accent,#38bdf8),var(--accent2,#7c3aed))"></div></div>
      <div class="uitrack">
        <div class="uitthumb" style="background:linear-gradient(135deg,var(--accent,#38bdf8),var(--accent2,#7c3aed))"></div>
        <div class="uitext"><div class="uit" style="color:var(--text,#e8eefc)">Przykładowy utwór</div><div class="uia" style="color:var(--muted,#8fa3c8)">Przykładowy artysta</div></div>
        <div class="uideco"><span style="background:var(--accent,#38bdf8)"></span><span style="background:var(--accent2,#7c3aed);opacity:.7"></span><span style="background:var(--accent-hi,#bae6fd)"></span></div>
      </div>
    </div>
  </div>
</div>`;
  const css = `
    :root{${decls.join(';')}}
    #shot{width:920px;margin:20px auto;display:flex;flex-direction:column;gap:14px}
    .head{display:flex;align-items:center;gap:12px}
    .head h1{margin:0;font-size:20px}
    .dot{width:14px;height:14px;border-radius:50%}
    .dot.sm{width:10px;height:10px}
    .sub{font-size:12px;color:#8fa3c8}
    .swgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px}
    .sw{border:1px solid rgba(125,190,255,.12);border-radius:10px;padding:7px;background:rgba(10,20,46,.55)}
    .chip{height:28px;border-radius:7px;margin-bottom:6px;border:1px solid rgba(255,255,255,.08)}
    .swk{font-family:Consolas,monospace;font-size:11px;color:#8fa3c8}
    .swv{font-family:Consolas,monospace;font-size:11px;word-break:break-all}
    .swv span{display:block;color:#5f7396;font-size:10px}
    .empty{color:#8fa3c8;font-size:13px;padding:20px;text-align:center;grid-column:1/-1}
    .varrow{display:flex;flex-wrap:wrap;gap:8px}
    .varpill{font-family:Consolas,monospace;font-size:11px;padding:5px 10px;border-radius:99px;border:1px solid rgba(125,190,255,.15);background:rgba(10,20,46,.55);color:#8fa3c8}
    .uibox{border:1px solid rgba(125,190,255,.12);border-radius:14px;padding:14px;background:rgba(10,20,46,.7);display:flex;flex-direction:column;gap:10px}
    .uilabel{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8fa3c8}
    .uicard{border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;border:1px solid rgba(255,255,255,.06)}
    .uicard-head{display:flex;align-items:center;gap:10px}
    .uimuted{margin-left:auto;font-size:12px;color:#8fa3c8}
    .uibtns{display:flex;gap:10px}
    .uibtns button{padding:8px 16px;border-radius:8px;font-weight:600;cursor:pointer;font-size:13px}
    .btnp{border:none}
    .btng{background:transparent}
    .uibar{height:6px;border-radius:3px;background:rgba(125,190,255,.14);overflow:hidden}
    .uifill{height:100%;border-radius:3px}
    .uitrack{display:flex;align-items:center;gap:12px}
    .uitthumb{width:34px;height:34px;border-radius:8px;flex:none}
    .uitext{flex:1;min-width:0}
    .uit{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .uia{font-size:11px}
    .uideco{display:flex;gap:6px}
    .uideco span{width:8px;height:8px;border-radius:50%;display:block}
  `;
  const fit = `<script>addEventListener('load',()=>{const el=document.getElementById('shot');const s=Math.min(1,500/el.scrollHeight);el.style.transform='scale('+s+')';el.style.transformOrigin='top center';window.__ready=1;});</script>`;
  return page('theme', inner + fit, css);
}

function harnessCtheme(j) {
  const accent = j.accent || '#38bdf8';
  const accent2 = j.accent2 || mixHex(accent, '#ffffff', 0.35);
  const hi = mixHex(accent, '#ffffff', 0.3);
  const vars = `
    --accent:${accent};--accent-rgb:${hexRgb(accent)};
    --accent-hi:${hi};--accent-hi-rgb:${hexRgb(hi)};
    --accent2:${accent2};--accent2-rgb:${hexRgb(accent2)};
    --blue:${accent};--blue-rgb:${hexRgb(accent)};
    --blue-2:${accent2};--blue2-rgb:${hexRgb(accent2)};`;
  const inner = `
<div id="shot" style="width:760px;height:540px;padding:34px;box-sizing:border-box;display:flex;flex-direction:column;gap:18px">
  <div style="display:flex;align-items:baseline;gap:14px">
    <div style="width:14px;height:14px;border-radius:50%;background:var(--accent);box-shadow:0 0 18px var(--accent)"></div>
    <h1 style="margin:0;font-size:22px;font-weight:700">${j.name || j.id || 'Accent'}</h1>
    <span style="font-size:12px;color:#8fa3c8">motyw akcentu</span>
  </div>
  <div style="display:flex;gap:14px">
    <div style="flex:1;border-radius:14px;padding:18px;background:linear-gradient(135deg,rgba(var(--accent-rgb),.16),rgba(var(--accent2-rgb),.10));border:1px solid rgba(var(--accent-rgb),.3)">
      <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8fa3c8;margin-bottom:10px">accent</div>
      <div style="display:flex;align-items:center;gap:12px">
        <div style="width:52px;height:52px;border-radius:12px;background:var(--accent);box-shadow:0 6px 22px rgba(var(--accent-rgb),.5)"></div>
        <div><div style="font-family:Consolas,monospace;font-size:15px">${accent}</div><div style="font-family:Consolas,monospace;font-size:12px;color:#8fa3c8">rgb(${hexRgb(accent)})</div></div>
      </div>
    </div>
    <div style="flex:1;border-radius:14px;padding:18px;background:linear-gradient(135deg,rgba(var(--accent2-rgb),.16),rgba(var(--accent-rgb),.10));border:1px solid rgba(var(--accent2-rgb),.3)">
      <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8fa3c8;margin-bottom:10px">accent2</div>
      <div style="display:flex;align-items:center;gap:12px">
        <div style="width:52px;height:52px;border-radius:12px;background:var(--accent2);box-shadow:0 6px 22px rgba(var(--accent2-rgb),.5)"></div>
        <div><div style="font-family:Consolas,monospace;font-size:15px">${accent2}</div><div style="font-family:Consolas,monospace;font-size:12px;color:#8fa3c8">rgb(${hexRgb(accent2)})</div></div>
      </div>
    </div>
  </div>
  <div style="border-radius:14px;padding:18px;background:rgba(10,20,46,.7);border:1px solid rgba(125,190,255,.12);display:flex;flex-direction:column;gap:14px">
    <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8fa3c8">podgląd UI</div>
    <div style="display:flex;gap:10px;align-items:center">
      <button style="padding:9px 18px;border:none;border-radius:9px;background:var(--accent);color:#fff;font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgba(var(--accent-rgb),.4)">Odtwórz</button>
      <button style="padding:9px 18px;border:1px solid rgba(var(--accent-rgb),.5);border-radius:9px;background:transparent;color:var(--accent);font-weight:600;cursor:pointer">Dodaj</button>
      <span style="margin-left:auto;font-size:12px;color:#8fa3c8">3:24 / 4:10</span>
    </div>
    <div style="height:6px;border-radius:3px;background:rgba(125,190,255,.14);overflow:hidden"><div style="width:62%;height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:3px"></div></div>
    <div style="display:flex;align-items:center;gap:12px">
      <div style="width:38px;height:38px;border-radius:9px;background:linear-gradient(135deg,var(--accent),var(--accent2))"></div>
      <div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Przykładowy utwór</div><div style="font-size:11px;color:#8fa3c8">Przykładowy artysta</div></div>
      <div style="display:flex;gap:6px"><span style="width:8px;height:8px;border-radius:50%;background:var(--accent)"></span><span style="width:8px;height:8px;border-radius:50%;background:var(--accent2);opacity:.7"></span><span style="width:8px;height:8px;border-radius:50%;background:var(--accent-hi)"></span></div>
    </div>
  </div>
</div>`;
  return page('ctheme', `<style>:root{${vars}}</style>${inner}`);
}

const QUEUE_ITEMS = [
  ['Midnight Drive', 'Neon Waves', '#7c3aed', true],
  ['Ocean Eyes', 'Billie Eilish', '#0ea5e9', false],
  ['Blinding Lights', 'The Weeknd', '#f43f5e', false],
  ['Levitating', 'Dua Lipa', '#f59e0b', false],
  ['As It Was', 'Harry Styles', '#10b981', false],
  ['Stay', 'The Kid LAROI', '#6366f1', false],
  ['Heat Waves', 'Glass Animals', '#ef4444', false],
  ['Bad Habits', 'Ed Sheeran', '#8b5cf6', false],
];
const svgThumb = (c) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#0b1230"/></linearGradient></defs><rect width="80" height="80" fill="url(#g)"/></svg>`)}`;

function appMock(inner, modCss) {
  const queueRows = QUEUE_ITEMS.map(([t, a, c, cur], i) => `
    <div class="queue-item ${cur ? 'current' : ''}" data-i="${i}">
      <span class="thumb"><img src="${svgThumb(c)}" alt="" /></span>
      <div class="q-main"><div class="q-title">${t}</div><div class="q-artist">${a}</div></div>
      <button class="q-remove" data-i="${i}">✕</button>
    </div>`).join('');
  const contentRows = QUEUE_ITEMS.slice(0, 5).map(([t, a, c]) => `
    <div class="row"><span class="thumb"><img src="${svgThumb(c)}" alt="" style="width:44px;height:44px;border-radius:8px" /></span>
    <div class="row-main"><strong style="font-size:14px">${t}</strong><small style="display:block;color:#8fa3c8;font-size:12px">${a} · 3:2${Math.floor(Math.random() * 9)}</small></div></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${STYLES_CSS}">
<style>${modCss}</style>
<style>html,body{height:100%}#bgCanvas{display:none}.content{display:flex;flex-direction:column;gap:8px}</style>
</head><body>
<div class="app">
  <aside class="sidebar">
    <div class="brand"><div class="brand-text"><strong>Bluetube</strong><span>Music</span></div></div>
    <nav class="nav">
      <button class="nav-item active"><i>⌂</i><span>Home</span></button>
      <button class="nav-item"><i>⌕</i><span>Szukaj</span></button>
      <button class="nav-item"><i>☰</i><span>Playlisty</span></button>
      <button class="nav-item"><i>♡</i><span>Polubione</span></button>
      <button class="nav-item"><i>⚙</i><span>Ustawienia</span></button>
    </nav>
    <div class="account"><div class="avatar">B</div><div class="account-info"><strong>Gość</strong><small>Podgląd</small></div></div>
  </aside>
  <main class="main">
    <header class="topbar"><div class="search-box"><span class="search-icon">⌕</span><input placeholder="Szukaj…" /></div><div class="top-actions"><button class="icon-btn">☰</button></div></header>
    <section class="content"><h2 style="margin:0 0 10px;font-size:20px">Ostatnio odtwarzane</h2>${contentRows}</section>
    ${inner === 'queue' ? `<aside id="queuePanel" class="queue-panel">
      <div class="queue-head"><h3>Kolejka</h3><div class="queue-actions"><button class="icon-btn small">☑</button><button class="btn btn-ghost btn-sm">Wyczyść</button></div></div>
      <div id="queueList" class="queue-list">${queueRows}</div>
    </aside>` : ''}
  </main>
</div>
${inner === 'player' ? `<footer class="player">
  <div class="player-track">
    <img class="player-art" src="${svgThumb('#7c3aed')}" alt="" />
    <div class="player-meta"><strong>Midnight Drive</strong><small>Neon Waves</small></div>
    <button class="icon-btn small">♡</button><button class="icon-btn small">⋯</button>
  </div>
  <div class="player-center">
    <div class="player-controls">
      <button class="icon-btn">⇄</button><button class="icon-btn">⏮</button>
      <button class="play-btn">▶</button><button class="icon-btn">⏭</button><button class="icon-btn">↻</button>
    </div>
    <div class="player-progress"><span>1:24</span><div class="progress"><div class="progress-fill" style="width:38%"></div></div><span>3:42</span></div>
  </div>
  <div class="player-right"><button class="icon-btn">¶</button><input type="range" min="0" max="100" value="80" /></div>
</footer>` : ''}
<script>window.__ready=1</script>
</body></html>`;
}

function harnessWtheme(css, id) {
  const npHtml = fs.readFileSync(NP_HTML, 'utf8');
  const baseCss = (npHtml.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
  return page('wtheme', `<style>${baseCss}</style><style>${css}</style>
<style>html,body{background:#04081a}#stage{position:fixed;inset:0}</style>
<div id="stage"><div id="card" data-theme="${id}">
  <img id="art" src="${svgThumb('#38bdf8')}" alt="" />
  <div id="eq" class="on"><i></i><i></i><i></i><i></i><i></i></div>
  <div id="meta"><div id="title">Midnight Drive</div><div id="artist">Neon Waves</div><div id="time" class="on">1:24 / 3:42</div></div>
  <div id="bar"><div id="fill" style="width:38%"></div></div>
</div></div>
<script>window.__ready=1</script>`);
}

/* ---------- render ---------- */

const wins = {};
function getWin(w, h) {
  const key = `${w}x${h}`;
  if (!wins[key] || wins[key].isDestroyed()) {
    wins[key] = new BrowserWindow({
      width: w, height: h, show: false, frame: false,
      webPreferences: { backgroundThrottling: false },
    });
  }
  return wins[key];
}
async function shot(html, file, { w = 960, h = 540, sel = null } = {}) {
  const hp = path.join(TMP, file.replace(/\.png$/, '.html'));
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(hp, html);
  const win = getWin(w, h);
  await win.loadFile(hp);
  for (let i = 0; i < 100; i++) {
    if (await win.webContents.executeJavaScript('!!window.__ready').catch(() => false)) break;
    await sleep(100);
  }
  await sleep(400);
  win.webContents.invalidate();
  await sleep(250);
  let rect = null;
  if (sel) {
    const r = await win.webContents.executeJavaScript(
      `(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const b=e.getBoundingClientRect();return{ x:b.x,y:b.y,width:b.width,height:b.height}})()`);
    if (r && r.width > 4) rect = r;
  }
  const img = rect ? await win.webContents.capturePage(rect) : await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, file), img.toPNG());
  console.log('OK', file, rect ? `${Math.round(rect.width)}x${Math.round(rect.height)}` : 'full');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
  const zips = fs.readdirSync(PACKS).filter((f) => f.endsWith('.zip')).sort()
    .filter((f) => !only || f.includes(only));
  for (const zip of zips) {
    const packId = zip.replace(/\.zip$/, '');
    const kind = packId.split('-')[0];
    if (kind === 'lang') { console.log('SKIP lang', packId); continue; }
    const dir = path.join(TMP, 'x-' + packId);
    try { extract(path.join(PACKS, zip), dir); } catch (e) { console.log('FAIL extract', packId, e.message); continue; }
    const mf = findModFile(dir, kind);
    if (!mf) { console.log('FAIL nofile', packId); continue; }
    const src = fs.readFileSync(mf.file, 'utf8');
    const outName = packId.replace(/-/g, '_') + '.png';
    try {
      if (kind === 'anim') await shot(harnessAnim(src, mf.id), outName, { w: 960, h: 540 });
      else if (kind === 'viz') await shot(harnessViz(src, mf.id), outName, { w: 960, h: 220 });
      else if (kind === 'btheme') {
        const j = JSON.parse(src);
        await shot(harnessBtheme(j), outName, { w: 960, h: 540 });
      } else if (kind === 'theme') {
        const j = JSON.parse(src);
        // stary format JSON-a tła (blobs/dust/stars/viz) -> animowane tło (btheme harness)
        const isBg = j.blobs || j.dust || j.stars || j.viz;
        await shot(isBg ? harnessBtheme(j) : harnessTheme(j), outName, { w: 960, h: 540 });
      } else if (kind === 'ctheme') await shot(harnessCtheme(JSON.parse(src)), outName, { w: 760, h: 540 }); // legacy
      else if (kind === 'qtheme') await shot(appMock('queue', src), outName, { w: 1240, h: 780, sel: '#queuePanel' });
      else if (kind === 'ptheme') await shot(appMock('player', src), outName, { w: 1240, h: 780, sel: 'footer.player' });
      else if (kind === 'wtheme') await shot(harnessWtheme(src, mf.id), outName, { w: 720, h: 405, sel: '#card' });
      else console.log('SKIP kind', kind, packId);
    } catch (e) { console.log('FAIL shot', packId, e.message); }
  }
  app.quit();
}

app.whenReady().then(main).catch((e) => { console.error(e); app.quit(); });
