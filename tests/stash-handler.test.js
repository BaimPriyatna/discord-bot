import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MessageFlags } from 'discord.js';
import { openDatabase, runImmediate } from '../src/shared/database.js';
import { setEmojiMap } from '../src/shared/emojis.js';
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
  const sellSubmit = (itemId, qty) => interaction({ customId: `stash:sellmodal:${itemId}`, fields: { getTextInputValue: () => qty } });
  const lastReply = i => i.reply.mock.calls.at(-1)[0];

  beforeEach(() => {
    db = openDatabase(':memory:');
    user = getOrCreateUser(db, GUILD, U, 1);
  });

  const json = payload => payload.components[0].toJSON();
  const flat = c => [c, ...(c.components ?? []), ...(c.accessory ? [c.accessory] : [])].flatMap(x => (x === c ? [x] : flat(x)));
  const allText = payload => flat(json(payload)).filter(x => x.content).map(x => x.content).join('\n');
  const find = (payload, customId) => flat(json(payload)).find(x => x.custom_id === customId);

  it('shows an empty stash with header, sort and disabled Sell', async () => {
    const i = interaction({ commandName: 'stash' });
    await stash.handleCommand(i, db);
    const payload = lastReply(i);
    expect(payload.flags & MessageFlags.Ephemeral).toBeFalsy();
    expect(payload.flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(allText(payload)).toContain('empty');
    expect(find(payload, `stash:cat:0:id:${U}`)).toMatchObject({ label: '?' });
    expect(find(payload, `stash:sellmenu:0:id:${U}`).disabled).toBe(true);
  });

  it('lists each stack as rarity badge, item icon, name, price and quantity — no id, no totals', () => {
    setEmojiMap({ rarity_epic: '<:rarity_epic:1>', item_epic_2x2_a: '<:item_epic_2x2_a:2>', chip: '<:chip:3>' });
    give([{ itemId: 'epic_2x2_a', quantity: 3 }, { itemId: 'common_1x1_a', quantity: 2 }]);
    db.prepare('UPDATE stash_items SET reserved = 2 WHERE user_id = ? AND item_id = ?').run(user.id, 'common_1x1_a');

    const payload = stash.buildStashPayload(getStash(db, user.id), { owner: '<@1>' });
    const body = allText(payload);
    expect(body).toContain("<@1>'s Stash");
    expect(body).toContain('<:rarity_epic:1> <:item_epic_2x2_a:2> **Epic Relic 2×2A** · `81` <:chip:3> · ×3');
    expect(body).toContain('⬜ 📦 **Common Relic 1×1A**'); // no emoji uploaded yet: fallbacks
    expect(body).not.toContain('`common_1x1_a`');
    expect(body).not.toMatch(/total|🔒/i);
    setEmojiMap({});
    expect(find(payload, 'stash:sellmenu:0:id').disabled).toBe(false);
  });

  it('sorts by the chosen key and the select shows it as its placeholder', () => {
    give([{ itemId: 'common_1x1_a', quantity: 9 }, { itemId: 'mythic_1x1_a', quantity: 1 }, { itemId: 'rare_1x1_a', quantity: 4 }]);
    const rows = getStash(db, user.id);
    const order = sort => {
      const lines = allText(stash.buildStashPayload(rows, { sort })).split('\n').filter(l => l.includes('×'));
      return lines.map(l => l.match(/Relic/) && l.split('**')[1].split(' ')[0].toLowerCase() + '_1x1_a');
    };
    expect(order('id')).toEqual(['common_1x1_a', 'mythic_1x1_a', 'rare_1x1_a']);
    expect(order('rarity')).toEqual(['mythic_1x1_a', 'rare_1x1_a', 'common_1x1_a']);
    expect(order('quantity')).toEqual(['common_1x1_a', 'rare_1x1_a', 'mythic_1x1_a']);
    expect(find(stash.buildStashPayload(rows, { sort: 'value' }), 'stash:sort').placeholder).toBe('Sort by Value');
    expect(find(stash.buildStashPayload(rows, { sort: 'bogus' }), 'stash:sort').placeholder).toBe('Sort by Item ID');
  });

  it('paginates with ◀ n/N ▶ and keeps the sort in the button ids', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ itemId: `rare_1x1_${i}`, quantity: 1, reserved: 0, available: 1 }));
    const first = stash.buildStashPayload(rows, { page: 0, sort: 'name', size: 10 });
    const nav = flat(json(first)).filter(x => x.custom_id?.startsWith('stash:page') || x.custom_id?.startsWith('stash:noop'));
    expect(nav.map(b => [b.label, b.disabled])).toEqual([['◀', true], ['1/3', true], ['▶', false]]);
    expect(nav[2].custom_id).toBe('stash:page:1:name');

    const last = stash.buildStashPayload(rows, { page: 99, sort: 'name', size: 10 });
    const lastNav = flat(json(last)).filter(x => ['◀', '3/3', '▶'].includes(x.label));
    expect(lastNav.map(b => b.disabled)).toEqual([false, true, true]);
  });

  it('page and sort controls update the same message', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 1 }]);
    const page = interaction({ customId: 'stash:page:0:value' });
    expect(await stash.handleComponent(page, {}, db)).toBe(true);
    expect(page.update).toHaveBeenCalledTimes(1);

    const sort = interaction({ customId: 'stash:sort', values: ['quantity'] });
    await stash.handleComponent(sort, {}, db);
    // Sort without ownerId embedded → handler uses interaction.user.id → custom id gets ownerId suffix.
    const sortCustomId = `stash:sort:${U}`;
    const sortMenu = find(sort.update.mock.calls[0][0], sortCustomId);
    expect(sortMenu.placeholder).toBe('Sort by Quantity');
  });

  it('Sell button offers only sellable stacks of the shown page', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 3 }, { itemId: 'common_1x1_a', quantity: 2 }]);
    db.prepare('UPDATE stash_items SET reserved = 2 WHERE user_id = ? AND item_id = ?').run(user.id, 'common_1x1_a');

    const i = interaction({ customId: 'stash:sellmenu:0:id' });
    await stash.handleComponent(i, {}, db);
    const menu = lastReply(i).components[0].toJSON().components[0];
    expect(menu.custom_id).toBe('stash:select');
    expect(menu.options.map(o => o.value)).toEqual(['epic_2x2_a']); // the locked stack has nothing to sell
    expect(lastReply(i).ephemeral).toBe(true);

    const empty = interaction({ customId: 'stash:sellmenu:0:id' });
    db.prepare('DELETE FROM stash_items').run();
    await stash.handleComponent(empty, {}, db);
    expect(lastReply(empty).content).toContain('Nothing to sell');
  });

  it('? swaps the stash for the catalog of every item in the bot, with paging and a Back button', async () => {
    const open = interaction({ customId: `stash:cat:2:value:${U}` });
    await stash.handleComponent(open, {}, db);
    const payload = open.update.mock.calls[0][0];
    expect(allText(payload)).toContain('31');
    expect(allText(payload)).toContain('Rusty Compass'); // authored catalog, nothing owned yet
    expect(find(payload, `stash:page:2:value:${U}`)).toMatchObject({ label: '← Back' });
    expect(find(payload, `stash:catpage:1:2:value:${U}`)).toBeTruthy();

    const next = interaction({ customId: `stash:catpage:3:2:value:${U}` });
    await stash.handleComponent(next, {}, db);
    expect(find(next.update.mock.calls[0][0], `stash:catpage:2:2:value:${U}`)).toBeTruthy();
    expect(find(next.update.mock.calls[0][0], `stash:page:2:value:${U}`)).toBeTruthy();

    expect(flat(json(stash.buildCatalogPayload(999))).some(x => x.label === '2/2')).toBe(true);
  });

  it('Back returns from the catalog to the same stash page and sort', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 1 }]);
    const back = interaction({ customId: `stash:page:0:value:${U}` });
    await stash.handleComponent(back, {}, db);
    expect(find(back.update.mock.calls[0][0], `stash:sort:${U}`).placeholder).toBe('Sort by Value');
    expect(allText(back.update.mock.calls[0][0])).toContain('Stash');
  });

  it('selecting an item opens a quantity modal; unavailable items are refused', async () => {
    give([{ itemId: 'epic_2x2_a', quantity: 4 }]);
    const pick = interaction({ customId: 'stash:select', values: ['epic_2x2_a'] });
    await stash.handleComponent(pick, {}, db);
    const modal = pick.showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe('stash:sellmodal:epic_2x2_a');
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
