// Betting engine — No-Limit Hold'em rules.
// Input amounts are always "total amount put in this round" (Raise To style).

export const ACTION = {
  CHECK: 'check',
  BET: 'bet',
  CALL: 'call',
  RAISE: 'raise',
  FOLD: 'fold',
  ALL_IN: 'all_in',
  POST_SB: 'post_sb',
  POST_BB: 'post_bb',
};

/**
 * Create a fresh betting round state.
 *
 * @param {object} opts
 * @param {string[]} opts.seatOrder - Seat IDs in clockwise order (all active seats for this hand).
 * @param {string} opts.firstToAct - Seat ID of the first player to act.
 * @param {number} opts.bigBlind
 * @param {string} opts.phase - 'preflop' | 'flop' | 'turn' | 'river'
 * @param {Object.<string, number>} opts.stacks - { seatId: chipCount }
 * @param {Object.<string, number>} [opts.postedAmounts] - Chips already committed this round (blinds preflop).
 * @param {string[]} [opts.foldedSeats] - Seats that have already folded.
 * @param {string[]} [opts.allInSeats] - Seats already all-in.
 * @param {string} [opts.bigBlindSeat] - Required for BB option tracking preflop.
 * @returns {BettingState}
 */
export function createBettingState({
  seatOrder,
  firstToAct,
  bigBlind,
  phase,
  stacks,
  postedAmounts = {},
  foldedSeats = [],
  allInSeats = [],
  bigBlindSeat = null,
}) {
  const contributions = {};
  for (const seat of seatOrder) {
    contributions[seat] = postedAmounts[seat] ?? 0;
  }

  const currentBet = Math.max(0, ...Object.values(contributions));
  // Minimum raise size equals big blind at start of round.
  const minRaiseSize = bigBlind;

  const state = {
    seatOrder,
    phase,
    bigBlind,
    bigBlindSeat,
    stacks: { ...stacks },
    contributions,
    currentBet,
    minRaiseSize,
    foldedSeats: new Set(foldedSeats),
    allInSeats: new Set(allInSeats),
    // Tracks which seats have acted and can't act again (unless betting reopens).
    actedSeats: new Set(),
    // Seats for which betting is NOT reopened by a short all-in.
    lockedSeats: new Set(),
    currentSeat: firstToAct,
    done: false,
  };

  // If 1 or fewer active players and no bet to call, betting is already done.
  const activeSeats = _getActiveSeats(state);
  if (activeSeats.length <= 1) {
    const onlySeat = activeSeats[0];
    const toCall = onlySeat ? state.currentBet - (state.contributions[onlySeat] ?? 0) : 0;
    if (toCall <= 0) {
      state.done = true;
    }
  }

  return state;
}

/**
 * Returns the allowed actions for the current player.
 * @param {BettingState} state
 * @returns {{ canCheck: boolean, canBet: boolean, canCall: boolean, canRaise: boolean, canAllIn: boolean, callAmount: number, minBet: number, minRaiseTo: number }}
 */
export function getAllowedActions(state) {
  const seat = state.currentSeat;
  const stack = state.stacks[seat];
  const contributed = state.contributions[seat] ?? 0;
  const toCall = state.currentBet - contributed;
  const isBettingReopened = !state.lockedSeats.has(seat);

  // Player cannot do a full call.
  const cannotFullCall = stack <= toCall && stack > 0;

  if (toCall === 0) {
    // No bet to face: check, bet, all-in, fold.
    const minBet = state.bigBlind;
    const canBet = stack >= minBet;
    return {
      canCheck: true,
      canBet,
      canCall: false,
      canRaise: false,
      canAllIn: stack > 0,
      callAmount: 0,
      minBet,
      minRaiseTo: state.currentBet + state.minRaiseSize,
    };
  }

  // There is a bet to face.
  if (!isBettingReopened) {
    // This player's betting was not reopened (locked out by short all-in).
    // They can only fold, call, or all-in as call.
    return {
      canCheck: false,
      canBet: false,
      canCall: stack >= toCall,
      canRaise: false,
      canAllIn: stack > 0,
      callAmount: Math.min(toCall, stack),
      minBet: 0,
      minRaiseTo: 0,
    };
  }

  if (cannotFullCall) {
    // Stack < amount to call: only fold or all-in.
    return {
      canCheck: false,
      canBet: false,
      canCall: false,
      canRaise: false,
      canAllIn: true,
      callAmount: 0,
      minBet: 0,
      minRaiseTo: 0,
    };
  }

  const minRaiseTo = state.currentBet + state.minRaiseSize;
  const canRaise = stack + contributed > minRaiseTo || stack + contributed === minRaiseTo;
  return {
    canCheck: false,
    canBet: false,
    canCall: true,
    canRaise,
    canAllIn: stack > 0,
    callAmount: toCall,
    minBet: 0,
    minRaiseTo,
  };
}

/**
 * Apply an action to the betting state. Mutates state in place.
 * Returns { valid: boolean, error?: string }.
 *
 * @param {BettingState} state
 * @param {string} action - One of ACTION.*
 * @param {number} [amount] - For bet/raise: total amount to put in this round (Raise To).
 *                            For call/all-in: not needed (auto-calculated).
 */
export function applyAction(state, action, amount = 0) {
  if (state.done) return { valid: false, error: 'Betting round is over.' };
  const seat = state.currentSeat;
  const stack = state.stacks[seat];
  const contributed = state.contributions[seat] ?? 0;

  switch (action) {
    case ACTION.CHECK: {
      if (state.currentBet !== contributed) {
        return { valid: false, error: 'Cannot check: there is a bet to call.' };
      }
      state.actedSeats.add(seat);
      break;
    }

    case ACTION.FOLD: {
      state.foldedSeats.add(seat);
      state.actedSeats.add(seat);
      break;
    }

    case ACTION.CALL: {
      const toCall = state.currentBet - contributed;
      if (toCall <= 0) return { valid: false, error: 'Nothing to call.' };
      if (stack < toCall) return { valid: false, error: 'Insufficient stack for full call. Use all-in.' };
      state.stacks[seat] -= toCall;
      state.contributions[seat] = state.currentBet;
      state.actedSeats.add(seat);
      break;
    }

    case ACTION.BET: {
      // Post-flop first bet in a round.
      if (state.currentBet !== 0) return { valid: false, error: 'Use raise, not bet.' };
      const minBet = state.bigBlind;
      if (amount < minBet) return { valid: false, error: `Minimum bet is ${minBet}.` };
      if (amount > stack + contributed) return { valid: false, error: 'Bet exceeds stack.' };

      const raiseSize = amount - state.currentBet;
      const added = amount - contributed;
      state.stacks[seat] -= added;
      state.contributions[seat] = amount;
      state.currentBet = amount;
      state.minRaiseSize = raiseSize;
      // Reopen betting: all acted seats (except this player) can act again.
      state.lockedSeats.clear();
      _reopenBetting(state, seat);
      state.actedSeats.add(seat);
      break;
    }

    case ACTION.RAISE: {
      if (state.currentBet === 0) return { valid: false, error: 'Use bet, not raise.' };
      if (state.lockedSeats.has(seat)) {
        return { valid: false, error: 'Betting is not reopened; you can only fold or call.' };
      }
      const minRaiseTo = state.currentBet + state.minRaiseSize;
      if (amount < minRaiseTo) return { valid: false, error: `Minimum raise is to ${minRaiseTo}.` };
      if (amount > stack + contributed) return { valid: false, error: 'Raise exceeds stack.' };

      const raiseSize = amount - state.currentBet;
      const added = amount - contributed;
      state.stacks[seat] -= added;
      state.contributions[seat] = amount;
      state.currentBet = amount;
      state.minRaiseSize = raiseSize;
      state.lockedSeats.clear();
      _reopenBetting(state, seat);
      state.actedSeats.add(seat);
      break;
    }

    case ACTION.ALL_IN: {
      const totalAfterAllIn = contributed + stack;
      state.stacks[seat] = 0;
      state.contributions[seat] = totalAfterAllIn;
      state.allInSeats.add(seat);
      state.actedSeats.add(seat);

      if (totalAfterAllIn > state.currentBet) {
        const raiseSize = totalAfterAllIn - state.currentBet;
        const isFull = raiseSize >= state.minRaiseSize;
        state.currentBet = totalAfterAllIn;

        if (isFull) {
          // Full raise: reopens betting for everyone.
          state.minRaiseSize = raiseSize;
          state.lockedSeats.clear();
          _reopenBetting(state, seat);
        } else {
          // Short all-in: does NOT reopen betting for players who already acted.
          for (const s of state.actedSeats) {
            if (s !== seat && !state.foldedSeats.has(s) && !state.allInSeats.has(s)) {
              state.lockedSeats.add(s);
            }
          }
        }
      }
      break;
    }

    default:
      return { valid: false, error: `Unknown action: ${action}.` };
  }

  _advance(state);
  return { valid: true };
}

/** Reopen betting for all acted seats except the aggressor and locked seats. */
function _reopenBetting(state, aggressorSeat) {
  for (const seat of state.actedSeats) {
    if (seat !== aggressorSeat && !state.lockedSeats.has(seat) && !state.foldedSeats.has(seat) && !state.allInSeats.has(seat)) {
      state.actedSeats.delete(seat);
    }
  }
}

/** Advance currentSeat to the next eligible player, or mark done. */
function _advance(state) {
  const nonFolded = state.seatOrder.filter(s => !state.foldedSeats.has(s));
  if (nonFolded.length <= 1) {
    state.done = true;
    return;
  }

  const activeSeats = _getActiveSeats(state);
  if (activeSeats.length <= 1) {
    const onlySeat = activeSeats[0];
    const toCall = onlySeat ? state.currentBet - (state.contributions[onlySeat] ?? 0) : 0;
    if (toCall <= 0) {
      state.done = true;
      return;
    }
  }

  const nextSeat = _nextSeatToAct(state);
  if (nextSeat === null) {
    state.done = true;
  } else {
    state.currentSeat = nextSeat;
  }
}

/** Active seats = not folded, not all-in. */
function _getActiveSeats(state) {
  return state.seatOrder.filter(
    s => !state.foldedSeats.has(s) && !state.allInSeats.has(s)
  );
}

/**
 * Find the next seat that still needs to act.
 * A seat needs to act if:
 *   - Not folded, not all-in
 *   - Has not acted yet, OR was unlocked (betting reopened)
 *   - If BB option: BB hasn't acted yet when no raise happened
 */
function _nextSeatToAct(state) {
  const currentIdx = state.seatOrder.indexOf(state.currentSeat);

  for (let i = 1; i <= state.seatOrder.length; i++) {
    const idx = (currentIdx + i) % state.seatOrder.length;
    const seat = state.seatOrder[idx];

    if (state.foldedSeats.has(seat)) continue;
    if (state.allInSeats.has(seat)) continue;

    const contributed = state.contributions[seat] ?? 0;
    const toCall = state.currentBet - contributed;
    const hasActed = state.actedSeats.has(seat);

    if (!hasActed) return seat;

    // Must still act if facing a bet (even if locked from raising).
    if (toCall > 0) return seat;
  }

  return null;
}

/**
 * Check whether the betting round is complete.
 * This is called by callers who need a fresh check without advancing.
 */
export function isBettingDone(state) {
  return state.done;
}

/**
 * Returns true if all non-folded players are all-in (run-out condition).
 */
export function isRunOut(state) {
  const nonFolded = state.seatOrder.filter(s => !state.foldedSeats.has(s));
  return nonFolded.length > 1 && nonFolded.every(s => state.allInSeats.has(s));
}

/**
 * Handle Big Blind option: mark the BB as not yet acted so they get a chance.
 * Call this before starting preflop action if everyone has just called.
 * @param {BettingState} state
 */
export function applyBigBlindOption(state) {
  if (state.bigBlindSeat) {
    state.actedSeats.delete(state.bigBlindSeat);
  }
}
