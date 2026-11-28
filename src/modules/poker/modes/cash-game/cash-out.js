import { nowUnix } from '../../../../shared/database.js';
import { applyAccountDeltaInTx, TX_TYPE } from '../../../../shared/transactions.js';

/**
 * Cash out a single table_player inside an active BEGIN IMMEDIATE transaction.
 * If stack === 0, marks player as left without creating a 0-chip ledger entry.
 */
export function cashOutPlayerInTx(
  db,
  { tablePlayer, guildId, keyPrefix = 'cashout', txType = TX_TYPE.CASH_OUT, leftReason = 'leave', now = nowUnix() }
) {
  if (tablePlayer.status === 'left') {
    return { ok: true, amount: 0, alreadyLeft: true };
  }

  const stack = tablePlayer.stack;
  if (stack > 0) {
    const credit = applyAccountDeltaInTx(db, {
      guildId,
      userId: tablePlayer.user_id,
      type: txType,
      delta: stack,
      tableId: tablePlayer.table_id,
      idempotencyKey: `${keyPrefix}:${tablePlayer.id}`,
      now,
    });
    if (!credit.ok && !credit.duplicate) {
      return credit;
    }
  }

  db.prepare(`
    UPDATE table_players
    SET stack = 0, status = 'left', left_reason = ?, rebuy_deadline_at = NULL, left_at = ?
    WHERE id = ?
  `).run(leftReason, now, tablePlayer.id);

  return { ok: true, amount: stack };
}

/**
 * Refund a non-host player leaving during waiting phase and delete their table_players row.
 * Per SPEC.md §5: when leaving a waiting table, delete table_players after refund succeeds.
 */
export function leaveWaitingPlayerInTx(db, { tablePlayer, guildId, now = nowUnix() }) {
  const stack = tablePlayer.stack;
  if (stack > 0) {
    const credit = applyAccountDeltaInTx(db, {
      guildId,
      userId: tablePlayer.user_id,
      type: TX_TYPE.CASH_OUT,
      delta: stack,
      tableId: tablePlayer.table_id,
      idempotencyKey: `cashout:${tablePlayer.id}`,
      now,
    });
    if (!credit.ok) return credit;
  }

  db.prepare('DELETE FROM table_players WHERE id = ?').run(tablePlayer.id);
  return { ok: true, amount: stack };
}

/**
 * Dissolve or close a table and cash out all remaining seated/leaving players.
 */
export function closeAndCashOutTableInTx(
  db,
  { table, keyPrefix = 'cashout', txType = TX_TYPE.CASH_OUT, leftReason = 'table_closed', now = nowUnix() }
) {
  const players = db
    .prepare("SELECT * FROM table_players WHERE table_id = ? AND status IN ('seated', 'leaving')")
    .all(table.id);

  for (const tp of players) {
    const res = cashOutPlayerInTx(db, {
      tablePlayer: tp,
      guildId: table.guild_id,
      keyPrefix,
      txType,
      leftReason,
      now,
    });
    if (!res.ok) return res;
  }

  db.prepare(`
    UPDATE tables
    SET status = 'closed', closed_at = ?, intermission_ends_at = NULL
    WHERE id = ?
  `).run(now, table.id);

  return { ok: true, refundedCount: players.length };
}
