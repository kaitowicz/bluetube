import assert from 'node:assert/strict';
import test from 'node:test';
import { extractQuestion, hasTrigger } from './trigger.ts';

test('detects !bluety and u/Bluety mentions', () => {
  assert.equal(hasTrigger('!bluety jak zainstalować?'), true);
  assert.equal(hasTrigger('Hej u/Bluety, co nowego?'), true);
  assert.equal(hasTrigger('hej u/bluety!'), true);
  assert.equal(hasTrigger('zwykły komentarz bez wywołania'), false);
  assert.equal(hasTrigger('!bluetyfan'), false);
});

test('detects configured bot account mentions', () => {
  assert.equal(hasTrigger('u/bluety-app pytanie', ['Bluety', 'bluety-app']), true);
  assert.equal(hasTrigger('u/other pytanie', ['Bluety', 'bluety-app']), false);
});

test('extractQuestion removes trigger and keeps question mark', () => {
  assert.equal(extractQuestion('!bluety Jak działa kolejka?'), 'Jak działa kolejka?');
  assert.equal(extractQuestion('u/Bluety, czemu nie ma dźwięku?'), 'czemu nie ma dźwięku?');
  assert.equal(extractQuestion('!bluety'), '');
  assert.equal(extractQuestion('Pytanie: !bluety czy to działa?'), 'Pytanie: czy to działa?');
});
