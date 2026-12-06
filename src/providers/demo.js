/**
 * Demo provider: simulated stores, prices and stock so Pilk works with no API
 * keys and no network. Results are deterministic for a given location.
 */
import { offsetPoint } from '../geo.js';

export const DEFAULT_DEMO_CENTER = Object.freeze({ lat: 39.1031, lng: -84.512, label: 'Cincinnati, OH' });

const STORE_NAMES = [
  'Fizzway Market',
  'Dairy Dell Grocery',
  'Corner Cart',
  'Big Basket Foods',
  'Moo & Co. Market',
  'Bubbles Supermarket',
  'Harvest Lane Grocers',
  'Value Village Foods',
  'Sunrise Mart',
  'Cola Cove Pantry',
  'Pantry Pride',
  'Uptown Provisions',
];
const STREETS = ['Maple Ave', 'Oak St', 'Main St', 'Elm St', 'Market St', 'Park Blvd', 'Lake Rd', 'Hill St', 'River Rd', 'Cedar Ln', 'Washington Ave', 'Church St'];

const SODA_PACKS = [
  { size: '12 ct / 12 fl oz', base: 8.49, spread: 1.6, label: '12 Pack Cans' },
  { size: '2 L', base: 2.79, spread: 0.7, label: 'Bottle' },
  { size: '6 ct / 16.9 fl oz', base: 5.49, spread: 0.9, label: '6 Pack Bottles' },
  { size: '20 fl oz', base: 2.49, spread: 0.3, label: 'Bottle' },
];

const PEPSI_PRODUCTS = [
  { name: 'Pepsi Cola Soda', carry: 0.97 },
  { name: 'Diet Pepsi Cola Soda', carry: 0.9 },
  { name: 'Pepsi Zero Sugar Cola', carry: 0.85 },
  { name: 'Pepsi Wild Cherry Cola', carry: 0.7 },
  { name: 'Pepsi Vanilla Cola', carry: 0.35 },
  { name: 'Pepsi Mango Cola', carry: 0.4 },
  { name: 'Caffeine Free Pepsi Cola', carry: 0.55 },
  { name: 'Pepsi Made with Real Sugar', carry: 0.5, packs: [{ size: '4 ct / 12 fl oz', base: 5.99, spread: 0.8, label: 'Glass Bottles' }] },
  { name: 'Nitro Pepsi Draft Cola', carry: 0.3, packs: [{ size: '4 ct / 13.65 fl oz', base: 6.99, spread: 0.8, label: 'Cans' }] },
];

const MILK_BRANDS = ['Store Brand', 'Clover Hill Dairy', 'Sunny Pastures'];
const DAIRY_PACKS = [
  { size: '1 gal', base: 3.79, spread: 1.1 },
  { size: '1/2 gal', base: 2.49, spread: 0.7 },
];
const MILK_PRODUCTS = [
  { name: 'Whole Milk', carry: 0.98 },
  { name: '2% Reduced Fat Milk', carry: 0.97 },
  { name: '1% Low Fat Milk', carry: 0.85 },
  { name: 'Fat Free Skim Milk', carry: 0.85 },
  { name: 'Chocolate Milk', carry: 0.8, packs: [{ size: '1/2 gal', base: 3.29, spread: 0.8 }] },
  { name: 'Lactose Free Whole Milk', carry: 0.7, packs: [{ size: '1/2 gal', base: 4.29, spread: 0.9 }, { size: '52 fl oz', base: 4.79, spread: 0.6 }] },
  { name: 'Oat Milk Original', carry: 0.75, packs: [{ size: '64 fl oz', base: 4.79, spread: 0.9 }, { size: '32 fl oz', base: 3.49, spread: 0.5 }] },
  { name: 'Unsweetened Almond Milk', carry: 0.75, packs: [{ size: '1/2 gal', base: 3.49, spread: 0.7 }] },
  { name: 'Soy Milk Original', carry: 0.6, packs: [{ size: '1/2 gal', base: 3.79, spread: 0.6 }] },
];

export function createDemoProvider() {
  const storeCache = new Map();

  function inventoryFor(storeId) {
    const rand = seeded(storeId);
    const priceLevel = 0.9 + rand() * 0.25; // some stores are pricier than others
    const items = [];
    const add = (brand, name, pack, carry, idx) => {
      if (rand() > carry) return;
      let price = (pack.base + (rand() - 0.5) * pack.spread) * priceLevel;
      price = Math.max(0.99, Math.round(price * 100) / 100 - 0.01);
      const onSale = rand() < 0.15;
      const regularPrice = price;
      if (onSale) price = Math.round(price * 0.8 * 100) / 100;
      const r = rand();
      const stock = r < 0.12 ? 'out' : r < 0.32 ? 'low' : 'high';
      items.push({
        id: `${storeId}-${idx}`,
        brand,
        description: pack.label ? `${name} ${pack.label}` : name,
        size: pack.size,
        price,
        regularPrice,
        onSale,
        stock,
      });
    };
    let idx = 0;
    for (const product of PEPSI_PRODUCTS) {
      for (const pack of product.packs ?? SODA_PACKS) add('Pepsi', product.name, pack, product.carry, idx++);
    }
    for (const product of MILK_PRODUCTS) {
      const brand = MILK_BRANDS[Math.floor(rand() * MILK_BRANDS.length)];
      for (const pack of product.packs ?? DAIRY_PACKS) add(brand, product.name, pack, product.carry, idx++);
    }
    return items;
  }

  return {
    id: 'demo',
    label: 'Demo data',
    isDemo: true,
    requiresLocation: false,
    defaultCenter: DEFAULT_DEMO_CENTER,
    notice: 'Demo mode: stores, prices and stock are simulated.',

    async findStores({ lat, lng, label, radiusMiles = 10, limit = 10 }) {
      const center = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, label } : DEFAULT_DEMO_CENTER;
      const cityState = (center.label ?? DEFAULT_DEMO_CENTER.label).replace(/\s+\d{5}$/, '');
      const [city, state = ''] = cityState.split(',').map((s) => s.trim());
      const zip = center.label?.match(/\d{5}$/)?.[0] ?? '';
      const key = `${center.lat.toFixed(2)},${center.lng.toFixed(2)}`;
      const rand = seeded(key);
      const count = Math.min(limit, 7 + Math.floor(rand() * 5));
      const names = [...STORE_NAMES].sort(() => rand() - 0.5);
      const stores = [];
      for (let i = 0; i < count; i++) {
        const miles = Math.max(0.3, rand() * radiusMiles);
        const point = offsetPoint(center, miles, rand() * 360);
        const store = {
          id: `demo-${key}-${i}`,
          name: names[i % names.length],
          chain: 'Demo',
          address: {
            line1: `${100 + Math.floor(rand() * 9800)} ${STREETS[Math.floor(rand() * STREETS.length)]}`,
            city,
            state,
            zip,
          },
          lat: point.lat,
          lng: point.lng,
          phone: '',
        };
        storeCache.set(store.id, store);
        stores.push(store);
      }
      return stores;
    },

    async searchProducts(storeId, term) {
      const tokens = term.toLowerCase().split(/\s+/).filter(Boolean);
      return inventoryFor(storeId).filter((item) => {
        const text = `${item.brand} ${item.description}`.toLowerCase();
        return tokens.every((t) => text.includes(t));
      });
    },
  };
}

function seeded(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
