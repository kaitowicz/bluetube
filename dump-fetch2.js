const { app, session, net } = require('electron');
app.whenReady().then(async () => {
  const c = session.defaultSession.cookies;
  await c.set({ url: 'https://httpbin.org/', domain: '.httpbin.org', path: '/', name: 'JARCK', value: 'z-koszyka' });
  for (const [label, headers] of [
    ['bez cookie header', {}],
    ['z cookie header', { cookie: 'MANUAL=rekaw' }],
  ]) {
    const r = await net.fetch('https://httpbin.org/headers', { credentials: 'include', headers });
    const j = await r.json();
    console.log(label, '=>', j.headers?.Cookie || j.headers?.cookie || '(brak)');
  }
  app.exit(0);
});
