/* bluetube music — wspólne pomocniki formatowania (globalne: safe, thumb, artistOf, artistLink, itemData, fmt) */

// escape do HTML — jedno miejsce zamiast kopii w kilku plikach
const safe = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// miniatura: nowe API daje thumbnail[0].url, stare thumbnails[0].url
const thumb = (item) => item?.thumbnail || item?.thumbnails?.[0]?.url || '';

const artistOf = (item) => item?.artists?.[0]?.name || item?.artist || item?.author || '';

// album (do scrobbli i tagów MP3) — obsługa obiektu i stringa
const albumOf = (item) => item?.album?.name || (typeof item?.album === 'string' ? item.album : '') || item?.albumName || item?.albumTitle || '';

// nazwa artysty jako klikalny link do profilu (jak w YT Music)
const artistLink = (item) => {
  const name = artistOf(item);
  if (!name) return '';
  const id = item.artistId || item.channelId || '';
  return id
    ? `<span class="artist-link" data-artist="${safe(id)}">${safe(name)}<svg class="artist-go" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M14 3v10l3.2-1.69l.22-.03c.29 0 .55.12.74.32l.74.77l-4.9 4.2c-.26.27-.61.43-1 .43H6.5c-.77 0-1.5-.7-1.5-1.5v-4.36c0-.61.35-1.14.85-1.34l4.94-2.2L12 7.47V3a1 1 0 0 1 1-1a1 1 0 0 1 1 1M5 19h8v3H5z"/></svg></span>`
    : safe(name);
};

const itemData = (item) => encodeURIComponent(JSON.stringify(item));

// sekundy -> m:ss / h:mm:ss (czas odtwarzacza i paska postępu)
function fmt(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
