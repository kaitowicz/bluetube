/ * Buduje paczki modów z .packsrc:
 *  - nowe motywy nakładki (.packsrc/othemes/src/*.css + .packsrc/othemes/assets/*.svg)
 * W plikach źródłowych {{svg:nazwa.svg}} jest zamieniane na data URI (obraz wbudowany).
 * Wynik: mod-packs/<kind>-<id>.zip (tylko paczki — nic nie trafia do mods/)
 * Uruchomienie: node .packsrc/build-mods.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PACKS = path.join(ROOT, 'mod-packs');

const MIME = { '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };
const dataUri = (file) => {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') {
    const raw = fs.readFileSync(file, 'utf8').replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim();
    return 'data:image/svg+xml,' + encodeURIComponent(raw);
  }
  return `data:${MIME[ext] || 'application/octet-stream'};base64,` + fs.readFileSync(file).toString('base64');
};

const expand = (text, assetDir) =>
  text.replace(/\{\{(?:svg|img):([\w\-./]+)\}\}/g, (_, rel) => dataUri(path.join(assetDir, rel)));

const pack = (zipName, kind, name, entries) => {
  const tmp = path.join(os.tmpdir(), 'bt-pack-' + zipName.replace(/\W+/g, '_'));
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const files = [];
  for (const { dir, file, content } of entries) {
    fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    fs.writeFileSync(path.join(tmp, dir, file), content, 'utf8');
    files.push(`${dir}/${file}`);
  }
  fs.writeFileSync(path.join(tmp, 'manifest.toml'),
    `name = "${name}"\nversion = "1.0.0"\nauthor = "bluetube"\nkind = "${kind}"\n`, 'utf8');
  files.push('manifest.toml');
  const zipPath = path.join(PACKS, zipName);
  fs.rmSync(zipPath, { force: true });
  const q = (p) => p.replace(/'/g, "''");
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${q(path.join(tmp, '*'))}' -DestinationPath '${q(zipPath)}' -Force`], { windowsHide: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('packed', zipName);
};

/* ---------- nowe motywy nakładki w grach ---------- */
const OT = path.join(__dirname, 'othemes');
const OT_SRC = path.join(OT, 'src');
const OT_ASSETS = path.join(OT, 'assets');
if (fs.existsSync(OT_SRC)) {
  for (const f of fs.readdirSync(OT_SRC).filter((x) => x.endsWith('.css')).sort()) {
    const id = f.replace(/\.css$/, '');
    const raw = fs.readFileSync(path.join(OT_SRC, f), 'utf8');
    const name = (raw.match(/\/\*\s*name\s*:\s*([^*]+?)\s*\*\//) || [])[1] || id;
    pack(`otheme-${id}.zip`, 'otheme', name.trim(), [
      { dir: 'othemes', file: `${id}.css`, content: expand(raw, OT_ASSETS) },
    ]);
  }
}
