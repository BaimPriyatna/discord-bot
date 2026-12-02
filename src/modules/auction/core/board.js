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
export function partitionGrid(rng, cols, rows, maxSide, hasItemsForSize = () => true) {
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
    else if (r.w * r.h > 1 && (!hasItemsForSize(r.w, r.h) || rng.float() >= stopProbability(r.w, r.h))) {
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
  const maxItemShare = tierCfg.maxItemShare ?? config.board.maxItemShare;
  const mythicIdx = RARITIES.indexOf('mythic');
  const mythicChance = tierCfg.mythicBoardChance ?? 1;

  const hasItemsForSize = (w, h) => {
    const m = pool.bySize.get(sizeKey(w, h));
    return Boolean(m && [...m.values()].some(list => list.length > 0));
  };

  for (let attempt = 1; attempt <= config.board.maxAttempts; attempt++) {
    const allowMythic = rng.float() < mythicChance;
    const leaves = partitionGrid(rng, columns, rows, maxItemSide, hasItemsForSize);
    if (leaves.length <= config.board.minItems || leaves.length > config.board.maxItems) continue;

    const [minFraction, maxFraction] = config.board.emptyLeafFraction;
    const maxEmpty = Math.min(leaves.length - config.board.minItems, Math.floor(leaves.length * maxFraction));
    if (maxEmpty < 1) continue;
    const minEmpty = Math.min(maxEmpty, Math.max(1, Math.ceil(leaves.length * minFraction)));
    const emptyCount = minEmpty + rng.int(maxEmpty - minEmpty + 1);
    const emptyLeaves = new Set(rng.shuffle(leaves).slice(0, emptyCount).map(leaf => leaf.idx));
    const itemLeaves = leaves.filter(leaf => !emptyLeaves.has(leaf.idx));

    const items = [];
    let total = 0;
    let largest = 0;
    let secretCount = 0;
    for (const [idx, leaf] of itemLeaves.entries()) {
      let w = stats.weights(tier, leaf.w, leaf.h);
      if (!allowMythic && mythicIdx >= 0 && w[mythicIdx] > 0) {
        const zeroed = w.map((v, i) => (i === mythicIdx ? 0 : v));
        // A mythic-only footprint (e.g. 4x4) must stay mythic: dropping its only
        // available rarity would leave nothing to place.
        if (zeroed.some(v => v > 0)) w = zeroed;
      }
      const rarity = RARITIES[rng.weighted(w)];
      const def = rng.pick(pool.bySize.get(sizeKey(leaf.w, leaf.h)).get(rarity));
      items.push({
        ...leaf,
        idx,
        itemId: def.id,
        sizeRevealed: false,
        rarityRevealed: false,
        revealed: false,
        revealSeq: null,
        rarityCell: null,
      });
      total += def.value;
      largest = Math.max(largest, def.value);
      if (rarity === 'secret') secretCount++;
    }

    if (total < bandMin || total > bandMax) continue;
    if (largest / total > maxItemShare) continue;
    if (secretCount > config.board.maxSecretPerBoard) continue;

    return {
      cols: columns,
      rows,
      items,
      emptyCells: leaves
        .filter(leaf => emptyLeaves.has(leaf.idx))
        .flatMap(leaf => Array.from({ length: leaf.h }, (_, dy) =>
          Array.from({ length: leaf.w }, (_, dx) => ({ x: leaf.x + dx, y: leaf.y + dy }))
        )).flat(),
      revealOrder: rng.shuffle(items.map(it => it.idx)),
      revealedCount: 0,
      nextRevealSeq: 0,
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

/**
 * Perform partial/full reveals for `round`.
 * - Mythic items are down-weighted in early rounds so they appear more often at settlement.
 * - Full-revealed items are never picked again; size/rarity items can be upgraded until full.
 * - Numbering (`revealSeq`) is assigned in order of first reveal, independent of board position.
 */
export function revealRoundItems(board, round, { config, pool, rng }) {
  const n = board.items.length;
  const cum = config.rounds.revealCumulative;
  const prevTarget = round <= 1 ? 0 : Math.round(n * cum[round - 2]);
  const nextTarget = Math.round(n * cum[round - 1]);
  const steps = Math.max(1, nextTarget - prevTarget);

  const typeCfg = config.rounds.revealWeights ?? { size: 55, rarity: 30, full: 15 };
  const mythicWeight = round < config.rounds.total ? (config.rounds.mythicEarlyWeight ?? 0.25) : 1;
  board.nextRevealSeq ??= 0;

  const revealed = [];
  for (let s = 0; s < steps; s++) {
    const candidates = board.items.filter(it => !it.revealed);
    if (candidates.length === 0) break;

    const itemWeights = candidates.map(it => {
      const def = pool.byId.get(it.itemId);
      return def?.rarity === 'mythic' ? mythicWeight : 1;
    });
    const item = candidates[rng.weighted(itemWeights)];

    const types = [];
    if (!item.sizeRevealed) types.push('size');
    if (!item.rarityRevealed) types.push('rarity');
    types.push('full');

    const type = types[rng.weighted(types.map(t => typeCfg[t] ?? 1))];
    if (item.revealSeq == null) item.revealSeq = board.nextRevealSeq++;

    if (type === 'size') {
      item.sizeRevealed = true;
    } else if (type === 'rarity') {
      item.rarityRevealed = true;
      item.rarityCell ??= { x: item.x + rng.int(item.w), y: item.y + rng.int(item.h) };
    } else {
      item.revealed = true;
      item.sizeRevealed = true;
      item.rarityRevealed = true;
      item.finalItemId ??= item.itemId;
    }

    revealed.push({ idx: item.idx, type, revealSeq: item.revealSeq });
  }

  board.revealedCount = board.items.filter(it => it.revealed).length;
  return revealed;
}
