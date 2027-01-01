#!/usr/bin/env python3
"""Melody Shift (CLI) — pobiera publiczną playlistę Spotify i wypisuje JSON.

Adapted from Melody Shift (https://github.com/OwaisSafa/melody-shift),
author: Owais Safa (Mythicspecter). Licensed under the MIT License —
see LICENSE-MELODY-SHIFT. Powered by Melody Shift.

Usage:
    melody-shift.exe <spotify playlist url>

Output (stdout): JSON in the bluetube playlist import format:
    {"source": "spotify", "name": "...", "total": 42, "truncated": false,
     "tracks": [{"title": "...", "artist": "...", "album": "...", "duration": "3:45"}]}

Playlist fetching:
- If SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET are set, the official
  Spotify Web API (Client Credentials flow, like Melody Shift) is used and
  the whole playlist is fetched.
- Otherwise a headless browser (Edge, with Chrome as fallback) opens the full
  playlist page, scrolls the track list to the bottom and collects every row.
- If the browser fails, the public Spotify embed page is used. It needs no
  credentials, but returns at most 50 tracks; in that case "truncated" is true.
"""

import base64
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
EMBED_LIMIT = 50
HTTP_TIMEOUT = 25
BROWSER_LOAD_TIMEOUT = 45
BROWSER_SCROLL_TIMEOUT = 90
BROWSER_STABLE_ROUNDS = 5
BROWSER_SCROLL_WAIT = 1.0


class MelodyShiftError(Exception):
    """Error with a user-facing message."""


def parse_playlist_id(value):
    """Extract a Spotify playlist id from a link, URI or bare id."""
    text = (value or "").strip()
    if not text:
        return ""
    m = re.search(r"spotify:playlist:([A-Za-z0-9]+)", text)
    if m:
        return m.group(1)
    m = re.search(r"open\.spotify\.com/(?:intl-[a-z-]+/)?playlist/([A-Za-z0-9]+)", text)
    if m:
        return m.group(1)
    m = re.search(r"/playlist/([A-Za-z0-9]{10,})", text)
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9]{10,}", text):
        return text
    return ""


def http_get(url, headers=None, data=None, method=None):
    req_headers = {"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        raise MelodyShiftError(
            "Spotify zwrócił błąd HTTP %s. Sprawdź, czy playlista jest publiczna." % err.code
        )
    except urllib.error.URLError as err:
        raise MelodyShiftError("Brak połączenia ze Spotify: %s" % (err.reason or err))
    except Exception as err:  # timeout, decode and other network errors
        raise MelodyShiftError("Nie udało się pobrać danych ze Spotify: %s" % err)


def format_duration(seconds):
    try:
        total = int(round(float(seconds)))
    except (TypeError, ValueError):
        return ""
    if total <= 0:
        return ""
    return "%d:%02d" % (total // 60, total % 60)


def make_track(title, artist, album, duration_seconds):
    return {
        "title": (title or "").strip(),
        "artist": (artist or "").strip(),
        "album": (album or "").strip(),
        "duration": format_duration(duration_seconds),
    }


def fetch_embed(playlist_id):
    """Fetch a public playlist through the Spotify embed page (max 50 tracks)."""
    url = "https://open.spotify.com/embed/playlist/%s" % urllib.parse.quote(playlist_id)
    html = http_get(url)
    m = re.search(
        r'<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>', html
    )
    if not m:
        raise MelodyShiftError(
            "Nie udało się odczytać playlisty Spotify. Sprawdź link i czy playlista jest publiczna."
        )
    try:
        payload = json.loads(m.group(1))
        entity = payload["props"]["pageProps"]["state"]["data"]["entity"]
    except (ValueError, KeyError, TypeError):
        raise MelodyShiftError(
            "Nie udało się odczytać playlisty Spotify. Sprawdź link i czy playlista jest publiczna."
        )
    name = (entity.get("name") or entity.get("title") or "Playlista Spotify").strip()
    tracks = []
    for item in entity.get("trackList") or []:
        if not isinstance(item, dict):
            continue
        if item.get("entityType") not in (None, "track"):
            continue
        title = item.get("title") or ""
        if not title:
            continue
        duration_ms = item.get("duration")
        duration_sec = (float(duration_ms) / 1000.0) if duration_ms else 0
        tracks.append(make_track(title, item.get("subtitle") or "", "", duration_sec))
    truncated = len(tracks) >= EMBED_LIMIT
    return {"name": name, "tracks": tracks, "total": len(tracks), "truncated": truncated}


def clock_to_seconds(text):
    """Convert a "3:45" or "1:02:03" clock text to seconds."""
    m = re.match(r"^(\d+):(\d{2})(?::(\d{2}))?$", (text or "").strip())
    if not m:
        return 0
    if m.group(3) is not None:
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
    return int(m.group(1)) * 60 + int(m.group(2))


def find_browser():
    """Find Edge (preferred) or Chrome for headless scraping."""
    env = os.getenv("MELODY_SHIFT_BROWSER", "").strip()
    candidates = [env] if env else []
    for name in ("msedge", "msedge.exe", "chrome", "chrome.exe", "google-chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    if sys.platform == "win32":
        bases = [
            os.getenv("PROGRAMFILES") or r"C:\Program Files",
            os.getenv("PROGRAMFILES(X86)") or r"C:\Program Files (x86)",
            os.getenv("LOCALAPPDATA") or "",
        ]
        for base in bases:
            if not base:
                continue
            candidates.append(os.path.join(base, r"Microsoft\Edge\Application\msedge.exe"))
            candidates.append(os.path.join(base, r"Google\Chrome\Application\chrome.exe"))
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return ""


class _WsClient:
    """Tiny WebSocket client (text frames only) for the Chrome DevTools protocol."""

    def __init__(self, url):
        parsed = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((parsed.hostname, parsed.port or 80), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        path = parsed.path + (("?" + parsed.query) if parsed.query else "")
        request = (
            "GET %s HTTP/1.1\r\nHost: %s:%d\r\nUpgrade: websocket\r\n"
            "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n"
            % (path, parsed.hostname, parsed.port or 80, key)
        )
        self.sock.sendall(request.encode("ascii"))
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise MelodyShiftError("Przeglądarka zamknęła połączenie.")
            response += chunk
        if b" 101 " not in response.split(b"\r\n", 1)[0]:
            raise MelodyShiftError("Nie udało się połączyć z przeglądarką.")
        self.next_id = 0

    def _read_exact(self, size):
        data = b""
        while len(data) < size:
            chunk = self.sock.recv(size - len(data))
            if not chunk:
                raise MelodyShiftError("Przeglądarka zamknęła połączenie.")
            data += chunk
        return data

    def _send_frame(self, opcode, payload):
        header = bytearray([0x80 | opcode])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header += struct.pack(">H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", length)
        mask = os.urandom(4)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _recv_message(self):
        fragments = b""
        while True:
            first, second = self._read_exact(2)
            fin = bool(first & 0x80)
            opcode = first & 0x0F
            length = second & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._read_exact(8))[0]
            mask = self._read_exact(4) if (second & 0x80) else None
            payload = self._read_exact(length)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode == 0x8:
                raise MelodyShiftError("Przeglądarka zamknęła połączenie.")
            if opcode == 0xA:
                continue
            fragments += payload
            if fin:
                return fragments.decode("utf-8", errors="replace")

    def call(self, method, params=None):
        self.next_id += 1
        msg_id = self.next_id
        self._send_frame(0x1, json.dumps({"id": msg_id, "method": method, "params": params or {}}).encode("utf-8"))
        while True:
            message = json.loads(self._recv_message())
            if message.get("id") == msg_id:
                if "error" in message:
                    raise MelodyShiftError("Błąd przeglądarki: %s" % message["error"].get("message", message["error"]))
                return message.get("result") or {}

    def evaluate(self, expression):
        result = self.call(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
        )
        if result.get("exceptionDetails"):
            raise MelodyShiftError("Błąd skryptu w przeglądarce.")
        return (result.get("result") or {}).get("value")

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


SCROLL_JS = """
(() => {
  const scrollers = [...document.querySelectorAll('*')].filter((el) => {
    const oy = getComputedStyle(el).overflowY;
    return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 40;
  });
  let atBottom = true;
  for (const el of scrollers) {
    try {
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 10) {
        el.scrollTop = Math.min(el.scrollHeight, el.scrollTop + el.clientHeight * 0.7);
        atBottom = false;
      }
    } catch (_) {}
  }
  try {
    if (window.scrollY + window.innerHeight < document.documentElement.scrollHeight - 10) {
      window.scrollBy(0, window.innerHeight * 0.7);
      atBottom = false;
    }
  } catch (_) {}
  return { n: document.querySelectorAll('[data-testid="tracklist-row"]').length, atBottom };
})()
"""

COUNT_JS = """
(() => document.querySelectorAll('[data-testid="tracklist-row"]').length)()
"""

TOTAL_JS = """
(() => {
  const text = (document.body.innerText || '').slice(0, 4000);
  const m = text.match(/\\b(\\d[\\d\\s\\u00a0]*)\\s*(?:utw(?:or|ór)\\w*|songs?|tracks?)\\b/i);
  if (!m) return 0;
  const n = parseInt(m[1].replace(/\\D/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
})()
"""

COOKIE_JS = """
(() => {
  const btn = [...document.querySelectorAll('button')].find((b) =>
    /odrzuć|odrzuc|reject|decline|alle ablehnen/i.test(b.innerText || '')
  );
  if (btn) { btn.click(); return true; }
  return false;
})()
"""

EXTRACT_JS = """
(() => {
  const rows = [...document.querySelectorAll('[data-testid="tracklist-row"]')];
  const tracks = [];
  for (const row of rows) {
    const link = row.querySelector('[data-testid="internal-track-link"]') || row.querySelector('a[href*="/track/"]');
    const title = link ? link.textContent.trim() : '';
    if (!title) continue;
    const numEl = row.querySelector('[role="gridcell"][aria-colindex="1"]');
    const num = numEl ? numEl.textContent.trim() : '';
    const artistEls = [...row.querySelectorAll('a[href*="/artist/"]')];
    let artist = artistEls.map((a) => a.textContent.trim()).filter(Boolean).join(', ');
    if (!artist) {
      const sub = row.querySelector('[data-testid="tracklist-row-subtitle"], .standaloneEllipsisWidget');
      artist = sub ? sub.textContent.trim() : '';
    }
    const albumEl = row.querySelector('a[href*="/album/"]');
    const album = albumEl ? albumEl.textContent.trim() : '';
    const text = row.innerText || row.textContent || '';
    const times = text.match(/\\b\\d{1,2}:\\d{2}\\b/g) || [];
    const duration = times.length ? times[times.length - 1] : '';
    tracks.push({ num, title, artist, album, duration });
  }
  const og = document.querySelector('meta[property="og:title"]');
  const h1s = [...document.querySelectorAll('h1')];
  const h1 = h1s.length ? h1s[h1s.length - 1] : null;
  let name = (og && og.content) || (h1 && h1.textContent.trim()) || document.title || '';
  name = name.replace(/\\s*\\|\\s*Spotify Playlist\\s*$/i, '').replace(/\\s*[-–|]\\s*playlist by.*$/i, '').replace(/\\s*\\|\\s*Spotify\\s*$/i, '').trim();
  return { name, tracks };
})()
"""


def fetch_browser(playlist_id):
    """Load the full playlist in a headless browser and scroll the track list."""
    browser = find_browser()
    if not browser:
        raise MelodyShiftError("Nie znaleziono przeglądarki (Edge lub Chrome).")
    url = "https://open.spotify.com/playlist/%s" % urllib.parse.quote(playlist_id)
    profile_dir = tempfile.mkdtemp(prefix="melody-shift-profile-")
    proc = None
    client = None
    try:
        sock_probe = socket.socket()
        sock_probe.bind(("127.0.0.1", 0))
        port = sock_probe.getsockname()[1]
        sock_probe.close()
        args = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--mute-audio",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            "--window-size=1280,2000",
            "--remote-debugging-port=%d" % port,
            "--user-data-dir=%s" % profile_dir,
            "about:blank",
        ]
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
        proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creationflags)

        ws_url = ""
        deadline = time.time() + BROWSER_LOAD_TIMEOUT
        while time.time() < deadline and not ws_url:
            try:
                with urllib.request.urlopen("http://127.0.0.1:%d/json/list" % port, timeout=3) as resp:
                    targets = json.loads(resp.read().decode("utf-8", errors="replace"))
                for target in targets:
                    if target.get("type") == "page" and target.get("webSocketDebuggerUrl"):
                        ws_url = target["webSocketDebuggerUrl"]
                        break
            except Exception:
                pass
            if not ws_url:
                time.sleep(0.4)
        if not ws_url:
            raise MelodyShiftError("Nie udało się uruchomić przeglądarki.")

        client = _WsClient(ws_url)
        client.call("Page.enable")
        client.call("Runtime.enable")
        client.call("Page.navigate", {"url": url})

        count = 0
        expected = 0
        cookie_clicked = False
        deadline = time.time() + BROWSER_LOAD_TIMEOUT
        while time.time() < deadline:
            time.sleep(1.0)
            if not cookie_clicked:
                try:
                    cookie_clicked = bool(client.evaluate(COOKIE_JS))
                except Exception:
                    pass
            count = client.evaluate(COUNT_JS) or 0
            if count > 0:
                try:
                    expected = int(client.evaluate(TOTAL_JS) or 0)
                except Exception:
                    expected = 0
                if (expected and count >= expected) or count >= 20:
                    break
        if not count:
            raise MelodyShiftError("Nie udało się wczytać playlisty w przeglądarce.")

        # Lista jest wirtualizowana: wiersze są montowane i odmontowywane przy
        # przewijaniu, więc zbieramy utwory z każdego kroku i scalamy po numerze.
        collected = {}
        name = ""
        stable = 0
        deadline = time.time() + BROWSER_SCROLL_TIMEOUT
        while time.time() < deadline:
            res = client.evaluate(SCROLL_JS) or {}
            data = client.evaluate(EXTRACT_JS) or {}
            if not name and data.get("name"):
                name = str(data.get("name")).strip()
            added = 0
            for item in data.get("tracks") or []:
                if not isinstance(item, dict):
                    continue
                title = (item.get("title") or "").strip()
                if not title:
                    continue
                artist = (item.get("artist") or "").strip()
                duration = (item.get("duration") or "").strip()
                key = "%s\u0001%s\u0001%s\u0001%s" % (item.get("num") or "", title, artist, duration)
                if key in collected:
                    continue
                collected[key] = {
                    "title": title,
                    "artist": artist,
                    "album": (item.get("album") or "").strip(),
                    "duration": duration,
                }
                added += 1
            if expected and len(collected) >= expected:
                break
            if res.get("atBottom"):
                if added:
                    stable = 0
                else:
                    stable += 1
                if stable >= BROWSER_STABLE_ROUNDS:
                    break
            else:
                stable = 0
            time.sleep(BROWSER_SCROLL_WAIT)

        tracks = []
        for item in collected.values():
            tracks.append(
                make_track(
                    item["title"],
                    item["artist"],
                    item["album"],
                    clock_to_seconds(item["duration"]),
                )
            )
        name = name or "Playlista Spotify"
        if not tracks:
            raise MelodyShiftError("Nie znaleziono utworów na stronie playlisty.")
        return {"name": name, "tracks": tracks, "total": len(tracks), "truncated": False}
    except MelodyShiftError:
        raise
    except Exception as err:
        raise MelodyShiftError("Błąd przeglądarki: %s" % err)
    finally:
        if client:
            client.close()
        if proc:
            try:
                proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        shutil.rmtree(profile_dir, ignore_errors=True)


def fetch_web_api(playlist_id, client_id, client_secret):
    """Fetch the full playlist through the Spotify Web API (Client Credentials)."""
    basic = base64.b64encode(("%s:%s" % (client_id, client_secret)).encode("utf-8")).decode("ascii")
    body = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode("utf-8")
    token_raw = http_get(
        "https://accounts.spotify.com/api/token",
        headers={
            "Authorization": "Basic %s" % basic,
            "Content-Type": "application/x-www-form-urlencoded",
        },
        data=body,
        method="POST",
    )
    try:
        token = json.loads(token_raw)["access_token"]
    except (ValueError, KeyError):
        raise MelodyShiftError("Spotify odrzucił klucze aplikacji (SPOTIFY_CLIENT_ID/SECRET).")
    auth = {"Authorization": "Bearer %s" % token}

    meta_raw = http_get(
        "https://api.spotify.com/v1/playlists/%s?fields=name,tracks.total"
        % urllib.parse.quote(playlist_id),
        headers=auth,
    )
    try:
        meta = json.loads(meta_raw)
    except ValueError:
        raise MelodyShiftError("Spotify zwrócił nieprawidłowe dane playlisty.")
    name = (meta.get("name") or "Playlista Spotify").strip()
    total = int((meta.get("tracks") or {}).get("total") or 0)

    tracks = []
    offset = 0
    while True:
        page_raw = http_get(
            "https://api.spotify.com/v1/playlists/%s/tracks?limit=100&offset=%d"
            % (urllib.parse.quote(playlist_id), offset),
            headers=auth,
        )
        try:
            page = json.loads(page_raw)
        except ValueError:
            raise MelodyShiftError("Spotify zwrócił nieprawidłowe dane playlisty.")
        items = page.get("items") or []
        for entry in items:
            track = (entry or {}).get("track") or {}
            if not track or track.get("is_local"):
                continue
            title = track.get("name") or ""
            if not title:
                continue
            artists = ", ".join(
                a.get("name") for a in (track.get("artists") or []) if a and a.get("name")
            )
            album = ((track.get("album") or {}).get("name") or "")
            duration_ms = track.get("duration_ms") or 0
            tracks.append(make_track(title, artists, album, float(duration_ms) / 1000.0))
        offset += 100
        if not items or offset >= (page.get("total") or total):
            break
    return {"name": name, "tracks": tracks, "total": total or len(tracks), "truncated": False}


def fetch_playlist(value):
    playlist_id = parse_playlist_id(value)
    if not playlist_id:
        raise MelodyShiftError("Nieprawidłowy link do playlisty Spotify.")
    client_id = os.getenv("SPOTIFY_CLIENT_ID", "").strip()
    client_secret = os.getenv("SPOTIFY_CLIENT_SECRET", "").strip()
    if client_id and client_secret:
        return fetch_web_api(playlist_id, client_id, client_secret)
    try:
        return fetch_browser(playlist_id)
    except MelodyShiftError:
        return fetch_embed(playlist_id)


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    if not args:
        print(json.dumps({"error": "Podaj link do playlisty Spotify."}, ensure_ascii=False))
        return 1
    try:
        result = fetch_playlist(args[0])
    except MelodyShiftError as err:
        print(json.dumps({"error": str(err)}, ensure_ascii=False))
        return 1
    if not result["tracks"]:
        print(json.dumps({"error": "Playlista Spotify nie zawiera utworów."}, ensure_ascii=False))
        return 1
    result["source"] = "spotify"
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv))
