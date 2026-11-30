// Syntax / import smoke-test for Phase 3 modules.
// Runs module parsing without connecting to Discord.

import { parseCurrencyInput, parseBarterInput } from '../src/modules/gt-billboard/offer-builder.js';
import { toWL, formatWL, formatListingPrice, formatQuantity } from '../src/modules/gt-billboard/database.js';

let pass = 0;
let fail = 0;

function assert(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) {
    console.log(`  expected: ${JSON.stringify(expected)}`);
    console.log(`  got:      ${JSON.stringify(actual)}`);
    fail++;
  } else {
    pass++;
  }
}

// ── parseCurrencyInput ──────────────────────────────────────────────────────

assert('blank → []',           parseCurrencyInput(''),          []);
assert('none → []',            parseCurrencyInput('none'),      []);
assert('50 WL',                parseCurrencyInput('50 WL'),     [{ currency: 'WL', amount: 50 }]);
assert('1 DL',                 parseCurrencyInput('1 DL'),      [{ currency: 'DL', amount: 1 }]);
assert('2 BGL',                parseCurrencyInput('2 BGL'),     [{ currency: 'BGL', amount: 2 }]);
assert('1 DL + 20 WL',         parseCurrencyInput('1 DL + 20 WL'),
  [{ currency: 'DL', amount: 1 }, { currency: 'WL', amount: 20 }]);
assert('garbage → null',       parseCurrencyInput('50 coins'),  null);
assert('case-insensitive wl',  parseCurrencyInput('50 wl'),     [{ currency: 'WL', amount: 50 }]);

// ── parseBarterInput ────────────────────────────────────────────────────────

assert('blank → []',           parseBarterInput(''),            []);
assert('single item',          parseBarterInput('Diamond Lock: 1'), [{ name: 'Diamond Lock', quantity: 1 }]);
assert('two items',            parseBarterInput('Dirt: 50\nGrass: 10'),
  [{ name: 'Dirt', quantity: 50 }, { name: 'Grass', quantity: 10 }]);
assert('colon in name uses last colon', parseBarterInput('Item: A: 5'), [{ name: 'Item: A', quantity: 5 }]);
assert('zero qty → null',      parseBarterInput('Dirt: 0'),     null);
assert('no colon → null',      parseBarterInput('Dirt 50'),     null);

// ── toWL / formatWL ─────────────────────────────────────────────────────────

assert('toWL WL',   toWL(50, 'WL'),   50);
assert('toWL DL',   toWL(1, 'DL'),    100);
assert('toWL BGL',  toWL(1, 'BGL'),   10000);
assert('formatWL 0',       formatWL(0),    '0 WL');
assert('formatWL 50',      formatWL(50),   '50 WL');
assert('formatWL 150',     formatWL(150),  '1 DL + 50 WL');
assert('formatWL 10000',   formatWL(10000),'1 BGL');
assert('formatWL 10150',   formatWL(10150),'1 BGL + 1 DL + 50 WL');

// ── formatListingPrice / formatQuantity ──────────────────────────────────────

assert('formatListingPrice open', formatListingPrice({ pricing_mode: 'open' }), 'Open offer');
assert('formatListingPrice per item', formatListingPrice({ pricing_mode: 'wl_per_item', price_amount: 5, price_currency: 'WL' }), '5 WL / item');
assert('formatListingPrice per wl',  formatListingPrice({ pricing_mode: 'per_wl', price_amount: 2 }), '2 items / 1 WL');
assert('formatQuantity tons',    formatQuantity({ is_tons: 1 }), 'tons');
assert('formatQuantity number',  formatQuantity({ is_tons: 0, quantity: 100 }), '100');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
