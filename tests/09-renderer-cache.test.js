'use strict';
const path = require('path');
const { test, ok, equal, deepEqual, rejects, flush, sleep } = require('./lib/harness');
const { loadScripts, createStorage } = require('./lib/env');
const root = path.join(__dirname, '..');
const CACHE = path.join(root, 'renderer', 'lib', 'cache.js');
const rel = path.relative(root, CACHE).replace(/\\/g, '/');

function setup(ops = {}) {
  const storage = createStorage(ops.storageInit || {});
  if (ops.wrapStorage) ops.wrapStorage(storage);
  const env = loadScripts([rel], { localStorage: storage, manualTimers: true });
  return { env, storage, timers: env._timers };
}

test(69, 'cache: cacheWrite/read/fresh respektują prefiks i TTL', () => {
  const { env, storage } = setup();
  equal(env.cacheRead('home'), null);
  env.cacheWrite('home', { a: 1 });
  const homeEntry = env.cacheRead('home');
  ok(homeEntry && typeof homeEntry.t === 'number');
  equal(homeEntry.v.a, 1);
  ok(storage.getItem('bluetube:cache:home'), 'wpis musi trafić do localStorage z prefiksem');
  deepEqual(env.cacheFresh('home', 10000), { a: 1 });
  equal(env.cacheFresh('home', -1), null, 'ujemny TTL = zawsze nieświeży');
  // stare dane w localStorage (poza pamięcią) są czytane i parsowane
  const old = JSON.stringify({ t: Date.now() - 5000, v: { old: true } });
  storage.setItem('bluetube:cache:playlists', old);
  deepEqual(env.cacheRead('playlists'), { t: Date.now() - 5000, v: { old: true } });
  equal(env.cacheFresh('playlists', 1000), null);
  deepEqual(env.cacheFresh('playlists', 10000), { old: true });
  // uszkodzony wpis
  storage.setItem('bluetube:cache:broken', '{ zle');
  equal(env.cacheRead('broken'), null);
});

test(70, 'cache: cacheRemove usuwa z pamięci i localStorage, cacheClearAll czyści wszystko z prefiksem', () => {
  const { env, storage } = setup({ storageInit: { 'inny:klucz': 'zostaje' } });
  env.cacheWrite('home', 1);
  env.cacheWrite('liked', 2);
  env.cacheRemove('home');
  equal(env.cacheRead('home'), null);
  equal(storage.getItem('bluetube:cache:home'), null);
  ok(storage.getItem('bluetube:cache:liked'));
  env.cacheWrite('x', 'y');
  env.cacheRemove('nie-istnieje');
  env.cacheClearAll();
  equal(storage.getItem('bluetube:cache:liked'), null);
  equal(storage.getItem('bluetube:cache:x'), null);
  equal(storage.getItem('inny:klucz'), 'zostaje', 'obce klucze nie mogą być ruszane');
  equal(env.cacheRead('liked'), null);
});

test(71, 'cache: loadTabData zwraca świeży cache natychmiast i nie woła fetchera', async () => {
  const { env } = setup();
  let fetched = 0;
  const painted = [];
  env.cacheWrite('home', ['stare']);
  const freshKey = 'home';
  const fresh = env.cacheFresh(freshKey, 1000);
  // wyczyść i ustaw wpis z przyszłością? prościej: TTL ogromny
  const res = await env.loadTabData(freshKey, 1e12, async () => { fetched++; return ['nowe']; }, (v) => painted.push(v));
  deepEqual(res, ['stare']);
  equal(fetched, 0);
  deepEqual(painted, [['stare']]);
  ok(fresh);
});

test(72, 'cache: loadTabData maluje nieświeży cache, odświeża i łączy równoległe ładowania', async () => {
  const { env } = setup();
  env.cacheWrite('liked', ['stale']);
  // wymuś nieświeżość
  const raw = env.cacheRead('liked');
  raw.t = Date.now() - 10 * 60e3;
  env.localStorage.setItem('bluetube:cache:liked', JSON.stringify(raw));
  env.cacheMemory.set('liked', raw);
  let fetcherCalls = 0;
  let resolveFetch;
  const fetcher = () => { fetcherCalls++; return new Promise((r) => { resolveFetch = r; }); };
  const painted = [];
  const p1 = env.loadTabData('liked', 1000, fetcher, (v) => painted.push(['p1', v]));
  const p2 = env.loadTabData('liked', 1000, fetcher, (v) => painted.push(['p2', v]));
  await flush();
  equal(fetcherCalls, 1, 'równoległe ładowanie tej samej zakładki = jeden fetch');
  deepEqual(painted.slice(0, 2), [['p1', ['stale']], ['p2', ['stale']]]);
  resolveFetch(['nowe']);
  const [r1, r2] = await Promise.all([p1, p2]);
  deepEqual(r1, ['nowe']);
  deepEqual(r2, ['nowe']);
  deepEqual(env.cacheFresh('liked', 1000), ['nowe']);
  deepEqual(painted.slice(2), [['p1', ['nowe']]]);
});

test(73, 'cache: loadTabData przy błędzie zwraca nieświeży cache, a bez cache rzuca dalej', async () => {
  const { env } = setup();
  env.cacheWrite('history', ['stare']);
  const raw = env.cacheRead('history');
  raw.t = Date.now() - 10 * 60e3;
  env.localStorage.setItem('bluetube:cache:history', JSON.stringify(raw));
  env.cacheMemory.set('history', raw);
  const res = await env.loadTabData('history', 1000, async () => { throw new Error('sieć'); });
  deepEqual(res, ['stare']);
  const { env: env2 } = setup();
  await rejects(() => env2.loadTabData('search', 1000, async () => { throw new Error('sieć padła'); }), /sieć padła/);
  // po błędzie można ponowić
  let n = 0;
  const retry = await env2.loadTabData('search', 1000, async () => { n++; return ['ok']; });
  deepEqual(retry, ['ok']);
  equal(n, 1);
});

test(74, 'cache: cacheClearAll unieważnia trwające ładowanie (późny wynik nie nadpisze cache)', async () => {
  const { env } = setup();
  let resolveFetch;
  const p = env.loadTabData('home', 1000, () => new Promise((r) => { resolveFetch = r; }));
  await flush();
  env.cacheClearAll();
  resolveFetch(['po clear']);
  deepEqual(await p, ['po clear'], 'wynik wraca do wołającego');
  equal(env.cacheRead('home'), null, 'ale nie może trafić do cache po wyczyszczeniu');
});

test(75, 'cache: brak miejsca (QuotaExceeded) usuwa 3 najstarsze wpisy i ponawia zapis', () => {
  const storageInit = {};
  const base = Date.now() - 100000;
  for (let i = 0; i < 5; i++) {
    storageInit[`bluetube:cache:old${i}`] = JSON.stringify({ t: base + i * 1000, v: i });
  }
  let failNext = true;
  const env = loadScripts([rel], {
    localStorage: createStorage(storageInit),
  });
  // nadpisujemy localStorage setItem tak, żeby pierwszy zapis nowego klucza rzucił QuotaExceeded
  const origSet = env.localStorage.setItem;
  env.localStorage.setItem = (k, v) => {
    if (k === 'bluetube:cache:new' && failNext) { failNext = false; const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    return origSet(k, v);
  };
  env.cacheWrite('new', 'wartość');
  equal(env.cacheRead('new').v, 'wartość');
  ok(env.localStorage.getItem('bluetube:cache:new'), 'po ponowieniu wpis musi być zapisany');
  for (let i = 0; i < 3; i++) {
    equal(env.localStorage.getItem(`bluetube:cache:old${i}`), null, `old${i} (najstarszy) powinien zostać usunięty`);
  }
  for (let i = 3; i < 5; i++) {
    ok(env.localStorage.getItem(`bluetube:cache:old${i}`), `old${i} (nowszy) nie powinien być usuwany`);
  }
});
