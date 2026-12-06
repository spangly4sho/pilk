/**
 * Pepsi and milk varieties.
 *
 * This module is shared by the Node server and the browser UI (served at
 * /shared/catalog.js), so it must stay free of Node-only APIs.
 *
 * Naming fields
 *   prefix – words used in the plain descriptive name   ("Diet" -> "Diet Pilk")
 *   head   – (Pepsi) replaces the "P" in Pilk            ("D"    -> "Dilk")
 *   tail   – (milk) replaces the "ilk" in Pilk           ("oat"  -> "Poat")
 *   short  – (milk) qualifier put in front of the blend  ("Skim" -> "Skim Dilk")
 *   fuse   – (milk) glue `short` onto the blend          ("Choco" -> "Chocodilk")
 *   flair  – fun adjectives for generated nicknames
 *
 * Matching fields (used by the server to recognise store products)
 *   search – product-search terms sent to the store
 *   all    – every pattern must match the product's brand + description
 *   none   – no pattern may match it
 */

const PEPSI = /pepsi/;
const NOT_A_DRINK =
  /syrup|drink mix|\bmix\b|concentrate|sodastream|water enhancer|\bpods?\b|\bmugs?\b|gift|ornament|candy|\bgum\b|sauce|bbq|marinade|cake|cookie|jerky|popcorn|shirt|\bhat\b|variety/;
const PEPSI_FLAVORS =
  /cherry|vanilla|mango|lime|lemon|peach|berr|apple|pumpkin|caramel|ginger|cream|nitro|\bblue\b|fire|holiday|starry|\bmax\b|colada|citrus|orange|pineapple|cinnamon|swirl/;

export const PEPSI_TYPES = [
  {
    id: 'pepsi',
    label: 'Pepsi',
    prefix: '',
    head: 'P',
    color: '#2b170c',
    fizz: 1, // bubble rate in the glass animation (1 = regular Pepsi)
    flair: ['Classic', 'Original', 'OG', 'Bubbly'],
    search: ['pepsi'],
    all: [PEPSI],
    none: [
      /diet|zero|caffeine|real sugar|made with sugar|cane sugar|throwback|mtn|mountain dew|starbucks|lipton/,
      PEPSI_FLAVORS,
      NOT_A_DRINK,
    ],
  },
  {
    id: 'diet',
    label: 'Diet Pepsi',
    prefix: 'Diet',
    head: 'D',
    color: '#30190d',
    fizz: 1.15,
    flair: ['Slim', 'Svelte', 'Lite', 'Trim'],
    search: ['diet pepsi'],
    all: [/diet pepsi|pepsi diet/],
    none: [/caffeine|zero/, PEPSI_FLAVORS, NOT_A_DRINK],
  },
  {
    id: 'zero-sugar',
    label: 'Pepsi Zero Sugar',
    prefix: 'Zero Sugar',
    head: 'Z',
    color: '#1f1109',
    fizz: 1.2,
    flair: ['Zero-G', 'Zen', 'Featherweight', 'Guilt-Free'],
    search: ['pepsi zero sugar'],
    all: [PEPSI, /\bzero\b/],
    none: [/caffeine|diet/, PEPSI_FLAVORS, NOT_A_DRINK],
  },
  {
    id: 'wild-cherry',
    label: 'Pepsi Wild Cherry',
    prefix: 'Wild Cherry',
    head: 'Ch',
    color: '#4a1218',
    fizz: 1.05,
    flair: ['Wild', 'Orchard', 'Ruby', 'Cherry Bomb'],
    search: ['pepsi wild cherry'],
    all: [PEPSI, /cherry/],
    none: [/diet|zero|vanilla/, NOT_A_DRINK],
  },
  {
    id: 'vanilla',
    label: 'Pepsi Vanilla',
    prefix: 'Vanilla',
    head: 'V',
    color: '#3d2614',
    fizz: 0.95,
    flair: ['Velvet', 'Smooth', 'Silky', 'Creamsicle'],
    search: ['pepsi vanilla'],
    all: [PEPSI, /vanilla/],
    none: [/diet|zero|cherry/, NOT_A_DRINK],
  },
  {
    id: 'mango',
    label: 'Pepsi Mango',
    prefix: 'Mango',
    head: 'Mang',
    color: '#4b2a0d',
    fizz: 1,
    flair: ['Tropical', 'Sunset', 'Island', 'Golden'],
    search: ['pepsi mango'],
    all: [PEPSI, /mango/],
    none: [/diet|zero/, NOT_A_DRINK],
  },
  {
    id: 'caffeine-free',
    label: 'Caffeine Free Pepsi',
    prefix: 'Caffeine-Free',
    head: 'Zz',
    color: '#3a2211',
    fizz: 1,
    flair: ['Sleepy', 'Bedtime', 'Mellow', 'Midnight'],
    search: ['caffeine free pepsi'],
    all: [PEPSI, /caffeine[\s-]*free/],
    none: [/diet|zero/, PEPSI_FLAVORS, NOT_A_DRINK],
  },
  {
    id: 'real-sugar',
    label: 'Pepsi Made with Real Sugar',
    prefix: 'Real Sugar',
    head: 'Sw',
    color: '#2e1a0e',
    fizz: 1.05,
    flair: ['Throwback', 'Vintage', 'Retro', 'Heritage'],
    search: ['pepsi real sugar'],
    all: [PEPSI, /real sugar|made with sugar|cane sugar/],
    none: [/diet|zero/, PEPSI_FLAVORS, NOT_A_DRINK],
  },
  {
    id: 'nitro',
    label: 'Nitro Pepsi',
    prefix: 'Nitro',
    head: 'N',
    color: '#3f2817',
    fizz: 1.6,
    flair: ['Foamy', 'Draft', 'Velvet-Head', 'Cascading'],
    search: ['nitro pepsi'],
    all: [PEPSI, /nitro/],
    none: [NOT_A_DRINK],
  },
];

const NOT_MILK =
  /creamer|\bcream\b|half\s*(&|and)\s*half|whipping|yogh?urt|kefir|cheese|mozzarella|ricotta|cottage|butter|powder|dry milk|evaporated|condensed|cereal|cookie|candy|\bbars?\b|pudding|syrup|\bmix\b|latte|coffee|shake|nog|goat|soap|lotion|\bbath\b|formula|toddler|infant|bread|biscuit/;
const PLANT =
  /\b(oats?|almond|soy|coconut|cashew|rice|pea|plant|hemp|macadamia|flax)\b|oatmilk|almondmilk|soymilk/;
const FLAVORED = /chocolate|strawberry|vanilla|banana|caramel|cocoa/;
const LACTOSE_FREE = /lactose[\s-]*free|lactaid/;
const MILK = /milk/;

export const MILK_TYPES = [
  {
    id: 'whole',
    label: 'Whole Milk',
    prefix: '',
    tail: 'ilk',
    short: '',
    color: '#fbf7ee',
    flair: ['Creamy', 'Farmhouse', 'Full-Bodied', 'Dairy-Fresh'],
    search: ['whole milk'],
    all: [/\bwhole\b/, MILK],
    none: [NOT_MILK, PLANT, FLAVORED, LACTOSE_FREE],
  },
  {
    id: 'reduced-fat',
    label: '2% Milk',
    prefix: '2%',
    tail: 'ilk',
    short: '2%',
    color: '#f8f5ef',
    flair: ['Balanced', 'Everyday', 'Easygoing', 'Middle-Path'],
    search: ['2% milk'],
    all: [/\b2\s*%|reduced[\s-]*fat/, MILK],
    none: [NOT_MILK, PLANT, FLAVORED, LACTOSE_FREE],
  },
  {
    id: 'low-fat',
    label: '1% Milk',
    prefix: '1%',
    tail: 'ilk',
    short: '1%',
    color: '#f4f3ef',
    flair: ['Light', 'Breezy', 'Lean', 'Airy'],
    search: ['1% milk'],
    all: [/\b1\s*%|low[\s-]*fat|lowfat/, MILK],
    none: [NOT_MILK, PLANT, FLAVORED, LACTOSE_FREE],
  },
  {
    id: 'skim',
    label: 'Skim Milk',
    prefix: 'Skim',
    tail: 'ilk',
    short: 'Skim',
    color: '#eef1f2',
    flair: ['Skinny', 'Crisp', 'Featherlight', 'Ghostly'],
    search: ['skim milk', 'fat free milk'],
    all: [/\bskim\b|fat[\s-]*free|non[\s-]?fat/, MILK],
    none: [NOT_MILK, PLANT, FLAVORED, LACTOSE_FREE],
  },
  {
    id: 'chocolate',
    label: 'Chocolate Milk',
    prefix: 'Chocolate',
    tail: 'ilk',
    short: 'Choco',
    fuse: true,
    color: '#7a4b2c',
    flair: ['Cocoa', 'Fudgy', 'Brownie', 'Double-Dutch'],
    search: ['chocolate milk'],
    all: [/chocolate/, MILK],
    none: [NOT_MILK, PLANT, /milk chocolate|truffle|morsel|bites|pretzel|almonds/],
  },
  {
    id: 'lactose-free',
    label: 'Lactose-Free Milk',
    prefix: 'Lactose-Free',
    tail: 'ilk',
    short: 'Lacto-Free',
    color: '#faf6ec',
    flair: ['Gentle', 'Tummy-Safe', 'Easy-Going', 'Kind'],
    search: ['lactose free milk'],
    all: [LACTOSE_FREE, MILK],
    none: [NOT_MILK, PLANT, FLAVORED],
  },
  {
    id: 'oat',
    label: 'Oat Milk',
    prefix: 'Oat',
    tail: 'oat',
    short: '',
    color: '#efe2c4',
    flair: ['Barista', 'Harvest', 'Oaty', 'Golden-Field'],
    search: ['oat milk', 'oatmilk'],
    all: [/\boat\s*milk|oatmilk|oat beverage|oat drink/],
    none: [NOT_MILK, FLAVORED],
  },
  {
    id: 'almond',
    label: 'Almond Milk',
    prefix: 'Almond',
    tail: 'almond',
    short: '',
    color: '#efe4d2',
    flair: ['Nutty', 'Marzipan', 'Orchard', 'Toasty'],
    search: ['almond milk'],
    all: [/almond\s*milk|almondmilk|almond beverage/],
    none: [NOT_MILK, FLAVORED],
  },
  {
    id: 'soy',
    label: 'Soy Milk',
    prefix: 'Soy',
    tail: 'oy',
    short: '',
    color: '#f3ecd6',
    flair: ['Silken', 'Zen Garden', 'Edamame', 'Smooth-Talking'],
    search: ['soy milk', 'soymilk'],
    all: [/soy\s*milk|soymilk|soy beverage/],
    none: [NOT_MILK, FLAVORED],
  },
];

/** The original: regular Pepsi + whole milk. */
export const BASE_BLEND = Object.freeze({ pepsi: 'pepsi', milk: 'whole' });

export function getPepsiType(id) {
  return PEPSI_TYPES.find((t) => t.id === id) ?? null;
}

export function getMilkType(id) {
  return MILK_TYPES.find((t) => t.id === id) ?? null;
}

export function productText(product) {
  return `${product.brand ?? ''} ${product.description ?? ''}`.toLowerCase().replace(/\s+/g, ' ');
}

/** True when a store product is the given Pepsi or milk type. */
export function matchesType(type, product) {
  const text = productText(product);
  return type.all.every((re) => re.test(text)) && !type.none.some((re) => re.test(text));
}
