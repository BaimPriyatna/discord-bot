import { describe, it, expect } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { createAuction, startRound, placeBid, endBidding, getPublicView } from '../src/modules/auction/core/engine.js';
import { applyFinalUnveil } from '../src/modules/auction/core/luck.js';
import { generateBoard } from '../src/modules/auction/core/board.js';
import { createBoardRenderer } from '../src/modules/auction/renderer/board-renderer.js';

const ctx = createAuctionContext();

async function pixelAt(buffer, x, y) {
  const img = await loadImage(buffer);
  const canvas = createCanvas(img.width, img.height);
  const g = canvas.getContext('2d');
  g.drawImage(img, 0, 0);
  const [r, gg, b] = g.getImageData(x, y, 1, 1).data;
  return [r, gg, b];
}

describe('auction partial reveals & round visibility', () => {
  it('progressively reveals size, rarity, and full without re-picking full items', () => {
    const rng = createRng('progressive-1');
    const state = createAuction({
      id: 'p1', tier: 'gold', ctx, rng, humans: [{ id: 'u1', name: 'U1', luck: 0, funds: 1e6 }],
    });

    // Initial board is completely hidden.
    const v0 = getPublicView(ctx, state, 'u1');
    expect(v0.board.items.every(i => !i.sizeRevealed && !i.rarityRevealed && !i.revealed)).toBe(true);
    expect(v0.board.items.every(i => i.x === undefined && i.w === undefined)).toBe(true);

    const seenFull = new Set();
    for (let r = 1; r <= 5; r++) {
      const res = startRound(ctx, state, rng);
      for (const step of res.newlyRevealed) {
        expect(seenFull.has(step.idx)).toBe(false);
        if (step.type === 'full') seenFull.add(step.idx);
      }
      state.phase = 'ended';
    }

    const v5 = getPublicView(ctx, state, 'u1');
    const revealedItems = v5.board.items.filter(i => i.revealSeq !== null);
    const seqs = revealedItems.map(i => i.revealSeq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i));
  });

  it('keeps mythic items less likely to reveal in early rounds', () => {
    let mythicEarly = 0;
    let mythicTotal = 0;
    let nonMythicEarly = 0;
    let nonMythicTotal = 0;

    for (let s = 0; s < 30; s++) {
      const rng = createRng(`mythic-${s}`);
      const state = createAuction({
        id: `m-${s}`, tier: 'gold', ctx, rng, humans: [{ id: 'u1', name: 'U1', luck: 0, funds: 1e6 }],
      });
      startRound(ctx, state, rng);
      for (const it of state.board.items) {
        const def = ctx.pool.byId.get(it.itemId);
        const touched = it.sizeRevealed || it.rarityRevealed || it.revealed;
        if (def.rarity === 'mythic') {
          mythicTotal++;
          if (touched) mythicEarly++;
        } else {
          nonMythicTotal++;
          if (touched) nonMythicEarly++;
        }
      }
    }

    expect(mythicTotal).toBeGreaterThan(0);
    expect(mythicEarly / mythicTotal).toBeLessThan(nonMythicEarly / nonMythicTotal);
  });

  it('Final Unveil never swaps an item whose rarity was already revealed', () => {
    const rng = createRng('unveil-rarity');
    const state = createAuction({
      id: 'u-1', tier: 'gold', ctx, rng, humans: [{ id: 'u1', name: 'U1', luck: 100, funds: 1e6 }],
    });
    for (let r = 1; r <= 3; r++) {
      startRound(ctx, state, rng);
      state.phase = 'ended';
    }
    const rarityHinted = new Set(state.board.items.filter(i => i.rarityRevealed && !i.revealed).map(i => i.idx));
    const swaps = applyFinalUnveil({ state, pool: ctx.pool, rng, config: ctx.config, luck: 100 });
    for (const sw of swaps) {
      expect(rarityHinted.has(sw.idx)).toBe(false);
    }
  });

  it('draws rarity-only reveal on a single grid cell without revealing size or tag', async () => {
    const renderer = createBoardRenderer({ ctx, assetDir: 'nonexistent-dir', logger: { warn() {} } });
    const CELL = ctx.config.grid.cellSize;
    const view = {
      id: 'r-only',
      kind: 'auction',
      status: 'active',
      auction: {
        board: {
          cols: 12,
          rows: 10,
          items: [
            {
              idx: 0,
              revealSeq: 0,
              sizeRevealed: false,
              rarityRevealed: true,
              revealed: false,
              rarity: 'mythic',
              rarityCell: { x: 2, y: 3 },
            },
          ],
        },
        result: null,
      },
    };

    const { buffer } = await renderer.render(view);
    const cellCenter = await pixelAt(buffer, 2 * CELL + CELL / 2, 3 * CELL + CELL / 2);
    const emptyCellCenter = await pixelAt(buffer, 0 * CELL + CELL / 2, 0 * CELL + CELL / 2);
    expect(cellCenter).not.toEqual(emptyCellCenter);
  });

  it('supports early win in rounds 1-4', () => {
    const rng = createRng('early-win');
    const state = createAuction({
      id: 'ew-1', tier: 'bronze', ctx, rng, humans: [{ id: 'u1', name: 'U1', luck: 0, funds: 1e6 }],
    });
    startRound(ctx, state, rng);
    const res = placeBid(ctx, state, 'u1', 5000);
    expect(res.ok).toBe(true);
    const end = endBidding(ctx, state);
    expect(end.done).toBe(true);
    expect(end.reason).toBe('early_win');
    expect(state.earlyWin.round).toBe(1);
  });

  it('mythic board occurrence varies per board (0 or 1+) while respecting tier', () => {
    const countMythicBoards = (tier, n = 40) => {
      let withMythic = 0;
      let withoutMythic = 0;
      for (let i = 0; i < n; i++) {
        const board = generateBoard({ tier, rng: createRng(`m-tier-${tier}-${i}`), ctx });
        const hasMythic = board.items.some(it => ctx.pool.byId.get(it.itemId).rarity === 'mythic');
        if (hasMythic) withMythic++;
        else withoutMythic++;
      }
      return { withMythic, withoutMythic };
    };

    const bronze = countMythicBoards('bronze', 40);
    const silver = countMythicBoards('silver', 40);
    const gold = countMythicBoards('gold', 40);

    expect(gold.withoutMythic).toBeGreaterThan(0);
    expect(gold.withMythic).toBeGreaterThan(0);
    expect(silver.withoutMythic).toBeGreaterThan(0);
    expect(silver.withMythic).toBeGreaterThan(0);
    expect(gold.withMythic).toBeGreaterThan(bronze.withMythic);
  });

  it('positive luck upgrades epic-and-below items to legendary or mythic', () => {
    const rng = createRng('luck-upgrade');
    const state = createAuction({
      id: 'lu-1', tier: 'silver', ctx, rng, humans: [{ id: 'u1', name: 'U1', luck: 25, funds: 1e6 }],
    });
    const swaps = applyFinalUnveil({ state, pool: ctx.pool, rng, config: ctx.config, luck: 25 });
    expect(swaps.length).toBeGreaterThan(0);
    for (const sw of swaps) {
      const fromDef = ctx.pool.byId.get(sw.from);
      const toDef = ctx.pool.byId.get(sw.to);
      expect(['common', 'uncommon', 'rare', 'epic']).toContain(fromDef.rarity);
      expect(['legendary', 'mythic']).toContain(toDef.rarity);
    }
  });
});
