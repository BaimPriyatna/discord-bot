import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase, runImmediate } from '../src/shared/database.js';
import { getOrCreateUser } from '../src/shared/transactions.js';
import { addItemsInTx, getStash } from '../src/modules/stash/database.js';
import * as stash from '../src/modules/stash/handler.js';

const GUILD = '100000000000000001';
const U = '200000000000000001';

describe('/stash', () => {
  let db;
  let user;

  const interaction = (overrides = {}) => ({
    user: { id: U }, guildId: GUILD, id: `i-${Math.random()}`,
    reply: vi.fn(), update: vi.fn(), showModal: vi.fn(),
    ...overrides,
  });
  const give = items => runImmediate(db, () => addItemsInTx(db, user.id, items, 5));
  const balance = () => db.prepare('SELECT balance FROM users WHERE id = ?').get(user.id).balance;
  const sellSubmit = (itemId, qty) => interaction({ customId: `stash:sell:${itemId}`, fields: { getTextInputValue: () => qty } });
  const lastReply = i => i.reply.mock.calls.at(-1)[0];

  beforeEach(() => {
    db = openDatabase(':memory:');
    user = getOrCreateUser(db, GUILD, U, 1);
  });

  it('shows an empty stash without controls', async () => {
    const i = interaction({ commandName: 'stash' });
    await stash.handleCommand(i, db);
    expect(lastReply(i)).toMatchObject({ ephemeral: true, components: [] });
    expect(JSON.stringify(lastReply(i).embeds[0].toJSON())).toContain('empty');
  });

  it('lists stacks with value and offers only sellable items in the select menu', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 3 }, { itemId: 'common_1x1_a', quantity: 2 }]);
    db.prepare('UPDATE stash_items SET reserved = 2 WHERE user_id = ? AND item_id = ?').run(user.id, 'common_1x1_a');

    const payload = stash.buildStashPayload(getStash(db, user.id));
    const text = JSON.stringify(payload.embeds[0].toJSON());
    expect(text).toContain('×3');
    expect(text).toContain('(2 locked)');

    const menu = payload.components[0].toJSON().components[0];
    expect(menu.custom_id).toBe('stash:select');
    expect(menu.options.map(o => o.value)).toEqual(['epic_2x2_a']); // the locked stack has nothing to sell
  });

  it('paginates large stashes', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      itemId: i % 2 ? 'epic_2x2_a' : 'rare_1x1_a', quantity: 1, reserved: 0, available: 1,
    }));
    const page0 = stash.buildStashPayload(rows, 0, 10);
    const nav = page0.components.at(-1).toJSON().components;
    expect(nav.map(b => [b.custom_id, b.disabled])).toEqual([['stash:page:-1', true], ['stash:page:1', false]]);

    const last = stash.buildStashPayload(rows, 99, 10).components.at(-1).toJSON().components;
    expect(last.map(b => b.disabled)).toEqual([false, true]);
  });

  it('page buttons update the same message', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 1 }]);
    const i = interaction({ customId: 'stash:page:0' });
    expect(await stash.handleComponent(i, {}, db)).toBe(true);
    expect(i.update).toHaveBeenCalledTimes(1);
  });

  it('selecting an item opens a quantity modal; unavailable items are refused', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 4 }]);
    const pick = interaction({ customId: 'stash:select', values: ['epic_2x2_a'] });
    await stash.handleComponent(pick, {}, db);
    const modal = pick.showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe('stash:sell:epic_2x2_a');
    expect(modal.components[0].components[0].value).toBe('1');

    const gone = interaction({ customId: 'stash:select', values: ['rare_1x1_a'] });
    await stash.handleComponent(gone, {}, db);
    expect(lastReply(gone).content).toContain('no longer have');
    expect(gone.showModal).not.toHaveBeenCalled();
  });

  it('sells a quantity, and "all" sells everything available, paying the item value', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 5 }]); // value 81 each
    db.prepare('UPDATE stash_items SET reserved = 1 WHERE user_id = ?').run(user.id);

    const some = sellSubmit('epic_2x2_a', '2');
    await stash.handleComponent(some, {}, db);
    expect(lastReply(some)).toMatchObject({ ephemeral: true });
    expect(lastReply(some).content).toContain('Sold 2×');
    expect(balance()).toBe(1000 + 162);

    const all = sellSubmit('epic_2x2_a', 'ALL');
    await stash.handleComponent(all, {}, db);
    expect(lastReply(all).content).toContain('Sold 2×'); // 5 - 1 reserved - 2 sold = 2 left
    expect(balance()).toBe(1000 + 162 + 162);
    expect(getStash(db, user.id)).toEqual([{ itemId: 'epic_2x2_a', quantity: 1, reserved: 1, available: 0 }]);
  });

  it('rejects bad quantities, over-selling and unknown items without paying anything', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 2 }]);
    for (const bad of ['abc', '0', '-1', '1.5']) {
      const i = sellSubmit('epic_2x2_a', bad);
      await stash.handleComponent(i, {}, db);
      expect(lastReply(i).content).toContain('whole number');
    }
    const tooMany = sellSubmit('epic_2x2_a', '3');
    await stash.handleComponent(tooMany, {}, db);
    expect(lastReply(tooMany).content).toBe('Not enough items available to sell.');

    give([{ itemId: 'mystery_item', quantity: 1 }]);
    const unknown = sellSubmit('mystery_item', '1');
    await stash.handleComponent(unknown, {}, db);
    expect(lastReply(unknown).content).toBe('That item cannot be sold.');
    expect(balance()).toBe(1000);
  });

  it('replaying the same interaction never pays twice', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 5 }]);
    const i = sellSubmit('epic_2x2_a', '1');
    await stash.handleComponent(i, {}, db);
    await stash.handleComponent(i, {}, db);
    expect(lastReply(i).content).toBe('This sale has already been processed.');
    expect(balance()).toBe(1081);
  });

  it('ignores commands and components that are not its own', async () => {
    const other = interaction({ commandName: 'auction' });
    await stash.handleCommand(other, db);
    expect(other.reply).not.toHaveBeenCalled();
    expect(await stash.handleComponent(interaction({ customId: 'auction:join:1' }), {}, db)).toBe(false);
  });
});
