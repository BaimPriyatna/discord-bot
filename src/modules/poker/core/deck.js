import { randomInt } from 'crypto';

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
const SUITS = ['s', 'h', 'd', 'c'];

// Card value for luck-based sorting (higher is better)
const CARD_VALUES = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  'T': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14
};

function buildDeck() {
  const deck = [];
  for (const rank of RANKS) {
    for (const suit of SUITS) {
      deck.push(rank + suit);
    }
  }
  return deck;
}

// Fisher-Yates shuffle using crypto.randomInt — never Math.random.
function shuffle(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

export function newDeck() {
  return shuffle(buildDeck());
}

const LUCK_SWAP_PERCENT_PER_POINT = 10;
const LUCK_SWAP_WINDOW = 20;

/**
 * Nudge one player's hole cards toward better (luck > 0) or worse (luck < 0) cards.
 * Swaps only with undealt cards (index >= playerCount * 2), so other players' hole
 * cards are never touched and the deck stays a valid permutation.
 * @param {string[]} deck - Shuffled deck; hole cards are dealt from the front, 2 per player
 * @param {number} playerIndex - Index of player in seat order (0-based)
 * @param {number} luck - Player's luck (-3 to 3)
 * @param {number} playerCount - Number of players dealt in this hand
 * @returns {string[]} - Modified copy of the deck
 */
export function applyLuckToDeck(deck, playerIndex, luck, playerCount) {
  const dealtCount = playerCount * 2;
  if (luck === 0 || !deck || deck.length <= dealtCount) return deck;

  const deckCopy = [...deck];
  const swapPercent = Math.abs(luck) * LUCK_SWAP_PERCENT_PER_POINT;
  const windowEnd = Math.min(deckCopy.length, dealtCount + LUCK_SWAP_WINDOW);

  for (const cardIdx of [playerIndex * 2, playerIndex * 2 + 1]) {
    if (randomInt(100) >= swapPercent) continue;

    const currentValue = CARD_VALUES[deckCopy[cardIdx][0]];
    const candidates = [];
    for (let i = dealtCount; i < windowEnd; i++) {
      const value = CARD_VALUES[deckCopy[i][0]];
      if (luck > 0 ? value > currentValue : value < currentValue) candidates.push(i);
    }
    if (candidates.length === 0) continue;

    const swapIdx = candidates[randomInt(candidates.length)];
    [deckCopy[cardIdx], deckCopy[swapIdx]] = [deckCopy[swapIdx], deckCopy[cardIdx]];
  }

  return deckCopy;
}
