import { randomUUID } from 'crypto';
import { nowUnix } from '../../../../shared/database.js';
import {
  ensureUserAccountInTx,
  applyAccountDeltaInTx,
  TX_TYPE,
} from '../../../../shared/transactions.js';

export function formatNumber(n) {
  return n.toLocaleString('en-US');
}

/**
 * Parse and validate an integer chip input from a modal.
 * @param {string|number} raw
 * @returns {number|null}
 */
export function parseChipInt(raw) {
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

/**
 * Execute buy-in inside an active BEGIN IMMEDIATE transaction.
 */
export function buyInToTableInTx(
  db,
  { guildId, discordUserId, tableId, amount, interactionId, now = nowUnix() }
) {
  const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
  if (!table) {
    return { ok: false, error: 'Table not found.' };
  }
  if (table.status !== 'waiting') {
    return { ok: false, error: 'This table has already started.' };
  }

  const parsed = parseChipInt(amount);
  if (parsed === null || parsed < table.min_buy_in || parsed > table.max_buy_in) {
    return {
      ok: false,
      error: `Buy-in must be between ${formatNumber(table.min_buy_in)} and ${formatNumber(table.max_buy_in)}.`,
    };
  }

  const user = ensureUserAccountInTx(db, guildId, discordUserId, now);

  // Check if user is already seated at any active table in this guild.
  const activeSeat = db
    .prepare("SELECT table_id FROM table_players WHERE user_id = ? AND status = 'seated'")
    .get(user.id);
  if (activeSeat) {
    if (activeSeat.table_id === tableId) {
      return { ok: false, error: "You're already seated at this table." };
    }
    return { ok: false, error: "You're already seated at another table." };
  }

  const seatedPlayers = db
    .prepare("SELECT seat FROM table_players WHERE table_id = ? AND status = 'seated' ORDER BY seat ASC")
    .all(tableId);

  if (seatedPlayers.length >= table.max_players) {
    return { ok: false, error: 'This table is full.' };
  }

  if (user.balance < parsed) {
    return { ok: false, error: 'Not enough balance.' };
  }

  const takenSeats = new Set(seatedPlayers.map(p => p.seat));
  let assignedSeat = 1;
  while (takenSeats.has(assignedSeat)) assignedSeat++;

  const debit = applyAccountDeltaInTx(db, {
    guildId,
    userId: user.id,
    type: TX_TYPE.BUY_IN,
    delta: -parsed,
    tableId,
    idempotencyKey: interactionId,
    now,
  });
  if (!debit.ok) return debit;

  const tablePlayerId = randomUUID();
  db.prepare(`
    INSERT INTO table_players (
      id, table_id, user_id, seat, stack, status, left_reason, rebuy_deadline_at, joined_at, left_at
    ) VALUES (?, ?, ?, ?, ?, 'seated', NULL, NULL, ?, NULL)
  `).run(tablePlayerId, tableId, user.id, assignedSeat, parsed, now);

  const tablePlayer = db.prepare('SELECT * FROM table_players WHERE id = ?').get(tablePlayerId);

  return {
    ok: true,
    user,
    tablePlayer,
    balanceAfter: debit.balanceAfter,
    isFull: seatedPlayers.length + 1 >= table.max_players,
  };
}
