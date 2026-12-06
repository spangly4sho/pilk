import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MILK_TYPES, PEPSI_TYPES, getMilkType, getPepsiType, matchesType } from '../src/shared/catalog.js';

const product = (description, brand = '') => ({ description, brand });
const pepsiMatches = (p) => PEPSI_TYPES.filter((t) => matchesType(t, p)).map((t) => t.id);
const milkMatches = (p) => MILK_TYPES.filter((t) => matchesType(t, p)).map((t) => t.id);

test('each Pepsi product matches exactly one Pepsi type', () => {
  const cases = {
    'Pepsi Cola Soda 12 Pack': 'pepsi',
    'Diet Pepsi Cola Soda': 'diet',
    'Pepsi Zero Sugar Cola': 'zero-sugar',
    'Pepsi Wild Cherry Cola Soda': 'wild-cherry',
    'Pepsi Vanilla Cola': 'vanilla',
    'Pepsi Mango Cola': 'mango',
    'Caffeine Free Pepsi Cola': 'caffeine-free',
    'Pepsi Made with Real Sugar Glass Bottles': 'real-sugar',
    'Nitro Pepsi Draft Cola': 'nitro',
  };
  for (const [description, id] of Object.entries(cases)) {
    assert.deepEqual(pepsiMatches(product(description, 'Pepsi')), [id], description);
  }
});

test('non-Pepsi products are not Pepsi', () => {
  assert.deepEqual(pepsiMatches(product('Mtn Dew Soda', 'Mountain Dew')), []);
  assert.deepEqual(pepsiMatches(product('Coca-Cola Classic', 'Coca-Cola')), []);
  assert.deepEqual(pepsiMatches(product('Pepsi Variety Pack', 'Pepsi')), []);
  // Concentrates for soda makers aren't a drink you can pour (seen in live Kroger results).
  assert.deepEqual(pepsiMatches(product('Sodastream® Pepsi® Zero Sugar Drink Mix', 'SodaStream')), []);
  assert.deepEqual(pepsiMatches(product('Pepsi Cola Syrup Concentrate', 'Pepsi')), []);
});

test('each milk product matches exactly one milk type', () => {
  const cases = {
    'Kroger Vitamin D Whole Milk': 'whole',
    '2% Reduced Fat Milk': 'reduced-fat',
    '1% Low Fat Milk': 'low-fat',
    'Fat Free Skim Milk': 'skim',
    'Chocolate Milk': 'chocolate',
    '1% Lowfat Chocolate Milk': 'chocolate',
    'Lactaid Lactose Free Whole Milk': 'lactose-free',
    'Oatly Original Oatmilk': 'oat',
    'Unsweetened Almond Milk': 'almond',
    'Silk Soy Milk Original': 'soy',
  };
  for (const [description, id] of Object.entries(cases)) {
    assert.deepEqual(milkMatches(product(description)), [id], description);
  }
});

test('things that mention milk but are not drinking milk are excluded', () => {
  for (const description of [
    'Whole Milk Plain Yogurt',
    'Half & Half',
    'Whole Milk Mozzarella Cheese',
    'Buttermilk',
    'Nestle Milk Chocolate Bar',
    'Oat Milk Coffee Creamer',
    'Evaporated Milk',
    'Hershey Chocolate Syrup',
  ]) {
    assert.deepEqual(milkMatches(product(description)), [], description);
  }
});

test('lookups', () => {
  assert.equal(getPepsiType('diet').label, 'Diet Pepsi');
  assert.equal(getMilkType('oat').label, 'Oat Milk');
  assert.equal(getPepsiType('coke'), null);
});
