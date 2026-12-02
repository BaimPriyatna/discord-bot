import { RARITIES, RARITY_BASE_VALUE } from './pool.js';
import { expectedValue, hiddenExpectedValue } from './public-info.js';

const rarityIndex = rarity => RARITIES.indexOf(rarity);

/**
 * Engine opponents. Parameters are centers/ranges; every auction draws fresh values around them
 * so a persona cannot be memorized. `pacing[r]` is the fraction of the gap to the target that is
 * closed in round r+1 (0 = stays out of the auction that round).
 */
export const BOT_ROSTER = [
  {
    id: 'hargo', name: 'Hargo Blackwell', title: 'The Skinflint',
    shading: [0.83, 0.93], noise: [0.10, 0.16], biasSigma: 0.06,
    pacing: [0.25, 0.4, 0.55, 0.75, 1],
    quotes: { win: 'Every chip counts. Mine, now.', lose: 'Overpriced. I told you all.' },
  },
  {
    id: 'quillon', name: 'Madam Quillon', title: 'The Appraiser',
    shading: [0.85, 0.93], noise: [0.03, 0.06], biasSigma: 0.03,
    pacing: [0.3, 0.5, 0.7, 0.9, 1], surge: true,
    quotes: { win: 'Exactly what it was worth. Almost.', lose: 'The valuation was sound. The paddle was slow.' },
  },
  {
    id: 'gus', name: 'Gambit Gus', title: 'The High Roller',
    shading: [0.80, 0.95], noise: [0.10, 0.16], biasSigma: 0.08,
    pacing: [0.4, 0.55, 0.7, 0.85, 1],
    sizeFever: [0.03, 0.08], rarityReaction: { minRarity: 'rare', boost: 0.06, cap: 0.04 },
    quotes: { win: 'Fortune favors the loud!', lose: 'Next one, I go bigger.' },
  },
  {
    id: 'vexa', name: 'Vexa Nightfall', title: 'The Sniper',
    shading: [0.85, 1.0], noise: [0.08, 0.14], biasSigma: 0.06,
    pacing: [0, 0, 0.15, 0.65, 1],
    quotes: { win: 'Patience pays in the last breath.', lose: 'Too early. Or too late.' },
  },
  {
    id: 'barnaby', name: 'Brick Barnaby', title: 'The Metronome',
    shading: [0.88, 0.98], noise: [0.06, 0.10], biasSigma: 0.04,
    pacing: [1, 1, 1, 1, 1], style: 'linear',
    quotes: { win: 'One step at a time. Still got there.', lose: 'Steady. Not enough.' },
  },
  {
    id: 'mirabelle', name: 'Lady Mirabelle', title: 'The Collector',
    shading: [0.82, 0.94], noise: [0.07, 0.12], biasSigma: 0.06,
    pacing: [0.3, 0.45, 0.65, 0.85, 1],
    rarityReaction: { minRarity: 'legendary', boost: 0.25, cap: 0.04 }, commonWeight: 0.7,
    quotes: { win: 'Only the rare things deserve a home.', lose: 'Common taste prevailed.' },
  },
  {
    id: 'moss', name: 'Old Tobias Moss', title: 'The Cautious Oldtimer',
    shading: [0.86, 0.96], noise: [0.05, 0.09], biasSigma: 0.04,
    pacing: [0.3, 0.4, 0.6, 0.8, 1], conservatism: 0.5,
    quotes: { win: 'Sixty years, and I still check twice.', lose: 'Better to walk away whole.' },
  },
  {
    id: 'zippy', name: 'Zippy Zeal', title: 'The Wildcard',
    shading: [0.6, 1.1], noise: [0.10, 0.20], biasSigma: 0.10,
    pacing: [0.35, 0.5, 0.7, 0.9, 1],
    quotes: { win: 'Who knew? Not me!', lose: 'Ha! Worth a shot!' },
  },
];

const PERSONAS = new Map(BOT_ROSTER.map(p => [p.id, p]));

export function createBotState(persona, rng, ctx, tier) {
  const { config } = ctx;
  const [bandMin, bandMax] = config.tiers[tier].valueBand;
  const bandMid = (bandMin + bandMax) / 2;

  return {
    personaId: persona.id,
    params: {
      shading: rng.range(...persona.shading),
      noise0: rng.range(...persona.noise),
      bias: rng.normal() * persona.biasSigma,
      sizeFever: persona.sizeFever ? rng.range(...persona.sizeFever) : 0,
    },
    cap: Math.round(bandMid * rng.range(...config.bots.bankrollMultiple)),
    decisions: {},
    lastEstimate: null,
  };
}

function snapToGrid(value, opening, increment) {
  return opening + Math.max(0, Math.floor((value - opening) / increment)) * increment;
}

/**
 * Decide a bot's persistent bid for the current round. Uses ONLY the public snapshot, the bot's
 * own parameters/luck and its own current bid. It never reads other seats' bids or hidden items.
 * The decision is stored so a restart cannot reroll it.
 */
export function decideBotBid(ctx, seat, snapshot, rng) {
  const bot = seat.bot;
  const round = snapshot.round;
  if (bot.decisions[round]) return bot.decisions[round].bid;

  const { config, stats } = ctx;
  const persona = PERSONAS.get(bot.personaId);
  const tierCfg = config.tiers[snapshot.tier];
  const { shading: baseShading, noise0, bias, sizeFever } = bot.params;
  const revealedFraction = snapshot.revealed.length / snapshot.itemCount;

  let base = expectedValue(snapshot, stats);

  if (persona.rarityReaction) {
    // Excited by high-rarity reveals, but never by more than `cap` of the base estimate.
    const { minRarity, boost, cap } = persona.rarityReaction;
    const minIdx = rarityIndex(minRarity);
    let excited = 0;
    for (const it of snapshot.revealed) {
      if (rarityIndex(it.rarity) >= minIdx) excited += it.value;
    }
    for (const h of snapshot.hidden) {
      if (h.rarityRevealed && rarityIndex(h.rarity) >= minIdx) excited += RARITY_BASE_VALUE[h.rarity] ?? 0;
    }
    base += Math.min(boost * excited, cap * base);
  }
  if (persona.commonWeight !== undefined) {
    for (const it of snapshot.revealed) {
      if (it.rarity === 'common') base -= (1 - persona.commonWeight) * it.value;
    }
  }
  if (sizeFever > 0) {
    for (const h of snapshot.hidden) {
      if (h.sizeRevealed && h.w * h.h >= 9) base += sizeFever * stats.mean(snapshot.tier, h.w, h.h);
    }
  }

  const sigma = noise0 * (1 - config.bots.noiseDecay * revealedFraction);
  const noise = rng.normal() * sigma;
  const luckAdjust = seat.luck * config.luck.chancePerPoint
    * hiddenExpectedValue(snapshot, stats) * config.luck.valueSlope;
  const estimate = base * (1 + bias + noise) + luckAdjust;

  let shading = baseShading;
  if (persona.conservatism) {
    const expectedRevealed = snapshot.revealed.reduce((s, it) => s + stats.mean(snapshot.tier, it.w, it.h), 0);
    if (expectedRevealed > 0) {
      const ratio = snapshot.revealedValue / expectedRevealed;
      if (ratio < 1) shading *= 1 - persona.conservatism * (1 - ratio);
    }
  }

  const target = Math.min(estimate * shading, bot.cap);
  const opening = tierCfg.openingBid;
  const increment = tierCfg.minRaiseIncrement;
  const current = seat.bid;
  let bid = current;

  if (target >= opening) {
    if (persona.style === 'linear') {
      // Metronome: the same-sized step every round, reaching the target in the final round.
      const desired = snapToGrid(opening + (target - opening) * (round / config.rounds.total), opening, increment);
      if (current === 0 ? desired >= opening : desired >= current + increment) bid = desired;
    } else {
      let pace = persona.pacing[round - 1];
      if (persona.surge && bot.lastEstimate && estimate > bot.lastEstimate * 1.1) pace = Math.min(1, pace * 1.6);
      if (pace > 0) {
        const desired = current === 0 ? opening + (target - opening) * pace : current + (target - current) * pace;
        const snapped = snapToGrid(desired, opening, increment);
        if (current === 0 ? snapped >= opening : snapped >= current + increment) bid = snapped;
      }
    }
  }

  bot.decisions[round] = { estimate: Math.round(estimate), target: Math.round(target), bid };
  bot.lastEstimate = estimate;
  return bid;
}
