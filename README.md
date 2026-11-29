# YouTube Music — niebieski klient desktop

Nieoficjalny klient desktopowy dla YouTube Music w ciemnoniebieskim, w pełni własnym layoucie. Zbudowany na Electronie.

## Funkcje

- Home, szukajka z podpowiedziami na żywo, playlisty, polubione utwory i historia
- Albumy, playlisty i radio z YouTube Music
- Odtwarzanie audio przez yt-dlp (bez osadzania wideo)
- Kolejka z odtwarzaniem, losowością, powtarzaniem, usuwaniem i zmianą kolejności (drag & drop)
- Pasek postępu z przewijaniem, głośność, wyciszenie
- Logowanie Google/YouTube Music w oknie przeglądarki
- Obsługa klawiszy multimedialnych i Bluetooth (Media Session)

## Wymagania

- Node.js
- Python z `yt-dlp` (`pip install yt-dlp`) do strumieni audio
- Electron pobierze się automatycznie przy `npm install` (można użyć mirror, patrz niżej)

## Uruchomienie

```bash
npm install
npm start
```

Przy pierwszym `npm install` Electron może pobierać binarkę długo. Mirror:

```bash
ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/ npm install
```

## Licencja

Kod jest objęty licencją [GNU AGPL-3.0](LICENSE) (tylko ta wersja, bez "or later").

- Możesz swobodnie przeglądać kod, forkować go i dodawać własne funkcje.
- Jeśli dystrybuujesz zmodyfikowaną wersję (binarka, instalator, fork na GitHubie), musisz udostępnić jej pełne źródła na tej samej licencji AGPL-3.0.
- Nie wolno używać kodu do budowania zamkniętych, komercyjnych narzędzi bez publikacji źródeł.

## Uwagi

To nieoficjalny klient. Korzystanie z YouTube Music API i yt-dlp może podlegać regulaminowi YouTube/Google.
