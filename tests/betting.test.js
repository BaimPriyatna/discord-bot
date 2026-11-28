import { describe, it, expect } from 'vitest';
import {
  ACTION,
  createBettingState,
  getAllowedActions,
  applyAction,
  isBettingDone,
} from '../src/modules/poker/core/betting.js';

describe('betting engine', () => {
  it('enforces minimum bet and minimum raise (Raise To)', () => {
    const state = createBettingState({
      seatOrder: ['A', 'B', 'C'],
      firstToAct: 'A',
      bigBlind: 20,
      phase: 'flop',
      stacks: { A: 500, B: 500, C: 500 },
    });

    // Bet below big blind is rejected.
    expect(applyAction(state, ACTION.BET, 10).valid).toBe(false);

    // Valid bet of 40.
    expect(applyAction(state, ACTION.BET, 40).valid).toBe(true);
    expect(state.currentBet).toBe(40);
    expect(state.minRaiseSize).toBe(40);
    expect(state.currentSeat).toBe('B');

    // Raise to 60 is invalid (min raise to is 40 + 40 = 80).
    expect(applyAction(state, ACTION.RAISE, 60).valid).toBe(false);

    // Valid raise to 100 (raise size = 60).
    expect(applyAction(state, ACTION.RAISE, 100).valid).toBe(true);
    expect(state.currentBet).toBe(100);
    expect(state.minRaiseSize).toBe(60);
    expect(state.currentSeat).toBe('C');
  });

  it('handles short all-in without reopening betting for players who already acted', () => {
    const state = createBettingState({
      seatOrder: ['A', 'B', 'C'],
      firstToAct: 'A',
      bigBlind: 20,
      phase: 'flop',
      stacks: { A: 500, B: 130, C: 500 },
    });

    // A bets 100.
    expect(applyAction(state, ACTION.BET, 100).valid).toBe(true);
    // B goes all-in for 130 (short raise of 30 < minRaiseSize 100).
    expect(applyAction(state, ACTION.ALL_IN).valid).toBe(true);
    expect(state.currentBet).toBe(130);
    expect(state.minRaiseSize).toBe(100);

    // C has NOT acted yet, so C can still raise.
    expect(state.currentSeat).toBe('C');
    expect(getAllowedActions(state).canRaise).toBe(true);
    expect(applyAction(state, ACTION.CALL).valid).toBe(true);

    // Back to A: A already acted before B's short all-in, so A is locked from raising.
    expect(state.currentSeat).toBe('A');
    const allowedA = getAllowedActions(state);
    expect(allowedA.canRaise).toBe(false);
    expect(allowedA.canCall).toBe(true);
    expect(allowedA.callAmount).toBe(30);
    expect(applyAction(state, ACTION.RAISE, 230).valid).toBe(false);

    // A calls 30 -> round ends.
    expect(applyAction(state, ACTION.CALL).valid).toBe(true);
    expect(isBettingDone(state)).toBe(true);
  });

  it('supports Big Blind option preflop when everyone calls', () => {
    const state = createBettingState({
      seatOrder: ['D', 'SB', 'BB'],
      firstToAct: 'D',
      bigBlind: 20,
      phase: 'preflop',
      stacks: { D: 400, SB: 390, BB: 380 },
      postedAmounts: { D: 0, SB: 10, BB: 20 },
      bigBlindSeat: 'BB',
    });

    expect(applyAction(state, ACTION.CALL).valid).toBe(true); // D calls 20
    expect(applyAction(state, ACTION.CALL).valid).toBe(true); // SB completes to 20

    // Round must NOT be done yet; BB has option.
    expect(isBettingDone(state)).toBe(false);
    expect(state.currentSeat).toBe('BB');
    const allowedBB = getAllowedActions(state);
    expect(allowedBB.canCheck).toBe(true);
    expect(allowedBB.canBet).toBe(true);

    // BB checks -> round ends.
    expect(applyAction(state, ACTION.CHECK).valid).toBe(true);
    expect(isBettingDone(state)).toBe(true);
  });

  it('lets BB respond when UTG goes all-in and others fold', () => {
    const state = createBettingState({
      seatOrder: ['D', 'SB', 'BB'],
      firstToAct: 'D',
      bigBlind: 20,
      phase: 'preflop',
      stacks: { D: 100, SB: 390, BB: 380 },
      postedAmounts: { D: 0, SB: 10, BB: 20 },
      bigBlindSeat: 'BB',
    });

    expect(applyAction(state, ACTION.ALL_IN).valid).toBe(true); // D all-in 100
    expect(applyAction(state, ACTION.FOLD).valid).toBe(true); // SB folds

    expect(isBettingDone(state)).toBe(false);
    expect(state.currentSeat).toBe('BB');
    expect(getAllowedActions(state).callAmount).toBe(80);

    expect(applyAction(state, ACTION.CALL).valid).toBe(true);
    expect(isBettingDone(state)).toBe(true);
  });
});
