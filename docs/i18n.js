/* bluetube music — landing page i18n (PL/EN, auto-detect, EN fallback) */
(function () {
  const dict = {
    pl: {
      metaTitle: 'bluetube music — nieoficjalny klient YouTube Music',
      metaDesc: 'Nieoficjalny klient YouTube Music na Windows. Open source na licencji AGPL-3.0.',
      nav_new: 'Nowości', nav_features: 'Funkcje', nav_download: 'Pobierz', nav_license: 'Licencja', nav_credits: 'Podziękowania',
      creditsMetaTitle: 'Podziękowania — bluetube music', creditsMetaDesc: 'Osoby i projekty, które wspomogły rozwój bluetube music.',
      creditsKicker: 'Podziękowania', creditsTitle: 'Dziękujemy za pomoc', creditsSub: 'Osoby i projekty, które wspomogły rozwój bluetube music.',
      heroTitle: 'Twoja muzyka.<br /><span>Twoje niebo.</span>',
      heroSub: 'Nieoficjalny, ciemnoniebieski klient desktopowy YouTube Music — zbudowany na Electronie, z własnym layoutem i w pełni otwartym kodem.',
      heroCtaDownload: 'Pobierz na Windows', heroCtaFeatures: 'Poznaj funkcje',
      platWin: 'Windows', platAvailable: 'dostępne', platSoon: 'coming soon',
      shotAlt: 'Zrzut ekranu aplikacji bluetube music',
      secFeatures: 'Co potrafi',
      secFeaturesSub: 'Wszystko, czego oczekujesz od nowoczesnego klienta muzycznego — bez kompromisów.',
      chipTheme: 'Motyw ciemnoniebieski',
      roadmapTitle: 'W planach', tagSoon: 'Coming soon',
      rmDiscordT: 'Discord Rich Presence', rmDiscordD: 'Status w Discordzie z okładką i tytułem aktualnie granego utworu.',
      rmWidgetT: 'Widget Now Playing dla OBS', rmWidgetD: 'Przezroczysty widget do nakładki na stream — tytuł, wykonawca i okładka.',
      rmLastfmT: 'Scrobbling Last.fm', rmLastfmD: 'Odtwarzane utwory zapisywane na Twoim koncie Last.fm — statystyki i historia słuchania w chmurze.',
      rmPortsT: 'Wersje na macOS i Linux', rmPortsD: 'Port aplikacji na pozostałe systemy desktopowe.',
      secDownload: 'Pobierz',
      secDownloadSub: 'Jeden instalator, zero konfiguracji — wszystko potrzebne jest w środku.',
      dlWinT: 'Installer Windows',
      dlWinD: 'Setup.exe — instaluje się do %LOCALAPPDATA%, tworzy skrót w menu Start. Wymaga Windows 10/11 x64. Nie potrzebuje Pythona ani żadnych bibliotek.',
      dlWinBtn: 'Pobierz Setup.exe',
      dlSrcT: 'Kod źródłowy',
      dlSrcD: 'Cały projekt na GitHubie — możesz go przeglądać, forkować i dodawać własne funkcje. Wystarczy Node.js, żeby uruchomić.',
      dlNote: 'macOS i Linux — w planach. Chcesz pomóc? Zgłoś się przez <a href="https://github.com/kaitowicz/bluetube/issues" style="color:var(--accent)">issues</a>.',
      secLicense: 'Licencja',
      secLicenseSub: 'Open source — ale z zasadami.',
      licTitle: 'bluetube music jest wydawany na licencji GNU AGPL-3.0',
      licText: 'Możesz swobodnie przeglądać kod, forkować go i dodawać własne funkcje — ale każda dystrybuowana wersja pochodna musi pozostać open source na tej samej licencji.',
      licL1: 'Forkuj, edytuj, dodawaj ficzery — śmiało.',
      licL2: 'Dystrybuujesz zmodyfikowaną wersję? Udostępnij jej pełne źródła na AGPL-3.0.',
      licL3: 'Zamknięte, komercyjne narzędzia zbudowane na tym kodzie — nie wchodzą w grę.',
      ctaTitle: 'Zbuduj swój własny klient',
      ctaSub: 'Klonuj repozytorium, zainstaluj zależności i włącz muzykę.',
      footerNote: 'bluetube music — nieoficjalny projekt, niepowiązany z Google ani YouTube.',
      fLicense: 'Licencja',
      /* karty funkcji */
      f1t: 'Pełna obsługa YouTube Music', f1d: 'Home, wyszukiwarka z wynikami na żywo, playlisty, polubione, historia, albumy i radio — wszystko z YouTube Music.',
      f2t: 'Pobieranie do MP3', f2d: 'Wbudowane pobieranie utworów prosto do plików MP3 — bez dodatkowych narzędzi i konwerterów.',
      f3t: 'Zakładka Pobrane', f3d: 'Twoje MP3-y w jednym miejscu — odtwarzaj je offline, bezpośrednio z aplikacji, razem z kolejką.',
      f4t: 'Sterowanie Bluetooth', f4d: 'Obsługa klawiszy multimedialnych i Bluetooth — pauza, następny i poprzedni utwór z Twoich słuchawek.',
      f5t: 'Teksty piosenek', f5d: 'Tekst utworu z synchronizacją linii — kliknij linijkę, aby przeskoczyć do fragmentu.',
      f6t: 'Pełna kontrola odtwarzania', f6d: 'Głośność, wyciszenie, przewijanie postępu, kolejka z drag & drop, losowość i powtarzanie.',
      f7t: 'Szybko i z pamięcią', f7d: 'Cache zakładek i ostatniego utworu — otwierasz aplikację i muzyka gra dalej, a zakładki ładują się błyskawicznie.',
      f8t: 'Własny układ okna', f8d: 'Okno bez ramki systemowej, własny pasek tytułu i automatyczne skalowanie interfejsu — wygląda jak natywna aplikacja.',
      f9t: 'Polski i angielski', f9d: 'Interfejs automatycznie po polsku lub angielsku — zależnie od języka systemu.',
    },
    en: {
      metaTitle: 'bluetube music — unofficial YouTube Music client',
      metaDesc: 'An unofficial YouTube Music desktop client for Windows. Open source under AGPL-3.0.',
      nav_new: 'News', nav_features: 'Features', nav_download: 'Download', nav_license: 'License', nav_credits: 'Credits',
      creditsMetaTitle: 'Credits — bluetube music', creditsMetaDesc: 'People and projects that helped build bluetube music.',
      creditsKicker: 'Credits', creditsTitle: 'Thank you for your help', creditsSub: 'People and projects that helped build bluetube music.',
      heroTitle: 'Your music.<br /><span>Your sky.</span>',
      heroSub: 'An unofficial, dark-blue desktop YouTube Music client — built on Electron, with its own layout and fully open code.',
      heroCtaDownload: 'Download for Windows', heroCtaFeatures: 'Explore features',
      platWin: 'Windows', platAvailable: 'available', platSoon: 'coming soon',
      shotAlt: 'Screenshot of the bluetube music app',
      secFeatures: 'What it can do',
      secFeaturesSub: 'Everything you expect from a modern music client — no compromises.',
      chipTheme: 'Dark-blue theme',
      roadmapTitle: 'Coming up', tagSoon: 'Coming soon',
      rmDiscordT: 'Discord Rich Presence', rmDiscordD: 'Discord status with cover art and the currently playing track.',
      rmWidgetT: 'OBS Now Playing widget', rmWidgetD: 'Transparent streaming overlay widget — title, artist and cover art.',
      rmLastfmT: 'Last.fm scrobbling', rmLastfmD: 'Played tracks logged to your Last.fm account — cloud stats and listening history.',
      rmPortsT: 'macOS and Linux builds', rmPortsD: 'Ports of the app for the remaining desktop systems.',
      secDownload: 'Download',
      secDownloadSub: 'One installer, zero configuration — everything you need is inside.',
      dlWinT: 'Windows installer',
      dlWinD: 'Setup.exe — installs to %LOCALAPPDATA%, creates a Start menu shortcut. Requires Windows 10/11 x64. No Python or extra libraries needed.',
      dlWinBtn: 'Download Setup.exe',
      dlSrcT: 'Source code',
      dlSrcD: 'The whole project on GitHub — browse it, fork it, add your own features. Just Node.js to run it.',
      dlNote: 'macOS and Linux — planned. Want to help? Reach out via <a href="https://github.com/kaitowicz/bluetube/issues" style="color:var(--accent)">issues</a>.',
      secLicense: 'License',
      secLicenseSub: 'Open source — but with rules.',
      licTitle: 'bluetube music is released under the GNU AGPL-3.0 license',
      licText: 'You are free to browse the code, fork it and add your own features — but every distributed derivative must remain open source under the same license.',
      licL1: 'Fork it, edit it, add features — go ahead.',
      licL2: 'Distributing a modified version? Publish its full sources under AGPL-3.0.',
      licL3: 'Closed, commercial tools built on this code — not allowed.',
      ctaTitle: 'Build your own client',
      ctaSub: 'Clone the repository, install dependencies and start the music.',
      footerNote: 'bluetube music — an unofficial project, not affiliated with Google or YouTube.',
      fLicense: 'License',
      f1t: 'Full YouTube Music support', f1d: 'Home, live search results, playlists, Liked, history, albums and radio — all from YouTube Music.',
      f2t: 'MP3 downloads', f2d: 'Built-in track downloading straight to MP3 files — no extra tools or converters.',
      f3t: 'Downloads tab', f3d: 'Your MP3s in one place — play them offline, straight from the app, together with the queue.',
      f4t: 'Bluetooth controls', f4d: 'Media key and Bluetooth support — pause, next and previous track from your headphones.',
      f5t: 'Lyrics', f5d: 'Track lyrics with line sync — click a line to jump to that part.',
      f6t: 'Full playback control', f6d: 'Volume, mute, seeking, drag & drop queue, shuffle and repeat.',
      f7t: 'Fast and cached', f7d: 'Cached tabs and last track — open the app and music keeps playing, tabs load instantly.',
      f8t: 'Custom window layout', f8d: 'Frameless window, custom title bar and automatic UI scaling — looks like a native app.',
      f9t: 'Polish and English', f9d: 'Interface automatically in Polish or English — depending on your system language.',
    },
  };

  const raw = (navigator.language || 'en').toLowerCase();
  const stored = localStorage.getItem('bt-lang');
  const lang = ['pl', 'en'].includes(stored) ? stored : (raw.startsWith('pl') ? 'pl' : 'en');
  const T = dict[lang] || dict.en;

  window.t = (key) => T[key] ?? dict.en[key] ?? key;
  window.LANG = lang;

  const apply = () => {
    document.documentElement.lang = lang;
    document.title = t('metaTitle');
    const md = document.querySelector('meta[name="description"]');
    if (md) md.content = t('metaDesc');
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-alt]').forEach((el) => { el.alt = t(el.dataset.i18nAlt); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  window.applyI18n = apply;
})();
