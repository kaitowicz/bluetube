// Discord Rich Presence — połączenie lokalnym IPC, bez modułów natywnych.
// Wymaga clientId aplikacji z discord.com/developers (ustawienia w UI, discord.json albo DISCORD_CLIENT_ID).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { Client } = require('@xhayper/discord-rpc');

let client = null;
let config = { enabled: true, clientId: '' };
let lastKey = '';
let retryTimer = null;
let destroyed = false;

const userDataFile = () => path.join(app.getPath('userData'), 'discord.json');
const projectFile = () => path.join(__dirname, 'discord.json');

// userData/discord.json (zapisany z UI) ma pierwszeństwo; discord.json z projektu to fallback clientId
const loadConfig = () => {
  config = { enabled: true, clientId: '' };
  for (const file of [userDataFile(), projectFile()]) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
      if (j.clientId && !config.clientId) config.clientId = String(j.clientId).trim();
      if (typeof j.enabled === 'boolean' && file === userDataFile()) config.enabled = j.enabled;
    } catch (_) {}
  }
  if (process.env.DISCORD_CLIENT_ID) config.clientId = process.env.DISCORD_CLIENT_ID.trim();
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
  c.on('disconnected', () => {
    if (client === c) client = null;
    lastKey = '';
    scheduleReconnect();
  });
  c.on('ready', () => { lastKey = ''; });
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
  if (patch.clientId != null) config.clientId = String(patch.clientId).trim();
  try {
    fs.writeFileSync(userDataFile(), JSON.stringify({ clientId: config.clientId, enabled: config.enabled }, null, 2));
  } catch (_) {}
  if (!config.enabled) {
    await clear();
  } else if (client && client.clientId !== config.clientId) {
    try { await client.destroy(); } catch (_) {}
    client = null;
    lastKey = '';
    await connect().catch(() => {});
  } else if (!client) {
    await connect().catch(() => {});
  }
  return getConfig();
};

const clear = async () => {
  lastKey = '';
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
  lastKey = key;
  try {
    await client.user.setActivity(activity);
  } catch (_) {
    lastKey = '';
  }
};

const destroy = async () => {
  destroyed = true;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  try { if (client?.user) await client.user.clearActivity(); } catch (_) {}
  try { await client?.destroy(); } catch (_) {}
  client = null;
};

module.exports = { init, update, destroy, getConfig, setConfig };
