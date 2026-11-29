/* bluetube music — i18n (PL/EN, auto-detect, EN fallback) */
(function () {
  const dict = {
    pl: {
      nav_home: 'Home', nav_search: 'Szukaj', nav_playlists: 'Playlisty', nav_liked: 'Polubione', nav_history: 'Historia', nav_downloads: 'Pobrane',
      guest: 'Gość', signedIn: 'Zalogowany', signedOut: 'Niezalogowany', loadingAccount: 'Wczytywanie konta…',
      login: 'Zaloguj', logout: 'Wyloguj',
      searchPlaceholder: 'Szukaj utworu, artysty, albumu, playlisty…',
      queue: 'Kolejka', queueEmpty: 'Kolejka jest pusta.', clear: 'Wyczyść', remove: 'Usuń',
      chooseMusic: 'Wybierz muzykę', libraryAwaits: 'Twoja biblioteka czeka',
      like: 'Polub', shuffle: 'Losowo', prev: 'Poprzedni', playPause: 'Odtwórz/Pauza', next: 'Następny', repeat: 'Powtarzanie',
      lyrics: 'Tekst', close: 'Zamknij', songLyrics: 'Tekst piosenki', mute: 'Wycisz',
      minimize: 'Minimalizuj', maximize: 'Maksymalizuj', closeWin: 'Zamknij',
      switching: 'przełączanie', addToQueue: 'Dodaj do kolejki',
      alreadyInQueue: 'Już jest w kolejce', addedToQueue: 'Dodano do kolejki: {title}', track: 'utwór',
      loading: 'Ładowanie…', loadingLyrics: 'Ładowanie tekstu…',
      homeTagline: 'Odkrywaj muzykę, playlisty i radio — wszystko w jednym miejscu.',
      playlistsForYou: 'Playlisty dla Ciebie', worthListening: 'Warte posłuchania',
      noData: 'Brak danych. Spróbuj ponownie.',
      yourPlaylists: 'Twoje playlisty', playlistsFromAccount: 'Biblioteka playlist z konta Google.',
      noPlaylists: 'Brak playlist. Zaloguj się, aby zobaczyć bibliotekę.',
      likedSongs: 'Polubione utwory', likedCount: ({ n }) => `${n} ${n === 1 ? 'utwór zapisany' : n < 5 ? 'utwory zapisane' : 'utworów zapisanych'} na Twoim koncie.`,
      noLiked: 'Brak polubionych utworów.',
      historyTitle: 'Historia odsłuchów', historySub: 'Ostatnio grane utwory.', noHistory: 'Brak historii.',
      searchPrompt: 'Wpisz frazę w wyszukiwarce powyżej, aby znaleźć muzykę.',
      resultsFor: 'Wyniki dla „{q}”', resultsStats: ({ s, o }) => `${s} utworów, ${o} playlist/artystów.`,
      songs: 'Utwory', playlistsArtists: 'Playlisty i artyści', nothingFound: 'Nic nie znaleziono.',
      playlist: 'Playlista', tracksCount: ({ n }) => `${n} ${n === 1 ? 'utwór' : n < 5 ? 'utwory' : 'utworów'}`,
      playAll: 'Odtwórz wszystko', play: 'Odtwórz', shuffleBtn: 'Tasuj',
      monthlyListeners: 'słuchaczy miesięcznie', artist: 'Artysta', topSongs: 'Najpopularniejsze',
      albums: 'Albumy', videos: 'Teledyski', relatedArtists: 'Podobni artyści', noArtistData: 'Brak danych o artyście.',
      similarSongs: 'Podobne utwory', searchResults: 'Wyniki z wyszukiwarki.',
      untitled: 'Bez tytułu', error: 'Błąd',
      couldNotPlay: 'Nie udało się odtworzyć utworu.', audioError: 'Błąd odtwarzania audio. Spróbuj inny utwór.',
      pickTrack: 'Najpierw wybierz utwór', loginToLike: 'Zaloguj się, aby polubić utwór',
      addedToLiked: 'Dodano do polubionych', removedFromLiked: 'Usunięto z polubionych',
      repeatOff: 'Powtarzanie: wył.', repeatAll: 'Powtarzanie: wszystko', repeatOne: 'Powtarzanie: jeden',
      noTrack: 'Brak utworu.', noLyricsForTrack: 'Brak tekstu dla tego utworu.', noLyrics: 'Brak tekstu.',
      logoutConfirmTitle: 'Wylogować?', logoutConfirmText: 'Czy na pewno chcesz się wylogować z konta?',
      cancel: 'Anuluj', confirmLogout: 'Tak, wyloguj',
      more: 'Więcej', share: 'Udostępnij', linkCopied: 'Link skopiowany do schowka',
      addToPlaylist: 'Dodaj do playlisty', addedToPlaylist: 'Dodano do playlisty',
      download: 'Pobierz', exportMp3: 'Eksportuj MP3…', downloading: 'Pobieranie…',
      downloadDone: 'Zapisano na dysku', downloadFailed: 'Pobieranie nie powiodło się',
      newPlaylistPh: 'Nazwa nowej playlisty', createAndAdd: 'Utwórz i dodaj', selectPlaylist: 'Wybierz playlistę',
      downloadsTitle: 'Pobrane utwory', downloadsSub: ({ n }) => `${n} ${n === 1 ? 'plik MP3' : n < 5 ? 'pliki MP3' : 'plików MP3'} w folderze Muzyka\\bluetube.`,
      noDownloads: 'Brak pobranych utworów. Użyj menu ⋯ przy utworze i wybierz „Pobierz” lub „Eksportuj MP3”.',
      openFolder: 'Otwórz folder',
    },
    en: {
      nav_home: 'Home', nav_search: 'Search', nav_playlists: 'Playlists', nav_liked: 'Liked', nav_history: 'History', nav_downloads: 'Downloads',
      guest: 'Guest', signedIn: 'Signed in', signedOut: 'Not signed in', loadingAccount: 'Loading account…',
      login: 'Sign in', logout: 'Sign out',
      searchPlaceholder: 'Search for a song, artist, album, playlist…',
      queue: 'Queue', queueEmpty: 'Queue is empty.', clear: 'Clear', remove: 'Remove',
      chooseMusic: 'Choose music', libraryAwaits: 'Your library awaits',
      like: 'Like', shuffle: 'Shuffle', prev: 'Previous', playPause: 'Play/Pause', next: 'Next', repeat: 'Repeat',
      lyrics: 'Lyrics', close: 'Close', songLyrics: 'Song lyrics', mute: 'Mute',
      minimize: 'Minimize', maximize: 'Maximize', closeWin: 'Close',
      switching: 'switching', addToQueue: 'Add to queue',
      alreadyInQueue: 'Already in queue', addedToQueue: 'Added to queue: {title}', track: 'track',
      loading: 'Loading…', loadingLyrics: 'Loading lyrics…',
      homeTagline: 'Discover music, playlists and radio — all in one place.',
      playlistsForYou: 'Playlists for you', worthListening: 'Worth a listen',
      noData: 'No data. Try again.',
      yourPlaylists: 'Your playlists', playlistsFromAccount: 'Playlist library from your Google account.',
      noPlaylists: 'No playlists. Sign in to see your library.',
      likedSongs: 'Liked songs', likedCount: ({ n }) => `${n} liked song${n === 1 ? '' : 's'} on your account.`,
      noLiked: 'No liked songs.',
      historyTitle: 'Listening history', historySub: 'Recently played songs.', noHistory: 'No history.',
      searchPrompt: 'Type a phrase in the search bar above to find music.',
      resultsFor: 'Results for "{q}"', resultsStats: ({ s, o }) => `${s} songs, ${o} playlists/artists.`,
      songs: 'Songs', playlistsArtists: 'Playlists & artists', nothingFound: 'Nothing found.',
      playlist: 'Playlist', tracksCount: ({ n }) => `${n} track${n === 1 ? '' : 's'}`,
      playAll: 'Play all', play: 'Play', shuffleBtn: 'Shuffle',
      monthlyListeners: 'monthly listeners', artist: 'Artist', topSongs: 'Top songs',
      albums: 'Albums', videos: 'Videos', relatedArtists: 'Related artists', noArtistData: 'No artist data.',
      similarSongs: 'Similar songs', searchResults: 'Search results.',
      untitled: 'Untitled', error: 'Error',
      couldNotPlay: 'Could not play this track.', audioError: 'Audio playback error. Try another track.',
      pickTrack: 'Pick a track first', loginToLike: 'Sign in to like songs',
      addedToLiked: 'Added to Liked', removedFromLiked: 'Removed from Liked',
      repeatOff: 'Repeat: off', repeatAll: 'Repeat: all', repeatOne: 'Repeat: one',
      noTrack: 'No track.', noLyricsForTrack: 'No lyrics for this track.', noLyrics: 'No lyrics.',
      logoutConfirmTitle: 'Sign out?', logoutConfirmText: 'Are you sure you want to sign out of your account?',
      cancel: 'Cancel', confirmLogout: 'Yes, sign out',
      more: 'More', share: 'Share', linkCopied: 'Link copied to clipboard',
      addToPlaylist: 'Add to playlist', addedToPlaylist: 'Added to playlist',
      download: 'Download', exportMp3: 'Export MP3…', downloading: 'Downloading…',
      downloadFailed: 'Download failed', downloadDone: 'Saved to disk',
      newPlaylistPh: 'New playlist name', createAndAdd: 'Create & add', selectPlaylist: 'Select a playlist',
      downloadsTitle: 'Downloaded songs', downloadsSub: ({ n }) => `${n} MP3 file${n === 1 ? '' : 's'} in the Music\\bluetube folder.`,
      noDownloads: 'No downloaded tracks yet. Use the ⋯ menu on a track and choose "Download" or "Export MP3".',
      openFolder: 'Open folder',
    },
  };

  const raw = (navigator.language || 'en').toLowerCase();
  const lang = raw.startsWith('pl') ? 'pl' : 'en';
  const T = dict[lang] || dict.en;

  window.t = (key, vars) => {
    let v = T[key] ?? dict.en[key] ?? key;
    if (typeof v === 'function') return String(v(vars || {}));
    if (vars) for (const k of Object.keys(vars)) v = String(v).replaceAll(`{${k}}`, vars[k]);
    return v;
  };
  window.LANG = lang;
  document.documentElement.lang = lang;

  const apply = () => {
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = window.t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = window.t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = window.t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = window.t(el.dataset.i18nTitle); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  window.applyI18n = apply;
})();
