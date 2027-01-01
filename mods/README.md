# bluetube music — jak tworzyć mody

Mod to pojedynczy plik w katalogu `mods/<rodzaj>/` albo paczka `.zip`.
Aplikacja skanuje `mods/` przy starcie i pokazuje zainstalowane mody
w **Ustawienia → Mody**. Modhub (`bluetube-mods` na GitHubie) serwuje
gotowe paczki — pobierasz je stamtąd, nie musisz pakować sam.

## Format paczki `.zip`

```
<kind>-<id>.zip
├── manifest.toml
└── <katalog-rodzaju>/
    └── <id>.<ext>
```

`manifest.toml`:

```toml
name = "Nazwa wyświetlana"
version = "1.0.0"
author = "ty"
kind = "anim"        # theme|btheme|anim|viz|qtheme|ptheme|wtheme|otheme|lang
```

ID moda = nazwa pliku bez rozszerzenia (`qthemes/frost.css` → `frost`).
W CSS-ach i JS-ach funkcje nazywasz `*_<id>` — muszą się zgadzać z nazwą pliku.

## Rodzaje modów

| kind | katalog | ext | co robi |
|------|---------|-----|---------|
| `btheme` | `bthemes/` | `.json` | paleta animowanego tła (bloby, pył, gwiazdy, kolory viz) |
| `theme`  | `themes/`  | `.json` | pełna paleta UI (kolory + zmienne CSS) |
| `anim`   | `anims/`   | `.js`   | animacja tła na canvas (scena) |
| `viz`    | `vizs/`    | `.js`   | styl wizualizera na canvas |
| `qtheme` | `qthemes/` | `.css`  | wygląd panelu kolejki |
| `ptheme` | `pthemes/` | `.css`  | wygląd dolnego paska odtwarzacza |
| `wtheme` | `wthemes/` | `.css`  | wygląd karty widgetu Now Playing (OBS) |
| `otheme` | `othemes/` | `.css`  | wygląd nakładki w grach |
| `lang`   | `langs/`   | `.json` | paczka językowa interfejsu |

Stare katalogi `cthemes/` i `themes/` z JSON-em tła są nadal czytane —
plik jest klasyfikowany **po zawartości** (ma `blobs`/`dust`/`stars`/`viz`
→ btheme; ma `colors`/`accent` → theme).

---

## `btheme` — motyw tła (JSON)

Steruje **paletą** animowanego tła (domyślnie zorza `aurora`).
Ustawienie: `appearance.btheme`.

```json
{
  "id": "mojepaski",
  "name": "Moje tło",
  "blobs": [
    ["47,143,255", 0.46, 0.10, 0.3],
    ["99,102,241", 0.44, 0.055, 4.1]
  ],
  "dust":  ["56,189,248", "47,143,255"],
  "stars": ["200,225,255"],
  "viz":   ["56,189,248", "167,139,250"]
}
```

- `blobs`: poświaty — `[kolor "r,g,b", amplituda, prędkość, faza]`.
  Amplituda ~0.3–0.5, prędkość ~0.05–5, faza dowolna.
- `dust`: unoszące się cząsteczki (kolory).
- `stars`: migoczące gwiazdki (kolory).
- `viz`: paleta, z której animacje i wizualizery czytają kolory
  (`theme().viz`, `env.theme().viz`).

Uwaga: `btheme` to **tylko kolory** — kształt sceny daje wybrany
`anim` (patrz niżej). `theme().viz` używają też `anim`/`viz` modsy.

## `theme` — pełna paleta UI (JSON)

Definiuje **wszystkie** zmienne CSS interfejsu. Ustawienie: `appearance.theme`.

```json
{
  "id": "frost",
  "name": "Frost",
  "colors": {
    "bg": "#030b18",
    "bg-2": "#06182b",
    "surface": "#0a2038",
    "panel": "rgba(9,24,44,.55)",
    "text": "#eaf6ff",
    "muted": "#93bde0",
    "accent": "#7dd3fc",
    "accent-hi": "#bae6fd",
    "accent2": "#5eead4",
    "blue": "#45aaf5",
    "danger": "#ff7a90",
    "success": "#34d399"
  },
  "vars": {
    "--radius": "10px"
  }
}
```

- `colors`: mapa `nazwa → wartość`. Dla każdego klucza `k` ustawia
  `--k: wartość`; dla wartości hex automatycznie dokleja `--k-rgb: r,g,b`
  (używane w `rgba(var(--k-rgb),…)` w arkuszu stylów).
- `vars`: dodatkowe zmienne `--nazwa: wartość` (np. geometrię).
- Pełna lista kluczy (z `renderer/styles.css`): `bg`, `bg-2..4`,
  `surface`, `panel`, `panel-2`, `panel-3`, `inset`, `row`, `thumb`,
  `elevated`, `field`, `text`, `muted`, `faint`, `blue`, `blue-2`,
  `blue-deep`, `blue-mid`, `accent`, `accent-hi`, `accent2`, `danger`,
  `orange`, `success`, `on-accent`. Nie podane klucze zostają
  domyślne — możesz nadpisać tylko to, co chcesz zmienić.
- Legacy: `"accent"`, `"accent2"`, `"primary"` na górnym poziomie
  JSON-a nadal działa (mapowane na `--accent` itd.), ale `colors` jest
  preferowane.

## `anim` — animacja tła (JS)

Pełna scena na canvas 2D. Rysowana w tle za całą aplikacją.
Wybierana w Ustawienia → Wygląd → **Styl tła**.

```js
// mods/anims/mojascena.js
let state = [];

function resetMod_mojascena(env) {
  // env = { W, H, DPR, mouse: {x,y}, theme: () => {blobs,dust,stars,viz} }
  // wołane przy starcie i przy zmianie rozmiaru — tu twórz cząsteczki,
  // canvas offscreen (document.createElement('canvas')), itp.
  state = [];
  for (let i = 0; i < 100; i++) {
    state.push({ x: Math.random() * env.W, y: Math.random() * env.H, ... });
  }
}

function drawMod_mojascena(t, ctx, env) {
  // t = czas w sekundach; ctx = kontekst 2D (rozmiar env.W × env.H);
  // mouse = pozycja kursora znormalizowana 0..1.
  const theme = env.theme();          // paleta z wybranego btheme
  const cols = theme.viz || ['255,255,255'];
  ctx.fillStyle = '#04081a';          // WYMAŻ tło — nie czyść po sobie
  ctx.fillRect(0, 0, env.W, env.H);
  // ... rysuj scenę (ctx, gradienty, Path2D, Image, composite ops)
}
```

Zasady:
- Obowiązkowa jest `drawMod_<id>`; `resetMod_<id>` opcjonalna.
- **Sam wyczyść tło** (`fillRect`) — klatka nie jest kasowana.
- `env.theme()` daje `{blobs,dust,stars,viz}` z aktywnego `btheme`
  (albo fallback ocean) — używaj `theme.viz` na kolory.
- Możesz używać `Path2D` (składnia ścieżek SVG), `Image` z data-URI
  lub URL (`drawImage`), `createLinearGradient`, `globalCompositeOperation`.
- Dla animacji ze zdjęciem: twórz `new Image()` w `resetMod`,
  flaguj `onload`, rysuj gdy gotowy, fallback gdy nie.
- Nie używaj `await`/`Promise` w `drawMod` — jest synchroniczna.

## `viz` — styl wizualizera (JS)

Rysowany w wąskim canvasie pod kontrolkami (i w widgetcie). Wybierany
w Ustawienia → Wygląd → **Styl wizualizera**.

```js
// mods/vizs/mojviz.js
function drawViz_mojviz(t, ctx, env) {
  // env = { W, H, DPR, theme, viz: { vals, peaks, energy, level, playing, bars } }
  const { W, H } = env;
  const { vals, bars: BARS } = env.viz;   // Float32Array wartości 0..1
  const cols = env.theme().viz || ['56,189,248'];
  ctx.fillStyle = '#071029';              // wyczyść
  ctx.fillRect(0, 0, W, H);
  // np. rysuj BARS słupków o wysokości vals[i] * H
}
```

- Obowiązkowe `drawViz_<id>`; `resetViz_<id>(env)` opcjonalne.
- `vals[i]` — wartość FFT dla paska i (0..1), `peaks` — szczyty,
  `energy`/`level` — ogólne poziomy, `bars` — liczba słupków.
- Canvas ma wysokość ~34px (appka) — rysuj kompaktno.

## `qtheme` — motyw kolejki (CSS)

Czysty CSS wstrzykiwany do dokumentu (selektor `#mod-qtheme-css`).
Stylizuje panel kolejki (`aside.queue-panel`).

```css
/* name: Moja kolejka */
.queue-panel { ... }
.queue-head h3 { ... }
.queue-item { ... }
.queue-item.current { ... }
.queue-item img { ... }
.queue-item .q-title { ... }
.queue-item .q-artist { ... }
.queue-item .q-remove { ... }
.queue-item .q-check { ... }          /* tryb zaznaczania */
.queue-item.selected { ... }
.queue-item.drop-before/.drop-after { ... }
```

DOM pozycji (z `app.js`):

```html
<div class="queue-item current sel-mode selected">
  <span class="q-check">✓</span>
  <span class="thumb"><img /></span>
  <div class="q-main">
    <div class="q-title">Tytuł</div>
    <div class="q-artist">Artysta</div>
  </div>
  <button class="q-remove">✕</button>
</div>
```

- Możesz zmieniać **layout**: `display:flex/grid`, `order`, `position`,
  ukrywać elementy (`display:none`), rysować `::before/::after`,
  dodawać `background-image: url(...)` (np. obrazki z URL).
- Szerokość panelu ustaw przez `.queue-panel .queue-head,
  .queue-panel .queue-list { width: ... }`.
- Pierwszy komentarz `/* name: X */` = nazwa w UI.

## `ptheme` — motyw paska odtwarzacza (CSS)

Ten sam mechanizm, ale dla `footer.player`:

```css
.player { ... }
.player-art { ... }          /* okładka 62px */
.player-meta strong { ... }  /* tytuł */
.player-meta small { ... }   /* artysta */
.player-controls .icon-btn { ... }
.play-btn { ... }
.progress { ... }            /* pasek */
.progress-fill { ... }
.player-progress span { ... }/* czasy */
.viz { ... }                 /* canvas wizualizera */
.player-right input[type='range'] { ... } /* głośność */
```

- `.player` to CSS **grid** 3 kolumny: `.player-track | .player-center | .player-right`.
- Możesz zmieniać `grid-template-columns`, pozycjonować elementy
  (`position:absolute` względem `.player`/`.player-center`),
  pokazywać/ukrywać `.viz`, `#crackCv`.
- `.is-playing` na rodzicu = stan odtwarzania (np. do animacji okładki).

## `wtheme` — motyw widgetu OBS (CSS)

Dla `renderer/nowplaying.html` — mały prostokąt na stream.
Selector karty: `#card[data-theme="<id>"]`.

```css
/* name: Moja karta */
#card[data-theme="moja"] {
  background: ...;
  border: ...;
}
#card[data-theme="moja"]::before { ... }  /* warstwa wierzchnia */
#card[data-theme="moja"] #art { ... }
#card[data-theme="moja"] #eq i { ... }
#card[data-theme="moja"] #title { ... }
#card[data-theme="moja"] #artist { ... }
#card[data-theme="moja"] #time { ... }
#card[data-theme="moja"] #bar { ... }
#card[data-theme="moja"] #fill { ... }
```

- `#card` ma `container-type:size` — używaj jednostek `cqw/cqh`
  dla skalowania proporcjonalnego (np. `font-size: 13.5cqh`).
- Domyślne kolory tekstu są jasne — na jasnym tle nadpisz `color`.
- `::before`/`::after` są „wolne" — nadają się na gradienty/obrazki.

## `otheme` — motyw nakładki w grach (CSS)

Czysty CSS wstrzykiwany do okna nakładki (`renderer/overlay.html`,
selektor `#mod-otheme-css`). Ustawienie: `appearance.overlayTheme`
(Ustawienia → Wygląd → **Motyw nakładki**).

```css
/* name: Moja nakładka */
.overlay { ... }            /* karta nakładki (360×84, tło, ramka, cień) */
.overlay .art { ... }       /* okładka 60px */
.overlay .meta strong { ... }  /* tytuł */
.overlay .meta small { ... }   /* artysta */
.overlay .progress { ... }     /* pasek postępu */
.overlay .fill { ... }         /* wypełnienie paska */
.overlay .time { ... }         /* czasy */
```

DOM (z `renderer/overlay.html`):

```html
<div class="overlay">
  <img class="art" />
  <div class="body">
    <div class="meta"><strong></strong><small></small></div>
    <div class="progress"><div class="fill"></div></div>
    <div class="time">0:00 / 0:00</div>
  </div>
</div>
```

- Nakładka ma stały rozmiar okna 360×84 px — elementy wykraczające poza
  kartę zostaną przycięte.
- `.overlay` ma `pointer-events: none`, więc nie dodawaj przycisków.
- Możesz zmieniać layout (`grid-template-columns`, `order`), ukrywać
  elementy, obracać okładkę (`border-radius: 50%`), dawać gradienty
  i `::before/::after`.
- Pierwszy komentarz `/* name: X */` = nazwa w UI.
- Krycie całej nakładki ustawia suwak w Ustawieniach (CSS `opacity`
  na `.overlay`) — nie nadpisuj go w motywie.

## `lang` — paczka językowa (JSON)

```json
{
  "id": "de",
  "name": "Deutsch",
  "strings": {
    "queue": "Warteschlange",
    "clear": "Leeren",
    "...": "..."
  }
}
```

- `strings` = mapa klucz → tłumaczenie; klucze to te same co w
  `renderer/i18n.js` (`queue`, `clear`, `playPause`, …).
- Brakujące klucze fallbackują na angielski.
- Po instalacji język pojawia się w Ustawienia → Język.

## Testowanie

- Wgraj pliki do `mods/<katalog>/` (albo zip przez Ustawienia → Mody)
  i zrestartuj apkę.
- `tools/gen-mod-shots.js` generuje screenshoty wszystkich paczek
  z `mod-packs/` do `mods-screenshots/`:
  `env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe tools/gen-mod-shots.js [--only=fragment]`
- Przykłady: `mods/anims/aurora.js`, `mods/vizs/bars.js`,
  `mods/bthemes/ocean.json`, `mods/themes/ocean.json`,
  `mods/qthemes/aurora.css`, `mods/pthemes/aurora.css`,
  `mods/othemes/aurora.css`,
  `mods/wthemes/aurora.css`.
