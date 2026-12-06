/**
 * SerpApi (https://serpapi.com): a paid search-results API with a free tier
 * (250 searches a month). Pilk will use it for Walmart and Target store
 * prices; for now it only checks that a key works.
 */
import { ProviderError } from './kroger.js';

const ACCOUNT_URL = 'https://serpapi.com/account.json';

/**
 * Check a SerpApi key with the free Account API (doesn't use any searches).
 * Returns only plan details, never the account email or key.
 */
export async function checkSerpApiKey(apiKey, { fetchImpl = globalThis.fetch } = {}) {
  let res;
  try {
    // SerpApi only accepts the key as a query parameter; this request is server to server over HTTPS.
    res = await fetchImpl(`${ACCOUNT_URL}?${new URLSearchParams({ api_key: apiKey })}`, { signal: AbortSignal.timeout(15000) });
  } catch (err) {
    throw new ProviderError(`Could not reach SerpApi: ${err.message}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new ProviderError("SerpApi didn't accept this API key. Copy it again from serpapi.com/manage-api-key.", 401);
  }
  if (!res.ok) throw new ProviderError(`SerpApi returned HTTP ${res.status}. Try again later.`);
  const data = await res.json();
  if (data.error) throw new ProviderError(`SerpApi: ${data.error}`, 401);
  const count = (n) => (Number.isFinite(Number(n)) ? Number(n) : null);
  return {
    planName: typeof data.plan_name === 'string' ? data.plan_name : null,
    searchesPerMonth: count(data.searches_per_month),
    searchesLeft: count(data.total_searches_left ?? data.plan_searches_left),
  };
}
