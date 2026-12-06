/**
 * Kroger public API provider: real store locations, shelf prices and in-store
 * stock levels for Kroger-family stores (Kroger, Ralphs, Fred Meyer, King
 * Soopers, Fry's, Smith's, QFC, Harris Teeter, Dillons, Mariano's, ...).
 *
 * Needs a free developer app from https://developer.kroger.com with the
 * "Product" API (scope product.compact) enabled.
 */

const DEFAULT_BASE_URL = 'https://api.kroger.com/v1';
const CACHE_MS = 10 * 60 * 1000;

export class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

export function createKrogerProvider({ clientId, clientSecret, fetchImpl = globalThis.fetch, baseUrl = DEFAULT_BASE_URL, now = Date.now }) {
  if (!clientId || !clientSecret) throw new Error('Kroger provider needs a client ID and client secret');

  let token = null;
  let tokenRequest = null;
  const cache = new Map();

  async function fetchToken() {
    let res;
    try {
      res = await fetchImpl(`${baseUrl}/connect/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials&scope=product.compact',
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new ProviderError(`Could not reach Kroger to sign in: ${err.message}`);
    }
    if (res.status === 401) {
      throw new ProviderError("Kroger didn't recognise this client ID and secret. Check them on developer.kroger.com.", 401);
    }
    if (res.status === 400) {
      throw new ProviderError('Kroger refused the sign-in (HTTP 400). Check the client ID and secret, and that your Kroger app includes the Products API.', 401);
    }
    if (!res.ok) throw new ProviderError(`Kroger sign-in failed (HTTP ${res.status}). Try again later.`);
    const data = await res.json();
    token = { value: data.access_token, expiresAt: now() + (Number(data.expires_in) || 1800) * 1000 };
    return token.value;
  }

  async function getToken(force) {
    if (!force && token && token.expiresAt - 60_000 > now()) return token.value;
    tokenRequest ??= fetchToken().finally(() => {
      tokenRequest = null;
    });
    return tokenRequest;
  }

  async function get(pathAndQuery) {
    const hit = cache.get(pathAndQuery);
    if (hit && hit.expiresAt > now()) return hit.data;

    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await getToken(attempt > 0);
      let res;
      try {
        res = await fetchImpl(`${baseUrl}${pathAndQuery}`, {
          headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });
      } catch (err) {
        throw new ProviderError(`Could not reach the Kroger API: ${err.message}`);
      }
      if (res.status === 401 && attempt === 0) continue; // token expired early: refresh once
      if (res.status === 429) throw new ProviderError('Kroger API rate limit reached. Try again later.', 429);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new ProviderError(`Kroger API error (HTTP ${res.status}): ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      cache.set(pathAndQuery, { data, expiresAt: now() + CACHE_MS });
      return data;
    }
    throw new ProviderError('Kroger API rejected the access token.', 401);
  }

  return {
    id: 'kroger',
    label: 'Kroger API (live)',
    isDemo: false,
    requiresLocation: true,
    notice: 'Live prices and in-store stock from Kroger-family stores.',

    /** Sign in once to prove the credentials work. Throws ProviderError (status 401 = rejected). */
    async checkCredentials() {
      await getToken(true);
    },

    async findStores({ zip, lat, lng, radiusMiles = 10, limit = 10 }) {
      const params = new URLSearchParams();
      if (zip) params.set('filter.zipCode.near', zip);
      else params.set('filter.latLong.near', `${lat},${lng}`);
      params.set('filter.radiusInMiles', String(Math.min(100, Math.max(1, Math.round(radiusMiles)))));
      params.set('filter.limit', String(Math.min(200, Math.max(1, limit))));
      const { data = [] } = await get(`/locations?${params}`);
      return data.map((loc) => ({
        id: String(loc.locationId),
        name: loc.name || loc.chain || 'Kroger store',
        chain: loc.chain ?? '',
        address: {
          line1: loc.address?.addressLine1 ?? '',
          city: loc.address?.city ?? '',
          state: loc.address?.state ?? '',
          zip: loc.address?.zipCode ?? '',
        },
        lat: Number(loc.geolocation?.latitude),
        lng: Number(loc.geolocation?.longitude),
        phone: loc.phone ?? '',
      }));
    },

    async searchProducts(storeId, term) {
      const params = new URLSearchParams({ 'filter.term': term, 'filter.locationId': storeId, 'filter.limit': '50' });
      const { data = [] } = await get(`/products?${params}`);
      const products = [];
      for (const product of data) {
        for (const item of product.items ?? []) {
          const regular = Number(item.price?.regular) || 0;
          const promo = Number(item.price?.promo) || 0;
          const price = promo > 0 && (!regular || promo < regular) ? promo : regular;
          if (!(price > 0)) continue; // not sold at this store
          products.push({
            id: `${product.productId}:${item.itemId ?? ''}`,
            brand: product.brand ?? '',
            description: product.description ?? '',
            size: item.size ?? '',
            price,
            regularPrice: regular || price,
            onSale: regular > 0 && price < regular,
            stock: stockLevel(item),
          });
        }
      }
      return products;
    },
  };
}

function stockLevel(item) {
  switch (item.inventory?.stockLevel) {
    case 'HIGH':
      return 'high';
    case 'LOW':
      return 'low';
    case 'TEMPORARILY_OUT_OF_STOCK':
      return 'out';
    default:
      return item.fulfillment?.inStore === false ? 'out' : 'unknown';
  }
}
