# Melody Shift — importer playlist Spotify dla bluetube

Kod zaadaptowany z projektu [Melody Shift](https://github.com/OwaisSafa/melody-shift)
(autor: Owais Safa / [Mythicspecter](https://www.reddit.com/user/Mythicspecter)),
licencja MIT — patrz [LICENSE-MELODY-SHIFT](../LICENSE-MELODY-SHIFT).

`melody_shift.py` pobiera publiczną playlistę Spotify i wypisuje JSON w formacie
importu playlist bluetube. Aplikacja uruchamia binarkę `vendor/bin/melody-shift.exe`
i dodaje utwory na konto YouTube Music.

## Użycie

```
melody-shift.exe "https://open.spotify.com/playlist/ID"
```

Wyjście (JSON):

```json
{
  "source": "spotify",
  "name": "Nazwa playlisty",
  "total": 150,
  "truncated": false,
  "tracks": [{"title": "Tytuł", "artist": "Artysta", "album": "", "duration": "3:45"}]
}
```

## Budowanie binarki (Windows)

Wymagany Python 3 i PyInstaller (`pip install pyinstaller`):

```
melody-shift\build.cmd
```

Wynik trafia do `vendor/bin/melody-shift.exe`.

## Pobieranie playlisty

- Domyślnie skrypt uruchamia w tle przeglądarkę headless (Edge, a jeśli jej nie ma to
  Chrome), otwiera pełną stronę playlisty (`open.spotify.com/playlist/ID`), przewija listę
  i zbiera wszystkie wiersze (tytuł, artyści, album, czas trwania). Lista jest
  wirtualizowana, więc wiersze są zbierane krok po kroku i scalane po numerze utworu.
  Przeglądarka działa bez okna i bez logowania. Ścieżkę do przeglądarki można wymusić
  zmienną `MELODY_SHIFT_BROWSER`.
- Jeśli przeglądarka nie zadziała, skrypt wraca do publicznej strony embed
  (`open.spotify.com/embed/playlist/ID`). To nie wymaga kluczy API, ale zwraca maksymalnie
  50 utworów; wtedy `truncated` jest `true`.
- Z kluczami `SPOTIFY_CLIENT_ID` i `SPOTIFY_CLIENT_SECRET` (zmienne środowiskowe) skrypt
  używa Spotify Web API (Client Credentials), jak oryginalny Melody Shift, i pobiera
  całą playlistę.
