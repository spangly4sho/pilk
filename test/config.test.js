import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG, UI_KEYS, createConfigStore, publicConfig } from '../src/config.js';
import { selectProvider } from '../src/providers/index.js';

async function tempStore() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pilk-test-'));
  const store = createConfigStore({ dir });
  await store.load();
  return { dir, store, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('defaults when there is no file', async () => {
  const { store, cleanup } = await tempStore();
  try {
    assert.deepEqual(store.get(), structuredClone(DEFAULT_CONFIG));
    assert.deepEqual(store.get().ratio, { pepsi: 3, milk: 1 });
    assert.equal(store.get().pepsiType, 'pepsi');
    assert.equal(store.get().milkType, 'whole');
  } finally {
    await cleanup();
  }
});

test('updates persist and reload', async () => {
  const { dir, store, cleanup } = await tempStore();
  try {
    await store.update({ ratio: '2:1', servingOz: 16, milkType: 'oat', customNames: { 'pepsi+oat': '  Oaty   Pop ' } });
    const reloaded = createConfigStore({ dir });
    await reloaded.load();
    assert.deepEqual(reloaded.get().ratio, { pepsi: 2, milk: 1 });
    assert.equal(reloaded.get().servingOz, 16);
    assert.equal(reloaded.get().milkType, 'oat');
    assert.equal(reloaded.get().customNames['pepsi+oat'], 'Oaty Pop');

    await reloaded.update({ customNames: { 'pepsi+oat': null } });
    assert.equal(reloaded.get().customNames['pepsi+oat'], undefined);
  } finally {
    await cleanup();
  }
});

test('rejects bad values and keys the UI may not change', async () => {
  const { store, cleanup } = await tempStore();
  try {
    await assert.rejects(store.update({ ratio: '0:0' }), /Ratio/);
    await assert.rejects(store.update({ milkType: 'goat' }), /Unknown milk type/);
    await assert.rejects(store.update({ location: { zip: 'abc' } }), /5 digits/);
    await assert.rejects(store.update({ customNames: { 'coke+whole': 'x' } }), /Unknown blend/);
    await assert.rejects(store.update({ kroger: { clientSecret: 'x' } }, UI_KEYS), /can't be changed here/);
    await assert.rejects(store.update({ port: 80 }, UI_KEYS), /can't be changed here/);
  } finally {
    await cleanup();
  }
});

test('a hand-edited file with bad values falls back to defaults', async () => {
  const { dir, cleanup } = await tempStore();
  try {
    await writeFile(path.join(dir, 'config.json'), JSON.stringify({ ratio: 'lots', servingOz: 20, pepsiType: 'coke' }));
    const store = createConfigStore({ dir });
    const warnings = [];
    const onWarning = (w) => warnings.push(w.message);
    process.on('warning', onWarning);
    await store.load();
    await new Promise((r) => setImmediate(r));
    process.off('warning', onWarning);
    assert.deepEqual(store.get().ratio, { pepsi: 3, milk: 1 });
    assert.equal(store.get().servingOz, 20);
    assert.equal(store.get().pepsiType, 'pepsi');
    assert.equal(warnings.length, 2);
  } finally {
    await cleanup();
  }
});

test('secrets never leave publicConfig', async () => {
  const { dir, store, cleanup } = await tempStore();
  try {
    await store.update({ kroger: { clientId: 'abc', clientSecret: 's3cret' }, serpapi: { apiKey: 'serp-k3y' } });
    const shown = publicConfig(store.get());
    assert.deepEqual(shown.kroger, { configured: true });
    assert.deepEqual(shown.serpapi, { configured: true });
    assert.ok(!JSON.stringify(shown).includes('s3cret'));
    assert.ok(!JSON.stringify(shown).includes('serp-k3y'));
    const file = await readFile(path.join(dir, 'config.json'), 'utf8');
    assert.match(file, /s3cret/);
    assert.match(file, /serp-k3y/);

    // Saving a UI setting keeps the stored keys.
    await store.update({ ratio: '2:1' }, UI_KEYS);
    assert.equal(store.get().serpapi.apiKey, 'serp-k3y');
    await assert.rejects(store.update({ serpapi: { apiKey: 'x' } }, UI_KEYS), /can't be changed here/);
  } finally {
    await cleanup();
  }
});

test('provider selection', () => {
  const config = structuredClone(DEFAULT_CONFIG);
  assert.equal(selectProvider(config, { env: {} }).id, 'demo');
  assert.equal(selectProvider(config, { env: { KROGER_CLIENT_ID: 'a', KROGER_CLIENT_SECRET: 'b' } }).id, 'kroger');
  assert.equal(selectProvider(config, { choice: 'demo', env: { KROGER_CLIENT_ID: 'a', KROGER_CLIENT_SECRET: 'b' } }).id, 'demo');
  assert.throws(() => selectProvider(config, { choice: 'kroger', env: {} }), /needs API credentials/);
  assert.throws(() => selectProvider(config, { choice: 'walmart', env: {} }), /Unknown provider/);
});

test('a running app does not overwrite keys saved from another terminal', async () => {
  const { dir, store: app, cleanup } = await tempStore();
  try {
    const cli = createConfigStore({ dir });
    await cli.load();
    await cli.update({ kroger: { clientId: 'id', clientSecret: 'secret' }, serpapi: { apiKey: 'key' } });

    await app.update({ ratio: '2:1' }, UI_KEYS); // the app still has the old settings in memory
    const saved = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
    assert.equal(saved.kroger.clientSecret, 'secret');
    assert.equal(saved.serpapi.apiKey, 'key');
    assert.deepEqual(saved.ratio, { pepsi: 2, milk: 1 });
    assert.equal(app.get().serpapi.apiKey, 'key');
  } finally {
    await cleanup();
  }
});

test('reads files saved with a byte-order mark', async () => {
  const { dir, cleanup } = await tempStore();
  try {
    await writeFile(path.join(dir, 'config.json'), '﻿{"kroger":{"clientId":"a","clientSecret":"b"}}', 'utf8');
    const store = createConfigStore({ dir });
    await store.load();
    assert.deepEqual(publicConfig(store.get()).kroger, { configured: true });
  } finally {
    await cleanup();
  }
});

test('concurrent updates are applied in order', async () => {
  const { store, cleanup } = await tempStore();
  try {
    await Promise.all([store.update({ servingOz: 10 }), store.update({ radiusMiles: 25 }), store.update({ servingOz: 16 })]);
    assert.equal(store.get().servingOz, 16);
    assert.equal(store.get().radiusMiles, 25);
  } finally {
    await cleanup();
  }
});
