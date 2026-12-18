'use strict';
const path = require('path');
const { test, ok, equal, deepEqual } = require('./lib/harness');
const root = path.join(__dirname, '..');
const { toPlainNotes, htmlToText, decodeEntities, flattenNotes } = require(path.join(root, 'main', 'update-notes.js'));

test(1, 'update-notes: decodeEntities obsługuje encje nazwane', () => {
  equal(decodeEntities('A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;'), 'A & B < C > D "E" \'F\'');
  equal(decodeEntities('x&nbsp;y&hellip;&mdash;&ndash;&laquo;&raquo;&bull;&middot;&copy;&reg;&trade;'), 'x y…—–«»•·©®™');
  // nieznana encja zostaje bez zmian
  equal(decodeEntities('&nieznana; &amp'), '&nieznana; &amp');
});

test(2, 'update-notes: decodeEntities obsługuje encje numeryczne i nie wywala się na złych', () => {
  equal(decodeEntities('&#65;&#x42;&#X43;'), 'ABC');
  equal(decodeEntities('&#x1F600;'), '😀');
  // poza zakresem / śmieci nie mogą rzucić wyjątku
  ok(typeof decodeEntities('&#xFFFFFFFFF; &#999999999999; &#; &#x;') === 'string');
  equal(decodeEntities('&amp;lt;'), '&lt;'); // dekoduje tylko raz
});

test(3, 'update-notes: htmlToText usuwa komentarze i znaczniki, robi listy i łamania linii', () => {
  const html = '<!-- ukryte --><h1>Tytuł</h1><p>Akapit <b>pogrubiony</b></p><ul><li>Jeden</li><li>Dwa</li></ul><br/><div>Koniec</div>';
  const text = htmlToText(html);
  ok(!text.includes('<!--'), 'komentarz HTML nie może zostać');
  ok(!/<[a-z/!]/i.test(text), `w tekście został znacznik: ${text}`);
  ok(text.includes('Tytuł\n'));
  ok(text.includes('Akapit pogrubiony\n'));
  ok(text.includes('\n• Jeden'));
  ok(text.includes('\n• Dwa'));
  ok(text.includes('Koniec'));
});

test(4, 'update-notes: flattenNotes akceptuje tablicę, obiekt, JSON w stringu i zwykły tekst', () => {
  equal(flattenNotes(['a', { note: 'b' }, '', null, { note: 'c' }, 5]), 'a\nb\nc');
  equal(flattenNotes({ note: 'obiekt' }), 'obiekt');
  equal(flattenNotes('[{"version":"1","note":"z JSON"},{"note":"drugi"}]'), 'z JSON\ndrugi');
  equal(flattenNotes('{"note":"json obiekt"}'), 'json obiekt');
  equal(flattenNotes('  zwykły tekst  '), '  zwykły tekst  ');
  equal(flattenNotes(null), '');
  equal(flattenNotes(undefined), '');
  equal(flattenNotes(123), '');
  // uszkodzony JSON zaczynający się od [ traktujemy jak tekst
  equal(flattenNotes('[...]'), '[...]');
});

test(5, 'update-notes: toPlainNotes daje czysty tekst bez znaczników i respektuje limit', () => {
  const notes = '<p>Poprawka <strong>błędu</strong></p><p>Druga linia &amp; więcej</p>';
  const text = toPlainNotes(notes);
  equal(text, 'Poprawka błędu\nDruga linia & więcej');
  ok(!text.includes('<'), 'nie może zostać <');
  ok(!text.includes('&amp;'), 'encje muszą być zdekodowane');
  equal(toPlainNotes('<p>abcdefghij</p>', 5), 'abcde');
  // zwija nadmiarowe puste linie i spacje na końcu linii
  equal(toPlainNotes('<p>a   </p><p></p><p></p><p></p><p>b</p>'), 'a\n\nb');
});

test(6, 'update-notes: toPlainNotes radzi sobie z HTML w JSON-ie i pustymi wejściami', () => {
  equal(toPlainNotes([{ version: '1.0', note: '<b>a</b><br>b' }]), 'a\nb');
  equal(toPlainNotes(''), '');
  equal(toPlainNotes(null), '');
  equal(toPlainNotes(undefined), '');
  // podwójne kodowanie nie zostawia śmieci
  const out = toPlainNotes('&lt;script&gt;alert(1)&lt;/script&gt;');
  ok(out.includes('<script>alert(1)</script>'), 'po dekodowaniu to zwykły tekst');
});
