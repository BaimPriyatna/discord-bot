/**
 * Auction configuration. Every number here is a starting point to be tuned with
 * scripts/simulate-auction.js, not a final balance value.
 */
export const AUCTION_CONFIG = {
  grid: { columns: 12, rows: 10, cellSize: 96, maxItemSide: 4 },

  table: { seats: 6, joinWindowSeconds: 20, showBidderCount: false },

  board: {
    minItems: 14,
    maxItems: 30,
    maxAttempts: 2000,
    maxItemShare: 0.5,
    emptyLeafFraction: [0.08, 0.20],
    maxSecretPerBoard: 1,
    // Big footprints lean toward higher rarity, small ones toward lower (pool composition only).
    sizeRarityBias: 1.0,
    biasReferenceArea: 4,
  },

  rounds: {
    total: 5,
    revealCountdownSeconds: 10,
    biddingCountdownSeconds: 30,
    revealCumulative: [0.15, 0.30, 0.45, 0.60, 0.75],
    revealWeights: { size: 55, rarity: 30, full: 15 },
    mythicEarlyWeight: 0.25,
  },

  tiers: {
    bronze: {
      valueBand: [300, 800],
      // Empirical mean board total (see scripts/simulate-auction.js); the round-0 hidden-value
      // prior uses this, not the band midpoint, because boards cluster near the low end.
      valueAnchor: 600,
      valueCalibration: 0.912,
      openingBid: 50,
      minRaiseIncrement: 20,
      maxItemShare: 0.65,
      mythicBoardChance: 0.15,
      rarityWeights: { common: 50, uncommon: 28, rare: 14, epic: 6, legendary: 1.7, mythic: 3, secret: 0.02 },
    },
    silver: {
      valueBand: [800, 2400],
      valueAnchor: 1400,
      valueCalibration: 0.98,
      openingBid: 150,
      minRaiseIncrement: 50,
      mythicBoardChance: 0.45,
      rarityWeights: { common: 17, uncommon: 23, rare: 28, epic: 19, legendary: 10, mythic: 5, secret: 0.05 },
    },
    gold: {
      valueBand: [2400, 8000],
      valueAnchor: 3050,
      valueCalibration: 1,
      openingBid: 500,
      minRaiseIncrement: 150,
      mythicBoardChance: 0.70,
      rarityWeights: { common: 2, uncommon: 4, rare: 10, epic: 28, legendary: 42, mythic: 14, secret: 0.1 },
    },
  },

  earlyWin: {
    multipliers: { 1: 2.0, 2: 1.5, 3: 1.3, 4: 1.1 },
    // Second-bid stand-in when bids are still low (fraction of public expected value).
    reserveFraction: 0.4,
    // Early win also needs top >= floorFraction * public expected value, so ending the auction
    // early can never be a cheap buy while bot bids are still climbing.
    floorFraction: 0.95,
  },

  luck: {
    chancePerPoint: 0.04,
    maxSwaps: 2,
    valueSlope: 0.5,
    // Owner /change-luck territory: |luck| beyond this bound is an override. The swap
    // cap no longer applies and every point past the bound amplifies the per-item
    // swap chance far more than a natural point.
    bound: 3,
    overdriveChancePerPoint: 0.15,
    overdriveRarityFloor: 'legendary',
  },

  bots: { luckRange: [-3, 3], bankrollMultiple: [0.8, 1.6], noiseDecay: 0.6 },

  stash: { sellRate: 1.0, pageSize: 20 },

  // Board image. Asset paths are relative to the asset directory (AUCTION_ASSET_DIR or ./assets).
  render: { tileGap: 2, tagScale: 3, itemPadding: 8, badgeSize: 44 },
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
