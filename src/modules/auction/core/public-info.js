/**
 * Public snapshot of an auction: everything a player can legitimately know.
 * Hidden items contribute footprint only. Bots and the early-win reserve are fed this
 * snapshot and nothing else, so they cannot leak or exploit hidden values.
 */
export function buildPublicSnapshot(state, pool) {
  const revealedIdx = new Set(state.board.revealOrder.slice(0, state.board.revealedCount));
  const revealed = [];
  const hidden = [];

  for (const item of state.board.items) {
    if (revealedIdx.has(item.idx)) {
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
      hidden.push({ idx: item.idx, w: item.w, h: item.h });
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

/** Sum of revealed values plus the pool mean for every still-hidden footprint. */
export function expectedValue(snapshot, stats) {
  return snapshot.revealedValue + hiddenExpectedValue(snapshot, stats);
}

export function hiddenExpectedValue(snapshot, stats) {
  let total = 0;
  for (const h of snapshot.hidden) total += stats.mean(snapshot.tier, h.w, h.h);
  return total * stats.calibration(snapshot.tier);
}
