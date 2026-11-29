const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

delete process.env.ELECTRON_RUN_AS_NODE;

// Uruchamiamy Electron z osobnej nazwy pliku EXE ("bluetube music.exe"),
// żeby w menedżerze zadań proces wyglądał jak bluetube music, a nie electron/node.
// Katalog runtime/ wypełniamy hardlinkami/junctionami do node_modules/electron/dist —
// zero dodatkowego miejsca na dysku, a wszystkie pliki towarzyszące (DLL, locales)
// pozostają na miejscu.
const electronPath = require('electron');
const distDir = path.dirname(electronPath);
const runtimeDir = path.join(__dirname, 'runtime');
const brandedExe = path.join(runtimeDir, 'bluetube music.exe');

const linkInto = (src, dest) => {
  try { fs.linkSync(src, dest); } catch (_) { fs.copyFileSync(src, dest); }
};

if (!fs.existsSync(brandedExe)) {
  fs.mkdirSync(runtimeDir, { recursive: true });
  for (const entry of fs.readdirSync(distDir)) {
    const src = path.join(distDir, entry);
    const dest = path.join(runtimeDir, entry === 'electron.exe' ? 'bluetube music.exe' : entry);
    if (fs.existsSync(dest)) continue;
    if (fs.statSync(src).isDirectory()) {
      try { fs.symlinkSync(src, dest, 'junction'); }
      catch (_) { fs.cpSync(src, dest, { recursive: true }); }
    } else {
      linkInto(src, dest);
    }
  }
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(brandedExe, [process.cwd()], {
  stdio: 'inherit',
  env,
});

process.exit(result.status ?? 1);
