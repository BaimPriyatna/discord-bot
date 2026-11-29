import { RARITIES, sizeKey } from './pool.js';

function stopProbability(w, h) {
  const area = w * h;
  if (area <= 1) return 1;
  if (area <= 2) return 0.9;
  if (area <= 4) return 0.7;
  if (area <= 8) return 0.45;
  if (area <= 12) return 0.25;
  return 0.15;
}

/**
 * Recursive guillotine partition of the grid into rectangles with every side <= maxSide.
 * Guarantees full coverage and no overlap by construction.
 */
export function partitionGrid(rng, cols, rows, maxSide) {
  const leaves = [];
  const stack = [{ x: 0, y: 0, w: cols, h: rows }];

  while (stack.length > 0) {
    const r = stack.pop();
    const mustCutWidth = r.w > maxSide;
    const mustCutHeight = r.h > maxSide;
    let axis = null;

    if (mustCutWidth && mustCutHeight) axis = rng.int(2) === 0 ? 'v' : 'h';
    else if (mustCutWidth) axis = 'v';
    else if (mustCutHeight) axis = 'h';
    else if (r.w * r.h > 1 && rng.float() >= stopProbability(r.w, r.h)) {
      const canCutWidth = r.w >= 2;
      const canCutHeight = r.h >= 2;
      if (canCutWidth && canCutHeight) axis = rng.float() < r.w / (r.w + r.h) ? 'v' : 'h';
      else axis = canCutWidth ? 'v' : 'h';
    }

    if (!axis) {
      leaves.push(r);
    } else if (axis === 'v') {
      const cut = 1 + rng.int(r.w - 1);
      stack.push({ x: r.x, y: r.y, w: cut, h: r.h }, { x: r.x + cut, y: r.y, w: r.w - cut, h: r.h });
    } else {
      const cut = 1 + rng.int(r.h - 1);
      stack.push({ x: r.x, y: r.y, w: r.w, h: cut }, { x: r.x, y: r.y + cut, w: r.w, h: r.h - cut });
    }
  }

  leaves.sort((a, b) => a.y - b.y || a.x - b.x);
  return leaves.map((leaf, idx) => ({ idx, ...leaf }));
}

/**
 * Generate and lock a board: layout, item identities, value band check, reveal order.
 * Rejection happens here, before the board is locked; a locked board is never rerolled.
 */
export function generateBoard({ tier, rng, ctx }) {
  const { config, pool, stats } = ctx;
  const { columns, rows, maxItemSide } = config.grid;
  const tierCfg = config.tiers[tier];
  if (!tierCfg) throw new Error(`Unknown tier: ${tier}`);
  const [bandMin, bandMax] = tierCfg.valueBand;

  for (let attempt = 1; attempt <= config.board.maxAttempts; attempt++) {
    const leaves = partitionGrid(rng, columns, rows, maxItemSide);
    if (leaves.length < config.board.minItems || leaves.length > config.board.maxItems) continue;

    const items = [];
    let total = 0;
    let largest = 0;
    for (const leaf of leaves) {
      const rarity = RARITIES[rng.weighted(stats.weights(tier, leaf.w, leaf.h))];
      const def = rng.pick(pool.bySize.get(sizeKey(leaf.w, leaf.h)).get(rarity));
      items.push({ ...leaf, itemId: def.id });
      total += def.value;
      largest = Math.max(largest, def.value);
    }

    if (total < bandMin || total > bandMax) continue;
    if (largest / total > config.board.maxItemShare) continue;

    return {
      cols: columns,
      rows,
      items,
      revealOrder: rng.shuffle(items.map(it => it.idx)),
      revealedCount: 0,
      attempts: attempt,
    };
  }

  throw new Error('BOARD_GENERATION_FAILED');
}

/** Returns a list of problems; an empty list means the board is valid. */
export function validateBoard(board, ctx) {
  const { pool, config } = ctx;
  const errors = [];
  const covered = Array.from({ length: board.rows }, () => new Array(board.cols).fill(0));

  for (const it of board.items) {
    if (it.w < 1 || it.h < 1 || it.w > config.grid.maxItemSide || it.h > config.grid.maxItemSide) {
      errors.push(`item ${it.idx}: invalid footprint ${it.w}x${it.h}`);
    }
    if (it.x < 0 || it.y < 0 || it.x + it.w > board.cols || it.y + it.h > board.rows) {
      errors.push(`item ${it.idx}: out of bounds`);
      continue;
    }
    const def = pool.byId.get(it.itemId);
    if (!def) errors.push(`item ${it.idx}: unknown definition ${it.itemId}`);
    else if (def.width !== it.w || def.height !== it.h) errors.push(`item ${it.idx}: definition footprint mismatch`);

    for (let y = it.y; y < it.y + it.h; y++) {
      for (let x = it.x; x < it.x + it.w; x++) covered[y][x]++;
    }
  }

  for (let y = 0; y < board.rows; y++) {
    for (let x = 0; x < board.cols; x++) {
      if (covered[y][x] === 0) errors.push(`cell ${x},${y} not covered`);
      if (covered[y][x] > 1) errors.push(`cell ${x},${y} overlapped`);
    }
  }

  const order = [...board.revealOrder].sort((a, b) => a - b);
  if (order.length !== board.items.length || order.some((v, i) => v !== i)) {
    errors.push('revealOrder is not a permutation of item indices');
  }
  return errors;
}

/** Cumulative number of items revealed once `round` has started (at least +1 per round). */
export function revealTargetCount(board, round, config) {
  const n = board.items.length;
  const raw = Math.round(n * config.rounds.revealCumulative[round - 1]);
  return Math.min(n - 1, Math.max(raw, board.revealedCount + 1));
}
