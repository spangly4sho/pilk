/**
 * Government average retail prices for soft drinks and milk, from the U.S.
 * Bureau of Labor Statistics (BLS) Average Price Data.
 *
 * The public BLS API is free and needs no key (25 requests a day without
 * one). The figures change once a month, so Pilk fetches at most once a day,
 * keeps a copy next to its settings, and falls back to a bundled snapshot
 * when it's offline on the first run.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BENCHMARK_ITEMS } from './shared/benchmark.js';
import SNAPSHOT from './data/bls-snapshot.js';

export const BLS_API_URL = 'https://api.bls.gov/publicAPI/v1/timeseries/data/';
export const BLS_SOURCE = Object.freeze({
  name: 'U.S. Bureau of Labor Statistics',
  url: 'https://www.bls.gov/cpi/factsheets/average-prices.htm',
});

/** BLS publishes US-wide averages plus the four Census regions. */
export const AREAS = Object.freeze({
  us: { code: '0000', label: 'US' },
  northeast: { code: '0100', label: 'Northeast' },
  midwest: { code: '0200', label: 'Midwest' },
  south: { code: '0300', label: 'South' },
  west: { code: '0400', label: 'West' },
});

const REGION_STATES = {
  northeast: 'CT ME MA NH RI VT NJ NY PA',
  midwest: 'IL IN MI OH WI IA KS MN MO NE ND SD',
  south: 'DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX',
  west: 'AZ CO ID MT NV NM UT WY AK CA HI OR WA',
};
const STATE_REGION = new Map(Object.entries(REGION_STATES).flatMap(([region, states]) => states.split(' ').map((st) => [st, region])));

/** Census region id for a two-letter state, or "us" when unknown. */
export function regionForState(state) {
  return STATE_REGION.get(String(state ?? '').toUpperCase()) ?? 'us';
}

export const seriesId = (area, item) => `APU${AREAS[area].code}${BENCHMARK_ITEMS[item].code}`;
export const ALL_SERIES = Object.freeze(Object.keys(AREAS).flatMap((area) => Object.keys(BENCHMARK_ITEMS).map((item) => seriesId(area, item))));

/** A regional figure older than this (behind the US one) is skipped in favour of the US average. */
const MAX_REGIONAL_LAG_MONTHS = 3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = 60 * 60 * 1000;
const monthIndex = ({ year, month }) => year * 12 + month;

/** Latest published monthly value for each series in a BLS API response. */
export function parseBlsResponse(json) {
  if (json?.status !== 'REQUEST_SUCCEEDED') {
    const message = [].concat(json?.message ?? []).join(' ') || 'unexpected response';
    throw new Error(`BLS: ${message}`);
  }
  const latest = {};
  for (const series of json.Results?.series ?? []) {
    for (const row of series.data ?? []) {
      const month = Number(/^M(\d\d)$/.exec(row.period)?.[1]);
      const value = Number(row.value); // "-" marks a month BLS didn't publish
      if (!(month >= 1 && month <= 12) || !(value > 0)) continue;
      const point = { value, year: Number(row.year), month };
      const prev = latest[series.seriesID];
      if (!prev || monthIndex(point) > monthIndex(prev)) latest[series.seriesID] = point;
    }
  }
  return latest;
}

/** Fetch the latest value of every series Pilk uses. */
export async function fetchBlsSeries({ fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 10_000 } = {}) {
  const year = new Date(now()).getUTCFullYear();
  const res = await fetchImpl(BLS_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seriesid: ALL_SERIES, startyear: String(year - 1), endyear: String(year) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`BLS returned HTTP ${res.status}`);
  const series = parseBlsResponse(await res.json());
  if (!Object.keys(BENCHMARK_ITEMS).every((item) => series[seriesId('us', item)])) {
    throw new Error('BLS response is missing the US averages');
  }
  return series;
}

/**
 * Prices for a region. Each item uses the regional average when BLS has a
 * recent one and the US average otherwise (BLS doesn't publish every item
 * for every region).
 */
export function averagesFor(series, region = 'us') {
  const regionId = AREAS[region] ? region : 'us';
  const items = {};
  for (const [key, item] of Object.entries(BENCHMARK_ITEMS)) {
    const us = series[seriesId('us', key)];
    const local = regionId === 'us' ? null : series[seriesId(regionId, key)];
    const useLocal = Boolean(local) && (!us || monthIndex(us) - monthIndex(local) <= MAX_REGIONAL_LAG_MONTHS);
    const point = useLocal ? local : us;
    if (!point) continue;
    const area = useLocal ? regionId : 'us';
    items[key] = {
      key,
      label: item.label,
      unit: item.unit,
      price: point.value,
      perOz: point.value / item.unitOz,
      period: `${point.year}-${String(point.month).padStart(2, '0')}`,
      periodLabel: `${MONTHS[point.month - 1]} ${point.year}`,
      area,
      areaLabel: AREAS[area].label,
      seriesId: seriesId(area, key),
    };
  }
  return { region: { id: regionId, label: AREAS[regionId].label }, items };
}

const isUsable = (data) => Boolean(data && typeof data.fetchedAt === 'string' && data.series && typeof data.series === 'object');

/**
 * Cached access to the BLS figures.
 * @param {object} [opts]
 * @param {string|null} [opts.cacheFile] where to keep a copy between runs (null = memory only)
 */
export function createAverages({
  fetchImpl = globalThis.fetch,
  cacheFile = null,
  snapshot = SNAPSHOT,
  now = Date.now,
  maxAgeMs = 24 * HOUR,
  retryAfterMs = HOUR / 6,
  timeoutMs = 10_000,
} = {}) {
  let data = null;
  let loaded = false;
  let inflight = null;
  let lastAttempt = -Infinity;

  async function loadSaved() {
    if (loaded) return;
    loaded = true;
    const candidates = [snapshot];
    if (cacheFile) {
      try {
        candidates.push(JSON.parse(await readFile(cacheFile, 'utf8')));
      } catch {
        // No copy yet, or unreadable: fetch a new one.
      }
    }
    const usable = candidates.filter(isUsable).sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
    data = usable[0] ?? data;
  }

  async function refresh() {
    lastAttempt = now();
    const series = await fetchBlsSeries({ fetchImpl, now, timeoutMs });
    data = { fetchedAt: new Date(now()).toISOString(), series };
    if (cacheFile) await saveCopy(cacheFile, data).catch(() => {});
  }

  async function ensureFresh() {
    await loadSaved();
    const age = data ? now() - Date.parse(data.fetchedAt) : Infinity;
    if (age < maxAgeMs) return;
    // Back off after a failure so an offline machine doesn't wait on BLS every request.
    if (!inflight && now() - lastAttempt >= retryAfterMs) {
      inflight = refresh()
        .catch(() => {})
        .finally(() => {
          inflight = null;
        });
    }
    if (inflight) await inflight;
  }

  return {
    /** Averages for a region id (see AREAS), or null if none have ever been loaded. */
    async get(region = 'us') {
      await ensureFresh();
      if (!data) return null;
      return { source: BLS_SOURCE, fetchedAt: data.fetchedAt, ...averagesFor(data.series, region) };
    },
    /** Start loading in the background (used when the server starts). */
    warm() {
      ensureFresh().catch(() => {});
    },
  };
}

async function saveCopy(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await rename(tmp, file);
}
