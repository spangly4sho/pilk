import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createConfigStore } from '../src/config.js';
import { createProviderSource, keyStatus } from '../src/providers/index.js';
import { ProviderError, createKrogerProvider } from '../src/providers/kroger.js';
import { checkSerpApiKey } from '../src/providers/serpapi.js';
import { createPilkServer, isLoopback } from '../src/server.js';

const GOOD_SECRET = 'good-secret';
const fakeChecks = {
  kroger: async ({ clientSecret }) => {
    if (clientSecret !== GOOD_SECRET) throw new ProviderError("Kroger didn't recognise this client ID and secret.", 401);
  },
  serpapi: async () => ({ planName: 'Free Plan', searchesPerMonth: 250, searchesLeft: 249 }),
};

/** Start a server on a temp settings folder; returns helpers and a cleanup function. */
async function startServer({ env = {}, keyChecks = fakeChecks } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pilk-keys-'));
  const configStore = createConfigStore({ dir });
  await configStore.load();
  const getProvider = createProviderSource(() => configStore.get(), { env });
  const server = createPilkServer({ configStore, getProvider, keyChecks, env });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  /** Raw request so tests control headers such as Origin exactly. */
  const request = (method, pathname, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port, path: pathname, method, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers } },
        (res) => {
          let text = '';
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null, text }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });

  return {
    port,
    configStore,
    request,
    putKeys: (body, headers) => request('PUT', '/api/keys', body, headers),
    cleanup: async () => {
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('keys are checked, saved, switch the data source live, and can be removed', async () => {
  const { configStore, request, putKeys, cleanup } = await startServer();
  try {
    let keys = (await request('GET', '/api/keys')).body;
    assert.equal(keys.canEdit, true);
    assert.equal(keys.file, configStore.file);
    assert.deepEqual(keys.kroger, { configured: false, source: null, hint: '' });
    assert.equal(keys.provider.isDemo, true);

    // Rejected by Kroger: nothing is saved.
    let res = await putKeys({ kroger: { clientId: 'my-app-1234', clientSecret: 'wrong' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /didn't recognise/);
    assert.equal(configStore.get().kroger.clientId, '');

    // Input problems are caught before calling Kroger.
    assert.equal((await putKeys({ kroger: { clientId: 'my-app-1234' } })).status, 400);
    assert.match((await putKeys({ kroger: { clientId: 'my app', clientSecret: GOOD_SECRET } })).body.error, /single word/);
    assert.equal((await putKeys({ kroger: null, serpapi: null })).status, 400);
    assert.equal((await putKeys({ walmart: { apiKey: 'x' } })).status, 400);

    res = await putKeys({ kroger: { clientId: ' my-app-1234 ', clientSecret: GOOD_SECRET } });
    assert.equal(res.status, 200);
    keys = res.body;
    assert.deepEqual(keys.kroger, { configured: true, source: 'config', hint: '…1234' });
    assert.equal(keys.provider.id, 'kroger', 'switched without a restart');
    assert.ok(!res.text.includes(GOOD_SECRET), 'the secret is never sent back');
    assert.equal((await request('GET', '/api/status')).body.provider.isDemo, false);
    assert.equal((await request('GET', '/api/config')).text.includes(GOOD_SECRET), false);

    res = await putKeys({ serpapi: { apiKey: 'abcdef0123456789' } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.account, { planName: 'Free Plan', searchesPerMonth: 250, searchesLeft: 249 });
    assert.equal(res.body.serpapi.hint, '…6789');

    const saved = JSON.parse(await readFile(configStore.file, 'utf8'));
    assert.equal(saved.kroger.clientId, 'my-app-1234');
    assert.equal(saved.kroger.clientSecret, GOOD_SECRET);
    assert.equal(saved.serpapi.apiKey, 'abcdef0123456789');

    keys = (await putKeys({ kroger: null })).body;
    assert.equal(keys.kroger.configured, false);
    assert.equal(keys.provider.isDemo, true, 'back to demo after removing the keys');
    assert.equal(keys.serpapi.configured, true, 'other keys are kept');
  } finally {
    await cleanup();
  }
});

test('writes from other websites are refused', async () => {
  const { port, request, putKeys, configStore, cleanup } = await startServer();
  try {
    const evil = { Origin: 'http://evil.example' };
    assert.equal((await putKeys({ serpapi: { apiKey: 'abcdef0123456789' } }, evil)).status, 403);
    assert.equal((await request('PUT', '/api/config', { ratio: '1:1' }, evil)).status, 403);
    assert.equal(configStore.get().serpapi.apiKey, '');

    // The app's own page (same origin as the Host header) is allowed.
    const own = { Origin: `http://127.0.0.1:${port}` };
    assert.equal((await request('PUT', '/api/config', { ratio: '1:1' }, own)).status, 200);
  } finally {
    await cleanup();
  }
});

test('keys set by environment variables are shown but not editable', async () => {
  const { request, putKeys, cleanup } = await startServer({ env: { KROGER_CLIENT_ID: 'env-app-9999', KROGER_CLIENT_SECRET: 'env-secret' } });
  try {
    const keys = (await request('GET', '/api/keys')).body;
    assert.deepEqual(keys.kroger, { configured: true, source: 'env', hint: '…9999' });
    assert.equal(keys.provider.id, 'kroger');
    const res = await putKeys({ kroger: null });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /environment variables/);
  } finally {
    await cleanup();
  }
});

test('only this computer can change keys', () => {
  const from = (remoteAddress) => ({ socket: { remoteAddress } });
  assert.equal(isLoopback(from('127.0.0.1')), true);
  assert.equal(isLoopback(from('::1')), true);
  assert.equal(isLoopback(from('::ffff:127.0.0.1')), true);
  assert.equal(isLoopback(from('192.168.1.20')), false);
  assert.equal(isLoopback(from('::ffff:10.0.0.2')), false);
});

test('keyStatus never includes the keys', () => {
  const config = { kroger: { clientId: 'client-abcd', clientSecret: 'top-secret-value' }, serpapi: { apiKey: 'serp-key-value-1234' } };
  const status = keyStatus(config, {});
  assert.ok(!JSON.stringify(status).includes('top-secret-value'));
  assert.ok(!JSON.stringify(status).includes('serp-key-value'));
  assert.equal(status.serpapi.hint, '…1234');
});

test('Kroger credential check signs in once', async () => {
  const calls = [];
  const ok = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 1800 }) };
  };
  await createKrogerProvider({ clientId: 'a', clientSecret: 'b', fetchImpl: ok }).checkCredentials();
  assert.equal(calls.length, 1);
  assert.match(calls[0], /oauth2\/token$/);

  const rejected = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(createKrogerProvider({ clientId: 'a', clientSecret: 'b', fetchImpl: rejected }).checkCredentials(), (err) => err.status === 401);

  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(createKrogerProvider({ clientId: 'a', clientSecret: 'b', fetchImpl: offline }).checkCredentials(), (err) => err.status === 502 && /reach Kroger/.test(err.message));
});

test('SerpApi key check returns plan details only', async () => {
  let requested;
  const ok = async (url) => {
    requested = url;
    return {
      ok: true,
      status: 200,
      json: async () => ({ account_email: 'person@example.com', api_key: 'k', plan_name: 'Free Plan', searches_per_month: 250, plan_searches_left: 240, total_searches_left: 240 }),
    };
  };
  const info = await checkSerpApiKey('my-key', { fetchImpl: ok });
  assert.deepEqual(info, { planName: 'Free Plan', searchesPerMonth: 250, searchesLeft: 240 });
  assert.match(requested, /^https:\/\/serpapi\.com\/account\.json\?api_key=my-key$/);

  const bad = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Invalid API key.' }) });
  await assert.rejects(checkSerpApiKey('nope', { fetchImpl: bad }), (err) => err.status === 401);
});
