import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser, verifyUserLedgerInvariant } from '../src/shared/transactions.js';
import { applyCurse, getGlobalPlayerData } from '../src/modules/curse/database.js';
import { getStash } from '../src/modules/stash/database.js';
import { holdBid, getAuctionSettlement, getAuctionHeld } from '../src/modules/auction/economy.js';
import { getAuctionRow } from '../src/modules/auction/persistence.js';
import { createAuctionRunner } from '../src/modules/auction/runner.js';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';

const ctx = createAuctionContext();
const GUILD = '100000000000000001';
const OTHER_GUILD = '100000000000000002';
const CHANNEL = '300000000000000001';
const A = '200000000000000001';
const B = '200000000000000002';
const START = 1_000_000_000_000;
const SEC = 1000;

function setup({ seed = 'runner' } = {}) {
  const db = openDatabase(':memory:');
  const clock = { t: START };
  const events = [];
  const timers = [];
  const makeRunner = (rngSeed = seed) => createAuctionRunner({
    db,
    ctx,
    notifier: { update: (id, event) => events.push([id, event]) },
    now: () => clock.t,
    rng: createRng(rngSeed),
    setTimer: (fn, delay) => {
      const handle = { fn, delay, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimer: handle => { handle.cleared = true; },
  });
  const users = { [A]: getOrCreateUser(db, GUILD, A, 1), [B]: getOrCreateUser(db, GUILD, B, 1) };
  return { db, clock, events, timers, runner: makeRunner(), makeRunner, users };
}

const player = (id, name = `Player ${id.slice(-1)}`) => ({ discordUserId: id, name });
const balance = (db, id) => db.prepare('SELECT balance FROM users WHERE guild_id = ? AND discord_user_id = ?').get(GUILD, id).balance;
const eventsOf = (events, id) => events.filter(([i]) => i === id).map(([, e]) => e);

async function startAuction(env, { channel = CHANNEL, joiners = [B] } = {}) {
  const { runner, clock } = env;
  const lobby = runner.createLobby({ guildId: GUILD, channelId: channel, creator: player(A), tier: 'bronze' });
  expect(lobby.ok).toBe(true);
  for (const id of joiners) expect((await runner.join(lobby.auctionId, player(id))).ok).toBe(true);
  clock.t += 25 * SEC;
  await runner.advance(lobby.auctionId);
  return lobby.auctionId;
}

/** Move time forward in small steps until `predicate(view)` holds (or give up). */
async function runUntil(env, id, predicate, { step = 3 * SEC, max = 400 } = {}) {
  for (let i = 0; i < max; i++) {
    const view = env.runner.getView(id, A);
    if (predicate(view)) return view;
    env.clock.t += step;
    await env.runner.advance(id);
  }
  throw new Error('runUntil gave up');
}

const inBidding = view => view.status === 'active' && view.stage === 'bidding';
const finished = view => view.status !== 'lobby' && view.status !== 'active';

describe('lobby', () => {
  let env;
  beforeEach(() => { env = setup(); });

  it('creates a lobby, auto-joins the creator and snapshots their Luck from the global player', () => {
    getGlobalPlayerData(env.db, A);
    env.db.prepare('UPDATE global_players SET luck = 2 WHERE discord_user_id = ?').run(A);

    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    const view = env.runner.getView(lobby.auctionId, A);

    expect(view).toMatchObject({ kind: 'lobby', status: 'lobby', tier: 'bronze', seats: 6 });
    expect(view.players).toHaveLength(1);
    expect(view.players[0]).toMatchObject({ discord_user_id: A, luck: 2 });
    expect(view.deadlineMs).toBe(START + 20 * SEC);
    expect(eventsOf(env.events, lobby.auctionId)).toEqual(['lobby']);
  });

  it('a cursed player joins with Luck -3', async () => {
    applyCurse(env.db, B);
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    const joined = await env.runner.join(lobby.auctionId, player(B));
    expect(joined).toMatchObject({ ok: true, luck: -3 });
  });

  it('enforces the join rules', async () => {
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    const id = lobby.auctionId;

    expect(env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(B), tier: 'bronze' }).reason)
      .toBe('channel_busy');
    expect(env.runner.createLobby({ guildId: GUILD, channelId: 'other', creator: player(A), tier: 'bronze' }).reason)
      .toBe('already_in_auction');
    expect(env.runner.createLobby({ guildId: GUILD, channelId: 'x', creator: player(B), tier: 'nope' }).reason)
      .toBe('invalid_tier');

    expect((await env.runner.join(id, player(A))).reason).toBe('already_joined');
    expect((await env.runner.join('missing', player(B))).reason).toBe('not_found');

    env.db.prepare('UPDATE users SET balance = 10 WHERE guild_id = ? AND discord_user_id = ?').run(GUILD, B);
    expect((await env.runner.join(id, player(B))).reason).toBe('insufficient_funds');
  });

  it('allows the same player to join concurrent auctions in different guilds', () => {
    const first = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    getOrCreateUser(env.db, OTHER_GUILD, A, 1);

    const second = env.runner.createLobby({
      guildId: OTHER_GUILD, channelId: '300000000000000002', creator: player(A), tier: 'bronze',
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
  });

  it('refuses joins when the table is full or the window has closed', async () => {
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    for (let i = 3; i <= 7; i++) {
      const id = `20000000000000000${i}`;
      getOrCreateUser(env.db, GUILD, id, 1);
      expect((await env.runner.join(lobby.auctionId, player(id))).ok).toBe(true);
    }
    getOrCreateUser(env.db, GUILD, B, 1);
    expect((await env.runner.join(lobby.auctionId, player(B))).reason).toBe('table_full');

    env.clock.t += 21 * SEC;
    expect((await env.runner.join(lobby.auctionId, player(B))).reason).toBe('lobby_closed');
  });

  it('only the creator can start early; the table is filled with bots at start', async () => {
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    await env.runner.join(lobby.auctionId, player(B));

    expect((await env.runner.startNow(lobby.auctionId, B)).reason).toBe('not_creator');
    expect((await env.runner.startNow(lobby.auctionId, A)).ok).toBe(true);

    const view = env.runner.getView(lobby.auctionId, A);
    expect(view).toMatchObject({ kind: 'auction', status: 'active', stage: 'reveal_wait' });
    const seats = view.auction.seats;
    expect(seats).toHaveLength(6);
    expect(seats.filter(s => s.kind === 'human').map(s => s.id)).toEqual([A, B]);
    expect(new Set(seats.map(s => s.name)).size).toBe(6);
    expect((await env.runner.startNow(lobby.auctionId, A)).reason).toBe('not_in_lobby');
  });

  it('starts by itself when the join window expires, and not before', async () => {
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    env.clock.t += 19 * SEC;
    await env.runner.advance(lobby.auctionId);
    expect(env.runner.getView(lobby.auctionId).status).toBe('lobby');

    env.clock.t += 2 * SEC;
    await env.runner.advance(lobby.auctionId);
    expect(env.runner.getView(lobby.auctionId).status).toBe('active');
    expect(eventsOf(env.events, lobby.auctionId)).toContain('active');
  });
});

describe('timeline and bidding rules', () => {
  let env;
  let id;
  beforeEach(async () => {
    env = setup();
    id = await startAuction(env);
  });

  it('reveals only when the countdown is over, then opens a 30 second bidding window', async () => {
    expect((await env.runner.bid(id, A, 100)).reason).toBe('not_bidding');

    const started = env.runner.getView(id, A);
    expect(started.stage).toBe('reveal_wait');
    expect(started.auction.board.items.some(i => i.revealed)).toBe(false);

    env.clock.t = started.deadlineMs - 1;
    await env.runner.advance(id);
    expect(env.runner.getView(id, A).stage).toBe('reveal_wait');

    env.clock.t = started.deadlineMs;
    await env.runner.advance(id);
    const bidding = env.runner.getView(id, A);
    expect(bidding).toMatchObject({ stage: 'bidding', round: 1 });
    expect(bidding.deadlineMs).toBe(started.deadlineMs + 30 * SEC);
    expect(bidding.auction.board.items.some(i => i.sizeRevealed || i.rarityRevealed || i.revealed)).toBe(true);
  });

  it('allows one bid per round and holds only the increase between rounds', async () => {
    await runUntil(env, id, inBidding);

    expect((await env.runner.bid(id, 'stranger', 100)).reason).toBe('not_participant');
    expect((await env.runner.bid(id, A, 49)).reason).toBe('below_opening');
    expect((await env.runner.bid(id, A, 5000)).reason).toBe('insufficient_funds');

    const first = await env.runner.bid(id, A, 100);
    expect(first).toMatchObject({ ok: true, amount: 100, delta: 100, balanceAfter: 900 });
    expect((await env.runner.bid(id, A, 100)).reason).toBe('already_bid_this_round');
    expect((await env.runner.bid(id, A, 160)).reason).toBe('already_bid_this_round');

    env.clock.t += 31 * SEC;
    await env.runner.advance(id);
    env.clock.t += 11 * SEC;
    await env.runner.advance(id);
    expect(await env.runner.bid(id, A, 110)).toMatchObject({ ok: false, reason: 'below_increment' });
    expect(await env.runner.bid(id, A, 160)).toMatchObject({ ok: true, delta: 60, balanceAfter: 840 });
    expect(balance(env.db, A)).toBe(840);
    expect(getAuctionHeld(env.db, id, env.users[A].id)).toBe(160);

    // chips spent elsewhere mid-auction shrink what can still be bid
    env.db.prepare('UPDATE users SET balance = 5 WHERE id = ?').run(env.users[A].id);
    env.clock.t += 31 * SEC;
    await env.runner.advance(id);
    env.clock.t += 11 * SEC;
    await env.runner.advance(id);
    expect((await env.runner.bid(id, A, 220)).reason).toBe('insufficient_funds');
    expect(verifyUserLedgerInvariant(env.db, env.users[B].id)).toBe(true);
  });

  it('refuses bids once the bidding deadline has passed', async () => {
    const view = await runUntil(env, id, inBidding);
    env.clock.t = view.deadlineMs;
    expect((await env.runner.bid(id, A, 100)).reason).toBe('too_late');
    expect(balance(env.db, A)).toBe(1000);
  });

  it('accepts only the first concurrent bid in a round', async () => {
    await runUntil(env, id, inBidding);
    const results = await Promise.all([
      env.runner.bid(id, A, 100),
      env.runner.bid(id, A, 150),
      env.runner.bid(id, A, 200),
    ]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.slice(1).every(r => r.reason === 'already_bid_this_round')).toBe(true);
    expect(getAuctionHeld(env.db, id, env.users[A].id)).toBe(100);
    expect(balance(env.db, A)).toBe(900);
    expect(env.runner.getView(id, A).auction.you.bid).toBe(100);
  });

  it('never shows other seats\' bids while the auction is running', async () => {
    await runUntil(env, id, inBidding);
    await env.runner.bid(id, B, 300);
    const json = JSON.stringify(env.runner.getView(id, A));
    expect(json).not.toContain('"bid":300');
    expect(env.runner.getView(id, A).auction.you.bid).toBe(0);
  });

  it('keeps one timer armed for the next due moment and clears replaced ones', async () => {
    const live = () => env.timers.filter(t => !t.cleared);
    expect(live()).toHaveLength(1);
    await runUntil(env, id, inBidding);
    expect(live()).toHaveLength(1);
    expect(env.timers.length).toBeGreaterThan(1);
  });
});

describe('full auction', () => {
  it('plays through to settlement with consistent chips and stash', async () => {
    const env = setup({ seed: 'full-flow' });
    const id = await startAuction(env);

    let lastRound = 0;
    const view = await runUntil(env, id, v => {
      if (inBidding(v) && v.round !== lastRound) {
        lastRound = v.round;
        env.runner.bid(id, A, 100 + v.round * 40).catch(() => {});
        env.runner.bid(id, B, 90 + v.round * 30).catch(() => {});
      }
      return finished(v);
    });

    expect(view.status).toBe('settled');
    const result = view.auction.result;
    const settlement = getAuctionSettlement(env.db, id);
    expect(settlement.outcome).toBe(result.outcome);
    expect(eventsOf(env.events, id).filter(e => e === 'settled')).toHaveLength(1);

    const winner = result.winner;
    for (const uid of [A, B]) {
      const paid = winner && winner.seatId === uid ? winner.price : 0;
      expect(balance(env.db, uid)).toBe(1000 - paid);
      expect(verifyUserLedgerInvariant(env.db, env.users[uid].id)).toBe(true);
    }
    const stashed = uid => getStash(env.db, env.users[uid].id).reduce((s, r) => s + r.quantity, 0);
    expect(stashed(A) + stashed(B)).toBe(winner && winner.kind === 'human' ? result.items.length : 0);
    expect(result.bids).toHaveLength(6);
    expect(env.timers.filter(t => !t.cleared)).toHaveLength(0);
  });

  it('a decisive bid triggers an early win and the winner pays exactly that bid', async () => {
    const env = setup({ seed: 'early' });
    env.db.prepare('UPDATE users SET balance = 100000 WHERE id = ?').run(env.users[A].id);
    const id = await startAuction(env);

    await runUntil(env, id, inBidding);
    expect((await env.runner.bid(id, A, 5000)).ok).toBe(true);
    const view = await runUntil(env, id, finished);

    expect(view.status).toBe('settled');
    expect(view.auction.result).toMatchObject({ reason: 'early_win', round: 1 });
    expect(view.auction.result.winner).toMatchObject({ seatId: A, price: 5000 });
    expect(balance(env.db, A)).toBe(95000);
    expect(balance(env.db, B)).toBe(1000);
    expect(getStash(env.db, env.users[A].id).reduce((s, r) => s + r.quantity, 0)).toBe(view.auction.result.items.length);
  });
});

describe('restart recovery', () => {
  it('resumes a bidding auction from the database and finishes without double settlement', async () => {
    const env = setup({ seed: 'restart' });
    const id = await startAuction(env);
    const mid = await runUntil(env, id, v => inBidding(v) && v.round === 2);
    await env.runner.bid(id, A, 200);

    const before = JSON.parse(getAuctionRow(env.db, id).state_json);
    env.runner.clearAllTimers();

    const rebooted = env.makeRunner('after-restart');
    env.timers.length = 0;
    const summary = await rebooted.recover();
    expect(summary).toEqual({ resumed: [id], cancelled: [] });
    expect(env.timers.filter(t => !t.cleared).length).toBe(1);
    expect(eventsOf(env.events, id)).toContain('recovered');

    // bot decisions made before the restart are still there
    const after = JSON.parse(getAuctionRow(env.db, id).state_json);
    for (const seat of before.seats.filter(s => s.kind === 'bot')) {
      expect(after.seats.find(s => s.id === seat.id).bot.decisions).toMatchObject(seat.bot.decisions);
    }
    expect(after.seats.find(s => s.id === A).bid).toBe(200);
    expect(mid.round).toBe(2);

    env.runner = rebooted;
    const done = await runUntil(env, id, finished);
    expect(done.status).toBe('settled');
    expect(eventsOf(env.events, id).filter(e => e === 'settled')).toHaveLength(1);
    expect(verifyUserLedgerInvariant(env.db, env.users[A].id)).toBe(true);
    expect(verifyUserLedgerInvariant(env.db, env.users[B].id)).toBe(true);
  });

  it('after a long outage the overdue phase closes and the next one gets a fresh window', async () => {
    const env = setup({ seed: 'outage' });
    const id = await startAuction(env);
    await runUntil(env, id, inBidding);
    await env.runner.bid(id, A, 150);
    env.runner.clearAllTimers();

    env.clock.t += 60 * 60 * SEC;
    const rebooted = env.makeRunner('late');
    await rebooted.recover();

    // players are not punished for the downtime: bidding closed, the next reveal starts a fresh countdown
    const view = rebooted.getView(id, A);
    expect(view).toMatchObject({ status: 'active', stage: 'reveal_wait', round: 1 });
    expect(view.deadlineMs).toBe(env.clock.t + 10 * SEC);
    expect(view.auction.you.bid).toBe(150);

    env.runner = rebooted;
    const done = await runUntil(env, id, finished);
    expect(done.status).toBe('settled');
    expect(getAuctionSettlement(env.db, id)).not.toBeNull();
    expect(verifyUserLedgerInvariant(env.db, env.users[A].id)).toBe(true);
  });

  it('refunds and cancels an auction whose holds no longer match its state', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const env = setup({ seed: 'tamper' });
    const id = await startAuction(env);
    await runUntil(env, id, inBidding);
    await env.runner.bid(id, A, 200);
    expect(balance(env.db, A)).toBe(800);

    const row = getAuctionRow(env.db, id);
    const state = JSON.parse(row.state_json);
    state.seats.find(s => s.id === A).bid = 400; // state claims more than the ledger holds
    env.db.prepare('UPDATE auctions SET state_json = ? WHERE id = ?').run(JSON.stringify(state), id);
    env.runner.clearAllTimers();

    const rebooted = env.makeRunner('tamper-2');
    const summary = await rebooted.recover();
    expect(summary.cancelled).toEqual([id]);
    expect(getAuctionRow(env.db, id).status).toBe('cancelled');
    expect(getAuctionSettlement(env.db, id).outcome).toBe('cancelled');
    expect(balance(env.db, A)).toBe(1000);
    expect(eventsOf(env.events, id)).toContain('cancelled');
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('ignores finished auctions', async () => {
    const env = setup({ seed: 'finished' });
    const id = await startAuction(env);
    await runUntil(env, id, finished);
    const summary = await env.makeRunner().recover();
    expect(summary).toEqual({ resumed: [], cancelled: [] });
    expect(getAuctionRow(env.db, id).status).toBe('settled');
  });
});

describe('fail-safe', () => {
  it('cancels and refunds everyone when settlement finds a hold it cannot account for', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const env = setup({ seed: 'failsafe' });
    const id = await startAuction(env);
    await runUntil(env, id, inBidding);
    await env.runner.bid(id, A, 100);

    // a stray hold for a player who never bid in the engine state
    expect(holdBid(env.db, { guildId: GUILD, discordUserId: B, auctionId: id, bidSeq: 999, delta: 30 }).ok).toBe(true);
    expect(balance(env.db, B)).toBe(970);

    await runUntil(env, id, finished);
    expect(getAuctionRow(env.db, id).status).toBe('cancelled');
    expect(getAuctionSettlement(env.db, id).outcome).toBe('cancelled');
    expect(balance(env.db, A)).toBe(1000);
    expect(balance(env.db, B)).toBe(1000);
    expect(eventsOf(env.events, id)).toContain('cancelled');
    expect(verifyUserLedgerInvariant(env.db, env.users[A].id)).toBe(true);
    expect(verifyUserLedgerInvariant(env.db, env.users[B].id)).toBe(true);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
