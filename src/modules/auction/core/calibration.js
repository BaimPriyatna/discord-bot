import { generateBoard } from './board.js';
import { buildPublicSnapshot, expectedValue } from './public-info.js';

/**
 * Measure how far the public expected value drifts from the true value of boards that survive the
 * band / max-share rules. `suggested` is the valueCalibration to put in the tier config.
 * Run this after changing the item table, rarity weights or value bands.
 */
export function measureCalibration(ctx, tier, { n = 1500, rng }) {
  let sumExpected = 0;
  let sumTrue = 0;

  for (let i = 0; i < n; i++) {
    const board = generateBoard({ tier, rng, ctx });
    const snapshot = buildPublicSnapshot({ tier, round: 0, board }, ctx.pool);
    sumExpected += expectedValue(snapshot, ctx.stats);
    sumTrue += board.items.reduce((s, it) => s + ctx.pool.byId.get(it.itemId).value, 0);
  }

  const calibration = ctx.stats.calibration(tier);
  const uncalibratedExpected = sumExpected / calibration;
  return {
    bias: sumExpected / sumTrue - 1,
    meanExpected: sumExpected / n,
    meanTrue: sumTrue / n,
    suggested: Math.round((sumTrue / uncalibratedExpected) * 1000) / 1000,
  };
}
