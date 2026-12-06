import { createDemoProvider } from './demo.js';
import { createKrogerProvider } from './kroger.js';

export const PROVIDER_IDS = ['auto', 'demo', 'kroger'];

export function krogerCredentials(config, env = process.env) {
  return {
    clientId: env.KROGER_CLIENT_ID || config.kroger?.clientId || '',
    clientSecret: env.KROGER_CLIENT_SECRET || config.kroger?.clientSecret || '',
  };
}

export function serpapiKey(config, env = process.env) {
  return env.SERPAPI_API_KEY || config.serpapi?.apiKey || '';
}

/** "…ab12": enough to recognise a saved key without revealing it. */
function hint(value) {
  return value && value.length >= 8 ? `…${value.slice(-4)}` : '';
}

/**
 * Which API keys are set and where they come from ("env", "config" or null).
 * Safe to send to the browser: no secrets.
 */
export function keyStatus(config, env = process.env) {
  const kroger = krogerCredentials(config, env);
  const krogerFromEnv = Boolean(env.KROGER_CLIENT_ID || env.KROGER_CLIENT_SECRET);
  const serp = serpapiKey(config, env);
  return {
    kroger: {
      configured: Boolean(kroger.clientId && kroger.clientSecret),
      source: krogerFromEnv ? 'env' : kroger.clientId || kroger.clientSecret ? 'config' : null,
      hint: hint(kroger.clientId),
    },
    serpapi: {
      configured: Boolean(serp),
      source: env.SERPAPI_API_KEY ? 'env' : serp ? 'config' : null,
      hint: hint(serp),
    },
  };
}

/**
 * Pick the data provider. "auto" uses Kroger when credentials exist
 * (config file or KROGER_CLIENT_ID / KROGER_CLIENT_SECRET) and demo otherwise.
 */
export function selectProvider(config, { choice, env = process.env, fetchImpl } = {}) {
  const want = choice || env.PILK_PROVIDER || config.provider || 'auto';
  if (!PROVIDER_IDS.includes(want)) {
    throw new Error(`Unknown provider "${want}". Use one of: ${PROVIDER_IDS.join(', ')}`);
  }
  const creds = krogerCredentials(config, env);
  const hasCreds = Boolean(creds.clientId && creds.clientSecret);

  if (want === 'kroger' && !hasCreds) {
    throw new Error(
      'The Kroger provider needs API credentials. Add them in the app (Data sources), or run:\n' +
        '  pilk config set kroger.clientId <id>\n' +
        '  pilk config set kroger.clientSecret <secret>\n' +
        'or set KROGER_CLIENT_ID and KROGER_CLIENT_SECRET.',
    );
  }
  if (want === 'kroger' || (want === 'auto' && hasCreds)) {
    return createKrogerProvider({ ...creds, ...(fetchImpl ? { fetchImpl } : {}) });
  }
  return createDemoProvider();
}

/**
 * Returns a function that gives the current provider, rebuilding it when the
 * provider setting or Kroger keys change (for example after keys are saved
 * from the app), so no restart is needed.
 */
export function createProviderSource(getConfig, { choice, env = process.env, fetchImpl } = {}) {
  let provider = null;
  let signature = null;
  return function currentProvider() {
    const config = getConfig();
    const creds = krogerCredentials(config, env);
    const next = JSON.stringify([choice || env.PILK_PROVIDER || config.provider, creds.clientId, creds.clientSecret]);
    if (next !== signature) {
      provider = selectProvider(config, { choice, env, fetchImpl });
      signature = next;
    }
    return provider;
  };
}
