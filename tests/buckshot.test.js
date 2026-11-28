import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser } from '../src/shared/transactions.js';
import { setEmojiMap } from '../src/shared/emojis.js';
import { createSessionState, markPlayerReady, resolvePendingItems, applyItemAction, shoot, setupRound } from '../src/modules/buckshot/core/game.js';
import { ITEM, useItem } from '../src/modules/buckshot/core/items.js';
import { decideDealerStep } from '../src/modules/buckshot/core/dealer-ai.js';
import {
  createAiSession,
  createPvpChallenge,
  acceptPvpChallenge,
  cancelPvpChallenge,
  markReadyInDb,
  shootInDb,
  forfeitSessionInDb,
  recoverBuckshotSessions,
  getSession,
  TURN_TIMEOUT_SEC,
  CHALLENGE_EXPIRE_SEC,
} from '../src/modules/buckshot/persistence/sessions.js';
import { buildRoundInfoPayload, buildOverflowItemSelectPayload, buildBoardPayload } from '../src/modules/buckshot/messages.js';

describe('Buckshot Roulette', () => {
  beforeEach(() => {
    setEmojiMap({});
  });

  it('initializes round with valid shells, items, and ready check', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'u2', isAi: false, p1Label: '<@u1>', p2Label: '<@u2>' });
    expect(state.round).toBe(1);
    expect(state.p1Hp).toBeGreaterThanOrEqual(2);
    expect(state.p1Hp).toBeLessThanOrEqual(4);
    expect(state.p2Hp).toBe(state.p1Hp);
    expect(state.roundInfo.liveCount).toBeGreaterThanOrEqual(2);
    expect(state.roundInfo.blankCount).toBeGreaterThanOrEqual(2);
    const expectedItems = state.roundInfo.itemCount;
    // Items stay hidden until all players mark ready
    expect(state.p1Items.length).toBe(0);
    expect(state.p2Items.length).toBe(0);
    expect(['p1', 'p2']).toContain(state.currentTurn);

    // Must be ready before shooting
    expect(shoot(state, state.currentTurn, 'p1').ok).toBe(false);
    expect(markPlayerReady(state, 'p1').allReady).toBe(false);
    expect(state.p1Items.length).toBe(0);
    expect(markPlayerReady(state, 'p2').allReady).toBe(true);
    expect(state.p1Items.length).toBe(expectedItems);
    expect(state.p2Items.length).toBe(expectedItems);
    expect(state.roundInfo).toBeNull();
  });

  it('handles shooting self blank (bonus turn), hand saw 2x damage, and 1-turn log reset', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'dealer', isAi: true, p1Label: '<@u1>', p2Label: 'Dealer' });
    markPlayerReady(state, 'p1');
    state.currentTurn = 'p1';
    state.p2Hp = 2;
    state.shells = ['blank', 'live', 'blank'];
    state.shellIndex = 0;
    state.p1Items = [ITEM.SAW, ITEM.GLASS];
    state.p2Items = [];

    const glassRes = applyItemAction(state, 'p1', ITEM.GLASS);
    expect(glassRes.ok).toBe(true);
    expect(glassRes.privateReveal).toEqual({ kind: 'glass', shell: 'blank' });

    const blankShot = shoot(state, 'p1', 'p1');
    expect(blankShot.ok).toBe(true);
    expect(blankShot.shell).toBe('blank');
    expect(state.currentTurn).toBe('p1'); // bonus turn
    expect(state.lastTurnLog.itemLogs.length).toBe(1);

    // Next turn uses Hand Saw and shoots enemy; previous itemLogs are not carried over.
    applyItemAction(state, 'p1', ITEM.SAW);
    const liveShot = shoot(state, 'p1', 'p2');
    expect(liveShot.shell).toBe('live');
    expect(liveShot.damage).toBe(2);
    expect(state.p2Hp).toBe(0);
    expect(state.done).toBe(true);
    expect(state.winner).toBe('p1');
    expect(state.lastTurnLog.itemLogs.length).toBe(1);
  });

  it('handles Burner Phone and Adrenaline target stealing (blocking adrenaline->adrenaline)', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'u2', isAi: false, p1Label: '<@u1>', p2Label: '<@u2>' });
    markPlayerReady(state, 'p1');
    markPlayerReady(state, 'p2');
    state.currentTurn = 'p1';
    state.shells = ['blank', 'live'];
    state.shellIndex = 0;
    state.p1Items = [ITEM.PHONE, ITEM.ADRENALINE];
    state.p2Items = [ITEM.ADRENALINE, ITEM.CIG];
    state.p1Hp = 1;

    const phoneRes = applyItemAction(state, 'p1', ITEM.PHONE);
    expect(phoneRes.ok).toBe(true);
    expect(phoneRes.privateReveal.kind).toBe('phone');
    expect(phoneRes.privateReveal.position).toBeGreaterThanOrEqual(1);
    expect(phoneRes.privateReveal.position).toBeLessThanOrEqual(2);

    // Cannot steal adrenaline
    const badSteal = applyItemAction(state, 'p1', ITEM.ADRENALINE, { targetItemId: ITEM.ADRENALINE });
    expect(badSteal.ok).toBe(false);

    // Can steal cigarette and heal +1 HP (with cig animation pose)
    const goodSteal = applyItemAction(state, 'p1', ITEM.ADRENALINE, { targetItemId: ITEM.CIG });
    expect(goodSteal.ok).toBe(true);
    expect(goodSteal.animPose).toBe('cig');
    expect(state.p1Hp).toBe(2);
    expect(state.p2Items).toEqual([ITEM.ADRENALINE]);

    // Beer reveals ejected shell in logText
    state.p1Items = [ITEM.BEER];
    state.shells = ['live', 'blank'];
    state.shellIndex = 0;
    const beerRes = applyItemAction(state, 'p1', ITEM.BEER);
    expect(beerRes.ok).toBe(true);
    expect(beerRes.ejectedShell).toBe('live');
    expect(beerRes.logText).toContain('LIVE');

    // Medicine: heal has no item animation; poison sets meds_fail & targetDead when HP reaches 0
    state.p1Items = [ITEM.MEDS, ITEM.MEDS];
    state.p1Hp = 1;
    const healMeds = useItem(state, 'p1', ITEM.MEDS, { coinFlip: true });
    expect(healMeds.ok).toBe(true);
    expect(healMeds.animPose).toBeUndefined();
    expect(state.p1Hp).toBe(Math.min(state.maxHp, 3));

    state.p1Hp = 1;
    const failMeds = useItem(state, 'p1', ITEM.MEDS, { coinFlip: false });
    expect(failMeds.ok).toBe(true);
    expect(failMeds.animPose).toBe('meds_fail');
    expect(failMeds.targetDead).toBe(true);
    expect(state.p1Hp).toBe(0);
    expect(state.done).toBe(true);
  });

  it('sets maxHp to 4-6 on round 3+, uses Ready on reload, and requires exact free-slot item pick on overflow', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'dealer', isAi: true });
    state.p1Hp = 2;
    state.p2Hp = 1;
    state.p1Items = Array(6).fill(ITEM.CIG); // 2 free slots left

    // Force a round where >2 items are dealt so overflow triggers
    do {
      state.p1Items = Array(6).fill(ITEM.CIG);
      setupRound(state, state.round, { isReload: true });
    } while (state.roundInfo.itemCount <= 2);

    expect(state.round).toBe(1);
    expect(state.roundInfo.isReload).toBe(true);
    expect(state.p1Hp).toBe(2);
    expect(state.p2Hp).toBe(1);
    expect(state.roundInfo.pendingItemChoices.p1.length).toBe(state.roundInfo.itemCount);

    const reloadMsg = buildRoundInfoPayload({ id: 's-reload', state_version: 1, state });
    expect(reloadMsg.content).toContain('ROUND 1 — RELOAD & ITEMS');
    expect(reloadMsg.components).toHaveLength(1);

    const selectMsg = buildOverflowItemSelectPayload({ id: 's-reload', state_version: 1, state }, 'p1');
    const menuJson = selectMsg.components[0].toJSON().components[0];
    expect(menuJson.min_values).toBe(2);
    expect(menuJson.max_values).toBe(2);
    expect(menuJson.options).toHaveLength(state.roundInfo.itemCount);

    // Must pick exact 2 items (1 is rejected)
    expect(resolvePendingItems(state, 'p1', [0]).ok).toBe(false);
    const picked = resolvePendingItems(state, 'p1', [0, 1]);
    expect(picked.ok).toBe(true);
    expect(picked.allReady).toBe(true);
    expect(state.p1Items).toHaveLength(8);
    expect(state.roundInfo).toBeNull();

    // When already 8/8 full, no pending choices are created; round stays same on reload
    setupRound(state, 3, { isReload: true });
    expect(state.round).toBe(3);
    expect(state.roundInfo.pendingItemChoices.p1).toBeNull();
    expect(state.maxHp).toBeGreaterThanOrEqual(4);
    expect(state.maxHp).toBeLessThanOrEqual(6);

    // Exhausting shells mid-round keeps the same round number with isReload: true
    // and re-randomizes shell composition & itemCount so they differ from the previous load
    state.round = 2;
    state.roundInfo = null;
    state.currentTurn = 'p1';
    state.shells = ['live', 'live', 'blank', 'blank'];
    state.shellIndex = 0;
    state.lastItemCount = 2;
    // Burn first 3 shells, then shoot last blank
    state.shellIndex = 3;
    const lastShot = shoot(state, 'p1', 'p2');
    expect(lastShot.ok).toBe(true);
    expect(lastShot.roundStarted).toBe(true);
    expect(state.round).toBe(2);
    expect(state.roundInfo.isReload).toBe(true);
    expect(state.roundInfo.itemCount).not.toBe(2);
    expect(state.roundInfo.liveCount === 2 && state.roundInfo.blankCount === 2).toBe(false);
  });

  it('dealer AI shoots self on known blank and player on known live', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'dealer', isAi: true });
    markPlayerReady(state, 'p1');
    state.currentTurn = 'p2';
    state.p2Items = [];
    state.dealerKnownShell = 'blank';
    expect(decideDealerStep(state)).toEqual({ type: 'shoot', target: 'p2' });

    state.dealerKnownShell = 'live';
    state.p2Items = [ITEM.SAW];
    expect(decideDealerStep(state)).toEqual({ type: 'item', itemId: ITEM.SAW });
    state.sawActive = true;
    expect(decideDealerStep(state)).toEqual({ type: 'shoot', target: 'p1' });
  });

  it('persists PvP challenge, bet deduction, settlement, and recovery refund with ledger consistency', () => {
    const db = openDatabase(':memory:');
    getOrCreateUser(db, 'g1', 'u1', 100);
    getOrCreateUser(db, 'g1', 'u2', 100);

    // Challenge deducts u1 bet
    const ch = createPvpChallenge(db, { guildId: 'g1', p1DiscordId: 'u1', p2DiscordId: 'u2', bet: 200, channelId: 'c1', now: 100 });
    expect(ch.ok).toBe(true);
    expect(ch.balanceAfter).toBe(800);

    // Cancel refunds u1
    const canc = cancelPvpChallenge(db, { sessionId: ch.session.id, discordUserId: 'u1', now: 105 });
    expect(canc.ok).toBe(true);
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u1').balance).toBe(1000);

    // New challenge accepted by u2, then u1 wins
    const ch2 = createPvpChallenge(db, { guildId: 'g1', p1DiscordId: 'u1', p2DiscordId: 'u2', bet: 300, channelId: 'c1', now: 110 });
    const acc = acceptPvpChallenge(db, { guildId: 'g1', sessionId: ch2.session.id, discordUserId: 'u2', now: 112 });
    expect(acc.ok).toBe(true);

    markReadyInDb(db, { sessionId: ch2.session.id, discordUserId: 'u1', stateVersion: acc.session.state_version, now: 115 });
    const ready2 = markReadyInDb(db, { sessionId: ch2.session.id, discordUserId: 'u2', stateVersion: acc.session.state_version + 1, now: 116 });
    expect(ready2.allReady).toBe(true);

    // Force deterministic state for settlement test
    const s = getSession(db, ch2.session.id);
    s.state.currentTurn = 'p1';
    s.state.shells = ['live'];
    s.state.shellIndex = 0;
    s.state.p2Hp = 1;
    db.prepare('UPDATE buckshot_sessions SET state_json = ? WHERE id = ?').run(JSON.stringify(s.state), s.id);

    const shot = shootInDb(db, { sessionId: s.id, actorKey: 'p1', targetKey: 'p2', stateVersion: s.state_version, now: 120 });
    expect(shot.ok).toBe(true);
    expect(shot.session.status).toBe('finished');
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u1').balance).toBe(1300);
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u2').balance).toBe(700);

    // AI session interrupted -> recovered with refund
    const ai = createAiSession(db, { guildId: 'g1', discordUserId: 'u2', bet: 100, channelId: 'c1', now: 130 });
    expect(ai.ok).toBe(true);
    const rec = recoverBuckshotSessions(db, 140);
    expect(rec.refunded).toBe(1);
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u2').balance).toBe(700);

    // Ledger invariant: users.balance == SUM(account_delta)
    const users = db.prepare('SELECT id, balance FROM users').all();
    for (const u of users) {
      const sum = db.prepare('SELECT COALESCE(SUM(account_delta), 0) AS s FROM chip_transactions WHERE user_id = ?').get(u.id).s;
      expect(u.balance).toBe(sum);
    }
  });

  it('renders round info and board payload without remaining shell count or turn number, and locks buttons during animation', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'dealer', isAi: true, p1Label: '<@u1>', p2Label: 'Dealer' });
    const session = { id: 's1', bet: 100, status: 'active', state_version: 1, turn_deadline_at: 200, state };

    const roundMsg = buildRoundInfoPayload(session);
    expect(roundMsg.content).toContain('ROUND 1');
    expect(roundMsg.content).toContain('Live');
    expect(roundMsg.content).toContain('Blank');

    markPlayerReady(state, 'p1');
    state.lastTurnLog = { shootLog: '<@u1> shot Dealer — **BLANK**', itemLogs: ['<@u1> used Cigarettes — +1 HP'] };

    // During shot animation, pendingShot hides the outcome & keeps pre-shot HP.
    const animBoard = buildBoardPayload(session, {
      p1Pose: 'shoot_enemy',
      lockButtons: true,
      pendingShot: { actorLabel: '<@u1>', targetText: 'Dealer', p1Hp: 2, p2Hp: 2 },
    });
    expect(animBoard.content).toContain('pulls the trigger');
    expect(animBoard.content).not.toContain('**BLANK**');
    expect(animBoard.components[0].toJSON().components.every(b => b.disabled)).toBe(true);

    const lockedBoard = buildBoardPayload(session, { p1Pose: 'shoot_enemy', lockButtons: true });
    expect(lockedBoard.content).not.toContain('tersisa');
    expect(lockedBoard.content).toContain('**LAST TURN**');
    const btns = lockedBoard.components[0].toJSON().components;
    expect(btns.every(b => b.disabled)).toBe(true);
  });

  it('uses 3-minute turn timeout, 10-minute challenge timeout, and settles forfeit via Leave cleanly', () => {
    expect(TURN_TIMEOUT_SEC).toBe(180);
    expect(CHALLENGE_EXPIRE_SEC).toBe(600);
    const db = openDatabase(':memory:');
    getOrCreateUser(db, 'g1', 'u1', 100);
    getOrCreateUser(db, 'g1', 'u2', 100);

    const ch = createPvpChallenge(db, { guildId: 'g1', p1DiscordId: 'u1', p2DiscordId: 'u2', bet: 250, channelId: 'c1', now: 100 });
    acceptPvpChallenge(db, { guildId: 'g1', sessionId: ch.session.id, discordUserId: 'u2', now: 105 });

    const forfeit = forfeitSessionInDb(db, { sessionId: ch.session.id, discordUserId: 'u1', now: 110 });
    expect(forfeit.ok).toBe(true);
    expect(forfeit.session.status).toBe('finished');
    expect(forfeit.session.winner).toBe('p2');
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u1').balance).toBe(750);
    expect(db.prepare('SELECT balance FROM users WHERE discord_user_id = ?').get('u2').balance).toBe(1250);

    const finishedBoard = buildBoardPayload(forfeit.session);
    const finishedBtns = finishedBoard.components[0].toJSON().components;
    expect(finishedBtns[0].label).toBe('Play Again');
  });

  it('increments round number on Play Again for both AI and PvP without treating it as reload', () => {
    const db = openDatabase(':memory:');
    getOrCreateUser(db, 'g1', 'u1', 100);
    getOrCreateUser(db, 'g1', 'u2', 100);

    const aiNext = createAiSession(db, {
      guildId: 'g1',
      discordUserId: 'u1',
      bet: 100,
      channelId: 'c1',
      initialRound: 2,
      now: 100,
    });
    expect(aiNext.ok).toBe(true);
    expect(aiNext.session.state.round).toBe(2);
    expect(aiNext.session.state.roundInfo.isReload).toBe(false);
    expect(aiNext.session.state.p1Hp).toBe(aiNext.session.state.maxHp);
    expect(aiNext.session.state.p2Hp).toBe(aiNext.session.state.maxHp);
    expect(buildRoundInfoPayload(aiNext.session).content).toContain('ROUND 2 — SHELL & ITEM BRIEFING');

    const pvpNext = createPvpChallenge(db, {
      guildId: 'g1',
      p1DiscordId: 'u1',
      p2DiscordId: 'u2',
      bet: 100,
      channelId: 'c1',
      initialRound: 3,
      now: 110,
    });
    expect(pvpNext.ok).toBe(true);
    const acc = acceptPvpChallenge(db, { guildId: 'g1', sessionId: pvpNext.session.id, discordUserId: 'u2', now: 115 });
    expect(acc.ok).toBe(true);
    expect(acc.session.state.round).toBe(3);
    expect(acc.session.state.roundInfo.isReload).toBe(false);
    expect(acc.session.state.p1Hp).toBe(acc.session.state.maxHp);
  });

  it('prevents using handcuffs twice in the same turn or two turns in a row', () => {
    const state = createSessionState({ p1Id: 'u1', p2Id: 'u2', isAi: false, p1Label: '<@u1>', p2Label: '<@u2>' });
    markPlayerReady(state, 'p1');
    markPlayerReady(state, 'p2');
    state.currentTurn = 'p1';
    state.p1Hp = 4;
    state.p2Hp = 4;
    state.shells = ['blank', 'blank', 'blank', 'blank'];
    state.shellIndex = 0;
    state.p1Items = [ITEM.CUFFS, ITEM.CUFFS];
    state.p2Items = [];

    // First handcuffs succeeds
    expect(applyItemAction(state, 'p1', ITEM.CUFFS).ok).toBe(true);
    expect(state.handcuffed).toBe('p2');
    expect(state.p1Items).toEqual([ITEM.CUFFS]);

    // Second handcuffs in same turn is rejected without consuming item
    const second = applyItemAction(state, 'p1', ITEM.CUFFS);
    expect(second.ok).toBe(false);
    expect(state.p1Items).toEqual([ITEM.CUFFS]);

    // Shoot opponent -> opponent's turn skipped, p1 keeps turn, cooldown active
    shoot(state, 'p1', 'p2');
    expect(state.currentTurn).toBe('p1');
    expect(state.handcuffed).toBeNull();
    expect(state.handcuffCooldown).toBe('p2');

    // Cannot handcuff p2 again immediately on the skipped turn
    const consecutive = applyItemAction(state, 'p1', ITEM.CUFFS);
    expect(consecutive.ok).toBe(false);
    expect(state.p1Items).toEqual([ITEM.CUFFS]);

    // Once p2 actually gets a turn, cooldown resets and handcuffs can be used again
    shoot(state, 'p1', 'p2');
    expect(state.currentTurn).toBe('p2');
    expect(state.handcuffCooldown).toBeNull();
    shoot(state, 'p2', 'p1');
    expect(state.currentTurn).toBe('p1');
    expect(applyItemAction(state, 'p1', ITEM.CUFFS).ok).toBe(true);
  });
});
