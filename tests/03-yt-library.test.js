'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, ok, equal, deepEqual, rejects } = require('./lib/harness');
const root = path.join(__dirname, '..');

const createLibrary = require(path.join(root, 'main', 'yt-library.js'));
const { simplify, flatten, vidFromString, isVideoId } = createLibrary._internals;

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const ID1 = 'aaaaaaaaaaa';
const ID2 = 'bbbbbbbbbbb';
const ID3 = 'ccccccccccc';

function setup(overrides = {}) {
  const ipc = new Map();
  const calls = [];
  const client = {
    getSong: async (id) => { calls.push(['getSong', id]); return { videoDetails: { lengthSeconds: '215' } }; },
    search: async (q, o) => { calls.push(['search', q, o]); return [{ videoId: ID1, title: 'T', artists: [{ name: 'A', id: 'UC1' }] }]; },
    rateSong: async (id, r) => { calls.push(['rateSong', id, r]); return true; },
    addPlaylistItems: async (pid, o) => { calls.push(['addPlaylistItems', pid, o]); return { status: 'STATUS_SUCCEEDED' }; },
    createPlaylist: async (t, d, o) => { calls.push(['createPlaylist', t, d, o]); return { playlistId: 'VL123' }; },
    editPlaylist: async (id, o) => { calls.push(['editPlaylist', id, o]); return { status: 'STATUS_SUCCEEDED' }; },
    removePlaylistItems: async (id, v) => { calls.push(['removePlaylistItems', id, v]); return { status: 'STATUS_SUCCEEDED' }; },
    getAlbumBrowseId: async (id) => { calls.push(['getAlbumBrowseId', id]); return 'MPREb_123'; },
    getAlbum: async (id) => { calls.push(['getAlbum', id]); return { title: 'Album', artists: [{ name: 'Art' }], tracks: [{ videoId: ID1, title: 'P1' }] }; },
    ...overrides.client,
  };
  const dialog = {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    ...overrides.dialog,
  };
  const app = { getPath: () => tmp('bt-docs-') };
  const lib = createLibrary({ app, dialog, getMainWindow: () => null, getClient: async () => client });
  lib.registerIpc({ handle: (ch, fn) => ipc.set(ch, fn) });
  const invoke = (ch, ...args) => ipc.get(ch)(null, ...args);
  return { lib, invoke, calls, client, ipc };
}

test(20, 'yt-library: isVideoId akceptuje tylko dokładnie 11 znaków [\\w-]', () => {
  ok(isVideoId(ID1));
  ok(isVideoId('abcDEF123_-'));
  ok(!isVideoId('short'));
  ok(!isVideoId('aaaaaaaaaaaa'));
  ok(!isVideoId('aaaaaaaaaa!'));
  ok(!isVideoId(''));
  ok(!isVideoId(null));
  ok(!isVideoId(12345678901));
  ok(!isVideoId('aaaa aaaaaa'));
});

test(21, 'yt-library: vidFromString wyciąga id z linków watch, youtu.be, shorts, embed, live', () => {
  equal(vidFromString(`https://www.youtube.com/watch?v=${ID1}`), ID1);
  equal(vidFromString(`https://music.youtube.com/watch?v=${ID2}&list=RD`), ID2);
  equal(vidFromString(`https://youtu.be/${ID1}?t=42`), ID1);
  equal(vidFromString(`https://www.youtube.com/shorts/${ID2}`), ID2);
  equal(vidFromString(`https://www.youtube.com/embed/${ID3}`), ID3);
  equal(vidFromString(`https://www.youtube.com/live/${ID1}`), ID1);
  equal(vidFromString(ID2), ID2);
  equal(vidFromString('https://youtube.com/watch?v=short'), '');
  equal(vidFromString('https://example.com/nic'), '');
  equal(vidFromString(''), '');
  equal(vidFromString(null), '');
});

test(22, 'yt-library: simplify mapuje pola nowego i starego API z bezpiecznymi domyślnymi', () => {
  const v = simplify({
    videoId: ID1, title: 'Tytuł', artists: [{ name: 'Art', id: 'UC9' }], length: '3:45',
    thumbnail: [{ url: 'https://i.ytimg.com/x.jpg' }], views: '1K', likeStatus: 'LIKE',
  });
  equal(v.id, ID1);
  equal(v.type, 'video');
  equal(v.title, 'Tytuł');
  equal(v.artist, 'Art');
  equal(v.artistId, 'UC9');
  equal(v.duration, '3:45');
  equal(v.thumbnail, 'https://i.ytimg.com/x.jpg');
  equal(v.views, '1K');
  equal(v.liked, true);
  equal(v.disliked, false);
  const p = simplify({ playlistId: 'PL1', title: 'Lista', author: { name: 'Autor' }, thumbnails: [{ url: 'old.jpg' }], duration_seconds: 125 });
  equal(p.id, 'PL1');
  equal(p.type, 'playlist');
  equal(p.artist, 'Autor');
  equal(p.thumbnail, 'old.jpg');
  equal(p.duration, '2:05');
  const a = simplify({ browseId: 'UC1', artist: 'Golas', resultType: 'artist', likeStatus: 'DISLIKE' });
  equal(a.id, 'UC1');
  equal(a.type, 'artist');
  equal(a.title, 'Golas');
  equal(a.liked, false);
  equal(a.disliked, true);
  const empty = simplify();
  equal(empty.title, 'Bez tytułu');
  equal(empty.id, '');
  equal(empty.type, 'item');
  equal(simplify({ videoId: ID1, duration_seconds: 59 }).duration, '0:59');
});

test(23, 'yt-library: flatten spłaszcza zagnieżdżone sekcje, deduplikuje i zachowuje kolejność', () => {
  const a = { title: 'A' };
  const b = { title: 'B' };
  const c = { title: 'C' };
  const source = [
    a,
    { title: 'Sekcja', items: [b, a, { contents: [c, { title: 'A' }] }] },
    null, 'tekst', 42, [a],
  ];
  const out = flatten(source);
  deepEqual(out.map((x) => x.title), ['A', 'Sekcja', 'B', 'C', 'A']);
  // ten sam obiekt nie może wystąpić dwa razy
  const b2 = { title: 'Powtórka' };
  deepEqual(flatten([b2, b2, { items: [b2] }]), [b2]);
  // element tylko z miniaturą jest przepuszczany raz
  const thumbOnly = { thumbnail: [] };
  deepEqual(flatten([thumbOnly, thumbOnly]), [thumbOnly]);
  deepEqual(flatten([]), []);
  deepEqual(flatten(), []);
  deepEqual(flatten(undefined), []);
});

test(24, 'yt-library: yt:duration waliduje id, cache-uje i łączy równoległe zapytania', async () => {
  const { invoke, calls } = setup();
  await rejects(() => invoke('yt:duration', 'zle'), /Nieprawidłowy identyfikator utworu/);
  await rejects(() => invoke('yt:duration', ''), /Nieprawidłowy identyfikator utworu/);
  await rejects(() => invoke('yt:duration', null), /Nieprawidłowy identyfikator utworu/);
  const [d1, d2] = await Promise.all([invoke('yt:duration', ID1), invoke('yt:duration', ID1)]);
  equal(d1, 215);
  equal(d2, 215);
  equal(calls.filter((c) => c[0] === 'getSong').length, 1, 'równoległe prośby muszą dzielić jedno getSong');
  equal(await invoke('yt:duration', ID1), 215);
  equal(calls.filter((c) => c[0] === 'getSong').length, 1, 'drugie pytanie ma iść z cache');
});

test(25, 'yt-library: yt:duration nie cache-uje null/0 i propaguje błąd z sensownym komunikatem', async () => {
  let length = '0';
  let fail = false;
  const { invoke, calls } = setup({
    client: {
      getSong: async (id) => {
        calls.push(['getSong', id]);
        if (fail) throw new Error('sieć padła');
        return { videoDetails: { lengthSeconds: length } };
      },
    },
  });
  equal(await invoke('yt:duration', ID2), null);
  equal(await invoke('yt:duration', ID2), null);
  equal(calls.filter((c) => c[0] === 'getSong').length, 2, 'null nie może być trzymany w cache');
  length = '123';
  equal(await invoke('yt:duration', ID2), 123);
  fail = true;
  await rejects(() => invoke('yt:duration', ID3), /sieć padła/);
  // to samo id po błędzie może być ponowione (in-flight jest czyszczony)
  fail = false;
  equal(await invoke('yt:duration', ID3), 123);
});

test(26, 'yt-library: yt:search zwraca [] dla pustego zapytania, ogranicza limit i filtruje filtry', async () => {
  const { invoke, calls } = setup();
  deepEqual(await invoke('yt:search', '   '), []);
  deepEqual(await invoke('yt:search', ''), []);
  deepEqual(await invoke('yt:search', null), []);
  equal(calls.length, 0);
  const res = await invoke('yt:search', 'test', { limit: 999, filter: 'songs' });
  equal(res.length, 1);
  equal(res[0].id, ID1);
  equal(res[0].artist, 'A');
  deepEqual(calls[0], ['search', 'test', { limit: 50, filter: 'songs' }]);
  await invoke('yt:search', 'x', { limit: -5 });
  deepEqual(calls[1], ['search', 'x', { limit: 1 }]);
  await invoke('yt:search', 'x', { limit: 10, filter: 'zlyfiltr' });
  deepEqual(calls[2], ['search', 'x', { limit: 10 }]);
  await invoke('yt:search', 'x', { limit: 0 });
  deepEqual(calls[3], ['search', 'x', { limit: 30 }]);
});

test(27, 'yt-library: yt:add-to-playlist deduplikuje i filtruje id, pusta lista nic nie robi', async () => {
  const { invoke, calls } = setup();
  equal(await invoke('yt:add-to-playlist', 'PL1', [ID1, ID1, 'zle', ID2, null, 123]), 'STATUS_SUCCEEDED');
  equal(calls.length, 1);
  equal(calls[0][0], 'addPlaylistItems');
  equal(calls[0][1], 'PL1');
  deepEqual(calls[0][2].videoIds, [ID1, ID2]);
  equal(await invoke('yt:add-to-playlist', '', [ID1]), 'STATUS_SUCCEEDED');
  equal(await invoke('yt:add-to-playlist', 'PL1', ['zle', 'tez-zle']), 'STATUS_SUCCEEDED');
  equal(await invoke('yt:add-to-playlist', 'PL1', 'nie-tablica'), 'STATUS_SUCCEEDED');
  equal(calls.length, 1, 'puste listy nie mogą wołać klienta');
});

test(28, 'yt-library: yt:create-playlist waliduje nazwę i przycina do 150 znaków', async () => {
  const { invoke, calls } = setup();
  await rejects(() => invoke('yt:create-playlist', '   '), /Podaj nazwę playlisty/);
  await rejects(() => invoke('yt:create-playlist', null), /Podaj nazwę playlisty/);
  equal(calls.length, 0);
  const long = 'x'.repeat(400);
  const id = await invoke('yt:create-playlist', `  ${long}  `);
  equal(id, 'VL123');
  equal(calls[0][1].length, 150);
  equal(calls[0][2], '');
  deepEqual(calls[0][3], { privacyStatus: 'PRIVATE' });
  await invoke('yt:create-playlist', '  Moja  ');
  equal(calls[1][1], 'Moja');
});

test(29, 'yt-library: yt:edit-playlist filtruje nieznane pola i prywatność', async () => {
  const { invoke, calls } = setup();
  equal(await invoke('yt:edit-playlist', 'PL1', {}), 'STATUS_SUCCEEDED');
  equal(await invoke('yt:edit-playlist', 'PL1', { privacyStatus: 'HACK' }), 'STATUS_SUCCEEDED');
  equal(await invoke('yt:edit-playlist', 'PL1', { unknown: 'x' }), 'STATUS_SUCCEEDED');
  equal(calls.length, 0);
  await invoke('yt:edit-playlist', 'PL1', { title: `  ${'T'.repeat(200)} `, description: 'D'.repeat(6000), privacyStatus: 'UNLISTED', evil: 1 });
  equal(calls.length, 1);
  equal(calls[0][0], 'editPlaylist');
  equal(calls[0][1], 'PL1');
  equal(calls[0][2].title.length, 150);
  equal(calls[0][2].description.length, 5000);
  equal(calls[0][2].privacyStatus, 'UNLISTED');
  ok(!('evil' in calls[0][2]));
  await invoke('yt:edit-playlist', 'PL1', { title: 'Nowa' });
  deepEqual(calls[1][2], { title: 'Nowa' });
});

test(30, 'yt-library: yt:playlist-remove wymaga videoId i setVideoId', async () => {
  const { invoke, calls } = setup();
  equal(await invoke('yt:playlist-remove', 'PL1', []), 'STATUS_SUCCEEDED');
  equal(await invoke('yt:playlist-remove', 'PL1', [{ videoId: ID1 }, { setVideoId: 'S1' }, null, {}]), 'STATUS_SUCCEEDED');
  equal(calls.length, 0);
  await invoke('yt:playlist-remove', 'PL1', [
    { videoId: ID1, setVideoId: 'S1', extra: 1 },
    { videoId: ID2, setVideoId: null },
    { videoId: ID3, setVideoId: 'S3' },
  ]);
  equal(calls.length, 1);
  deepEqual(calls[0][2], [{ videoId: ID1, setVideoId: 'S1' }, { videoId: ID3, setVideoId: 'S3' }]);
});

test(31, 'yt-library: yt:import-playlist czyta linki, obiekty i filtruje złe id', async () => {
  const dir = tmp('bt-imp-');
  const fileA = path.join(dir, 'a.json');
  fs.writeFileSync(fileA, JSON.stringify({ name: 'Moja lista', links: [`https://youtube.com/watch?v=${ID1}`, `https://youtu.be/${ID2}?t=3`, 'zle'] }));
  const { invoke } = setup({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [fileA] }) } });
  const res = await invoke('yt:import-playlist');
  equal(res.name, 'Moja lista');
  equal(res.tracks.length, 2);
  deepEqual(res.tracks.map((t) => t.videoId), [ID1, ID2]);
  equal(res.tracks[0].title, '');
  // tablica obiektów + zagnieżdżone artists/album/thumbnails
  const fileB = path.join(dir, 'b.json');
  fs.writeFileSync(fileB, JSON.stringify([
    { videoId: ID1, title: 'T1', artists: [{ name: 'Art' }], album: { name: 'Alb' }, duration: '3:00' },
    { id: ID2, name: 'T2', author: 'Autor2', thumbnails: [{ url: 't-lo.jpg' }, { url: 't-hi.jpg' }] },
    { url: `https://youtu.be/${ID3}` },
    { videoId: 'zle' },
  ]));
  const { invoke: invokeB } = setup({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [fileB] }) } });
  const resB = await invokeB('yt:import-playlist');
  equal(resB.name, 'b', 'nazwa z nazwy pliku, gdy brak w JSON');
  equal(resB.tracks.length, 3);
  deepEqual(resB.tracks[0], { videoId: ID1, title: 'T1', artist: 'Art', album: 'Alb', duration: '3:00', thumbnail: '' });
  equal(resB.tracks[1].videoId, ID2);
  equal(resB.tracks[1].artist, 'Autor2');
  equal(resB.tracks[1].thumbnail, 't-hi.jpg');
  equal(resB.tracks[2].videoId, ID3);
  // uszkodzony JSON
  const fileC = path.join(dir, 'c.json');
  fs.writeFileSync(fileC, '{ zle');
  const { invoke: invokeC } = setup({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [fileC] }) } });
  const resC = await invokeC('yt:import-playlist');
  ok(typeof resC.error === 'string' && resC.error.length > 0);
});

test(32, 'yt-library: yt:import-playlist zwraca null przy anulowaniu', async () => {
  const { invoke } = setup({ dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } });
  equal(await invoke('yt:import-playlist'), null);
  const { invoke: inv2 } = setup({ dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [] }) } });
  equal(await inv2('yt:import-playlist'), null);
});

test(33, 'yt-library: yt:export-playlist czyści nazwę pliku i zapisuje JSON', async () => {
  const dir = tmp('bt-exp-');
  const saved = path.join(dir, 'out.json');
  let capturedPath = '';
  const { invoke } = setup({
    dialog: { showSaveDialog: async (_w, opts) => { capturedPath = opts.defaultPath; return { canceled: false, filePath: saved }; } },
  });
  const data = { name: 'Lista', tracks: [{ videoId: ID1 }] };
  equal(await invoke('yt:export-playlist', data, 'Tytuł: a/b*c?"<>|'), true);
  ok(!/[\\\\/:*?"<>|]/.test(path.basename(capturedPath)), `nazwa pliku ma niedozwolone znaki: ${path.basename(capturedPath)}`);
  ok(capturedPath.endsWith('.json'));
  deepEqual(JSON.parse(fs.readFileSync(saved, 'utf8')), data);
  ok(fs.readFileSync(saved, 'utf8').includes('\n  '), 'JSON ma być sformatowany');
  // pusta nazwa -> playlist
  await invoke('yt:export-playlist', data, '///');
  equal(path.basename(capturedPath), 'playlist.json');
  // anulowanie
  const { invoke: invCancel } = setup({ dialog: { showSaveDialog: async () => ({ canceled: true }) } });
  equal(await invCancel('yt:export-playlist', data, 'x'), false);
});

test(34, 'yt-library: yt:rate woła rateSong i opakowuje błąd', async () => {
  const { invoke, calls } = setup();
  equal(await invoke('yt:rate', ID1, 'LIKE'), true);
  deepEqual(calls[0], ['rateSong', ID1, 'LIKE']);
  const { invoke: invErr } = setup({ client: { rateSong: async () => { throw new Error('limit API'); } } });
  await rejects(() => invErr('yt:rate', ID1, 'LIKE'), /limit API/);
  const { invoke: invEmpty } = setup({ client: { rateSong: async () => { throw new Error(''); } } });
  await rejects(() => invEmpty('yt:rate', ID1, 'LIKE'), /Nie udało się pobrać danych/);
});

test(35, 'yt-library: yt:album rozwiązuje OLAK przez getAlbumBrowseId i mapuje utwory', async () => {
  const { invoke, calls } = setup();
  const res = await invoke('yt:album', 'OLAK5uy_abc');
  deepEqual(calls[0], ['getAlbumBrowseId', 'OLAK5uy_abc']);
  deepEqual(calls[1], ['getAlbum', 'MPREb_123']);
  equal(res.title, 'Album');
  equal(res.artist, 'Art');
  equal(res.tracks.length, 1);
  equal(res.tracks[0].videoId, ID1);
  const { invoke: inv2, calls: c2 } = setup();
  await inv2('yt:album', 'MPREb_xyz');
  ok(!c2.some((c) => c[0] === 'getAlbumBrowseId'), 'zwykły browseId nie może być mapowany');
  await rejects(() => inv2('yt:album', ''), /Brak identyfikatora albumu/);
});

test(36, 'yt-library: yt:playlist waliduje id i yt:history ogranicza limit', async () => {
  const { invoke, calls } = setup({
    client: {
      getPlaylist: async () => ({ playlistId: 'PL1', title: 'L', tracks: [{ videoId: ID1, title: 'A' }] }),
      getHistory: async () => Array.from({ length: 250 }, (_, i) => ({ videoId: ID1, title: `T${i}` })),
    },
  });
  await rejects(() => invoke('yt:playlist', ''), /Brak identyfikatora playlisty/);
  const p = await invoke('yt:playlist', 'PL1');
  equal(p.id, 'PL1');
  equal(p.tracks[0].videoId, ID1);
  const h1 = await invoke('yt:history', 5);
  equal(h1.length, 5);
  const h2 = await invoke('yt:history', 9999);
  equal(h2.length, 200);
  const h3 = await invoke('yt:history', -1);
  equal(h3.length, 1);
  equal(calls.length, 0);
});

test(37, 'yt-library: yt:playlist-remove ponawia ze świeżym setVideoId po błędzie 400', async () => {
  const removed = [];
  const { invoke } = setup({
    client: {
      removePlaylistItems: async (id, v) => {
        removed.push(v);
        if (removed.length === 1) throw new Error('Server returned HTTP 400. Precondition check failed.');
        return { status: 'STATUS_SUCCEEDED' };
      },
      getPlaylist: async () => ({ tracks: [{ videoId: ID1, setVideoId: 'S1-NEW' }, { videoId: ID2, setVideoId: 'S2' }] }),
    },
  });
  const res = await invoke('yt:playlist-remove', 'VLPL1', [{ videoId: ID1, setVideoId: 'S1-OLD' }]);
  equal(res, 'STATUS_SUCCEEDED');
  equal(removed.length, 2);
  deepEqual(removed[0], [{ videoId: ID1, setVideoId: 'S1-OLD' }]);
  deepEqual(removed[1], [{ videoId: ID1, setVideoId: 'S1-NEW' }]);
});

test(38, 'yt-library: yt:playlist-remove blokuje LM i daje czytelny błąd po nieudanej próbie', async () => {
  const { invoke, calls } = setup();
  await rejects(() => invoke('yt:playlist-remove', 'LM', [{ videoId: ID1, setVideoId: 'S1' }]), /Ulubione/);
  equal(calls.length, 0);
  const { invoke: inv2 } = setup({
    client: {
      removePlaylistItems: async () => { throw new Error('Server returned HTTP 400. Precondition check failed.'); },
      getPlaylist: async () => ({ tracks: [{ videoId: ID1, setVideoId: 'S1' }] }),
    },
  });
  await rejects(() => inv2('yt:playlist-remove', 'PL1', [{ videoId: ID1, setVideoId: 'S1' }]), /Otwórz playlistę ponownie/);
});
