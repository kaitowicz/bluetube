'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { test, ok, equal, deepEqual } = require('./lib/harness');
const root = path.join(__dirname, '..');

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'vendor' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
};

test(89, 'static: wszystkie pliki JavaScript projektu mają poprawną składnię', () => {
  const files = [
    'main.js', 'preload.js', 'preload-mini.js', 'preload-overlay.js', 'start.js', 'patch-exe.js', 'discord.js',
    ...walk(path.join(root, 'main')).filter((f) => f.endsWith('.js')),
    ...walk(path.join(root, 'renderer')).filter((f) => f.endsWith('.js')),
    ...walk(path.join(root, 'tests')).filter((f) => f.endsWith('.js')),
    'tools/gen-mod-shots.js',
  ];
  const errors = [];
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8');
    try { new vm.Script(code, { filename: f }); } catch (err) { errors.push(`${path.relative(root, f)}: ${err.message}`); }
  }
  deepEqual(errors, [], `błędy składni:\n${errors.join('\n')}`);
});

test(90, 'static: konfiguracja Electrona w main.js jest bezpieczna (contextIsolation, sandbox, brak nodeIntegration)', () => {
  const code = read('main.js');
  ok(/contextIsolation:\s*true/.test(code), 'contextIsolation musi być true');
  ok(/nodeIntegration:\s*false/.test(code), 'nodeIntegration musi być false');
  ok(/sandbox:\s*true/.test(code), 'sandbox musi być true');
  ok(!/nodeIntegration:\s*true/.test(code), 'nie wolno włączać nodeIntegration');
  ok(!/contextIsolation:\s*false/.test(code), 'nie wolno wyłączać contextIsolation');
  ok(!/webSecurity:\s*false/.test(code), 'nie wolno wyłączać webSecurity');
  ok(!/allowRunningInsecureContent:\s*true/.test(code), 'nie wolno dopuszczać mieszanej treści');
  // nawigacja poza pliki aplikacji jest blokowana
  ok(code.includes("'will-navigate'") && code.includes('event.preventDefault()'), 'will-navigate musi blokować obce strony');
  ok(code.includes("'will-attach-webview'") && code.includes('preventDefault'), 'webview musi być zablokowany');
  ok(code.includes('setPermissionRequestHandler'), 'handler uprawnień musi istnieć');
  const perms = code.match(/ALLOWED_PERMISSIONS\s*=\s*new Set\(\[([^\]]*)\]\)/)?.[1] || '';
  equal(perms.replace(/['"\s]/g, ''), 'clipboard-sanitized-write', 'tylko clipboard może być dozwolony');
});

test(91, 'static: preload używa contextBridge i nie wycieka surowego ipcRenderer', () => {
  const preload = read('preload.js');
  const mini = read('preload-mini.js');
  for (const [name, code] of [['preload.js', preload], ['preload-mini.js', mini], ['preload-overlay.js', read('preload-overlay.js')]]) {
    ok(!code.includes('window.ipcRenderer'), `${name}: nie wolno wystawiać ipcRenderer`);
    ok(!/exposeInMainWorld\([^)]*ipcRenderer/.test(code), `${name}: nie wolno wystawiać ipcRenderer`);
    ok(!code.includes('nodeIntegration'), `${name}: brak nodeIntegration`);
    ok(code.includes('contextBridge.exposeInMainWorld'), `${name}: musi używać contextBridge`);
  }
  ok(/exposeInMainWorld\('ytmusic'/.test(preload));
  // każda funkcja preload.js mapuje wyłącznie na kanał 'yt:' / 'np:' / 'discord:' / 'mini:' / 'win:' / 'update:' / 'overlay:'
  const channels = [...preload.matchAll(/ipcRenderer\.(invoke|send)\('([^']+)'/g)].map((m) => m[2]);
  ok(channels.length > 30, 'preload powinien wystawiać API aplikacji');
  const allowed = /^(yt|np|discord|lastfm|mini|win|update|mods|overlay):/;
  const bad = channels.filter((c) => !allowed.test(c));
  deepEqual(bad, [], `nieoczekiwane kanały IPC w preload: ${bad.join(', ')}`);
  // każdy kanał invoke z preload ma handler w main.js lub main/*.js
  const mainSources = [read('main.js'), ...walk(path.join(root, 'main')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8'))].join('\n');
  const handlers = new Set([...mainSources.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]));
  const invokeChannels = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]);
  const missing = [...new Set(invokeChannels)].filter((c) => !handlers.has(c));
  deepEqual(missing, [], `kanały invoke bez handlera: ${missing.join(', ')}`);
});

test(92, 'static: package.json ma poprawny manifest, entrypoint i pliki build', () => {
  const pkg = JSON.parse(read('package.json'));
  equal(pkg.main, 'main.js');
  ok(exists(pkg.main));
  ok(/^\d+\.\d+\.\d+$/.test(pkg.version), `wersja nie jest semver: ${pkg.version}`);
  equal(pkg.license, 'AGPL-3.0-only');
  ok(pkg.scripts && pkg.scripts.start);
  ok(pkg.build && pkg.build.appId);
  for (const entry of pkg.build.files) {
    if (entry.includes('*')) continue;
    ok(exists(entry), `brak pliku z build.files: ${entry}`);
  }
  for (const entry of ['main/**/*', 'renderer/**/*', 'mods/**/*']) {
    ok(pkg.build.files.includes(entry), `build.files musi zawierać ${entry}`);
  }
  ok(pkg.dependencies['yt-music-node'], 'brak zależności yt-music-node');
  ok(pkg.dependencies['electron-updater'], 'brak zależności electron-updater');
  ok(exists('icon.ico') && exists('icon.png'), 'ikony muszą istnieć');
});

test(93, 'static: wszystkie mody wbudowane mają poprawne nazwy plików i JSON', () => {
  const modsDir = path.join(root, 'mods');
  const kinds = {
    themes: '.json', bthemes: '.json', cthemes: '.json', anims: '.js', vizs: '.js',
    wthemes: '.css', qthemes: '.css', pthemes: '.css', langs: '.json',
  };
  let count = 0;
  for (const [dir, ext] of Object.entries(kinds)) {
    const d = path.join(modsDir, dir);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      count++;
      ok(f.toLowerCase().endsWith(ext), `mods/${dir}/${f}: złe rozszerzenie (oczekiwano ${ext})`);
      const id = path.basename(f, ext);
      ok(/^[\w-]+$/.test(id), `mods/${dir}/${f}: id spoza [\\w-]`);
      if (ext === '.json') {
        let parsed;
        try { parsed = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (err) { throw new Error(`mods/${dir}/${f}: niepoprawny JSON — ${err.message}`); }
        ok(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `mods/${dir}/${f}: JSON musi być obiektem`);
      }
    }
  }
  ok(count > 0, 'wbudowane mody muszą istnieć');
  const manifestPath = path.join(root, '..', 'bluetube-mods', 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    ok(Array.isArray(manifest.mods), 'manifest modów musi mieć listę mods');
  }
});

test(94, 'static: index.html i strony renderera odwołują się tylko do lokalnych, istniejących plików', () => {
  const htmlFiles = ['renderer/index.html', 'renderer/nowplaying.html', 'renderer/mini.html'];
  for (const file of htmlFiles) {
    ok(exists(file), `brak ${file}`);
    const html = read(file);
    // brak skryptów z zewnętrznych domen
    const remoteScripts = [...html.matchAll(/<script[^>]+src=["'](https?:)?\/\/[^"']+/gi)];
    deepEqual(remoteScripts.map((m) => m[0]), [], `${file}: skrypty z zewnętrznych domen są zabronione`);
    const remoteLinks = [...html.matchAll(/<link[^>]+href=["'](https?:)?\/\/[^"']+/gi)].filter((m) => !/preconnect|fonts\.googleapis|fonts\.gstatic/.test(m[0]));
    deepEqual(remoteLinks.map((m) => m[0]), [], `${file}: zewnętrzne arkusiki są zabronione`);
    const refs = [...html.matchAll(/(?:src|href)=["']([^"'#?]+)["']/g)].map((m) => m[1])
      .filter((r) => !/^(https?:|data:|mailto:|javascript:|file:)/i.test(r) && !r.startsWith('/'));
    for (const ref of refs) {
      const resolved = path.resolve(root, 'renderer', ref);
      ok(fs.existsSync(resolved), `${file}: brak lokalnego zasobu ${ref}`);
    }
  }
});

test(95, 'static: krytyczne pliki renderera i modułów głównych istnieją i nie są puste', () => {
  const required = [
    'main.js', 'preload.js', 'preload-mini.js', 'start.js', 'discord.js',
    'main/mod-catalog.js', 'main/np-server.js', 'main/update-notes.js',
    'main/yt-auth.js', 'main/yt-library.js', 'main/yt-media.js', 'main/overlay.js',
    'preload-overlay.js', 'renderer/overlay.html', 'renderer/overlay.js', 'renderer/overlay.css',
    'renderer/app.js', 'renderer/settings.js', 'renderer/fx.js', 'renderer/i18n.js',
    'renderer/nowplaying.js', 'renderer/mini.js',
    'renderer/lib/cache.js', 'renderer/lib/duration.js', 'renderer/lib/equalizer.js',
    'renderer/lib/format.js', 'renderer/lib/theme.js',
    'renderer/index.html', 'renderer/nowplaying.html', 'renderer/mini.html',
    'renderer/styles.css', 'renderer/mini.css',
  ];
  const missing = required.filter((f) => !exists(f));
  deepEqual(missing, [], `brakujące pliki: ${missing.join(', ')}`);
  const empty = required.filter((f) => fs.statSync(path.join(root, f)).size < 20);
  deepEqual(empty, [], `podejrzanie puste pliki: ${empty.join(', ')}`);
});

test(96, 'static: kod aplikacji nie używa eval, new Function ani document.write', () => {
  const files = [
    'main.js', 'preload.js', 'preload-mini.js', 'discord.js', 'start.js',
    ...walk(path.join(root, 'main')).filter((f) => f.endsWith('.js')),
    ...walk(path.join(root, 'renderer')).filter((f) => f.endsWith('.js')),
  ];
  const problems = [];
  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (/\beval\s*\(/.test(code)) problems.push(`${rel}: eval(`);
    if (/new\s+Function\s*\(/.test(code)) problems.push(`${rel}: new Function(`);
    if (/document\.write\s*\(/.test(code)) problems.push(`${rel}: document.write(`);
  }
  deepEqual(problems, [], `niebezpieczne konstrukcje: ${problems.join(', ')}`);
});
