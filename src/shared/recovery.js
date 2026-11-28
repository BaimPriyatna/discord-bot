import { runImmediate, nowUnix } from './database.js';
import { TX_TYPE } from './transactions.js';
import { closeAndCashOutTableInTx } from '../modules/poker/modes/cash-game/cash-out.js';

/**
 * Recover all non-closed tables after a bot restart.
 * - Expired waiting tables: closed and refunded via cash_out.
 * - Active waiting tables: preserved so timers can be restored.
 * - Playing tables: in-progress hands voided, table closed, all stacks refunded via recovery_refund.
 */
export function recoverTables(db, now = nowUnix()) {
  return runImmediate(db, () => {
    const openTables = db
      .prepare("SELECT * FROM tables WHERE status IN ('waiting', 'playing')")
      .all();

    const closedTableIds = [];
    const preservedWaitingIds = [];

    for (const table of openTables) {
      if (table.status === 'waiting') {
        if (now >= table.waiting_expires_at) {
          closeAndCashOutTableInTx(db, {
            table,
            keyPrefix: 'cashout',
            txType: TX_TYPE.CASH_OUT,
            leftReason: 'waiting_timeout',
            now,
          });
          closedTableIds.push(table.id);
        } else {
          preservedWaitingIds.push(table.id);
        }
        continue;
      }

      // Playing table: void any interrupted hand and refund all seated/leaving players once.
      db.prepare(`
        UPDATE hands
        SET status = 'voided', current_seat = NULL, turn_deadline_at = NULL
        WHERE table_id = ? AND status = 'in_progress'
      `).run(table.id);

      closeAndCashOutTableInTx(db, {
        table,
        keyPrefix: 'recovery',
        txType: TX_TYPE.RECOVERY_REFUND,
        leftReason: 'recovery',
        now,
      });
      closedTableIds.push(table.id);
    }

    return { closedTableIds, preservedWaitingIds };
  });
}
