# Bluety — bot AI r/bluetube (Devvit + Cloudflare Worker)

Bluety to apka Reddit Developer Platform (Devvit, TypeScript). Po instalacji na subreddicie
dostaje własne konto bota, więc nie trzeba osobnego konta z hasłem.

Co robi:

- Reaguje na nowe komentarze z `!bluety ...` albo mentionem bota (`u/Bluety ...`).
- Odpowiada komentarzem w języku pytania, jawnie podpisując się jako Bluety, bot AI r/bluetube.
- Brama karmy: odpowiedź AI tylko gdy autor ma minimum `minKarma` (domyślnie 20) punktów
  karmy zdobytej na r/bluetube. Karma = suma score komentarzy i postów autora na tym
  subreddicie (liczona przez API Reddita dostępne dla apki). Poniżej progu bot odpowiada
  miłym komentarzem i pisze, ile punktów brakuje — bez wywołania modelu.
- Karma jest cache'owana w Redis Devvita (TTL 1 h), widziane komentarze też mają klucz
  w Redis (TTL 7 dni, żeby trigger nie odpowiedział dwa razy).
- Model (np. qwen3-32b na Kaggle) woła przez proxy: Cloudflare Worker dokleja klucz
  i przekazuje żądanie w formacie OpenAI chat completions.

## Struktura

- `devvit.json` — nazwa `bluety`, trigger `onCommentCreate`, uprawnienia (Redis, Reddit API,
  HTTP do domeny Workera), ustawienia apki i sekret `workerSecret`.
- `src/server/` — serwer Hono (Devvit Web): `index.ts`, `routes/triggers.ts`,
  logika w `core/` (karma, język, prompt, format, wywołanie Workera, przetwarzanie komentarza).
- `worker/` — Cloudflare Worker (`wrangler`, TypeScript): proxy do modelu z sekretem.
- `tools/` — narzędzie Python na PC tylko do generowania draftów postów (PL + EN). Nie publikuje postów.

> Uwaga: Devvit 0.15 używa `devvit.json` i `src/server` zamiast `devvit.yaml`/`src/main.tsx`
> (stary `@devvit/public-api` jest przestarzały). Devvit 0.15 wymaga Node 24 (np. 24.18+);
> `package.json` ma `engines: >=24`.

## Wdrożenie — czego potrzebujesz

1. **Cloudflare Worker (proxy modelu)**

   ```bash
   cd bot/worker
   npm install
   npx wrangler login
   npx wrangler secret put MODEL_BASE_URL   # bazowy URL OpenAI-compatible, np. https://.../v1
   npx wrangler secret put MODEL_API_KEY    # klucz do endpointu modelu
   npx wrangler secret put PROXY_SECRET     # długi losowy sekret (ten sam co w apce i tools)
   npx wrangler deploy
   ```

   Worker nazywa się `bluety-proxy` (zobacz `worker/wrangler.toml`). Po deployu dostaniesz adres
   w stylu `https://bluety-proxy.<twoja-subdomena>.workers.dev`.

2. **Domena Workera w apce**

   W `bot/devvit.json` w `permissions.http.domains` wpisz dokładny host Workera (bez `https://`,
   bez ścieżki, bez wildcardów) zamiast placeholdera `bluety-proxy.kaitowicz.workers.dev`.
   Ta domena przechodzi przez przegląd Devvit (zwykle 1–2 dni robocze). Apka z `fetch` wymaga
   też linków do Terms of Service i Privacy Policy w ustawieniach apki na developers.reddit.com.

3. **Apka Devvit**

   ```bash
   cd bot
   npm install
   npm run login          # devvit login (robisz Ty)
   npm run dev            # devvit playtest + build watch; testowy subreddit
   ```

   Ustawienia apki (po pierwszym playteście/instalacji):
   - sekret globalny: `npx devvit settings set workerSecret` (ta sama wartość co `PROXY_SECRET`),
   - ustawienia subreddita w panelu instalacji: `workerUrl`
     (`https://bluety-proxy.<twoja-subdomena>.workers.dev`), `modelName` (domyślnie `qwen3-32b`),
     `minKarma` (domyślnie 20).
   
   Potem `npm run deploy` (`devvit upload`) i instalacja apki na r/bluetube.
   Apka dostaje własne konto bota; `u/Bluety` w komentarzu lub `!bluety` wywołuje odpowiedź.

4. **Ograniczenia do sprawdzenia na żywo**

   Devvit ma limit czasu żądania 30 s, a klient modelu ma timeout 25 s. Jeśli endpoint qwen3-32b
   odpowiada dłużej, trzeba przenieść wywołanie modelu do zadania w tle (scheduler + kolejka).
   Nie testowałem tego na żywym Reddicie ani na żywym Workerze — testy używają mocków.

## Fetch Domains

Ta apka pobiera tylko domenę Cloudflare Workera z proxy modelu:

- `bluety-proxy.<twoja-subdomena>.workers.dev` (dokładny host z `devvit.json`) — wysyłanie
  zapytań czatu do modelu przez proxy; Worker trzyma właściwy klucz i bazowy adres modelu,
  bo tunel Kaggle ma zmienny adres.

## Narzędzie do draftów (PC, Python 3.11+)

Wymaga tylko biblioteki standardowej Pythona. Skopiuj `bot/.env.example` do `bot/.env`
i ustaw `WORKER_URL`, `WORKER_SECRET`, ewentualnie `MODEL_NAME` i `MODEL_TIMEOUT`.

```bash
cd bot
python tools/draft.py --from-file ../.packsrc/release-notes.md
python tools/draft.py --text "Nowa wersja 3.7.0: widget OBS, poprawki kolejki"
python tools/draft.py --git-log 20
python tools/draft.py --release-notes notes.md --out drafts/3.7.0.json
```

Draft zapisuje się jako JSON z sekcjami `pl` i `en` (tytuł + treść) w `bot/drafts/`.
Publikacja posta odbywa się ręcznie na Reddicie.

## Testy i sprawdzenia

```bash
cd bot
npm run test:types      # TypeScript (apka + Worker + testy)
npm run test:unit       # testy node:test (karma, język, format, trigger, Worker, model)
npm run build           # esbuild -> dist/server/index.cjs
npx tsc --noEmit -p worker/tsconfig.json
```

Testy nie łączą się z Redditem, Redisem ani modelem — używają mocków i wstrzykiwanych funkcji.
