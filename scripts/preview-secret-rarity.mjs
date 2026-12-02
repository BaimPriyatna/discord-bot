/**
 * Preview script: renders an auction board with one forced secret rarity item.
 * Output: scripts/preview-secret-board.png
 *
 * The authored pool has no secret-tier items yet, so a preview-only secret definition
 * is injected (borrowing an existing item's artwork) to exercise the crystal border
 * and rarity hint rendering.
 *
 * Usage: node scripts/preview-secret-rarity.mjs
 */

import { createCanvas, loadImage } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAuctionContext, sizeKey } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { generateBoard } from '../src/modules/auction/core/board.js';
import { boardPixelSize } from '../src/modules/auction/renderer/layout.js';
import { createBoardRenderer } from '../src/modules/auction/renderer/board-renderer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetDir = path.resolve(__dirname, '../assets');
const outPath = path.resolve(__dirname, 'preview-secret-board.png');

const ctx = createAuctionContext();

// Generate a gold board (highest mythic odds, easier to get a valid board fast).
let board;
for (let seed = 0; seed < 500; seed++) {
  try {
    const candidate = generateBoard({ tier: 'gold', rng: createRng(`preview-${seed}`), ctx });
    // Prefer a board where the largest tile is NOT at x=0,y=0 so the border isn't edge-clipped.
    const largest = candidate.items.reduce((a, b) => (a.w * a.h >= b.w * b.h ? a : b));
    if (!board || (largest.x > 0 && largest.y > 0)) {
      board = candidate;
      if (largest.x > 0 && largest.y > 0) break;
    }
  } catch {
    // keep trying
  }
}

if (!board) throw new Error('Could not generate a valid board after 500 seeds.');

// Find the largest footprint item (most visually impressive for the secret border).
let largestArea = 0;
let largestIdx = 0;
for (const item of board.items) {
  const area = item.w * item.h;
  if (area > largestArea) { largestArea = area; largestIdx = item.idx; }
}
const target = board.items[largestIdx];

// Inject a preview-only secret definition for that footprint, borrowing existing art.
const secretDef = Object.freeze({
  id: `secret_preview_${sizeKey(target.w, target.h)}`,
  name: 'Secret Relic (preview)',
  image: 'items/images/royal_astrolabe.png',
  value: 1000,
  rarity: 'secret',
  width: target.w,
  height: target.h,
  renderMode: 'image',
});
ctx.pool.byId.set(secretDef.id, secretDef);
ctx.pool.bySize.get(sizeKey(target.w, target.h)).get('secret').push(secretDef);

// Build a revealed view: attach item definitions to each board slot.
const revealedBoard = {
  ...board,
  items: board.items.map(item => {
    const isSecret = item.idx === largestIdx;
    const def = isSecret
      ? secretDef
      : ctx.pool.byId.get(item.itemId);
    return {
      ...item,
      revealed: true,
      rarity: def.rarity,
      item: { id: def.id, rarity: def.rarity },
    };
  }),
};

const view = {
  id: 'preview',
  auction: {
    board: revealedBoard,
    result: null,
  },
};

const renderer = createBoardRenderer({
  ctx,
  assetDir,
  loadCanvas: () => ({ createCanvas, loadImage }),
});

const result = await renderer.render(view);
if (!result) throw new Error('Renderer returned null — canvas unavailable?');

writeFileSync(outPath, result.buffer);
console.log(`Board rendered to: ${outPath}`);
console.log(`Secret item: idx=${largestIdx}, footprint=${target.w}x${target.h}`);
console.log(`Total items: ${board.items.length}`);
