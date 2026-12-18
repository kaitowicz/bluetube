'use strict';
/* bluetube tests — minimalny runner: rejestruje testy i zapisuje każdy błąd
 * do JEDNEGO wspólnego pliku raportu (tests/errors-report.txt). */

const fs = require('fs');
const path = require('path');
const nodeAssert = require('assert');

const REPORT_FILE = path.join(__dirname, '..', 'errors-report.txt');
const TIMEOUT_MS = 12000;
const tests = [];

const test = (id, name, fn) => { tests.push({ id, name, fn }); };

function fail(message) {
  throw new Error(message || 'Asercja nie powiodła się');
}
function ok(value, message) {
  if (!value) fail(message || `Oczekiwano wartości prawdziwej, otrzymano: ${String(value)}`);
}
function equal(actual, expected, message) {
  nodeAssert.strictEqual(actual, expected, message);
}
function deepEqual(actual, expected, message) {
  nodeAssert.deepStrictEqual(actual, expected, message);
}
async function rejects(fn, pattern, message) {
  let thrown = null;
  try { await fn(); } catch (err) { thrown = err; }
  if (!thrown) fail(message || 'Oczekiwano odrzucenia/błędu, a wywołanie się powiodło');
  if (pattern instanceof RegExp && !pattern.test(String(thrown.message || thrown))) {
    fail(`${message ? message + ' — ' : ''}błąd nie pasuje do ${pattern}: ${thrown.message || thrown}`);
  }
}
const flush = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function clearReport() {
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, `Raport błędów testów — start ${new Date().toISOString()}\n`, 'utf8');
}

function appendError(entry) {
  const stack = entry.error.stack || '';
  const fileMatch = stack.match(/[A-Za-z]:[\\/][^\n)]*tests[\\/][^\n:)]*\.test\.js|\/[^\n)]*tests\/[^\n:)]*\.test\.js/);
  const file = entry.file && entry.file !== '?' ? entry.file : (fileMatch ? fileMatch[0] : '?');
  const block = [
    '',
    '='.repeat(78),
    `TEST #${entry.id} — ${entry.name}`,
    `CZAS: ${new Date().toISOString()}`,
    `PLIK: ${file}`,
    `BŁĄD: ${entry.error.message || String(entry.error)}`,
    entry.error.stack ? `STACK:\n${entry.error.stack}` : '',
    '='.repeat(78),
    '',
  ].join('\n');
  fs.appendFileSync(REPORT_FILE, block, 'utf8');
}

async function runAll() {
  clearReport();
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const t of tests) {
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve().then(() => t.fn()),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Test przekroczył limit ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
        }),
      ]);
      if (timer) clearTimeout(timer);
      passed++;
      console.log(`  OK   #${String(t.id).padStart(2, '0')} ${t.name}`);
    } catch (error) {
      if (timer) clearTimeout(timer);
      failed++;
      failures.push({ ...t, error });
      appendError({ ...t, error });
      console.log(`  FAIL #${String(t.id).padStart(2, '0')} ${t.name} -> ${error.message || error}`);
    }
  }
  const summary = `\nPODSUMOWANIE: ${passed} zaliczonych, ${failed} niezaliczonych, razem ${tests.length}. Raport błędów: ${REPORT_FILE}\n`;
  fs.appendFileSync(REPORT_FILE, summary, 'utf8');
  console.log(summary.trim());
  if (failed) {
    const all = failures.map((f) => `#${f.id} ${f.name}: ${f.error.message || f.error}`).join('\n');
    console.log(`\nBŁĘDY (szczegóły w errors-report.txt):\n${all}`);
  }
  process.exitCode = failed ? 1 : 0;
}

module.exports = { test, ok, equal, deepEqual, rejects, fail, flush, sleep, runAll, REPORT_FILE, tests };
