/**
 * Render a sample auction board to a PNG for visual checks.
 *
 *   node scripts/preview-auction-board.js --tier gold --seed 3 --rounds 3 --out output/preview.png
 *   node scripts/preview-auction-board.js --assets /path/to/assets --final 1
 *
 * --rounds N   reveal as if N rounds had started (0 = everything hidden)
 * --final 1    run to settlement (Final Unveil, swapped items highlighted)
 * --assets DIR asset directory (default: AUCTION_ASSET_DIR or ./assets); missing files use placeholders
 */
import fs from 'node:fs';
import path from 'node:path';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import {
  createAuction, startRound, runBotBids, endBidding, resolveAuction, getPublicView,
} from '../src/modules/auction/core/engine.js';
import { createBoardRenderer } from '../src/modules/auction/renderer/board-renderer.js';

function parseArgs(argv) {
  const out = { tier: 'bronze', seed: 1, rounds: 3, final: 0, out: 'output/auction-preview.png' };
  for (let i = 0; i < argv.length; i += 2) {
    const raw = argv[i + 1];
    out[argv[i].replace(/^--/, '')] = Number.isNaN(Number(raw)) ? raw : Number(raw);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const ctx = createAuctionContext();
const rng = createRng(`preview:${args.seed}`);
const state = createAuction({
  id: 'preview', tier: args.tier, ctx, rng,
  humans: [{ id: 'you', name: 'You', luck: args.final ? 3 : 0, funds: 1e6 }],
});

for (let r = 1; r <= (args.final ? 5 : args.rounds); r++) {
  startRound(ctx, state);
  runBotBids(ctx, state, rng);
  if (endBidding(ctx, state).done) break;
}
if (args.final) {
  if (state.phase === 'bidding') endBidding(ctx, state);
  resolveAuction(ctx, state, rng);
}

const renderer = createBoardRenderer({ ctx, ...(args.assets ? { assetDir: args.assets } : {}) });
const view = { id: 'preview', auction: getPublicView(ctx, state, 'you') };
const result = await renderer.render(view);
if (!result) throw new Error('Renderer unavailable (is @napi-rs/canvas installed?)');

fs.mkdirSync(path.dirname(args.out), { recursive: true });
fs.writeFileSync(args.out, result.buffer);
const revealed = view.auction.board.items.filter(i => i.revealed).length;
console.log(`wrote ${args.out} (${result.buffer.length} bytes), ${revealed}/${view.auction.board.items.length} items revealed, assets: ${JSON.stringify(renderer.stats())}`);
