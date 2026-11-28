import { describe, it, expect } from 'vitest';
import PokerEvaluator from 'poker-evaluator';
import { evaluateBest, compareHands } from '../src/modules/poker/core/evaluator.js';
import { newDeck } from '../src/modules/poker/core/deck.js';

describe('evaluator', () => {
  it('identifies all 10 hand categories including Royal Flush', () => {
    const cases = [
      { cards: ['As', 'Ks', 'Qs', 'Js', 'Ts', '2c', '3d'], name: 'Royal Flush' },
      { cards: ['9s', '8s', '7s', '6s', '5s', 'Kc', '2d'], name: 'Straight Flush' },
      { cards: ['Ah', 'Ad', 'Ac', 'As', 'Kh', '2c', '3d'], name: 'Four of a Kind' },
      { cards: ['Kh', 'Kd', 'Kc', 'Qs', 'Qh', '2c', '3d'], name: 'Full House' },
      { cards: ['As', 'Js', '8s', '4s', '2s', 'Kc', 'Qd'], name: 'Flush' },
      { cards: ['Ts', '9h', '8d', '7c', '6s', '2c', 'Kd'], name: 'Straight' },
      { cards: ['Qh', 'Qd', 'Qc', '9s', '4h', '2c', 'Kd'], name: 'Three of a Kind' },
      { cards: ['Ah', 'Ad', 'Ks', 'Kh', '7c', '2d', '3s'], name: 'Two Pair' },
      { cards: ['Jh', 'Jd', '9s', '5c', '3h', '2d', 'As'], name: 'Pair' },
      { cards: ['As', 'Kd', '9h', '7c', '4s', '2d', '3c'], name: 'High Card' },
    ];

    for (const c of cases) {
      expect(evaluateBest(c.cards).handName).toBe(c.name);
    }

    // Verify strict descending strength order across the 10 categories.
    for (let i = 0; i < cases.length - 1; i++) {
      const stronger = evaluateBest(cases[i].cards);
      const weaker = evaluateBest(cases[i + 1].cards);
      expect(compareHands(stronger, weaker)).toBeLessThan(0);
    }
  });

  it('detects ties accurately', () => {
    // Both players play the board straight.
    const board = ['Ts', '9h', '8d', '7c', '6s'];
    const p1 = evaluateBest(['2c', '3d', ...board]);
    const p2 = evaluateBest(['4c', '5d', ...board]);
    // p2 has 6-T? No, p2 has 5-9? Wait: 6,7,8,9,T is higher than 5,6,7,8,9 so both have T-high straight.
    expect(compareHands(p1, p2)).toBe(0);
  });

  it('cross-checks 5,000 random 7-card hands against poker-evaluator', () => {
    const PE_TYPE_TO_NAME = {
      1: 'High Card',
      2: 'Pair',
      3: 'Two Pair',
      4: 'Three of a Kind',
      5: 'Straight',
      6: 'Flush',
      7: 'Full House',
      8: 'Four of a Kind',
      9: 'Straight Flush',
    };

    const totalPairs = 5000;
    for (let i = 0; i < totalPairs; i++) {
      const deck = newDeck();
      const handA = deck.slice(0, 7);
      const handB = deck.slice(7, 14);

      const evalA = evaluateBest(handA);
      const evalB = evaluateBest(handB);

      const peA = PokerEvaluator.evalHand(handA);
      const peB = PokerEvaluator.evalHand(handB);

      // Category name check (Royal Flush maps to Straight Flush in poker-evaluator).
      const expectedNameA = evalA.handName === 'Royal Flush' ? 'Straight Flush' : evalA.handName;
      expect(expectedNameA).toBe(PE_TYPE_TO_NAME[peA.handType]);

      // Relative ordering check (lower score = better in @pokertools/evaluator, higher value = better in poker-evaluator).
      const cmpOurs = Math.sign(compareHands(evalA, evalB));
      const cmpPe = Math.sign(peB.value - peA.value);
      expect(cmpOurs).toBe(cmpPe);
    }
  });
});
