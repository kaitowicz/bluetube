'use strict';
/* Uruchamia wszystkie testy w folderze tests/ i zapisuje błędy do errors-report.txt */
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const files = fs.readdirSync(dir).filter((f) => /^\d+.*\.test\.js$/.test(f)).sort();
for (const f of files) require(path.join(dir, f));

const { runAll } = require('./lib/harness');
runAll();
