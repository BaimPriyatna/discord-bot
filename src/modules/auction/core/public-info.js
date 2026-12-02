import { RARITY_BASE_VALUE } from './pool.js';

/**
 * Public snapshot of an auction: everything a player can legitimately know.
 * Unrevealed items expose nothing; partial reveals expose only `size` or `rarity`.
 * Bots and the early-win reserve are fed this snapshot and nothing else.
 */
export function buildPublicSnapshot(state, pool) {
  const revealed = [];
  const hidden = [];

  for (const item of state.board.items) {
    if (item.revealed) {
      const def = pool.byId.get(item.finalItemId ?? item.itemId);
      revealed.push({
        idx: item.idx,
        w: item.w,
        h: item.h,
        id: def.id,
        name: def.name,
        rarity: def.rarity,
        value: def.value,
      });
    } else {
      const entry = {
        idx: item.idx,
        sizeRevealed: Boolean(item.sizeRevealed),
        rarityRevealed: Boolean(item.rarityRevealed),
      };
      if (item.sizeRevealed) {
        entry.w = item.w;
        entry.h = item.h;
      }
      if (item.rarityRevealed) {
        entry.rarity = pool.byId.get(item.finalItemId ?? item.itemId).rarity;
      }
      hidden.push(entry);
    }
  }

  return {
    tier: state.tier,
    round: state.round,
    itemCount: state.board.items.length,
    revealed,
    hidden,
    revealedValue: revealed.reduce((s, it) => s + it.value, 0),
  };
}

/** Sum of revealed values plus expected value for every partially-revealed or hidden item. */
export function expectedValue(snapshot, stats) {
  return snapshot.revealedValue + hiddenExpectedValue(snapshot, stats);
}

export function hiddenExpectedValue(snapshot, stats) {
  const cal = stats.calibration(snapshot.tier);
  const perHiddenItem = stats.bandMid(snapshot.tier) / Math.max(1, snapshot.itemCount);
  let total = 0;

  for (const h of snapshot.hidden) {
    if (h.rarityRevealed) {
      total += RARITY_BASE_VALUE[h.rarity] ?? perHiddenItem;
    } else if (h.sizeRevealed) {
      total += stats.mean(snapshot.tier, h.w, h.h) * cal;
    } else {
      total += perHiddenItem;
    }
  }
  return total;
}
