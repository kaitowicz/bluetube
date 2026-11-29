// Nadaje wersję i ikonę spakowanemu EXE (omija problem z podpisanym electron.exe).
// Użycie: node patch-exe.js [ścieżka/do/exe]
const fs = require('fs');
const path = require('path');
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');

const exePath = process.argv[2] || path.join('dist', 'win-unpacked', 'bluetube music.exe');
const pkg = require('./package.json');

const executable = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = NtExecutableResource.from(executable);
const viList = Resource.VersionInfo.fromEntries(res.entries);
const vi = viList.length ? viList[0] : Resource.VersionInfo.createEmpty();
const langs = vi.getAllLanguagesForStringValues();
const lang = langs.length ? langs[0] : { lang: 0x0409, codepage: 1200 };
const ver = pkg.version;
const year = new Date().getFullYear();

vi.setStringValues(lang, {
  CompanyName: 'bluetube',
  FileDescription: 'bluetube music',
  ProductName: 'bluetube music',
  LegalCopyright: `Copyright © ${year} bluetube`,
});
vi.setFileVersion(ver);
vi.setProductVersion(ver);
vi.setStringValues(lang, { FileVersion: ver, ProductVersion: ver });
vi.outputToResourceEntries(res.entries);

const iconPath = path.join(__dirname, 'icon.ico');
if (fs.existsSync(iconPath)) {
  const iconFile = Data.IconFile.from(fs.readFileSync(iconPath));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, lang.lang, iconFile.icons.map((i) => i.data));
}

res.outputResource(executable);
fs.writeFileSync(exePath, Buffer.from(executable.generate()));
console.log('patched:', exePath);
