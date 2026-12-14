/* bluetube music — motyw UI z modów JSON: kolory -> zmienne CSS (globalne: refreshTheme) */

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

// cache odczytu moda: refreshTheme leci przy starcie, po zmianie modów i po
// wejściu w Ustawienia — bez cache to 2 wywołania IPC + parsowanie JSON za każdym razem
let themeCache = { at: 0, id: '', json: null };
const THEME_CACHE_TTL = 5000;

async function readThemeJson(id) {
  if (themeCache.id === id && Date.now() - themeCache.at < THEME_CACHE_TTL) return themeCache.json;
  let json = null;
  try {
    const mods = (await window.ytmusic?.mods?.list?.()) || [];
    const m = mods.find((x) => x.kind === 'theme' && x.id === id);
    if (m) json = JSON.parse((await window.ytmusic.mods.read(m.path)) || 'null');
  } catch (_) {}
  themeCache = { at: Date.now(), id, json };
  return json;
}

async function refreshTheme() {
  clearThemeVars();
  const want = window.getSettings?.().appearance?.theme || '';
  if (!want) { themeCache = { at: 0, id: '', json: null }; return; }
  const j = await readThemeJson(want);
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
