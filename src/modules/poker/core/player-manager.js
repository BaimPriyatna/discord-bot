// Player manager — manages per-hand player state.
// Status: 'active' | 'folded' | 'all_in'

export const PLAYER_STATUS = {
  ACTIVE: 'active',
  FOLDED: 'folded',
  ALL_IN: 'all_in',
};

/**
 * Create player state for a hand.
 *
 * @param {string} seatId
 * @param {number} stack
 * @param {string[]} holeCards
 * @returns {PlayerHandState}
 */
export function createPlayerHandState(seatId, stack, holeCards = []) {
  return {
    seatId,
    stack,
    holeCards,
    status: PLAYER_STATUS.ACTIVE,
    totalContributed: 0,
    wonAmount: 0,
    handName: null,
  };
}

/**
 * Returns whether a seat is eligible for showdown (not folded).
 */
export function isShowdownEligible(player) {
  return player.status !== PLAYER_STATUS.FOLDED;
}

/**
 * Returns whether betting should skip this player.
 */
export function shouldSkipForBetting(player) {
  return player.status === PLAYER_STATUS.FOLDED || player.status === PLAYER_STATUS.ALL_IN;
}
