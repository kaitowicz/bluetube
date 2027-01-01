import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DOCS_URL,
  REPO_URL,
  SYSTEM_PROMPT,
  answerMessages,
  formatReply,
  karmaGateMessage,
} from './prompt.ts';

test('system prompt has bluetube facts and no-invention rule', () => {
  assert.match(SYSTEM_PROMPT, /Electron \+ TypeScript/);
  assert.match(SYSTEM_PROMPT, /AGPL-3\.0-only/);
  assert.ok(SYSTEM_PROMPT.includes(REPO_URL));
  assert.ok(SYSTEM_PROMPT.includes(DOCS_URL));
  assert.ok(SYSTEM_PROMPT.includes('r/bluetube'));
  assert.ok(SYSTEM_PROMPT.includes('https://discord.gg/EpcraG5WVM'));
  assert.match(SYSTEM_PROMPT, /Nie wymyślaj faktów/);
  assert.match(SYSTEM_PROMPT, /języku pytania/);
});

test('answerMessages sets language rule and context', () => {
  const pl = answerMessages('Jak działa?', 'pl', 'Komentarz pod postem');
  assert.equal(pl[0]?.role, 'system');
  assert.match(pl[1]?.content ?? '', /Odpowiedz po polsku/);
  assert.match(pl[1]?.content ?? '', /Kontekst: Komentarz pod postem/);

  const en = answerMessages('How does it work?', 'en');
  assert.match(en[1]?.content ?? '', /Answer in English/);
  assert.equal(en.length, 2);
});

test('formatReply adds bot disclosure in PL and EN', () => {
  const pl = formatReply('Odpowiedź', 'pl');
  assert.match(pl, /^Odpowiedź\n\n---\n\*Jestem Bluety, bot AI r\/bluetube/);
  assert.ok(pl.includes(REPO_URL));
  assert.ok(pl.includes(DOCS_URL));

  const en = formatReply('Answer', 'en');
  assert.match(en, /^Answer\n\n---\n\*I'm Bluety, the r\/bluetube AI bot/);
  assert.ok(en.includes(DOCS_URL));
});

test('karmaGateMessage tells threshold, current karma and missing points', () => {
  const status = { threshold: 20, karma: 7, missing: 13 };
  const pl = karmaGateMessage(status, 'pl');
  assert.match(pl, /minimum 20/);
  assert.match(pl, /7 pkt/);
  assert.match(pl, /brakuje Ci jeszcze 13 pkt/);

  const en = karmaGateMessage(status, 'en');
  assert.match(en, /at least 20 karma/);
  assert.match(en, /is 7/);
  assert.match(en, /need 13 more/);
});
