/* bluetube music — cache zakładek: localStorage + TTL, instant paint + refresh */

const CACHE_PREFIX = 'bluetube:cache:';
const VIEW_TTL = {
  home: 10 * 60e3,
  playlists: 10 * 60e3,
  liked: 3 * 60e3,
  history: 3 * 60e3,
  search: 5 * 60e3,
};
const cacheMemory = new Map();
const tabLoads = new Map();
let cacheGeneration = 0;

// najstarszy wpis w localStorage — używany, gdy zabraknie miejsca (QuotaExceeded)
const cacheOldestKeys = (count) => {
  const entries = [];
  try {
    Object.keys(localStorage).forEach((k) => {
      if (!k.startsWith(CACHE_PREFIX)) return;
      try { entries.push([k, JSON.parse(localStorage.getItem(k))?.t || 0]); } catch (_) { entries.push([k, 0]); }
    });
  } catch (_) {}
  return entries.sort((a, b) => a[1] - b[1]).slice(0, count).map(([k]) => k);
};

const cacheRead = (key) => {
  if (cacheMemory.has(key)) return cacheMemory.get(key);
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const c = JSON.parse(raw);
    cacheMemory.set(key, c);
    return c;
  } catch (_) { return null; }
};

const cacheWrite = (key, v) => {
  const c = { t: Date.now(), v };
  cacheMemory.set(key, c);
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(c));
  } catch (_) {
    // brak miejsca: wywal najstarsze zakładki i spróbuj raz jeszcze
    try {
      cacheOldestKeys(3).forEach((k) => { localStorage.removeItem(k); cacheMemory.delete(k.slice(CACHE_PREFIX.length)); });
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(c));
    } catch (_) {}
  }
};

const cacheFresh = (key, ttl) => {
  const c = cacheRead(key);
  return c && Date.now() - c.t < ttl ? c.v : null;
};

const cacheRemove = (key) => {
  cacheMemory.delete(key);
  try { localStorage.removeItem(CACHE_PREFIX + key); } catch (_) {}
};

// czyści tylko cache w pamięci — dane zostają w localStorage i wrócą przy następnym odczycie
const cacheTrimMemory = () => {
  cacheMemory.clear();
};

const cacheClearAll = () => {
  cacheGeneration++;
  cacheMemory.clear();
  tabLoads.clear();
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch (_) {}
};

// Jeden odświeżany zestaw danych na zakładkę. Świeży cache jest zwracany
// natychmiast; nieświeży jest najpierw malowany, a potem cicho odświeżany.
function loadTabData(key, ttl, fetcher, painter) {
  const fresh = cacheFresh(key, ttl);
  if (fresh) {
    painter?.(fresh);
    return Promise.resolve(fresh);
  }

  const stale = cacheRead(key)?.v;
  if (stale) painter?.(stale);
  if (tabLoads.has(key)) return tabLoads.get(key);

  const generation = cacheGeneration;
  const load = (async () => {
    try {
      const value = await fetcher();
      if (generation === cacheGeneration) {
        cacheWrite(key, value);
        painter?.(value);
      }
      return value;
    } catch (err) {
      if (stale) return stale;
      throw err;
    } finally {
      if (tabLoads.get(key) === load) tabLoads.delete(key);
    }
  })();
  tabLoads.set(key, load);
  return load;
}
