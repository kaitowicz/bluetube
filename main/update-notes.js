'use strict';
/* Notatki wydania z GitHuba przychodzą jako HTML (atom feed) albo jako JSON
 * z listą wersji. Do okna aktualizacji potrzebujemy czystego tekstu, bo
 * renderer wstawia je przez textContent — inaczej widać dosłownie "<p>". */

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»',
  bull: '•', middot: '·', copy: '©', reg: '®', trade: '™',
};

const decodeEntities = (text) => String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, body) => {
  const key = body.toLowerCase();
  if (key.startsWith('#x')) {
    const code = parseInt(key.slice(2), 16);
    return Number.isFinite(code) ? String.fromCodePoint(code) : all;
  }
  if (key.startsWith('#')) {
    const code = parseInt(key.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : all;
  }
  return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : all;
});

// bloki i listy zamieniamy na łamania linii, resztę znaczników wycinamy
const htmlToText = (html) => decodeEntities(
  String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\s*(br|\/p|\/div|\/h[1-6]|\/tr|\/ul|\/ol)\s*\/?>/gi, '\n')
    .replace(/<\s*\/?[a-z][^>]*>/gi, ''),
);

// wejście: string, tablica {version, note} albo JSON w stringu
const flattenNotes = (notes) => {
  if (Array.isArray(notes)) {
    return notes.map((n) => (typeof n === 'string' ? n : n && n.note) || '').filter(Boolean).join('\n');
  }
  if (notes && typeof notes === 'object' && typeof notes.note === 'string') return notes.note;
  if (typeof notes === 'string') {
    const trimmed = notes.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try { return flattenNotes(JSON.parse(trimmed)); } catch (_) { /* zwykły tekst */ }
    }
    return notes;
  }
  return '';
};

// gotowy tekst do textContent: bez znaczników, z sensownymi łamaniami linii
const toPlainNotes = (notes, limit = 2000) => String(flattenNotes(htmlToText(flattenNotes(notes))))
  .replace(/\r/g, '')
  .replace(/[ \t]+\n/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, limit);

module.exports = { toPlainNotes, htmlToText, decodeEntities, flattenNotes };
