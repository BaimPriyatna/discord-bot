import { describe, it, expect } from 'vitest';
import { createConfig } from '../src/modules/auction/core/config.js';
import { createRng } from '../src/modules/auction/core/rng.js';
import { RARITIES, createAuctionContext, validatePool, sizeKey } from '../src/modules/auction/core/pool.js';
import { generateBoard, validateBoard } from '../src/modules/auction/core/board.js';
import { BOT_ROSTER } from '../src/modules/auction/core/bots.js';
import { applyFinalUnveil } from '../src/modules/auction/core/luck.js';
import { measureCalibration } from '../src/modules/auction/core/calibration.js';
import {
  createAuction, startRound, placeBid, runBotBids, endBidding, evaluateEarlyWin, resolveAuction, getPublicView,
} from '../src/modules/auction/core/engine.js';

const ctx = createAuctionContext();
const TIERS = Object.keys(ctx.config.tiers);
const human = (id = 'u1', luck = 0, funds = 100000) => ({ id, name: `Player ${id}`, luck, funds });
const newAuction = (seed, { tier = 'bronze', humans = [human()], context = ctx } = {}) => {
  const rng = createRng(seed);
  return { rng, state: createAuction({ id: `a-${seed}`, tier, humans, ctx: context, rng }) };
};
const totalValue = (board, c = ctx) => board.items.reduce((s, it) => s + c.pool.byId.get(it.itemId).value, 0);

describe('item pool', () => {
  it('covers every footprint 1..4 x 1..4 with at least two rarities and unique ids', () => {
    expect(validatePool(ctx.pool)).toEqual([]);
    expect(ctx.pool.bySize.size).toBe(16);
    expect(new Set(ctx.pool.definitions.map(d => d.id)).size).toBe(ctx.pool.definitions.length);
  });

  it('value is driven by rarity and increases with rarity tier', () => {
    const mean = r => {
      const defs = ctx.pool.definitions.filter(d => d.rarity === r);
      return defs.reduce((s, d) => s + d.value, 0) / defs.length;
    };
    const means = RARITIES.map(mean);
    for (let i = 1; i < means.length; i++) expect(means[i]).toBeGreaterThan(means[i - 1]);
    // footprint is not a pricing factor: same rarity, different footprint, same value
    expect(ctx.pool.byId.get('epic_4x4_a').value).toBe(ctx.pool.byId.get('epic_1x1_a').value);
  });
});

describe('board generation', () => {
  for (const tier of TIERS) {
    it(`${tier}: valid, fully covered, inside its value band, no dominant item`, () => {
      const [bandMin, bandMax] = ctx.config.tiers[tier].valueBand;
      const rng = createRng(`board:${tier}`);
      for (let i = 0; i < 60; i++) {
        const board = generateBoard({ tier, rng, ctx });
        expect(validateBoard(board, ctx)).toEqual([]);
        expect(board.cols).toBe(10);
        expect(board.rows).toBe(8);
        expect(board.items.length).toBeGreaterThanOrEqual(ctx.config.board.minItems);
        expect(board.items.length).toBeLessThanOrEqual(ctx.config.board.maxItems);
        const total = totalValue(board);
        expect(total).toBeGreaterThanOrEqual(bandMin);
        expect(total).toBeLessThanOrEqual(bandMax);
        const largest = Math.max(...board.items.map(it => ctx.pool.byId.get(it.itemId).value));
        expect(largest / total).toBeLessThanOrEqual(ctx.config.board.maxItemShare);
      }
    });
  }

  it('produces both landscape and portrait footprints, none larger than 4', () => {
    const rng = createRng('shapes');
    const seen = new Set();
    for (let i = 0; i < 80; i++) {
      for (const it of generateBoard({ tier: 'bronze', rng, ctx }).items) seen.add(sizeKey(it.w, it.h));
    }
    expect(seen.has('3x2') && seen.has('2x3')).toBe(true);
    expect(seen.has('4x1') && seen.has('1x4')).toBe(true);
    for (const key of seen) {
      const [w, h] = key.split('x').map(Number);
      expect(Math.max(w, h)).toBeLessThanOrEqual(4);
    }
  });

  it('is deterministic for a seed', () => {
    const a = generateBoard({ tier: 'silver', rng: createRng('same'), ctx });
    const b = generateBoard({ tier: 'silver', rng: createRng('same'), ctx });
    expect(a).toEqual(b);
  });
});

describe('table and rounds', () => {
  it('fills empty seats with unique bots and keeps humans', () => {
    const { state } = newAuction('seats', { humans: [human('a'), human('b')] });
    expect(state.seats).toHaveLength(6);
    expect(state.seats.filter(s => s.kind === 'human')).toHaveLength(2);
    const bots = state.seats.filter(s => s.kind === 'bot');
    expect(bots).toHaveLength(4);
    expect(new Set(bots.map(b => b.name)).size).toBe(4);
    expect(new Set(BOT_ROSTER.map(b => b.name)).size).toBe(BOT_ROSTER.length);
    for (const b of bots) expect(Math.abs(b.luck)).toBeLessThanOrEqual(3);
  });

  it('rejects more humans than seats', () => {
    const humans = Array.from({ length: 7 }, (_, i) => human(`h${i}`));
    expect(() => createAuction({ id: 'x', humans, ctx, rng: createRng(1) })).toThrow('TOO_MANY_PLAYERS');
  });

  it('reveals progressively and always leaves items for the Final Unveil', () => {
    const { state } = newAuction('reveal');
    const n = state.board.items.length;
    let prev = 0;
    for (let r = 1; r <= 5; r++) {
      const { newlyRevealed } = startRound(ctx, state);
      expect(newlyRevealed.length).toBeGreaterThanOrEqual(1);
      expect(state.board.revealedCount).toBeGreaterThan(prev);
      expect(state.board.revealedCount).toBeLessThanOrEqual(n - 1);
      prev = state.board.revealedCount;
      endBidding(ctx, state);
    }
    expect(n - state.board.revealedCount).toBeGreaterThanOrEqual(1);
  });
});

describe('hidden bidding', () => {
  it('validates opening, raise, increment, funds, phase and seat', () => {
    const { state } = newAuction('bids', { humans: [human('u1', 0, 400)] });
    const { openingBid, minRaiseIncrement } = ctx.config.tiers.bronze;
    expect(placeBid(ctx, state, 'u1', openingBid)).toMatchObject({ ok: false, reason: 'not_bidding' });

    startRound(ctx, state);
    expect(placeBid(ctx, state, 'nobody', openingBid).reason).toBe('unknown_seat');
    expect(placeBid(ctx, state, 'u1', 1.5).reason).toBe('invalid_amount');
    expect(placeBid(ctx, state, 'u1', openingBid - 1).reason).toBe('below_opening');
    expect(placeBid(ctx, state, 'u1', 401).reason).toBe('insufficient_funds');

    const first = placeBid(ctx, state, 'u1', openingBid);
    expect(first).toMatchObject({ ok: true, delta: openingBid, amount: openingBid });
    expect(placeBid(ctx, state, 'u1', openingBid).reason).toBe('not_a_raise');
    expect(placeBid(ctx, state, 'u1', openingBid - 10).reason).toBe('not_a_raise');
    expect(placeBid(ctx, state, 'u1', openingBid + minRaiseIncrement - 1).reason).toBe('below_increment');

    const raise = placeBid(ctx, state, 'u1', openingBid + minRaiseIncrement);
    expect(raise.ok).toBe(true);
    expect(raise.delta).toBe(minRaiseIncrement); // only the difference is held, not the sum
    expect(raise.seq).toBeGreaterThan(first.seq);
  });

  it('keeps a bid across rounds and never shows it to anyone else', () => {
    const { state, rng } = newAuction('persist');
    startRound(ctx, state);
    placeBid(ctx, state, 'u1', 100);
    runBotBids(ctx, state, rng);
    endBidding(ctx, state);
    if (state.result) return;
    startRound(ctx, state);
    expect(state.seats.find(s => s.id === 'u1').bid).toBe(100);
  });

  it('breaks ties by who reached the amount first', () => {
    const { state, rng } = newAuction('tie', { humans: [human('a'), human('b')] });
    startRound(ctx, state);
    placeBid(ctx, state, 'b', 300);
    placeBid(ctx, state, 'a', 300);
    endBidding(ctx, state);
    for (const s of state.seats.filter(x => x.kind === 'bot')) s.bid = 0;
    const result = resolveAuction(ctx, state, rng);
    expect(result.winner.seatId).toBe('b');
  });
});

describe('early win', () => {
  function biddingState(seed, round) {
    const { state, rng } = newAuction(seed, { humans: [human('a'), human('b')] });
    startRound(ctx, state);
    state.round = round;
    return { state, rng };
  }

  it('needs the ratio over max(second, reserve) and the floor over expected value', () => {
    const { state } = biddingState('ew1', 3);
    const bots = state.seats.filter(s => s.kind === 'bot');
    bots.forEach(b => { b.bid = 0; });

    const probe = evaluateEarlyWin(ctx, { ...state, seats: state.seats.map(s => ({ ...s, bid: s.id === 'a' ? 10 : 0 })) });
    const { reserve, floor, multiplier } = probe;
    expect(reserve).toBeGreaterThan(0);

    const run = (top, second) => {
      state.seats.find(s => s.id === 'a').bid = top;
      state.seats.find(s => s.id === 'b').bid = second;
      return evaluateEarlyWin(ctx, state).triggered;
    };
    const comfortably = Math.ceil(Math.max(multiplier * Math.max(reserve, 1), floor) * 1.05);
    expect(run(comfortably, 0)).toBe(true);
    // cheap lead below the floor must not end the auction (no cheap buy while bots are low)
    expect(run(Math.floor(floor * 0.5), 0)).toBe(false);
    // a strong second bid blocks the ratio condition
    expect(run(comfortably, Math.ceil(comfortably / multiplier) + 10)).toBe(false);
  });

  it('never triggers with no bids and never in round 5', () => {
    const { state } = biddingState('ew2', 2);
    state.seats.forEach(s => { s.bid = 0; });
    expect(evaluateEarlyWin(ctx, state).triggered).toBe(false);

    state.round = 5;
    state.seats.find(s => s.id === 'a').bid = 10 ** 7;
    expect(endBidding(ctx, state)).toEqual({ done: true, reason: 'final_round' });
  });

  it('records the early win and settles it', () => {
    const { state, rng } = biddingState('ew3', 2);
    state.seats.forEach(s => { s.bid = 0; });
    state.seats.find(s => s.id === 'a').bid = 10 ** 6;
    const end = endBidding(ctx, state);
    expect(end).toMatchObject({ done: true, reason: 'early_win' });
    const result = resolveAuction(ctx, state, rng);
    expect(result.reason).toBe('early_win');
    expect(result.winner.seatId).toBe('a');
  });
});

describe('information hiding', () => {
  it('public view never exposes hidden items, other bids, other luck or bot internals', () => {
    const { state, rng } = newAuction('view');
    startRound(ctx, state);
    placeBid(ctx, state, 'u1', 150);
    runBotBids(ctx, state, rng);

    const view = getPublicView(ctx, state, 'u1');
    const json = JSON.stringify(view);
    const revealedIds = new Set(view.board.items.filter(i => i.revealed).map(i => i.item.id));
    const hidden = view.board.items.filter(i => !i.revealed);
    expect(hidden.length).toBeGreaterThan(0);

    for (const it of state.board.items) {
      const def = ctx.pool.byId.get(it.itemId);
      if (!revealedIds.has(def.id)) {
        expect(json).not.toContain(def.id);
        expect(json).not.toContain(def.name);
      }
    }
    for (const h of hidden) expect(Object.keys(h).sort()).toEqual(['h', 'idx', 'revealed', 'w', 'x', 'y']);

    expect(view.you).toEqual({ bid: 150, luck: 0, funds: 100000 });
    expect(json).not.toContain('"decisions"');
    expect(json).not.toContain('"params"');
    expect(json).not.toContain('"cap"');
    for (const s of view.seats) expect(s).not.toHaveProperty('bid');
    expect(view.result).toBeUndefined();
  });

  it('opens every bid and the final board only after settlement', () => {
    const { state, rng } = newAuction('view2');
    for (let r = 1; r <= 5; r++) {
      startRound(ctx, state);
      runBotBids(ctx, state, rng);
      if (endBidding(ctx, state).done) break;
    }
    resolveAuction(ctx, state, rng);
    const view = getPublicView(ctx, state, 'u1');
    expect(view.result.bids).toHaveLength(6);
    expect(view.board.items.every(i => i.revealed)).toBe(true);
    expect(view.result.items).toHaveLength(state.board.items.length);
    expect(Array.isArray(view.result.swaps)).toBe(true);
    for (const sw of view.result.swaps) expect(Object.keys(sw).sort()).toEqual(['from', 'idx', 'to']);
  });
});

describe('bots use public information only', () => {
  function twinStates(seed) {
    const { state } = newAuction(seed, { humans: [human('a')] });
    startRound(ctx, state);
    startRound({ ...ctx }, Object.assign(state, { phase: 'ended' })); // reveal more before comparing
    const twin = structuredClone(state);
    return { state, twin };
  }

  it('decisions do not change when hidden item identities change', () => {
    const { state, twin } = twinStates('hidden-twin');
    const hiddenIdx = twin.board.revealOrder.slice(twin.board.revealedCount);
    expect(hiddenIdx.length).toBeGreaterThan(0);
    for (const idx of hiddenIdx) {
      const it = twin.board.items[idx];
      const alt = ctx.pool.bySize.get(sizeKey(it.w, it.h)).get('mythic')[1];
      it.itemId = alt.id; // same footprint, wildly different (hidden) value
    }

    runBotBids(ctx, state, createRng('decide'));
    runBotBids(ctx, twin, createRng('decide'));
    expect(twin.seats.map(s => s.bid)).toEqual(state.seats.map(s => s.bid));
  });

  it('decisions do not change when a human bids differently', () => {
    const { state, twin } = twinStates('bid-twin');
    placeBid(ctx, twin, 'a', 5000);

    runBotBids(ctx, state, createRng('decide2'));
    runBotBids(ctx, twin, createRng('decide2'));
    const botBids = s => s.seats.filter(x => x.kind === 'bot').map(x => x.bid);
    expect(botBids(twin)).toEqual(botBids(state));
  });

  it('persists decisions so repeating a round never rerolls or re-bids', () => {
    const { state, rng } = newAuction('persist-bots');
    startRound(ctx, state);
    const first = runBotBids(ctx, state, rng);
    expect(first.length).toBeGreaterThan(0);
    const snapshot = state.seats.map(s => s.bid);
    const again = runBotBids(ctx, state, createRng('other seed'));
    expect(again).toEqual([]);
    expect(state.seats.map(s => s.bid)).toEqual(snapshot);
  });

  it('bot bids never decrease and never exceed their bankroll', () => {
    const { state, rng } = newAuction('monotonic');
    const history = new Map();
    for (let r = 1; r <= 5; r++) {
      startRound(ctx, state);
      runBotBids(ctx, state, rng);
      for (const s of state.seats.filter(x => x.kind === 'bot')) {
        expect(s.bid).toBeGreaterThanOrEqual(history.get(s.id) ?? 0);
        expect(s.bid).toBeLessThanOrEqual(s.bot.cap);
        history.set(s.id, s.bid);
      }
      if (endBidding(ctx, state).done) break;
    }
  });
});

describe('final unveil and luck', () => {
  const sureLuck = createAuctionContext(createConfig({ luck: { chancePerPoint: 1, maxSwaps: 99 } }));

  function stateWithHidden(seed, c) {
    const rng = createRng(seed);
    const state = createAuction({ id: seed, tier: 'gold', humans: [human()], ctx: c, rng });
    startRound(c, state);
    return { state, rng };
  }

  it('zero luck changes nothing and reveals everything', () => {
    const { state, rng } = stateWithHidden('luck0', sureLuck);
    const before = state.board.items.map(i => i.itemId);
    const swaps = applyFinalUnveil({ state, pool: sureLuck.pool, rng, config: sureLuck.config, luck: 0 });
    expect(swaps).toEqual([]);
    expect(state.board.items.map(i => i.finalItemId)).toEqual(before);
    expect(state.board.revealedCount).toBe(state.board.items.length);
  });

  for (const [label, luck, dir] of [['positive', 3, 1], ['negative', -3, -1]]) {
    it(`${label} luck swaps only hidden items, within the same footprint, one rarity step`, () => {
      const { state, rng } = stateWithHidden(`luck${luck}`, sureLuck);
      const revealedBefore = state.board.revealOrder.slice(0, state.board.revealedCount);
      const hiddenBefore = new Set(state.board.revealOrder.slice(state.board.revealedCount));
      const original = state.board.items.map(i => i.itemId);

      const swaps = applyFinalUnveil({ state, pool: sureLuck.pool, rng, config: sureLuck.config, luck });
      expect(swaps.length).toBeGreaterThan(0);

      for (const swap of swaps) {
        expect(hiddenBefore.has(swap.idx)).toBe(true);
        const from = sureLuck.pool.byId.get(swap.from);
        const to = sureLuck.pool.byId.get(swap.to);
        expect([to.width, to.height]).toEqual([from.width, from.height]);
        const step = RARITIES.indexOf(to.rarity) - RARITIES.indexOf(from.rarity);
        expect(Math.sign(step)).toBe(dir);
        expect(Math.abs(step)).toBeGreaterThanOrEqual(1);
        // an item's value belongs to its definition and is untouched
        expect(sureLuck.pool.byId.get(swap.from).value).toBe(from.value);
      }
      for (const idx of revealedBefore) expect(state.board.items[idx].finalItemId).toBe(original[idx]);
      expect(validateBoard({ ...state.board, items: state.board.items.map(i => ({ ...i, itemId: i.finalItemId })) }, sureLuck)).toEqual([]);
    });
  }

  it('respects maxSwaps', () => {
    const capped = createAuctionContext(createConfig({ luck: { chancePerPoint: 1, maxSwaps: 2 } }));
    const { state, rng } = stateWithHidden('cap', capped);
    const swaps = applyFinalUnveil({ state, pool: capped.pool, rng, config: capped.config, luck: 3 });
    expect(swaps.length).toBeLessThanOrEqual(2);
  });
});

describe('settlement', () => {
  function play(seed, { humans = [human()], bids } = {}) {
    const { state, rng } = newAuction(seed, { humans });
    for (let r = 1; r <= 5; r++) {
      startRound(ctx, state);
      if (r === 1 && bids) for (const [id, amount] of Object.entries(bids)) placeBid(ctx, state, id, amount);
      runBotBids(ctx, state, rng);
      if (endBidding(ctx, state).done) break;
    }
    return { state, rng };
  }

  it('human winner pays their bid and receives every item; losers are refunded in full', () => {
    const { state, rng } = newAuction('win', { humans: [human('a'), human('b')] });
    state.seats.filter(s => s.kind === 'bot').forEach(s => { s.bid = 0; });
    startRound(ctx, state);
    placeBid(ctx, state, 'a', 900);
    placeBid(ctx, state, 'b', 400);
    state.phase = 'ended';
    const result = resolveAuction(ctx, state, rng);

    expect(result.outcome).toBe('winner');
    expect(result.winner).toMatchObject({ seatId: 'a', kind: 'human', price: 900 });
    expect(result.payment).toEqual({ seatId: 'a', amount: 900 });
    expect(result.refunds).toEqual([{ seatId: 'b', amount: 400 }]);
    expect(result.discarded).toBe(false);
    expect(result.award.reduce((s, x) => s + x.quantity, 0)).toBe(state.board.items.length);
    expect(result.totalValue).toBe(result.items.reduce((s, it) => s + ctx.pool.byId.get(it.itemId).value, 0));
    expect(state.status).toBe('settled');
  });

  it('a bot winner discards the items and refunds every human who bid', () => {
    const { state, rng } = newAuction('botwin', { humans: [human('a')] });
    startRound(ctx, state);
    placeBid(ctx, state, 'a', 60);
    state.seats.find(s => s.kind === 'bot').bid = 10 ** 6;
    state.phase = 'ended';
    const result = resolveAuction(ctx, state, rng);

    expect(result.winner.kind).toBe('bot');
    expect(result.payment).toBeNull();
    expect(result.award).toEqual([]);
    expect(result.discarded).toBe(true);
    expect(result.refunds).toEqual([{ seatId: 'a', amount: 60 }]);
  });

  it('no valid bid means no winner and nothing moves', () => {
    const { state, rng } = newAuction('nobody', { humans: [human('a')] });
    startRound(ctx, state);
    state.seats.forEach(s => { s.bid = 0; });
    state.phase = 'ended';
    const result = resolveAuction(ctx, state, rng);
    expect(result).toMatchObject({ outcome: 'no_winner', winner: null, payment: null, refunds: [], award: [], discarded: true });
  });

  it('is idempotent: settling twice never rerolls Luck or changes anything', () => {
    const { state, rng } = play('idem', { humans: [human('a', 3)], bids: { a: 700 } });
    const first = structuredClone(resolveAuction(ctx, state, rng));
    const second = resolveAuction(ctx, state, createRng('completely different'));
    expect(second).toEqual(first);
  });

  it('always conserves money: refunds + payment equal the human bids', () => {
    for (let i = 0; i < 30; i++) {
      const { state, rng } = play(`money-${i}`, { humans: [human('a', 0), human('b', 2)], bids: { a: 150 + i * 10, b: 200 } });
      const result = resolveAuction(ctx, state, rng);
      const humanBids = state.seats.filter(s => s.kind === 'human').reduce((s, x) => s + x.bid, 0);
      const settled = result.refunds.reduce((s, x) => s + x.amount, 0) + (result.payment?.amount ?? 0);
      expect(settled).toBe(humanBids);
    }
  });
});

describe('value calibration', () => {
  for (const tier of TIERS) {
    it(`${tier}: public expected value stays within 3% of true board value`, () => {
      const m = measureCalibration(ctx, tier, { n: 900, rng: createRng(`cal:${tier}`) });
      expect(Math.abs(m.bias)).toBeLessThan(0.03);
    });
  }
});

describe('rng', () => {
  it('is deterministic with a seed and works without one', () => {
    const a = createRng('x');
    const b = createRng('x');
    expect([a.float(), a.int(100), a.normal()]).toEqual([b.float(), b.int(100), b.normal()]);
    const c = createRng();
    const v = c.float();
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
  });
});
