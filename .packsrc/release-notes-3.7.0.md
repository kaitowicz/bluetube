## Co nowego w v3.7.0

### Integracja Last.fm
Klucze API aplikacji wpisujesz w Ustawieniach → Last.fm (zapis lokalne, bez kluczy w repo). Konto łączysz przez przeglądarkę (OAuth), a token zapisuje się lokalnie. Jest wylogowanie, „now playing” przy zmianie utworu oraz scrobbling po połowie utworu lub po 4 minutach (także lokalnych plików MP3 z tagami). Gdy brak internetu, scrobble trafiają do kolejki i wysyłają się później. Napisy PL/EN.

### Integracja ListenBrainz
Nowa zakładka obok Last.fm w Ustawieniach → Scrobbling. Konto łączysz tokenem z listenbrainz.org/settings (bez OAuth), z walidacją przez `/1/validate-token`. Token zapisuje się tylko lokalnie. Wysyła „now playing” i scrobble tym samym progiem co Last.fm. Kolejka offline ponawia wysyłkę co minutę, a konto MetaBrainz bez potwierdzonego e-maila odkłada scrobble do kolejki. Napisy PL/EN.

### Nakładka w grach (Windows)
Osobne okno zawsze na wierzchu z okładką, tytułem, wykonawcą i paskiem postępu. Nie przejmuje fokusu, przepuszcza kliknięcia do gry, jest niewidoczne, gdy nic nie gra, i ukrywa się w nagraniach ekranu. W Ustawieniach: przełącznik, krycie, pozycja (6 pozycji) i globalny skrót klawiszowy. Na innych systemach funkcja nic nie tworzy.

### Normalizacja głośności
Przełącznik w Ustawieniach → Odtwarzanie. Głośność utworów mierzona przez ffmpeg (LUFS, cel −14) i zapisywana w `loudness-cache.json`. Głośniejsze utwory są przyciszane (maks. o 12 dB), cichsze bez zmian. Działa dla strumieni z YouTube i plików MP3, zmiana działa od razu.

### Sleep timer
Przycisk zegara w pasku odtwarzacza otwiera panel z opcjami 15 / 30 / 45 / 60 / 90 min, koniec utworu oraz 5 lub 10 utworów. Pokazuje odliczanie i zatrzymuje odtwarzanie. Napisy PL/EN.

### Nowy wygląd Ustawień
Minimalistyczny pasek kategorii u góry bez ramek i kart. Wskaźnik płynnie przesuwa się i rozciąga między kategoriami. Zmiana kategorii morfuje panel, sekcje pojawiają się jedna po drugiej, a przełączniki mają animację. Zakładki Last.fm / ListenBrainz mają przesuwające się podkreślenie. Animacje wyłączają się przy systemowym ograniczeniu ruchu. Identyfikatory ustawień bez zmian.

### Lewy pasek nawigacji i pasek odtwarzacza
Aktywna pozycja w lewym pasku ma jeden wskaźnik, który płynnie się przesuwa i morphuje, a ikona robi sprężysty obrót. Działa też przy zwężeniu okna do samych ikon. Przyciski po prawej stronie paska odtwarzacza są w dwóch grupach (narzędzia i głośność) i zawijają się w kolejne rzędy, gdy brakuje miejsca. Działa z motywami z Modhubu.

### Ustawienia Discord
Usunięto pole Client ID i przycisk Zapisz. Zostaje przełącznik „Włącz Rich Presence”. Client ID jest stały.

### Mniejsze zużycie RAM
Okno schowane do traya ma włączony throttling tła, zwalnia cache i DOM po 30 s pauzy, a okno nakładki jest na ten czas niszczone i odtwarzane po pokazaniu okna.

## Instalacja
Pobierz `bluetube-music-Setup-3.7.0.exe` i uruchom instalator jednym kliknięciem.
