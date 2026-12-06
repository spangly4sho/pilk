import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSize } from '../src/units.js';

test('parses multipacks', () => {
  assert.equal(parseSize('12 ct / 12 fl oz'), 144);
  assert.equal(parseSize('6 pk / 16.9 fl oz'), 101.4);
  assert.equal(parseSize('12 x 12 fl oz'), 144);
  assert.equal(parseSize('12x12 fl oz'), 144);
  assert.equal(parseSize('Pepsi Cola Soda 12 Cans / 12 fl oz'), 144);
});

test('parses single containers', () => {
  assert.equal(parseSize('20 fl oz'), 20);
  assert.equal(parseSize('2 L'), 67.63);
  assert.equal(parseSize('1 gal'), 128);
  assert.equal(parseSize('1/2 gal'), 64);
  assert.equal(parseSize('0.5 gal'), 64);
  assert.equal(parseSize('1 qt'), 32);
  assert.equal(parseSize('500 ml'), 16.91);
  assert.equal(parseSize('64 oz'), 64);
});

test('returns null for unreadable sizes', () => {
  assert.equal(parseSize(''), null);
  assert.equal(parseSize(undefined), null);
  assert.equal(parseSize('12 ct'), null);
  assert.equal(parseSize('2% low fat'), null);
});
