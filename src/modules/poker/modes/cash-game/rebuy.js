import { runImmediate, nowUnix } from '../../../../shared/database.js';
import { applyAccountDeltaInTx, TX_TYPE } from '../../../../shared/transactions.js';
import { parseChipInt, formatNumber } from './buy-in.js';

/**
 * Determine whether a seated player is in rebuy or top-up mode and their allowed range.
 */
export function getAddChipsEligibility(db, tableId, discordUserId) {
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
  if (!table || table.status !== 'playing') {
    return { ok: false, error: 'Add Chips is only available between hands.' };
  }

  const inProgressHand = db
    .prepare("SELECT id FROM hands WHERE table_id = ? AND status = 'in_progress'")
    .get(tableId);
  if (inProgressHand) {
    return { ok: false, error: 'Add Chips is only available between hands.' };
  }

  const player = db
    .prepare(`
      SELECT tp.*, u.balance, u.guild_id
      FROM table_players tp
      JOIN users u ON u.id = tp.user_id
      WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status = 'seated'
    `)
    .get(tableId, discordUserId);

  if (!player) {
    return { ok: false, error: "You're not seated at this table." };
  }

  if (player.stack === 0) {
    return {
      ok: true,
      mode: 'rebuy',
      min: table.min_buy_in,
      max: table.max_buy_in,
      balance: player.balance,
      stack: player.stack,
    };
  }

  const maxTopUp = table.max_buy_in - player.stack;
  if (maxTopUp <= 0) {
    return { ok: false, error: 'Your stack is already at the maximum buy-in.' };
  }

  return {
    ok: true,
    mode: 'top_up',
    min: 1,
    max: maxTopUp,
    balance: player.balance,
    stack: player.stack,
  };
}

/**
 * Process Rebuy or Top-up atomically (re-validating all conditions inside BEGIN IMMEDIATE).
 */
export function addChips(db, { tableId, discordUserId, amount, interactionId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
    if (!table || table.status !== 'playing') {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    const inProgressHand = db
      .prepare("SELECT id FROM hands WHERE table_id = ? AND status = 'in_progress'")
      .get(tableId);
    if (inProgressHand) {
      return { ok: false, error: 'The next hand has already started.' };
    }

    const player = db
      .prepare(`
        SELECT tp.*, u.balance, u.guild_id
        FROM table_players tp
        JOIN users u ON u.id = tp.user_id
        WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status = 'seated'
      `)
      .get(tableId, discordUserId);

    if (!player) {
      return { ok: false, error: "You're not seated at this table." };
    }

    const parsed = parseChipInt(amount);
    const isRebuy = player.stack === 0;
    const minAmount = isRebuy ? table.min_buy_in : 1;
    const maxAmount = isRebuy ? table.max_buy_in : table.max_buy_in - player.stack;

    if (maxAmount <= 0) {
      return { ok: false, error: 'Your stack is already at the maximum buy-in.' };
    }

    if (parsed === null || parsed < minAmount || parsed > maxAmount) {
      return {
        ok: false,
        error: `Amount must be between ${formatNumber(minAmount)} and ${formatNumber(maxAmount)}.`,
      };
    }

    if (player.balance < parsed) {
      return { ok: false, error: 'Not enough balance.' };
    }

    const txType = isRebuy ? TX_TYPE.REBUY : TX_TYPE.TOP_UP;
    const debit = applyAccountDeltaInTx(db, {
      guildId: player.guild_id,
      userId: player.user_id,
      type: txType,
      delta: -parsed,
      tableId,
      idempotencyKey: interactionId,
      now,
    });
    if (!debit.ok) return debit;

    const newStack = player.stack + parsed;
    db.prepare(`
      UPDATE table_players
      SET stack = ?, rebuy_deadline_at = NULL
      WHERE id = ?
    `).run(newStack, player.id);

    return {
      ok: true,
      mode: isRebuy ? 'rebuy' : 'top_up',
      amount: parsed,
      newStack,
      balanceAfter: debit.balanceAfter,
    };
  });
}
