'use strict';
const path = require('path');
const { test, ok, equal, deepEqual, flush } = require('./lib/harness');
const { loadScripts, createStorage } = require('./lib/env');
const root = path.join(__dirname, '..');
const DURATION = path.join(root, 'renderer', 'lib', 'duration.js');
const rel = path.relative(root, DURATION).replace(/\\/g, '/');

function setup(ops = {}) {
  const storage = createStorage(ops.storageInit || {});
  const calls = [];
  const durations = ops.durations || (() => 200);
  const document = ops.document || {
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  const env = loadScripts([rel], {
    localStorage: storage,
    document,
    manualTimers: true,
    globals: {
      ytmusic: {
        trackDuration: (id) => {
          calls.push(id);
          return typeof durations === 'function' ? durations(id) : durations;
        },
      },
    },
  });
  return { env, storage, calls, timers: env._timers };
}

test(63, 'duration: durOf formatuje sekundy, obiekty, stringi i godziny', () => {
  const { env } = setup();
  equal(env.durOf({ length: 215 }), '3:35');
  equal(env.durOf({ length: '215' }), '3:35');
  equal(env.durOf({ length: ' 215.9 ' }), '3:35');
  equal(env.durOf({ duration: 59 }), '0:59');
  equal(env.durOf({ duration_seconds: 3661 }), '1:01:01');
  equal(env.durOf({ durationSeconds: 3600 }), '1:00:00');
  equal(env.durOf({ length: { seconds: 125 } }), '2:05');
  equal(env.durOf({ duration: { totalSeconds: 90 } }), '1:30');
  equal(env.durOf({ length: '3:05' }), '3:05');
  equal(env.durOf({ length: '3:5' }), '3:05');
  equal(env.durOf({ length: '1:02:03' }), '1:02:03');
  equal(env.durOf({ length: '1:2:3' }), '1:02:03');
  equal(env.durOf({ length: '3:75' }), '3:75', 'niepoprawne sekundy zostają bez zmian');
  equal(env.durOf({ length: '1:75:00' }), '1:75:00');
  equal(env.durOf({ length: '' }), '');
  equal(env.durOf({}), '');
  equal(env.durOf(null), '');
  equal(env.durOf({ length: -5 }), '');
  equal(env.durOf({ length: 0 }), '');
});

test(64, 'duration: wpisy z localStorage ładują się tylko gdy poprawne', () => {
  const storageInit = {
    'bluetube:track-durations': JSON.stringify([
      ['aaaaaaaaaaa', 125],
      ['bbbbbbbbbbb', 0],
      ['ccccccccccc', -10],
      ['ddddddddddd', 'abc'],
      [123, 100],
      ['eeeeeeeeeee', 61.9],
    ]),
  };
  const { env } = setup({ storageInit });
  equal(env.durOf({ videoId: 'aaaaaaaaaaa' }), '2:05');
  equal(env.durOf({ videoId: 'bbbbbbbbbbb' }), '');
  equal(env.durOf({ videoId: 'ccccccccccc' }), '');
  equal(env.durOf({ videoId: 'ddddddddddd' }), '');
  equal(env.durOf({ videoId: 'eeeeeeeeeee' }), '1:01');
  // cache ma pierwszeństwo przed danymi z API
  equal(env.durOf({ videoId: 'aaaaaaaaaaa', length: 999 }), '2:05');
  // uszkodzony JSON w localStorage nie wywala skryptu
  const broken = setup({ storageInit: { 'bluetube:track-durations': '{ zle' } });
  equal(broken.env.durOf({ length: 30 }), '0:30');
});

test(65, 'duration: updateTrackDuration zapisuje do cache, ogranicza do 500 i zapisuje po 800 ms', () => {
  const { env, storage, timers } = setup();
  env.updateTrackDuration('aaaaaaaaaaa', 125);
  equal(env.durOf({ videoId: 'aaaaaaaaaaa' }), '2:05');
  equal(storage.getItem('bluetube:track-durations'), null, 'zapis jest odłożony (debounce)');
  timers.flushTimers(800);
  const saved = JSON.parse(storage.getItem('bluetube:track-durations'));
  deepEqual(saved, [['aaaaaaaaaaa', 125]]);
  // niepoprawne wartości są ignorowane
  env.updateTrackDuration('bbbbbbbbbbb', 0);
  env.updateTrackDuration('bbbbbbbbbbb', -3);
  env.updateTrackDuration('bbbbbbbbbbb', NaN);
  env.updateTrackDuration('bbbbbbbbbbb', Infinity);
  equal(env.durOf({ videoId: 'bbbbbbbbbbb' }), '');
  // limit 500 wpisów — najstarszy wypada
  for (let i = 0; i < 600; i++) {
    env.updateTrackDuration(`id${String(i).padStart(9, '0')}`, 100 + i);
  }
  const keys = [...env.trackDurations.keys()];
  equal(keys.length, 500);
  ok(!keys.includes('id000000000'), 'najstarszy wpis musi zostać usunięty');
  ok(keys.includes('id000000599'), 'najnowszy wpis musi zostać');
});

test(66, 'duration: requestTrackDuration deduplikuje, ignoruje puste i ładuje z concurrency 2', async () => {
  const resolvers = [];
  const { env, calls } = setup({
    durations: (id) => new Promise((resolve) => { resolvers.push({ id, resolve }); }),
  });
  env.requestTrackDuration('');
  env.requestTrackDuration(null);
  env.requestTrackDuration('aaaaaaaaaaa');
  env.requestTrackDuration('aaaaaaaaaaa'); // duplikat w kolejce/prośbie
  env.requestTrackDuration('bbbbbbbbbbb');
  env.requestTrackDuration('ccccccccccc');
  await flush();
  deepEqual(calls, ['aaaaaaaaaaa', 'bbbbbbbbbbb'], 'max 2 równoległe i bez duplikatów');
  // kończymy pierwszą -> startuje trzecia
  resolvers.shift().resolve(100);
  await flush();
  deepEqual(calls, ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
  equal(env.durOf({ videoId: 'aaaaaaaaaaa' }), '1:40');
  // ponowne żądanie znanego id nic nie robi
  env.requestTrackDuration('aaaaaaaaaaa');
  await flush();
  equal(calls.length, 3);
  // kończymy resztę
  resolvers.splice(0).forEach((r) => r.resolve(50));
  await flush();
  equal(env.durOf({ videoId: 'bbbbbbbbbbb' }), '0:50');
  equal(env.durOf({ videoId: 'ccccccccccc' }), '0:50');
});

test(67, 'duration: błąd pobierania czasu nie psuje kolejki i nie zapisuje śmieci', async () => {
  let calls = 0;
  const { env } = setup({
    durations: (id) => {
      calls++;
      if (id === 'aaaaaaaaaaa') return Promise.reject(new Error('brak'));
      return 77;
    },
  });
  const origWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    env.requestTrackDuration('aaaaaaaaaaa');
    env.requestTrackDuration('bbbbbbbbbbb');
    env.requestTrackDuration('ccccccccccc');
    await flush();
    await flush();
  } finally { console.warn = origWarn; }
  equal(calls, 3, 'po błędzie kolejka musi iść dalej');
  equal(env.durOf({ videoId: 'aaaaaaaaaaa' }), '');
  equal(env.durOf({ videoId: 'bbbbbbbbbbb' }), '1:17');
  ok(warnings.some((w) => w.includes('aaaaaaaaaaa')), 'błąd ma być zalogowany');
});

test(68, 'duration: kolejka ma limit (ponad 300 pozycji nie jest przyjmowane)', async () => {
  const resolvers = [];
  const { env, calls } = setup({
    durations: (id) => new Promise((resolve) => resolvers.push(resolve)),
  });
  for (let i = 0; i < 320; i++) env.requestTrackDuration(`v${String(i).padStart(10, '0')}`);
  await flush();
  equal(calls.length, 2, 'tylko 2 aktywne zapytania');
  let totalStarted = calls.length;
  while (resolvers.length) {
    resolvers.shift()(100);
    await flush();
    totalStarted = calls.length;
  }
  ok(totalStarted >= 300 && totalStarted <= 304, `przyjęto ${totalStarted} pozycji, oczekiwano ok. 301-303`);
  ok(totalStarted < 320, 'nadmiar pozycji ponad limit musi być odrzucony');
});
