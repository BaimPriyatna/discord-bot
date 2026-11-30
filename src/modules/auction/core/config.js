/**
 * Auction configuration. Every number here is a starting point to be tuned with
 * scripts/simulate-auction.js, not a final balance value.
 */
export const AUCTION_CONFIG = {
  grid: { columns: 10, rows: 8, cellSize: 128, maxItemSide: 4 },

  table: { seats: 6, joinWindowSeconds: 20, showBidderCount: false },

  board: {
    minItems: 14,
    maxItems: 30,
    maxAttempts: 2000,
    maxItemShare: 0.5,
    // Big footprints lean toward higher rarity, small ones toward lower (pool composition only).
    sizeRarityBias: 1.0,
    biasReferenceArea: 4,
  },

  rounds: {
    total: 5,
    revealCountdownSeconds: 10,
    biddingCountdownSeconds: 30,
    revealCumulative: [0.15, 0.30, 0.45, 0.60, 0.75],
  },

  tiers: {
    bronze: {
      valueBand: [300, 800],
      valueCalibration: 0.912,
      openingBid: 50,
      minRaiseIncrement: 20,
      rarityWeights: { common: 50, uncommon: 28, rare: 14, epic: 6, legendary: 1.7, mythic: 0.3 },
    },
    silver: {
      valueBand: [800, 2400],
      valueCalibration: 0.98,
      openingBid: 150,
      minRaiseIncrement: 50,
      rarityWeights: { common: 17, uncommon: 23, rare: 28, epic: 19, legendary: 10, mythic: 3 },
    },
    gold: {
      valueBand: [2400, 8000],
      valueCalibration: 1,
      openingBid: 500,
      minRaiseIncrement: 150,
      rarityWeights: { common: 2, uncommon: 4, rare: 10, epic: 28, legendary: 36, mythic: 20 },
    },
  },

  earlyWin: {
    multipliers: { 1: 1.8, 2: 1.3, 3: 1.15, 4: 1.07 },
    // Second-bid stand-in when bids are still low (fraction of public expected value).
    reserveFraction: 0.4,
    // Early win also needs top >= floorFraction * public expected value, so ending the auction
    // early can never be a cheap buy while bot bids are still climbing.
    floorFraction: 0.95,
  },

  luck: { chancePerPoint: 0.04, maxSwaps: 2, valueSlope: 0.5 },

  bots: { luckRange: [-3, 3], bankrollMultiple: [0.8, 1.6], noiseDecay: 0.6 },

  stash: { sellRate: 1.0, pageSize: 20 },

  // Board image. Asset paths are relative to the asset directory (AUCTION_ASSET_DIR or ./assets).
  render: { tileGap: 3, tagScale: 3, itemPadding: 8, badgeSize: 44 },
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, overrides) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

/** Deep-merge overrides onto the default config (arrays are replaced, not merged). */
export function createConfig(overrides = {}) {
  return deepMerge(AUCTION_CONFIG, overrides);
}
