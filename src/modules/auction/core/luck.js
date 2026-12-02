import { RARITIES, sizeKey } from './pool.js';

/**
 * Final Unveil: reveal every remaining item, applying the winner's Luck first.
 * - Only still-hidden items can change; revealed items, layout and footprints never do.
 * - A swap exchanges the item's identity for another definition with the SAME footprint, one
 *   rarity step up (luck > 0) or down (luck < 0). Item values never change, only which
 *   definition sits in the slot.
 * Returns the list of swaps so the caller can persist it before awarding anything.
 */
export function applyFinalUnveil({ state, pool, rng, config, luck }) {
  const board = state.board;
  const swaps = [];
  const swappable = board.items.filter(it => !it.revealed && !it.rarityRevealed);
  const chance = config.luck.chancePerPoint * Math.abs(luck);

  for (const item of swappable) {
    item.finalItemId = item.itemId;

    if (luck === 0 || swaps.length >= config.luck.maxSwaps) continue;
    if (rng.float() >= chance) continue;

    const current = pool.byId.get(item.itemId);
    const currentIdx = RARITIES.indexOf(current.rarity);
    const rarityMap = pool.bySize.get(sizeKey(item.w, item.h));

    if (luck > 0) {
      const epicIdx = RARITIES.indexOf('epic');
      if (currentIdx > epicIdx) continue;

      const highTargets = ['legendary', 'mythic']
        .map(r => ({ r, list: rarityMap.get(r) }))
        .filter(x => x.list && x.list.length > 0);

      if (highTargets.length > 0) {
        const chosen = highTargets.length === 1
          ? highTargets[0]
          : (rng.float() < 0.7 ? highTargets[0] : highTargets[1]);
        const replacement = rng.pick(chosen.list);
        item.finalItemId = replacement.id;
        swaps.push({ idx: item.idx, from: item.itemId, to: replacement.id });
      }
      continue;
    }

    for (let r = currentIdx - 1; r >= 0; r--) {
      const candidates = rarityMap.get(RARITIES[r]);
      if (candidates && candidates.length > 0) {
        const replacement = rng.pick(candidates);
        item.finalItemId = replacement.id;
        swaps.push({ idx: item.idx, from: item.itemId, to: replacement.id });
        break;
      }
    }
  }

  board.nextRevealSeq ??= 0;
  for (const item of board.items) {
    item.finalItemId ??= item.itemId;
    if (item.revealSeq == null) item.revealSeq = board.nextRevealSeq++;
    item.revealed = true;
    item.sizeRevealed = true;
    item.rarityRevealed = true;
  }
  board.revealedCount = board.items.length;
  return swaps;
}
