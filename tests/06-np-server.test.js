'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { test, ok, equal, deepEqual, rejects } = require('./lib/harness');
const root = path.join(__dirname, '..');

const createNpServer = require(path.join(root, 'main', 'np-server.js'));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function request(baseUrl, reqPath, options = {}) {
  return new Promise((resolve, reject) => {
    const base = new URL(baseUrl);
    const req = http.request({
      hostname: base.hostname,
      port: base.port,
      path: reqPath,
      method: options.method || 'GET',
      agent: false,
      headers: { Connection: 'close', ...(options.headers || {}) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

function setupNp() {
  const baseDir = tmp('bt-np-');
  const rendererDir = path.join(baseDir, 'renderer');
  fs.mkdirSync(path.join(rendererDir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(rendererDir, 'nowplaying.html'), '<!doctype html><title>NP</title>');
  fs.writeFileSync(path.join(rendererDir, 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(rendererDir, 'style.css'), 'body{}');
  fs.writeFileSync(path.join(rendererDir, 'img.svg'), '<svg/>');
  fs.writeFileSync(path.join(rendererDir, 'lib', 'x.js'), '1');
  fs.writeFileSync(path.join(baseDir, 'secret.txt'), 'TAJNE');
  const np = createNpServer({ rendererDir, getWThemesCss: () => '[data-theme="x"]{color:red}' });
  return { np, baseDir };
}

test(52, 'np-server: start serwuje nowplaying.html z nagłówkami bezpieczeństwa i poprawnym MIME', async () => {
  const { np } = setupNp();
  const url = await np.start();
  try {
    ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url), `zły URL: ${url}`);
    ok(np.running);
    const index = await request(url, '/');
    equal(index.status, 200);
    equal(index.headers['x-content-type-options'], 'nosniff');
    ok(index.headers['content-type'].includes('text/html'));
    ok(index.body.includes('<title>NP</title>'));
    const js = await request(url, '/app.js');
    equal(js.status, 200);
    ok(js.headers['content-type'].includes('text/javascript'));
    const css = await request(url, '/style.css');
    ok(css.headers['content-type'].includes('text/css'));
    const svg = await request(url, '/img.svg');
    ok(svg.headers['content-type'].includes('image/svg+xml'));
    const sub = await request(url, '/lib/x.js');
    equal(sub.status, 200);
    equal(await np.start(), url, 'drugi start zwraca ten sam URL');
  } finally { np.stop(); }
});

test(53, 'np-server: /wthemes.css zwraca scalony CSS, a brak pliku daje 404', async () => {
  const { np, baseDir } = setupNp();
  const url = await np.start();
  try {
    const css = await request(url, '/wthemes.css');
    equal(css.status, 200);
    ok(css.headers['content-type'].includes('text/css'));
    equal(css.headers['x-content-type-options'], 'nosniff');
    equal(css.body, '[data-theme="x"]{color:red}');
    equal((await request(url, '/nie-ma.html')).status, 404);
    equal((await request(url, '/lib')).status, 404, 'katalog nie jest plikiem');
    equal((await request(url, '/%E0%A4%A')).status, 400, 'zły URI daje 400');
    ok(!(await request(url, '/secret.txt')).body.includes('TAJNE'));
  } finally { np.stop(); }
});

test(54, 'np-server: path traversal nie wychodzi poza rendererDir', async () => {
  const { np } = setupNp();
  const url = await np.start();
  try {
    for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/lib/..%2f..%2fsecret.txt', '/..\\secret.txt']) {
      const res = await request(url, p);
      ok(res.status === 404 || res.status === 400, `${p} dało ${res.status}`);
      ok(!res.body.includes('TAJNE'), `${p} wyciekło plik spoza katalogu`);
    }
  } finally { np.stop(); }
});

test(55, 'np-server: żądania z obcym Origin są blokowane (403), własny Origin przechodzi', async () => {
  const { np } = setupNp();
  const url = await np.start();
  const port = new URL(url).port;
  try {
    equal((await request(url, '/', { headers: { Origin: 'https://evil.example' } })).status, 403);
    equal((await request(url, '/events', { headers: { Origin: 'http://localhost:' + port } })).status, 403);
    equal((await request(url, '/', { headers: { Origin: 'null' } })).status, 403);
    equal((await request(url, '/', { headers: { Origin: `http://127.0.0.1:${port}` } })).status, 200);
    equal((await request(url, '/', { headers: { Origin: 'nie-url' } })).status, 403);
  } finally { np.stop(); }
});

test(56, 'np-server: SSE /events wysyła retry, broadcast dociera do klientów i nowy klient dostaje ostatni stan', async () => {
  const { np } = setupNp();
  const url = await np.start();
  const open = () => new Promise((resolve, reject) => {
    const req = http.get(url + 'events', (res) => {
      const state = { status: res.statusCode, headers: res.headers, chunks: '', res, req };
      res.on('data', (c) => { state.chunks += c.toString('utf8'); });
      resolve(state);
    });
    req.on('error', reject);
  });
  let c1;
  let c2;
  try {
    c1 = await open();
    equal(c1.status, 200);
    ok(c1.headers['content-type'].includes('text/event-stream'));
    equal(c1.headers['cache-control'], 'no-cache');
    equal(c1.headers['x-content-type-options'], 'nosniff');
    await new Promise((r) => setTimeout(r, 30));
    ok(c1.chunks.includes('retry: 1000'), `brak retry: ${JSON.stringify(c1.chunks)}`);
    np.broadcast({ title: 'Utwór', playing: true });
    await new Promise((r) => setTimeout(r, 50));
    ok(c1.chunks.includes('data: {"title":"Utwór","playing":true}'), 'broadcast nie dotarł do klienta');
    // nowy klient dostaje ostatnie dane od razu
    c2 = await open();
    await new Promise((r) => setTimeout(r, 50));
    ok(c2.chunks.includes('data: {"title":"Utwór","playing":true}'), 'nowy klient nie dostał lastData');
  } finally {
    try { c1?.req.destroy(); c2?.req.destroy(); } catch (_) {}
    np.stop();
  }
});

test(57, 'np-server: stop zwalnia serwer, running=false, url pusty, można wystartować ponownie', async () => {
  const { np } = setupNp();
  const url1 = await np.start();
  ok(np.running);
  equal(np.url(), url1);
  np.stop();
  equal(np.running, false);
  equal(np.url(), '');
  const url2 = await np.start();
  ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url2));
  try {
    equal((await request(url2, '/')).status, 200);
  } finally { np.stop(); }
  equal(np.running, false);
});
