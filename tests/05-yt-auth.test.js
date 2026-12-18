'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, ok, equal, deepEqual, rejects, flush } = require('./lib/harness');
const root = path.join(__dirname, '..');

const createYtAuth = require(path.join(root, 'main', 'yt-auth.js'));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function setup(ops = {}) {
  const userData = ops.userData || tmp('bt-auth-');
  const created = [];
  class FakeYTMusic {
    constructor(options) { this.options = options; this.kind = 'new'; created.push(this); }
    static async fromAuthFile(file, options) {
      if (ops.authFileBroken) throw new Error('uszkodzony plik');
      const inst = new FakeYTMusic(options);
      inst.kind = 'auth';
      inst.authFile = file;
      return inst;
    }
    async getAccountInfo() { if (ops.accountFails) throw new Error('konto niedostępne'); return { name: 'Konto' }; }
  }
  let fetched = 0;
  const net = ops.net || {
    fetch: async (url) => {
      fetched++;
      return { text: async () => '<html>"VISITOR_DATA":"VD_FROM_HTML"</html>' };
    },
  };
  const cleared = [];
  const session = {
    fromPartition: () => ({ cookies: { on() {}, removeListener() {}, get: async () => [] }, webRequest: { onBeforeSendHeaders() {} }, clearStorageData: async () => {} }),
    defaultSession: { clearStorageData: async (o) => { cleared.push(o); } },
  };
  const sent = [];
  const auth = createYtAuth({
    app: { getPath: () => userData },
    net,
    session,
    shell: { openExternal() {} },
    BrowserWindow: class {},
    YTMusic: FakeYTMusic,
    extractVisitorData: (html) => html.match(/VISITOR_DATA":"([^"]+)/)?.[1] || null,
    getMainWindow: () => null,
    sendToMain: (ch, data) => sent.push([ch, data]),
  });
  return { auth, userData, created, cleared, sent, getFetched: () => fetched, FakeYTMusic };
}

test(46, 'yt-auth: loginUserAgent ma format Chrome z wersją Electrona', () => {
  const { auth } = setup();
  ok(/^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\)/.test(auth.loginUserAgent), auth.loginUserAgent);
  if (process.versions.chrome) ok(auth.loginUserAgent.includes(`Chrome/${process.versions.chrome}`), auth.loginUserAgent);
  ok(/Chrome\/\d+\.\d+\.\d+\.\d+/.test(auth.loginUserAgent), auth.loginUserAgent);
  ok(auth.loginUserAgent.endsWith('Safari/537.36'));
  ok(auth.authFile.endsWith('account.json'));
});

test(47, 'yt-auth: getVisitorData pobiera z sieci, zapisuje cache i potem nie pyta sieci', async () => {
  const { auth, userData, getFetched } = setup();
  const vd = await auth.getVisitorData();
  equal(vd, 'VD_FROM_HTML');
  equal(getFetched(), 1);
  const file = path.join(userData, 'visitor.json');
  ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  equal(saved.data, 'VD_FROM_HTML');
  ok(saved.at > 0);
  // świeży cache — zero zapytań
  equal(await auth.getVisitorData(), 'VD_FROM_HTML');
  equal(getFetched(), 1);
});

test(48, 'yt-auth: nieświeży visitorData jest zwracany od razu i odświeżany w tle', async () => {
  const userData = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData, 'visitor.json'), JSON.stringify({ data: 'VD_OLD', at: Date.now() - 25 * 60 * 60 * 1000 }));
  const { auth, getFetched } = setup({ userData });
  const vd = await auth.getVisitorData();
  equal(vd, 'VD_OLD', 'stary cache wraca natychmiast');
  await flush();
  await new Promise((r) => setTimeout(r, 20));
  equal(getFetched(), 1, 'odświeżenie ma polecieć w tle');
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'visitor.json'), 'utf8'));
  equal(saved.data, 'VD_FROM_HTML');
  ok(Date.now() - saved.at < 5000);
});

test(49, 'yt-auth: client używa pliku logowania, a uszkodzony plik usuwa i startuje bez konta', async () => {
  const userData = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData, 'visitor.json'), JSON.stringify({ data: 'VD_X', at: Date.now() }));
  fs.writeFileSync(path.join(userData, 'account.json'), JSON.stringify({ cookie: 'SAPISID=abc' }));
  const a = setup({ userData });
  const c1 = await a.auth.client();
  equal(c1.kind, 'auth');
  ok(c1.options.visitorData === 'VD_X');
  equal(c1.options.retry, 2);
  equal(await a.auth.client(), c1, 'client musi być singletonem');
  // uszkodzony plik
  const userData2 = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData2, 'visitor.json'), JSON.stringify({ data: 'VD_X', at: Date.now() }));
  const badFile = path.join(userData2, 'account.json');
  fs.writeFileSync(badFile, 'uszkodzony');
  const b = setup({ userData: userData2, authFileBroken: true });
  const c2 = await b.auth.client();
  equal(c2.kind, 'new');
  ok(!fs.existsSync(badFile), 'uszkodzony account.json musi zostać usunięty');
  // brak pliku logowania
  const userData3 = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData3, 'visitor.json'), JSON.stringify({ data: 'VD_X', at: Date.now() }));
  const c = setup({ userData: userData3 });
  const c3 = await c.auth.client();
  equal(c3.kind, 'new');
});

test(50, 'yt-auth: logout usuwa account.json, czyści ciasteczka i tworzy nowego klienta', async () => {
  const userData = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData, 'visitor.json'), JSON.stringify({ data: 'VD_X', at: Date.now() }));
  fs.writeFileSync(path.join(userData, 'account.json'), JSON.stringify({ cookie: 'SAPISID=abc' }));
  const ipc = new Map();
  const s = setup({ userData });
  s.auth.registerIpc({ handle: (ch, fn) => ipc.set(ch, fn) });
  const invoke = (ch, ...args) => ipc.get(ch)(null, ...args);
  const first = await s.auth.client();
  equal(first.kind, 'auth');
  equal(await invoke('yt:logout'), true);
  ok(!fs.existsSync(path.join(userData, 'account.json')));
  ok(s.cleared.some((o) => Array.isArray(o?.storages) && o.storages.includes('cookies')), 'ciasteczka muszą być wyczyszczone');
  const second = await s.auth.client();
  equal(second.kind, 'new');
  ok(second !== first, 'po wylogowaniu musi być nowy klient');
  equal(second.options.timeoutMs, 15000);
  equal(second.options.retry, 2);
  equal(second.options.visitorData, 'VD_X');
  equal(typeof second.options.fetch, 'function');
  equal(s.auth.getAccount(), null);
});

test(51, 'yt-auth: yt:account zwraca konto albo null przy błędzie', async () => {
  const userData = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData, 'visitor.json'), JSON.stringify({ data: 'VD', at: Date.now() }));
  const ipc = new Map();
  const s = setup({ userData });
  s.auth.registerIpc({ handle: (ch, fn) => ipc.set(ch, fn) });
  const invoke = (ch, ...args) => ipc.get(ch)(null, ...args);
  deepEqual(await invoke('yt:account'), { name: 'Konto' });
  deepEqual(s.auth.getAccount(), { name: 'Konto' });
  // błąd getAccountInfo -> null, bez rzucania wyjątku
  const userData2 = tmp('bt-auth-');
  fs.writeFileSync(path.join(userData2, 'visitor.json'), JSON.stringify({ data: 'VD', at: Date.now() }));
  const sFail = setup({ userData: userData2, accountFails: true });
  const ipcFail = new Map();
  sFail.auth.registerIpc({ handle: (ch, fn) => ipcFail.set(ch, fn) });
  equal(await ipcFail.get('yt:account')(null), null);
  equal(sFail.auth.getAccount(), null);
  sFail.auth.cleanup();
});
