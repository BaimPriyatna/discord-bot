import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser, verifyUserLedgerInvariant, TX_TYPE } from '../src/shared/transactions.js';
import { getStash } from '../src/modules/stash/database.js';
import {
  holdBid, getAuctionHeld, getAuctionSettlement, settleAuction, cancelAuction,
} from '../src/modules/auction/economy.js';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { createAuction, startRound, placeBid, endBidding, resolveAuction } from '../src/modules/auction/core/engine.js';

const ctx = createAuctionContext();
const guildId = '100000000000000001';
const A = '200000000000000001';
const B = '200000000000000002';

describe('auction economy (ledger holds, settlement, stash award)', () => {
  let db;
  let users;

  beforeEach(() => {
    db = openDatabase(':memory:');
    users = { [A]: getOrCreateUser(db, guildId, A, 1000), [B]: getOrCreateUser(db, guildId, B, 1000) };
  });

  const balanceOf = id => db.prepare('SELECT balance FROM users WHERE id = ?').get(users[id].id).balance;
  const checkInvariants = () => {
    for (const id of [A, B]) expect(verifyUserLedgerInvariant(db, users[id].id)).toBe(true);
  };

  /** Engine auction with the two humans; every accepted bid is held in the ledger. */
  function startAuction(seed, ids = [A, B]) {
    const rng = createRng(seed);
    const state = createAuction({
      id: `auction-${seed}`,
      tier: 'bronze',
      humans: ids.map(id => ({ id, name: id, luck: 0, funds: balanceOf(id) })),
      ctx,
      rng,
    });
    startRound(ctx, state, rng);
    return { state, rng };
  }

  function bid(state, seatId, amount) {
    const placed = placeBid(ctx, state, seatId, amount);
    expect(placed.ok).toBe(true);
    const hold = holdBid(db, {
      guildId, discordUserId: seatId, auctionId: state.id, bidSeq: placed.seq, delta: placed.delta,
    });
    expect(hold.ok).toBe(true);
  }

  const finish = (state, rng) => {
    state.phase = 'ended';
    return resolveAuction(ctx, state, rng);
  };
  const clearBots = state => state.seats.filter(s => s.kind === 'bot').forEach(s => { s.bid = 0; });

  describe('holds', () => {
    it('a raise holds only the difference and the ledger stays consistent', () => {
      const { state, rng } = startAuction('hold');
      // The engine allows one bid per seat per round; raises land in the next round.
      bid(state, A, 100);
      expect(balanceOf(A)).toBe(900);
      endBidding(ctx, state);
      startRound(ctx, state, rng);
      bid(state, A, 150);
      expect(balanceOf(A)).toBe(850);
      endBidding(ctx, state, rng);
      startRound(ctx, state, rng);
      bid(state, A, 200);
      expect(balanceOf(A)).toBe(800);

      expect(getAuctionHeld(db, state.id, users[A].id)).toBe(200);
      const rows = db.prepare('SELECT type, table_id FROM chip_transactions WHERE type = ?').all(TX_TYPE.AUCTION_BID_HOLD);
      expect(rows).toHaveLength(3);
      expect(rows.every(r => r.table_id === state.id)).toBe(true);
      checkInvariants();
    });

    it('is idempotent per bid sequence', () => {
      const args = { guildId, discordUserId: A, auctionId: 'x', bidSeq: 1, delta: 100 };
      expect(holdBid(db, args).ok).toBe(true);
      expect(holdBid(db, args)).toMatchObject({ ok: false, duplicate: true });
      expect(balanceOf(A)).toBe(900);
    });

    it('refuses a late hold once the auction is settled or cancelled', () => {
      const { state } = startAuction('late');
      bid(state, A, 200);
      cancelAuction(db, { auctionId: state.id, guildId });

      const late = holdBid(db, { guildId, discordUserId: A, auctionId: state.id, bidSeq: 99, delta: 50 });
      expect(late).toMatchObject({ ok: false, error: 'Auction already settled.' });
      expect(balanceOf(A)).toBe(1000);
      checkInvariants();
    });

    it('refuses holds beyond the balance, invalid amounts and unknown accounts', () => {
      expect(holdBid(db, { guildId, discordUserId: A, auctionId: 'x', bidSeq: 1, delta: 1500 }))
        .toMatchObject({ ok: false, error: 'Not enough balance.' });
      expect(holdBid(db, { guildId, discordUserId: A, auctionId: 'x', bidSeq: 2, delta: 0 }).ok).toBe(false);
      expect(holdBid(db, { guildId, discordUserId: 'ghost', auctionId: 'x', bidSeq: 3, delta: 10 }).ok).toBe(false);
      expect(balanceOf(A)).toBe(1000);
    });
  });

  describe('settlement', () => {
    it('human winner pays the held bid and receives every item; the loser is refunded in full', () => {
      const { state, rng } = startAuction('win');
      bid(state, A, 600);
      bid(state, B, 400);
      clearBots(state);
      const result = finish(state, rng);

      const settled = settleAuction(db, { auctionId: state.id, guildId, result, now: 5000 });
      expect(settled).toMatchObject({ ok: true, paid: { seatId: A, amount: 600 } });
      expect(settled.refunded).toEqual([{ seatId: B, amount: 400, balanceAfter: 1000 }]);

      expect(balanceOf(A)).toBe(400); // paid 600
      expect(balanceOf(B)).toBe(1000); // refunded
      const stash = getStash(db, users[A].id);
      expect(stash.reduce((s, row) => s + row.quantity, 0)).toBe(state.board.items.length);
      expect(getStash(db, users[B].id)).toEqual([]);
      expect(getAuctionSettlement(db, state.id)).toMatchObject({ outcome: 'winner', guild_id: guildId, settled_at: 5000 });
      checkInvariants();
    });

    it('a bot winner discards the items and refunds every human', () => {
      const { state, rng } = startAuction('botwin');
      bid(state, A, 150);
      bid(state, B, 100);
      const bot = state.seats.find(s => s.kind === 'bot');
      state.seats.filter(s => s.kind === 'bot').forEach(s => { s.bid = 0; });
      bot.bid = 10 ** 6;
      const result = finish(state, rng);

      const settled = settleAuction(db, { auctionId: state.id, guildId, result });
      expect(settled.ok).toBe(true);
      expect(settled.paid).toBeNull();
      expect(balanceOf(A)).toBe(1000);
      expect(balanceOf(B)).toBe(1000);
      expect(getStash(db, users[A].id)).toEqual([]);
      checkInvariants();
    });

    it('no valid bid: nothing moves but the auction is marked settled', () => {
      const { state, rng } = startAuction('nobody');
      clearBots(state);
      const result = finish(state, rng);

      expect(settleAuction(db, { auctionId: state.id, guildId, result })).toMatchObject({ ok: true, refunded: [] });
      expect(getAuctionSettlement(db, state.id).outcome).toBe('no_winner');
      expect(balanceOf(A)).toBe(1000);
    });

    it('settling twice never pays, refunds or awards twice', () => {
      const { state, rng } = startAuction('twice');
      bid(state, A, 600);
      bid(state, B, 400);
      clearBots(state);
      const result = finish(state, rng);

      expect(settleAuction(db, { auctionId: state.id, guildId, result }).ok).toBe(true);
      const before = { a: balanceOf(A), b: balanceOf(B), stash: getStash(db, users[A].id) };

      expect(settleAuction(db, { auctionId: state.id, guildId, result })).toMatchObject({ ok: false, duplicate: true });
      expect(balanceOf(A)).toBe(before.a);
      expect(balanceOf(B)).toBe(before.b);
      expect(getStash(db, users[A].id)).toEqual(before.stash);
      checkInvariants();
    });

    it('rolls back completely when the engine result disagrees with the ledger', () => {
      const { state, rng } = startAuction('mismatch');
      bid(state, A, 600);
      bid(state, B, 400);
      clearBots(state);
      const result = structuredClone(finish(state, rng));
      result.payment.amount += 1;

      expect(() => settleAuction(db, { auctionId: state.id, guildId, result })).toThrow('HOLD_MISMATCH');
      expect(getAuctionSettlement(db, state.id)).toBeNull();
      expect(balanceOf(A)).toBe(400);
      expect(balanceOf(B)).toBe(600); // hold untouched, no partial refund
      expect(getStash(db, users[A].id)).toEqual([]);
      checkInvariants();
    });

    it('refuses to settle while a hold is neither paid nor refunded', () => {
      const { state, rng } = startAuction('unaccounted');
      bid(state, A, 600);
      bid(state, B, 400);
      clearBots(state);
      const result = structuredClone(finish(state, rng));
      result.refunds = [];

      expect(() => settleAuction(db, { auctionId: state.id, guildId, result })).toThrow('UNACCOUNTED_HOLD');
      expect(getAuctionSettlement(db, state.id)).toBeNull();
      expect(balanceOf(B)).toBe(600);
    });
  });

  describe('cancel', () => {
    it('refunds every hold in full, marks it cancelled, and is idempotent', () => {
      const { state, rng } = startAuction('cancel');
      bid(state, A, 300);
      endBidding(ctx, state);
      startRound(ctx, state, rng);
      bid(state, A, 500);
      bid(state, B, 250);
      expect(balanceOf(A)).toBe(500);

      const cancelled = cancelAuction(db, { auctionId: state.id, guildId });
      expect(cancelled.ok).toBe(true);
      expect(cancelled.refunded.map(r => [r.seatId, r.amount]).sort()).toEqual([[A, 500], [B, 250]]);
      expect(balanceOf(A)).toBe(1000);
      expect(balanceOf(B)).toBe(1000);
      expect(getAuctionSettlement(db, state.id).outcome).toBe('cancelled');

      expect(cancelAuction(db, { auctionId: state.id, guildId })).toMatchObject({ ok: false, duplicate: true });
      expect(balanceOf(A)).toBe(1000);
      checkInvariants();
    });

    it('a settled auction cannot be cancelled afterwards', () => {
      const { state, rng } = startAuction('settled-first');
      bid(state, A, 600);
      clearBots(state);
      const result = finish(state, rng);
      settleAuction(db, { auctionId: state.id, guildId, result });

      expect(cancelAuction(db, { auctionId: state.id, guildId })).toMatchObject({ ok: false, duplicate: true });
      expect(balanceOf(A)).toBe(400);
    });
  });
});
