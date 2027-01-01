# bluetube music — nieoficjalny klient YouTube Music

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078D4.svg)](https://github.com/kaitowicz/bluetube/releases/latest)
[![VirusTotal](https://img.shields.io/badge/VirusTotal-zeskanowane-brightgreen.svg)](https://www.virustotal.com/gui/file/f91051ab5bbf2885b80b1a664e05f456f448ee197b9d35c76751185c15137d2b)

Ciemnoniebieski, w pełni własny klient desktopowy YouTube Music na Electronie. Open source na AGPL-3.0.

**English:** An unofficial, dark-blue YouTube Music desktop client for Windows — visualizer, background & widget themes as mods, MP3 downloads, OBS Now Playing widget and Discord Rich Presence. Open source under AGPL-3.0.

**Strona projektu:** https://kaitowicz.github.io/bluetube/

## Funkcje

- Home, wyszukiwarka z podpowiedziami, playlisty, polubione utwory i historia z YouTube Music
- Albumy, playlisty i **radio generowane przez YouTube Music** — w tym „Odtwórz radio” prosto z utworu
- **Edycja playlist na koncie** — zmiana nazwy, opisu i prywatności, usuwanie utworów i całych playlist
- **Oceny polub/dyslajk** na odtwarzanym utworze, zsynchronizowane z kontem YouTube Music
- **Menu kontekstowe (⋯) w odtwarzaczu** — udostępnij, radio, dodaj do playlisty, pobierz MP3
- **Filtry w wynikach wyszukiwania** — zakładki Wszystko / Utwory / Wideo / Albumy / Artyści / Playlisty
- Strony artystów i kanałów z dyskografią i podobnymi artystami
- Odtwarzanie audio przez yt-dlp (bez osadzania wideo)
- **Pobieranie utworów do MP3** — wbudowane, bez dodatkowych narzędzi
- Zakładka **Pobrane** — odtwarzanie zapisanych plików MP3, usuwanie, otwieranie folderu
- Kolejka z odtwarzaniem, losowością, powtarzaniem, usuwaniem i zmianą kolejności (drag & drop)
- **Multiselect w kolejce** — zbiorcze akcje na wielu utworach naraz
- **Eksport i import playlist jako JSON** — przenieś kolekcje między komputerami; format JSON pozwala też tworzyć playlisty zewnętrznymi narzędziami (np. AI generuje listę utworów, a Ty importujesz ją do swojego konta YouTube Music)
- Pasek postępu z przewijaniem, głośność, wyciszenie
- Logowanie Google/YouTube Music w oknie przeglądarki
- Obsługa klawiszy multimedialnych i Bluetooth (Media Session)
- Teksty piosenek z podświetlaniem linii
- Animowane tło i wizualizer z wyborem stylu i regulacją czułości
- **System modów + Modhub** — motywy tła (`btheme`), pełne palety UI (`theme` z polami `colors`/`vars`), animacje, style wizualizera, motywy widgetu OBS, **kolejki i playera** oraz paczki językowe; przeglądanie i pobieranie paczek prosto z aplikacji (Ustawienia → Wygląd → Przeglądaj mody)
- **Widget Now Playing dla OBS** — przezroczysta nakładka na stream z motywami (Szkło, Neon, Liquid Glass…)
- Pamięć ostatniego utworu, cache zakładek i szybkie wznawianie po restarcie
- Discord Rich Presence — pokazuje aktualnie odtwarzany utwór

## System modów

<img src="docs/modhub-banner.gif" alt="bluetube Modhub — mods, themes and language packs" width="100%">

Browse and download mods, themes and language packs straight from the app.

## Zrzuty ekranu

Zrzuty z wersji **3.0.x** (Windows).

| Strona główna | Odtwarzacz z utworem |
| --- | --- |
| ![Strona główna](docs/screenshots/home.webp) | ![Odtwarzacz](docs/screenshots/player.webp) |

| Playlisty | Wyszukiwarka |
| --- | --- |
| ![Playlisty](docs/screenshots/playlists.webp) | ![Wyniki wyszukiwania](docs/screenshots/search.webp) |

| Pobrane | Ustawienia |
| --- | --- |
| ![Pobrane](docs/screenshots/downloads.webp) | ![Ustawienia](docs/screenshots/settings.webp) |

## Pobieranie

- **Najnowsza wersja** — pobierz ją z [GitHub Releases](https://github.com/kaitowicz/bluetube/releases/latest). Od wersji 3.0.1 aplikacja **sama sprawdza i pobiera aktualizacje** przy starcie — wystarczy potwierdzić restart.
- Wersje 1.0.0 i 2.0.0 są wycofane — nie instaluj ich, korzystaj z najnowszego wydania.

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
npx electron-builder --prepackaged "dist/win-unpacked" --win nsis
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

## Last.fm (scrobbling)

Klucze API Last.fm **nie są przechowywane w repozytorium**. Utwórz je na https://www.last.fm/api/account/create i wpisz w aplikacji w **Ustawienia → Last.fm → Klucze aplikacji Last.fm** (`API key`, `API secret`) i kliknij **Zapisz klucze**. Zapisują się tylko lokalnie w `lastfm-config.json` w katalogu danych aplikacji (`%APPDATA%\bluetube music\lastfm-config.json`).

Alternatywnie można użyć zmiennych środowiskowych `BLUETUBE_LASTFM_API_KEY` i `BLUETUBE_LASTFM_API_SECRET` albo lokalnego pliku `lastfm.config.json` w katalogu projektu (jest w `.gitignore`; wzór: `lastfm.config.example.json`).

Po zapisaniu kluczy kliknij **Połącz z Last.fm**, zaloguj się i zatwierdź dostęp w przeglądarce. Token jest zapisywany lokalnie w `lastfm-session.json`.

Aplikacja działa normalnie bez połączonego konta. Scrobble lecą po wysłuchaniu połowy utworu lub 4 minut (wcześniejszy próg), a gdy Last.fm jest niedostępny, czekają w kolejce `lastfm-queue.json` i wysyłają się później.

## Podziękowania

Dziękujemy [Mythicspecterowi](https://www.reddit.com/user/Mythicspecter) (Owais Safa) za projekt [Melody Shift](https://github.com/OwaisSafa/melody-shift). Import playlisty ze Spotify do YouTube Music w bluetube korzysta z kodu Melody Shift (pobieranie playlisty i dopasowanie utworów) na licencji MIT. Pełny tekst licencji: [LICENSE-MELODY-SHIFT](LICENSE-MELODY-SHIFT).

[![Melody Shift](docs/melody-shift-logo.ico)](https://github.com/OwaisSafa/melody-shift) Powered by Melody Shift.

## Licencja

Kod jest objęty licencją [GNU AGPL-3.0](LICENSE) (tylko ta wersja, bez "or later").

- Możesz swobodnie przeglądać kod, forkować go i dodawać własne funkcje.
- Jeśli dystrybuujesz zmodyfikowaną wersję (binarka, instalator, fork na GitHubie), musisz udostępnić jej pełne źródła na tej samej licencji AGPL-3.0.
- Nie wolno używać kodu do budowania zamkniętych, komercyjnych narzędzi bez publikacji źródeł.
