/* Wysyła paczki z listy .packsrc/descs.json na Modhub (lokalne repo ../bluetube-mods):
 *  packs/<id>.zip, screenshots/<kind>_<id>.png (ze znakiem wodnym),
 *  shots/<id>.webp i wpis w manifest.json.
 * Nie robi commit/push.
 * Uruchomienie: node .packsrc/sync-modhub.js
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const REPO = path.resolve(ROOT, '..', 'bluetube-mods');
const BASE = 'https://raw.githubusercontent.com/kaitowicz/bluetube-mods/main';
const WM = path.join(ROOT, 'bluetube_WATERMARK_FOR_MODS.svg');

const descs = JSON.parse(fs.readFileSync(path.join(__dirname, 'descs.json'), 'utf8'));
const PACKS = Object.entries(descs).map(([id, v]) => [id, v.kind, v.name, v.desc]);

(async () => {
  const wmBuf = await sharp(fs.readFileSync(WM), { density: 300 }).resize(112, 112).png().toBuffer();
  for (const dir of ['packs', 'screenshots', 'shots']) fs.mkdirSync(path.join(REPO, dir), { recursive: true });
  const missingShots = [];

  for (const [id, kind, name, desc] of PACKS) {
    const zip = path.join(ROOT, 'mod-packs', id + '.zip');
    if (!fs.existsSync(zip)) { console.log('BRAK', zip); continue; }
    fs.copyFileSync(zip, path.join(REPO, 'packs', id + '.zip'));

    const shotName = id.replace('-', '_') + '.png';
    const shotSrc = path.join(ROOT, 'mods-screenshots', shotName);
    if (fs.existsSync(shotSrc)) {
      const png = await sharp(shotSrc).composite([{ input: wmBuf, left: 10, top: 30 }]).png().toBuffer();
      fs.writeFileSync(path.join(REPO, 'screenshots', shotName), png);
      await sharp(png).webp({ quality: 82 }).toFile(path.join(REPO, 'shots', id + '.webp'));
    } else {
      missingShots.push(shotName);
    }
  }
  console.log('synced paczek:', PACKS.length, missingShots.length ? 'brak podglądów: ' + missingShots.join(', ') : 'wszystkie z podglądem');

  const mp = path.join(REPO, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  const ids = new Set(PACKS.map((p) => p[0]));
  m.mods = m.mods.filter((x) => !/-ellen$/.test(x.id) && !ids.has(x.id));
  for (const [id, kind, name, desc] of PACKS) {
    m.mods.push({
      id, kind, name, desc, version: '1.0.0', file: id + '.zip',
      url: `${BASE}/packs/${id}.zip`,
      shot: `${BASE}/shots/${id}.webp`,
    });
  }
  m.mods.sort((a, b) => a.id.localeCompare(b.id));
  fs.writeFileSync(mp, JSON.stringify(m, null, 1) + '\n');
  console.log('manifest mods:', m.mods.length);
})();
