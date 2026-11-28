// Hand manager — orchestrates a full Texas Hold'em hand lifecycle.
// Core only: no Discord, no database.

import { newDeck } from './deck.js';
import { evaluateBest } from './evaluator.js';
import {
  createBettingState,
  applyAction,
  applyBigBlindOption,
  isRunOut,
  ACTION,
} from './betting.js';
import { settle, calculatePots } from './pot-manager.js';
import { PLAYER_STATUS } from './player-manager.js';

export const PHASE = {
  PREFLOP: 'preflop',
  FLOP: 'flop',
  TURN: 'turn',
  RIVER: 'river',
  SHOWDOWN: 'showdown',
};

/**
 * Initialize a new hand.
 *
 * @param {object} opts
 * @param {string[]} opts.seats - Seat IDs in clockwise order (all seated players).
 * @param {Object.<string, number>} opts.stacks - { seatId: chipCount }
 * @param {string} opts.dealerSeat - Seat ID of the dealer button.
 * @param {number} opts.smallBlind
 * @param {number} opts.bigBlind
 * @returns {HandState}
 */
export function initHand({ seats, stacks, dealerSeat, smallBlind, bigBlind }) {
  const deck = newDeck();
  const headsUp = seats.length === 2;

  // Determine blind positions.
  const dealerIdx = seats.indexOf(dealerSeat);
  let sbIdx, bbIdx;

  if (headsUp) {
    // Heads-up: dealer = small blind.
    sbIdx = dealerIdx;
    bbIdx = (dealerIdx + 1) % seats.length;
  } else {
    sbIdx = (dealerIdx + 1) % seats.length;
    bbIdx = (dealerIdx + 2) % seats.length;
  }

  const sbSeat = seats[sbIdx];
  const bbSeat = seats[bbIdx];

  // Post blinds (all-in if insufficient stack).
  const playerStacks = { ...stacks };
  const contributions = {};
  const allInSeats = new Set();

  for (const seat of seats) {
    contributions[seat] = 0;
  }

  const sbAmount = Math.min(smallBlind, playerStacks[sbSeat]);
  playerStacks[sbSeat] -= sbAmount;
  contributions[sbSeat] = sbAmount;
  if (playerStacks[sbSeat] === 0) allInSeats.add(sbSeat);

  const bbAmount = Math.min(bigBlind, playerStacks[bbSeat]);
  playerStacks[bbSeat] -= bbAmount;
  contributions[bbSeat] = bbAmount;
  if (playerStacks[bbSeat] === 0) allInSeats.add(bbSeat);

  // Deal 2 hole cards to each player.
  const holeCards = {};
  let deckIdx = 0;
  for (const seat of seats) {
    holeCards[seat] = [deck[deckIdx++], deck[deckIdx++]];
  }

  // Preflop first to act: left of BB, or dealer in heads-up.
  let firstToActIdx;
  if (headsUp) {
    firstToActIdx = dealerIdx; // Dealer (SB) acts first preflop in heads-up.
  } else {
    firstToActIdx = (bbIdx + 1) % seats.length;
  }

  // Skip all-in players for first to act.
  let startIdx = firstToActIdx;
  for (let i = 0; i < seats.length; i++) {
    const idx = (firstToActIdx + i) % seats.length;
    if (!allInSeats.has(seats[idx])) {
      startIdx = idx;
      break;
    }
  }

  const bettingState = createBettingState({
    seatOrder: seats,
    firstToAct: seats[startIdx],
    bigBlind,
    phase: PHASE.PREFLOP,
    stacks: playerStacks,
    postedAmounts: contributions,
    foldedSeats: [],
    allInSeats: [...allInSeats],
    bigBlindSeat: bbSeat,
  });

  const playerStatuses = {};
  for (const seat of seats) {
    playerStatuses[seat] = allInSeats.has(seat) ? PLAYER_STATUS.ALL_IN : PLAYER_STATUS.ACTIVE;
  }

  const hand = {
    phase: PHASE.PREFLOP,
    seats,
    dealerSeat,
    sbSeat,
    bbSeat,
    smallBlind,
    bigBlind,
    deck,
    holeCards,
    communityCards: [],
    stacks: playerStacks,
    contributions,
    totalContributions: { ...contributions },
    playerStatuses,
    bettingState,
    headsUp,
    done: false,
    result: null,
  };

  if (bettingState.done) {
    _runOutCards(hand);
  }

  return hand;
}

/**
 * Process a player action during a betting round.
 * Returns { valid: boolean, error?: string, hand: HandState }.
 *
 * @param {HandState} hand
 * @param {string} seatId
 * @param {string} action
 * @param {number} [amount]
 */
export function processAction(hand, seatId, action, amount = 0) {
  if (hand.done) return { valid: false, error: 'Hand is already complete.' };
  if (hand.bettingState.currentSeat !== seatId) {
    return { valid: false, error: 'Not your turn.' };
  }

  const result = applyAction(hand.bettingState, action, amount);
  if (!result.valid) return { valid: false, error: result.error };

  // Update contributions and player statuses from betting state.
  for (const seat of hand.seats) {
    const contributed = hand.bettingState.contributions[seat] ?? 0;
    const prevTotal = hand.totalContributions[seat] ?? 0;
    const delta = contributed - (hand.contributions[seat] ?? 0);
    if (delta > 0) {
      hand.totalContributions[seat] = prevTotal + delta;
    }
    hand.contributions[seat] = contributed;
    hand.stacks[seat] = hand.bettingState.stacks[seat];

    if (hand.bettingState.foldedSeats.has(seat)) {
      hand.playerStatuses[seat] = PLAYER_STATUS.FOLDED;
    } else if (hand.bettingState.allInSeats.has(seat)) {
      hand.playerStatuses[seat] = PLAYER_STATUS.ALL_IN;
    }
  }

  // Check if only one player remains (everyone else folded).
  const activePlayers = hand.seats.filter(s => hand.playerStatuses[s] !== PLAYER_STATUS.FOLDED);
  if (activePlayers.length === 1) {
    return _settleWinWithoutShowdown(hand, activePlayers[0]);
  }

  // Check if betting round is done.
  if (hand.bettingState.done) {
    return _advancePhase(hand);
  }

  return { valid: true };
}

/**
 * Force-fold a seat (e.g., player leaves mid-hand out of turn).
 * Settles immediately if only one non-folded player remains.
 */
export function forceFoldSeat(hand, seatId) {
  if (hand.done) return { valid: false, error: 'Hand is already complete.' };
  if (hand.bettingState.currentSeat === seatId) {
    return processAction(hand, seatId, ACTION.FOLD);
  }

  hand.bettingState.foldedSeats.add(seatId);
  hand.bettingState.actedSeats.add(seatId);
  hand.playerStatuses[seatId] = PLAYER_STATUS.FOLDED;

  const activePlayers = hand.seats.filter(s => hand.playerStatuses[s] !== PLAYER_STATUS.FOLDED);
  if (activePlayers.length === 1) {
    return _settleWinWithoutShowdown(hand, activePlayers[0]);
  }
  return { valid: true };
}

/**
 * Handle Big Blind option (call before finishing preflop when everyone just called).
 * @param {HandState} hand
 */
export function triggerBigBlindOption(hand) {
  applyBigBlindOption(hand.bettingState);
}

function _advancePhase(hand) {
  // Run-out if all non-folded players are all-in, or only 1 player still has chips.
  const activeCount = hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ACTIVE).length;
  const runOut = isRunOut(hand.bettingState) || activeCount <= 1;

  switch (hand.phase) {
    case PHASE.PREFLOP:
      hand.phase = PHASE.FLOP;
      hand.communityCards.push(hand.deck[14], hand.deck[15], hand.deck[16]);
      break;
    case PHASE.FLOP:
      hand.phase = PHASE.TURN;
      hand.communityCards.push(hand.deck[17]);
      break;
    case PHASE.TURN:
      hand.phase = PHASE.RIVER;
      hand.communityCards.push(hand.deck[18]);
      break;
    case PHASE.RIVER:
      return _doShowdown(hand);
    default:
      return { valid: false, error: 'Unexpected phase.' };
  }

  if (runOut) {
    // Skip remaining betting and open remaining community cards.
    return _runOutCards(hand);
  }

  // Start new betting round.
  _startNewBettingRound(hand);
  return { valid: true };
}

function _runOutCards(hand) {
  // Open all remaining community cards without betting.
  while (hand.communityCards.length < 5) {
    const deckIdx = 14 + hand.communityCards.length;
    hand.communityCards.push(hand.deck[deckIdx]);
  }
  return _doShowdown(hand);
}

function _startNewBettingRound(hand) {
  // Reset round contributions for new betting round.
  const roundContributions = {};
  for (const seat of hand.seats) {
    roundContributions[seat] = 0;
  }

  const activePlayers = hand.seats.filter(
    s => hand.playerStatuses[s] !== PLAYER_STATUS.FOLDED && hand.playerStatuses[s] !== PLAYER_STATUS.ALL_IN
  );

  if (activePlayers.length === 0) return;

  // Post-flop: first to act is first active player left of dealer.
  const dealerIdx = hand.seats.indexOf(hand.dealerSeat);
  let firstToAct = null;

  if (hand.headsUp) {
    // BB acts first post-flop in heads-up.
    const bbIdx = hand.seats.indexOf(hand.bbSeat);
    for (let i = 0; i < hand.seats.length; i++) {
      const idx = (bbIdx + i) % hand.seats.length;
      const seat = hand.seats[idx];
      if (hand.playerStatuses[seat] === PLAYER_STATUS.ACTIVE) {
        firstToAct = seat;
        break;
      }
    }
  } else {
    for (let i = 1; i <= hand.seats.length; i++) {
      const idx = (dealerIdx + i) % hand.seats.length;
      const seat = hand.seats[idx];
      if (hand.playerStatuses[seat] === PLAYER_STATUS.ACTIVE) {
        firstToAct = seat;
        break;
      }
    }
  }

  if (!firstToAct) return;

  hand.bettingState = createBettingState({
    seatOrder: hand.seats,
    firstToAct,
    bigBlind: hand.bigBlind,
    phase: hand.phase,
    stacks: hand.stacks,
    postedAmounts: roundContributions,
    foldedSeats: hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.FOLDED),
    allInSeats: hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ALL_IN),
    bigBlindSeat: null, // No BB option post-flop.
  });

  hand.contributions = roundContributions;
}

function _doShowdown(hand) {
  hand.phase = PHASE.SHOWDOWN;

  const nonFolded = hand.seats.filter(s => hand.playerStatuses[s] !== PLAYER_STATUS.FOLDED);

  // Evaluate each non-folded player's best hand.
  const evaluations = {};
  for (const seat of nonFolded) {
    const cards = [...hand.holeCards[seat], ...hand.communityCards];
    evaluations[seat] = evaluateBest(cards);
  }

  // Determine pot winners.
  const { pots } = calculatePots(hand.totalContributions, hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.FOLDED), hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ALL_IN));

  const potWinners = {};
  for (let i = 0; i < pots.length; i++) {
    const pot = pots[i];
    potWinners[i] = _findPotWinners(pot.eligibleSeats, evaluations);
  }

  // Clockwise from dealer's left for odd chip rule.
  const dealerIdx = hand.seats.indexOf(hand.dealerSeat);
  const seatOrderFromDealerLeft = [
    ...hand.seats.slice(dealerIdx + 1),
    ...hand.seats.slice(0, dealerIdx + 1),
  ];

  const settlement = settle(
    hand.totalContributions,
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.FOLDED),
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ALL_IN),
    potWinners,
    seatOrderFromDealerLeft,
    hand.stacks
  );

  if (!settlement.valid) {
    return { valid: false, error: settlement.error };
  }

  // Apply stack deltas.
  for (const [seat, delta] of Object.entries(settlement.stackDeltas)) {
    hand.stacks[seat] = (hand.stacks[seat] ?? 0) + delta;
  }

  // Store results.
  hand.result = {
    type: 'showdown',
    uncalledReturns: settlement.uncalledReturns,
    pots: settlement.pots,
    potWinners,
    evaluations,
    stackDeltas: settlement.stackDeltas,
  };
  hand.done = true;

  return { valid: true };
}

function _settleWinWithoutShowdown(hand, winningSeat) {
  hand.phase = PHASE.SHOWDOWN;

  const dealerIdx = hand.seats.indexOf(hand.dealerSeat);
  const seatOrderFromDealerLeft = [
    ...hand.seats.slice(dealerIdx + 1),
    ...hand.seats.slice(0, dealerIdx + 1),
  ];

  const { pots } = calculatePots(
    hand.totalContributions,
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.FOLDED),
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ALL_IN)
  );

  const potWinners = {};
  for (let i = 0; i < pots.length; i++) {
    potWinners[i] = [winningSeat];
  }

  const settlement = settle(
    hand.totalContributions,
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.FOLDED),
    hand.seats.filter(s => hand.playerStatuses[s] === PLAYER_STATUS.ALL_IN),
    potWinners,
    seatOrderFromDealerLeft,
    hand.stacks
  );

  if (!settlement.valid) {
    return { valid: false, error: settlement.error };
  }

  for (const [seat, delta] of Object.entries(settlement.stackDeltas)) {
    hand.stacks[seat] = (hand.stacks[seat] ?? 0) + delta;
  }

  hand.result = {
    type: 'no_showdown',
    winner: winningSeat,
    uncalledReturns: settlement.uncalledReturns,
    pots: settlement.pots,
    potWinners,
    stackDeltas: settlement.stackDeltas,
  };
  hand.done = true;

  return { valid: true };
}

function _findPotWinners(eligibleSeats, evaluations) {
  if (eligibleSeats.length === 0) return [];
  if (eligibleSeats.length === 1) return [eligibleSeats[0]];

  // Lower score = stronger hand in @pokertools/evaluator.
  let bestScore = Infinity;
  for (const seat of eligibleSeats) {
    if (evaluations[seat] && evaluations[seat].score < bestScore) {
      bestScore = evaluations[seat].score;
    }
  }

  return eligibleSeats.filter(seat => evaluations[seat] && evaluations[seat].score === bestScore);
}
