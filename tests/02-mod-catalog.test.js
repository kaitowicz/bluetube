'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const { execFile } = require('child_process');
const { test, ok, equal, deepEqual, rejects } = require('./lib/harness');
const { createZip } = require('./lib/zip');
const root = path.join(__dirname, '..');

const createModCatalog = require(path.join(root, 'main', 'mod-catalog.js'));
const internals = createModCatalog._internals;

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const write = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
const execFileAsync = promisify(execFile);

function setup(ops = {}) {
  const userData = ops.userData || tmp('bt-user-');
  const ipc = new Map();
  const events = [];
  const net = ops.net || { fetch: async () => { throw new Error('net wyłączony w teście'); } };
  const catalog = createModCatalog({
    getUserDataDir: () => userData,
    net,
    shell: { openPath: async () => '' },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    execFileAsync,
    getMainWindow: () => null,
    sendToMain: (ch, ...args) => events.push([ch, ...args]),
  });
  catalog.registerIpc({ handle: (ch, fn) => ipc.set(ch, fn) });
  const invoke = (ch, ...args) => ipc.get(ch)(null, ...args);
  return { catalog, userData, ipc, invoke, events };
}

test(7, 'mod-catalog: isUnsafeArchiveEntry blokuje zip-slip i absolutne ścieżki', () => {
  for (const bad of ['', null, '../a.txt', 'a/../../b.txt', '/etc/passwd', 'C:\\Windows\\x', 'c:/x', 'a\\..\\b', '..']) {
    ok(internals.isUnsafeArchiveEntry(bad), `powinno być odrzucone: ${JSON.stringify(bad)}`);
  }
  for (const good of ['a.txt', 'themes/x.json', 'a/./b.txt', 'folder\\sub\\file.css', '.hidden']) {
    ok(!internals.isUnsafeArchiveEntry(good), `powinno być dozwolone: ${JSON.stringify(good)}`);
  }
});

test(8, 'mod-catalog: isPrivateIp wykrywa sieci prywatne i pętle zwrotną', () => {
  for (const h of ['localhost', 'x.local', 'x.internal', '10.0.0.1', '127.0.0.1', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '169.254.1.1', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', 'fd12::1', '[::1]']) {
    ok(internals.isPrivateIp(h), `powinno być prywatne: ${h}`);
  }
  for (const h of ['8.8.8.8', '172.32.0.1', '172.15.0.1', 'github.com', '192.169.0.1', '1.1.1.1']) {
    ok(!internals.isPrivateIp(h), `nie powinno być prywatne: ${h}`);
  }
});

test(9, 'mod-catalog: isAllowedHost przepuszcza tylko GitHub i blokuje podróbki oraz prywatne adresy', () => {
  for (const h of ['github.com', 'www.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com',
    'kaitowicz.github.io', 'sub.raw.githubusercontent.com']) {
    ok(internals.isAllowedHost(h), `powinno być dozwolone: ${h}`);
  }
  for (const h of ['', 'evil.com', 'github.com.evil.com', 'evilgithub.com', 'raw.githubusercontent.com.evil.com',
    '127.0.0.1', 'localhost', 'github.com@evil.com', 'kaitowicz.github.io.evil.com']) {
    ok(!internals.isAllowedHost(h), `nie powinno być dozwolone: ${h}`);
  }
});

test(10, 'mod-catalog: jsonThemeKind klasyfikuje btheme/theme i odrzuca śmieci', () => {
  equal(internals.jsonThemeKind({ blobs: [] }), 'btheme');
  equal(internals.jsonThemeKind({ stars: true }), 'btheme');
  equal(internals.jsonThemeKind({ viz: 1 }), 'btheme');
  equal(internals.jsonThemeKind({ dust: 1 }), 'btheme');
  equal(internals.jsonThemeKind({ colors: { accent: '#fff' } }), 'theme');
  equal(internals.jsonThemeKind({ vars: { '--x': '1' } }), 'theme');
  equal(internals.jsonThemeKind({ accent: '#abc' }), 'theme');
  equal(internals.jsonThemeKind({ primary: '#aabbcc' }), 'theme');
  equal(internals.jsonThemeKind({ main: '#123456' }), 'theme');
  equal(internals.jsonThemeKind({}), null);
  equal(internals.jsonThemeKind(null), null);
  equal(internals.jsonThemeKind([]), null);
  equal(internals.jsonThemeKind({ name: 'nic' }), null);
  equal(internals.jsonThemeKind({ accent: 'czerwony' }), null);
});

test(11, 'mod-catalog: collectModFiles zbiera pliki z podkatalogów do właściwych kategorii', () => {
  const dir = tmp('bt-collect-');
  write(path.join(dir, 'pack', 'themes', 'a.json'), '{}');
  write(path.join(dir, 'pack', 'bthemes', 'b.json'), '{}');
  write(path.join(dir, 'anims', 'c.js'), 'drawMod_x');
  write(path.join(dir, 'vizs', 'd.js'), 'drawViz_x');
  write(path.join(dir, 'wthemes', 'e.css'), '');
  write(path.join(dir, 'qthemes', 'f.css'), '');
  write(path.join(dir, 'pthemes', 'g.css'), '');
  write(path.join(dir, 'cthemes', 'h.json'), '{}');
  write(path.join(dir, 'langs', 'pl.json'), '{}');
  write(path.join(dir, 'themes', 'zly.txt'), 'x');
  write(path.join(dir, 'inne', 'x.json'), '{}');
  write(path.join(dir, 'themes', 'noext'), '{}');
  const out = internals.collectModFiles(dir);
  equal(out.themes.length, 1);
  equal(out.bthemes.length, 1);
  equal(out.anims.length, 1);
  equal(out.vizs.length, 1);
  equal(out.wthemes.length, 1);
  equal(out.qthemes.length, 1);
  equal(out.pthemes.length, 1);
  equal(out.cthemes.length, 1);
  equal(out.langs.length, 1);
  ok(out.themes[0].endsWith('a.json'));
});

test(12, 'mod-catalog: scanMods skanuje wbudowane i użytkowe mody, nadpisuje po id i pomija złe nazwy', () => {
  const { catalog, userData } = setup();
  const modsRoot = path.join(userData, 'mods');
  write(path.join(modsRoot, 'themes', 'custom.json'), JSON.stringify({ name: 'Custom Theme', colors: { accent: '#112233' } }));
  write(path.join(modsRoot, 'bthemes', 'bg.json'), JSON.stringify({ name: 'BG', blobs: [1] }));
  write(path.join(modsRoot, 'anims', 'testanim.js'), 'drawMod_x');
  write(path.join(modsRoot, 'wthemes', 'glass.css'), '/* name: Glass W */\n[data-theme] {}');
  write(path.join(modsRoot, 'themes', 'broken.json'), '{ to nie json');
  write(path.join(modsRoot, 'themes', 'zla nazwa.json'), '{}');
  write(path.join(modsRoot, 'themes', 'zle!@#.json'), '{}');
  write(path.join(modsRoot, 'langs', 'pl.json'), JSON.stringify({ name: 'Polski', strings: { a: 'b' } }));
  const list = catalog.scanMods(true);
  const find = (kind, id) => list.find((m) => m.kind === kind && m.id === id);
  deepEqual(find('theme', 'custom'), { kind: 'theme', id: 'custom', name: 'Custom Theme', path: path.join(modsRoot, 'themes', 'custom.json'), priority: 1 });
  ok(find('btheme', 'bg'), 'btheme musi być w liście');
  ok(find('anim', 'testanim'));
  equal(find('wtheme', 'glass')?.name, 'Glass W');
  equal(find('lang', 'pl')?.name, 'Polski');
  ok(find('theme', 'broken'), 'uszkodzony JSON nadal widoczny jako mod o nazwie z id');
  ok(!list.some((m) => m.id.includes('zla')), 'id ze spacją musi być pominięte');
  ok(list.some((m) => m.kind === 'btheme' && m.id === 'ocean') || list.some((m) => m.kind === 'theme' && m.id === 'ocean'),
    'wbudowany mod ocean musi być zeskanowany');
  // sortowanie: kind, potem id
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    ok(a.kind < b.kind || (a.kind === b.kind && a.id <= b.id), `lista nie jest posortowana: ${a.kind}:${a.id} > ${b.kind}:${b.id}`);
  }
});

test(13, 'mod-catalog: wthemesCss skleja motywy widgetu i odświeża się po invalidate', () => {
  const { catalog, userData } = setup();
  write(path.join(userData, 'mods', 'wthemes', 'a.css'), '[data-theme="a"]{color:red}');
  write(path.join(userData, 'mods', 'wthemes', 'b.css'), '[data-theme="b"]{color:blue}');
  catalog.invalidate();
  const css = catalog.wthemesCss();
  ok(css.includes('/* a */'));
  ok(css.includes('[data-theme="a"]{color:red}'));
  ok(css.includes('[data-theme="b"]{color:blue}'));
  write(path.join(userData, 'mods', 'wthemes', 'c.css'), '[data-theme="c"]{color:green}');
  ok(!catalog.wthemesCss().includes('color:green'), 'wynik jest cache-owany do invalidate');
  catalog.invalidate();
  ok(catalog.wthemesCss().includes('color:green'), 'po invalidate nowy plik jest w CSS');
});

test(14, 'mod-catalog: mods:read nie pozwala wyjść poza katalogi modów', async () => {
  const { invoke, userData } = setup();
  const good = path.join(userData, 'mods', 'themes', 'x.json');
  write(good, '{"a":1}');
  equal(await invoke('mods:read', good), '{"a":1}');
  equal(await invoke('mods:read', path.join(userData, 'mods', 'themes', 'brak.json')), null);
  equal(await invoke('mods:read', path.resolve(userData, '..', 'tajne.txt')), null);
  equal(await invoke('mods:read', path.join(userData, 'mods', '..', '..', 'main.js')), null);
  equal(await invoke('mods:read', path.join(root, 'package.json')), null);
  equal(await invoke('mods:read', ''), null);
  equal(await invoke('mods:read', null), null);
  equal(await invoke('mods:read', path.join(userData, 'mods', 'themes', '..', '..', 'account.json')), null);
  // plik wbudowany wolno czytać
  const builtin = path.join(root, 'mods', 'themes', 'ocean.json');
  ok(typeof (await invoke('mods:read', builtin)) === 'string');
});

test(15, 'mod-catalog: mods:remove usuwa tylko mody użytkownika, wbudowanych nie tyka', async () => {
  const { invoke, userData, events } = setup();
  const builtin = path.join(root, 'mods', 'themes', 'ocean.json');
  ok(fs.existsSync(builtin));
  equal(await invoke('mods:remove', builtin), false, 'nie wolno usunąć moda wbudowanego');
  ok(fs.existsSync(builtin), 'plik wbudowany musi istnieć');
  const userMod = path.join(userData, 'mods', 'themes', 'mine.json');
  write(userMod, '{}');
  equal(await invoke('mods:remove', userMod), true);
  ok(!fs.existsSync(userMod));
  ok(events.some((e) => e[0] === 'mods:changed'), 'mods:changed musi zostać wysłane');
  equal(await invoke('mods:remove', path.join(userData, 'account.json')), false);
  equal(await invoke('mods:remove', ''), false);
});

test(16, 'mod-catalog: importModZip instaluje poprawne mody, błędne zgłasza w errors', async () => {
  const { catalog, userData, events } = setup();
  const zipPath = path.join(tmp('bt-zip-'), 'pack.zip');
  fs.writeFileSync(zipPath, createZip([
    { name: 'manifest.toml', data: 'name = "Moja Paczka"\nversion = "1.2.3"\n' },
    { name: 'themes/valid.json', data: JSON.stringify({ name: 'V', colors: { accent: '#123456' } }) },
    { name: 'bthemes/bg.json', data: JSON.stringify({ name: 'BG', blobs: [] }) },
    { name: 'anims/good.js', data: 'function drawMod_x(){}' },
    { name: 'anims/bad.js', data: 'function nic(){}' },
    { name: 'vizs/good.js', data: 'function drawViz_x(){}' },
    { name: 'wthemes/good.css', data: '[data-theme="x"]{}' },
    { name: 'qthemes/good.css', data: '.q{}' },
    { name: 'pthemes/good.css', data: '.p{}' },
    { name: 'langs/pl.json', data: JSON.stringify({ strings: { a: 'b' } }) },
    { name: 'langs/zl.json', data: JSON.stringify({ name: 'bez strings' }) },
    { name: 'themes/garbage.json', data: '{ zly json' },
    { name: 'README.txt', data: 'opis' },
  ]));
  const res = await catalog.importModZip(zipPath);
  equal(res.ok, true);
  equal(res.themes, 1);
  equal(res.bthemes, 1);
  equal(res.anims, 1);
  equal(res.vizs, 1);
  equal(res.wthemes, 1);
  equal(res.qthemes, 1);
  equal(res.pthemes, 1);
  equal(res.langs, 1);
  equal(res.pack?.name, 'Moja Paczka');
  equal(res.pack?.version, '1.2.3');
  ok(res.errors.some((e) => e.includes('bad.js') && e.includes('drawMod_')), 'brak drawMod_ w błędach');
  ok(res.errors.some((e) => e.includes('zl.json') && e.includes('strings')), 'brak strings w błędach');
  ok(res.errors.some((e) => e.includes('garbage.json')), 'uszkodzony JSON w błędach');
  ok(fs.existsSync(path.join(userData, 'mods', 'themes', 'valid.json')));
  ok(fs.existsSync(path.join(userData, 'mods', 'bthemes', 'bg.json')));
  ok(fs.existsSync(path.join(userData, 'mods', 'langs', 'pl.json')));
  ok(!fs.existsSync(path.join(userData, 'mods', 'anims', 'bad.js')), 'błędny anim nie może być zainstalowany');
  ok(events.some((e) => e[0] === 'mods:changed'));
  const list = catalog.scanMods(true);
  ok(list.some((m) => m.kind === 'theme' && m.id === 'valid'));
  ok(list.some((m) => m.kind === 'lang' && m.id === 'pl'));
});

test(17, 'mod-catalog: importModZip odrzuca archiwum zip-slip bez zapisu plików', async () => {
  const { catalog, userData } = setup();
  const zipPath = path.join(tmp('bt-zip-'), 'evil.zip');
  fs.writeFileSync(zipPath, createZip([
    { name: '../evil.txt', data: 'zło' },
    { name: 'themes/ok.json', data: JSON.stringify({ colors: { accent: '#fff' } }) },
  ]));
  const res = await catalog.importModZip(zipPath);
  equal(res.ok, false);
  ok(res.errors.some((e) => /niebezpieczna ścieżka/.test(e)), `brak komunikatu o niebezpiecznej ścieżce: ${res.errors}`);
  ok(!fs.existsSync(path.join(userData, 'mods', 'themes', 'ok.json')), 'nic nie może zostać zainstalowane');
  ok(!fs.existsSync(path.join(userData, 'evil.txt')));
});

test(18, 'mod-catalog: importModZip zwraca ok:false dla pustej paczki i odrzuca paczkę bez plików modów', async () => {
  const { catalog } = setup();
  const zipPath = path.join(tmp('bt-zip-'), 'empty.zip');
  fs.writeFileSync(zipPath, createZip([{ name: 'README.txt', data: 'nic' }]));
  const res = await catalog.importModZip(zipPath);
  equal(res.ok, false);
  equal(res.themes + res.bthemes + res.anims + res.vizs + res.wthemes + res.qthemes + res.pthemes + res.langs, 0);
  // uszkodzony plik zip
  const badPath = path.join(tmp('bt-zip-'), 'bad.zip');
  fs.writeFileSync(badPath, 'to nie zip');
  const bad = await catalog.importModZip(badPath);
  equal(bad.ok, false);
  ok(bad.errors.length > 0, 'uszkodzony zip musi mieć błąd');
});

test(19, 'mod-catalog: mods:import-url waliduje protokół, host, przekierowanie i błędy HTTP', async () => {
  let fetchImpl = async () => ({ ok: false, status: 404, url: '', headers: { get: () => '0' } });
  const { invoke } = setup({ net: { fetch: (u, o) => fetchImpl(u, o) } });
  equal((await invoke('mods:import-url', 'nie url')).ok, false);
  equal((await invoke('mods:import-url', 'ftp://github.com/a.zip')).error, 'dozwolone tylko http(s)');
  ok((await invoke('mods:import-url', 'file:///C:/x.zip')).ok === false);
  ok(/allowlisty/.test((await invoke('mods:import-url', 'https://evil.com/a.zip')).error));
  ok(/allowlisty/.test((await invoke('mods:import-url', 'https://127.0.0.1/a.zip')).error));
  ok(/allowlisty/.test((await invoke('mods:import-url', 'https://github.com.evil.com/a.zip')).error));
  equal((await invoke('mods:import-url', 'https://github.com/a.zip')).error, 'HTTP 404');
  // przekierowanie na obcy host
  fetchImpl = async () => ({ ok: true, status: 200, url: 'https://evil.com/paczka.zip', headers: { get: () => '0' } });
  const redirect = await invoke('mods:import-url', 'https://github.com/a.zip');
  equal(redirect.ok, false);
  equal(redirect.error, 'przekierowanie na niedozwolony host');
});
