import { describe, it, expect } from 'vitest';
import { initHand, processAction, PHASE } from '../src/modules/poker/core/hand-manager.js';
import { ACTION } from '../src/modules/poker/core/betting.js';

describe('hand-manager', () => {
  it('runs a heads-up hand to showdown and conserves total chips', () => {
    const initialStacks = { A: 500, B: 500 };
    const hand = initHand({
      seats: ['A', 'B'],
      stacks: initialStacks,
      dealerSeat: 'A',
      smallBlind: 10,
      bigBlind: 20,
    });

    // Heads-up: Dealer (A) is SB and acts first preflop.
    expect(hand.sbSeat).toBe('A');
    expect(hand.bbSeat).toBe('B');
    expect(hand.bettingState.currentSeat).toBe('A');

    // Preflop: A calls 20, B checks.
    expect(processAction(hand, 'A', ACTION.CALL).valid).toBe(true);
    expect(processAction(hand, 'B', ACTION.CHECK).valid).toBe(true);
    expect(hand.phase).toBe(PHASE.FLOP);
    expect(hand.communityCards).toHaveLength(3);

    // Post-flop heads-up: BB (B) acts first.
    expect(hand.bettingState.currentSeat).toBe('B');
    expect(processAction(hand, 'B', ACTION.CHECK).valid).toBe(true);
    expect(processAction(hand, 'A', ACTION.CHECK).valid).toBe(true);
    expect(hand.phase).toBe(PHASE.TURN);
    expect(hand.communityCards).toHaveLength(4);

    // Turn: check/check.
    expect(processAction(hand, 'B', ACTION.CHECK).valid).toBe(true);
    expect(processAction(hand, 'A', ACTION.CHECK).valid).toBe(true);
    expect(hand.phase).toBe(PHASE.RIVER);
    expect(hand.communityCards).toHaveLength(5);

    // River: B bets 40, A calls 40 -> showdown.
    expect(processAction(hand, 'B', ACTION.BET, 40).valid).toBe(true);
    expect(processAction(hand, 'A', ACTION.CALL).valid).toBe(true);

    expect(hand.done).toBe(true);
    expect(hand.result.type).toBe('showdown');
    expect(hand.stacks.A + hand.stacks.B).toBe(1000);
  });

  it('settles immediately without showdown when everyone else folds', () => {
    const hand = initHand({
      seats: ['A', 'B', 'C'],
      stacks: { A: 500, B: 500, C: 500 },
      dealerSeat: 'A',
      smallBlind: 10,
      bigBlind: 20,
    });

    // 3 players: A=D, B=SB, C=BB. A acts first preflop.
    expect(hand.bettingState.currentSeat).toBe('A');
    expect(processAction(hand, 'A', ACTION.RAISE, 60).valid).toBe(true);
    expect(processAction(hand, 'B', ACTION.FOLD).valid).toBe(true);
    expect(processAction(hand, 'C', ACTION.FOLD).valid).toBe(true);

    expect(hand.done).toBe(true);
    expect(hand.result.type).toBe('no_showdown');
    expect(hand.result.winner).toBe('A');
    expect(hand.stacks.A).toBe(530);
    expect(hand.stacks.B).toBe(490);
    expect(hand.stacks.C).toBe(480);
    expect(hand.stacks.A + hand.stacks.B + hand.stacks.C).toBe(1500);
  });

  it('runs out remaining community cards when all players are all-in', () => {
    const hand = initHand({
      seats: ['A', 'B'],
      stacks: { A: 300, B: 300 },
      dealerSeat: 'A',
      smallBlind: 10,
      bigBlind: 20,
    });

    expect(processAction(hand, 'A', ACTION.ALL_IN).valid).toBe(true);
    expect(processAction(hand, 'B', ACTION.CALL).valid).toBe(true);

    expect(hand.done).toBe(true);
    expect(hand.communityCards).toHaveLength(5);
    expect(hand.result.type).toBe('showdown');
    expect(hand.stacks.A + hand.stacks.B).toBe(600);
  });
});
