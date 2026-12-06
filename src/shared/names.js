/**
 * Pilk name generator. Shared by the server, the CLI and the browser.
 *
 * Every Pepsi + milk combination gets:
 *   descriptive – plain and clear:       "Diet Skim Pilk"
 *   portmanteau – the blended word:      "Skim Dilk", "Zoat", "Chocopilk"
 *   alternatives – seeded fun nicknames: "Svelte Dilk", "Dirty Zoat", "Zoat Royale"
 * The base blend (regular Pepsi + whole milk) is simply "Pilk".
 */
import { BASE_BLEND, getMilkType, getPepsiType } from './catalog.js';

const SUFFIXES = ['Supreme', 'Deluxe', 'Reserve', 'Royale', 'Fizz', 'Float', 'Bliss', 'Splash', 'Swirl', 'Special', 'Prime', 'Nights'];
const PREFIXES = ['Grand', 'Midnight', 'Holiday', 'Diner', 'Dirty', 'Fancy', 'Big', "Lil'", 'Cosmic', 'Porch'];

export function blendKey(pepsiId, milkId) {
  return `${pepsiId}+${milkId}`;
}

export function isBaseBlend(pepsiId, milkId) {
  return pepsiId === BASE_BLEND.pepsi && milkId === BASE_BLEND.milk;
}

/**
 * @param {string} pepsiId
 * @param {string} milkId
 * @param {{ seed?: number, count?: number }} [options] change `seed` to shuffle the nicknames
 */
export function generateNames(pepsiId, milkId, { seed = 0, count = 5 } = {}) {
  const pepsi = getPepsiType(pepsiId);
  const milk = getMilkType(milkId);
  if (!pepsi) throw new Error(`Unknown Pepsi type "${pepsiId}"`);
  if (!milk) throw new Error(`Unknown milk type "${milkId}"`);

  const descriptive = [pepsi.prefix, milk.prefix, 'Pilk'].filter(Boolean).join(' ');
  const core = pepsi.head + milk.tail; // Pilk, Dilk, Zoat, Chalmond...
  let portmanteau = core;
  if (milk.short) portmanteau = milk.fuse ? milk.short + core.toLowerCase() : `${milk.short} ${core}`;

  const rand = mulberry32((hashString(blendKey(pepsi.id, milk.id)) + seed * 7919) >>> 0);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const templates = [
    () => `${pick(pepsi.flair)} ${core}`,
    () => `${pick(milk.flair)} ${core}`,
    () => `${core} ${pick(SUFFIXES)}`,
    () => `${pick(PREFIXES)} ${core}`,
    () => `${pick(pepsi.flair)} ${pick(milk.flair)} Pilk`,
    () => `The ${pick(milk.flair)} ${portmanteau}`,
  ];

  const taken = new Set([descriptive, portmanteau]);
  const alternatives = [];
  for (let guard = 0; alternatives.length < count && guard < 200; guard++) {
    const name = templates[Math.floor(rand() * templates.length)]();
    if (!taken.has(name)) {
      taken.add(name);
      alternatives.push(name);
    }
  }

  return {
    key: blendKey(pepsi.id, milk.id),
    isBase: isBaseBlend(pepsi.id, milk.id),
    primary: portmanteau,
    descriptive,
    portmanteau,
    ingredients: `${pepsi.label} + ${milk.label}`,
    alternatives,
  };
}

/** The name to show for a blend: the user's saved name, otherwise the generated one. */
export function displayName(pepsiId, milkId, customNames = {}) {
  return customNames[blendKey(pepsiId, milkId)] || generateNames(pepsiId, milkId, { count: 0 }).primary;
}

function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
