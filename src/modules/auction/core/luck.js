import { RARITIES, sizeKey } from './pool.js';

/**
 * Per-item swap chance. Natural points (within the bound) add `chancePerPoint` each;
 * points beyond the bound come from an owner /change-luck override and add
 * `overdriveChancePerPoint` each, a far steeper curve. Capped at 1.
 */
function swapChance(config, luck) {
  const magnitude = Math.abs(luck);
  const bound = config.luck.bound;
  if (magnitude <= bound) return magnitude * config.luck.chancePerPoint;
  return Math.min(1,
    bound * config.luck.chancePerPoint + (magnitude - bound) * config.luck.overdriveChancePerPoint);
}

/**
 * Natural positive luck: the item becomes a legendary or mythic definition of the same
 * footprint (70/30 lean), never anything lower than epic. Natural negative luck steps
 * one rarity down, walking RARITIES until a non-empty candidate list.
 */
function naturalSwap(pool, rng, current, item, luck, swaps) {
  const rarityMap = pool.bySize.get(sizeKey(item.w, item.h));
  const currentIdx = RARITIES.indexOf(current.rarity);

  if (luck > 0) {
    const epicIdx = RARITIES.indexOf('epic');
    if (currentIdx > epicIdx) return;

    const highTargets = ['legendary', 'mythic', 'secret']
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
    return;
  }

  for (let r = currentIdx - 1; r >= 0; r--) {
    const candidates = rarityMap.get(RARITIES[r]);
    if (candidates && candidates.length > 0) {
      const replacement = rng.pick(candidates);
      item.finalItemId = replacement.id;
      swaps.push({ idx: item.idx, from: item.itemId, to: replacement.id });
      return;
    }
  }
}

/**
 * Overdrive swap (owner /change-luck, luck beyond the bound): same footprint, and the
 * result is always legendary or above. A hidden item below legendary jumps straight to
 * the legendary+ band; one already at the top has nothing left to become.
 */
function overdriveSwap(pool, rng, config, current, item, swaps) {
  const floorIdx = Math.max(
    RARITIES.indexOf(config.luck.overdriveRarityFloor),
    RARITIES.indexOf(current.rarity) + 1
  );
  if (floorIdx >= RARITIES.length) return; // already secret — nothing above exists

  const rarityMap = pool.bySize.get(sizeKey(item.w, item.h));
  const candidates = [];
  for (let r = floorIdx; r < RARITIES.length; r++) {
    const list = rarityMap.get(RARITIES[r]);
    if (list) candidates.push(...list);
  }
  if (candidates.length === 0) return;

  const replacement = rng.pick(candidates);
  item.finalItemId = replacement.id;
  swaps.push({ idx: item.idx, from: item.itemId, to: replacement.id });
}

/**
 * Final Unveil: reveal every remaining item, applying the winner's Luck first.
 * - Only items that are neither fully revealed nor rarity-known can change; layout and
 *   footprints never do, and a swap keeps the footprint while exchanging the identity.
 * - Natural luck is capped at maxSwaps; an overdriven owner override (|luck| beyond the
 *   bound) lifts the cap, amplifies the chance per point, and for positive luck always
 *   lands in the legendary+ band.
 * Returns the list of swaps so the caller can persist it before awarding anything.
 */
export function applyFinalUnveil({ state, pool, rng, config, luck }) {
  const board = state.board;
  const swaps = [];
  const swappable = board.items.filter(it => !it.revealed && !it.rarityRevealed);
  const overdriven = Math.abs(luck) > config.luck.bound;
  const chance = swapChance(config, luck);
  const maxSwaps = overdriven ? Infinity : config.luck.maxSwaps;

  for (const item of swappable) {
    item.finalItemId = item.itemId;

    if (luck === 0 || swaps.length >= maxSwaps) continue;
    if (rng.float() >= chance) continue;

    const current = pool.byId.get(item.itemId);

    if (overdriven && luck > 0) {
      overdriveSwap(pool, rng, config, current, item, swaps);
    } else {
      naturalSwap(pool, rng, current, item, luck, swaps);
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
