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
  const hiddenIdx = board.revealOrder.slice(board.revealedCount);
  const chance = config.luck.chancePerPoint * Math.abs(luck);

  for (const idx of hiddenIdx) {
    const item = board.items[idx];
    item.finalItemId = item.itemId;

    if (luck === 0 || swaps.length >= config.luck.maxSwaps) continue;
    if (rng.float() >= chance) continue;

    const direction = luck > 0 ? 1 : -1;
    const current = pool.byId.get(item.itemId);
    const rarityMap = pool.bySize.get(sizeKey(item.w, item.h));

    for (let r = RARITIES.indexOf(current.rarity) + direction; r >= 0 && r < RARITIES.length; r += direction) {
      const candidates = rarityMap.get(RARITIES[r]);
      if (candidates && candidates.length > 0) {
        const replacement = rng.pick(candidates);
        item.finalItemId = replacement.id;
        swaps.push({ idx, from: item.itemId, to: replacement.id });
        break;
      }
    }
  }

  for (const item of board.items) item.finalItemId ??= item.itemId;
  board.revealedCount = board.items.length;
  return swaps;
}
