/**
 * Typical Pilk price from government average retail prices (U.S. Bureau of
 * Labor Statistics). Shared by the server, the CLI and the browser.
 *
 * BLS tracks soft drinks in general (not Pepsi by name) and plain dairy milk,
 * so blends made with chocolate, lactose-free or plant milk have no typical
 * price.
 */
import { pilkServing } from './pricing.js';

/** BLS Average Price items. `code` is the item part of the series id (APU + area + item). */
export const BENCHMARK_ITEMS = Object.freeze({
  soda: { code: 'FN1101', label: 'Soft drinks', unit: '2 L', unitOz: 67.628 },
  wholeMilk: { code: '709112', label: 'Whole milk', unit: 'gal', unitOz: 128 },
  lowFatMilk: { code: 'FJ1101', label: 'Low-fat & skim milk', unit: 'gal', unitOz: 128 },
});

const MILK_ITEMS = Object.freeze({
  whole: 'wholeMilk',
  'reduced-fat': 'lowFatMilk',
  'low-fat': 'lowFatMilk',
  skim: 'lowFatMilk',
});

/** Which BLS items stand in for a blend's ingredients. `milk` is null when BLS has no match. */
export function benchmarkItemsFor(pepsiId, milkId) {
  return { pepsi: 'soda', milk: MILK_ITEMS[milkId] ?? null };
}

/**
 * Cost of a serving at government average prices.
 * @param {object|null} averages  the /api/averages response
 * @returns null when no averages are loaded, `{ unavailable: true }` when BLS
 *   doesn't track this milk, otherwise pilkServing() plus the `pepsi` and
 *   `milk` price items it used.
 */
export function typicalServing(averages, pepsiId, milkId, ratio, servingOz) {
  if (!averages?.items) return null;
  const keys = benchmarkItemsFor(pepsiId, milkId);
  if (!keys.milk) return { unavailable: true };
  const pepsi = averages.items[keys.pepsi];
  const milk = averages.items[keys.milk];
  if (!pepsi || !milk) return null;
  return { ...pilkServing({ pepsiPerOz: pepsi.perOz, milkPerOz: milk.perOz }, ratio, servingOz), pepsi, milk };
}

/** "US average", "South average" or "West milk · US soft drinks" when the areas differ. */
export function typicalScope(typical) {
  const { pepsi, milk } = typical;
  if (pepsi.area === milk.area) return `${pepsi.areaLabel} average`;
  return `${milk.areaLabel} milk · ${pepsi.areaLabel} soft drinks`;
}
