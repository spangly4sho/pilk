import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createConfigStore } from '../src/config.js';
import { createDemoProvider } from '../src/providers/demo.js';
import { createPilkServer } from '../src/server.js';

let server;
let base;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pilk-server-'));
  const configStore = createConfigStore({ dir });
  await configStore.load();
  const geocodeZip = async (zip) => (zip === '90210' ? { lat: 34.09, lng: -118.41, state: 'CA', label: 'Beverly Hills, CA 90210' } : null);
  const averages = { get: async (region) => ({ region: { id: region }, items: {} }) };
  server = createPilkServer({ configStore, provider: createDemoProvider(), geocodeZip, averages, version: '9.9.9' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

/** Raw request so we control the path and Host header exactly. */
function raw(pathname, { host, method = 'GET' } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers: host ? { Host: host } : {} }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serves the app and shared modules', async () => {
  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  assert.match(await index.text(), /<title>Pilk<\/title>/);

  for (const file of ['/app.js', '/map.js', '/styles.css', '/favicon.svg', '/shared/catalog.js', '/shared/names.js', '/shared/pricing.js', '/shared/benchmark.js']) {
    const res = await fetch(`${base}${file}`);
    assert.equal(res.status, 200, file);
  }
});

test('blocks path traversal', async () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/shared/..%2f..%2fpackage.json', '/shared/%2e%2e%5c%2e%2e%5cpackage.json', '/..%5csrc%5cconfig.js']) {
    const res = await raw(p);
    assert.ok([403, 404].includes(res.status), `${p} -> ${res.status}`);
    assert.ok(!res.body.includes('"name": "pilk"'), p);
  }
});

test('rejects unknown Host headers', async () => {
  assert.equal((await raw('/api/status', { host: 'evil.example:80' })).status, 403);
  assert.equal((await raw('/api/status', { host: `localhost:${server.address().port}` })).status, 200);
});

test('status and config', async () => {
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.version, '9.9.9');
  assert.equal(status.provider.isDemo, true);

  const config = await (await fetch(`${base}/api/config`)).json();
  assert.deepEqual(config.ratio, { pepsi: 3, milk: 1 });
  assert.deepEqual(config.kroger, { configured: false });
});

test('PUT /api/config validates and saves', async () => {
  const put = (body, type = 'application/json') =>
    fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': type }, body: JSON.stringify(body) });

  const ok = await put({ ratio: { pepsi: 2, milk: 1 }, pepsiType: 'diet', customNames: { 'diet+whole': 'Slim Shady' } });
  assert.equal(ok.status, 200);
  const saved = await ok.json();
  assert.deepEqual(saved.ratio, { pepsi: 2, milk: 1 });
  assert.equal(saved.customNames['diet+whole'], 'Slim Shady');

  assert.equal((await put({ ratio: '0:0' })).status, 400);
  assert.equal((await put({ kroger: { clientSecret: 'x' } })).status, 400);
  assert.equal((await put({ ratio: '2:1' }, 'text/plain')).status, 415);
});

test('GET /api/stores returns priced stores', async () => {
  const res = await fetch(`${base}/api/stores?pepsi=pepsi&milk=whole&radius=10`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.checked > 0);
  assert.ok(data.stores.some((s) => s.hasBoth));

  assert.equal((await fetch(`${base}/api/stores?pepsi=coke`)).status, 400);
  assert.equal((await fetch(`${base}/api/stores?zip=12`)).status, 400);
  assert.equal((await fetch(`${base}/api/stores?lat=200&lng=0`)).status, 400);
  assert.equal((await fetch(`${base}/api/stores?radius=500`)).status, 400);
});

test('GET /api/averages picks the region from the ZIP', async () => {
  const get = async (q) => (await fetch(`${base}/api/averages${q}`)).json();
  assert.equal((await get('')).region.id, 'us');
  assert.equal((await get('?zip=90210')).region.id, 'west');
  assert.equal((await get('?zip=00000')).region.id, 'us', 'unknown ZIPs use the US average');
  assert.equal((await fetch(`${base}/api/averages?zip=902`)).status, 400);
});

test('unknown API routes 404', async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/nope.html`)).status, 404);
});
