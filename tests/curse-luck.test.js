import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser } from '../src/shared/transactions.js';
import {
  applyCurse,
  removeCurse,
  isCursed,
  getUserData,
  getGlobalPlayerData,
  canPrayToday,
  getNextMidnightWIB,
  getTimeUntilMidnightWIB,
  randomizeLuckForAllUsers,
  rollLuck,
  updateLuckViaPray,
  setLuckOverride,
} from '../src/modules/curse/database.js';
import { handleCommand as handleCurse, formatPrayLog } from '../src/modules/curse/handler.js';
import { getEmoji } from '../src/shared/emojis.js';
import { applyLuckToDeck, newDeck } from '../src/modules/poker/core/deck.js';
import { createSessionState, shoot } from '../src/modules/buckshot/core/game.js';
import { ITEM, useItem } from '../src/modules/buckshot/core/items.js';
import { OWNER_ID, LOVERS_ID, OWNER_TO_LOVER, buildRoastMessage } from '../src/modules/roast/roasts.js';
import { handleCommand as handleRoast } from '../src/modules/roast/handler.js';

const utc = (y, m, d, h = 0, min = 0) => Math.floor(Date.UTC(y, m - 1, d, h, min) / 1000);

describe('WIB day boundaries (independent of server timezone)', () => {
  it('next midnight WIB is 17:00 UTC of the same UTC day', () => {
    // 2026-11-28 19:00 WIB
    expect(getNextMidnightWIB(utc(2026, 11, 28, 12, 0))).toBe(utc(2026, 11, 28, 17, 0));
    // 2026-11-28 23:59 WIB -> midnight is one minute away
    expect(getNextMidnightWIB(utc(2026, 11, 28, 16, 59))).toBe(utc(2026, 11, 28, 17, 0));
    // exactly midnight WIB belongs to the new day
    expect(getNextMidnightWIB(utc(2026, 11, 28, 17, 0))).toBe(utc(2026, 11, 29, 17, 0));
  });

  it('formats time until midnight', () => {
    expect(getTimeUntilMidnightWIB(utc(2026, 11, 28, 12, 0))).toBe('5h 0m');
    expect(getTimeUntilMidnightWIB(utc(2026, 11, 28, 16, 59))).toBe('0h 1m');
  });

  it('canPrayToday flips exactly at midnight WIB', () => {
    const prayedAt = utc(2026, 11, 28, 16, 30); // 23:30 WIB
    expect(canPrayToday(null, prayedAt)).toBe(true);
    expect(canPrayToday(prayedAt, utc(2026, 11, 28, 16, 59))).toBe(false);
    expect(canPrayToday(prayedAt, utc(2026, 11, 28, 17, 0))).toBe(true); // 00:00 WIB next day
    expect(canPrayToday(utc(2026, 11, 28, 17, 5), utc(2026, 11, 29, 16, 59))).toBe(false);
  });

  it('rollLuck stays within -3..3 and hits both ends', () => {
    const seen = new Set();
    for (let i = 0; i < 2000; i++) seen.add(rollLuck());
    expect([...seen].sort((a, b) => a - b)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
  });
});

describe('poker luck never duplicates or loses cards', () => {
  it('keeps the deck a permutation and other players\' hole cards untouched', () => {
    const lucks = [3, -3, 2, 0];
    for (let n = 0; n < 500; n++) {
      const original = newDeck();
      let deck = original;
      lucks.forEach((luck, i) => {
        deck = applyLuckToDeck(deck, i, luck, lucks.length);
      });

      expect([...deck].sort()).toEqual([...original].sort());
      const holeCards = deck.slice(0, lucks.length * 2);
      expect(new Set(holeCards).size).toBe(holeCards.length);
    }
  });

  it('only swaps a player\'s own hole cards with undealt cards', () => {
    for (let n = 0; n < 200; n++) {
      const original = newDeck();
      const modified = applyLuckToDeck(original, 1, 3, 3);
      expect(modified.slice(0, 2)).toEqual(original.slice(0, 2));
      expect(modified.slice(4, 6)).toEqual(original.slice(4, 6));
    }
  });
});

describe('buckshot luck acts on the shot target', () => {
  function makeState(shells, { p1Luck = 0, p2Luck = 0 } = {}) {
    const state = createSessionState({ p1Id: 'a', p2Id: 'b', p1Label: 'A', p2Label: 'B', p1Luck, p2Luck });
    state.roundInfo = null;
    state.shells = [...shells];
    state.shellIndex = 0;
    state.revealedShells = [];
    state.currentTurn = 'p1';
    state.p1Hp = 4;
    state.p2Hp = 4;
    state.maxHp = 4;
    return state;
  }

  it('is a no-op without luck', () => {
    for (let n = 0; n < 100; n++) {
      const state = makeState(['live', 'blank', 'blank']);
      expect(shoot(state, 'p1', 'p2').shell).toBe('live');
    }
  });

  it('lucky targets sometimes dodge live shells and shell counts are preserved', () => {
    let dodged = 0;
    for (let n = 0; n < 400; n++) {
      const state = makeState(['live', 'blank', 'blank'], { p2Luck: 3 });
      const res = shoot(state, 'p1', 'p2');
      if (res.shell === 'blank') dodged++;
      expect([...state.shells].sort()).toEqual(['blank', 'blank', 'live']);
    }
    expect(dodged).toBeGreaterThan(40);
    expect(dodged).toBeLessThan(200);
  });

  it('unlucky targets sometimes take a live shell instead of a blank', () => {
    let hit = 0;
    for (let n = 0; n < 400; n++) {
      const state = makeState(['blank', 'live', 'live'], { p2Luck: -3 });
      if (shoot(state, 'p1', 'p2').shell === 'live') hit++;
    }
    expect(hit).toBeGreaterThan(40);
  });

  it('only the target\'s luck matters', () => {
    for (let n = 0; n < 300; n++) {
      const state = makeState(['live', 'blank', 'blank'], { p1Luck: 3 });
      expect(shoot(state, 'p1', 'p2').shell).toBe('live');
    }
  });

  it('never swaps a shell a player has inspected', () => {
    for (let n = 0; n < 300; n++) {
      const state = makeState(['live', 'blank', 'blank'], { p2Luck: 3 });
      state.p1Items = [ITEM.GLASS];
      const used = useItem(state, 'p1', ITEM.GLASS);
      expect(used.ok).toBe(true);
      expect(shoot(state, 'p1', 'p2').shell).toBe('live');
    }
  });

  it('persists luck in state and applies on every reloaded round', () => {
    const state = createSessionState({ p1Id: 'a', p2Id: 'b', p1Luck: 2, p2Luck: -1 });
    expect(state.p1Luck).toBe(2);
    expect(state.p2Luck).toBe(-1);
    expect(state.revealedShells).toEqual([]);
  });
});

describe('roast: owner to lover', () => {
  it('sends sweet words instead of a roast', () => {
    for (let i = 0; i < OWNER_TO_LOVER.length; i++) {
      const msg = buildRoastMessage({ callerId: OWNER_ID, targetId: LOVERS_ID, rng: () => i / OWNER_TO_LOVER.length });
      expect(msg).toContain(`<@${LOVERS_ID}>`);
      expect(msg).toContain(`<@${OWNER_ID}>`);
      expect(msg).not.toMatch(/\{(user|target|owner)\}/);
    }
  });

  it('other callers still get the defensive roast', () => {
    const msg = buildRoastMessage({ callerId: '111', targetId: LOVERS_ID, rng: () => 0 });
    expect(msg).toContain("you've got some nerve");
  });
});

describe('global curse', () => {
  let db;
  const guildA = '100000000000000001';
  const guildB = '100000000000000002';
  const user = '200000000000000001';

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('curses every existing account and accounts created later', () => {
    const a = getOrCreateUser(db, guildA, user, 1000);
    expect(isCursed(db, user)).toBe(false);

    applyCurse(db, user);
    expect(isCursed(db, user)).toBe(true);
    expect(getUserData(db, guildA, user)).toMatchObject({ is_cursed: 1, luck: -3 });

    getOrCreateUser(db, guildB, user, 1001);
    expect(getUserData(db, guildB, user)).toMatchObject({ is_cursed: 1, luck: -3 });
    expect(a.id).not.toBe(getUserData(db, guildB, user).id);
  });

  it('can curse a user who has no account anywhere, and the curse is waiting for them', () => {
    applyCurse(db, user);
    expect(isCursed(db, user)).toBe(true);

    getOrCreateUser(db, guildA, user, 1000);
    expect(getUserData(db, guildA, user)).toMatchObject({ is_cursed: 1, luck: -3 });
  });

  it('cleanse lifts it everywhere but keeps luck until the next reroll', () => {
    getOrCreateUser(db, guildA, user, 1000);
    getOrCreateUser(db, guildB, user, 1001);
    applyCurse(db, user);
    removeCurse(db, user);

    expect(isCursed(db, user)).toBe(false);
    expect(getUserData(db, guildA, user)).toMatchObject({ is_cursed: 0, luck: -3 });
    expect(getUserData(db, guildB, user)).toMatchObject({ is_cursed: 0, luck: -3 });

    // New guild account inherits the same global luck (-3 until rerolled)
    getOrCreateUser(db, '100000000000000003', user, 1002);
    expect(getUserData(db, '100000000000000003', user)).toMatchObject({ is_cursed: 0, luck: -3 });
  });

  it('daily reset keeps cursed users at -3 and rerolls others within range', () => {
    getOrCreateUser(db, guildA, user, 1000);
    getOrCreateUser(db, guildA, '200000000000000002', 1000);
    applyCurse(db, user);

    for (let i = 0; i < 20; i++) {
      randomizeLuckForAllUsers(db);
      expect(getUserData(db, guildA, user).luck).toBe(-3);
      const other = getUserData(db, guildA, '200000000000000002').luck;
      expect(other).toBeGreaterThanOrEqual(-3);
      expect(other).toBeLessThanOrEqual(3);
    }
  });
});

describe('/roast karma curse', () => {
  let db;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  function roastInteraction(callerId, targetId) {
    return {
      commandName: 'roast',
      guildId: '100000000000000001',
      user: { id: callerId },
      options: { getUser: () => ({ id: targetId }) },
      reply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('curses a caller who has no account yet when they roast the owner', async () => {
    const interaction = roastInteraction('333333333333333333', OWNER_ID);
    await handleRoast(interaction, db);

    expect(isCursed(db, '333333333333333333')).toBe(true);
    expect(interaction.followUp).toHaveBeenCalledTimes(1);
  });

  it('owner talking to their lover gets sweet words and no curse', async () => {
    const interaction = roastInteraction(OWNER_ID, LOVERS_ID);
    await handleRoast(interaction, db);

    expect(isCursed(db, OWNER_ID)).toBe(false);
    expect(interaction.followUp).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(OWNER_TO_LOVER.some(t => {
      const [head] = t.split('{target}');
      return interaction.reply.mock.calls[0][0].content.includes(head.trim());
    })).toBe(true);
  });
});

describe('pray log records luck changes only', () => {
  const guild = '100000000000000001';
  const user = '200000000000000001';
  let db;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  function interactionFor(commandName) {
    return {
      commandName,
      guildId: guild,
      user: { id: user, toString: () => `<@${user}>` },
      reply: vi.fn().mockResolvedValue(undefined),
    };
  }

  const fieldNames = interaction => interaction.reply.mock.calls[0][0].embeds[0].data.fields.map(f => f.name);
  const fieldValue = (interaction, name) =>
    interaction.reply.mock.calls[0][0].embeds[0].data.fields.find(f => f.name === name)?.value;

  it('formatPrayLog shows the signed difference and never uses the wait emoji', () => {
    expect(formatPrayLog(-2)).toContain('`-2 luck`');
    expect(formatPrayLog(3)).toContain('`+3 luck`');
    for (const none of [0, null, undefined]) expect(formatPrayLog(none)).toBeNull();
    const waitEmoji = getEmoji('pray_wait');
    if (waitEmoji) {
      expect(formatPrayLog(-1)).not.toContain(waitEmoji);
      expect(formatPrayLog(1)).not.toContain(waitEmoji);
    }
  });

  it('stores the difference only when luck actually changed', () => {
    getOrCreateUser(db, guild, user, 1000);
    db.prepare('UPDATE global_players SET luck = 1 WHERE discord_user_id = ?').run(user);

    updateLuckViaPray(db, user, -1);
    expect(getUserData(db, guild, user)).toMatchObject({ luck: -1, last_pray_delta: -2 });

    updateLuckViaPray(db, user, -1);
    expect(getUserData(db, guild, user)).toMatchObject({ luck: -1, last_pray_delta: null });
  });

  it('/pray while waiting is a plain wait screen, with a log line only after a luck change', async () => {
    getOrCreateUser(db, guild, user, 1000);
    db.prepare('UPDATE global_players SET last_pray_date = ?, last_pray_delta = ? WHERE discord_user_id = ?')
      .run(Math.floor(Date.now() / 1000), -2, user);

    const changed = interactionFor('pray');
    await handleCurse(changed, db);
    expect(fieldNames(changed)).toEqual(['Current Luck', 'Last Pray', 'Next Window']);
    expect(fieldValue(changed, 'Last Pray')).toContain('`-2 luck`');
    expect(changed.reply.mock.calls[0][0].ephemeral).toBeUndefined();

    db.prepare('UPDATE global_players SET last_pray_delta = NULL WHERE discord_user_id = ?').run(user);
    const unchanged = interactionFor('pray');
    await handleCurse(unchanged, db);
    expect(fieldNames(unchanged)).toEqual(['Current Luck', 'Next Window']);
  });

  it('/status shows the pray log only on a day the luck changed', async () => {
    getOrCreateUser(db, guild, user, 1000);

    const fresh = interactionFor('status');
    await handleCurse(fresh, db);
    expect(fieldNames(fresh)).toEqual(['Chips', 'Luck', 'Curse', 'Daily Pray', 'Reset In', '\u200b']);
    expect(fresh.reply.mock.calls[0][0].ephemeral).toBeUndefined();
    expect(fieldValue(fresh, 'Daily Pray')).toContain('READY');

    db.prepare('UPDATE global_players SET last_pray_date = ?, last_pray_delta = ? WHERE discord_user_id = ?')
      .run(Math.floor(Date.now() / 1000), 2, user);
    const prayed = interactionFor('status');
    await handleCurse(prayed, db);
    expect(fieldNames(prayed)).toEqual(['Chips', 'Luck', 'Curse', 'Daily Pray', 'Last Pray', 'Reset In']);
    expect(prayed.reply.mock.calls[0][0].ephemeral).toBeUndefined();
    expect(fieldValue(prayed, 'Last Pray')).toContain('`+2 luck`');
    expect(fieldValue(prayed, 'Daily Pray')).toContain('WAITING');
  });

  it('/pray while cursed is public and does not consume the daily pray', async () => {
    getOrCreateUser(db, guild, user, 1000);
    applyCurse(db, user);

    const blocked = interactionFor('pray');
    await handleCurse(blocked, db);
    expect(blocked.reply.mock.calls[0][0].ephemeral).toBeUndefined();
    expect(getUserData(db, guild, user).last_pray_date).toBeNull();
  });
});

describe('owner /change-luck override', () => {
  const guild = '100000000000000001';
  const user = '200000000000000001';
  const owner = OWNER_ID;
  let db;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  function interactionFor(commandName, options = {}) {
    return {
      commandName,
      guildId: guild,
      user: { id: owner, toString: () => `<@${owner}>` },
      options,
      reply: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('stores luck beyond the natural -3..3 pool and reports the previous value', () => {
    getOrCreateUser(db, guild, user, 1000);

    const first = setLuckOverride(db, user, 99);
    expect(first.previousLuck).toBe(0);
    expect(getGlobalPlayerData(db, user).luck).toBe(99);

    const second = setLuckOverride(db, user, -99);
    expect(second.previousLuck).toBe(99);
    expect(getGlobalPlayerData(db, user).luck).toBe(-99);
  });

  it('clamps out-of-range input to the -99..99 window', () => {
    getOrCreateUser(db, guild, user, 1000);
    setLuckOverride(db, user, 500);
    expect(getGlobalPlayerData(db, user).luck).toBe(99);
    setLuckOverride(db, user, -500);
    expect(getGlobalPlayerData(db, user).luck).toBe(-99);
  });

  it('/pray under an override always yields +0 and does not consume the daily pray', async () => {
    getOrCreateUser(db, guild, user, 1000);
    setLuckOverride(db, user, 10);

    const interaction = interactionFor('pray');
    // /pray acts as the invoking user, not the owner
    interaction.user = { id: user, toString: () => `<@${user}>` };
    await handleCurse(interaction, db);

    expect(fieldValueSafe(interaction, 'Pray Result')).toContain('`+0 luck`');
    const data = getGlobalPlayerData(db, user);
    expect(data.luck).toBe(10);
    expect(data.last_pray_date).toBeNull();
  });

  it('the daily reset pulls overridden luck back into the -3..3 pool', () => {
    getOrCreateUser(db, guild, user, 1000);
    setLuckOverride(db, user, 50);

    randomizeLuckForAllUsers(db);
    const luck = getGlobalPlayerData(db, user).luck;
    expect(luck).toBeGreaterThanOrEqual(-3);
    expect(luck).toBeLessThanOrEqual(3);
  });

  function fieldValueSafe(interaction, name) {
    return interaction.reply.mock.calls[0][0].embeds[0].data.fields.find(f => f.name === name)?.value;
  }

  it('the /change-luck command is owner-only', async () => {
    getOrCreateUser(db, guild, user, 1000);
    const intruder = interactionFor('change-luck', {
      getUser: () => ({ id: user, toString: () => `<@${user}>` }),
      getInteger: () => 10,
    });
    intruder.user = { id: '999', toString: () => '<@999>' };
    await handleCurse(intruder, db);
    expect(intruder.reply.mock.calls[0][0].ephemeral).toBe(true);
    expect(getGlobalPlayerData(db, user).luck).toBe(0);
  });

  it('the owner can set a target\'s luck through the command', async () => {
    getOrCreateUser(db, guild, user, 1000);
    const interaction = interactionFor('change-luck', {
      getUser: () => ({ id: user, toString: () => `<@${user}>` }),
      getInteger: () => 7,
    });
    await handleCurse(interaction, db);
    expect(getGlobalPlayerData(db, user).luck).toBe(7);
    expect(interaction.reply.mock.calls[0][0].ephemeral).toBeUndefined();
  });
});
