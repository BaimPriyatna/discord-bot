import { AUCTION_CONFIG } from './config.js';
import { AUTHORED_ITEMS } from './items.js';

export const RARITIES = Object.freeze(['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic', 'secret']);

export const RARITY_BASE_VALUE = Object.freeze({
  common: 8,
  uncommon: 18,
  rare: 40,
  epic: 90,
  legendary: 200,
  mythic: 450,
  secret: 1000,
});

const VARIANTS = [
  { suffix: 'a', factor: 0.9 },
  { suffix: 'b', factor: 1.1 },
];

export const sizeKey = (w, h) => `${w}x${h}`;

/**
 * Placeholder item pool: every footprint (1..maxSide x 1..maxSide) x every rarity x 2 variants.
 * Value is fixed per definition and driven by rarity only. Replace with authored definitions
 * later; the engine only relies on the shape returned here.
 */
export function buildPlaceholderPool(maxSide = AUCTION_CONFIG.grid.maxItemSide) {
  const definitions = [];
  const byId = new Map();
  const bySize = new Map();

  for (let w = 1; w <= maxSide; w++) {
    for (let h = 1; h <= maxSide; h++) {
      const rarityMap = new Map();
      bySize.set(sizeKey(w, h), rarityMap);

      for (const rarity of RARITIES) {
        const list = [];
        for (const { suffix, factor } of VARIANTS) {
          const id = `${rarity}_${sizeKey(w, h)}_${suffix}`;
          const def = Object.freeze({
            id,
            name: `${rarity[0].toUpperCase()}${rarity.slice(1)} Relic ${w}×${h}${suffix.toUpperCase()}`,
            image: `items/images/${id}.png`,
            value: Math.round(RARITY_BASE_VALUE[rarity] * factor),
            rarity,
            width: w,
            height: h,
            renderMode: 'image',
          });
          definitions.push(def);
          byId.set(id, def);
          list.push(def);
        }
        rarityMap.set(rarity, list);
      }
    }
  }

  return { definitions, byId, bySize, maxSide };
}

/** Every footprint must offer at least 2 rarities so Luck can swap within a footprint. */
export function validatePool(pool) {
  const errors = [];
  for (let w = 1; w <= pool.maxSide; w++) {
    for (let h = 1; h <= pool.maxSide; h++) {
      const rarityMap = pool.bySize.get(sizeKey(w, h));
      const available = rarityMap ? [...rarityMap.values()].filter(list => list.length > 0).length : 0;
      if (available < 2) errors.push(`footprint ${sizeKey(w, h)} has ${available} rarities (need >= 2)`);
    }
  }
  return errors;
}

/**
 * Rarity weights and mean value per (tier, footprint), derived from the pool and config.
 * This is "public knowledge" about the pool distribution: bots and the early-win reserve use it,
 * never the identity of hidden items.
 */
export function createPoolStats(pool, config) {
  const weightCache = new Map();
  const meanCache = new Map();
  const maxArea = config.grid.maxItemSide ** 2;
  const refArea = config.board.biasReferenceArea;

  function weights(tier, w, h) {
    const key = `${tier}:${sizeKey(w, h)}`;
    if (weightCache.has(key)) return weightCache.get(key);

    const base = config.tiers[tier].rarityWeights;
    const scale = (w * h - refArea) / (maxArea - refArea);
    const rarityMap = pool.bySize.get(sizeKey(w, h));
    const raw = RARITIES.map((rarity, i) => {
      const defs = rarityMap?.get(rarity);
      if (!defs || defs.length === 0) return 0;
      const bias = Math.exp(config.board.sizeRarityBias * scale * (i - 2.5) / 2.5);
      return (base[rarity] ?? 0) * bias;
    });
    const total = raw.reduce((s, x) => s + x, 0);
    const normalized = total > 0 ? raw.map(x => x / total) : raw.map(() => 0);
    weightCache.set(key, normalized);
    return normalized;
  }

  function mean(tier, w, h) {
    const key = `${tier}:${sizeKey(w, h)}`;
    if (meanCache.has(key)) return meanCache.get(key);

    const p = weights(tier, w, h);
    const rarityMap = pool.bySize.get(sizeKey(w, h));
    let total = 0;
    RARITIES.forEach((rarity, i) => {
      if (p[i] <= 0) return;
      const defs = rarityMap.get(rarity);
      if (!defs || defs.length === 0) return;
      const avg = defs.reduce((s, d) => s + d.value, 0) / defs.length;
      total += p[i] * avg;
    });
    meanCache.set(key, total);
    return total;
  }

  /** Corrects the pool mean for boards rejected by the value band / max-share rules. */
  const calibration = tier => config.tiers[tier].valueCalibration ?? 1;
  const bandMid = tier => {
    const tierCfg = config.tiers[tier];
    if (tierCfg.valueAnchor != null) return tierCfg.valueAnchor;
    const [min, max] = tierCfg.valueBand;
    return (min + max) / 2;
  };

  return { weights, mean, calibration, bandMid };
}

export function buildItemPool(maxSide = AUCTION_CONFIG.grid.maxItemSide) {
  const definitions = [];
  const byId = new Map();
  const bySize = new Map();

  for (let w = 1; w <= maxSide; w++) {
    for (let h = 1; h <= maxSide; h++) {
      const rarityMap = new Map();
      for (const rarity of RARITIES) rarityMap.set(rarity, []);
      bySize.set(sizeKey(w, h), rarityMap);
    }
  }

  for (const item of AUTHORED_ITEMS) {
    if (item.width > maxSide || item.height > maxSide) continue;
    const isAnimated = item.rarity === 'legendary' || item.rarity === 'mythic';
    const def = Object.freeze({
      id: item.id,
      name: item.name,
      image: `items/images/${item.id}.png`,
      emoji: `items/emojis/${item.id}.png`,
      ...(isAnimated ? { animatedEmoji: `items/emojis/${item.id}.gif` } : {}),
      value: Math.round(RARITY_BASE_VALUE[item.rarity] * (item.factor ?? 1)),
      rarity: item.rarity,
      width: item.width,
      height: item.height,
      renderMode: 'image',
    });
    definitions.push(def);
    byId.set(def.id, def);
    bySize.get(sizeKey(item.width, item.height)).get(item.rarity).push(def);
  }

  for (let w = 1; w <= maxSide; w++) {
    for (let h = 1; h <= maxSide; h++) {
      for (const rarity of RARITIES) {
        // Keep placeholder IDs in byId only so existing stash entries/tests still resolve;
        // omit them from definitions and bySize so unauthored items never spawn on boards.
        for (const { suffix, factor } of VARIANTS) {
          const id = `${rarity}_${sizeKey(w, h)}_${suffix}`;
          const def = Object.freeze({
            id,
            name: `${rarity[0].toUpperCase()}${rarity.slice(1)} Relic ${w}×${h}${suffix.toUpperCase()}`,
            image: `items/images/${id}.png`,
            value: Math.round(RARITY_BASE_VALUE[rarity] * factor),
            rarity,
            width: w,
            height: h,
            renderMode: 'image',
          });
          byId.set(id, def);
        }
      }
    }
  }

  return { definitions, byId, bySize, maxSide };
}

export function createAuctionContext(config = AUCTION_CONFIG, pool = buildItemPool(config.grid.maxItemSide)) {
  return { config, pool, stats: createPoolStats(pool, config) };
}
