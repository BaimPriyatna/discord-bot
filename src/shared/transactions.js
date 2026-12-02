import { randomUUID } from 'crypto';
import { runImmediate, nowUnix } from './database.js';

export const DEFAULT_STARTING_CHIPS = 1000;
export const DEFAULT_DAILY_REWARD = 200;
export const DAILY_COOLDOWN_SEC = 86400;

export const TX_TYPE = {
  STARTING_GRANT: 'starting_grant',
  DAILY_CLAIM: 'daily_claim',
  BUY_IN: 'buy_in',
  REBUY: 'rebuy',
  TOP_UP: 'top_up',
  CASH_OUT: 'cash_out',
  RECOVERY_REFUND: 'recovery_refund',
  BUCKSHOT_BET: 'buckshot_bet',
  BUCKSHOT_WIN: 'buckshot_win',
  BUCKSHOT_REFUND: 'buckshot_refund',
  AUCTION_BID_HOLD: 'auction_bid_hold',
  AUCTION_REFUND: 'auction_refund',
  STASH_SELL: 'stash_sell',
  TRANSFER_OUT: 'transfer_out',
  TRANSFER_IN: 'transfer_in',
  OWNER_GRANT: 'owner_grant',
};

/**
 * Ensure guild row exists with default economy config.
 */
export function ensureGuild(db, guildId, now = nowUnix()) {
  db.prepare(`
    INSERT OR IGNORE INTO guilds (guild_id, starting_chips, daily_reward, created_at)
    VALUES (?, ?, ?, ?)
  `).run(guildId, DEFAULT_STARTING_CHIPS, DEFAULT_DAILY_REWARD, now);

  return db.prepare('SELECT * FROM guilds WHERE guild_id = ?').get(guildId);
}

/**
 * Ensure global_players record exists for a Discord user.
 * Must be called inside an active transaction.
 */
function ensureGlobalPlayerInTx(db, discordUserId, now = nowUnix()) {
  db.prepare(`
    INSERT OR IGNORE INTO global_players (discord_user_id, luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta, created_at)
    VALUES (?, 0, 0, NULL, NULL, NULL, ?)
  `).run(discordUserId, now);

  return db.prepare('SELECT * FROM global_players WHERE discord_user_id = ?').get(discordUserId);
}

/**
 * Ensure user account exists for (guildId, discordUserId).
 * Grants starting_chips atomically on first creation.
 * Must be called inside an active transaction or will open its own.
 */
export function ensureUserAccountInTx(db, guildId, discordUserId, now = nowUnix()) {
  const existing = db
    .prepare('SELECT * FROM users WHERE guild_id = ? AND discord_user_id = ?')
    .get(guildId, discordUserId);
  if (existing) return existing;

  const guild = ensureGuild(db, guildId, now);
  const userId = randomUUID();
  const startingChips = guild.starting_chips;

  // Ensure global player record exists (inherits curse if already cursed)
  ensureGlobalPlayerInTx(db, discordUserId, now);

  db.prepare(`
    INSERT INTO users (id, guild_id, discord_user_id, balance, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, guildId, discordUserId, startingChips, now);

  db.prepare(`
    INSERT INTO chip_transactions (
      id, guild_id, user_id, type, account_delta, balance_after, table_id, idempotency_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    randomUUID(),
    guildId,
    userId,
    TX_TYPE.STARTING_GRANT,
    startingChips,
    startingChips,
    `starting_grant:${userId}`,
    now
  );

  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

export function getOrCreateUser(db, guildId, discordUserId, now = nowUnix()) {
  return runImmediate(db, () => ensureUserAccountInTx(db, guildId, discordUserId, now));
}

/**
 * Apply a balance change and append a ledger entry inside the current transaction.
 * Rejects duplicate idempotency keys and insufficient balance.
 */
export function applyAccountDeltaInTx(
  db,
  { guildId, userId, type, delta, tableId = null, idempotencyKey, now = nowUnix() }
) {
  const dup = db
    .prepare('SELECT id FROM chip_transactions WHERE idempotency_key = ?')
    .get(idempotencyKey);
  if (dup) {
    return { ok: false, duplicate: true, error: 'This action has already been processed.' };
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ? AND guild_id = ?').get(userId, guildId);
  if (!user) {
    return { ok: false, error: 'Account not found.' };
  }

  const newBalance = user.balance + delta;
  if (newBalance < 0) {
    return { ok: false, error: 'Not enough balance.' };
  }

  const info = db
    .prepare('UPDATE users SET balance = ? WHERE id = ? AND balance + ? >= 0')
    .run(newBalance, userId, delta);

  if (info.changes === 0) {
    return { ok: false, error: 'Not enough balance.' };
  }

  db.prepare(`
    INSERT INTO chip_transactions (
      id, guild_id, user_id, type, account_delta, balance_after, table_id, idempotency_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(randomUUID(), guildId, userId, type, delta, newBalance, tableId, idempotencyKey, now);

  return { ok: true, balanceAfter: newBalance };
}

/**
 * Claim daily reward. Cooldown is tracked globally in global_players, so it
 * applies across every guild the user is in.
 */
export function claimDaily(db, guildId, discordUserId, interactionId, now = nowUnix()) {
  return runImmediate(db, () => {
    const dup = db
      .prepare('SELECT id FROM chip_transactions WHERE idempotency_key = ?')
      .get(interactionId);
    if (dup) {
      return { ok: false, duplicate: true, error: 'This claim has already been processed.' };
    }

    const user = ensureUserAccountInTx(db, guildId, discordUserId, now);
    const guild = db.prepare('SELECT * FROM guilds WHERE guild_id = ?').get(guildId);
    const reward = guild.daily_reward;

    // Cooldown lives in global_players — same across all servers.
    const globalPlayer = db
      .prepare('SELECT last_daily_claim_at FROM global_players WHERE discord_user_id = ?')
      .get(discordUserId);

    const lastClaim = globalPlayer?.last_daily_claim_at ?? null;

    if (lastClaim !== null && now - lastClaim < DAILY_COOLDOWN_SEC) {
      return {
        ok: false,
        reason: 'cooldown',
        nextClaimAt: lastClaim + DAILY_COOLDOWN_SEC,
      };
    }

    // Credit the balance.
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(reward, user.id);

    // Record cooldown globally.
    db.prepare('UPDATE global_players SET last_daily_claim_at = ? WHERE discord_user_id = ?').run(now, discordUserId);

    const updated = db.prepare('SELECT balance FROM users WHERE id = ?').get(user.id);

    db.prepare(`
      INSERT INTO chip_transactions (
        id, guild_id, user_id, type, account_delta, balance_after, table_id, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      randomUUID(),
      guildId,
      user.id,
      TX_TYPE.DAILY_CLAIM,
      reward,
      updated.balance,
      interactionId,
      now
    );

    return { ok: true, reward, balanceAfter: updated.balance };
  });
}

/**
 * Transfer chips to another user atomically.
 * - Regular members: deducts `amount` from sender and credits `amount` to recipient.
 * - Bot owner (`isOwner: true`): credits `amount` to recipient without deducting from sender.
 */
export function transferChips(
  db,
  { guildId, fromDiscordId, toDiscordId, amount, isOwner = false, interactionId, now = nowUnix() }
) {
  if (!Number.isInteger(amount) || amount <= 0) {
    return { ok: false, error: 'Amount must be a positive integer.' };
  }
  if (!isOwner && fromDiscordId === toDiscordId) {
    return { ok: false, error: 'You cannot transfer chips to yourself.' };
  }

  return runImmediate(db, () => {
    const recipient = ensureUserAccountInTx(db, guildId, toDiscordId, now);

    if (isOwner) {
      const credit = applyAccountDeltaInTx(db, {
        guildId,
        userId: recipient.id,
        type: TX_TYPE.OWNER_GRANT,
        delta: amount,
        idempotencyKey: `owner_grant:${interactionId}`,
        now,
      });
      if (!credit.ok) return credit;
      return { ok: true, isOwner: true, amount, recipientBalanceAfter: credit.balanceAfter };
    }

    const sender = ensureUserAccountInTx(db, guildId, fromDiscordId, now);
    const debit = applyAccountDeltaInTx(db, {
      guildId,
      userId: sender.id,
      type: TX_TYPE.TRANSFER_OUT,
      delta: -amount,
      idempotencyKey: `transfer_out:${interactionId}`,
      now,
    });
    if (!debit.ok) return debit;

    const credit = applyAccountDeltaInTx(db, {
      guildId,
      userId: recipient.id,
      type: TX_TYPE.TRANSFER_IN,
      delta: amount,
      idempotencyKey: `transfer_in:${interactionId}`,
      now,
    });
    if (!credit.ok) {
      throw new Error(credit.error || 'Transfer credit failed.');
    }

    return {
      ok: true,
      isOwner: false,
      amount,
      senderBalanceAfter: debit.balanceAfter,
      recipientBalanceAfter: credit.balanceAfter,
    };
  });
}

/**
 * Verify ledger invariant for a user: users.balance === SUM(chip_transactions.account_delta).
 */
export function verifyUserLedgerInvariant(db, userId) {
  const user = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
  const sumRow = db
    .prepare('SELECT COALESCE(SUM(account_delta), 0) AS total FROM chip_transactions WHERE user_id = ?')
    .get(userId);
  return user && user.balance === sumRow.total;
}
