# bluetube music — nieoficjalny klient YouTube Music

Ciemnoniebieski, w pełni własny klient desktopowy YouTube Music na Electronie. Open source na AGPL-3.0.

**Strona projektu:** https://kaitowicz.github.io/bluetube/

## Funkcje

- Home, wyszukiwarka z podpowiedziami, playlisty, polubione utwory i historia z YouTube Music
- Albumy, playlisty i radio generowane przez YouTube Music
- Odtwarzanie audio przez yt-dlp (bez osadzania wideo)
- **Pobieranie utworów do MP3** — wbudowane, bez dodatkowych narzędzi
- Zakładka **Pobrane** — odtwarzanie zapisanych plików MP3, usuwanie, otwieranie folderu
- Kolejka z odtwarzaniem, losowością, powtarzaniem, usuwaniem i zmianą kolejności (drag & drop)
- Pasek postępu z przewijaniem, głośność, wyciszenie
- Logowanie Google/YouTube Music w oknie przeglądarki
- Obsługa klawiszy multimedialnych i Bluetooth (Media Session)
- Teksty piosenek z podświetlaniem linii
- Pamięć ostatniego utworu i cache zakładek
- Discord Rich Presence — pokazuje aktualnie odtwarzany utwór

## Zrzuty ekranu

Zrzuty z wersji **2.0.0** (Windows).

| Strona główna | Odtwarzacz z utworem |
| --- | --- |
| ![Strona główna](docs/screenshots/home.png) | ![Odtwarzacz](docs/screenshots/player.png) |

| Playlisty | Wyszukiwarka |
| --- | --- |
| ![Playlisty](docs/screenshots/playlists.png) | ![Wyniki wyszukiwania](docs/screenshots/search.png) |

| Pobrane | Ustawienia |
| --- | --- |
| ![Pobrane](docs/screenshots/downloads.png) | ![Ustawienia](docs/screenshots/settings.png) |

## Pobieranie

- **Wersja 2.0.0** — aktualna stabilna wersja, pobierz ją z [GitHub Releases](https://github.com/kaitowicz/bluetube/releases/latest).
- **Wersja 1.0.0** — wycofana. Jest uszkodzona i nie planuje się jej naprawy. Nie instaluj jej — korzystaj z 2.0.0.

## Wymagania (rozwój)

- Node.js
- Python z `yt-dlp` (`pip install yt-dlp`) — tylko jako fallback, gdy brak bundlowanych binarek

## Uruchomienie

```bash
npm install
npm start
```

## Budowanie instalatora (Windows)

`npm run dist` używa lokalnych binarek z `vendor/` (katalog jest w `.gitignore` — nie trafia do repo):

```
vendor/
  electron/     # rozpakowany electron-vX-win32-x64.zip
  bin/
    yt-dlp.exe  # https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
    ffmpeg.exe  # https://johnvansickle.com/ffmpeg/ (build essentials, win64)
```

Jeśli `vendor/electron` nie istnieje, electron-builder spróbuje pobrać Electrona sam:

```bash
ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/ npm run dist
```

Po zbudowaniu `dist/win-unpacked` warto nadać EXE metadane (wersja, ikona):

```bash
node patch-exe.js "dist/win-unpacked/bluetube music.exe"
npx electron-builder --prepackaged "dist/win-unpacked" --win nsis portable
```

## Discord Rich Presence

Aby włączyć status w Discordzie:

1. Na https://discord.com/developers/applications stwórz aplikację i włącz **Rich Presence** (zakładka *Rich Presence* → *Rich Presence Art Assets* / ogólne ustawienia aplikacji).
2. Wklej jej **Client ID** do `discord.json` w katalogu projektu:
   ```json
   { "clientId": "TUTAJ_CLIENT_ID" }
   ```
   (albo ustaw zmienną środowiskową `DISCORD_CLIENT_ID`).
3. W *Rich Presence Art Assets* dodaj obrazek o kluczu `bluetube` (np. `icon.png`) — będzie widoczny jako okładka w statusie.

Status pojawia się automatycznie podczas odtwarzania. Jeśli Discord nie jest uruchomiony, klient ponawia połączenie co 10 s.

## Licencja

Kod jest objęty licencją [GNU AGPL-3.0](LICENSE) (tylko ta wersja, bez "or later").

- Możesz swobodnie przeglądać kod, forkować go i dodawać własne funkcje.
- Jeśli dystrybuujesz zmodyfikowaną wersję (binarka, instalator, fork na GitHubie), musisz udostępnić jej pełne źródła na tej samej licencji AGPL-3.0.
- Nie wolno używać kodu do budowania zamkniętych, komercyjnych narzędzi bez publikacji źródeł.
