/**
 * Verify an asset folder against what the auction renderer expects.
 *
 *   node scripts/check-auction-assets.js                      # uses AUCTION_ASSET_DIR or ./assets
 *   node scripts/check-auction-assets.js --assets /path/to/assets --strict 1
 *
 * Expected layout (paths come from AUCTION_CONFIG and the item definitions):
 *   auction/board-background.png  >= grid size (1280x1024), scaled to cover
 *   auction/unknown.png           128x128 tile for hidden items
 *   rarity/<rarity>.png           small badge (<= 128px), one per rarity
 *   <item.image>                  one per item definition; aspect ratio should match the footprint
 *   emoji items (renderMode "emoji") must be 1x1 and 128x128
 *
 * Missing files do not break the bot (placeholders are drawn), but this lists every gap.
 * Exit code is 1 with --strict when anything is missing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { AUCTION_CONFIG } from '../src/modules/auction/core/config.js';
import { RARITIES, buildPlaceholderPool } from '../src/modules/auction/core/pool.js';

function parseArgs(argv) {
  const out = { assets: process.env.AUCTION_ASSET_DIR ?? 'assets', strict: 0 };
  for (let i = 0; i < argv.length; i += 2) {
    const raw = argv[i + 1];
    out[argv[i].replace(/^--/, '')] = Number.isNaN(Number(raw)) ? raw : Number(raw);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const root = path.resolve(args.assets);
const missing = [];
const warnings = [];
let ok = 0;

async function inspect(rel, check) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    missing.push(rel);
    return;
  }
  try {
    const img = await loadImage(full);
    ok++;
    const warning = check?.(img);
    if (warning) warnings.push(`${rel}: ${warning}`);
  } catch (err) {
    missing.push(`${rel} (unreadable: ${err.message})`);
  }
}

const { columns, rows, cellSize } = AUCTION_CONFIG.grid;

await inspect('auction/board-background.png', img =>
  img.width < columns * cellSize || img.height < rows * cellSize
    ? `${img.width}x${img.height} is smaller than the board (${columns * cellSize}x${rows * cellSize})`
    : null);

await inspect('auction/unknown.png', img =>
  img.width !== cellSize || img.height !== cellSize ? `${img.width}x${img.height}, expected ${cellSize}x${cellSize}` : null);

for (const rarity of RARITIES) {
  await inspect(`rarity/${rarity}.png`, img =>
    Math.max(img.width, img.height) > 128 ? `${img.width}x${img.height} is larger than 128px for a badge` : null);
}

// NOTE: swap buildPlaceholderPool() for the authored item table once it exists.
const pool = buildPlaceholderPool();
for (const def of pool.definitions) {
  await inspect(def.image, img => {
    if (def.renderMode === 'emoji') {
      return def.width === 1 && def.height === 1 && img.width === cellSize && img.height === cellSize
        ? null
        : `emoji items must be 1x1 and ${cellSize}x${cellSize} (got footprint ${def.width}x${def.height}, image ${img.width}x${img.height})`;
    }
    const expected = def.width / def.height;
    const actual = img.width / img.height;
    return Math.abs(actual - expected) / expected > 0.05
      ? `aspect ${actual.toFixed(2)} does not match footprint ${def.width}x${def.height} (${expected.toFixed(2)})`
      : null;
  });
}

const total = ok + missing.length;
console.log(`Asset directory: ${root}`);
console.log(`Found ${ok}/${total} expected files, ${missing.length} missing, ${warnings.length} warnings.`);
if (missing.length) {
  console.log('\nMissing:');
  for (const m of missing.slice(0, 30)) console.log(`  - ${m}`);
  if (missing.length > 30) console.log(`  ... and ${missing.length - 30} more`);
}
if (warnings.length) {
  console.log('\nWarnings:');
  for (const w of warnings.slice(0, 30)) console.log(`  - ${w}`);
  if (warnings.length > 30) console.log(`  ... and ${warnings.length - 30} more`);
}
if (args.strict && missing.length > 0) process.exit(1);
