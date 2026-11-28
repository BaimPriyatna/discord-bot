import { evaluate, getCardCodes, rank, HandRank } from '@pokertools/evaluator';

// Map @pokertools/evaluator HandRank enum (0-8) to SPEC.md display names.
// Royal Flush is detected separately when score === 1 (best possible straight flush).
const RANK_NAMES = {
  [HandRank.HighCard]: 'High Card',
  [HandRank.OnePair]: 'Pair',
  [HandRank.TwoPair]: 'Two Pair',
  [HandRank.ThreeOfAKind]: 'Three of a Kind',
  [HandRank.Straight]: 'Straight',
  [HandRank.Flush]: 'Flush',
  [HandRank.FullHouse]: 'Full House',
  [HandRank.FourOfAKind]: 'Four of a Kind',
  [HandRank.StraightFlush]: 'Straight Flush',
};

/**
 * Evaluate the best 5-card poker hand from 5, 6, or 7 card strings (e.g. ['As', 'Kh', ...]).
 * Lower score means a stronger hand (1 = Royal Flush, 7462 = worst High Card).
 *
 * @param {string[]} cards
 * @returns {{ score: number, handRank: number, handName: string }}
 */
export function evaluateBest(cards) {
  const codes = getCardCodes(cards);
  const score = evaluate(codes);
  const handRank = rank(codes);
  const handName = score === 1 ? 'Royal Flush' : RANK_NAMES[handRank];

  return { score, handRank, handName };
}

/**
 * Compare two evaluations.
 * Returns < 0 if a is stronger, > 0 if b is stronger, 0 if tied.
 */
export function compareHands(a, b) {
  return a.score - b.score;
}
