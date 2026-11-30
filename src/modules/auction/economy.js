import { runImmediate, nowUnix } from '../../shared/database.js';
import { applyAccountDeltaInTx, TX_TYPE } from '../../shared/transactions.js';
import { addItemsInTx } from '../stash/database.js';

/**
 * Chip accounting for auctions, layered on the existing ledger.
 *
 * A bid is a HOLD: the chips leave `balance` through a ledger row (type auction_bid_hold,
 * table_id = auction id) so they cannot be spent elsewhere. A raise holds only the difference.
 * At settlement the winner's holds simply stay as the payment, every loser gets a full refund,
 * and the won items land in the stash, all in one transaction guarded by auction_settlements.
 * The engine's seat ids for humans are Discord user ids.
 */

const holdKey = (auctionId, discordUserId, bidSeq) => `auction_bid:${auctionId}:${discordUserId}:${bidSeq}`;
const refundKey = (auctionId, discordUserId) => `auction_refund:${auctionId}:${discordUserId}`;

function findUser(db, guildId, discordUserId) {
  return db
    .prepare('SELECT id, discord_user_id FROM users WHERE guild_id = ? AND discord_user_id = ?')
    .get(guildId, discordUserId) ?? null;
}

/**
 * Hold the difference of a new or raised bid inside the current transaction.
 * Idempotent per (auction, user, bidSeq); refused once the auction is settled.
 */
export function holdBidInTx(db, { guildId, discordUserId, auctionId, bidSeq, delta, now = nowUnix() }) {
  if (!Number.isInteger(delta) || delta <= 0) return { ok: false, error: 'Invalid bid amount.' };

  // A stale bid arriving after settlement would hold chips that nothing ever refunds.
  if (getAuctionSettlement(db, auctionId)) return { ok: false, error: 'Auction already settled.' };

  const user = findUser(db, guildId, discordUserId);
  if (!user) return { ok: false, error: 'Account not found.' };

  return applyAccountDeltaInTx(db, {
    guildId,
    userId: user.id,
    type: TX_TYPE.AUCTION_BID_HOLD,
    delta: -delta,
    tableId: auctionId,
    idempotencyKey: holdKey(auctionId, discordUserId, bidSeq),
    now,
  });
}

export function holdBid(db, args) {
  return runImmediate(db, () => holdBidInTx(db, args));
}

/** Total chips currently held for a user in an auction (sum of hold rows). */
export function getAuctionHeld(db, auctionId, userId) {
  return db.prepare(`
    SELECT COALESCE(-SUM(account_delta), 0) AS held
    FROM chip_transactions
    WHERE table_id = ? AND user_id = ? AND type = ?
  `).get(auctionId, userId, TX_TYPE.AUCTION_BID_HOLD).held;
}

export function getAuctionSettlement(db, auctionId) {
  return db.prepare('SELECT * FROM auction_settlements WHERE auction_id = ?').get(auctionId) ?? null;
}

function heldByUser(db, auctionId) {
  return db.prepare(`
    SELECT user_id AS userId, -SUM(account_delta) AS held
    FROM chip_transactions
    WHERE table_id = ? AND type = ?
    GROUP BY user_id
  `).all(auctionId, TX_TYPE.AUCTION_BID_HOLD);
}

function refundInTx(db, { guildId, auctionId, userId, discordUserId, amount, now }) {
  const res = applyAccountDeltaInTx(db, {
    guildId,
    userId,
    type: TX_TYPE.AUCTION_REFUND,
    delta: amount,
    tableId: auctionId,
    idempotencyKey: refundKey(auctionId, discordUserId),
    now,
  });
  if (!res.ok) throw new Error(res.error ?? 'REFUND_FAILED');
  return { seatId: discordUserId, amount, balanceAfter: res.balanceAfter };
}

/**
 * Settle a resolved auction exactly once.
 * Integrity guards (a violation throws and rolls everything back):
 *  - HOLD_MISMATCH: engine payment/refund differs from what the ledger actually holds
 *  - UNACCOUNTED_HOLD: someone has holds the engine result neither paid nor refunded
 */
export function settleAuctionInTx(db, { auctionId, guildId, result, now = nowUnix() }) {
  {
    if (getAuctionSettlement(db, auctionId)) {
      return { ok: false, duplicate: true, error: 'Auction already settled.' };
    }

    const accounted = new Set();
    let paid = null;

    if (result.payment) {
      const winner = findUser(db, guildId, result.payment.seatId);
      if (!winner || getAuctionHeld(db, auctionId, winner.id) !== result.payment.amount) {
        throw new Error('HOLD_MISMATCH');
      }
      accounted.add(winner.id);
      paid = { seatId: result.payment.seatId, amount: result.payment.amount };
    }

    const refunded = [];
    for (const refund of result.refunds) {
      const user = findUser(db, guildId, refund.seatId);
      if (!user || getAuctionHeld(db, auctionId, user.id) !== refund.amount) throw new Error('HOLD_MISMATCH');
      accounted.add(user.id);
      refunded.push(refundInTx(db, {
        guildId, auctionId, userId: user.id, discordUserId: refund.seatId, amount: refund.amount, now,
      }));
    }

    for (const row of heldByUser(db, auctionId)) {
      if (!accounted.has(row.userId)) throw new Error('UNACCOUNTED_HOLD');
    }

    if (result.award.length > 0) {
      const winner = findUser(db, guildId, result.payment.seatId);
      addItemsInTx(db, winner.id, result.award, now);
    }

    db.prepare('INSERT INTO auction_settlements (auction_id, guild_id, outcome, settled_at) VALUES (?, ?, ?, ?)')
      .run(auctionId, guildId, result.outcome, now);

    return { ok: true, paid, refunded, awarded: result.award };
  }
}

export function settleAuction(db, args) {
  return runImmediate(db, () => settleAuctionInTx(db, args));
}

/**
 * Abort an auction that cannot be resumed (lost state, cancelled lobby, unrecoverable restart):
 * refund every hold in full and mark it settled as `cancelled`. Idempotent.
 */
export function cancelAuctionInTx(db, { auctionId, guildId, now = nowUnix() }) {
  {
    if (getAuctionSettlement(db, auctionId)) {
      return { ok: false, duplicate: true, error: 'Auction already settled.' };
    }

    const refunded = [];
    for (const row of heldByUser(db, auctionId)) {
      const user = db.prepare('SELECT id, discord_user_id FROM users WHERE id = ?').get(row.userId);
      refunded.push(refundInTx(db, {
        guildId, auctionId, userId: user.id, discordUserId: user.discord_user_id, amount: row.held, now,
      }));
    }

    db.prepare('INSERT INTO auction_settlements (auction_id, guild_id, outcome, settled_at) VALUES (?, ?, ?, ?)')
      .run(auctionId, guildId, 'cancelled', now);

    return { ok: true, refunded };
  }
}

export function cancelAuction(db, args) {
  return runImmediate(db, () => cancelAuctionInTx(db, args));
}
