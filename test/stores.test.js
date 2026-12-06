import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MILK_TYPES, PEPSI_TYPES } from '../src/shared/catalog.js';
import { DEFAULT_DEMO_CENTER, createDemoProvider } from '../src/providers/demo.js';
import { findPilkStores } from '../src/stores.js';

test('demo: finds stores with both ingredients and prices them', async () => {
  const result = await findPilkStores({ provider: createDemoProvider(), pepsiType: 'pepsi', milkType: 'whole' });
  assert.equal(result.provider.isDemo, true);
  assert.ok(result.checked >= 7);
  assert.ok(result.withBoth >= 1);
  assert.deepEqual({ lat: result.center.lat, lng: result.center.lng }, { lat: DEFAULT_DEMO_CENTER.lat, lng: DEFAULT_DEMO_CENTER.lng });

  for (const store of result.stores.filter((s) => s.hasBoth)) {
    for (const item of [store.pepsi.best, store.milk.best]) {
      assert.ok(item.unitPrice > 0 && item.unitPrice < 0.5, `${item.description} ${item.unitPrice}`);
      assert.notEqual(item.stock, 'out');
    }
    assert.ok(store.distanceMiles <= 10.5);
    // best is the cheapest in-stock option
    for (const other of store.pepsi.others) assert.ok(other.unitPrice >= store.pepsi.best.unitPrice);
  }
  const distances = result.stores.map((s) => s.distanceMiles);
  assert.deepEqual(distances, [...distances].sort((a, b) => a - b));
});

test('demo: is deterministic for a location', async () => {
  const run = () => findPilkStores({ provider: createDemoProvider(), pepsiType: 'diet', milkType: 'oat', location: { lat: 40.7, lng: -74 } });
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(a, b);
});

test('demo: every Pepsi and milk type can be found somewhere', async () => {
  const provider = createDemoProvider();
  for (const pepsi of PEPSI_TYPES) {
    for (const milk of MILK_TYPES) {
      const result = await findPilkStores({ provider, pepsiType: pepsi.id, milkType: milk.id, radiusMiles: 25, maxStores: 50 });
      const pepsiFound = result.stores.some((s) => s.pepsi.best);
      const milkFound = result.stores.some((s) => s.milk.best);
      assert.ok(pepsiFound, `no ${pepsi.id} in demo data`);
      assert.ok(milkFound, `no ${milk.id} in demo data`);
    }
  }
});

test('validates inputs', async () => {
  const provider = createDemoProvider();
  await assert.rejects(findPilkStores({ provider, pepsiType: 'coke', milkType: 'whole' }), /Unknown Pepsi type/);
  await assert.rejects(findPilkStores({ provider, pepsiType: 'pepsi', milkType: 'whole', location: { zip: '123' } }), /5 digits/);
  const needsLocation = { ...provider, requiresLocation: true };
  await assert.rejects(findPilkStores({ provider: needsLocation, pepsiType: 'pepsi', milkType: 'whole' }), /ZIP code or use your current location/);
});

test('uses the geocoded ZIP for distances and the demo center', async () => {
  const geocodeZip = async (zip) => (zip === '10001' ? { lat: 40.75, lng: -73.99, label: 'New York, NY 10001' } : null);
  const result = await findPilkStores({ provider: createDemoProvider(), pepsiType: 'pepsi', milkType: 'whole', location: { zip: '10001' }, geocodeZip });
  assert.equal(result.center.label, 'New York, NY 10001');
  assert.equal(result.stores[0].address.city, 'New York');
  assert.equal(result.stores[0].address.zip, '10001');
});

test('a store whose product search fails is reported, not fatal', async () => {
  const demo = createDemoProvider();
  let calls = 0;
  const flaky = {
    ...demo,
    async searchProducts(storeId, term) {
      if (calls++ === 0) throw new Error('boom');
      return demo.searchProducts(storeId, term);
    },
  };
  const result = await findPilkStores({ provider: flaky, pepsiType: 'pepsi', milkType: 'whole' });
  assert.equal(result.stores.filter((s) => s.error).length, 1);
  assert.ok(result.withBoth >= 1);
});
