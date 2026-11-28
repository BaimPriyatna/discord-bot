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

/**
 * Apply luck modifier to deck for a specific player
 * Positive luck increases chance of better cards in player's hole cards
 * Negative luck increases chance of worse cards
 * @param {string[]} deck - Shuffled deck
 * @param {number} playerIndex - Index of player in seat order (0-based)
 * @param {number} luck - Player's luck (-3 to 3)
 * @returns {string[]} - Modified deck
 */
export function applyLuckToDeck(deck, playerIndex, luck) {
  if (luck === 0 || !deck || deck.length < 2) return deck;
  
  const deckCopy = [...deck];
  
  // Player gets cards at indices: playerIndex*2 and playerIndex*2+1
  const card1Idx = playerIndex * 2;
  const card2Idx = playerIndex * 2 + 1;
  
  if (card2Idx >= deckCopy.length) return deckCopy;
  
  // Luck modifier: each point of luck gives ~10% chance to swap with better/worse card
  const swapChance = Math.abs(luck) * 0.1;
  
  for (const cardIdx of [card1Idx, card2Idx]) {
    if (Math.random() > swapChance) continue;
    
    const currentCard = deckCopy[cardIdx];
    const currentValue = CARD_VALUES[currentCard[0]];
    
    // Find cards to potentially swap with (from remaining deck)
    const availableSwaps = [];
    for (let i = card2Idx + 1; i < deckCopy.length && i < card2Idx + 20; i++) {
      const potentialCard = deckCopy[i];
      const potentialValue = CARD_VALUES[potentialCard[0]];
      
      if (luck > 0 && potentialValue > currentValue) {
        // Positive luck: prefer higher cards
        availableSwaps.push(i);
      } else if (luck < 0 && potentialValue < currentValue) {
        // Negative luck: prefer lower cards
        availableSwaps.push(i);
      }
    }
    
    // Perform swap if we found suitable cards
    if (availableSwaps.length > 0) {
      const swapIdx = availableSwaps[randomInt(0, availableSwaps.length)];
      const tmp = deckCopy[cardIdx];
      deckCopy[cardIdx] = deckCopy[swapIdx];
      deckCopy[swapIdx] = tmp;
    }
  }
  
  return deckCopy;
}
