import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase, runImmediate } from '../src/shared/database.js';
import { getOrCreateUser, verifyUserLedgerInvariant, TX_TYPE } from '../src/shared/transactions.js';
import { addItemsInTx, getStash, getStashItem, sellFromStash } from '../src/modules/stash/database.js';

const guildId = '100000000000000001';
const discordId = '200000000000000001';

describe('stash', () => {
  let db;
  let user;

  beforeEach(() => {
    db = openDatabase(':memory:');
    user = getOrCreateUser(db, guildId, discordId, 1000);
  });

  const add = items => runImmediate(db, () => addItemsInTx(db, user.id, items, 2000));
  const balance = () => db.prepare('SELECT balance FROM users WHERE id = ?').get(user.id).balance;

  it('adds items as stacks and accumulates quantity', () => {
    add([{ itemId: 'epic_2x2_a', quantity: 2 }, { itemId: 'rare_1x1_b', quantity: 1 }]);
    add([{ itemId: 'epic_2x2_a', quantity: 3 }]);

    expect(getStash(db, user.id)).toEqual([
      { itemId: 'epic_2x2_a', quantity: 5, reserved: 0, available: 5 },
      { itemId: 'rare_1x1_b', quantity: 1, reserved: 0, available: 1 },
    ]);
  });

  it('rejects invalid additions', () => {
    for (const bad of [0, -1, 1.5, '2']) {
      expect(() => add([{ itemId: 'x', quantity: bad }])).toThrow('INVALID_STASH_ITEM');
    }
    expect(() => add([{ itemId: '', quantity: 1 }])).toThrow('INVALID_STASH_ITEM');
    expect(getStash(db, user.id)).toEqual([]);
  });

  it('sells for quantity x value, writes a stash_sell ledger row and keeps the invariant', () => {
    add([{ itemId: 'epic_2x2_a', quantity: 5 }]);

    const sale = sellFromStash(db, {
      guildId, userId: user.id, itemId: 'epic_2x2_a', quantity: 3, unitValue: 81, interactionId: 'i-1',
    });
    expect(sale).toMatchObject({ ok: true, payout: 243, sold: 3, balanceAfter: 1243 });
    expect(balance()).toBe(1243);
    expect(getStashItem(db, user.id, 'epic_2x2_a').quantity).toBe(2);

    const row = db.prepare('SELECT * FROM chip_transactions WHERE idempotency_key = ?').get('stash_sell:i-1');
    expect(row).toMatchObject({ type: TX_TYPE.STASH_SELL, account_delta: 243, table_id: null });
    expect(verifyUserLedgerInvariant(db, user.id)).toBe(true);
  });

  it('rounds the payout down when sellRate is below 100%', () => {
    add([{ itemId: 'rare_1x1_a', quantity: 3 }]);
    const sale = sellFromStash(db, {
      guildId, userId: user.id, itemId: 'rare_1x1_a', quantity: 3, unitValue: 18, sellRate: 0.5, interactionId: 'i-2',
    });
    expect(sale.payout).toBe(27); // 3 * 18 * 0.5
    sellFromStash(db, { guildId, userId: user.id, itemId: 'none', quantity: 1, unitValue: 1, interactionId: 'i-x' });
    expect(verifyUserLedgerInvariant(db, user.id)).toBe(true);
  });

  it('removes a stack once it is sold out', () => {
    add([{ itemId: 'common_1x1_a', quantity: 2 }]);
    sellFromStash(db, { guildId, userId: user.id, itemId: 'common_1x1_a', quantity: 2, unitValue: 7, interactionId: 'i-3' });
    expect(getStashItem(db, user.id, 'common_1x1_a')).toBeNull();
  });

  it('never sells more than is available and never touches reserved items', () => {
    add([{ itemId: 'epic_2x2_a', quantity: 5 }]);
    db.prepare('UPDATE stash_items SET reserved = 4 WHERE user_id = ? AND item_id = ?').run(user.id, 'epic_2x2_a');

    const tooMany = sellFromStash(db, {
      guildId, userId: user.id, itemId: 'epic_2x2_a', quantity: 2, unitValue: 90, interactionId: 'i-4',
    });
    expect(tooMany).toMatchObject({ ok: false, reason: 'insufficient_items' });

    const fine = sellFromStash(db, {
      guildId, userId: user.id, itemId: 'epic_2x2_a', quantity: 1, unitValue: 90, interactionId: 'i-5',
    });
    expect(fine.ok).toBe(true);
    expect(getStashItem(db, user.id, 'epic_2x2_a')).toMatchObject({ quantity: 4, reserved: 4, available: 0 });
    expect(balance()).toBe(1090);
  });

  it('is idempotent: replaying an interaction never pays or removes twice', () => {
    add([{ itemId: 'epic_2x2_a', quantity: 5 }]);
    const args = { guildId, userId: user.id, itemId: 'epic_2x2_a', quantity: 2, unitValue: 90, interactionId: 'same' };

    expect(sellFromStash(db, args).ok).toBe(true);
    expect(sellFromStash(db, args)).toMatchObject({ ok: false, duplicate: true });
    expect(balance()).toBe(1180);
    expect(getStashItem(db, user.id, 'epic_2x2_a').quantity).toBe(3);
  });

  it('rejects invalid quantities and unknown items without side effects', () => {
    add([{ itemId: 'epic_2x2_a', quantity: 1 }]);
    for (const quantity of [0, -2, 1.5]) {
      expect(sellFromStash(db, {
        guildId, userId: user.id, itemId: 'epic_2x2_a', quantity, unitValue: 90, interactionId: `bad-${quantity}`,
      })).toMatchObject({ ok: false, reason: 'invalid_quantity' });
    }
    expect(sellFromStash(db, {
      guildId, userId: user.id, itemId: 'missing', quantity: 1, unitValue: 90, interactionId: 'bad-missing',
    })).toMatchObject({ ok: false, reason: 'insufficient_items' });
    expect(balance()).toBe(1000);
    expect(getStashItem(db, user.id, 'epic_2x2_a').quantity).toBe(1);
  });

  it('the schema refuses reserved > quantity', () => {
    expect(() => db.prepare(
      'INSERT INTO stash_items (user_id, item_id, quantity, reserved, updated_at) VALUES (?, ?, 1, 2, 1)'
    ).run(user.id, 'bad')).toThrow();
  });
});
