import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser } from '../src/shared/transactions.js';
import { createAuctionContext } from '../src/modules/auction/core/pool.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { createAuction, startRound, runBotBids, endBidding, getPublicView } from '../src/modules/auction/core/engine.js';
import { createAuctionRunner } from '../src/modules/auction/runner.js';
import { generateBoard } from '../src/modules/auction/core/board.js';
import { FONT_GLYPHS, GLYPH_HEIGHT, GLYPH_WIDTH, glyphFor } from '../src/modules/auction/renderer/bitmap-font.js';
import { boardPixelSize, computeLayout, containFit, coverFit } from '../src/modules/auction/renderer/layout.js';
import { createAssetStore } from '../src/modules/auction/renderer/assets.js';
import { createBoardRenderer, tint } from '../src/modules/auction/renderer/board-renderer.js';
import { itemSymbol } from '../src/modules/auction/text-board.js';
import { buildPayload } from '../src/modules/auction/messages.js';
import { createDiscordNotifier } from '../src/modules/auction/discord-notifier.js';

const ctx = createAuctionContext();
const quiet = { warn: vi.fn() };
const tmpDirs = [];

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auction-assets-'));
  tmpDirs.push(dir);
  return dir;
}

async function writePng(file, width, height, color) {
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, width, height);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await canvas.encode('png'));
}

async function pixelAt(buffer, x, y) {
  const img = await loadImage(buffer);
  const canvas = createCanvas(img.width, img.height);
  const g = canvas.getContext('2d');
  g.drawImage(img, 0, 0);
  const [r, gg, b] = g.getImageData(x, y, 1, 1).data;
  return [r, gg, b];
}

/** A running auction's public view with some rounds revealed (no Discord, no database). */
function auctionView(seed = 'render', rounds = 3, id = 'view-1') {
  const rng = createRng(seed);
  const state = createAuction({
    id, tier: 'gold', ctx, rng, humans: [{ id: 'you', name: 'You', luck: 0, funds: 1e6 }],
  });
  for (let r = 1; r <= rounds; r++) {
    startRound(ctx, state);
    runBotBids(ctx, state, rng);
    if (endBidding(ctx, state).done) break;
  }
  return { id, kind: 'auction', status: 'active', auction: getPublicView(ctx, state, 'you') };
}

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('layout', () => {
  it('tiles cover exactly the board with no overlap, and inner rects are inset by the gap', () => {
    const board = generateBoard({ tier: 'bronze', rng: createRng('layout'), ctx });
    const items = board.items.map(i => ({ ...i, revealed: false }));
    const layout = computeLayout({ ...board, items }, { cellSize: 128, gap: 3 });
    const { width, height } = boardPixelSize(board, 128);

    expect([width, height]).toEqual([1280, 1024]);
    expect(layout.reduce((s, t) => s + t.rect.w * t.rect.h, 0)).toBe(width * height);
    for (const t of layout) {
      expect(t.inner).toEqual({ x: t.rect.x + 3, y: t.rect.y + 3, w: t.rect.w - 6, h: t.rect.h - 6 });
      expect(t.rect.x + t.rect.w).toBeLessThanOrEqual(width);
      expect(t.rect.y + t.rect.h).toBeLessThanOrEqual(height);
    }
  });

  it('contain/cover fitting keep the aspect ratio and center', () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    expect(containFit(200, 100, box)).toEqual({ x: 0, y: 25, w: 100, h: 50 });
    expect(coverFit(200, 100, box)).toEqual({ x: -50, y: 0, w: 200, h: 100 });
  });
});

describe('bitmap font', () => {
  it('has a well-formed glyph for every symbol the board can use', () => {
    for (let i = 0; i < 36; i++) expect(FONT_GLYPHS[itemSymbol(i)]).toBeDefined();
    expect(FONT_GLYPHS['?']).toBeDefined();

    for (const [ch, rows] of Object.entries(FONT_GLYPHS)) {
      expect(rows, ch).toHaveLength(GLYPH_HEIGHT);
      for (const row of rows) expect(row).toMatch(new RegExp(`^[#.]{${GLYPH_WIDTH}}$`));
      expect(rows.join('').includes('#'), ch).toBe(true);
    }
    const unique = new Set(Object.values(FONT_GLYPHS).map(rows => rows.join('|')));
    expect(unique.size).toBe(Object.keys(FONT_GLYPHS).length);
    expect(glyphFor('@')).toBe(FONT_GLYPHS['?']);
  });

  it('tint mixes a colour toward the base', () => {
    expect(tint('#ff0000', '#000000', 0.5)).toBe('rgb(128, 0, 0)');
    expect(tint('#ff0000', '#000000', 0)).toBe('rgb(255, 0, 0)');
  });
});

describe('asset store', () => {
  it('returns null (warned once) for missing files and refuses paths outside the asset directory', async () => {
    const dir = tmpDir();
    await writePng(path.join(dir, 'auction/unknown.png'), 128, 128, '#ff00ff');
    fs.writeFileSync(path.join(path.dirname(dir), 'outside.png'), 'x');
    const logger = { warn: vi.fn() };
    const store = createAssetStore({ assetDir: dir, loadImage, logger });

    expect(await store.unknown()).toMatchObject({ width: 128, height: 128 });
    expect(await store.background()).toBeNull();
    expect(await store.background()).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);

    expect(await store.item({ image: `../${path.basename(dir)}/../outside.png` })).toBeNull();
    expect(await store.item({ image: '../outside.png' })).toBeNull();
    expect(await store.item(undefined)).toBeNull();
    expect(store.stats()).toEqual({ loaded: 1, missing: 3 });
  });
});

describe('board renderer', () => {
  it('renders a 1280x1024 PNG with no assets at all (procedural fallbacks) and never throws', async () => {
    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger: quiet });
    const out = await renderer.render(auctionView());

    expect(out.buffer.subarray(1, 4).toString()).toBe('PNG');
    const img = await loadImage(out.buffer);
    expect([img.width, img.height]).toEqual([1280, 1024]);
    expect(out.cached).toBe(false);
  });

  it('draws the provided art: unknown tile, item image, rarity badge, background, in the right places', async () => {
    const dir = tmpDir();
    const view = auctionView('pixels');
    const items = view.auction.board.items;
    const hidden = items.find(i => !i.revealed);
    const shown = items.find(i => i.revealed);

    await writePng(path.join(dir, 'auction/board-background.png'), 1280, 1024, '#336699');
    await writePng(path.join(dir, 'auction/unknown.png'), 128, 128, '#ff00ff');
    await writePng(path.join(dir, ctx.pool.byId.get(shown.item.id).image), 64, 64, '#00ffff');
    await writePng(path.join(dir, `rarity/${shown.item.rarity}.png`), 32, 32, '#ffff00');

    const renderer = createBoardRenderer({ ctx, assetDir: dir, logger: quiet });
    const { buffer } = await renderer.render(view);
    const center = it => [it.x * 128 + (it.w * 128) / 2, it.y * 128 + (it.h * 128) / 2].map(Math.floor);

    expect(await pixelAt(buffer, ...center(hidden))).toEqual([255, 0, 255]); // unknown tile
    expect(await pixelAt(buffer, ...center(shown))).toEqual([0, 255, 255]); // item art
    expect(await pixelAt(buffer, shown.x * 128 + 1, shown.y * 128 + 1)).toEqual([51, 102, 153]); // gap shows the background

    const badgeX = shown.x * 128 + shown.w * 128 - 3 - 44 / 2 - 4;
    const badgeY = shown.y * 128 + shown.h * 128 - 3 - 44 / 2 - 4;
    expect(await pixelAt(buffer, Math.floor(badgeX), Math.floor(badgeY))).toEqual([255, 255, 0]); // rarity badge, separate from the art
    expect(renderer.stats().missing).toBeGreaterThan(0); // other items fell back to placeholders
  });

  it('caches by visual state: same board reuses the image, a new reveal or swap redraws', async () => {
    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger: quiet });
    const view = auctionView('cache', 2, 'cache-1');

    const first = await renderer.render(view);
    const again = await renderer.render({ ...view, status: 'active', stage: 'reveal_wait' }); // only the timing changed
    expect(again.cached).toBe(true);
    expect(again.buffer).toBe(first.buffer);

    const moreRevealed = auctionView('cache', 3, 'cache-1');
    expect((await renderer.render(moreRevealed)).cached).toBe(false);

    const withSwap = { ...moreRevealed, auction: { ...moreRevealed.auction, result: { swaps: [{ idx: 0 }] } } };
    expect((await renderer.render(withSwap)).cached).toBe(false);

    renderer.forget('cache-1');
    expect((await renderer.render(withSwap)).cached).toBe(false);
  });

  it('keeps only a bounded number of cached boards', async () => {
    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger: quiet, maxCached: 2 });
    const [a, b, c] = ['a', 'b', 'c'].map(id => auctionView('lru', 2, id));
    await renderer.render(a);
    await renderer.render(b);
    await renderer.render(c);
    expect((await renderer.render(c)).cached).toBe(true);
    expect((await renderer.render(a)).cached).toBe(false); // evicted
  });

  it('highlights items that the Final Unveil swapped', async () => {
    const view = auctionView('swap', 3);
    const target = view.auction.board.items.find(i => i.revealed);
    view.auction.result = { swaps: [{ idx: target.idx }] };

    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger: quiet });
    const { buffer } = await renderer.render(view);
    const midY = Math.floor(target.y * 128 + (target.h * 128) / 2);
    expect(await pixelAt(buffer, target.x * 128 + 3 + 2, midY)).toEqual([255, 213, 79]);
  });

  it('disables itself when the canvas module is unavailable', async () => {
    const logger = { warn: vi.fn() };
    const loadCanvas = vi.fn(async () => { throw new Error('no canvas here'); });
    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger, loadCanvas });

    expect(await renderer.render(auctionView())).toBeNull();
    expect(await renderer.render(auctionView())).toBeNull();
    expect(loadCanvas).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('has nothing to draw for lobbies', async () => {
    const renderer = createBoardRenderer({ ctx, assetDir: tmpDir(), logger: quiet });
    expect(await renderer.render({ id: 'x', kind: 'lobby' })).toBeNull();
  });
});

describe('messages with a board image', () => {
  const gridLine = /^[0-9A-Z]( [0-9A-Z]){9}$/m;

  it('attaches board.png, points the embed at it and drops the ASCII grid', () => {
    const runnerView = (() => {
      const v = auctionView('msg');
      return { ...v, id: 'x', tier: 'gold', tierConfig: ctx.config.tiers.gold, stage: 'bidding', round: 3, totalRounds: 5, deadlineMs: Date.now() + 30000 };
    })();

    const withImage = buildPayload(runnerView, { boardImage: { buffer: Buffer.from('png-bytes') } });
    expect(withImage.files).toHaveLength(1);
    expect(withImage.files[0].name).toBe('board.png');
    const embed = withImage.embeds[0].toJSON();
    expect(embed.image.url).toBe('attachment://board.png');
    expect(embed.description).not.toMatch(gridLine);
    expect(embed.description).toContain('???');

    const textOnly = buildPayload(runnerView);
    expect(textOnly.files).toBeUndefined();
    expect(textOnly.embeds[0].toJSON().image).toBeUndefined();
    expect(textOnly.embeds[0].toJSON().description).toMatch(gridLine);
  });
});

describe('notifier with a board renderer', () => {
  const GUILD = '100000000000000001';
  const A = '200000000000000001';
  let env;

  async function boot(renderer) {
    const db = openDatabase(':memory:');
    const clock = { t: 1_000_000_000_000 };
    const runner = createAuctionRunner({
      db, ctx, notifier: { update() {} }, now: () => clock.t,
      rng: createRng('notifier-render'), setTimer: () => ({}), clearTimer: () => {},
    });
    getOrCreateUser(db, GUILD, A, 1);
    const channel = { messages: { edit: vi.fn(async () => ({})) }, send: vi.fn(async () => ({ id: 'new' })) };
    const client = { channels: { fetch: vi.fn(async () => channel) } };
    const notifier = createDiscordNotifier({ client, db, getRunner: () => runner, boardRenderer: renderer });

    const lobby = runner.createLobby({ guildId: GUILD, channelId: '300000000000000001', creator: { discordUserId: A, name: 'A' }, tier: 'bronze' });
    db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run('msg-1', lobby.auctionId);
    return { db, clock, runner, channel, notifier, id: lobby.auctionId };
  }

  const fakeRenderer = () => ({ render: vi.fn(async () => ({ buffer: Buffer.from('img'), hash: 'h' })), forget: vi.fn() });

  beforeEach(() => { env = null; });

  it('edits with the new board.png and clears old attachments; lobby edits carry no image', async () => {
    const renderer = fakeRenderer();
    env = await boot(renderer);

    await env.notifier.update(env.id, 'lobby');
    expect(renderer.render).not.toHaveBeenCalled();
    expect(env.channel.messages.edit.mock.calls[0][1]).toMatchObject({ attachments: [] });
    expect(env.channel.messages.edit.mock.calls[0][1].files).toBeUndefined();

    env.clock.t += 25_000;
    await env.runner.advance(env.id);
    await env.notifier.update(env.id, 'active');
    const payload = env.channel.messages.edit.mock.calls.at(-1)[1];
    expect(payload.files).toHaveLength(1);
    expect(payload.attachments).toEqual([]);
    expect(payload.embeds[0].toJSON().image.url).toBe('attachment://board.png');
  });

  it('falls back to the text board when rendering fails, and still updates the message', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const renderer = { render: vi.fn(async () => { throw new Error('canvas exploded'); }), forget: vi.fn() };
    env = await boot(renderer);
    env.clock.t += 25_000;
    await env.runner.advance(env.id);
    await env.notifier.update(env.id, 'active');

    const payload = env.channel.messages.edit.mock.calls.at(-1)[1];
    expect(payload.files).toBeUndefined();
    expect(payload.embeds[0].toJSON().description).toMatch(/^[0-9A-Z]( [0-9A-Z]){9}$/m);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('forgets the cached image once the auction is finished', async () => {
    const renderer = fakeRenderer();
    env = await boot(renderer);
    env.db.prepare("UPDATE auctions SET status = 'cancelled', stage = 'done' WHERE id = ?").run(env.id);
    await env.notifier.update(env.id, 'cancelled');
    expect(renderer.forget).toHaveBeenCalledWith(env.id);
  });
});

describe('asset checker script', () => {
  const run = (dir, ...extra) => spawnSync(process.execPath, ['scripts/check-auction-assets.js', '--assets', dir, ...extra], { encoding: 'utf8' });

  it('lists what is missing, warns about wrong sizes, and only fails with --strict', async () => {
    const dir = tmpDir();
    await writePng(path.join(dir, 'auction/unknown.png'), 100, 100, '#ff00ff'); // wrong size
    await writePng(path.join(dir, 'rarity/common.png'), 48, 48, '#999999');
    await writePng(path.join(dir, 'items/images/common_1x1_a.png'), 128, 128, '#ffffff');
    await writePng(path.join(dir, 'items/images/common_2x1_a.png'), 128, 128, '#ffffff'); // should be 2:1

    const relaxed = run(dir);
    expect(relaxed.status).toBe(0);
    expect(relaxed.stdout).toContain('Found 4/200 expected files, 196 missing, 2 warnings.');
    expect(relaxed.stdout).toContain('auction/board-background.png');
    expect(relaxed.stdout).toContain('unknown.png: 100x100, expected 128x128');
    expect(relaxed.stdout).toContain('common_2x1_a.png: aspect 1.00 does not match footprint 2x1');

    expect(run(dir, '--strict', '1').status).toBe(1);
  });
});
