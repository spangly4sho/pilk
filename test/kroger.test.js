import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKrogerProvider } from '../src/providers/kroger.js';
import { findPilkStores } from '../src/stores.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

const LOCATIONS = {
  data: [
    {
      locationId: '01400943',
      chain: 'KROGER',
      name: 'Kroger - Over-the-Rhine',
      address: { addressLine1: '1420 Vine St', city: 'Cincinnati', state: 'OH', zipCode: '45202' },
      geolocation: { latitude: 39.1103, longitude: -84.5153 },
      phone: '5135550100',
    },
  ],
};

const PRODUCTS = {
  pepsi: {
    data: [
      {
        productId: '0001200000129',
        brand: 'Pepsi',
        description: 'Pepsi Cola Soda 12 Cans',
        items: [{ itemId: '1', size: '12 ct / 12 fl oz', price: { regular: 8.99, promo: 6.99 }, inventory: { stockLevel: 'LOW' }, fulfillment: { inStore: true } }],
      },
      {
        productId: '0001200080994',
        brand: 'Pepsi',
        description: 'Pepsi Cola Soda',
        items: [{ itemId: '2', size: '2 L', price: { regular: 2.5, promo: 0 }, inventory: { stockLevel: 'TEMPORARILY_OUT_OF_STOCK' } }],
      },
      {
        productId: '0001200000230',
        brand: 'Pepsi',
        description: 'Diet Pepsi Cola Soda',
        items: [{ itemId: '3', size: '12 ct / 12 fl oz', price: { regular: 6.0, promo: 0 }, inventory: { stockLevel: 'HIGH' } }],
      },
      { productId: 'no-price', brand: 'Pepsi', description: 'Pepsi Cola', items: [{ size: '20 fl oz', price: {} }] },
    ],
  },
  'whole milk': {
    data: [
      {
        productId: '0001111041700',
        brand: 'Kroger',
        description: 'Kroger® Vitamin D Whole Milk',
        items: [{ itemId: '4', size: '1 gal', price: { regular: 3.49, promo: 0 }, inventory: { stockLevel: 'HIGH' } }],
      },
      {
        productId: 'yogurt',
        brand: 'Kroger',
        description: 'Whole Milk Plain Yogurt',
        items: [{ size: '32 oz', price: { regular: 1.0 } }],
      },
    ],
  },
};

function mockKroger() {
  const calls = [];
  let tokens = 0;
  const fetchImpl = async (url, options = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), headers: options.headers });
    if (u.pathname.endsWith('/connect/oauth2/token')) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, `Basic ${btoa('id:secret')}`);
      assert.match(options.body, /grant_type=client_credentials/);
      tokens++;
      return json({ access_token: `tok${tokens}`, expires_in: 1800, token_type: 'bearer' });
    }
    if (u.pathname.endsWith('/locations')) return json(LOCATIONS);
    if (u.pathname.endsWith('/products')) return json(PRODUCTS[u.searchParams.get('filter.term')] ?? { data: [] });
    return json({}, 404);
  };
  return { fetchImpl, calls, tokenCount: () => tokens };
}

test('kroger: finds stores, prices and stock', async () => {
  const mock = mockKroger();
  const provider = createKrogerProvider({ clientId: 'id', clientSecret: 'secret', fetchImpl: mock.fetchImpl });
  const result = await findPilkStores({ provider, pepsiType: 'pepsi', milkType: 'whole', location: { zip: '45202' } });

  assert.equal(result.withBoth, 1);
  const store = result.stores[0];
  assert.equal(store.name, 'Kroger - Over-the-Rhine');
  assert.equal(store.address.city, 'Cincinnati');
  // 2 L is out of stock and Diet Pepsi is a different type, so the 12-pack on promo wins.
  assert.equal(store.pepsi.best.price, 6.99);
  assert.equal(store.pepsi.best.onSale, true);
  assert.equal(store.pepsi.best.stock, 'low');
  assert.equal(store.pepsi.outOfStock, 1);
  assert.equal(store.milk.best.description, 'Kroger® Vitamin D Whole Milk');
  assert.equal(store.milk.best.totalOz, 128);

  const locationCall = mock.calls.find((c) => c.path.endsWith('/locations'));
  assert.equal(locationCall.params['filter.zipCode.near'], '45202');
  const productCall = mock.calls.find((c) => c.path.endsWith('/products'));
  assert.equal(productCall.params['filter.locationId'], '01400943');
  assert.equal(productCall.headers.Authorization, 'Bearer tok1');
});

test('kroger: reuses the token and caches responses', async () => {
  const mock = mockKroger();
  const provider = createKrogerProvider({ clientId: 'id', clientSecret: 'secret', fetchImpl: mock.fetchImpl });
  await provider.searchProducts('01400943', 'pepsi');
  await provider.searchProducts('01400943', 'pepsi');
  await provider.searchProducts('01400943', 'whole milk');
  assert.equal(mock.tokenCount(), 1);
  assert.equal(mock.calls.filter((c) => c.path.endsWith('/products')).length, 2);
});

test('kroger: uses lat/long when there is no ZIP', async () => {
  const mock = mockKroger();
  const provider = createKrogerProvider({ clientId: 'id', clientSecret: 'secret', fetchImpl: mock.fetchImpl });
  await provider.findStores({ lat: 39.1, lng: -84.5, radiusMiles: 250, limit: 5 });
  const call = mock.calls.find((c) => c.path.endsWith('/locations'));
  assert.equal(call.params['filter.latLong.near'], '39.1,-84.5');
  assert.equal(call.params['filter.radiusInMiles'], '100');
});

test('kroger: refreshes an expired token once on 401', async () => {
  let productCalls = 0;
  let tokens = 0;
  const fetchImpl = async (url) => {
    if (url.includes('/token')) return json({ access_token: `tok${++tokens}`, expires_in: 1800 });
    productCalls++;
    return productCalls === 1 ? json({ error: 'expired' }, 401) : json({ data: [] });
  };
  const provider = createKrogerProvider({ clientId: 'id', clientSecret: 'secret', fetchImpl });
  assert.deepEqual(await provider.searchProducts('1', 'pepsi'), []);
  assert.equal(tokens, 2);
});

test('kroger: bad credentials give a helpful error', async () => {
  const fetchImpl = async () => json({ error: 'invalid_client' }, 401);
  const provider = createKrogerProvider({ clientId: 'id', clientSecret: 'nope', fetchImpl });
  await assert.rejects(provider.findStores({ zip: '45202' }), /client ID and secret/);
});
