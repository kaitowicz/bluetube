# Bluety — bot AI dla r/bluetube

Bot w Pythonie 3.11+ (PRAW). Robi trzy rzeczy:

1. **Drafty postów** (PL + EN) z notatek, changelogu, README albo `git log`.
2. **Publikowanie** zatwierdzonego drafta na r/bluetube z konta moda.
3. **Odpowiadanie społeczności**: komentarze z `!bluety` lub `u/Bluety` oraz posty z flairem `Pytanie`.
   Odpowiada w języku pytania, tylko dla osób z minimalną karmą na r/bluetube.

## Instalacja

```bash
cd bot
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
pip install -e .        # opcjonalnie: komenda dostępna z każdego katalogu
```

Skopiuj `bot/.env.example` do `bot/.env` i uzupełnij sekrety (`bot/.env` jest w `.gitignore`).

## Draft

```bash
cd bot
# z notatek / changelogu / README:
python -m bluety draft --from-file ../.packsrc/release-notes.md
# albo z tekstu:
python -m bluety draft --text "Nowa wersja 3.7.0: widget OBS, poprawki kolejki"
# albo z git log (ostatnie N commitów, domyślnie 15):
python -m bluety draft --git-log 20
# opcjonalnie wybrana ścieżka:
python -m bluety draft --release-notes notes.md --out drafts/3.7.0.json
```

Draft to plik JSON z sekcjami `pl` i `en` (tytuł + treść). Popraw go ręcznie, potem:

```bash
python -m bluety post drafts/3.7.0.json --dry-run   # podgląd, bez publikacji
python -m bluety post drafts/3.7.0.json             # publikuje jako mod (domyślnie PL + sekcja EN)
```

`--lang pl` albo `--lang en` publikuje tylko jedną wersję. `--dry-run` nie łączy się z Redditem.

## Odpowiadanie

```bash
cd bot
python -m bluety run --once --dry-run   # jeden przebieg: co bot by odpowiedział, nic nie publikuje
python -m bluety run --once             # jeden przebieg na żywo (pod cron / GitHub Actions)
python -m bluety run                    # pętla co POLL_INTERVAL sekund
```

- `!bluety <pytanie>` albo `u/Bluety <pytanie>` w komentarzu wywołuje bota.
- Post z flairem `Pytanie` dostaje odpowiedź od bota (raz).
- Brama karmy: AI tylko dla użytkowników z `BLUETY_MIN_KARMA` (domyślnie 20) punktami zdobytymi na
  r/bluetube. Karma = suma score komentarzy i postów użytkownika na subreddicie. Poniżej progu bot
  odpowiada miłym komunikatem i pisze, ile punktów brakuje.
- Karma jest w cache `bot/data/karma_cache.json` (`BLUETY_KARMA_CACHE_TTL`), stan (widziane ID,
  czas ostatniego przebiegu) w `bot/data/state.json`.
- Odpowiedzi mają stopkę: Bluety, bot AI r/bluetube.

## Model

Klient OpenAI-compatible: `MODEL_BASE_URL`, `MODEL_API_KEY`, `MODEL_NAME`.
Domyślnie `.env.example` pokazuje Groq (`https://api.groq.com/openai/v1`, `openai/gpt-oss-120b`);
docelowo można wskazać endpoint z qwen3-32b na Kaggle.

## Testy

```bash
cd bot
python -m pytest
```

Testy nie łączą się z Redditem ani modelem — używają mocków.
