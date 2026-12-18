'use strict';
const path = require('path');
const { test, ok, equal } = require('./lib/harness');
const { loadScripts } = require('./lib/env');
const root = path.join(__dirname, '..');
const FORMAT = path.join(root, 'renderer', 'lib', 'format.js');
const rel = path.relative(root, FORMAT).replace(/\\/g, '/');

const load = () => loadScripts([rel]);

test(58, 'format: safe escapuje &, <, >, " i traktuje null/undefined jak pusty string', () => {
  const env = load();
  equal(env.safe('<script>alert("x") & \'y\'</script>'), '&lt;script&gt;alert(&quot;x&quot;) &amp; \'y\'&lt;/script&gt;');
  equal(env.safe(null), '');
  equal(env.safe(undefined), '');
  equal(env.safe(0), '0');
  equal(env.safe(false), 'false');
  equal(env.safe('a & b'), 'a &amp; b');
  equal(env.safe('&amp;'), '&amp;amp;', 'podwójne escapowanie jest celowe (bezpieczeństwo)');
});

test(59, 'format: thumb i artistOf obsługują nowe i stare API', () => {
  const env = load();
  equal(env.thumb({ thumbnail: 'nowa.jpg' }), 'nowa.jpg');
  equal(env.thumb({ thumbnails: [{ url: 'stara.jpg' }] }), 'stara.jpg');
  equal(env.thumb({ thumbnail: 'nowa.jpg', thumbnails: [{ url: 'stara.jpg' }] }), 'nowa.jpg');
  equal(env.thumb({}), '');
  equal(env.thumb(null), '');
  equal(env.artistOf({ artists: [{ name: 'A' }] }), 'A');
  equal(env.artistOf({ artist: 'B' }), 'B');
  equal(env.artistOf({ author: 'C' }), 'C');
  equal(env.artistOf({}), '');
  equal(env.artistOf(null), '');
});

test(60, 'format: artistLink daje klikalny link z escapowanym id/name albo sam tekst', () => {
  const env = load();
  const link = env.artistLink({ artists: [{ name: 'AC/DC <3' }], artistId: 'UC"1' });
  ok(link.startsWith('<span class="artist-link" data-artist="UC&quot;1">'));
  ok(link.includes('AC/DC &lt;3'));
  ok(link.includes('artist-go'));
  equal(env.artistLink({ artist: 'Bez ID' }), 'Bez ID');
  equal(env.artistLink({ artists: [{ name: 'X' }], artistId: 'UC1', channelId: 'UC2' }), link.replace('UC&quot;1', 'UC1').replace('AC/DC &lt;3', 'X'), 'artistId ma pierwszeństwo');
  equal(env.artistLink({ author: 'Bez', channelId: 'UC3' }), env.artistLink({ author: 'Bez', channelId: 'UC3' }));
  ok(env.artistLink({ author: 'Bez', channelId: 'UC3' }).includes('data-artist="UC3"'));
  equal(env.artistLink({}), '');
  equal(env.artistLink(null), '');
});

test(61, 'format: itemData koduje obiekt do bezpiecznego atrybutu i daje się zdekodować', () => {
  const env = load();
  const item = { title: 'A "B" <x>', videoId: 'aaaaaaaaaaa', n: 1 };
  const encoded = env.itemData(item);
  ok(!/["<>]/.test(encoded), `encoded zawiera niebezpieczne znaki: ${encoded}`);
  equal(decodeURIComponent(encoded), JSON.stringify(item));
  equal(env.itemData(null), encodeURIComponent('null'));
});

test(62, 'format: fmt formatuje sekundy jak odtwarzacz (m:ss) i obsługuje błędne wartości', () => {
  const env = load();
  equal(env.fmt(0), '0:00');
  equal(env.fmt(5), '0:05');
  equal(env.fmt(59.9), '0:59');
  equal(env.fmt(60), '1:00');
  equal(env.fmt(65.7), '1:05');
  equal(env.fmt(3599), '59:59');
  equal(env.fmt(3600), '60:00');
  equal(env.fmt(-1), '0:00');
  equal(env.fmt(NaN), '0:00');
  equal(env.fmt(Infinity), '0:00');
  equal(env.fmt(undefined), '0:00');
  equal(env.fmt(null), '0:00');
});
