import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser } from '../src/shared/transactions.js';
import { applyCurse } from '../src/modules/curse/database.js';
import { getAuctionRow } from '../src/modules/auction/persistence.js';
import { createAuctionRunner } from '../src/modules/auction/runner.js';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { renderBoardGrid, renderLegend, itemSymbol } from '../src/modules/auction/text-board.js';
import { buildPayload } from '../src/modules/auction/messages.js';
import { createDiscordNotifier } from '../src/modules/auction/discord-notifier.js';
import * as auctionHandler from '../src/modules/auction/handler.js';

const ctx = createAuctionContext();
const GUILD = '100000000000000001';
const CHANNEL = '300000000000000001';
const A = '200000000000000001';
const B = '200000000000000002';
const START = 1_000_000_000_000;
const SEC = 1000;

function setup(seed = 'discord') {
  const db = openDatabase(':memory:');
  const clock = { t: START };
  const events = [];
  const runner = createAuctionRunner({
    db, ctx, notifier: { update: (id, e) => events.push([id, e]) },
    now: () => clock.t, rng: createRng(seed), setTimer: () => ({}), clearTimer: () => {},
  });
  getOrCreateUser(db, GUILD, A, 1);
  getOrCreateUser(db, GUILD, B, 1);
  return { db, clock, events, runner };
}

const player = (id, name = `P${id.slice(-1)}`) => ({ discordUserId: id, name });

async function startAuction(env) {
  const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
  await env.runner.join(lobby.auctionId, player(B));
  env.clock.t += 25 * SEC;
  await env.runner.advance(lobby.auctionId);
  return lobby.auctionId;
}

async function runUntil(env, id, predicate, step = 3 * SEC) {
  for (let i = 0; i < 400; i++) {
    const view = env.runner.getView(id, A);
    if (predicate(view)) return view;
    env.clock.t += step;
    await env.runner.advance(id);
  }
  throw new Error('runUntil gave up');
}

const json = payload => JSON.stringify(payload.embeds.map(e => e.toJSON()));
const buttonsOf = payload => payload.components.flatMap(row => row.toJSON().components);

describe('text board', () => {
  it('starts with an empty 12x10 grid and no legend items', async () => {
    const env = setup();
    const id = await startAuction(env);
    const { board } = env.runner.getView(id, A).auction;

    const lines = renderBoardGrid(board).split('\n');
    expect(lines).toHaveLength(10);
    for (const line of lines) expect(line).toHaveLength(23); // 12 cells + 11 spaces
    const cells = lines.flatMap(l => l.split(' '));
    expect(new Set(cells)).toEqual(new Set(['.']));
    expect(renderLegend(board)).toBe('No items revealed yet.');
  });

  it('reveals size, rarity, or full items progressively and numbers by reveal order', async () => {
    const env = setup();
    const id = await startAuction(env);
    await runUntil(env, id, v => v.stage === 'bidding');
    const { board } = env.runner.getView(id, A).auction;
    const legend = renderLegend(board).split('\n');
    const visible = board.items.filter(i => i.sizeRevealed || i.rarityRevealed || i.revealed);

    expect(visible.length).toBeGreaterThan(0);
    expect(legend).toHaveLength(visible.length);
    const sorted = [...visible].sort((a, b) => a.revealSeq - b.revealSeq);
    sorted.forEach((it, i) => {
      expect(it.revealSeq).toBe(i);
      if (it.revealed) expect(legend[i]).toContain(it.item.name);
      else if (it.rarityRevealed) expect(legend[i]).toContain(it.rarity);
      else expect(legend[i]).toMatch(/^\S {2}\?\?\? · \d×\d$/);
    });
    expect(board.items.some(i => !i.revealed)).toBe(true);
  });

  it('reveals all bids after a round closes while hiding current-round bids during bidding', async () => {
    const env = setup();
    const id = await startAuction(env);
    await runUntil(env, id, v => v.stage === 'bidding');

    const bidRes = await env.runner.bid(id, A, 50);
    expect(bidRes.ok).toBe(true);
    const duringBidding = env.runner.getView(id, B);
    expect(duringBidding.auction.seats.find(s => s.id === A).bid).toBe(0);

    await runUntil(env, id, v => v.stage === 'reveal_wait' && v.round === 1);
    const afterClose = env.runner.getView(id, B);
    expect(afterClose.auction.seats.find(s => s.id === A).bid).toBe(50);
    expect(json(buildPayload(afterClose))).toContain('50');
  });
});

describe('messages', () => {
  it('lobby: players, stakes and Join / Start buttons', async () => {
    const env = setup();
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    const payload = buildPayload(env.runner.getView(lobby.auctionId));

    expect(json(payload)).toContain(`<@${A}>`);
    expect(json(payload)).toContain('Opening bid');
    expect(buttonsOf(payload).map(b => b.custom_id)).toEqual([
      `auction:join:${lobby.auctionId}`, `auction:start:${lobby.auctionId}`,
    ]);
  });

  it('active: bid button only enabled during bidding, bots tagged, hidden items never named', async () => {
    const env = setup();
    const id = await startAuction(env);

    const waiting = buildPayload(env.runner.getView(id));
    expect(buttonsOf(waiting).find(b => b.custom_id.startsWith('auction:bid')).disabled).toBe(true);

    await runUntil(env, id, v => v.stage === 'bidding');
    const view = env.runner.getView(id);
    const bidding = buildPayload(view);
    expect(buttonsOf(bidding).find(b => b.custom_id.startsWith('auction:bid')).disabled).toBe(false);

    const text = json(bidding);
    expect(text).not.toContain('[BOT]');
    expect(text).toContain(`<@${A}>`);
    for (const it of view.auction.board.items.filter(i => !i.revealed)) {
      const hiddenName = ctx.pool.byId.get(JSON.parse(env.db.prepare('SELECT state_json FROM auctions WHERE id = ?').get(id).state_json).board.items[it.idx].itemId).name;
      const revealedNames = view.auction.board.items.filter(i => i.revealed).map(i => i.item.name);
      if (!revealedNames.includes(hiddenName)) expect(text).not.toContain(hiddenName);
    }
    expect(text).not.toContain('"bid"');
  });

  it('settled: winner, price, sorted bids and the unveil; cancelled: no buttons', async () => {
    const env = setup('settle-msg');
    env.db.prepare('UPDATE users SET balance = 100000 WHERE discord_user_id = ?').run(A);
    const id = await startAuction(env);
    await runUntil(env, id, v => v.stage === 'bidding');
    await env.runner.bid(id, A, 5000);
    const view = await runUntil(env, id, v => v.status === 'settled');

    const payload = buildPayload(view);
    const text = json(payload);
    expect(text).toContain('Auction settled');
    expect(text).toContain(`<@${A}> won for \`5,000\` chips`);
    expect(text).toContain('early win');
    expect(text).toContain('✓');
    expect(payload.components).toEqual([]);
    expect(view.auction.board.items.every(i => i.revealed)).toBe(true);

    const cancelled = buildPayload({ ...view, status: 'cancelled' });
    expect(json(cancelled)).toContain('refunded');
    expect(cancelled.components).toEqual([]);
  });
});

describe('discord notifier', () => {
  function notifierEnv() {
    const env = setup('notifier');
    const channel = { messages: { edit: vi.fn(async () => ({})) }, send: vi.fn(async () => ({ id: 'new-msg' })) };
    const client = { channels: { fetch: vi.fn(async () => channel) } };
    const notifier = createDiscordNotifier({ client, db: env.db, getRunner: () => env.runner });
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });
    return { ...env, channel, client, notifier, id: lobby.auctionId };
  }

  it('ignores the initial lobby event (the command reply creates that message)', async () => {
    const n = notifierEnv();
    await n.notifier.update(n.id, 'lobby');
    expect(n.channel.send).not.toHaveBeenCalled();
    expect(n.channel.messages.edit).not.toHaveBeenCalled();
  });

  it('edits the existing message instead of posting a new one', async () => {
    const n = notifierEnv();
    n.db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run('msg-1', n.id);
    await n.notifier.update(n.id, 'lobby');

    expect(n.channel.messages.edit).toHaveBeenCalledTimes(1);
    expect(n.channel.messages.edit.mock.calls[0][0]).toBe('msg-1');
    expect(n.channel.send).not.toHaveBeenCalled();
  });

  it('posts a replacement and stores its id when the message was deleted', async () => {
    const n = notifierEnv();
    n.db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run('gone', n.id);
    n.channel.messages.edit.mockRejectedValueOnce(Object.assign(new Error('Unknown Message'), { code: 10008 }));
    await n.notifier.update(n.id, 'active');

    expect(n.channel.send).toHaveBeenCalledTimes(1);
    expect(getAuctionRow(n.db, n.id).message_id).toBe('new-msg');
  });

  it('creates a message after a recovery when none was ever stored', async () => {
    const n = notifierEnv();
    await n.notifier.update(n.id, 'recovered');
    expect(n.channel.send).toHaveBeenCalledTimes(1);
    expect(getAuctionRow(n.db, n.id).message_id).toBe('new-msg');
  });

  it('serializes updates for one auction and survives Discord errors', async () => {
    const n = notifierEnv();
    n.db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run('msg-1', n.id);
    const order = [];
    n.channel.messages.edit.mockImplementation(async (_id, payload) => {
      order.push(`start-${order.length}`);
      await new Promise(r => setTimeout(r, 5));
      order.push(`end-${order.length}`);
      return payload;
    });
    await Promise.all([n.notifier.update(n.id, 'lobby'), n.notifier.update(n.id, 'lobby')]);
    expect(order).toEqual(['start-0', 'end-1', 'start-2', 'end-3']);

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    n.channel.messages.edit.mockRejectedValueOnce(new Error('rate limited'));
    await expect(n.notifier.update(n.id, 'lobby')).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('auction handler', () => {
  let env;

  const interaction = (overrides = {}) => ({
    user: { id: A, username: 'alice' },
    member: { displayName: 'Alice' },
    guildId: GUILD,
    channelId: CHANNEL,
    client: {},
    channel: { isThread: () => false },
    reply: vi.fn(async () => ({ id: 'msg-1' })),
    showModal: vi.fn(),
    options: { getString: () => null },
    ...overrides,
  });
  const modalSubmit = (id, value, user = A) => interaction({
    customId: `auction:bidmodal:${id}`, user: { id: user, username: 'u' },
    fields: { getTextInputValue: () => value },
  });
  const button = (action, id, user = A) => interaction({ customId: `auction:${action}:${id}`, user: { id: user, username: 'u' } });
  const replyText = i => i.reply.mock.calls.at(-1)[0].content;

  beforeEach(() => {
    env = setup('handler');
    auctionHandler.__setRunner(env.runner);
  });

  it('/auction opens a lobby, stores the reply message id and blocks a second one in the channel', async () => {
    const first = interaction({ commandName: 'auction', options: { getString: () => 'silver' } });
    await auctionHandler.handleCommand(first, env.db);

    const row = env.db.prepare('SELECT * FROM auctions').get();
    expect(row).toMatchObject({ tier: 'silver', status: 'lobby', message_id: 'msg-1', channel_id: CHANNEL });
    expect(first.reply.mock.calls[0][0]).toMatchObject({ fetchReply: true });

    const second = interaction({ commandName: 'auction', user: { id: B, username: 'b' } });
    await auctionHandler.handleCommand(second, env.db);
    expect(second.reply.mock.calls[0][0]).toMatchObject({ ephemeral: true, content: 'There is already an auction in this channel.' });
  });

  it('/auction ignores other commands and refuses threads', async () => {
    await auctionHandler.handleCommand(interaction({ commandName: 'stash' }), env.db);
    const threaded = interaction({ commandName: 'auction', channel: { isThread: () => true } });
    await auctionHandler.handleCommand(threaded, env.db);
    expect(replyText(threaded)).toContain('regular text channel');
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM auctions').get().n).toBe(0);
  });

  it('join keeps Luck private (ephemeral) and start-now is creator-only', async () => {
    applyCurse(env.db, B);
    const lobby = env.runner.createLobby({ guildId: GUILD, channelId: CHANNEL, creator: player(A), tier: 'bronze' });

    const join = button('join', lobby.auctionId, B);
    expect(await auctionHandler.handleComponent(join, {}, env.db)).toBe(true);
    expect(join.reply.mock.calls[0][0]).toMatchObject({ ephemeral: true });
    expect(replyText(join)).toContain('`-3`');

    const wrong = button('start', lobby.auctionId, B);
    await auctionHandler.handleComponent(wrong, {}, env.db);
    expect(replyText(wrong)).toContain('Only the auction creator');

    const right = button('start', lobby.auctionId, A);
    await auctionHandler.handleComponent(right, {}, env.db);
    expect(replyText(right)).toContain('Starting');
    expect(getAuctionRow(env.db, lobby.auctionId).status).toBe('active');
  });

  it('bid button: refuses outside bidding, opens a modal during bidding, rejects strangers', async () => {
    const id = await startAuction(env);

    const early = button('bid', id);
    await auctionHandler.handleComponent(early, {}, env.db);
    expect(replyText(early)).toContain('Bidding is not open');
    expect(early.showModal).not.toHaveBeenCalled();

    await runUntil(env, id, v => v.stage === 'bidding');
    const open = button('bid', id);
    await auctionHandler.handleComponent(open, {}, env.db);
    const modal = open.showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe(`auction:bidmodal:${id}`);
    expect(modal.components[0].components[0].placeholder).toBe('50');

    const stranger = button('bid', id, '999');
    await auctionHandler.handleComponent(stranger, {}, env.db);
    expect(replyText(stranger)).toContain('not part of this auction');
  });

  it('bid modal parses amounts, places the bid and reports it privately', async () => {
    const id = await startAuction(env);
    await runUntil(env, id, v => v.stage === 'bidding');

    for (const bad of ['abc', '', '-5', '1.5x', '1.5']) {
      const i = modalSubmit(id, bad);
      await auctionHandler.handleComponent(i, {}, env.db);
      expect(replyText(i)).toContain('whole number');
    }

    const ok = modalSubmit(id, ' 100 ');
    await auctionHandler.handleComponent(ok, {}, env.db);
    expect(ok.reply.mock.calls[0][0]).toMatchObject({ ephemeral: true });
    expect(replyText(ok)).toContain('Bid placed: `100`');
    expect(replyText(ok)).toContain('hidden');

    const low = modalSubmit(id, '110');
    await auctionHandler.handleComponent(low, {}, env.db);
    expect(replyText(low)).toBe('You can submit only one bid each round.');
  });

  it('My Status shows your own bid, free chips, private Luck and submitted-round state', async () => {
    const id = await startAuction(env);
    await runUntil(env, id, v => v.stage === 'bidding');
    await env.runner.bid(id, A, 100);

    const i = button('mine', id);
    await auctionHandler.handleComponent(i, {}, env.db);
    const text = replyText(i);
    expect(text).toContain('Current bid: `100`');
    expect(text).toContain('Free chips: `900`');
    expect(text).toContain('Luck (private)');
    expect(text).toContain('bid submitted');
  });

  it('does not claim components that are not its own', async () => {
    expect(await auctionHandler.handleComponent(interaction({ customId: 'poker:join:1' }), {}, env.db)).toBe(false);
    expect(await auctionHandler.handleComponent(interaction({ customId: 'auction:unknown:1' }), {}, env.db)).toBe(false);
  });
});
