import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatPerOz, formatRatio, formatUsd, parseRatio, pilkServing, priceSummary, simplifyRatio } from '../src/shared/pricing.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('parseRatio accepts common formats', () => {
  assert.deepEqual(parseRatio('3:1'), { pepsi: 3, milk: 1 });
  assert.deepEqual(parseRatio('3/1'), { pepsi: 3, milk: 1 });
  assert.deepEqual(parseRatio('2 to 1'), { pepsi: 2, milk: 1 });
  assert.deepEqual(parseRatio('1.5:1'), { pepsi: 1.5, milk: 1 });
  assert.deepEqual(parseRatio({ pepsi: 1, milk: 0 }), { pepsi: 1, milk: 0 });
  assert.equal(parseRatio('0:0'), null);
  assert.equal(parseRatio('-1:2'), null);
  assert.equal(parseRatio('lots'), null);
  assert.equal(parseRatio({ pepsi: 'a', milk: 1 }), null);
});

test('ratio helpers', () => {
  assert.equal(formatRatio({ pepsi: 3, milk: 1 }), '3:1');
  assert.deepEqual(simplifyRatio({ pepsi: 75, milk: 25 }), { pepsi: 3, milk: 1 });
  assert.deepEqual(simplifyRatio({ pepsi: 100, milk: 0 }), { pepsi: 1, milk: 0 });
});

test('a serving splits by ratio', () => {
  // Pepsi 12-pack $7.20 -> 5c/oz, gallon of milk $3.84 -> 3c/oz
  const s = pilkServing({ pepsiPerOz: 0.05, milkPerOz: 0.03 }, { pepsi: 3, milk: 1 }, 12);
  close(s.pepsiOz, 9);
  close(s.milkOz, 3);
  close(s.pepsiCost, 0.45);
  close(s.milkCost, 0.09);
  close(s.total, 0.54);
  close(s.perOz, 0.045);
});

test('priceSummary averages stores that have both ingredients', () => {
  const store = (id, pepsiPerOz, milkPerOz) => ({
    id,
    name: id,
    hasBoth: pepsiPerOz != null && milkPerOz != null,
    pepsi: { best: pepsiPerOz == null ? null : { unitPrice: pepsiPerOz } },
    milk: { best: milkPerOz == null ? null : { unitPrice: milkPerOz } },
  });
  const stores = [store('a', 0.05, 0.03), store('b', 0.07, 0.05), store('c', 0.04, null)];
  const summary = priceSummary(stores, { pepsi: 1, milk: 1 }, 10);
  assert.equal(summary.count, 2);
  close(summary.low, 0.4); // 5*0.05 + 5*0.03
  close(summary.high, 0.6); // 5*0.07 + 5*0.05
  close(summary.average, 0.5);
  assert.equal(summary.cheapest.id, 'a');
  close(summary.byStore.b, 0.6);
  assert.equal(summary.byStore.c, undefined);
  assert.equal(priceSummary([store('c', 0.04, null)], { pepsi: 1, milk: 1 }, 10), null);
});

test('formatting', () => {
  assert.equal(formatUsd(0.5), '$0.50');
  assert.equal(formatUsd(NaN), '—');
  assert.equal(formatPerOz(0.0554), '5.5¢/fl oz');
});
