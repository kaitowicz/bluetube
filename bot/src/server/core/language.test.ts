import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLanguage } from './language.ts';

test('Polish diacritics give pl', () => {
  assert.equal(detectLanguage('Dlaczego nie działa?'), 'pl');
  assert.equal(detectLanguage('Czemu ta piosenka się zacina?'), 'pl');
});

test('Polish words without diacritics give pl', () => {
  assert.equal(detectLanguage('jak zainstalowac bluetube na windows'), 'pl');
});

test('English question gives en', () => {
  assert.equal(detectLanguage('How can I install bluetube on Windows?'), 'en');
});

test('No signal falls back to pl', () => {
  assert.equal(detectLanguage('bluetube'), 'pl');
  assert.equal(detectLanguage(''), 'pl');
});
