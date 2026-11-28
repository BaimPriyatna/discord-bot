import { describe, it, expect } from 'vitest';
import { newDeck } from '../src/modules/poker/core/deck.js';

describe('deck', () => {
  it('creates a 52-card deck with all unique cards', () => {
    const deck = newDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck).size).toBe(52);

    for (const card of deck) {
      expect(card).toMatch(/^[2-9TJQKA][shdc]$/);
    }
  });

  it('produces different orders across shuffles', () => {
    const d1 = newDeck();
    const d2 = newDeck();
    expect(d1).not.toEqual(d2);
  });

  it('distributes cards without obvious bias across many shuffles', () => {
    const counts = {};
    const iterations = 1000;
    for (let i = 0; i < iterations; i++) {
      const top = newDeck()[0];
      counts[top] = (counts[top] ?? 0) + 1;
    }
    // With 1000 draws over 52 cards, expected ~19.2 per card.
    // Every card should appear at least once and none should dominate.
    expect(Object.keys(counts).length).toBe(52);
    for (const count of Object.values(counts)) {
      expect(count).toBeGreaterThan(2);
      expect(count).toBeLessThan(50);
    }
  });
});
