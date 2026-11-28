import { describe, it, expect } from 'vitest';
import { calculatePots, distributePot, settle } from '../src/modules/poker/core/pot-manager.js';

describe('pot-manager', () => {
  it('returns uncalled bets before computing pots', () => {
    const { uncalledReturns, pots } = calculatePots(
      { A: 100, B: 300 },
      ['A'],
      []
    );
    expect(uncalledReturns).toEqual({ B: 200 });
    expect(pots).toEqual([{ amount: 200, eligibleSeats: ['B'] }]);
  });

  it('calculates main pot and multiple side pots for different all-in stacks', () => {
    // A all-in 100, B all-in 250, C calls 250, D folded after putting 50.
    const { uncalledReturns, pots } = calculatePots(
      { A: 100, B: 250, C: 250, D: 50 },
      ['D'],
      ['A', 'B']
    );

    expect(uncalledReturns).toEqual({});
    expect(pots).toEqual([
      // Main pot: 100 + 100 + 100 + 50 = 350
      { amount: 350, eligibleSeats: ['A', 'B', 'C'] },
      // Side pot: 150 + 150 = 300
      { amount: 300, eligibleSeats: ['B', 'C'] },
    ]);
  });

  it('applies odd chip rule clockwise from dealer left', () => {
    // 101 chips split between B and C, with seatOrder clockwise from dealer left = ['A', 'B', 'C'].
    const dist = distributePot(101, ['C', 'B'], ['A', 'B', 'C']);
    expect(dist).toEqual({ B: 51, C: 50 });
  });

  it('verifies chip conservation on full settlement', () => {
    const raw = { A: 100, B: 250, C: 400 };
    const result = settle(
      raw,
      [],
      ['A', 'B'],
      { 0: ['A'], 1: ['B'] },
      ['A', 'B', 'C'],
      { A: 0, B: 0, C: 0 }
    );

    expect(result.valid).toBe(true);
    // C gets 150 uncalled back; A wins main pot 300; B wins side pot 300.
    expect(result.uncalledReturns).toEqual({ C: 150 });
    expect(result.stackDeltas).toEqual({ A: 300, B: 300, C: 150 });
    expect(300 + 300 + 150).toBe(100 + 250 + 400);
  });
});
