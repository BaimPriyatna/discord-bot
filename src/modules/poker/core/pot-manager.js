// Pot manager — calculates main pot and side pots, distributes chips.
// All inputs and outputs are plain integers (chip counts).

/**
 * Return the uncalled bet amount for a player given all contributions.
 * The uncalled portion is the amount no other player has matched.
 *
 * @param {Object.<string, number>} contributions - { seatId: totalChipsInThisHand }
 * @param {string} seatId
 * @returns {number}
 */
export function getUncalledBet(contributions, seatId) {
  const amount = contributions[seatId] ?? 0;
  if (amount === 0) return 0;

  const others = Object.entries(contributions)
    .filter(([s]) => s !== seatId)
    .map(([, v]) => v);

  if (others.length === 0) return amount;

  const maxOther = Math.max(...others);
  return Math.max(0, amount - maxOther);
}

/**
 * Calculate pots after returning uncalled bets.
 * Returns the adjusted contributions and an array of pots.
 *
 * Each pot: { amount: number, eligibleSeats: string[] }
 *
 * @param {Object.<string, number>} rawContributions - { seatId: totalContributed }
 * @param {string[]} foldedSeats
 * @param {string[]} allInSeats
 * @returns {{ adjustedContributions: Object.<string, number>, uncalledReturns: Object.<string, number>, pots: Array<{amount: number, eligibleSeats: string[]}> }}
 */
export function calculatePots(rawContributions, foldedSeats, allInSeats) {
  const foldedSet = new Set(foldedSeats);
  const allInSet = new Set(allInSeats);

  // Return uncalled bets first.
  const uncalledReturns = {};
  const contributions = { ...rawContributions };

  for (const seat of Object.keys(contributions)) {
    const uncalled = getUncalledBet(contributions, seat);
    if (uncalled > 0) {
      contributions[seat] -= uncalled;
      uncalledReturns[seat] = uncalled;
    }
  }

  // Build pots using all-in levels.
  // Sort all-in players by their contribution to find side-pot boundaries.
  const allSeats = Object.keys(contributions);
  const pots = [];
  const remaining = { ...contributions };

  // Sort all-in seats by contribution level (ascending).
  // Each all-in creates a cap for a pot level.
  const capLevels = [...allInSet]
    .map(s => contributions[s])
    .filter(v => v > 0)
    .sort((a, b) => a - b);

  // Remove duplicates.
  const uniqueCaps = [...new Set(capLevels)];

  let processedCap = 0;

  for (const cap of uniqueCaps) {
    const sliceSize = cap - processedCap;
    if (sliceSize <= 0) continue;

    const eligible = allSeats.filter(s => !foldedSet.has(s) && (contributions[s] ?? 0) >= cap);
    let potAmount = 0;

    for (const seat of allSeats) {
      const contrib = remaining[seat] ?? 0;
      const take = Math.min(contrib, sliceSize);
      remaining[seat] = contrib - take;
      potAmount += take;
    }

    if (potAmount > 0) {
      pots.push({ amount: potAmount, eligibleSeats: eligible });
    }

    processedCap = cap;
  }

  // Remaining chips (from non-all-in players or above highest all-in level).
  const totalRemaining = Object.values(remaining).reduce((s, v) => s + v, 0);
  if (totalRemaining > 0) {
    const mainEligible = allSeats.filter(s => !foldedSet.has(s) && (contributions[s] ?? 0) > processedCap);
    pots.push({ amount: totalRemaining, eligibleSeats: mainEligible });
  }

  return { adjustedContributions: contributions, uncalledReturns, pots };
}

/**
 * Distribute a single pot among winners.
 * Handles ties with odd chip rule.
 *
 * @param {number} amount
 * @param {string[]} winners - Seat IDs of winners (may be multiple for tie).
 * @param {string[]} seatOrder - All seats in clockwise order from dealer's left.
 * @returns {Object.<string, number>} - { seatId: chipsWon }
 */
export function distributePot(amount, winners, seatOrder) {
  if (winners.length === 0) return {};
  if (winners.length === 1) return { [winners[0]]: amount };

  const baseShare = Math.floor(amount / winners.length);
  const remainder = amount % winners.length;

  const result = {};
  for (const w of winners) {
    result[w] = baseShare;
  }

  // Distribute odd chips one at a time to winners closest to dealer's left.
  if (remainder > 0) {
    // Sort winners by their position in seatOrder (clockwise from dealer's left).
    const sorted = [...winners].sort((a, b) => seatOrder.indexOf(a) - seatOrder.indexOf(b));
    for (let i = 0; i < remainder; i++) {
      result[sorted[i % sorted.length]] += 1;
    }
  }

  return result;
}

/**
 * Full settlement calculation.
 *
 * @param {Object.<string, number>} rawContributions - Total chips each player put in this hand.
 * @param {string[]} foldedSeats
 * @param {string[]} allInSeats
 * @param {Object.<string, string[]>} potWinners - { potIndex: [winnerSeatIds] } — determined by evaluator.
 *   potWinners is passed in because the caller (hand-manager) handles evaluation.
 * @param {string[]} seatOrder - Clockwise from dealer's left for odd chip rule.
 * @param {Object.<string, number>} startingStacks - Stacks before this hand's betting started.
 * @returns {{ stackDeltas: Object.<string, number>, uncalledReturns: Object.<string, number>, pots: Array, valid: boolean, error?: string }}
 */
export function settle(rawContributions, foldedSeats, allInSeats, potWinners, seatOrder, startingStacks) {
  const { adjustedContributions, uncalledReturns, pots } = calculatePots(
    rawContributions, foldedSeats, allInSeats
  );

  const stackDeltas = {};
  for (const seat of Object.keys(rawContributions)) {
    stackDeltas[seat] = 0;
  }

  // Apply uncalled returns.
  for (const [seat, amount] of Object.entries(uncalledReturns)) {
    stackDeltas[seat] = (stackDeltas[seat] ?? 0) + amount;
  }

  // Distribute each pot.
  for (let i = 0; i < pots.length; i++) {
    const pot = pots[i];
    const winners = potWinners[i] ?? pot.eligibleSeats;
    const dist = distributePot(pot.amount, winners, seatOrder);
    for (const [seat, amount] of Object.entries(dist)) {
      stackDeltas[seat] = (stackDeltas[seat] ?? 0) + amount;
    }
  }

  // Chip conservation invariant check.
  const totalContributed = Object.values(rawContributions).reduce((s, v) => s + v, 0);
  const totalDistributed = Object.values(stackDeltas).reduce((s, v) => s + v, 0);

  if (totalContributed !== totalDistributed) {
    return {
      stackDeltas: {},
      uncalledReturns,
      pots,
      valid: false,
      error: `Chip conservation failed: contributed=${totalContributed}, distributed=${totalDistributed}`,
    };
  }

  return { stackDeltas, uncalledReturns, pots, valid: true };
}
