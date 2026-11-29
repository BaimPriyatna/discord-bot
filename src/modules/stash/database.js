import { runImmediate, nowUnix } from '../../shared/database.js';
import { applyAccountDeltaInTx, TX_TYPE } from '../../shared/transactions.js';

/**
 * Stash = per-guild item inventory, stored as stacks (user, item, quantity, reserved).
 * `reserved` is the part locked by an open /offer; it can be neither sold nor offered again.
 * Item values belong to the item definition, so callers pass the unit value when selling.
 */

const isPositiveInt = n => Number.isInteger(n) && n > 0;

/** Add items inside the current transaction (e.g. auction settlement). */
export function addItemsInTx(db, userId, items, now = nowUnix()) {
  const upsert = db.prepare(`
    INSERT INTO stash_items (user_id, item_id, quantity, reserved, updated_at)
    VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(user_id, item_id) DO UPDATE
      SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at
  `);

  for (const { itemId, quantity } of items) {
    if (!itemId || !isPositiveInt(quantity)) throw new Error('INVALID_STASH_ITEM');
    upsert.run(userId, itemId, quantity, now);
  }
}

/** All stacks of a user, with the sellable amount (`available`). */
export function getStash(db, userId) {
  return db.prepare(`
    SELECT item_id AS itemId, quantity, reserved, quantity - reserved AS available
    FROM stash_items
    WHERE user_id = ?
    ORDER BY item_id
  `).all(userId);
}

export function getStashItem(db, userId, itemId) {
  return db.prepare(`
    SELECT item_id AS itemId, quantity, reserved, quantity - reserved AS available
    FROM stash_items
    WHERE user_id = ? AND item_id = ?
  `).get(userId, itemId) ?? null;
}

/**
 * Sell part of a stack for chips: quantity * unitValue * sellRate (rounded down).
 * Atomic and idempotent per interaction: retrying the same interaction never pays twice.
 */
export function sellFromStash(
  db,
  { guildId, userId, itemId, quantity, unitValue, sellRate = 1, interactionId, now = nowUnix() }
) {
  if (!isPositiveInt(quantity)) return { ok: false, reason: 'invalid_quantity', error: 'Invalid quantity.' };
  if (!Number.isInteger(unitValue) || unitValue < 0) throw new Error('INVALID_UNIT_VALUE');
  if (!interactionId) throw new Error('INTERACTION_ID_REQUIRED');

  const idempotencyKey = `stash_sell:${interactionId}`;

  return runImmediate(db, () => {
    const dup = db.prepare('SELECT id FROM chip_transactions WHERE idempotency_key = ?').get(idempotencyKey);
    if (dup) return { ok: false, duplicate: true, error: 'This sale has already been processed.' };

    const row = getStashItem(db, userId, itemId);
    if (!row || row.available < quantity) {
      return { ok: false, reason: 'insufficient_items', error: 'Not enough items available to sell.' };
    }

    const payout = Math.floor(quantity * unitValue * sellRate);

    db.prepare('UPDATE stash_items SET quantity = quantity - ?, updated_at = ? WHERE user_id = ? AND item_id = ?')
      .run(quantity, now, userId, itemId);
    db.prepare('DELETE FROM stash_items WHERE user_id = ? AND item_id = ? AND quantity = 0').run(userId, itemId);

    const credit = applyAccountDeltaInTx(db, {
      guildId, userId, type: TX_TYPE.STASH_SELL, delta: payout, idempotencyKey, now,
    });
    if (!credit.ok) throw new Error(credit.error ?? 'STASH_SELL_FAILED'); // rolls the whole sale back

    return { ok: true, payout, sold: quantity, balanceAfter: credit.balanceAfter };
  });
}
