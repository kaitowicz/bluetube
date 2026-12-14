/* bluetube music — magazyn czasów utworów (globalne: durOf, observeTrackDurations, requestTrackDuration) */

const TRACK_DURATION_KEY = 'bluetube:track-durations';
const DURATION_CACHE_LIMIT = 500;
const DURATION_CONCURRENCY = 2;
const trackDurations = new Map();
try {
  const storedDurations = JSON.parse(localStorage.getItem(TRACK_DURATION_KEY) || '[]');
  if (Array.isArray(storedDurations)) storedDurations.forEach(([id, seconds]) => {
    if (typeof id === 'string' && Number.isFinite(seconds) && seconds > 0) trackDurations.set(id, seconds);
  });
} catch (_) {}
const durationRequests = new Set();
const durationQueue = [];
let activeDurationRequests = 0;
let durationWriteTimer = 0;
const durationObservers = new WeakMap();

// durOf: cache (sekundy) > length/duration z API; zwraca gotowy napis "m:ss"
const durOf = (item) => {
  const cached = item?.videoId && trackDurations.get(item.videoId);
  const raw = cached || item?.length || item?.duration || item?.duration_seconds || item?.durationSeconds || '';
  const value = typeof raw === 'object' ? raw?.seconds ?? raw?.totalSeconds : raw;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) {
    const seconds = Math.floor(Number(value));
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${minutes}:${String(remainder).padStart(2, '0')}`;
  }
  if (typeof value !== 'string') return '';
  const parts = value.trim().split(':');
  if ((parts.length !== 2 && parts.length !== 3) || parts.some((part) => !/^\d+$/.test(part))) return value;
  const numbers = parts.map(Number);
  if (numbers.at(-1) >= 60 || (numbers.length === 3 && numbers[1] >= 60)) return value;
  return numbers.length === 3
    ? `${numbers[0]}:${String(numbers[1]).padStart(2, '0')}:${String(numbers[2]).padStart(2, '0')}`
    : `${numbers[0]}:${String(numbers[1]).padStart(2, '0')}`;
};

// zapis do localStorage zbiorczo (dawniej: JSON.stringify 500 par przy KAŻDYM
// nowym czasie — przy przewijaniu listy to było kilkadziesiąt zapisów na sekundę)
function persistDurations() {
  if (durationWriteTimer) return;
  durationWriteTimer = setTimeout(() => {
    durationWriteTimer = 0;
    try { localStorage.setItem(TRACK_DURATION_KEY, JSON.stringify([...trackDurations])); } catch (_) {}
  }, 800);
}

function durationLabelFor(videoId) {
  const formatted = durOf({ videoId });
  document.querySelectorAll('[data-duration-id]').forEach((el) => {
    if (el.dataset.durationId !== videoId) return;
    const label = el.querySelector('.row-dur, .q-duration');
    if (label) label.textContent = formatted;
  });
}

function updateTrackDuration(videoId, seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  trackDurations.delete(videoId);
  trackDurations.set(videoId, seconds);
  while (trackDurations.size > DURATION_CACHE_LIMIT) trackDurations.delete(trackDurations.keys().next().value);
  persistDurations();
  durationLabelFor(videoId);
}

function pumpDurationQueue() {
  while (activeDurationRequests < DURATION_CONCURRENCY && durationQueue.length) {
    const videoId = durationQueue.shift();
    activeDurationRequests++;
    Promise.resolve()
      .then(() => {
        if (typeof window.ytmusic?.trackDuration !== 'function') throw new Error('Brak obsługi pobierania czasu utworu.');
        return window.ytmusic.trackDuration(videoId);
      })
      .then((seconds) => updateTrackDuration(videoId, Number(seconds)))
      .catch((err) => console.warn(`Nie udało się pobrać czasu utworu ${videoId}:`, err))
      .finally(() => {
        activeDurationRequests--;
        durationRequests.delete(videoId);
        pumpDurationQueue();
      });
  }
}

/* Wiersz, który JUŻ pokazuje czas z danych API, nie potrzebuje zapytania
   getSong (to najdroższe zapytanie w całej aplikacji). */
function durationKnown(el, videoId) {
  if (trackDurations.has(videoId)) return true;
  const label = el.querySelector('.row-dur, .q-duration');
  const text = label?.textContent?.trim() || '';
  return !!text && text !== '0:00' && text !== '-:--';
}

function observeTrackDurations(root) {
  if (!root) return;
  const content = document.getElementById('content');
  const observerRoot = !content || root === content || content.contains(root) ? content || root : root;
  durationObservers.get(observerRoot)?.disconnect();
  const targets = observerRoot.querySelectorAll('[data-duration-id]');
  if (!targets.length) return;
  if (!('IntersectionObserver' in window)) {
    targets.forEach((el) => { if (!durationKnown(el, el.dataset.durationId)) requestTrackDuration(el.dataset.durationId); });
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      requestTrackDuration(entry.target.dataset.durationId);
    });
  }, { root: observerRoot, rootMargin: '120px' });
  durationObservers.set(observerRoot, observer);
  targets.forEach((el) => {
    const videoId = el.dataset.durationId;
    if (!videoId) return;
    if (durationKnown(el, videoId)) {
      if (trackDurations.has(videoId)) {
        const label = el.querySelector('.row-dur, .q-duration');
        if (label) label.textContent = durOf({ videoId });
      }
      return;
    }
    observer.observe(el);
  });
}

function requestTrackDuration(videoId) {
  if (!videoId || trackDurations.has(videoId) || durationRequests.has(videoId)) return;
  if (durationQueue.length > 300) return; // nie zalewajytmy kolejki przy ogromnych listach
  durationRequests.add(videoId);
  durationQueue.push(videoId);
  pumpDurationQueue();
}
