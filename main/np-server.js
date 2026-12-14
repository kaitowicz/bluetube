'use strict';
/* bluetube music — lokalny serwer widgetu Now Playing (HTTP + SSE) dla OBS */

const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const DEFAULT_PORT = 47821;
const HEARTBEAT_MS = 25000;

module.exports = function createNpServer({ rendererDir, getWThemesCss }) {
  let server = null;
  let port = 0;
  let lastData = null;
  let heartbeat = null;
  const clients = new Set();

  const url = () => (server ? `http://127.0.0.1:${port}/` : '');

  const stopHeartbeat = () => {
    if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
  };
  const startHeartbeat = () => {
    if (heartbeat) return;
    // OBS zamyka bezczynne połączenia SSE — wysyłamy komentarz, żeby je trzymać
    heartbeat = setInterval(() => {
      for (const res of clients) {
        try { res.write(': ping\n\n'); } catch (_) { clients.delete(res); }
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
  };

  const broadcast = (data) => {
    lastData = data;
    const payload = `data: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try { res.write(payload); } catch (_) { clients.delete(res); }
    }
  };

  const handler = (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    // Serwer słucha na 127.0.0.1, więc widzi go też przeglądarka — obca strona mogłaby
    // odczytać stan odtwarzania przez EventSource. Żądania z obcym Origin odrzucamy.
    const origin = req.headers.origin;
    if (origin) {
      let sameOrigin = false;
      try { sameOrigin = new URL(origin).host === `127.0.0.1:${port}`; } catch (_) {}
      if (!sameOrigin) { res.writeHead(403); res.end(); return; }
    }

    if (reqUrl.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff',
      });
      res.write('retry: 1000\n\n');
      clients.add(res);
      startHeartbeat();
      req.on('close', () => { clients.delete(res); if (!clients.size) stopHeartbeat(); });
      if (lastData) res.write(`data: ${JSON.stringify(lastData)}\n\n`);
      return;
    }

    // scalone arkusze motywów widgetu (mods/wthemes/*.css) — wbudowane + userData
    if (reqUrl.pathname === '/wthemes.css') {
      res.writeHead(200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(getWThemesCss ? getWThemesCss() : '');
      return;
    }

    let rel;
    try {
      rel = reqUrl.pathname === '/' ? 'nowplaying.html' : decodeURIComponent(reqUrl.pathname.slice(1));
    } catch (_) {
      res.writeHead(400); res.end(); return;
    }
    const rootDir = path.resolve(rendererDir);
    const fp = path.normalize(path.join(rootDir, rel));
    if (!fp.startsWith(rootDir + path.sep) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(fp).pipe(res);
  };

  const start = () => new Promise((resolve) => {
    if (server) return resolve(url());
    const listen = (listenPort, isRetry) => {
      const srv = http.createServer(handler);
      srv.once('error', () => {
        // preferowany port zajęty (np. druga kopia OBS) -> losowy wolny port
        if (!isRetry) listen(0, true);
        else resolve('');
      });
      srv.listen(listenPort, '127.0.0.1', () => {
        server = srv;
        port = srv.address().port;
        resolve(url());
      });
    };
    listen(DEFAULT_PORT, false);
  });

  const stop = () => {
    stopHeartbeat();
    for (const res of clients) { try { res.end(); } catch (_) {} }
    clients.clear();
    server?.close();
    server = null;
    port = 0;
  };

  return {
    start,
    stop,
    url,
    broadcast,
    get running() { return !!server; },
  };
};
