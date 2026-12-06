/**
 * Turn store package sizes into total fluid ounces.
 *   "12 ct / 12 fl oz" -> 144     "2 L" -> 67.6     "1/2 gal" -> 64
 */

const OZ_PER_UNIT = {
  floz: 1,
  oz: 1,
  ounce: 1,
  l: 33.814,
  ml: 0.033814,
  gal: 128,
  qt: 32,
  pt: 16,
};

const NUMBER = String.raw`(\d+\/\d+|\d*\.?\d+)`;
const UNIT = String.raw`(fl\.?\s*oz|fluid\s+ounces?|ounces?|oz|liters?|litres?|lt|l|ml|gallons?|gal|quarts?|qt|pints?|pt)\b`;
const VOLUME_RE = new RegExp(`${NUMBER}\\s*-?\\s*${UNIT}`, 'i');
const COUNT_RE = /(\d+)\s*(?:ct|count|pk|pack|cans?|bottles?)\b|(\d+)\s*x\s*(?=\d)/i;

function toNumber(text) {
  if (text.includes('/')) {
    const [a, b] = text.split('/').map(Number);
    return b ? a / b : NaN;
  }
  return Number(text);
}

function unitKey(unit) {
  const u = unit.toLowerCase().replace(/[\s.]/g, '');
  if (u.startsWith('fl') || u.startsWith('fluid')) return 'floz';
  if (u.startsWith('ounce') || u === 'oz') return 'oz';
  if (u === 'ml') return 'ml';
  if (u.startsWith('lit') || u === 'l' || u === 'lt') return 'l';
  if (u.startsWith('gal')) return 'gal';
  if (u.startsWith('q')) return 'qt';
  if (u.startsWith('p')) return 'pt';
  return null;
}

/** @returns {number|null} total fluid ounces, or null if the size can't be read */
export function parseSize(text) {
  if (!text) return null;
  const volume = String(text).match(VOLUME_RE);
  if (!volume) return null;
  const amount = toNumber(volume[1]);
  const key = unitKey(volume[2]);
  if (!key || !(amount > 0)) return null;

  let count = 1;
  const countMatch = String(text).match(COUNT_RE);
  if (countMatch) count = Number(countMatch[1] ?? countMatch[2]) || 1;

  const total = count * amount * OZ_PER_UNIT[key];
  return Math.round(total * 100) / 100;
}
