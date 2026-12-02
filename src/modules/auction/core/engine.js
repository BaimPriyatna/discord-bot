import { generateBoard, revealRoundItems } from './board.js';
import { BOT_ROSTER, createBotState, decideBotBid } from './bots.js';
import { applyFinalUnveil } from './luck.js';
import { buildPublicSnapshot, expectedValue } from './public-info.js';
import { createRng } from './rng.js';

/**
 * Pure auction engine. No Discord, no database, no timers: callers drive the phases and persist
 * `state` (plain JSON). Funds/hold accounting (ledger) is layered on top of the deltas returned
 * by placeBid and the refunds/award returned by resolveAuction.
 *
 * Lifecycle: createAuction -> [startRound -> bids -> endBidding]x(1..5) -> resolveAuction.
 */

const fail = reason => ({ ok: false, reason });

const byBidDesc = (a, b) => b.bid - a.bid || a.bidSeq - b.bidSeq;

function rankedBidders(state) {
  return state.seats.filter(s => s.bid > 0).sort(byBidDesc);
}

export function createAuction({ id, tier = 'bronze', humans = [], ctx, rng }) {
  const { config } = ctx;
  if (humans.length > config.table.seats) throw new Error('TOO_MANY_PLAYERS');

  const botCount = config.table.seats - humans.length;
  const personas = rng.shuffle(BOT_ROSTER).slice(0, botCount);
  if (personas.length < botCount) throw new Error('NOT_ENOUGH_BOTS');

  const board = generateBoard({ tier, rng, ctx });
  const [luckMin, luckMax] = config.bots.luckRange;

  const humanSeats = humans.map(h => ({
    id: h.id, kind: 'human', name: h.name, luck: h.luck ?? 0, funds: h.funds, bid: 0, lastClosedBid: 0, bidSeq: 0, lastBidRound: 0,
  }));
  const botSeats = personas.map(persona => {
    const bot = createBotState(persona, rng, ctx, tier);
    return {
      id: `bot:${persona.id}`, kind: 'bot', name: persona.name,
      luck: luckMin + rng.int(luckMax - luckMin + 1),
      funds: bot.cap, bid: 0, lastClosedBid: 0, bidSeq: 0, lastBidRound: 0, bot,
    };
  });

  return {
    id, tier, status: 'active', round: 0, phase: 'idle',
    seats: [...humanSeats, ...botSeats],
    board, bidSeq: 0, bids: [], earlyWin: null, result: null,
  };
}

/** Reveal for the next round and open bidding. */
export function startRound(ctx, state, rng = createRng()) {
  const { config, pool } = ctx;
  if (state.result) throw new Error('AUCTION_SETTLED');
  if (state.phase === 'bidding') throw new Error('ROUND_IN_PROGRESS');
  if (state.round >= config.rounds.total) throw new Error('NO_MORE_ROUNDS');

  state.round += 1;
  const newlyRevealed = revealRoundItems(state.board, state.round, { config, pool, rng });
  state.phase = 'bidding';

  return {
    round: state.round,
    newlyRevealed,
  };
}

export function placeBid(ctx, state, seatId, amount) {
  if (state.phase !== 'bidding') return fail('not_bidding');
  const seat = state.seats.find(s => s.id === seatId);
  if (!seat) return fail('unknown_seat');
  if (!Number.isInteger(amount) || amount <= 0) return fail('invalid_amount');
  if (seat.lastBidRound === state.round) return fail('already_bid_this_round');

  const tierCfg = ctx.config.tiers[state.tier];
  if (seat.bid === 0) {
    if (amount < tierCfg.openingBid) return fail('below_opening');
  } else {
    if (amount <= seat.bid) return fail('not_a_raise');
    if (amount - seat.bid < tierCfg.minRaiseIncrement) return fail('below_increment');
  }
  if (amount > seat.funds) return fail('insufficient_funds');

  const delta = amount - seat.bid;
  seat.bid = amount;
  seat.bidSeq = ++state.bidSeq;
  seat.lastBidRound = state.round;
  state.bids.push({ seq: seat.bidSeq, seatId, amount, round: state.round });
  return { ok: true, seq: seat.bidSeq, delta, amount };
}

/** Compute (once) and place one bot's bid for the current round. Returns null if it does not raise. */
export function placeBotBid(ctx, state, seatId, rng, snapshot = buildPublicSnapshot(state, ctx.pool)) {
  const seat = state.seats.find(s => s.id === seatId && s.kind === 'bot');
  if (!seat) return null;

  const amount = decideBotBid(ctx, seat, snapshot, rng);
  if (amount <= seat.bid) return null;

  const res = placeBid(ctx, state, seat.id, amount);
  return res.ok ? { seatId: seat.id, ...res } : null;
}

/** Compute (once) and place every bot's bid for the current round, in random order. */
export function runBotBids(ctx, state, rng) {
  const snapshot = buildPublicSnapshot(state, ctx.pool);
  const placed = [];

  for (const seat of rng.shuffle(state.seats.filter(s => s.kind === 'bot'))) {
    const res = placeBotBid(ctx, state, seat.id, rng, snapshot);
    if (res) placed.push(res);
  }
  return placed;
}

export function evaluateEarlyWin(ctx, state) {
  const { config, pool, stats } = ctx;
  const ranked = rankedBidders(state);
  if (ranked.length === 0) return { triggered: false };

  const tierCfg = config.tiers[state.tier];
  const multiplier = tierCfg.earlyWin?.multipliers?.[state.round] ?? config.earlyWin.multipliers[state.round];
  if (multiplier === undefined) return { triggered: false };

  const top = ranked[0].bid;
  const second = ranked[1]?.bid ?? 0;
  const expected = expectedValue(buildPublicSnapshot(state, pool), stats);
  const reserve = config.earlyWin.reserveFraction * expected;
  const floor = config.earlyWin.floorFraction * expected;

  return {
    triggered: top >= multiplier * Math.max(second, reserve) && top >= floor,
    top, second, reserve, floor, multiplier,
  };
}

/** Close bidding. Rounds 1-4 may end the auction early; round 5 always ends it. */
export function endBidding(ctx, state) {
  if (state.phase !== 'bidding') throw new Error('NOT_BIDDING');
  state.phase = 'ended';
  for (const seat of state.seats) seat.lastClosedBid = seat.bid;

  if (state.round >= ctx.config.rounds.total) return { done: true, reason: 'final_round' };

  const early = evaluateEarlyWin(ctx, state);
  if (early.triggered) {
    state.earlyWin = { round: state.round, top: early.top, second: early.second, reserve: early.reserve };
    return { done: true, reason: 'early_win', ...early };
  }
  return { done: false };
}

/**
 * Determine the winner, run Final Unveil with the winner's Luck, and build the settlement.
 * Idempotent: a settled auction returns the stored result and never rerolls anything.
 */
export function resolveAuction(ctx, state, rng) {
  if (state.result) return state.result;

  const { config, pool } = ctx;
  const ranked = rankedBidders(state);
  const winnerSeat = ranked[0] ?? null;

  const swaps = applyFinalUnveil({ state, pool, rng, config, luck: winnerSeat?.luck ?? 0 });

  const items = state.board.items.map(it => ({ idx: it.idx, itemId: it.finalItemId, originalItemId: it.itemId }));
  const totalValue = items.reduce((s, it) => s + pool.byId.get(it.itemId).value, 0);
  const winnerIsHuman = winnerSeat?.kind === 'human';

  const award = [];
  if (winnerIsHuman) {
    const counts = new Map();
    for (const it of items) counts.set(it.itemId, (counts.get(it.itemId) ?? 0) + 1);
    for (const [itemId, quantity] of counts) award.push({ itemId, quantity });
  }

  state.result = {
    outcome: winnerSeat ? 'winner' : 'no_winner',
    reason: state.earlyWin ? 'early_win' : 'final_round',
    round: state.round,
    winner: winnerSeat ? { seatId: winnerSeat.id, kind: winnerSeat.kind, name: winnerSeat.name, price: winnerSeat.bid } : null,
    payment: winnerIsHuman ? { seatId: winnerSeat.id, amount: winnerSeat.bid } : null,
    refunds: state.seats
      .filter(s => s.kind === 'human' && s.bid > 0 && s !== winnerSeat)
      .map(s => ({ seatId: s.id, amount: s.bid })),
    award,
    discarded: !winnerIsHuman,
    items,
    totalValue,
    swaps,
    bids: state.seats.map(s => ({ seatId: s.id, name: s.name, kind: s.kind, amount: s.bid, seq: s.bidSeq })),
  };
  state.status = 'settled';
  state.phase = 'settled';
  return state.result;
}

/**
 * What one viewer may see. Hidden items expose footprint only; other seats' bids and Luck are
 * never included before settlement; bot internals are never included at all.
 */
export function getPublicView(ctx, state, viewerId) {
  const { config, pool } = ctx;
  const snapshot = buildPublicSnapshot(state, pool);
  const revealed = new Map(snapshot.revealed.map(it => [it.idx, it]));
  const viewer = state.seats.find(s => s.id === viewerId);

  const view = {
    id: state.id,
    tier: state.tier,
    status: state.status,
    round: state.round,
    phase: state.phase,
    board: {
      cols: state.board.cols,
      rows: state.board.rows,
      items: state.board.items.map(it => {
        const known = revealed.get(it.idx);
        const sizeRevealed = Boolean(it.sizeRevealed || known);
        const rarityRevealed = Boolean(it.rarityRevealed || known);
        const entry = {
          idx: it.idx,
          revealSeq: it.revealSeq ?? null,
          sizeRevealed,
          rarityRevealed,
          revealed: Boolean(known),
        };
        if (sizeRevealed) {
          entry.x = it.x;
          entry.y = it.y;
          entry.w = it.w;
          entry.h = it.h;
        }
        if (rarityRevealed) {
          entry.rarity = known ? known.rarity : pool.byId.get(it.finalItemId ?? it.itemId).rarity;
          if (it.rarityCell) entry.rarityCell = it.rarityCell;
        }
        if (known) {
          entry.item = { id: known.id, name: known.name, rarity: known.rarity, value: known.value };
        }
        return entry;
      }),
    },
    revealedValue: snapshot.revealedValue,
    seats: state.seats.map(s => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      bid: state.phase === 'bidding' ? (s.lastClosedBid ?? 0) : s.bid,
    })),
    you: viewer ? {
      bid: viewer.bid,
      luck: viewer.luck,
      funds: viewer.funds,
      hasBidThisRound: viewer.lastBidRound === state.round,
    } : null,
  };

  if (config.table.showBidderCount) view.bidders = state.seats.filter(s => s.bid > 0).length;

  if (state.result) {
    const r = state.result;
    view.result = {
      outcome: r.outcome, reason: r.reason, round: r.round, winner: r.winner,
      totalValue: r.totalValue, bids: r.bids,
      swaps: r.swaps.map(sw => ({ idx: sw.idx, from: pool.byId.get(sw.from).name, to: pool.byId.get(sw.to).name })),
      items: r.items.map(it => {
        const def = pool.byId.get(it.itemId);
        return { idx: it.idx, id: def.id, name: def.name, rarity: def.rarity, value: def.value };
      }),
    };
  }
  return view;
}
