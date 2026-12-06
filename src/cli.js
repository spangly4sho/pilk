import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAverages, regionForState } from './averages.js';
import { DEFAULT_PORT, configDir, createConfigStore, publicConfig } from './config.js';
import { createZipGeocoder } from './geo.js';
import { createProviderSource, selectProvider } from './providers/index.js';
import { createPilkServer } from './server.js';
import { findPilkStores } from './stores.js';
import { typicalScope, typicalServing } from './shared/benchmark.js';
import { MILK_TYPES, PEPSI_TYPES, getMilkType, getPepsiType } from './shared/catalog.js';
import { blendKey, generateNames } from './shared/names.js';
import { formatPerOz, formatRatio, formatUsd, parseRatio, priceSummary } from './shared/pricing.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const HELP = `
Pilk ${VERSION} - Pepsi + milk, priced and located.

Usage
  pilk [start] [options]        Start the web app and open it in your browser
  pilk price [options]          Print the average Pilk price and stores to the terminal
  pilk name [options]           Generate names for a Pepsi + milk blend
  pilk types                    List Pepsi and milk types
  pilk config                   Show saved settings (and where they live)
  pilk config set <key> <value> Change a setting
  pilk config reset             Delete saved settings

Options
  -p, --port <n>       Port for the web app (default ${DEFAULT_PORT}; next free port is used if busy)
      --host <addr>    Interface to bind (default 127.0.0.1; use 0.0.0.0 to share on your network)
      --no-open        Don't open a browser
      --provider <id>  Data source: auto | demo | kroger (default auto)
      --pepsi <id>     Pepsi type for price/name (see "pilk types")
      --milk <id>      Milk type for price/name
      --ratio <p:m>    Pepsi:milk ratio for price, e.g. 3:1
      --zip <zip>      ZIP code for price
      --radius <mi>    Search radius in miles for price
      --json           Machine-readable output for price/name
  -h, --help           Show this help
  -v, --version        Show version

Config keys
  ratio, servingOz, pepsiType, milkType, zip, radiusMiles, maxStores,
  port, provider, kroger.clientId, kroger.clientSecret, serpapi.apiKey

Live data
  Pilk uses simulated demo stores until you add Kroger API credentials
  (free at https://developer.kroger.com). The easiest way is the
  Data sources button in the app, which checks and saves them. Or:
    pilk config set kroger.clientId <id>
    pilk config set kroger.clientSecret <secret>
  or set KROGER_CLIENT_ID and KROGER_CLIENT_SECRET in the environment.
  The typical price always uses real U.S. Bureau of Labor Statistics
  average prices; no key needed.
`;

export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        port: { type: 'string', short: 'p' },
        host: { type: 'string' },
        'no-open': { type: 'boolean' },
        provider: { type: 'string' },
        pepsi: { type: 'string' },
        milk: { type: 'string' },
        ratio: { type: 'string' },
        zip: { type: 'string' },
        radius: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    fail(`${err.message}\nRun "pilk --help" for usage.`);
  }
  const { values: opts, positionals } = parsed;
  if (opts.help) return void process.stdout.write(HELP);
  if (opts.version) return void console.log(VERSION);

  const [command = 'start', ...rest] = positionals;
  const store = createConfigStore({ dir: configDir() });
  await store.load();

  switch (command) {
    case 'start':
    case 'serve':
      return startCommand(store, opts);
    case 'price':
      return priceCommand(store, opts);
    case 'name':
    case 'names':
      return nameCommand(store, opts);
    case 'types':
      return typesCommand();
    case 'config':
      return configCommand(store, rest);
    case 'help':
      return void process.stdout.write(HELP);
    default:
      fail(`Unknown command "${command}". Run "pilk --help" for usage.`);
  }
}

async function startCommand(store, opts) {
  const config = store.get();
  // Fail fast on a bad --provider; after that the source follows keys saved from the app.
  const provider = withExit(() => selectProvider(config, { choice: opts.provider }));
  const getProvider = createProviderSource(() => store.get(), { choice: opts.provider });
  const host = opts.host ?? '127.0.0.1';
  const wildcard = host === '0.0.0.0' || host === '::';
  const allowedHosts = wildcard ? null : ['localhost', '127.0.0.1', '[::1]', host.includes(':') ? `[${host}]` : host];
  let port = opts.port !== undefined ? Number(opts.port) : config.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`Invalid port "${opts.port}".`);

  const averages = createAverages({ cacheFile: averagesFile(store) });
  averages.warm();
  const server = createPilkServer({ configStore: store, getProvider, geocodeZip: createZipGeocoder(), averages, version: VERSION, allowedHosts });
  const explicitPort = opts.port !== undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      await listen(server, port, host);
      break;
    } catch (err) {
      if (err.code === 'EADDRINUSE' && !explicitPort && attempt < 20) {
        port += 1;
        continue;
      }
      fail(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try --port <n>.` : err.message);
    }
  }

  const shownHost = wildcard || host === '127.0.0.1' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  const url = `http://${shownHost}:${server.address().port}`;
  console.log(`\n  Pilk is pouring at ${url}`);
  console.log(`  Data: ${provider.label}${provider.isDemo ? ' (add API keys for live prices under Data sources in the app)' : ''}`);
  console.log(`  Settings: ${store.file}`);
  console.log('  Press Ctrl+C to stop.\n');
  if (!opts['no-open']) openBrowser(url);

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function priceCommand(store, opts) {
  const config = store.get();
  const provider = withExit(() => selectProvider(config, { choice: opts.provider }));
  const pepsiType = opts.pepsi ?? config.pepsiType;
  const milkType = opts.milk ?? config.milkType;
  if (!getPepsiType(pepsiType)) fail(`Unknown Pepsi type "${pepsiType}". Run "pilk types".`);
  if (!getMilkType(milkType)) fail(`Unknown milk type "${milkType}". Run "pilk types".`);
  const ratio = opts.ratio ? parseRatio(opts.ratio) : config.ratio;
  if (!ratio) fail(`Invalid ratio "${opts.ratio}". Use something like 3:1.`);
  const radius = opts.radius ? Number(opts.radius) : config.radiusMiles;
  if (!(radius >= 1 && radius <= 100)) fail('Radius must be 1-100 miles.');

  const location = opts.zip ? { zip: opts.zip, lat: null, lng: null } : config.location;
  const geocodeZip = createZipGeocoder(); // shared so the ZIP is looked up once
  const averages = createAverages({ cacheFile: averagesFile(store) });
  const [result, governmentAverages] = await Promise.all([
    findPilkStores({
      provider,
      pepsiType,
      milkType,
      location,
      radiusMiles: radius,
      maxStores: config.maxStores,
      geocodeZip,
    }).catch((err) => fail(err.message)),
    (location.zip ? geocodeZip(location.zip) : Promise.resolve(null)).then((place) => averages.get(regionForState(place?.state))),
  ]);

  const summary = priceSummary(result.stores, ratio, config.servingOz);
  const typical = typicalServing(governmentAverages, pepsiType, milkType, ratio, config.servingOz);
  const name = config.customNames[blendKey(pepsiType, milkType)] || generateNames(pepsiType, milkType).primary;
  if (opts.json) {
    const out = { name, ratio, servingOz: config.servingOz, summary: summary && { ...summary, cheapest: summary.cheapest.id }, typical, governmentAverages, ...result };
    return void console.log(JSON.stringify(out, null, 2));
  }

  const pepsi = getPepsiType(pepsiType);
  const milk = getMilkType(milkType);
  console.log(`\n  ${name}  (${pepsi.label} + ${milk.label}, ${formatRatio(ratio)}, ${config.servingOz} fl oz serving)`);
  if (result.center?.label) console.log(`  Near ${result.center.label}`);

  // Demo store prices are made up, so the real government figure leads.
  const typicalBlock = typicalLines(typical, milk, provider.isDemo ? null : summary);
  if (provider.isDemo) {
    console.log(`\n${typicalBlock}\n\n  ${provider.notice}\n  Add a free Kroger key for live data: open Data sources in the app, or see "pilk --help".`);
  }
  if (!summary) {
    console.log(`\n  None of the ${result.checked} stores checked have both in stock.`);
    if (!provider.isDemo) console.log(`\n${typicalBlock}`);
    console.log('');
    return;
  }
  const label = provider.isDemo ? 'Demo stores:' : 'Average:';
  console.log(`\n  ${label} ${formatUsd(summary.average)} per serving  (${formatPerOz(summary.perOz)})`);
  console.log(`  ${'Range:'.padEnd(label.length)} ${formatUsd(summary.low)} - ${formatUsd(summary.high)} across ${summary.count} of ${result.checked} stores`);
  if (!provider.isDemo) console.log(typicalBlock);
  console.log('');

  const rows = result.stores
    .filter((s) => s.hasBoth)
    .map((s) => [
      s.name,
      s.distanceMiles == null ? '' : `${s.distanceMiles} mi`,
      formatUsd(summary.byStore[s.id]),
      `${s.pepsi.best.size} ${formatUsd(s.pepsi.best.price)}`,
      `${s.milk.best.size} ${formatUsd(s.milk.best.price)}`,
    ]);
  printTable(['Store', 'Dist', 'Serving', 'Pepsi', 'Milk'], rows);
  console.log('');
}

function averagesFile(store) {
  return path.join(store.dir, 'bls-averages.json');
}

/** The government-average lines for `pilk price`; compares with `storeSummary` when given. */
function typicalLines(typical, milk, storeSummary) {
  if (!typical) return '  Typical: government average prices are unavailable right now.';
  if (typical.unavailable) return `  Typical: no government average for ${milk.label.toLowerCase()} (BLS only tracks plain dairy milk).`;
  const item = (i) => `${i.label} ${formatUsd(i.price)} per ${i.unit} (${i.areaLabel}, ${i.periodLabel})`;
  let head = `  Typical: ${formatUsd(typical.total)} per serving  (${formatPerOz(typical.perOz)}), ${typicalScope(typical)}`;
  if (storeSummary) head += `; stores here are ${compareText(storeSummary.average, typical.total)}`;
  return [head, `           ${item(typical.pepsi)} · ${item(typical.milk)}`, '           Source: U.S. Bureau of Labor Statistics average retail prices'].join('\n');
}

function compareText(price, typical) {
  const pct = Math.round(((price - typical) / typical) * 100);
  if (pct === 0) return 'about the same';
  return `${Math.abs(pct)}% ${pct > 0 ? 'higher' : 'lower'}`;
}

function nameCommand(store, opts) {
  const config = store.get();
  const pepsiType = opts.pepsi ?? config.pepsiType;
  const milkType = opts.milk ?? config.milkType;
  let names;
  try {
    names = generateNames(pepsiType, milkType, { seed: Math.floor(Math.random() * 1e6) });
  } catch (err) {
    fail(`${err.message}. Run "pilk types".`);
  }
  if (opts.json) return void console.log(JSON.stringify(names, null, 2));
  const custom = config.customNames[names.key];
  console.log(`\n  ${custom || names.primary}${custom ? '  (your saved name)' : ''}`);
  console.log(`  ${names.ingredients}`);
  if (names.descriptive !== names.primary) console.log(`  a.k.a. ${names.descriptive}`);
  console.log(`\n  More ideas: ${names.alternatives.join(' · ')}\n`);
}

function typesCommand() {
  console.log('\n  Pepsi (--pepsi)');
  for (const t of PEPSI_TYPES) console.log(`    ${t.id.padEnd(16)}${t.label}`);
  console.log('\n  Milk (--milk)');
  for (const t of MILK_TYPES) console.log(`    ${t.id.padEnd(16)}${t.label}`);
  console.log('');
}

async function configCommand(store, args) {
  const [action, key, ...valueParts] = args;
  if (!action) {
    console.log(`\n  Settings file: ${store.file}\n`);
    const shown = publicConfig(store.get());
    console.log(JSON.stringify(shown, null, 2).replace(/^/gm, '  '));
    console.log('');
    return;
  }
  if (action === 'path') return void console.log(store.file);
  if (action === 'reset') {
    await store.reset();
    return void console.log('Settings reset to defaults.');
  }
  if (action !== 'set' || !key || valueParts.length === 0) {
    fail('Usage: pilk config [path | reset | set <key> <value>]');
  }
  const value = valueParts.join(' ');
  const patch = {
    ratio: () => ({ ratio: value }),
    servingOz: () => ({ servingOz: value }),
    pepsiType: () => ({ pepsiType: value }),
    milkType: () => ({ milkType: value }),
    zip: () => ({ location: { zip: value, lat: null, lng: null } }),
    radiusMiles: () => ({ radiusMiles: value }),
    maxStores: () => ({ maxStores: value }),
    port: () => ({ port: value }),
    provider: () => ({ provider: value }),
    'kroger.clientId': () => ({ kroger: { clientId: value } }),
    'kroger.clientSecret': () => ({ kroger: { clientSecret: value } }),
    'serpapi.apiKey': () => ({ serpapi: { apiKey: value } }),
  }[key];
  if (!patch) fail(`Unknown setting "${key}". Run "pilk --help" for the list.`);
  try {
    await store.update(patch());
  } catch (err) {
    fail(err.message);
  }
  const secret = key.startsWith('kroger.') || key.startsWith('serpapi.');
  console.log(`Saved ${key}${secret ? '' : ` = ${value}`}. If Pilk is already running, restart it to pick this up.`);
}

function printTable(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => `  ${cells.map((c, i) => c.padEnd(widths[i])).join('   ')}`;
  console.log(line(headers));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const row of rows) console.log(line(row));
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => console.log(`  Open ${url} in your browser.`));
    child.unref();
  } catch {
    console.log(`  Open ${url} in your browser.`);
  }
}

function withExit(fn) {
  try {
    return fn();
  } catch (err) {
    fail(err.message);
  }
}

function fail(message) {
  console.error(`pilk: ${message}`);
  process.exit(1);
}
