/**
 * Local HTTP server: serves the web UI and a small JSON API.
 *
 *   GET  /api/status   provider + version
 *   GET  /api/config   saved preferences (no secrets)
 *   PUT  /api/config   update preferences
 *   GET  /api/stores   ?pepsi=&milk=&zip=|lat=&lng=&radius=
 *   GET  /api/averages ?zip=   government average prices (BLS) for the ZIP's region
 *   GET  /api/keys     which API keys are set (never the keys themselves)
 *   PUT  /api/keys     check and save, or remove, one service's keys
 *
 * Writes must come from the app's own page (same Origin), and API keys can
 * only be changed from the computer Pilk runs on.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { regionForState } from './averages.js';
import { UI_KEYS, publicConfig, validatePatch } from './config.js';
import { keyStatus } from './providers/index.js';
import { createKrogerProvider } from './providers/kroger.js';
import { checkSerpApiKey } from './providers/serpapi.js';
import { findPilkStores } from './stores.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC_MOUNTS = [
  { prefix: '/shared/', dir: path.join(ROOT, 'src', 'shared') },
  { prefix: '/', dir: path.join(ROOT, 'public') },
];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Real key checks; tests swap these out. */
const DEFAULT_KEY_CHECKS = {
  kroger: (creds) => createKrogerProvider(creds).checkCredentials(),
  serpapi: (apiKey) => checkSerpApiKey(apiKey),
};

/**
 * @param {object} deps
 * @param {ReturnType<import('./config.js').createConfigStore>} deps.configStore
 * @param {object} [deps.provider] a fixed provider, or
 * @param {() => object} [deps.getProvider] the current provider (see createProviderSource)
 * @param {Function} [deps.geocodeZip]
 * @param {ReturnType<import('./averages.js').createAverages>} [deps.averages]
 * @param {{kroger: Function, serpapi: Function}} [deps.keyChecks] verify keys before saving them
 * @param {object} [deps.env] environment, for keys set by environment variables
 * @param {string} [deps.version]
 * @param {string[]|null} [deps.allowedHosts] hostnames accepted in the Host header (null = any)
 */
export function createPilkServer({
  configStore,
  provider,
  getProvider = () => provider,
  geocodeZip,
  averages,
  keyChecks = DEFAULT_KEY_CHECKS,
  env = process.env,
  version = '0.0.0',
  allowedHosts = ['localhost', '127.0.0.1', '[::1]'],
}) {
  const hosts = allowedHosts ? new Set(allowedHosts.map((h) => h.toLowerCase())) : null;

  async function handle(req, res) {
    // Refuse requests for other hostnames (DNS-rebinding protection for a localhost app).
    const hostname = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    if (hosts && !hosts.has(hostname)) throw new HttpError(403, 'Host not allowed');

    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    return serveStatic(req, res, url.pathname);
  }

  function providerSummary() {
    const p = getProvider();
    return { id: p.id, label: p.label, isDemo: p.isDemo, requiresLocation: p.requiresLocation };
  }

  function keysResponse(req, extra = {}) {
    return { file: configStore.file, canEdit: isLoopback(req), provider: providerSummary(), ...keyStatus(configStore.get(), env), ...extra };
  }

  async function handleApi(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    // A browser always sends Origin on writes; reject other sites' pages (CSRF).
    if (req.method !== 'GET' && req.method !== 'HEAD') checkOrigin(req);
    switch (route) {
      case 'GET /api/status':
        return sendJson(res, 200, { version, provider: providerSummary(), notice: getProvider().notice });
      case 'GET /api/config':
        return sendJson(res, 200, publicConfig(configStore.get()));
      case 'PUT /api/config': {
        const patch = await readJson(req);
        const next = await configStore.update(patch, UI_KEYS);
        return sendJson(res, 200, publicConfig(next));
      }
      case 'GET /api/keys':
        return sendJson(res, 200, keysResponse(req));
      case 'PUT /api/keys':
        return sendJson(res, 200, keysResponse(req, await saveKeys(req)));
      case 'GET /api/stores': {
        const q = url.searchParams;
        const config = configStore.get();
        const lat = q.has('lat') ? Number(q.get('lat')) : null;
        const lng = q.has('lng') ? Number(q.get('lng')) : null;
        if ((q.has('lat') || q.has('lng')) && !(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
          throw new HttpError(400, 'lat and lng must be valid coordinates.');
        }
        const radius = q.has('radius') ? Number(q.get('radius')) : config.radiusMiles;
        if (!(radius >= 1 && radius <= 100)) throw new HttpError(400, 'radius must be 1-100 miles.');
        const result = await findPilkStores({
          provider: getProvider(),
          pepsiType: q.get('pepsi') || config.pepsiType,
          milkType: q.get('milk') || config.milkType,
          location: { zip: q.get('zip') ?? '', lat, lng },
          radiusMiles: radius,
          maxStores: config.maxStores,
          geocodeZip,
        });
        return sendJson(res, 200, result);
      }
      case 'GET /api/averages': {
        if (!averages) throw new HttpError(404, 'Average prices are not available.');
        const zip = url.searchParams.get('zip') ?? '';
        if (zip && !/^\d{5}$/.test(zip)) throw new HttpError(400, 'ZIP code must be 5 digits.');
        // Unknown or offline ZIP lookups fall back to the US average.
        const place = zip && geocodeZip ? await geocodeZip(zip) : null;
        const data = await averages.get(regionForState(place?.state));
        if (!data) throw new HttpError(503, "Couldn't load government average prices.");
        return sendJson(res, 200, data);
      }
      default:
        throw new HttpError(404, `No API route for ${route}`);
    }
  }

  /**
   * Body: { kroger: { clientId, clientSecret } }, { serpapi: { apiKey } },
   * or { kroger: null } / { serpapi: null } to remove. Keys are checked with
   * the service before they're saved.
   */
  async function saveKeys(req) {
    if (!isLoopback(req)) throw new HttpError(403, 'API keys can only be changed on the computer running Pilk.');
    const body = await readJson(req);
    const services = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
    if (services.length !== 1 || !['kroger', 'serpapi'].includes(services[0])) {
      throw new HttpError(400, 'Send the keys for one service: kroger or serpapi.');
    }
    const [service] = services;
    const name = service === 'kroger' ? 'Kroger' : 'SerpApi';
    if (keyStatus(configStore.get(), env)[service].source === 'env') {
      const vars = service === 'kroger' ? 'KROGER_CLIENT_ID and KROGER_CLIENT_SECRET' : 'SERPAPI_API_KEY';
      throw new HttpError(409, `The ${name} keys come from the ${vars} environment variables, so they can't be changed here.`);
    }

    if (body[service] === null) {
      await configStore.update(service === 'kroger' ? { kroger: { clientId: '', clientSecret: '' } } : { serpapi: { apiKey: '' } });
      return { message: `${name} keys removed.` };
    }

    const clean = validatePatch({ [service]: body[service] }, [service])[service];
    if (service === 'kroger') {
      if (!clean.clientId || !clean.clientSecret) throw new HttpError(400, 'Enter both the Kroger client ID and the client secret.');
      await checkKeys(() => keyChecks.kroger({ clientId: clean.clientId, clientSecret: clean.clientSecret }));
      await configStore.update({ kroger: { clientId: clean.clientId, clientSecret: clean.clientSecret } });
      return { message: 'Connected to Kroger.' };
    }
    if (!clean.apiKey) throw new HttpError(400, 'Enter your SerpApi key.');
    const account = await checkKeys(() => keyChecks.serpapi(clean.apiKey));
    await configStore.update({ serpapi: { apiKey: clean.apiKey } });
    return { message: 'SerpApi key saved.', account };
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      if (status >= 500 && !err.status) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: err.message || 'Something went wrong' });
      else res.end();
    });
  });
  return server;
}

/** Run a key check; the service rejecting the keys (401) is the user's input, so it's a 400 here. */
async function checkKeys(check) {
  try {
    return await check();
  } catch (err) {
    if (err.status === 401) throw new HttpError(400, err.message);
    throw new HttpError(502, err.message || "Couldn't check the keys. Try again.");
  }
}

/** Browsers send Origin on every write. Only accept our own page (blocks CSRF from other sites). */
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return; // not a browser: the CLI, curl, tests
  if (origin.toLowerCase() !== `http://${(req.headers.host ?? '').toLowerCase()}`) {
    throw new HttpError(403, 'Requests from other sites are not allowed.');
  }
}

export function isLoopback(req) {
  const addr = req.socket?.remoteAddress ?? '';
  return addr === '::1' || addr.startsWith('127.') || addr.startsWith('::ffff:127.');
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Bad path');
  }
  if (decoded.includes('\0')) throw new HttpError(400, 'Bad path');
  if (decoded === '/') decoded = '/index.html';

  const mount = STATIC_MOUNTS.find((m) => decoded.startsWith(m.prefix));
  const filePath = path.resolve(mount.dir, `.${decoded.slice(mount.prefix.length - 1)}`);
  const rel = path.relative(mount.dir, filePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new HttpError(403, 'Forbidden');

  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) throw new HttpError(404, 'Not found');
  let body;
  try {
    body = await readFile(filePath);
  } catch {
    throw new HttpError(404, 'Not found');
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Send JSON with Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}
