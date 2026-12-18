'use strict';
const path = require('path');
const { test, ok, equal, deepEqual } = require('./lib/harness');
const { loadScripts, createDocument } = require('./lib/env');
const root = path.join(__dirname, '..');
const THEME = path.join(root, 'renderer', 'lib', 'theme.js');
const rel = path.relative(root, THEME).replace(/\\/g, '/');

function setup(ops = {}) {
  let settings = { appearance: { theme: ops.themeId ?? '' } };
  const document = createDocument();
  const cssVars = {};
  document.documentElement.style = {
    setProperty: (name, value) => { cssVars[name] = value; },
    removeProperty: (name) => { delete cssVars[name]; },
  };
  const modsCalls = [];
  const mods = ops.mods || { 'theme-x': JSON.stringify({ colors: { accent: '#336699' } }) };
  const env = loadScripts([rel], {
    document,
    globals: {
      getSettings: () => settings,
      ytmusic: {
        mods: {
          list: async () => {
            modsCalls.push('list');
            return Object.keys(mods).map((id) => ({ kind: 'theme', id, path: `/mods/${id}.json` }));
          },
          read: async (p) => {
            modsCalls.push(`read:${p}`);
            const id = p.match(/\/([^/]+)\.json$/)?.[1];
            return mods[id];
          },
        },
      },
    },
  });
  return { env, cssVars, modsCalls, setTheme: (id) => { settings = { appearance: { theme: id } }; } };
}

test(76, 'theme: hexRgb i colorToRgb normalizują HEX i rgb/rgba do "r,g,b"', () => {
  const { env } = setup();
  equal(env.hexRgb('#fff'), '255,255,255');
  equal(env.hexRgb('#abc'), '170,187,204');
  equal(env.hexRgb('#aabbcc'), '170,187,204');
  equal(env.hexRgb('#aabbccdd'), '170,187,204');
  equal(env.hexRgb('#abcd'), '170,187,204');
  equal(env.hexRgb('#GGG'), null);
  equal(env.hexRgb('336699'), null);
  equal(env.hexRgb(''), null);
  equal(env.hexRgb(null), null);
  equal(env.colorToRgb('  #123456  '), '18,52,86');
  equal(env.colorToRgb('rgb(10, 20, 30)'), '10,20,30');
  equal(env.colorToRgb('rgba(300, -5, 20.6, 0.5)'), '255,0,21');
  equal(env.colorToRgb('rgb(1,2)'), null);
  equal(env.colorToRgb('hsl(0,0%,0%)'), null);
  equal(env.colorToRgb(''), null);
});

test(77, 'theme: normalizeHex i shadeHex liczą jasne/ciemne odcienie poprawnie', () => {
  const { env } = setup();
  equal(env.normalizeHex('#abc'), '#aabbcc');
  equal(env.normalizeHex('#ABCDEF'), '#ABCDEF');
  equal(env.normalizeHex('#11223344'), '#112233');
  equal(env.normalizeHex('abc'), null);
  equal(env.normalizeHex('#xyz'), null);
  equal(env.shadeHex('#ffffff', 1), '#ffffff');
  equal(env.shadeHex('#000000', 1), '#ffffff');
  equal(env.shadeHex('#000000', -0.5), '#000000');
  equal(env.shadeHex('#808080', 0.5), '#c0c0c0');
  equal(env.shadeHex('#808080', -0.5), '#404040');
  equal(env.shadeHex('zle', 0), '#000000');
});

test(78, 'theme: cleanThemeKey mapuje aliasy i czyści niebezpieczne znaki', () => {
  const { env } = setup();
  equal(env.cleanThemeKey('Primary'), 'blue');
  equal(env.cleanThemeKey('primary-2'), 'blue-2');
  equal(env.cleanThemeKey('main2'), 'blue-2');
  equal(env.cleanThemeKey('secondary'), 'accent2');
  equal(env.cleanThemeKey('Highlight'), 'accent');
  equal(env.cleanThemeKey('background-2'), 'bg-2');
  equal(env.cleanThemeKey('A B!@#$%'), 'ab');
  equal(env.cleanThemeKey('accent_hi'), 'accent_hi');
  equal(env.cleanThemeKey(null), '');
  ok(!/[^a-z0-9_-]/.test(env.cleanThemeKey('--zły klucz<>')));
});

test(79, 'theme: refreshTheme nakłada kolory, liczy pochodne i inne warianty', async () => {
  const mod = {
    'theme-x': JSON.stringify({
      accent: '#ff0000',
      primary: '#336699',
      colors: { secondary: '#00ff00', Custom_Key: '#010203', 'zły klucz!': '#111111' },
      vars: { 'my-var': '10px', '--direct': 'red' },
    }),
  };
  const { env, cssVars } = setup({ themeId: 'theme-x', mods: mod });
  await env.refreshTheme();
  equal(cssVars['--accent'], '#ff0000');
  equal(cssVars['--accent-rgb'], '255,0,0');
  equal(cssVars['--accent-hi'], env.shadeHex('#ff0000', 0.35));
  equal(cssVars['--accent-hi-rgb'], env.colorToRgb(env.shadeHex('#ff0000', 0.35)));
  equal(cssVars['--accent2'], '#00ff00', 'jawny accent2 ma pierwszeństwo przed wyliczonym');
  equal(cssVars['--violet'], '#00ff00');
  equal(cssVars['--violet-rgb'], '0,255,0');
  equal(cssVars['--blue'], '#336699');
  equal(cssVars['--blue-rgb'], '51,102,153');
  equal(cssVars['--blue-2'], env.shadeHex('#336699', 0.18));
  equal(cssVars['--blue2-rgb'], env.colorToRgb(env.shadeHex('#336699', 0.18)));
  equal(cssVars['--blue-deep'], env.shadeHex('#336699', -0.28));
  equal(cssVars['--blue-mid'], env.shadeHex('#336699', -0.12));
  equal(cssVars['--custom_key'], '#010203');
  equal(cssVars['--zyklucz'], '#111111');
  equal(cssVars['--my-var'], '10px');
  equal(cssVars['--direct'], 'red');
});

test(80, 'theme: refreshTheme bierze tylko accent i wylicza z niego blue', async () => {
  const mod = { 'theme-a': JSON.stringify({ colors: { accent: '#0000ff' } }) };
  const { env, cssVars } = setup({ themeId: 'theme-a', mods: mod });
  await env.refreshTheme();
  equal(cssVars['--accent'], '#0000ff');
  equal(cssVars['--blue'], env.shadeHex('#0000ff', -0.18));
  equal(cssVars['--blue-2'], env.shadeHex('#0000ff', 0.18));
  equal(cssVars['--blue-deep'], env.shadeHex('#0000ff', -0.38));
  equal(cssVars['--blue-mid'], env.shadeHex('#0000ff', -0.28));
  equal(cssVars['--blue2-rgb'], env.colorToRgb(env.shadeHex('#0000ff', 0.18)));
});

test(81, 'theme: refreshTheme cache-uje odczyt moda, czyści zmienne i reaguje na brak motywu', async () => {
  const mods = {
    'theme-x': JSON.stringify({ colors: { accent: '#112233', primary: '#445566' }, vars: { '--custom-x': '1px' } }),
    'theme-y': JSON.stringify({ colors: { accent: '#abcdef' } }),
  };
  const { env, cssVars, modsCalls, setTheme } = setup({ themeId: 'theme-x', mods });
  await env.refreshTheme();
  const listCalls1 = modsCalls.filter((c) => c === 'list').length;
  equal(listCalls1, 1);
  equal(cssVars['--accent'], '#112233');
  // drugi refresh w TTL — bez ponownego list/read
  await env.refreshTheme();
  equal(modsCalls.filter((c) => c === 'list').length, 1);
  // zmiana motywu w ustawieniach — stary cache id nie pasuje, pobiera nowy
  setTheme('theme-y');
  await env.refreshTheme();
  equal(cssVars['--accent'], '#abcdef');
  equal(cssVars['--custom-x'], undefined, 'stare zmienne z vars muszą zniknąć po clearThemeVars');
  equal(cssVars['--blue'], env.shadeHex('#abcdef', -0.18), 'blue musi być przeliczone dla nowego accent');
  // brak motywu — czyści wszystko i resetuje cache
  setTheme('');
  await env.refreshTheme();
  deepEqual(cssVars, {});
  const before = modsCalls.length;
  await env.refreshTheme();
  equal(modsCalls.length, before, 'pusty motyw nie czyta modów');
  // nieznany/uszkodzony mod nie wywala i nie ustawia śmieci
  setTheme('brak');
  await env.refreshTheme();
  deepEqual(cssVars, {});
  const broken = setup({ themeId: 'theme-z', mods: { 'theme-z': '{ zle' } });
  await broken.env.refreshTheme();
  deepEqual(broken.cssVars, {});
  // mod bez kolorów i vars
  const emptyMod = setup({ themeId: 'theme-e', mods: { 'theme-e': JSON.stringify({ name: 'nic' }) } });
  await emptyMod.env.refreshTheme();
  deepEqual(emptyMod.cssVars, {});
});
