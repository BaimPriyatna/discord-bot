import { randomUUID } from 'crypto';
import { runImmediate, nowUnix } from '../../../shared/database.js';
import { ensureUserAccountInTx, applyAccountDeltaInTx, TX_TYPE } from '../../../shared/transactions.js';
import { createSessionState, markPlayerReady, resolvePendingItems, finishReloadBriefing, applyItemAction, shoot, applyLuckToShells } from '../core/game.js';

export const TURN_TIMEOUT_SEC = 180;
export const CHALLENGE_EXPIRE_SEC = 600; // 10 minutes for PvP rematch acceptance
export const MAX_CONSECUTIVE_TIMEOUTS = 3;

const sessionQueues = new Map();

export function enqueueSessionTask(sessionId, taskFn) {
  const prev = sessionQueues.get(sessionId) ?? Promise.resolve();
  const next = prev.then(() => taskFn()).catch(err => {
    console.error(`[BuckshotQueue:${sessionId}] Error:`, err);
    throw err;
  });
  sessionQueues.set(sessionId, next.catch(() => {}));
  return next;
}

export function getSession(db, sessionId) {
  const row = db.prepare('SELECT * FROM buckshot_sessions WHERE id = ?').get(sessionId);
  if (!row) return null;
  return { ...row, state: row.state_json ? JSON.parse(row.state_json) : null };
}

export function setSessionDiscordIds(db, sessionId, ids = {}) {
  const fields = [];
  const params = [];
  if (ids.challengeMsgId !== undefined) { fields.push('challenge_msg_id = ?'); params.push(ids.challengeMsgId); }
  if (ids.threadId !== undefined) { fields.push('thread_id = ?'); params.push(ids.threadId); }
  if (ids.boardMsgId !== undefined) { fields.push('board_msg_id = ?'); params.push(ids.boardMsgId); }
  if (ids.roundInfoMsgId !== undefined) { fields.push('round_info_msg_id = ?'); params.push(ids.roundInfoMsgId); }
  if (fields.length === 0) return;
  params.push(nowUnix(), sessionId);
  db.prepare(`UPDATE buckshot_sessions SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`).run(...params);
}

export function createAiSession(db, { guildId, discordUserId, bet, channelId, initialRound = 1, now = nowUnix() }) {
  if (!Number.isInteger(bet) || bet <= 0) {
    return { ok: false, error: 'Bet must be a positive integer.' };
  }

  return runImmediate(db, () => {
    const user = ensureUserAccountInTx(db, guildId, discordUserId, now);
    if (user.balance < bet) {
      return { ok: false, reason: 'insufficient_balance', balance: user.balance, error: 'Not enough balance for this bet.' };
    }

    const sessionId = randomUUID();
    const debit = applyAccountDeltaInTx(db, {
      guildId,
      userId: user.id,
      type: TX_TYPE.BUCKSHOT_BET,
      delta: -bet,
      tableId: sessionId,
      idempotencyKey: `buckshot_bet:${sessionId}:${user.id}`,
      now,
    });
    if (!debit.ok) return debit;

    const state = createSessionState({
      p1Id: discordUserId,
      p2Id: 'dealer',
      isAi: true,
      p1Label: `<@${discordUserId}>`,
      p2Label: 'Dealer',
      initialRound,
    });

    // Apply luck modifier to shells for p1
    const p1Luck = user.luck || 0;
    if (p1Luck !== 0) {
      state.shells = applyLuckToShells(state.shells, p1Luck);
    }

    db.prepare(`
      INSERT INTO buckshot_sessions (
        id, guild_id, mode, p1_user_id, p1_discord_id, p2_user_id, p2_discord_id,
        channel_id, bet, status, state_json, state_version, turn_deadline_at, created_at, updated_at
      ) VALUES (?, ?, 'ai', ?, ?, NULL, 'dealer', ?, ?, 'active', ?, 0, ?, ?, ?)
    `).run(sessionId, guildId, user.id, discordUserId, channelId, bet, JSON.stringify(state), now + TURN_TIMEOUT_SEC, now, now);

    return { ok: true, session: getSession(db, sessionId), balanceAfter: debit.balanceAfter };
  });
}

export function createPvpChallenge(db, { guildId, p1DiscordId, p2DiscordId, bet, channelId, initialRound = 1, now = nowUnix() }) {
  if (!Number.isInteger(bet) || bet <= 0) {
    return { ok: false, error: 'Bet must be a positive integer.' };
  }
  if (p1DiscordId === p2DiscordId) {
    return { ok: false, error: 'You cannot challenge yourself.' };
  }

  return runImmediate(db, () => {
    const p1User = ensureUserAccountInTx(db, guildId, p1DiscordId, now);
    if (p1User.balance < bet) {
      return { ok: false, reason: 'insufficient_balance', balance: p1User.balance, error: 'Not enough balance for this bet.' };
    }

    const sessionId = randomUUID();
    const debit = applyAccountDeltaInTx(db, {
      guildId,
      userId: p1User.id,
      type: TX_TYPE.BUCKSHOT_BET,
      delta: -bet,
      tableId: sessionId,
      idempotencyKey: `buckshot_bet:${sessionId}:${p1User.id}`,
      now,
    });
    if (!debit.ok) return debit;

    db.prepare(`
      INSERT INTO buckshot_sessions (
        id, guild_id, mode, p1_user_id, p1_discord_id, p2_user_id, p2_discord_id,
        channel_id, bet, status, state_json, state_version, expires_at, created_at, updated_at
      ) VALUES (?, ?, 'pvp', ?, ?, NULL, ?, ?, ?, 'waiting', ?, 0, ?, ?, ?)
    `).run(sessionId, guildId, p1User.id, p1DiscordId, p2DiscordId, channelId, bet, JSON.stringify({ initialRound }), now + CHALLENGE_EXPIRE_SEC, now, now);

    return { ok: true, session: getSession(db, sessionId), balanceAfter: debit.balanceAfter };
  });
}

export function acceptPvpChallenge(db, { guildId, sessionId, discordUserId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM buckshot_sessions WHERE id = ?').get(sessionId);
    if (!row || row.status !== 'waiting' || row.mode !== 'pvp') {
      return { ok: false, error: 'This challenge is no longer available.' };
    }
    if (row.p2_discord_id !== discordUserId) {
      return { ok: false, error: 'This challenge is not for you.' };
    }
    if (row.expires_at && now > row.expires_at) {
      _refundSessionInTx(db, row, now, 'cancelled');
      return { ok: false, error: 'This challenge has expired.' };
    }

    const p2User = ensureUserAccountInTx(db, guildId, discordUserId, now);
    if (p2User.balance < row.bet) {
      return { ok: false, reason: 'insufficient_balance', balance: p2User.balance, error: 'Not enough balance to accept this bet.' };
    }

    const debit = applyAccountDeltaInTx(db, {
      guildId,
      userId: p2User.id,
      type: TX_TYPE.BUCKSHOT_BET,
      delta: -row.bet,
      tableId: sessionId,
      idempotencyKey: `buckshot_bet:${sessionId}:${p2User.id}`,
      now,
    });
    if (!debit.ok) return debit;

    // Get p1 user data for luck
    const p1User = db.prepare('SELECT luck FROM users WHERE id = ?').get(row.p1_user_id);

    const initialRound = JSON.parse(row.state_json || '{}').initialRound ?? 1;
    const state = createSessionState({
      p1Id: row.p1_discord_id,
      p2Id: discordUserId,
      isAi: false,
      p1Label: `<@${row.p1_discord_id}>`,
      p2Label: `<@${discordUserId}>`,
      initialRound,
    });

    // Apply luck modifiers to shells for both players
    // In PvP, we consider both players' luck (p1 luck - p2 luck)
    const p1Luck = p1User?.luck || 0;
    const p2Luck = p2User.luck || 0;
    const netLuck = p1Luck - p2Luck;
    
    if (netLuck !== 0) {
      state.shells = applyLuckToShells(state.shells, netLuck);
    }

    db.prepare(`
      UPDATE buckshot_sessions
      SET p2_user_id = ?, status = 'active', state_json = ?, state_version = state_version + 1,
          turn_deadline_at = ?, updated_at = ?
      WHERE id = ?
    `).run(p2User.id, JSON.stringify(state), now + TURN_TIMEOUT_SEC, now, sessionId);

    return { ok: true, session: getSession(db, sessionId) };
  });
}

export function cancelPvpChallenge(db, { sessionId, discordUserId = null, isTimeout = false, now = nowUnix() }) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM buckshot_sessions WHERE id = ?').get(sessionId);
    if (!row || row.status !== 'waiting') {
      return { ok: false, error: 'This challenge is no longer active.' };
    }
    if (!isTimeout && discordUserId !== row.p1_discord_id && discordUserId !== row.p2_discord_id) {
      return { ok: false, error: 'Only the challenger or opponent can cancel.' };
    }
    _refundSessionInTx(db, row, now, 'cancelled');
    return { ok: true, session: getSession(db, sessionId) };
  });
}

export function markReadyInDb(db, { sessionId, discordUserId, stateVersion, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      return { ok: false, error: 'This session is no longer active.' };
    }
    if (stateVersion !== undefined && session.state_version !== stateVersion) {
      return { ok: false, error: 'This button is outdated.' };
    }

    const playerKey = discordUserId === session.p1_discord_id ? 'p1'
      : discordUserId === session.p2_discord_id ? 'p2'
      : null;
    if (!playerKey) return { ok: false, error: 'You are not a player in this duel.' };

    if (session.state.roundInfo?.pendingItemChoices?.[playerKey]?.length > 0) {
      return { ok: false, needsItemChoice: true };
    }

    const res = markPlayerReady(session.state, playerKey);
    if (!res.ok) return res;

    const nextDeadline = res.allReady ? now + TURN_TIMEOUT_SEC : session.turn_deadline_at;
    db.prepare(`
      UPDATE buckshot_sessions
      SET state_json = ?, state_version = state_version + 1, turn_deadline_at = ?, updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(session.state), nextDeadline, now, sessionId);

    return { ok: true, allReady: res.allReady, session: getSession(db, sessionId) };
  });
}

export function resolvePendingItemsInDb(db, { sessionId, discordUserId, selectedIndices, stateVersion, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      return { ok: false, error: 'This session is no longer active.' };
    }
    if (stateVersion !== undefined && session.state_version !== stateVersion) {
      return { ok: false, error: 'This selection is outdated.' };
    }

    const playerKey = discordUserId === session.p1_discord_id ? 'p1'
      : discordUserId === session.p2_discord_id ? 'p2'
      : null;
    if (!playerKey) return { ok: false, error: 'You are not a player in this duel.' };

    const res = resolvePendingItems(session.state, playerKey, selectedIndices);
    if (!res.ok) return res;

    const nextDeadline = res.allReady ? now + TURN_TIMEOUT_SEC : session.turn_deadline_at;
    db.prepare(`
      UPDATE buckshot_sessions
      SET state_json = ?, state_version = state_version + 1, turn_deadline_at = ?, updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(session.state), nextDeadline, now, sessionId);

    return { ok: true, allReady: res.allReady, session: getSession(db, sessionId) };
  });
}

export function finishReloadBriefingInDb(db, { sessionId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') return { ok: false };
    const res = finishReloadBriefing(session.state);
    if (!res.ok) return { ok: false };

    db.prepare(`
      UPDATE buckshot_sessions
      SET state_json = ?, state_version = state_version + 1, turn_deadline_at = ?, updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(session.state), now + TURN_TIMEOUT_SEC, now, sessionId);

    return { ok: true, session: getSession(db, sessionId) };
  });
}

export function applyItemInDb(db, { sessionId, actorKey, itemId, targetItemId = null, stateVersion, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      return { ok: false, error: 'This session is no longer active.' };
    }
    if (stateVersion !== undefined && session.state_version !== stateVersion) {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    const res = applyItemAction(session.state, actorKey, itemId, { targetItemId });
    if (!res.ok) return res;

    _persistStateAndMaybeSettleInTx(db, session, { resetTimeoutCount: true, now });
    return { ok: true, ...res, session: getSession(db, sessionId) };
  });
}

export function shootInDb(db, { sessionId, actorKey, targetKey, stateVersion, isTimeout = false, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      return { ok: false, error: 'This session is no longer active.' };
    }
    if (stateVersion !== undefined && session.state_version !== stateVersion) {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    if (isTimeout) {
      const nextTimeouts = session.consecutive_timeouts + 1;
      if (nextTimeouts >= MAX_CONSECUTIVE_TIMEOUTS) {
        _refundSessionInTx(db, session, now, 'cancelled');
        return { ok: true, cancelledForInactivity: true, session: getSession(db, sessionId) };
      }
      session.consecutive_timeouts = nextTimeouts;
    } else {
      session.consecutive_timeouts = 0;
    }

    const preP1Hp = session.state.p1Hp;
    const preP2Hp = session.state.p2Hp;
    const res = shoot(session.state, actorKey, targetKey);
    if (!res.ok) return res;

    _persistStateAndMaybeSettleInTx(db, session, {
      consecutiveTimeouts: session.consecutive_timeouts,
      now,
    });
    return {
      ok: true,
      ...res,
      preP1Hp,
      preP2Hp,
      cancelledForInactivity: false,
      session: getSession(db, sessionId),
    };
  });
}

export function forfeitSessionInDb(db, { sessionId, discordUserId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      return { ok: false, error: 'This session is no longer active.' };
    }

    const actorKey = discordUserId === session.p1_discord_id ? 'p1'
      : discordUserId === session.p2_discord_id ? 'p2'
      : null;
    if (!actorKey) return { ok: false, error: 'You are not a player in this duel.' };

    const oppKey = actorKey === 'p1' ? 'p2' : 'p1';
    const actorLabel = actorKey === 'p1' ? session.state.p1Label : session.state.p2Label;
    const oppLabel = oppKey === 'p1' ? session.state.p1Label : session.state.p2Label;

    session.state.done = true;
    session.state.winner = oppKey;
    session.state.roundInfo = null;
    session.state.lastTurnLog = {
      shootLog: `${actorLabel} left the duel — **${oppLabel}** wins by forfeit!`,
      itemLogs: [],
    };

    _persistStateAndMaybeSettleInTx(db, session, { resetTimeoutCount: true, now });
    return { ok: true, session: getSession(db, sessionId) };
  });
}

function _persistStateAndMaybeSettleInTx(db, session, { consecutiveTimeouts = 0, resetTimeoutCount = false, now }) {
  const state = session.state;
  const timeouts = resetTimeoutCount ? 0 : consecutiveTimeouts;

  if (state.done) {
    const winnerUserId = state.winner === 'p1'
      ? session.p1_user_id
      : session.mode === 'pvp'
        ? session.p2_user_id
        : null;

    if (winnerUserId) {
      applyAccountDeltaInTx(db, {
        guildId: session.guild_id,
        userId: winnerUserId,
        type: TX_TYPE.BUCKSHOT_WIN,
        delta: session.bet * 2,
        tableId: session.id,
        idempotencyKey: `buckshot_win:${session.id}`,
        now,
      });
    }

    db.prepare(`
      UPDATE buckshot_sessions
      SET status = 'finished', winner = ?, state_json = ?, state_version = state_version + 1,
          turn_deadline_at = NULL, consecutive_timeouts = ?, updated_at = ?
      WHERE id = ?
    `).run(state.winner, JSON.stringify(state), timeouts, now, session.id);
    return;
  }

  db.prepare(`
    UPDATE buckshot_sessions
    SET state_json = ?, state_version = state_version + 1,
        turn_deadline_at = ?, consecutive_timeouts = ?, updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(state), now + TURN_TIMEOUT_SEC, timeouts, now, session.id);
}

function _refundSessionInTx(db, row, now, nextStatus = 'cancelled') {
  applyAccountDeltaInTx(db, {
    guildId: row.guild_id,
    userId: row.p1_user_id,
    type: TX_TYPE.BUCKSHOT_REFUND,
    delta: row.bet,
    tableId: row.id,
    idempotencyKey: `buckshot_refund:${row.id}:${row.p1_user_id}`,
    now,
  });

  if (row.p2_user_id) {
    applyAccountDeltaInTx(db, {
      guildId: row.guild_id,
      userId: row.p2_user_id,
      type: TX_TYPE.BUCKSHOT_REFUND,
      delta: row.bet,
      tableId: row.id,
      idempotencyKey: `buckshot_refund:${row.id}:${row.p2_user_id}`,
      now,
    });
  }

  db.prepare(`
    UPDATE buckshot_sessions
    SET status = ?, turn_deadline_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, now, row.id);
}

export function recoverBuckshotSessions(db, now = nowUnix()) {
  const rows = db
    .prepare("SELECT * FROM buckshot_sessions WHERE status IN ('waiting', 'active')")
    .all();

  let refunded = 0;
  for (const row of rows) {
    runImmediate(db, () => {
      const fresh = db.prepare('SELECT * FROM buckshot_sessions WHERE id = ?').get(row.id);
      if (!fresh || (fresh.status !== 'waiting' && fresh.status !== 'active')) return;
      _refundSessionInTx(db, fresh, now, 'cancelled');
      refunded += 1;
    });
  }
  return { refunded };
}
