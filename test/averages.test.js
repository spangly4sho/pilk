import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ALL_SERIES, averagesFor, createAverages, parseBlsResponse, regionForState } from '../src/averages.js';
import SNAPSHOT from '../src/data/bls-snapshot.js';
import { typicalScope, typicalServing } from '../src/shared/benchmark.js';

const row = (year, month, value) => ({ year: String(year), period: `M${String(month).padStart(2, '0')}`, value: String(value) });

/** A BLS API response body. `series` maps series id -> rows (newest first, like BLS). */
function blsBody(series) {
  return {
    status: 'REQUEST_SUCCEEDED',
    message: [],
    Results: { series: Object.entries(series).map(([seriesID, data]) => ({ seriesID, data })) },
  };
}

const US_ONLY = {
  APU0000FN1101: [row(2026, 10, 2.272), row(2026, 9, 2.273)],
  APU0000709112: [row(2026, 10, 4.101)],
  APU0000FJ1101: [row(2026, 10, 3.589)],
};

const usOnlyPoints = () => parseBlsResponse(blsBody(US_ONLY));

function fakeFetch(bodies) {
  const calls = [];
  const queue = [...bodies];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return { ok: true, status: 200, json: async () => next };
  };
  return { fetchImpl, calls };
}

test('parseBlsResponse keeps the latest published month and skips gaps', () => {
  const latest = parseBlsResponse(
    blsBody({
      APU0000709112: [row(2025, 10, '-'), row(2026, 2, 4.2), row(2025, 12, 4.0)],
      APU0100709112: [row(2025, 10, '-')],
    }),
  );
  assert.deepEqual(latest.APU0000709112, { value: 4.2, year: 2026, month: 2 });
  assert.equal(latest.APU0100709112, undefined);
});

test('parseBlsResponse reports BLS errors such as the daily limit', () => {
  assert.throws(
    () => parseBlsResponse({ status: 'REQUEST_NOT_PROCESSED', message: ['Daily threshold for total number of requests allocated is exceeded.'] }),
    /Daily threshold/,
  );
});

test('regionForState maps states to Census regions', () => {
  assert.equal(regionForState('OH'), 'midwest');
  assert.equal(regionForState('ny'), 'northeast');
  assert.equal(regionForState('TX'), 'south');
  assert.equal(regionForState('CA'), 'west');
  assert.equal(regionForState('PR'), 'us');
  assert.equal(regionForState(undefined), 'us');
});

test('averagesFor uses recent regional figures and falls back to the US average', () => {
  const series = {
    APU0000FN1101: { value: 2.272, year: 2026, month: 10 },
    APU0000709112: { value: 4.101, year: 2026, month: 10 },
    APU0000FJ1101: { value: 3.589, year: 2026, month: 10 },
    APU0400709112: { value: 4.546, year: 2026, month: 10 }, // current: used
    APU0400FN1101: { value: 2.1, year: 2025, month: 9 }, // a year old: skipped
  };
  const west = averagesFor(series, 'west');
  assert.deepEqual(west.region, { id: 'west', label: 'West' });
  assert.equal(west.items.wholeMilk.area, 'west');
  assert.equal(west.items.wholeMilk.price, 4.546);
  assert.equal(west.items.wholeMilk.perOz, 4.546 / 128);
  assert.equal(west.items.wholeMilk.periodLabel, 'Oct 2026');
  assert.equal(west.items.soda.area, 'us');
  assert.equal(west.items.soda.perOz, 2.272 / 67.628);
  assert.equal(west.items.lowFatMilk.seriesId, 'APU0000FJ1101');

  assert.equal(averagesFor(series, 'atlantis').region.id, 'us');
});

test('the bundled snapshot has every US average', () => {
  const { items } = averagesFor(SNAPSHOT.series, 'us');
  assert.deepEqual(Object.keys(items).sort(), ['lowFatMilk', 'soda', 'wholeMilk']);
  for (const item of Object.values(items)) assert.ok(item.price > 0);
  assert.ok(!Number.isNaN(Date.parse(SNAPSHOT.fetchedAt)));
});

test('typicalServing prices a blend at government averages', () => {
  const averages = { items: averagesFor(usOnlyPoints(), 'us').items };
  const base = typicalServing(averages, 'pepsi', 'whole', { pepsi: 3, milk: 1 }, 12);
  assert.ok(Math.abs(base.total - (9 * (2.272 / 67.628) + 3 * (4.101 / 128))) < 1e-9);
  assert.equal(base.pepsi.key, 'soda');
  assert.equal(base.milk.key, 'wholeMilk');
  assert.equal(typicalScope(base), 'US average');

  assert.equal(typicalServing(averages, 'diet', 'skim', { pepsi: 1, milk: 1 }, 12).milk.key, 'lowFatMilk');
  assert.deepEqual(typicalServing(averages, 'pepsi', 'oat', { pepsi: 1, milk: 1 }, 12), { unavailable: true });
  assert.equal(typicalServing(null, 'pepsi', 'whole', { pepsi: 1, milk: 1 }, 12), null);

  const mixed = { ...base, milk: { ...base.milk, area: 'west', areaLabel: 'West' } };
  assert.equal(typicalScope(mixed), 'West milk · US soft drinks');
});

test('createAverages fetches once, caches to disk, and reuses the copy', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pilk-bls-'));
  try {
    const cacheFile = path.join(dir, 'bls-averages.json');
    let clock = Date.parse('2026-12-05T12:00:00Z');
    const now = () => clock;
    const { fetchImpl, calls } = fakeFetch([blsBody(US_ONLY)]);
    const averages = createAverages({ fetchImpl, cacheFile, now, snapshot: null });

    const first = await averages.get('midwest');
    assert.equal(first.items.wholeMilk.price, 4.101);
    assert.equal(first.items.wholeMilk.area, 'us');
    assert.equal(first.source.name, 'U.S. Bureau of Labor Statistics');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.seriesid, [...ALL_SERIES]);
    assert.equal(calls[0].body.startyear, '2025');
    assert.ok(calls[0].body.seriesid.length <= 25, 'keyless BLS requests allow 25 series');

    clock += 60 * 60 * 1000;
    await averages.get('us');
    assert.equal(calls.length, 1, 'fresh data is not fetched again');

    const saved = JSON.parse(await readFile(cacheFile, 'utf8'));
    assert.equal(saved.series.APU0000709112.value, 4.101);

    const offline = fakeFetch([new Error('offline')]);
    const second = createAverages({ fetchImpl: offline.fetchImpl, cacheFile, now, snapshot: null });
    assert.equal((await second.get('us')).items.soda.price, 2.272);
    assert.equal(offline.calls.length, 0, 'a same-day copy on disk is used without fetching');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('createAverages falls back to the snapshot and backs off after a failure', async () => {
  let clock = Date.parse('2026-12-05T12:00:00Z');
  const now = () => clock;
  const snapshot = { fetchedAt: '2026-11-01T00:00:00.000Z', series: usOnlyPoints() };
  const { fetchImpl, calls } = fakeFetch([new Error('offline'), blsBody({ ...US_ONLY, APU0000709112: [row(2026, 11, 4.0)] })]);
  const averages = createAverages({ fetchImpl, now, snapshot, retryAfterMs: 10 * 60 * 1000 });

  assert.equal((await averages.get('us')).items.wholeMilk.price, 4.101, 'snapshot used while offline');
  await averages.get('us');
  assert.equal(calls.length, 1, 'no retry inside the back-off window');

  clock += 11 * 60 * 1000;
  assert.equal((await averages.get('us')).items.wholeMilk.price, 4.0, 'retried and refreshed');
  assert.equal(calls.length, 2);
});

test('createAverages returns null when nothing has ever loaded', async () => {
  const { fetchImpl } = fakeFetch([new Error('offline')]);
  assert.equal(await createAverages({ fetchImpl, snapshot: null }).get('us'), null);
});
