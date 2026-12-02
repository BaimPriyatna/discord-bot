import { randomUUID } from 'node:crypto';
import { runImmediate } from '../../shared/database.js';
import { ensureUserAccountInTx } from '../../shared/transactions.js';
import { getGlobalPlayerData } from '../curse/database.js';
import { createRng } from './core/rng.js';
import {
  createAuction, startRound, placeBid, placeBotBid, endBidding, resolveAuction, getPublicView,
} from './core/engine.js';
import { holdBidInTx, settleAuctionInTx, cancelAuctionInTx, getAuctionHeld } from './economy.js';
import {
  getAuctionRow, listOpenAuctions, getPlayers, findOpenAuctionForUser,
  insertLobby, insertPlayer, saveAuction,
} from './persistence.js';

const MAX_TIMER_MS = 2 ** 31 - 1;
const MAX_STEPS_PER_ADVANCE = 100;

const fail = (reason, error) => ({ ok: false, reason, error });

/** Thrown inside a transaction to roll it back and hand `result` to the caller. */
class Abort extends Error {
  constructor(result) {
    super('abort');
    this.result = result;
  }
}

/**
 * Drives auctions through their lifecycle. Everything that matters is persisted (state JSON and
 * absolute millisecond deadlines), so a restart resumes exactly where it stopped: timers are only
 * wake-up hints, `advance()` always re-derives what is due from the stored deadlines.
 *
 * - `now`, `setTimer`, `clearTimer` and `rng` are injectable so tests can drive time manually.
 * - `notifier.update(auctionId, event)` is called after each committed change
 *   (events: lobby | active | settled | cancelled | recovered). It must never throw into the runner.
 * - Operations on one auction are serialized through a per-auction queue.
 */
export function createAuctionRunner({
  db,
  ctx,
  notifier = { update() {} },
  now = () => Date.now(),
  rng = createRng(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const { config } = ctx;
  const queues = new Map();
  const timers = new Map();

  const revealMs = () => config.rounds.revealCountdownSeconds * 1000;
  const biddingMs = () => config.rounds.biddingCountdownSeconds * 1000;
  const nowSec = (ms = now()) => Math.floor(ms / 1000);

  // ── plumbing ──────────────────────────────────────────────────────────────

  function enqueue(id, fn) {
    const previous = queues.get(id) ?? Promise.resolve();
    const next = previous.then(() => fn());
    queues.set(id, next.catch(() => {}));
    return next;
  }

  function notify(id, event) {
    try {
      const out = notifier.update(id, event);
      if (out && typeof out.catch === 'function') out.catch(err => console.error('[auction] notifier error:', err));
    } catch (err) {
      console.error('[auction] notifier error:', err);
    }
  }

  function userRow(guildId, discordUserId) {
    return db
      .prepare('SELECT id, balance FROM users WHERE guild_id = ? AND discord_user_id = ?')
      .get(guildId, discordUserId) ?? null;
  }

  /**
   * Read the row, run `mutate` and persist its patch in ONE transaction, then fire events.
   * `mutate({ row, state })` returns { result, patch?, events? }; throw Abort to roll back.
   */
  function commit(id, mutate) {
    let events = [];
    let patched = false;
    let result;

    try {
      result = runImmediate(db, () => {
        const row = getAuctionRow(db, id);
        if (!row) return fail('not_found', 'Auction not found.');
        const state = row.state_json ? JSON.parse(row.state_json) : null;

        const out = mutate({ row, state });
        if (out.patch) {
          saveAuction(db, row, out.patch, nowSec());
          patched = true;
        }
        events = out.events ?? [];
        return out.result;
      });
    } catch (err) {
      if (err instanceof Abort) return err.result;
      throw err;
    }

    if (patched) schedule(id);
    for (const event of events) notify(id, event);
    return result;
  }

  // ── timers (hints only; deadlines live in the database) ───────────────────

  function nextWake(row, state) {
    if (row.status === 'lobby') return row.deadline_at_ms;
    if (row.status !== 'active' || !state?.clock) return null;

    const { stage, deadlineMs, botBids } = state.clock;
    if (stage === 'bidding') {
      const pending = botBids.filter(b => !b.done).map(b => b.atMs);
      return Math.min(deadlineMs, ...pending);
    }
    return stage === 'reveal_wait' ? deadlineMs : null;
  }

  function schedule(id) {
    const existing = timers.get(id);
    if (existing !== undefined) {
      clearTimer(existing);
      timers.delete(id);
    }

    const row = getAuctionRow(db, id);
    if (!row) return;
    const state = row.state_json ? JSON.parse(row.state_json) : null;
    const wake = nextWake(row, state);
    if (wake === null || wake === undefined) return;

    const delay = Math.min(Math.max(0, wake - now()), MAX_TIMER_MS);
    timers.set(id, setTimer(() => {
      timers.delete(id);
      advance(id).catch(err => console.error('[auction] advance error:', err));
    }, delay));
  }

  function clearAllTimers() {
    for (const timer of timers.values()) clearTimer(timer);
    timers.clear();
  }

  // ── lifecycle steps ───────────────────────────────────────────────────────

  function startFromLobby(row, t) {
    const humans = getPlayers(db, row.id).map(p => ({
      id: p.discord_user_id,
      name: p.display_name,
      luck: p.luck,
      funds: userRow(row.guild_id, p.discord_user_id)?.balance ?? 0,
    }));

    const state = createAuction({ id: row.id, tier: row.tier, humans, ctx, rng });
    state.clock = { stage: 'reveal_wait', deadlineMs: t + revealMs(), botBids: [] };

    return {
      patch: { status: 'active', stage: 'reveal_wait', round: 0, deadline_at_ms: state.clock.deadlineMs, state },
      events: ['active'],
      result: true,
    };
  }

  function doReveal(state, t) {
    startRound(ctx, state, rng);
    const window = biddingMs();
    state.clock = {
      stage: 'bidding',
      deadlineMs: t + window,
      botBids: state.seats
        .filter(s => s.kind === 'bot')
        .map(s => ({ seatId: s.id, atMs: t + Math.floor(rng.range(0.1, 0.85) * window), done: false })),
    };
    return {
      patch: { stage: 'bidding', round: state.round, deadline_at_ms: state.clock.deadlineMs, state },
      events: ['active'],
      result: true,
    };
  }

  function settle(row, state) {
    const result = resolveAuction(ctx, state, rng);
    const settled = settleAuctionInTx(db, {
      auctionId: row.id, guildId: row.guild_id, result, now: nowSec(),
    });
    if (!settled.ok) throw new Error(`SETTLEMENT_FAILED: ${settled.error}`);

    state.clock = { stage: 'done', deadlineMs: null, botBids: [] };
    return {
      patch: { status: 'settled', stage: 'done', deadline_at_ms: null, state },
      events: ['settled'],
      result: true,
    };
  }

  function doEndBidding(row, state, t) {
    for (const bot of state.clock.botBids) {
      if (!bot.done) {
        bot.done = true;
        placeBotBid(ctx, state, bot.seatId, rng);
      }
    }

    const end = endBidding(ctx, state);
    if (end.done) return settle(row, state);

    state.clock = { stage: 'reveal_wait', deadlineMs: t + revealMs(), botBids: [] };
    return {
      patch: { stage: 'reveal_wait', deadline_at_ms: state.clock.deadlineMs, state },
      events: ['active'],
      result: true,
    };
  }

  /** Apply the single next due step, if any. Returns true when something changed. */
  function stepOnce(id) {
    const t = now();
    return commit(id, ({ row, state }) => {
      if (row.status === 'lobby') {
        return t >= row.deadline_at_ms ? startFromLobby(row, t) : { result: false };
      }
      if (row.status !== 'active') return { result: false };

      const { stage, deadlineMs, botBids } = state.clock;
      if (stage === 'reveal_wait') {
        return t >= deadlineMs ? doReveal(state, t) : { result: false };
      }
      if (stage === 'bidding') {
        const due = botBids.find(b => !b.done && b.atMs <= t);
        if (due) {
          due.done = true;
          placeBotBid(ctx, state, due.seatId, rng);
          return { patch: { state }, result: true };
        }
        return t >= deadlineMs ? doEndBidding(row, state, t) : { result: false };
      }
      return { result: false };
    });
  }

  /** Safe exit when something is inconsistent: refund every hold and close the auction. */
  function failSafeCancel(id, reason) {
    const done = commit(id, ({ row }) => {
      if (row.status !== 'lobby' && row.status !== 'active') return { result: false };
      const cancelled = cancelAuctionInTx(db, { auctionId: row.id, guildId: row.guild_id, now: nowSec() });
      if (!cancelled.ok && !cancelled.duplicate) throw new Error(cancelled.error ?? 'CANCEL_FAILED');
      return {
        patch: { status: 'cancelled', stage: 'done', deadline_at_ms: null },
        events: ['cancelled'],
        result: true,
      };
    });
    if (done) console.error(`[auction] ${id} cancelled and refunded (${reason}).`);
    return done;
  }

  function advance(id) {
    return enqueue(id, () => {
      for (let i = 0; i < MAX_STEPS_PER_ADVANCE; i++) {
        let progressed;
        try {
          progressed = stepOnce(id);
        } catch (err) {
          console.error(`[auction] step failed for ${id}:`, err);
          failSafeCancel(id, err.message);
          return;
        }
        if (!progressed) break;
      }
      schedule(id);
    });
  }

  // ── public operations ─────────────────────────────────────────────────────

  function checkCanJoin(guildId, discordUserId, tierCfg) {
    const user = ensureUserAccountInTx(db, guildId, discordUserId, nowSec());
    if (user.balance < tierCfg.openingBid) {
      return fail('insufficient_funds', `You need at least ${tierCfg.openingBid} chips to join this tier.`);
    }
    if (findOpenAuctionForUser(db, guildId, discordUserId)) {
      return fail('already_in_auction', 'You are already in another auction.');
    }
    return { ok: true };
  }

  function addPlayer(auctionId, guildId, player, t) {
    const global = getGlobalPlayerData(db, player.discordUserId);
    insertPlayer(db, {
      auctionId, discordUserId: player.discordUserId, displayName: player.name, luck: global.luck, now: nowSec(t),
    });
  }

  function createLobby({ guildId, channelId, creator, tier = 'bronze' }) {
    const tierCfg = config.tiers[tier];
    if (!tierCfg) return fail('invalid_tier', 'Unknown tier.');

    const id = randomUUID();
    const t = now();
    let out;
    try {
      out = runImmediate(db, () => {
        const allowed = checkCanJoin(guildId, creator.discordUserId, tierCfg);
        if (!allowed.ok) return allowed;

        insertLobby(db, {
          id, guildId, channelId, creatorDiscordId: creator.discordUserId, tier,
          deadlineMs: t + config.table.joinWindowSeconds * 1000, now: nowSec(t),
        });
        addPlayer(id, guildId, creator, t);
        return { ok: true, auctionId: id };
      });
    } catch (err) {
      if (/UNIQUE/i.test(err.message)) return fail('channel_busy', 'There is already an auction in this channel.');
      throw err;
    }

    if (out.ok) {
      schedule(id);
      notify(id, 'lobby');
    }
    return out;
  }

  function join(id, player) {
    return enqueue(id, () => commit(id, ({ row }) => {
      if (row.status !== 'lobby') return { result: fail('not_in_lobby', 'This auction is no longer open for joining.') };
      const t = now();
      if (t >= row.deadline_at_ms) return { result: fail('lobby_closed', 'The join window has closed.') };

      const players = getPlayers(db, id);
      if (players.some(p => p.discord_user_id === player.discordUserId)) {
        return { result: fail('already_joined', 'You already joined this auction.') };
      }
      if (players.length >= config.table.seats) return { result: fail('table_full', 'The table is full.') };

      const allowed = checkCanJoin(row.guild_id, player.discordUserId, config.tiers[row.tier]);
      if (!allowed.ok) return { result: allowed };

      addPlayer(id, row.guild_id, player, t);
      const luck = getPlayers(db, id).find(p => p.discord_user_id === player.discordUserId).luck;
      return { result: { ok: true, luck }, events: ['lobby'] };
    }));
  }

  function startNow(id, discordUserId) {
    return enqueue(id, () => commit(id, ({ row }) => {
      if (row.status !== 'lobby') return { result: fail('not_in_lobby', 'This auction has already started.') };
      if (row.creator_discord_id !== discordUserId) {
        return { result: fail('not_creator', 'Only the auction creator can start it early.') };
      }
      return { ...startFromLobby(row, now()), result: { ok: true } };
    }));
  }

  function bid(id, discordUserId, amount) {
    return enqueue(id, () => commit(id, ({ row, state }) => {
      if (row.status !== 'active' || state.clock.stage !== 'bidding') {
        return { result: fail('not_bidding', 'Bidding is not open right now.') };
      }
      if (now() >= state.clock.deadlineMs) return { result: fail('too_late', 'Bidding has closed for this round.') };

      const seat = state.seats.find(s => s.id === discordUserId && s.kind === 'human');
      if (!seat) return { result: fail('not_participant', 'You are not part of this auction.') };

      // The ledger is the source of truth for funds: what is already held plus what is free.
      const user = userRow(row.guild_id, discordUserId);
      seat.funds = seat.bid + (user?.balance ?? 0);

      const placed = placeBid(ctx, state, seat.id, amount);
      if (!placed.ok) return { result: { ...placed, error: bidErrorText(placed.reason, row.tier) } };

      const hold = holdBidInTx(db, {
        guildId: row.guild_id, discordUserId, auctionId: id, bidSeq: placed.seq, delta: placed.delta, now: nowSec(),
      });
      if (!hold.ok) throw new Abort(fail('hold_failed', hold.error ?? 'Could not hold chips for this bid.'));

      return {
        patch: { state },
        result: { ok: true, amount: placed.amount, delta: placed.delta, balanceAfter: hold.balanceAfter },
      };
    }));
  }

  function bidErrorText(reason, tier) {
    const tierCfg = config.tiers[tier];
    switch (reason) {
      case 'below_opening': return `The opening bid is ${tierCfg.openingBid} chips.`;
      case 'not_a_raise': return 'Your new bid must be higher than your current bid.';
      case 'already_bid_this_round': return 'You can submit only one bid each round.';
      case 'below_increment': return `A raise must be at least ${tierCfg.minRaiseIncrement} chips.`;
      case 'insufficient_funds': return 'You do not have enough chips for that bid.';
      case 'invalid_amount': return 'Enter a whole number of chips.';
      default: return 'That bid is not valid.';
    }
  }

  /** View for the Discord layer: lobby info, or the viewer-specific public auction view. */
  function getView(id, viewerId = null) {
    const row = getAuctionRow(db, id);
    if (!row) return null;

    const tierCfg = config.tiers[row.tier];
    const base = {
      id: row.id, guildId: row.guild_id, channelId: row.channel_id, messageId: row.message_id,
      creatorDiscordId: row.creator_discord_id, tier: row.tier, tierConfig: tierCfg,
      status: row.status, stage: row.stage, round: row.round, deadlineMs: row.deadline_at_ms,
    };

    if (!row.state_json) {
      return { ...base, kind: 'lobby', players: getPlayers(db, id), seats: config.table.seats };
    }

    const state = JSON.parse(row.state_json);
    return {
      ...base,
      kind: 'auction',
      totalRounds: config.rounds.total,
      auction: getPublicView(ctx, state, viewerId),
    };
  }

  /**
   * After a restart: verify every active auction against the ledger, resume the consistent ones
   * (overdue steps run immediately) and refund-and-cancel the inconsistent ones.
   */
  async function recover() {
    const summary = { resumed: [], cancelled: [] };

    for (const row of listOpenAuctions(db)) {
      if (row.status === 'active') {
        const state = JSON.parse(row.state_json);
        const consistent = state.seats
          .filter(s => s.kind === 'human')
          .every(seat => {
            const user = userRow(row.guild_id, seat.id);
            return (user ? getAuctionHeld(db, row.id, user.id) : 0) === seat.bid;
          });

        if (!consistent) {
          failSafeCancel(row.id, 'ledger holds do not match auction state after restart');
          summary.cancelled.push(row.id);
          continue;
        }
      }
      summary.resumed.push(row.id);
    }

    for (const id of summary.resumed) {
      notify(id, 'recovered');
      await advance(id);
      schedule(id);
    }
    return summary;
  }

  return {
    createLobby, join, startNow, bid, advance, recover, getView, schedule, clearAllTimers,
    // exposed for the Discord layer and tests
    enqueue,
  };
}
