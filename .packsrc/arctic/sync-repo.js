const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const LATEST = path.resolve(__dirname, '..', '..');
const REPO = path.resolve(LATEST, '../bluetube-mods');

const packs = [
  { id: 'btheme-glacier', kind: 'btheme', name: 'Glacier', desc: 'Paleta kolorów animowanego tła (blobs/dust/stars/viz).', zip: 'btheme-glacier.zip', png: 'btheme_glacier.png' },
  { id: 'theme-frost', kind: 'theme', name: 'Frost', desc: 'Pełna paleta kolorów interfejsu — JSON z polami colors/vars.', zip: 'theme-frost.zip', png: 'theme_frost.png' },
  { id: 'anim-borealis', kind: 'anim', name: 'Borealis', desc: 'Animacja tła — plik JS z funkcją drawMod_<id>.', zip: 'anim-borealis.zip', png: 'anim_borealis.png' },
  { id: 'viz-prism', kind: 'viz', name: 'Prism', desc: 'Styl wizualizera — plik JS z funkcją drawViz_<id>.', zip: 'viz-prism.zip', png: 'viz_prism.png' },
  { id: 'wtheme-borealis', kind: 'wtheme', name: 'Borealis', desc: 'Motyw widgetu Now Playing dla OBS — CSS z data-theme.', zip: 'wtheme-borealis.zip', png: 'wtheme_borealis.png' },
  { id: 'qtheme-glacier', kind: 'qtheme', name: 'Glacier', desc: 'Własny wygląd panelu kolejki — czysty CSS (mods/qthemes).', zip: 'qtheme-glacier.zip', png: 'qtheme_glacier.png' },
  { id: 'ptheme-glacier', kind: 'ptheme', name: 'Glacier', desc: 'Własny układ dolnego paska odtwarzacza — czysty CSS (mods/pthemes).', zip: 'ptheme-glacier.zip', png: 'ptheme_glacier.png' },
];

const BASE = 'https://raw.githubusercontent.com/kaitowicz/bluetube-mods/main';

(async () => {
  for (const p of packs) {
    fs.copyFileSync(path.join(LATEST, 'mod-packs', p.zip), path.join(REPO, 'packs', p.zip));
    const pngSrc = path.join(LATEST, 'mods-screenshots', p.png);
    const pngDst = path.join(REPO, 'screenshots', p.png);
    fs.copyFileSync(pngSrc, pngDst);
    await sharp(pngSrc).webp({ quality: 82 }).toFile(path.join(REPO, 'shots', p.id + '.webp'));
    console.log('synced', p.id);
  }

  const mp = path.join(REPO, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  for (const p of packs) {
    if (m.mods.some((x) => x.id === p.id)) continue;
    m.mods.push({
      id: p.id, kind: p.kind, name: p.name, desc: p.desc, version: '1.0.0',
      file: p.zip,
      url: `${BASE}/packs/${p.zip}`,
      shot: `${BASE}/shots/${p.id}.webp`,
    });
  }
  m.mods.sort((a, b) => a.id.localeCompare(b.id));
  fs.writeFileSync(mp, JSON.stringify(m, null, 1) + '\n');
  console.log('manifest mods:', m.mods.length);
})();
