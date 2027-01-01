/* Buduje pełne zestawy motywów (8 nowych) + nakładki w grach dla starych rodzin.
 * Wynik: mod-packs/<kind>-<id>.zip. Opisy zapisuje w .packsrc/descs.json.
 * Uruchomienie: node .packsrc/build-sets.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { THEMES, OLD } = require('./gen/data');
const { themeJson, bthemeJson, qthemeCss, pthemeCss, wthemeCss, othemeCss } = require('./gen/css');
const { animJs, vizJs } = require('./gen/js');

const ROOT = path.resolve(__dirname, '..');
const PACKS = path.join(ROOT, 'mod-packs');
const descs = {};

const pack = (zipName, kind, name, entries) => {
  const tmp = path.join(os.tmpdir(), 'bt-set-' + zipName.replace(/\W+/g, '_'));
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const { dir, file, content } of entries) {
    fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    fs.writeFileSync(path.join(tmp, dir, file), content, 'utf8');
  }
  fs.writeFileSync(path.join(tmp, 'manifest.toml'),
    `name = "${name}"\nversion = "1.0.0"\nauthor = "bluetube"\nkind = "${kind}"\n`, 'utf8');
  const zipPath = path.join(PACKS, zipName);
  fs.rmSync(zipPath, { force: true });
  const q = (s) => s.replace(/'/g, "''");
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${q(path.join(tmp, '*'))}' -DestinationPath '${q(zipPath)}' -Force`], { windowsHide: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('packed', zipName);
};

const sets = [
  ['theme', 'themes', '.json', (t) => themeJson(t.id, t.name, t.p, t.p.radius), (t) => `Pełna paleta interfejsu — ${t.desc}.`],
  ['btheme', 'bthemes', '.json', (t) => bthemeJson(t.id, t.name, t.p), (t) => `Paleta animowanego tła — ${t.desc}.`],
  ['anim', 'anims', '.js', (t) => animJs(t.id, t), (t) => t.adesc],
  ['viz', 'vizs', '.js', (t) => vizJs(t.id, t), (t) => t.vdesc],
  ['qtheme', 'qthemes', '.css', (t) => qthemeCss(t.id, t.name, t.p, t.qdesc), (t) => `Motyw kolejki — ${t.qdesc} (CSS).`],
  ['ptheme', 'pthemes', '.css', (t) => pthemeCss(t.id, t.name, t.p, t.pdesc), (t) => `Motyw paska odtwarzacza — ${t.pdesc} (CSS).`],
  ['wtheme', 'wthemes', '.css', (t) => wthemeCss(t.id, t.name, t.p, t.wdesc), (t) => `Motyw widgetu OBS — ${t.wdesc} (CSS).`],
];

// nie nadpisujemy paczek, które już są na Modhubie (te same id)
const REPO_PACKS = path.resolve(ROOT, '..', 'bluetube-mods', 'packs');
const taken = new Set(fs.existsSync(REPO_PACKS) ? fs.readdirSync(REPO_PACKS) : []);
const skipped = [];

for (const t of THEMES) {
  for (const [kind, dir, ext, make, describe] of sets) {
    const name = `${kind}-${t.id}.zip`;
    if (taken.has(name)) { skipped.push(name); continue; }
    pack(name, kind, t.name, [{ dir, file: t.id + ext, content: make(t) }]);
    descs[`${kind}-${t.id}`] = { kind, name: t.name, desc: describe(t) };
  }
}

for (const t of OLD) {
  const name = `otheme-${t.id}.zip`;
  if (taken.has(name)) { skipped.push(name); continue; }
  pack(name, 'otheme', t.name, [
    { dir: 'othemes', file: `${t.id}.css`, content: othemeCss(t.id, t.name, t.p, t.desc, t.deco) },
  ]);
  descs[name.replace(/\.zip$/, '')] = { kind: 'otheme', name: t.name, desc: `Motyw nakładki w grach — ${t.desc} (CSS).` };
}
if (skipped.length) console.log('pominięte (już są na Modhubie):', skipped.join(', '));

// opisy 8 nowych nakładek (zbudowanych w build-mods.js)
for (const t of THEMES) {
  descs[`otheme-${t.id}`] = { kind: 'otheme', name: t.name, desc: `Motyw nakładki w grach — ${t.desc} (CSS).` };
}

fs.writeFileSync(path.join(__dirname, 'descs.json'), JSON.stringify(descs, null, 1) + '\n');
console.log('opisów:', Object.keys(descs).length);
