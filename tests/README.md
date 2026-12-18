# Testy bluetube music

Folder z rygorystycznymi testami (96 testów, bez dodatkowych zależności — wystarczy Node.js).

## Uruchomienie

```bash
cd latest
node tests/run.js
```

## Raport błędów

Każdy niezaliczony test zapisuje szczegóły (opis, czas, ścieżkę pliku, komunikat i stack) do jednego wspólnego pliku:

```
latest/tests/errors-report.txt
```

Plik jest czyszczony na starcie każdego uruchomienia i uzupełniany na końcu podsumowaniem.

## Struktura

- `lib/harness.js` — runner i zapis błędów do `errors-report.txt`
- `lib/env.js` — środowisko renderera (vm, DOM, localStorage, sztuczne timery)
- `lib/zip.js` — generator ZIP do testów importu paczek modów
- `01-update-notes.test.js` — notatki wydania (encje, HTML, limity)
- `02-mod-catalog.test.js` — mody, bezpieczeństwo ścieżek/hostów, import ZIP
- `03-yt-library.test.js` — biblioteka YT Music, cache czasów, playlisty, import/eksport
- `04-yt-media.test.js` — strumienie audio, MP3, pobrane pliki
- `05-yt-auth.test.js` — konto, visitorData, logowanie/wylogowanie
- `06-np-server.test.js` — serwer widgetu OBS (HTTP, SSE, Origin, traversal)
- `07-renderer-format.test.js` — formatowanie i escapowanie HTML
- `08-renderer-duration.test.js` — czasy utworów i kolejka zapytań
- `09-renderer-cache.test.js` — cache zakładek i obsługa QuotaExceeded
- `10-renderer-theme.test.js` — motywy kolorów i zmienne CSS
- `11-renderer-equalizer.test.js` — equalizer (Web Audio)
- `12-project-static.test.js` — składnia, bezpieczeństwo Electrona, preload, manifest, mody, zasoby
