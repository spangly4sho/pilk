/**
 * User configuration, stored as JSON in ~/.pilk/config.json
 * (override the folder with the PILK_HOME environment variable).
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MILK_TYPES, PEPSI_TYPES } from './shared/catalog.js';
import { blendKey } from './shared/names.js';
import { DEFAULT_RATIO, parseRatio } from './shared/pricing.js';
import { PROVIDER_IDS } from './providers/index.js';

export const DEFAULT_PORT = 7455; // P-I-L-K on a phone keypad

export const DEFAULT_CONFIG = Object.freeze({
  ratio: DEFAULT_RATIO,
  servingOz: 12,
  pepsiType: 'pepsi',
  milkType: 'whole',
  location: { zip: '', lat: null, lng: null },
  radiusMiles: 10,
  maxStores: 10,
  customNames: {},
  port: DEFAULT_PORT,
  provider: 'auto',
  kroger: { clientId: '', clientSecret: '' },
  serpapi: { apiKey: '' },
});

/** Keys the web UI may change. Server settings and secrets are CLI-only. */
export const UI_KEYS = ['ratio', 'servingOz', 'pepsiType', 'milkType', 'location', 'radiusMiles', 'maxStores', 'customNames'];

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.status = 400;
  }
}

const VALID_BLEND_KEYS = new Set(PEPSI_TYPES.flatMap((p) => MILK_TYPES.map((m) => blendKey(p.id, m.id))));

const validators = {
  ratio(v) {
    const r = parseRatio(v);
    if (!r) throw new ConfigError('Ratio must look like 3:1 (Pepsi:milk) with at least one part above zero.');
    return r;
  },
  servingOz(v) {
    return numberIn(v, 1, 128, 'Serving size must be between 1 and 128 fl oz.');
  },
  pepsiType(v) {
    if (!PEPSI_TYPES.some((t) => t.id === v)) throw new ConfigError(`Unknown Pepsi type "${v}". Options: ${PEPSI_TYPES.map((t) => t.id).join(', ')}`);
    return v;
  },
  milkType(v) {
    if (!MILK_TYPES.some((t) => t.id === v)) throw new ConfigError(`Unknown milk type "${v}". Options: ${MILK_TYPES.map((t) => t.id).join(', ')}`);
    return v;
  },
  location(v) {
    if (!v || typeof v !== 'object') throw new ConfigError('Location must be an object.');
    const zip = String(v.zip ?? '').trim();
    if (zip && !/^\d{5}$/.test(zip)) throw new ConfigError('ZIP code must be 5 digits.');
    const lat = v.lat === null || v.lat === undefined || v.lat === '' ? null : numberIn(v.lat, -90, 90, 'Latitude is out of range.');
    const lng = v.lng === null || v.lng === undefined || v.lng === '' ? null : numberIn(v.lng, -180, 180, 'Longitude is out of range.');
    if ((lat === null) !== (lng === null)) throw new ConfigError('Latitude and longitude must be given together.');
    return { zip, lat, lng };
  },
  radiusMiles(v) {
    return Math.round(numberIn(v, 1, 100, 'Search radius must be 1-100 miles.'));
  },
  maxStores(v) {
    return Math.round(numberIn(v, 1, 50, 'Max stores must be 1-50.'));
  },
  customNames(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ConfigError('customNames must be an object.');
    const out = {};
    for (const [key, name] of Object.entries(v)) {
      if (!VALID_BLEND_KEYS.has(key)) throw new ConfigError(`Unknown blend "${key}".`);
      if (name === null || name === '') {
        out[key] = null; // delete marker
        continue;
      }
      const clean = String(name).replace(/\s+/g, ' ').trim();
      if (clean.length > 60) throw new ConfigError('Custom names must be 60 characters or fewer.');
      out[key] = clean || null;
    }
    return out;
  },
  port(v) {
    return Math.round(numberIn(v, 1, 65535, 'Port must be 1-65535.'));
  },
  provider(v) {
    if (!PROVIDER_IDS.includes(v)) throw new ConfigError(`Provider must be one of: ${PROVIDER_IDS.join(', ')}`);
    return v;
  },
  kroger(v) {
    if (!v || typeof v !== 'object') throw new ConfigError('kroger must be an object.');
    const out = {};
    if ('clientId' in v) out.clientId = apiKeyString(v.clientId, 'Kroger client ID');
    if ('clientSecret' in v) out.clientSecret = apiKeyString(v.clientSecret, 'Kroger client secret');
    return out;
  },
  serpapi(v) {
    if (!v || typeof v !== 'object') throw new ConfigError('serpapi must be an object.');
    return 'apiKey' in v ? { apiKey: apiKeyString(v.apiKey, 'SerpApi key') } : {};
  },
};

/** An API key or ID: one token, no spaces. Empty means "not set". */
function apiKeyString(v, label) {
  const s = String(v ?? '').trim();
  if (s.length > 200 || /\s/.test(s)) throw new ConfigError(`That ${label} doesn't look right: it should be a single word with no spaces.`);
  return s;
}

function numberIn(v, min, max, message) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new ConfigError(message);
  return n;
}

/** Validate a partial config. Throws ConfigError on the first bad or unknown key. */
export function validatePatch(patch, allowedKeys = Object.keys(validators)) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ConfigError('Expected a JSON object.');
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!allowedKeys.includes(key)) throw new ConfigError(`"${key}" can't be changed here.`);
    out[key] = validators[key](value);
  }
  return out;
}

/** Apply a validated patch. customNames, kroger and serpapi merge; everything else replaces. */
export function applyPatch(config, patch) {
  const next = structuredClone(config);
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'customNames') {
      for (const [blend, name] of Object.entries(value)) {
        if (name === null) delete next.customNames[blend];
        else next.customNames[blend] = name;
      }
    } else if (key === 'kroger' || key === 'serpapi') {
      next[key] = { ...next[key], ...value };
    } else {
      next[key] = value;
    }
  }
  return next;
}

/** Fill in defaults and drop any invalid values from a hand-edited file. */
export function normalizeConfig(raw = {}) {
  let config = structuredClone(DEFAULT_CONFIG);
  for (const key of Object.keys(validators)) {
    if (!(key in raw)) continue;
    try {
      config = applyPatch(config, validatePatch({ [key]: raw[key] }));
    } catch (err) {
      process.emitWarning(`Ignoring invalid "${key}" in Pilk config: ${err.message}`);
    }
  }
  return config;
}

/** Config safe to send to the browser: no secrets. */
export function publicConfig(config) {
  const { kroger, serpapi, ...rest } = config;
  return {
    ...rest,
    kroger: { configured: Boolean(kroger.clientId && kroger.clientSecret) },
    serpapi: { configured: Boolean(serpapi.apiKey) },
  };
}

export function configDir(env = process.env) {
  return env.PILK_HOME ? path.resolve(env.PILK_HOME) : path.join(os.homedir(), '.pilk');
}

export function createConfigStore({ dir = configDir() } = {}) {
  const file = path.join(dir, 'config.json');
  let current = structuredClone(DEFAULT_CONFIG);
  let queue = Promise.resolve();

  /** Run read-modify-write steps one at a time. */
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  /** The file's raw settings, or null when it's missing or unreadable. */
  async function readSaved() {
    try {
      // Strip the byte-order mark some Windows editors add.
      return JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
    } catch (err) {
      if (err.code !== 'ENOENT') process.emitWarning(`Could not read ${file} (${err.message}); using defaults.`);
      return null;
    }
  }

  async function save(config) {
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, file);
  }

  return {
    file,
    dir,
    get() {
      return current;
    },
    async load() {
      current = normalizeConfig((await readSaved()) ?? {});
      return current;
    },
    async update(patch, allowedKeys) {
      const changes = validatePatch(patch, allowedKeys);
      return serial(async () => {
        // Start from the file, not memory, so keys saved by "pilk config set" in
        // another terminal (or by hand) while the app runs aren't overwritten.
        const saved = await readSaved();
        const next = applyPatch(saved ? normalizeConfig(saved) : current, changes);
        await save(next);
        current = next;
        return current;
      });
    },
    async reset() {
      await rm(file, { force: true });
      current = structuredClone(DEFAULT_CONFIG);
      return current;
    },
  };
}
