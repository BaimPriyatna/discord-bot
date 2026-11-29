/**
 * items.dat parser — extracts item names and farmable status.
 * Based on the reference implementation at:
 *   https://github.com/houzeyhoo/gt-itemsdat-exporter
 *
 * Usage:
 *   node scripts/parse-items-dat.js [path/to/items.dat]
 *
 * Outputs to data/gt-catalog/items.json
 */

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DAT = 'C:\\Users\\user\\AppData\\Local\\Growtopia\\cache\\items.dat';
const OUTPUT_PATH = 'data/gt-catalog/items.json';
const XOR_KEY     = 'PBG892FXX982ABC*';

const buf     = fs.readFileSync(process.argv[2] || DEFAULT_DAT);
let   offset  = 0;

function u8()  { return buf[offset++]; }
function u16() { const v = buf.readUInt16LE(offset); offset += 2; return v; }
function u32() { const v = buf.readUInt32LE(offset); offset += 4; return v; }
function i32() { const v = buf.readInt32LE(offset);  offset += 4; return v; }
function skip(n) { offset += n; }

function readString() {
  const len = u16();
  const val = buf.subarray(offset, offset + len).toString('utf8');
  offset += len;
  return val;
}

function skipString() {
  const len = u16();
  offset += len;
}

function decryptName(raw, itemId) {
  let out = '';
  for (let i = 0; i < raw.length; i++)
    out += String.fromCharCode(raw.charCodeAt(i) ^ XOR_KEY.charCodeAt((itemId + i) % XOR_KEY.length));
  return out;
}

// ── Header ───────────────────────────────────────────────────────────────────

const version   = u16();
const itemCount = u32();
// No hash string in the header (it was removed in later versions)

console.log(`[parser] version=${version}  items=${itemCount}`);

// ── Parse items ───────────────────────────────────────────────────────────────

const items    = [];

for (let i = 0; i < itemCount; i++) {
  const id = u32();

  if (id !== i) {
    console.error(`[parser] ID mismatch at index ${i}: got ${id}, offset=${offset-4}`);
    break;
  }

  skip(2); // Properties (flags)
  skip(1); // Type
  skip(1); // Material

  // Name (XOR encrypted v3+)
  const nameLen   = u16();
  const rawName   = buf.subarray(offset, offset + nameLen).toString('binary');
  const name      = version >= 3 ? decryptName(rawName, i) : rawName;
  offset += nameLen;

  skipString(); // FilePath
  skip(4);      // FileHash
  skip(1);      // VisualType
  skip(4);      // CookTime
  skip(1);      // TexX
  skip(1);      // TexY
  skip(1);      // StorageType
  skip(1);      // Layer
  skip(1);      // CollisionType
  skip(1);      // Hardness
  skip(4);      // RegenTime
  skip(1);      // ClothingType
  skip(2);      // Rarity
  skip(1);      // MaxHold
  skipString(); // AltFilePath
  skip(4);      // AltFileHash
  skip(4);      // AnimMs

  if (version >= 4) {
    skipString(); // PetName
    skipString(); // PetPrefix
    skipString(); // PetSuffix
  }

  if (version >= 5) {
    skipString(); // PetAbility
  }

  // Seed / tree coords
  skip(1); // SeedBase
  skip(1); // SeedOver
  skip(1); // TreeBase
  skip(1); // TreeOver
  skip(4); // BgCol
  skip(4); // FgCol
  skip(2); // Seed1
  skip(2); // Seed2

  const bloomTime = i32(); // BloomTime (> 0 = farmable)

  if (version >= 7) {
    skip(4);      // AnimType
    skipString(); // AnimString
  }

  if (version >= 8) {
    skipString(); // AnimTex
    skipString(); // AnimString2
    skip(4);      // DLayer1
    skip(4);      // DLayer2
  }

  if (version >= 9) {
    skip(2);  // Properties2
    skip(62); // unknown block
  }

  if (version >= 10) {
    skip(4); // TileRange
    skip(4); // PileRange
  }

  if (version >= 11) {
    skipString(); // CustomPunch
  }

  if (version >= 12) {
    skip(13); // unknown
  }

  if (version >= 13) {
    skip(4); // ClockDiv
  }

  if (version >= 14) {
    skip(4); // ParentId
  }

  if (version >= 15) {
    skip(25);     // unknown
    skipString(); // AltSitPath
  }

  if (version >= 16) {
    skipString(); // dynamic padding (string)
  }

  if (version >= 17) {
    skip(4);
  }

  if (version >= 18) {
    skip(4);
  }

  if (version >= 19) {
    skip(9);
  }

  if (version >= 21) {
    skip(2);
  }

  if (version >= 22) {
    skipString(); // Description
  }

  if (version >= 23) {
    skip(2); // Ingredient1
    skip(2); // Ingredient2
  }

  if (version >= 24) {
    skip(1);
  }

  // Versions > 24: unknown extra bytes.
  // Try to auto-detect: check if next u32 == i+1 (valid next item id).
  // If not, scan forward for the right boundary.
  if (version > 24 && i < itemCount - 1) {
    const expectedNext = i + 1;
    if (offset + 4 <= buf.length && buf.readUInt32LE(offset) !== expectedNext) {
      let found = false;
      for (let d = 1; d <= 128; d++) {
        if (offset + d + 4 > buf.length) break;
        if (buf.readUInt32LE(offset + d) === expectedNext) {
          offset += d;
          found = true;
          break;
        }
      }
      if (!found) {
        console.error(`[parser] Lost sync after item ${i}, offset=${offset}`);
        break;
      }
    }
  }

  const trimmedName = name.trim();
  if (trimmedName && !trimmedName.startsWith('null_item')) {
    items.push(trimmedName);
  }
}

// ── Report ────────────────────────────────────────────────────────────────────

const allItems = [...new Set(items)].sort((a, b) => a.localeCompare(b));

console.log(`[parser] Items parsed: ${items.length} / ${itemCount}`);
console.log(`[parser] Unique names: ${allItems.length}`);

console.log('[parser] First 15 items:');
allItems.slice(0, 15).forEach(n => console.log(`  ${n}`));

// ── Save ──────────────────────────────────────────────────────────────────────

fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, JSON.stringify({
  generated_at: new Date().toISOString(),
  source:       `items.dat v${version}`,
  count:        allItems.length,
  items:        allItems,
}, null, 2), 'utf8');

console.log(`[parser] Saved → ${OUTPUT_PATH}`);
