'use strict';
/* bluetube music — katalog modów: skanowanie, import zip, ModHub
 * Dwa źródła: wbudowane mods/ przy main.js (shipped) i userData/mods (instalowane).
 * UserData ma pierwszeństwo przy kolizji id.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const SCAN_TTL_MS = 1500;
const SCAN_DIRS = [
  ['cthemes', 'theme'],
  ['themes', 'theme'],
  ['bthemes', 'btheme'],
  ['anims', 'anim'],
  ['vizs', 'viz'],
  ['wthemes', 'wtheme'],
  ['qthemes', 'qtheme'],
  ['pthemes', 'ptheme'],
  ['othemes', 'otheme'],
  ['langs', 'lang'],
];
const EXT_BY_KIND = { theme: '.json', btheme: '.json', anim: '.js', viz: '.js', wtheme: '.css', qtheme: '.css', ptheme: '.css', otheme: '.css', lang: '.json' };
const MODHUB_MANIFEST_URLS = [
  'https://raw.githubusercontent.com/kaitowicz/bluetube-mods/main/manifest.json',
  'https://raw.githubusercontent.com/kaitowicz/bluetube/main/modhub/manifest.json',
];
// hosty z których wolno instalować paczki modów (ModHub = GitHub); blokujemy
// też adresy IP z prywatnych sieci, żeby renderer nie mógł skanować LAN-u
const MOD_URL_ALLOWED_HOSTS = [
  'github.com', 'www.github.com', 'raw.githubusercontent.com',
  'objects.githubusercontent.com', 'githubusercontent.com', 'www.githubusercontent.com',
  'kaitowicz.github.io',
];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isBgThemeJson = (j) => isObj(j) && !!(j.blobs || j.dust || j.stars || j.viz);
const isColorThemeJson = (j) => isObj(j) && (
  (isObj(j.colors) && Object.keys(j.colors).length > 0)
  || (isObj(j.vars) && Object.keys(j.vars).length > 0)
  || HEX_COLOR_RE.test(j.accent || '')
  || HEX_COLOR_RE.test(j.primary || '')
  || HEX_COLOR_RE.test(j.main || '')
);
const jsonThemeKind = (j) => (isBgThemeJson(j) ? 'btheme' : isColorThemeJson(j) ? 'theme' : null);

// wpisy zip/tar nie mogą uciec poza katalog docelowy (zip-slip)
const isUnsafeArchiveEntry = (name) => {
  const n = String(name || '').replace(/\\/g, '/');
  return !n || n.startsWith('/') || /^[a-zA-Z]:/.test(n) || n.split('/').includes('..');
};

const isPrivateIp = (host) => {
  const h = String(host || '').replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0;
  }
  return h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd');
};
const isAllowedHost = (rawHost) => {
  const host = String(rawHost || '').toLowerCase();
  if (!host || isPrivateIp(host)) return false;
  return MOD_URL_ALLOWED_HOSTS.some((d) => host === d || host.endsWith('.' + d));
};

const collectModFiles = (dir, out = { bthemes: [], themes: [], anims: [], vizs: [], wthemes: [], qthemes: [], pthemes: [], othemes: [], cthemes: [], langs: [] }) => {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { collectModFiles(p, out); continue; }
    if (!e.isFile()) continue;
    const m = p.replace(/\\/g, '/').match(/\/(bthemes|themes|anims|vizs|wthemes|qthemes|pthemes|othemes|cthemes|langs)\/[^/]+\.(json|js|css)$/i);
    if (!m) continue;
    const bucket = { bthemes: 'bthemes', themes: 'themes', anims: 'anims', vizs: 'vizs', wthemes: 'wthemes', qthemes: 'qthemes', pthemes: 'pthemes', othemes: 'othemes', cthemes: 'cthemes', langs: 'langs' }[m[1].toLowerCase()];
    if (bucket) out[bucket].push(p);
  }
  return out;
};

module.exports = function createModCatalog({ fs: fsDep, getUserDataDir, net, shell, dialog, execFileAsync, getMainWindow, sendToMain }) {
  const fsimpl = fsDep || fs;

  const builtinModsDir = path.join(__dirname, '..', 'mods');
  const userModsDir = () => path.join(getUserDataDir(), 'mods');
  const roots = () => [
    { root: builtinModsDir, priority: 0 },
    { root: userModsDir(), priority: 1 },
  ];

  /* Skanowanie z cache: listy modów pytają Ustawienia, motyw UI, skiny kolejki/playera,
     paczka językowa i /wthemes.css w OBS — bez cache to kilkanaście synchronicznych
     odczytów plików w jednej sekundzie. */
  let cached = null;
  let cachedAt = 0;

  const scanMods = (force = false) => {
    if (!force && cached && Date.now() - cachedAt < SCAN_TTL_MS) return cached;
    const found = new Map(); // "kind:id" -> entry (późniejszy root nadpisuje)
    for (const { root, priority } of roots()) {
      // kolejność ma znaczenie: legacy cthemes/themes ustępują nowym themes/bthemes
      for (const [dir, kind] of SCAN_DIRS) {
        const abs = path.join(root, dir);
        let files = [];
        try { files = fsimpl.readdirSync(abs); } catch (_) { continue; }
        const wantExt = EXT_BY_KIND[kind];
        for (const f of files) {
          const ext = path.extname(f).toLowerCase();
          if (ext !== wantExt) continue;
          const id = path.basename(f, ext);
          if (!/^[\w-]+$/.test(id)) continue;
          const filePath = path.join(abs, f);
          let parsed = null;
          if (kind === 'theme' || kind === 'btheme' || kind === 'lang') {
            try { parsed = JSON.parse(fsimpl.readFileSync(filePath, 'utf8')); } catch (_) {}
          }
          let actualKind = kind;
          if (dir === 'cthemes' || dir === 'themes' || dir === 'bthemes') actualKind = jsonThemeKind(parsed) || kind;
          let name = parsed?.name || id;
          if (!parsed && (kind === 'wtheme' || kind === 'qtheme' || kind === 'ptheme' || kind === 'otheme')) {
            // nazwa z opcjonalnego markera /* name: ... */ na początku pliku
            try { name = fsimpl.readFileSync(filePath, 'utf8').slice(0, 400).match(/\/\*\s*name\s*:\s*([^*]+?)\s*\*\//)?.[1]?.trim() || id; } catch (_) {}
          }
          found.set(`${actualKind}:${id}`, { kind: actualKind, id, name, path: filePath, priority });
        }
      }
    }
    cached = [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    cachedAt = Date.now();
    return cached;
  };

  const invalidate = () => { cached = null; cachedAt = 0; wthemesCache = null; };

  // scalone arkusze motywów widgetu dla /wthemes.css — raz na wersję katalogu
  let wthemesCache = null;
  // surowy CSS wybranego moda (qtheme/ptheme/otheme) — dla osobnych okien (nakładka)
  const modCss = (kind, id) => {
    if (!id) return '';
    const m = scanMods().find((x) => x.kind === kind && x.id === id);
    if (!m) return '';
    try { return fsimpl.readFileSync(m.path, 'utf8'); } catch (_) { return ''; }
  };

  const wthemesCss = () => {
    if (wthemesCache) return wthemesCache;
    wthemesCache = scanMods().filter((m) => m.kind === 'wtheme')
      .map((m) => { try { return `\n/* ${m.id} */\n${fsimpl.readFileSync(m.path, 'utf8')}\n`; } catch (_) { return ''; } })
      .join('');
    return wthemesCache;
  };

  const assertExtractedInside = (dir) => {
    const root = path.resolve(dir);
    const walk = (d) => {
      for (const e of fsimpl.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) throw new Error(`niebezpieczny link w paczce: ${e.name}`);
        if (e.isDirectory()) walk(p);
        else {
          const real = fsimpl.realpathSync(p);
          if (!real.startsWith(root + path.sep) && real !== root) throw new Error(`plik poza katalogiem: ${e.name}`);
        }
      }
    };
    walk(root);
  };

  const unzipTo = async (zipPath, destDir) => {
    fsimpl.mkdirSync(destDir, { recursive: true });
    try {
      // najpierw listing — odrzucamy archiwa z ../, ścieżkami absolutnymi i literami dysków
      const { stdout } = await execFileAsync('tar', ['-tf', zipPath], { maxBuffer: 8 * 1024 * 1024, windowsHide: true });
      const bad = stdout.split(/\r?\n/).filter(Boolean).find(isUnsafeArchiveEntry);
      if (bad) throw new Error(`niebezpieczna ścieżka w paczce: ${bad}`);
      await execFileAsync('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true });
      assertExtractedInside(destDir);
      return;
    } catch (err) {
      if (/niebezpieczna|poza katalogiem/.test(err.message)) throw err;
    }
    // fallback: PowerShell Expand-Archive (starsze systemy bez bsdtar)
    await execFileAsync('powershell', [
      '-NoProfile', '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
    ], { windowsHide: true });
    assertExtractedInside(destDir);
  };

  const importModZip = async (zipPath) => {
    const result = { ok: true, bthemes: 0, themes: 0, anims: 0, vizs: 0, wthemes: 0, qthemes: 0, pthemes: 0, othemes: 0, langs: 0, errors: [] };
    const tmp = path.join(os.tmpdir(), `bluetube-mods-${Date.now()}`);
    const destRoot = userModsDir();
    try {
      await unzipTo(zipPath, tmp);
      const files = collectModFiles(tmp);
      // manifest.toml — opcjonalne metadane paczki (name/version)
      try {
        const toml = fsimpl.readFileSync(path.join(tmp, 'manifest.toml'), 'utf8');
        result.pack = {
          name: toml.match(/^name\s*=\s*"([^"]+)"/m)?.[1] || null,
          version: toml.match(/^version\s*=\s*"([^"]+)"/m)?.[1] || null,
        };
      } catch (_) {}

      const installThemeJson = (src) => {
        const destName = path.basename(src);
        try {
          const j = JSON.parse(fsimpl.readFileSync(src, 'utf8'));
          const kind = jsonThemeKind(j);
          if (!kind) throw new Error('nie rozpoznano palety (btheme/theme)');
          const dirName = kind === 'btheme' ? 'bthemes' : 'themes';
          const destDir = path.join(destRoot, dirName);
          fsimpl.mkdirSync(destDir, { recursive: true });
          fsimpl.copyFileSync(src, path.join(destDir, destName));
          result[dirName]++;
        } catch (err) {
          result.errors.push(`${destName}: ${err.message}`);
        }
      };

      const install = (kind, dirName, list) => {
        if (!list.length) return;
        const destDir = path.join(destRoot, dirName);
        fsimpl.mkdirSync(destDir, { recursive: true });
        for (const src of list) {
          const dest = path.join(destDir, path.basename(src));
          try {
            const srcText = fsimpl.readFileSync(src, 'utf8');
            if (kind === 'anim' && !srcText.includes('drawMod_')) throw new Error('brak drawMod_');
            if (kind === 'viz' && !srcText.includes('drawViz_')) throw new Error('brak drawViz_');
            if (kind === 'wtheme' && !srcText.includes('data-theme')) throw new Error('brak data-theme');
            if ((kind === 'qtheme' || kind === 'ptheme' || kind === 'otheme') && !srcText.includes('{')) throw new Error('brak reguł CSS');
            if (kind === 'lang') {
              const j = JSON.parse(srcText);
              if (!j || typeof j.strings !== 'object' || !j.strings) throw new Error('brak obiektu strings');
            }
            fsimpl.copyFileSync(src, dest);
            result[dirName]++;
          } catch (err) {
            result.errors.push(`${path.basename(src)}: ${err.message}`);
          }
        }
      };

      // legacy themes/cthemes normalizujemy do bthemes/themes po treści JSON
      [...files.cthemes, ...files.themes, ...files.bthemes].forEach(installThemeJson);
      install('anim', 'anims', files.anims);
      install('viz', 'vizs', files.vizs);
      install('wtheme', 'wthemes', files.wthemes);
      install('qtheme', 'qthemes', files.qthemes);
      install('ptheme', 'pthemes', files.pthemes);
      install('otheme', 'othemes', files.othemes);
      install('lang', 'langs', files.langs);
      if (!result.bthemes && !result.themes && !result.anims && !result.vizs && !result.wthemes && !result.qthemes && !result.pthemes && !result.othemes && !result.langs) result.ok = false;
    } catch (err) {
      result.ok = false;
      result.errors.push(err.message || String(err));
    } finally {
      fsimpl.rmSync(tmp, { recursive: true, force: true });
    }
    if (result.ok) { invalidate(); sendToMain?.('mods:changed'); }
    return result;
  };

  const registerIpc = (ipcMain) => {
    ipcMain.handle('mods:list', () => scanMods());

    ipcMain.handle('mods:read', (_e, filePath) => {
      const resolved = path.resolve(String(filePath || ''));
      const ok = roots().some(({ root }) => resolved.startsWith(path.resolve(root) + path.sep));
      if (!ok || !fsimpl.existsSync(resolved)) return null;
      try { return fsimpl.readFileSync(resolved, 'utf8'); } catch (_) { return null; }
    });

    ipcMain.handle('mods:import', async () => {
      const win = getMainWindow?.() || null;
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Importuj paczke modów (.zip)',
        filters: [{ name: 'Zip', extensions: ['zip'] }],
        properties: ['openFile'],
      });
      if (canceled || !filePaths.length) return { ok: false, canceled: true };
      return importModZip(filePaths[0]);
    });

    ipcMain.handle('mods:hub', async () => {
      let lastErr = '';
      for (const url of MODHUB_MANIFEST_URLS) {
        try {
          const res = await net.fetch(url, { signal: AbortSignal.timeout(10000) });
          if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
          const j = await res.json();
          return { ok: true, version: Number(j?.version) || 1, mods: Array.isArray(j?.mods) ? j.mods : [] };
        } catch (err) {
          lastErr = String(err?.message || err);
        }
      }
      return { ok: false, error: lastErr || 'network error' };
    });

    ipcMain.handle('mods:import-url', async (_e, url) => {
      let u;
      try { u = new URL(String(url || '')); } catch (_) { return { ok: false, error: 'nieprawidłowy URL' }; }
      if (!/^https?:$/.test(u.protocol)) return { ok: false, error: 'dozwolone tylko http(s)' };
      if (!isAllowedHost(u.hostname)) return { ok: false, error: 'host spoza allowlisty (dozwolone: GitHub)' };
      const tmpZip = path.join(os.tmpdir(), `bluetube-mod-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
      const sendPct = (pct) => sendToMain?.('mods:dl-progress', { url: u.href, pct });
      try {
        const res = await net.fetch(u.href, { signal: AbortSignal.timeout(60000) });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        // fetch idzie za przekierowaniami — sprawdzamy też host, na którym wylądowaliśmy
        try {
          const finalUrl = new URL(res.url || u.href);
          if (!/^https?:$/.test(finalUrl.protocol) || !isAllowedHost(finalUrl.hostname)) {
            return { ok: false, error: 'przekierowanie na niedozwolony host' };
          }
        } catch (_) { return { ok: false, error: 'nieprawidłowy URL' }; }
        const total = Number(res.headers.get('content-length')) || 0;
        const reader = res.body?.getReader?.();
        if (reader) {
          const ws = fsimpl.createWriteStream(tmpZip);
          let got = 0;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              got += value?.byteLength || 0;
              ws.write(Buffer.from(value));
              if (total) sendPct(Math.min(99, Math.round((got / total) * 100)));
            }
          } finally { ws.end(); }
          await new Promise((ok, bad) => { ws.once('finish', ok); ws.once('error', bad); });
        } else {
          fsimpl.writeFileSync(tmpZip, Buffer.from(await res.arrayBuffer()));
        }
        sendPct(100);
        return await importModZip(tmpZip);
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      } finally {
        fsimpl.rmSync(tmpZip, { force: true });
      }
    });

    // usuwanie tylko z userData/mods — wbudowane mods/ są nietykalne
    ipcMain.handle('mods:remove', (_e, filePath) => {
      const resolved = path.resolve(String(filePath || ''));
      const root = path.resolve(userModsDir()) + path.sep;
      if (!resolved.startsWith(root) || !fsimpl.existsSync(resolved)) return false;
      try {
        fsimpl.rmSync(resolved, { force: true });
        invalidate();
        sendToMain?.('mods:changed');
        return true;
      } catch (_) { return false; }
    });

    ipcMain.handle('mods:open-folder', () => {
      fsimpl.mkdirSync(userModsDir(), { recursive: true });
      return shell.openPath(userModsDir());
    });
  };

  return { scanMods, modCss, wthemesCss, invalidate, importModZip, registerIpc };
};

module.exports._internals = { isUnsafeArchiveEntry, isAllowedHost, isPrivateIp, jsonThemeKind, collectModFiles };
