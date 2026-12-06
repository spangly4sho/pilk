import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MILK_TYPES, PEPSI_TYPES } from '../src/shared/catalog.js';
import { blendKey, displayName, generateNames } from '../src/shared/names.js';

test('the base blend is plain Pilk', () => {
  const names = generateNames('pepsi', 'whole');
  assert.equal(names.primary, 'Pilk');
  assert.equal(names.descriptive, 'Pilk');
  assert.equal(names.isBase, true);
  assert.equal(names.ingredients, 'Pepsi + Whole Milk');
});

test('variants get blended names', () => {
  assert.equal(generateNames('diet', 'whole').primary, 'Dilk');
  assert.equal(generateNames('zero-sugar', 'oat').primary, 'Zoat');
  assert.equal(generateNames('pepsi', 'almond').primary, 'Palmond');
  assert.equal(generateNames('diet', 'skim').primary, 'Skim Dilk');
  assert.equal(generateNames('pepsi', 'chocolate').primary, 'Chocopilk');
  assert.equal(generateNames('caffeine-free', 'soy').primary, 'Zzoy');
  assert.equal(generateNames('diet', 'skim').descriptive, 'Diet Skim Pilk');
  assert.equal(generateNames('wild-cherry', 'oat').descriptive, 'Wild Cherry Oat Pilk');
});

test('every combination produces unique, non-empty names', () => {
  for (const p of PEPSI_TYPES) {
    for (const m of MILK_TYPES) {
      const names = generateNames(p.id, m.id);
      assert.ok(names.primary.length > 0);
      assert.equal(names.alternatives.length, 5, `${p.id}+${m.id}`);
      const all = [names.primary, names.descriptive, ...names.alternatives];
      assert.equal(new Set(names.alternatives).size, names.alternatives.length);
      assert.ok(!names.alternatives.includes(names.primary));
      assert.ok(all.every((n) => n.trim() === n && !n.includes('  ')));
    }
  }
});

test('nicknames are deterministic per seed and change when shuffled', () => {
  const a = generateNames('diet', 'oat', { seed: 1 }).alternatives;
  const b = generateNames('diet', 'oat', { seed: 1 }).alternatives;
  const c = generateNames('diet', 'oat', { seed: 2 }).alternatives;
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('custom names override the generated one', () => {
  assert.equal(displayName('diet', 'oat', {}), 'Doat');
  assert.equal(displayName('diet', 'oat', { [blendKey('diet', 'oat')]: 'Oatmeal Cola' }), 'Oatmeal Cola');
});

test('unknown types throw', () => {
  assert.throws(() => generateNames('coke', 'whole'), /Unknown Pepsi type/);
  assert.throws(() => generateNames('pepsi', 'goat'), /Unknown milk type/);
});
