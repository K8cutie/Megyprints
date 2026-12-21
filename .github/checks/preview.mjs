import { strict as assert } from 'node:assert';
import { preview } from 'vite';

// Serve the built files on the runner only. Do not load project plugins,
// environment files, API handlers, proxy rules or production credentials.
const app = await preview({
  configFile: false,
  envFile: false,
  appType: 'mpa',
  logLevel: 'silent',
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
});
try {
  const address = app.httpServer.address();
  assert.equal(address?.address, '127.0.0.1');
  const origin = 'http://127.0.0.1:' + address.port;
  async function get(path, status=200) {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    const reply = await fetch(url, {redirect: 'error'});
    assert.equal(reply.status, status);
    return reply.text();
  }
  const html = await get('/index.html');
  assert.ok(html.includes('id="root"'));
  const entry = html.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
  assert.ok(entry && /assets\/[^/]+\.js$/.test(entry));
  for (const path of [entry, '/sw.js']) {
    const js = await get(path);
    assert.ok(js.length > 100 && !/^\s*</.test(js));
  }
  assert.ok(Object.keys(JSON.parse(await get('/version.json'))).length);
  await get('/api/preview-isolation-check', 404);
  await get('/.env', 404);
  console.log('Loopback preview passed. The entry point and service worker load. API and environment files are unavailable.');
} finally {
  await app.close();
}
