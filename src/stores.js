/**
 * Find nearby stores and work out, for each one, the cheapest in-stock Pepsi
 * and milk of the chosen types.
 */
import { getMilkType, getPepsiType, matchesType } from './shared/catalog.js';
import { haversineMiles } from './geo.js';
import { parseSize } from './units.js';

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
    this.status = 400;
  }
}

/**
 * @param {object} options
 * @param {object} options.provider            data provider (demo or kroger)
 * @param {string} options.pepsiType           catalog id
 * @param {string} options.milkType            catalog id
 * @param {{zip?: string, lat?: number|null, lng?: number|null}} options.location
 * @param {number} [options.radiusMiles]
 * @param {number} [options.maxStores]
 * @param {(zip: string) => Promise<{lat:number,lng:number,label:string}|null>} [options.geocodeZip]
 */
export async function findPilkStores({ provider, pepsiType, milkType, location = {}, radiusMiles = 10, maxStores = 10, geocodeZip }) {
  const pepsi = getPepsiType(pepsiType);
  const milk = getMilkType(milkType);
  if (!pepsi) throw new InputError(`Unknown Pepsi type "${pepsiType}"`);
  if (!milk) throw new InputError(`Unknown milk type "${milkType}"`);

  const zip = location.zip?.trim() || '';
  const precise = Number.isFinite(location.lat) && Number.isFinite(location.lng);
  if (zip && !/^\d{5}$/.test(zip)) throw new InputError('ZIP code must be 5 digits.');
  if (!zip && !precise && provider.requiresLocation) {
    throw new InputError('Enter a ZIP code or use your current location to find stores.');
  }

  let center = null;
  if (precise) center = { lat: location.lat, lng: location.lng, label: 'Your location' };
  else if (zip && geocodeZip) center = await geocodeZip(zip);
  if (!center && !zip && provider.defaultCenter) center = { ...provider.defaultCenter };

  const stores = await provider.findStores({
    zip: precise ? '' : zip,
    lat: center?.lat,
    lng: center?.lng,
    label: center?.label,
    radiusMiles,
    limit: maxStores,
  });

  const checked = await mapLimit(stores, 4, async (store) => {
    const base = {
      ...store,
      distanceMiles: center && Number.isFinite(store.lat) ? round(haversineMiles(center, store), 1) : null,
    };
    try {
      const [pepsiStock, milkStock] = await Promise.all([
        shelfFor(provider, store.id, pepsi),
        shelfFor(provider, store.id, milk),
      ]);
      return { ...base, pepsi: pepsiStock, milk: milkStock, hasBoth: Boolean(pepsiStock.best && milkStock.best) };
    } catch (err) {
      return { ...base, pepsi: emptyShelf(), milk: emptyShelf(), hasBoth: false, error: err.message };
    }
  });

  if (checked.length > 0 && checked.every((s) => s.error)) {
    const err = new Error(checked[0].error);
    err.status = 502;
    throw err;
  }

  checked.sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity));
  const mapCenter = center ?? averagePoint(checked);

  return {
    provider: { id: provider.id, label: provider.label, isDemo: provider.isDemo },
    notice: provider.notice,
    pepsiType: pepsi.id,
    milkType: milk.id,
    center: mapCenter,
    checked: checked.length,
    withBoth: checked.filter((s) => s.hasBoth).length,
    stores: checked,
  };
}

async function shelfFor(provider, storeId, type) {
  const lists = await Promise.all(type.search.map((term) => provider.searchProducts(storeId, term)));
  const seen = new Set();
  const matched = [];
  for (const product of lists.flat()) {
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    if (!matchesType(type, product)) continue;
    const totalOz = parseSize(product.size) ?? parseSize(product.description);
    if (!totalOz || !(product.price > 0)) continue;
    matched.push({ ...product, totalOz, unitPrice: product.price / totalOz });
  }
  const available = matched.filter((p) => p.stock !== 'out').sort((a, b) => a.unitPrice - b.unitPrice);
  return {
    best: available[0] ?? null,
    others: available.slice(1, 4),
    outOfStock: matched.length - available.length,
  };
}

function emptyShelf() {
  return { best: null, others: [], outOfStock: 0 };
}

function averagePoint(stores) {
  const pts = stores.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (pts.length === 0) return null;
  return {
    lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length,
    lng: pts.reduce((a, s) => a + s.lng, 0) / pts.length,
    label: 'Stores near you',
  };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function round(n, digits) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
