// Discord Rich Presence — połączenie lokalnym IPC, bez modułów natywnych.
// Client ID jest stały (wpisany w kodzie), a ustawienia przechowują tylko enabled.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { Client } = require('@xhayper/discord-rpc');

let client = null;
const CLIENT_ID = '1528401512886440241';
let config = { enabled: true, clientId: CLIENT_ID };
let lastKey = '';
let lastCoreKey = '';
let lastSentAt = 0;
let retryTimer = null;
let destroyed = false;

const userDataFile = () => path.join(app.getPath('userData'), 'discord.json');

// clientId jest stały; ze starego discord.json czytamy tylko enabled
const loadConfig = () => {
  config = { enabled: true, clientId: CLIENT_ID };
  try {
    const j = JSON.parse(fs.readFileSync(userDataFile(), 'utf8')) || {};
    if (typeof j.enabled === 'boolean') config.enabled = j.enabled;
  } catch (_) {}
};

const getConfig = () => ({ enabled: config.enabled, clientId: config.clientId, connected: !!client?.user });

const scheduleReconnect = () => {
  if (destroyed || retryTimer || !config.clientId || !config.enabled) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    connect().catch(() => {});
  }, 10000);
};

const connect = async () => {
  if (client || !config.clientId || !config.enabled || destroyed) return;
  const c = new Client({ clientId: config.clientId, transport: { type: 'ipc' } });
  client = c;
  // discord-rpc nie podpina handlera 'error' na sockecie po connect — gdy Discord
  // zamknie pipe (crash/wyjście), write() rzuca EPIPE jako uncaughtException
  // i wywraca proces main. Swallowujemy 'error'; 'close' i tak obsługuje cleanup.
  c.transport.on('open', () => {
    c.transport.socket?.on('error', () => {});
  });
  c.on('disconnected', () => {
    if (client === c) client = null;
    lastKey = ''; lastCoreKey = ''; lastSentAt = 0;
    scheduleReconnect();
  });
  c.on('ready', () => { lastKey = ''; lastCoreKey = ''; lastSentAt = 0; });
  try {
    await c.login();
  } catch (_) {
    if (client === c) client = null;
    scheduleReconnect();
  }
};

const init = async () => {
  loadConfig();
  await connect().catch(() => {});
};

const setConfig = async (patch = {}) => {
  if (typeof patch.enabled === 'boolean') config.enabled = patch.enabled;
  try {
    fs.writeFileSync(userDataFile(), JSON.stringify({ enabled: config.enabled }, null, 2));
  } catch (_) {}
  if (!config.enabled) {
    await clear();
  } else if (client && client.clientId !== config.clientId) {
    try { await client.destroy(); } catch (_) {}
    client = null;
    lastKey = ''; lastCoreKey = ''; lastSentAt = 0;
    await connect().catch(() => {});
  } else if (!client) {
    await connect().catch(() => {});
  }
  return getConfig();
};

const clear = async () => {
  lastKey = ''; lastCoreKey = ''; lastSentAt = 0;
  if (!client?.user) return;
  try { await client.user.clearActivity(); } catch (_) {}
};

// data: { clear } | { title, artist, thumbnail, videoId, playing, position, duration }
const update = async (data = {}) => {
  if (!config.enabled || !config.clientId || destroyed) return;
  if (data.clear || !data.title) { await clear(); return; }
  if (!client?.user) { await connect().catch(() => {}); return; }

  const now = Date.now();
  const pos = Math.max(0, Number(data.position) || 0);
  const dur = Number(data.duration) || 0;
  const playing = !!data.playing;

  const watchUrl = data.videoId
    ? `https://music.youtube.com/watch?v=${encodeURIComponent(data.videoId)}`
    : undefined;
  const activity = {
    name: 'bluetube music',
    type: 2, // Listening
    details: String(data.title).slice(0, 128),
    state: data.artist ? String(data.artist).slice(0, 128) : undefined,
    // Discord RPC przyjmuje zewnętrzny URL jako large_image — to jest okładka utworu;
    // fallback to asset 'bluetube' z dev portala. largeImageUrl to link po kliknięciu w obrazek.
    largeImageKey: data.thumbnail || 'bluetube',
    largeImageUrl: watchUrl,
    largeImageText: String(data.title).slice(0, 128),
    smallImageKey: 'bluetube',
    smallImageText: 'bluetube music',
    detailsUrl: watchUrl,
    stateUrl: watchUrl,
    buttons: watchUrl ? [{ label: 'Posłuchaj w YouTube Music', url: watchUrl }] : undefined,
  };
  // timestamps tylko gdy gra — Discord nie zna stanu "pauzy", bez timestamps nie liczy czasu
  if (playing && isFinite(dur) && dur > 0) {
    const start = now - pos * 1000;
    activity.startTimestamp = start;
    activity.endTimestamp = start + dur * 1000;
  } else if (playing) {
    activity.startTimestamp = now - pos * 1000;
  }

  const key = JSON.stringify({ ...activity });
  if (key === lastKey) return;
  // Tylko timestamps się zmieniły (tick pozycji) — Discord sam liczy upływ
  // czasu od startTimestamp, więc nie ma sensu spamować RPC co sekundę.
  const { startTimestamp, endTimestamp, ...core } = activity;
  const coreKey = JSON.stringify(core);
  if (coreKey === lastCoreKey && now - lastSentAt < 4000) return;
  lastCoreKey = coreKey;
  lastSentAt = now;
  lastKey = key;
  try {
    await client.user.setActivity(activity);
  } catch (_) {
    lastKey = ''; lastCoreKey = ''; lastSentAt = 0;
  }
};

const destroy = async () => {
  destroyed = true;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  try { if (client?.user) await client.user.clearActivity(); } catch (_) {}
  try { await client?.destroy(); } catch (_) {}
  client = null;
};

module.exports = { init, update, destroy, getConfig, setConfig, CLIENT_ID };
