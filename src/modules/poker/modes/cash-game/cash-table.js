  import { randomUUID } from 'crypto';
import { runImmediate, nowUnix } from '../../../../shared/database.js';
import { ensureUserAccountInTx } from '../../../../shared/transactions.js';
import { initHand, processAction, forceFoldSeat, PHASE } from '../../core/hand-manager.js';
import { ACTION, getAllowedActions } from '../../core/betting.js';
import { evaluateBest } from '../../core/evaluator.js';
import { applyLuckToDeck } from '../../core/deck.js';
import { buyInToTableInTx, formatNumber } from './buy-in.js';
import { cashOutPlayerInTx, leaveWaitingPlayerInTx, closeAndCashOutTableInTx } from './cash-out.js';

export const WAITING_TIMEOUT_SEC = 600;
export const INTERMISSION_SEC = 10;
export const REBUY_WINDOW_SEC = 30;
const MAX_RECENT_ACTIONS = 5;

// Per-table sequential queue to prevent concurrent state corruption.
const tableQueues = new Map();

// Active in-memory hand state keyed by tableId (persisted in SQLite on every step).
const activeHands = new Map();

// Latest hand result summary per table for intermission board rendering.
const lastHandResults = new Map();

/**
 * Enqueue an async or sync task for a specific table so events run sequentially per table.
 * Different tables run in parallel.
 */
export function enqueueTableTask(tableId, taskFn) {
  const prev = tableQueues.get(tableId) ?? Promise.resolve();
  const next = prev.then(() => taskFn()).catch(err => {
    console.error(`[TableQueue:${tableId}] Error:`, err);
    throw err;
  });
  tableQueues.set(
    tableId,
    next.catch(() => {})
  );
  return next;
}

export function getActiveHandRuntime(tableId) {
  return activeHands.get(tableId) ?? null;
}

export function clearTableRuntime(tableId) {
  activeHands.delete(tableId);
  lastHandResults.delete(tableId);
}

/**
 * Validate /start options against SPEC.md §6.
 */
export function validateTableOptions(raw = {}) {
  const smallBlind = raw.smallBlind ?? 10;
  const bigBlind = raw.bigBlind ?? 20;
  const minBuyIn = raw.minBuyIn ?? 200;
  const maxBuyIn = raw.maxBuyIn ?? 2000;
  const maxPlayers = raw.maxPlayers ?? 6;
  const turnTimeoutSec = raw.turnTimeoutSec ?? 30;

  if (!Number.isInteger(smallBlind) || smallBlind <= 0) {
    return { ok: false, error: 'small_blind must be an integer greater than 0.' };
  }
  if (!Number.isInteger(bigBlind) || bigBlind <= smallBlind) {
    return { ok: false, error: 'big_blind must be an integer greater than small_blind.' };
  }
  if (!Number.isInteger(minBuyIn) || minBuyIn < bigBlind) {
    return { ok: false, error: 'min_buy_in must be an integer at least equal to big_blind.' };
  }
  if (!Number.isInteger(maxBuyIn) || maxBuyIn < minBuyIn) {
    return { ok: false, error: 'max_buy_in must be an integer at least equal to min_buy_in.' };
  }
  if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 6) {
    return { ok: false, error: 'max_players must be an integer between 2 and 6.' };
  }
  if (!Number.isInteger(turnTimeoutSec) || turnTimeoutSec < 10 || turnTimeoutSec > 120) {
    return { ok: false, error: 'turn_timeout must be an integer between 10 and 120 seconds.' };
  }

  return {
    ok: true,
    options: { smallBlind, bigBlind, minBuyIn, maxBuyIn, maxPlayers, turnTimeoutSec },
  };
}

/**
 * Create a new waiting table and seat the creator as host with their buy-in.
 */
export function createTableWithCreator(
  db,
  { guildId, discordUserId, buyInAmount, interactionId, options = {}, now = nowUnix() }
) {
  const validated = validateTableOptions(options);
  if (!validated.ok) return validated;
  const cfg = validated.options;

  return runImmediate(db, () => {
    const user = ensureUserAccountInTx(db, guildId, discordUserId, now);

    const activeSeat = db
      .prepare("SELECT table_id FROM table_players WHERE user_id = ? AND status = 'seated'")
      .get(user.id);
    if (activeSeat) {
      return { ok: false, error: "You're already seated at another table." };
    }

    const numRow = db
      .prepare('SELECT COALESCE(MAX(table_number), 0) AS maxNum FROM tables WHERE guild_id = ?')
      .get(guildId);
    const tableNumber = numRow.maxNum + 1;
    const tableId = randomUUID();
    const waitingExpiresAt = now + WAITING_TIMEOUT_SEC;

    db.prepare(`
      INSERT INTO tables (
        id, guild_id, table_number, thread_id, board_message_id, creator_user_id,
        mode, status, small_blind, big_blind, min_buy_in, max_buy_in, max_players,
        turn_timeout_sec, blind_mode, waiting_expires_at, intermission_ends_at,
        created_at, started_at, closed_at
      ) VALUES (?, ?, ?, NULL, NULL, ?, 'cash', 'waiting', ?, ?, ?, ?, ?, ?, 'fixed', ?, NULL, ?, NULL, NULL)
    `).run(
      tableId,
      guildId,
      tableNumber,
      user.id,
      cfg.smallBlind,
      cfg.bigBlind,
      cfg.minBuyIn,
      cfg.maxBuyIn,
      cfg.maxPlayers,
      cfg.turnTimeoutSec,
      waitingExpiresAt,
      now
    );

    const buyInResult = buyInToTableInTx(db, {
      guildId,
      discordUserId,
      tableId,
      amount: buyInAmount,
      interactionId,
      now,
    });

    if (!buyInResult.ok) {
      throw new Error(buyInResult.error);
    }

    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
    return {
      ok: true,
      table,
      tablePlayer: buyInResult.tablePlayer,
      balanceAfter: buyInResult.balanceAfter,
    };
  });
}

export function setTableDiscordIds(db, tableId, { threadId, boardMessageId }) {
  db.prepare('UPDATE tables SET thread_id = ?, board_message_id = ? WHERE id = ?').run(
    threadId,
    boardMessageId,
    tableId
  );
}

/**
 * Join an existing waiting table. Auto-starts if table becomes full.
 */
export function joinTable(
  db,
  { guildId, discordUserId, tableId, amount, interactionId, now = nowUnix() }
) {
  return runImmediate(db, () => {
    const res = buyInToTableInTx(db, {
      guildId,
      discordUserId,
      tableId,
      amount,
      interactionId,
      now,
    });
    if (!res.ok) return res;

    let startedHand = null;
    if (res.isFull) {
      const startRes = _startTableAndFirstHandInTx(db, tableId, now);
      if (startRes.ok) {
        startedHand = startRes.hand;
      }
    }

    return {
      ok: true,
      tablePlayer: res.tablePlayer,
      balanceAfter: res.balanceAfter,
      autoStarted: Boolean(startedHand),
    };
  });
}

/**
 * Host manually starts a waiting table (requires >= 2 seated players).
 */
export function startTable(db, { guildId, discordUserId, tableId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
    if (!table) return { ok: false, error: 'Table not found.' };
    if (table.status !== 'waiting') return { ok: false, error: 'This table has already started.' };

    const user = ensureUserAccountInTx(db, guildId, discordUserId, now);
    if (table.creator_user_id !== user.id) {
      return { ok: false, error: 'Only the host can start the table.' };
    }

    const seated = db
      .prepare("SELECT * FROM table_players WHERE table_id = ? AND status = 'seated' ORDER BY seat ASC")
      .all(tableId);
    if (seated.length < 2) {
      return { ok: false, error: 'At least 2 players are required to start.' };
    }

    const startRes = _startTableAndFirstHandInTx(db, tableId, now);
    if (!startRes.ok) return startRes;

    return { ok: true };
  });
}

function _startTableAndFirstHandInTx(db, tableId, now) {
  db.prepare(`
    UPDATE tables
    SET status = 'playing', started_at = ?, intermission_ends_at = NULL
    WHERE id = ? AND status = 'waiting'
  `).run(now, tableId);

  return _startNextHandInTx(db, tableId, now);
}

/**
 * Start the next hand for a playing table inside an active BEGIN IMMEDIATE transaction.
 */
export function _startNextHandInTx(db, tableId, now = nowUnix()) {
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
  if (!table || table.status !== 'playing') {
    return { ok: false, error: 'Table is not playing.' };
  }

  const seated = db
    .prepare(`
      SELECT tp.*, u.discord_user_id, gp.luck
      FROM table_players tp
      JOIN users u ON u.id = tp.user_id
      LEFT JOIN global_players gp ON gp.discord_user_id = u.discord_user_id
      WHERE tp.table_id = ? AND tp.status = 'seated' AND tp.stack > 0
      ORDER BY tp.seat ASC
    `)
    .all(tableId);

  if (seated.length < 2) {
    return { ok: false, error: 'Not enough players with chips.' };
  }

  const lastHand = db
    .prepare('SELECT * FROM hands WHERE table_id = ? ORDER BY hand_number DESC LIMIT 1')
    .get(tableId);
  const handNumber = lastHand ? lastHand.hand_number + 1 : 1;

  // Rotate dealer clockwise among active seats.
  const seatNums = seated.map(p => String(p.seat));
  let dealerSeatNum = seated[0].seat;
  if (lastHand) {
    const nextAfterLast = seated.find(p => p.seat > lastHand.dealer_seat);
    dealerSeatNum = nextAfterLast ? nextAfterLast.seat : seated[0].seat;
  }

  const stacks = {};
  const seatToTp = {};
  for (const p of seated) {
    const key = String(p.seat);
    stacks[key] = p.stack;
    seatToTp[key] = p;
  }

  const hand = initHand({
    seats: seatNums,
    stacks,
    dealerSeat: String(dealerSeatNum),
    smallBlind: table.small_blind,
    bigBlind: table.big_blind,
  });

  // Apply luck modifiers to deck for each player
  for (let i = 0; i < seated.length; i++) {
    const player = seated[i];
    const luck = player.luck || 0;
    if (luck !== 0) {
      hand.deck = applyLuckToDeck(hand.deck, i, luck, seated.length);
      // Re-deal hole cards from modified deck
      const seatKey = String(player.seat);
      const deckIdx = i * 2;
      hand.holeCards[seatKey] = [hand.deck[deckIdx], hand.deck[deckIdx + 1]];
    }
  }

  const handId = randomUUID();
  const turnDeadlineAt = hand.done ? null : now + table.turn_timeout_sec;

  db.prepare(`
    INSERT INTO hands (
      id, table_id, hand_number, dealer_seat, small_blind, big_blind,
      phase, status, community_cards, deck_order, current_seat,
      turn_deadline_at, state_version, started_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in_progress', ?, ?, ?, ?, 0, ?, NULL)
  `).run(
    handId,
    tableId,
    handNumber,
    dealerSeatNum,
    table.small_blind,
    table.big_blind,
    hand.phase,
    JSON.stringify(hand.communityCards),
    JSON.stringify(hand.deck),
    hand.done ? null : Number(hand.bettingState.currentSeat),
    turnDeadlineAt,
    now
  );

  const seatToHpId = {};
  for (const p of seated) {
    const key = String(p.seat);
    const hpId = randomUUID();
    seatToHpId[key] = hpId;
    db.prepare(`
      INSERT INTO hand_players (
        id, hand_id, table_player_id, hole_cards, starting_stack, status, total_contributed, won_amount, hand_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL)
    `).run(
      hpId,
      handId,
      p.id,
      JSON.stringify(hand.holeCards[key]),
      p.stack,
      hand.playerStatuses[key],
      hand.totalContributions[key]
    );
  }

  // Record blind posts in bets table.
  let seq = 1;
  const sbContrib = hand.totalContributions[hand.sbSeat] ?? 0;
  if (sbContrib > 0) {
    db.prepare(`
      INSERT INTO bets (id, hand_id, hand_player_id, sequence, phase, action, amount, interaction_id, created_at)
      VALUES (?, ?, ?, ?, 'preflop', 'post_sb', ?, NULL, ?)
    `).run(randomUUID(), handId, seatToHpId[hand.sbSeat], seq++, sbContrib, now);
  }
  const bbContrib = hand.totalContributions[hand.bbSeat] ?? 0;
  if (bbContrib > 0) {
    db.prepare(`
      INSERT INTO bets (id, hand_id, hand_player_id, sequence, phase, action, amount, interaction_id, created_at)
      VALUES (?, ?, ?, ?, 'preflop', 'post_bb', ?, NULL, ?)
    `).run(randomUUID(), handId, seatToHpId[hand.bbSeat], seq++, bbContrib, now);
  }

  db.prepare('UPDATE tables SET intermission_ends_at = NULL WHERE id = ?').run(tableId);

  const runtime = {
    handId,
    handNumber,
    hand,
    seatToTp,
    seatToHpId,
    startingStacks: stacks,
    sequence: seq,
    recentActions: [],
  };
  activeHands.set(tableId, runtime);
  lastHandResults.delete(tableId);

  // If blinds put everyone all-in immediately, settle right away.
  if (hand.done) {
    _settleCompletedHandInTx(db, table, runtime, now);
  }

  return { ok: true, hand, handId, handNumber };
}

/**
 * Submit a player betting action (Fold, Check, Call, Bet, Raise, All-in).
 */
export function submitHandAction(
  db,
  { tableId, discordUserId, action, amount = 0, stateVersion, interactionId, now = nowUnix() }
) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
    if (!table || table.status !== 'playing') {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    const handRow = db
      .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
      .get(tableId);
    if (!handRow) {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    if (stateVersion !== undefined && stateVersion !== null && handRow.state_version !== stateVersion) {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    const runtime = activeHands.get(tableId);
    if (!runtime || runtime.handId !== handRow.id) {
      return { ok: false, error: 'This action is no longer valid.' };
    }

    const player = db
      .prepare(`
        SELECT tp.*, u.discord_user_id
        FROM table_players tp
        JOIN users u ON u.id = tp.user_id
        WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status = 'seated'
      `)
      .get(tableId, discordUserId);

    if (!player) {
      return { ok: false, error: "You're not seated at this table." };
    }

    const seatKey = String(player.seat);
    if (runtime.hand.bettingState.currentSeat !== seatKey) {
      return { ok: false, error: "It's not your turn." };
    }

    const prevPhase = runtime.hand.phase;
    const prevStack = runtime.hand.stacks[seatKey];
    const res = processAction(runtime.hand, seatKey, action, amount);
    if (!res.valid) {
      return { ok: false, error: res.error };
    }

    // Record bet row.
    const recordedAmount =
      action === ACTION.ALL_IN
        ? runtime.hand.contributions[seatKey] ?? prevStack
        : action === ACTION.CALL
          ? runtime.hand.contributions[seatKey] ?? 0
          : amount;

    db.prepare(`
      INSERT INTO bets (id, hand_id, hand_player_id, sequence, phase, action, amount, interaction_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      runtime.handId,
      runtime.seatToHpId[seatKey],
      runtime.sequence++,
      prevPhase,
      action,
      recordedAmount,
      interactionId ?? null,
      now
    );

    _pushRecentAction(runtime, seatKey, action, recordedAmount);

    if (runtime.hand.done) {
      _settleCompletedHandInTx(db, table, runtime, now);
      return { ok: true, settled: true };
    }

    const turnDeadlineAt = now + table.turn_timeout_sec;
    db.prepare(`
      UPDATE hands
      SET phase = ?, community_cards = ?, current_seat = ?, turn_deadline_at = ?, state_version = state_version + 1
      WHERE id = ?
    `).run(
      runtime.hand.phase,
      JSON.stringify(runtime.hand.communityCards),
      Number(runtime.hand.bettingState.currentSeat),
      turnDeadlineAt,
      runtime.handId
    );

    return { ok: true, settled: false };
  });
}

/**
 * Process a turn timeout: auto-Check if valid, else auto-Fold.
 */
export function processTurnTimeout(db, { tableId, expectedHandId, expectedStateVersion, now = nowUnix() }) {
  return runImmediate(db, () => {
    const handRow = db
      .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
      .get(tableId);
    if (!handRow || handRow.id !== expectedHandId || handRow.state_version !== expectedStateVersion) {
      return { ok: false, stale: true };
    }
    if (!handRow.turn_deadline_at || now < handRow.turn_deadline_at) {
      return { ok: false, notExpired: true };
    }

    const runtime = activeHands.get(tableId);
    if (!runtime || runtime.handId !== handRow.id) {
      return { ok: false, stale: true };
    }

    const allowed = getAllowedActions(runtime.hand.bettingState);
    const autoAction = allowed.canCheck ? ACTION.CHECK : ACTION.FOLD;
    const currentSeatKey = runtime.hand.bettingState.currentSeat;
    const tp = runtime.seatToTp[currentSeatKey];

    return {
      ok: true,
      discordUserId: tp.discord_user_id,
      action: autoAction,
      stateVersion: handRow.state_version,
    };
  });
}

function _pushRecentAction(runtime, seatKey, action, amount) {
  const tp = runtime.seatToTp[seatKey];
  const label = tp ? `<@${tp.discord_user_id}>` : `Seat ${seatKey}`;
  let text;
  switch (action) {
    case ACTION.CHECK:
      text = `${label}: Check`;
      break;
    case ACTION.FOLD:
      text = `${label}: Fold`;
      break;
    case ACTION.CALL:
      text = `${label}: Call ${formatNumber(amount)}`;
      break;
    case ACTION.BET:
      text = `${label}: Bet ${formatNumber(amount)}`;
      break;
    case ACTION.RAISE:
      text = `${label}: Raise to ${formatNumber(amount)}`;
      break;
    case ACTION.ALL_IN:
      text = `${label}: All-in ${formatNumber(amount)}`;
      break;
    default:
      text = `${label}: ${action}`;
  }
  runtime.recentActions.push(text);
  if (runtime.recentActions.length > MAX_RECENT_ACTIONS) {
    runtime.recentActions.shift();
  }
}

/**
 * Settle a completed hand inside an active BEGIN IMMEDIATE transaction.
 * Enforces chip conservation before committing.
 */
function _settleCompletedHandInTx(db, table, runtime, now) {
  const { hand, handId, seatToTp, seatToHpId, startingStacks } = runtime;

  const totalBefore = Object.values(startingStacks).reduce((s, v) => s + v, 0);
  const totalAfter = Object.values(hand.stacks).reduce((s, v) => s + v, 0);
  if (totalBefore !== totalAfter) {
    throw new Error(`Chip conservation failed: before=${totalBefore}, after=${totalAfter}`);
  }

  // Update stacks and hand_players.
  for (const seatKey of hand.seats) {
    const tp = seatToTp[seatKey];
    const hpId = seatToHpId[seatKey];
    const finalStack = hand.stacks[seatKey];
    const wonAmount = Math.max(0, (hand.result?.stackDeltas?.[seatKey] ?? 0));
    const evalInfo = hand.result?.evaluations?.[seatKey];

    db.prepare('UPDATE table_players SET stack = ? WHERE id = ?').run(finalStack, tp.id);
    db.prepare(`
      UPDATE hand_players
      SET status = ?, total_contributed = ?, won_amount = ?, hand_name = ?
      WHERE id = ?
    `).run(
      hand.playerStatuses[seatKey],
      hand.totalContributions[seatKey],
      wonAmount,
      evalInfo ? evalInfo.handName : null,
      hpId
    );
  }

  db.prepare(`
    UPDATE hands
    SET phase = ?, status = 'completed', community_cards = ?, current_seat = NULL,
        turn_deadline_at = NULL, state_version = state_version + 1, completed_at = ?
    WHERE id = ?
  `).run(hand.phase, JSON.stringify(hand.communityCards), now, handId);

  // Cash out any players who clicked Leave while active during this hand.
  const leavingPlayers = db
    .prepare("SELECT * FROM table_players WHERE table_id = ? AND status = 'leaving'")
    .all(table.id);
  for (const lp of leavingPlayers) {
    const freshTp = db.prepare('SELECT * FROM table_players WHERE id = ?').get(lp.id);
    cashOutPlayerInTx(db, {
      tablePlayer: freshTp,
      guildId: table.guild_id,
      keyPrefix: 'cashout',
      leftReason: 'leave',
      now,
    });
  }

  // Set rebuy deadline for seated players with 0 stack.
  const rebuyDeadline = now + REBUY_WINDOW_SEC;
  db.prepare(`
    UPDATE table_players
    SET rebuy_deadline_at = ?
    WHERE table_id = ? AND status = 'seated' AND stack = 0
  `).run(rebuyDeadline, table.id);

  // Save result summary for board rendering during intermission.
  lastHandResults.set(table.id, {
    handNumber: runtime.handNumber,
    communityCards: [...hand.communityCards],
    holeCards: { ...hand.holeCards },
    playerStatuses: { ...hand.playerStatuses },
    stacks: { ...hand.stacks },
    result: hand.result,
    seatToTp,
  });
  activeHands.delete(table.id);

  // Check if table can continue after intermission (need >= 2 players with chips or potential rebuys).
  const remainingSeated = db
    .prepare("SELECT * FROM table_players WHERE table_id = ? AND status = 'seated'")
    .all(table.id);
  const playersWithChips = remainingSeated.filter(p => p.stack > 0).length;
  const playersAtZero = remainingSeated.filter(p => p.stack === 0).length;

  if (playersWithChips + playersAtZero < 2) {
    closeAndCashOutTableInTx(db, {
      table,
      keyPrefix: 'cashout',
      leftReason: 'insufficient_players',
      now,
    });
    return;
  }

  const intermissionEndsAt = now + INTERMISSION_SEC;
  db.prepare('UPDATE tables SET intermission_ends_at = ? WHERE id = ?').run(
    intermissionEndsAt,
    table.id
  );
}

/**
 * Handle player Leave across all table states (waiting, intermission, in-hand).
 * Returns { ok, needsConfirmation?, dissolved?, closed?, cashedOutAmount?, foldedInHand?, error? }.
 */
export function leaveTable(
  db,
  { guildId, discordUserId, tableId, confirmed = false, now = nowUnix() }
) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
    if (!table || table.status === 'closed') {
      return { ok: false, error: 'This table is already closed.' };
    }

    const player = db
      .prepare(`
        SELECT tp.*, u.discord_user_id
        FROM table_players tp
        JOIN users u ON u.id = tp.user_id
        WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status = 'seated'
      `)
      .get(tableId, discordUserId);

    if (!player) {
      return { ok: false, error: "You're not seated at this table." };
    }

    // Waiting table.
    if (table.status === 'waiting') {
      if (table.creator_user_id === player.user_id) {
        closeAndCashOutTableInTx(db, {
          table,
          keyPrefix: 'dissolve',
          leftReason: 'host_left',
          now,
        });
        clearTableRuntime(tableId);
        return { ok: true, dissolved: true, cashedOutAmount: player.stack };
      }

      const res = leaveWaitingPlayerInTx(db, { tablePlayer: player, guildId, now });
      if (!res.ok) return res;
      return { ok: true, cashedOutAmount: res.amount };
    }

    // Playing table: check if a hand is currently in progress.
    const handRow = db
      .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
      .get(tableId);

    // Host leaving dissolves the table immediately (intermission or in-hand).
    const isHost = table.creator_user_id === player.user_id;
    if (isHost) {
      if (handRow) {
        // Finish current hand cleanly first if possible.
        const runtime = activeHands.get(tableId);
        const seatKey = String(player.seat);
        if (runtime && runtime.hand.playerStatuses[seatKey] !== 'all_in') {
          const foldRes = forceFoldSeat(runtime.hand, seatKey);
          if (foldRes.valid) {
            db.prepare(`
              INSERT INTO bets (id, hand_id, hand_player_id, sequence, phase, action, amount, interaction_id, created_at)
              VALUES (?, ?, ?, ?, ?, 'fold', 0, NULL, ?)
            `).run(randomUUID(), runtime.handId, runtime.seatToHpId[seatKey], runtime.sequence++, runtime.hand.phase, now);
            _pushRecentAction(runtime, seatKey, ACTION.FOLD, 0);
          }
          if (runtime.hand.done) {
            _settleCompletedHandInTx(db, table, runtime, now);
          }
        }
      }
      closeAndCashOutTableInTx(db, { table, keyPrefix: 'dissolve', leftReason: 'host_left', now });
      clearTableRuntime(tableId);
      return { ok: true, dissolved: true, cashedOutAmount: player.stack };
    }

    if (!handRow) {
      // Between hands (intermission): immediate cash-out.
      const res = cashOutPlayerInTx(db, {
        tablePlayer: player,
        guildId,
        keyPrefix: 'cashout',
        leftReason: 'leave',
        now,
      });
      if (!res.ok) return res;

      const remaining = db
        .prepare("SELECT COUNT(*) AS cnt FROM table_players WHERE table_id = ? AND status = 'seated'")
        .get(tableId).cnt;
      let closed = false;
      if (remaining < 2) {
        closeAndCashOutTableInTx(db, {
          table,
          keyPrefix: 'cashout',
          leftReason: 'insufficient_players',
          now,
        });
        closed = true;
      }

      return { ok: true, cashedOutAmount: res.amount, closed };
    }

    // Hand is in progress.
    const runtime = activeHands.get(tableId);
    const seatKey = String(player.seat);
    const handStatus = runtime?.hand?.playerStatuses?.[seatKey];

    if (handStatus === 'all_in') {
      return { ok: false, error: "You're all-in. You can leave after this hand." };
    }

    if (handStatus === 'folded') {
      // Already folded: immediate leave without confirmation.
      const res = cashOutPlayerInTx(db, {
        tablePlayer: player,
        guildId,
        keyPrefix: 'cashout',
        leftReason: 'leave',
        now,
      });
      if (!res.ok) return res;
      return { ok: true, cashedOutAmount: res.amount };
    }

    // Active in hand: require confirmation first.
    if (!confirmed) {
      return { ok: false, needsConfirmation: true };
    }

    // Confirmed: fold (handles both in-turn and out-of-turn via forceFoldSeat).
    if (runtime) {
      const foldRes = forceFoldSeat(runtime.hand, seatKey);
      if (!foldRes.valid) return { ok: false, error: foldRes.error };

      db.prepare(`
        INSERT INTO bets (id, hand_id, hand_player_id, sequence, phase, action, amount, interaction_id, created_at)
        VALUES (?, ?, ?, ?, ?, 'fold', 0, NULL, ?)
      `).run(randomUUID(), runtime.handId, runtime.seatToHpId[seatKey], runtime.sequence++, runtime.hand.phase, now);

      _pushRecentAction(runtime, seatKey, ACTION.FOLD, 0);
    }

    // Mark player as leaving (no longer counted as seated, cashed out at hand settlement).
    db.prepare(`
      UPDATE table_players
      SET status = 'leaving', left_reason = 'leave', rebuy_deadline_at = NULL
      WHERE id = ?
    `).run(player.id);

    if (runtime) {
      if (runtime.hand.done) {
        _settleCompletedHandInTx(db, table, runtime, now);
        return { ok: true, foldedInHand: true, settled: true };
      }

      db.prepare(`
        UPDATE hands
        SET phase = ?, community_cards = ?, current_seat = ?, state_version = state_version + 1
        WHERE id = ?
      `).run(
        runtime.hand.phase,
        JSON.stringify(runtime.hand.communityCards),
        Number(runtime.hand.bettingState.currentSeat),
        runtime.handId
      );
    }

    return { ok: true, foldedInHand: true, settled: false };
  });
}

/**
 * Check intermission / rebuy deadlines and start next hand if ready, or close table if < 2 players.
 */
export function forceAdvanceIntermission(db, tableId, now = nowUnix()) {
  // Clear the intermission timer so the next advanceIntermission call starts the hand immediately.
  db.prepare("UPDATE tables SET intermission_ends_at = ? WHERE id = ? AND status = 'playing'")
    .run(now, tableId);
  return advanceIntermission(db, tableId, now);
}

export function advanceIntermission(db, tableId, now = nowUnix()) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
    if (!table || table.status !== 'playing') return { ok: false };

    const inProgress = db
      .prepare("SELECT id FROM hands WHERE table_id = ? AND status = 'in_progress'")
      .get(tableId);
    if (inProgress) return { ok: false };

    // Expire any stack-0 players whose rebuy deadline has passed.
    db.prepare(`
      UPDATE table_players
      SET status = 'left', left_reason = 'rebuy_timeout', rebuy_deadline_at = NULL, left_at = ?
      WHERE table_id = ? AND status = 'seated' AND stack = 0 AND rebuy_deadline_at IS NOT NULL AND rebuy_deadline_at <= ?
    `).run(now, tableId, now);

    const seated = db
      .prepare("SELECT * FROM table_players WHERE table_id = ? AND status = 'seated'")
      .all(tableId);
    const withChips = seated.filter(p => p.stack > 0);
    const pendingRebuy = seated.filter(p => p.stack === 0);

    if (withChips.length + pendingRebuy.length < 2) {
      closeAndCashOutTableInTx(db, {
        table,
        keyPrefix: 'cashout',
        leftReason: 'insufficient_players',
        now,
      });
      clearTableRuntime(tableId);
      return { ok: true, closed: true };
    }

    const intermissionDone = !table.intermission_ends_at || now >= table.intermission_ends_at;
    if (intermissionDone && pendingRebuy.length === 0 && withChips.length >= 2) {
      const startRes = _startNextHandInTx(db, tableId, now);
      return { ok: true, startedNextHand: startRes.ok };
    }

    return { ok: true, waiting: true };
  });
}

/**
 * Expire a waiting table if waiting_expires_at has passed.
 */
export function expireWaitingTable(db, tableId, now = nowUnix()) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
    if (!table || table.status !== 'waiting') return { ok: false };
    if (now < table.waiting_expires_at) return { ok: false };

    closeAndCashOutTableInTx(db, {
      table,
      keyPrefix: 'cashout',
      leftReason: 'waiting_timeout',
      now,
    });
    clearTableRuntime(tableId);
    return { ok: true, closed: true };
  });
}

/**
 * Host kicks a non-host player from a waiting table and refunds their buy-in.
 */
export function kickPlayer(db, { guildId, hostDiscordId, targetDiscordId, tableId, now = nowUnix() }) {
  return runImmediate(db, () => {
    const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
    if (!table || table.status === 'closed') {
      return { ok: false, error: 'This table is closed.' };
    }
    if (table.status !== 'waiting') {
      return { ok: false, error: 'Players can only be kicked while the table is waiting.' };
    }

    const hostUser = db.prepare('SELECT id FROM users WHERE guild_id = ? AND discord_user_id = ?').get(guildId, hostDiscordId);
    if (!hostUser || table.creator_user_id !== hostUser.id) {
      return { ok: false, error: 'Only the host can kick players.' };
    }
    if (hostDiscordId === targetDiscordId) {
      return { ok: false, error: 'You cannot kick yourself. Use Leave instead.' };
    }

    const targetPlayer = db
      .prepare(`
        SELECT tp.*, u.discord_user_id
        FROM table_players tp
        JOIN users u ON u.id = tp.user_id
        WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status = 'seated'
      `)
      .get(tableId, targetDiscordId);

    if (!targetPlayer) {
      return { ok: false, error: 'That player is not seated at this table.' };
    }

    const res = leaveWaitingPlayerInTx(db, { tablePlayer: targetPlayer, guildId, now });
    if (!res.ok) return res;
    return { ok: true, targetDiscordId, refundedAmount: res.amount };
  });
}

/**
 * Get private View Cards info for a requesting player.
 */
export function getPrivateCardsView(db, tableId, discordUserId) {
  const handRow = db
    .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
    .get(tableId);
  if (!handRow) {
    return { ok: false, error: 'No hand is currently in progress.' };
  }

  const player = db
    .prepare(`
      SELECT tp.*, hp.hole_cards, hp.status AS hand_status
      FROM table_players tp
      JOIN users u ON u.id = tp.user_id
      JOIN hand_players hp ON hp.table_player_id = tp.id AND hp.hand_id = ?
      WHERE tp.table_id = ? AND u.discord_user_id = ? AND tp.status IN ('seated', 'leaving')
    `)
    .get(handRow.id, tableId, discordUserId);

  if (!player) {
    return { ok: false, error: "You're not in this hand." };
  }

  const holeCards = JSON.parse(player.hole_cards);
  const communityCards = JSON.parse(handRow.community_cards || '[]');
  const runtime = activeHands.get(tableId);
  const seatKey = String(player.seat);

  let handName = null;
  if (holeCards.length + communityCards.length >= 5) {
    handName = evaluateBest([...holeCards, ...communityCards]).handName;
  }

  const currentStack = runtime ? runtime.hand.stacks[seatKey] : player.stack;
  let amountToCall = 0;
  if (runtime && player.hand_status === 'active') {
    const contrib = runtime.hand.contributions[seatKey] ?? 0;
    amountToCall = Math.max(0, runtime.hand.bettingState.currentBet - contrib);
  }

  return {
    ok: true,
    holeCards,
    handName,
    stack: currentStack,
    amountToCall,
  };
}

/**
 * Load persisted state + active runtime for board rendering.
 */
export function getTableView(db, tableId) {
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
  if (!table) return null;

  const players = db
    .prepare(`
      SELECT tp.*, u.discord_user_id
      FROM table_players tp
      JOIN users u ON u.id = tp.user_id
      WHERE tp.table_id = ? AND tp.status = 'seated'
      ORDER BY tp.seat ASC
    `)
    .all(tableId);

  const creator = db.prepare('SELECT discord_user_id FROM users WHERE id = ?').get(table.creator_user_id);
  const handRow = db
    .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
    .get(tableId);

  const runtime = activeHands.get(tableId) ?? null;
  const lastResult = lastHandResults.get(tableId) ?? null;

  return {
    table,
    creatorDiscordId: creator?.discord_user_id ?? null,
    players,
    handRow,
    runtime,
    lastResult,
  };
}
