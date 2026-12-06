/**
 * Pilk price math. Shared by the server, the CLI and the browser.
 *
 * Prices are worked out per fluid ounce: each store's cheapest in-stock Pepsi
 * and milk give a unit price, and a serving of Pilk costs
 *   servingOz * (pepsiShare * pepsiPerOz + milkShare * milkPerOz)
 */

export const DEFAULT_RATIO = Object.freeze({ pepsi: 3, milk: 1 });
export const RATIO_PRESETS = Object.freeze(['1:1', '2:1', '3:1', '4:1', '1:2']);

/** Parse "3:1", "3/1", "3 to 1" or "75:25" into { pepsi, milk } parts. Returns null when invalid. */
export function parseRatio(input) {
  if (input && typeof input === 'object') {
    const pepsi = Number(input.pepsi);
    const milk = Number(input.milk);
    return validParts(pepsi, milk) ? { pepsi, milk } : null;
  }
  const match = String(input ?? '')
    .trim()
    .match(/^(\d*\.?\d+)\s*(?::|\/|to|-)\s*(\d*\.?\d+)$/i);
  if (!match) return null;
  const pepsi = Number(match[1]);
  const milk = Number(match[2]);
  return validParts(pepsi, milk) ? { pepsi, milk } : null;
}

function validParts(pepsi, milk) {
  return Number.isFinite(pepsi) && Number.isFinite(milk) && pepsi >= 0 && milk >= 0 && pepsi <= 1000 && milk <= 1000 && pepsi + milk > 0;
}

export function formatRatio({ pepsi, milk }) {
  const fmt = (n) => String(Math.round(n * 100) / 100);
  return `${fmt(pepsi)}:${fmt(milk)}`;
}

/** Reduce whole-number parts by their GCD: 75:25 -> 3:1. */
export function simplifyRatio({ pepsi, milk }) {
  if (!Number.isInteger(pepsi) || !Number.isInteger(milk)) return { pepsi, milk };
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(pepsi, milk) || 1;
  return { pepsi: pepsi / d, milk: milk / d };
}

export function ratioShares(ratio) {
  const total = ratio.pepsi + ratio.milk;
  return { pepsi: ratio.pepsi / total, milk: ratio.milk / total };
}

/** Cost of one serving of Pilk given per-fl-oz prices. */
export function pilkServing({ pepsiPerOz, milkPerOz }, ratio, servingOz) {
  const shares = ratioShares(ratio);
  const pepsiOz = servingOz * shares.pepsi;
  const milkOz = servingOz * shares.milk;
  const pepsiCost = pepsiOz * pepsiPerOz;
  const milkCost = milkOz * milkPerOz;
  const total = pepsiCost + milkCost;
  return { pepsiOz, milkOz, pepsiCost, milkCost, total, perOz: total / servingOz };
}

/**
 * Average Pilk price across stores that stock both ingredients.
 * `stores` is the list returned by /api/stores (each has pepsi.best / milk.best).
 */
export function priceSummary(stores, ratio, servingOz) {
  const priced = stores
    .filter((s) => s.hasBoth)
    .map((store) => ({
      store,
      ...pilkServing({ pepsiPerOz: store.pepsi.best.unitPrice, milkPerOz: store.milk.best.unitPrice }, ratio, servingOz),
    }));
  if (priced.length === 0) return null;

  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const sorted = [...priced].sort((a, b) => a.total - b.total);
  const average = mean(priced.map((p) => p.total));
  return {
    count: priced.length,
    average,
    perOz: average / servingOz,
    low: sorted[0].total,
    high: sorted[sorted.length - 1].total,
    cheapest: sorted[0].store,
    pepsiCost: mean(priced.map((p) => p.pepsiCost)),
    milkCost: mean(priced.map((p) => p.milkCost)),
    pepsiOz: priced[0].pepsiOz,
    milkOz: priced[0].milkOz,
    byStore: Object.fromEntries(priced.map((p) => [p.store.id, p.total])),
  };
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatUsd(amount) {
  return Number.isFinite(amount) ? usd.format(amount) : '—';
}

/** 0.0554 -> "5.5¢/fl oz" */
export function formatPerOz(amount) {
  return Number.isFinite(amount) ? `${(amount * 100).toFixed(1)}¢/fl oz` : '—';
}

export function formatOz(oz) {
  return `${Math.round(oz * 10) / 10} fl oz`;
}
