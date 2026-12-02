import { randomInt } from 'node:crypto';
import { runImmediate, nowUnix } from '../../shared/database.js';

const WIB_OFFSET_SEC = 7 * 60 * 60;
const DAY_SEC = 24 * 60 * 60;

// WIB is UTC+7 all year (no DST), so day boundaries are plain integer math
function wibDayIndex(unixSec) {
  return Math.floor((unixSec + WIB_OFFSET_SEC) / DAY_SEC);
}

/**
 * Pure check: has this last_pray_date timestamp already been used today (WIB)?
 * Accepts null/undefined as "never prayed".
 * @param {number|null} lastPrayDate - Unix timestamp
 * @param {number} [now]
 * @returns {boolean}
 */
export function canPrayToday(lastPrayDate, now = nowUnix()) {
  if (!lastPrayDate) return true;
  return wibDayIndex(lastPrayDate) !== wibDayIndex(now);
}

/**
 * Ensure global player record exists
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} now
 */
function ensureGlobalPlayer(db, discordUserId, now = nowUnix()) {
  const existing = db.prepare('SELECT discord_user_id FROM global_players WHERE discord_user_id = ?').get(discordUserId);
  if (!existing) {
    db.prepare(`
      INSERT INTO global_players (discord_user_id, luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta, created_at)
      VALUES (?, 0, 0, NULL, NULL, NULL, ?)
    `).run(discordUserId, now);
  }
}

/**
 * Get global player data (luck, curse, cooldowns)
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @returns {object|null}
 */
export function getGlobalPlayerData(db, discordUserId) {
  ensureGlobalPlayer(db, discordUserId);
  return db.prepare(`
    SELECT discord_user_id, luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta, created_at
    FROM global_players
    WHERE discord_user_id = ?
  `).get(discordUserId);
}

/**
 * Get user data for a specific guild (balance + global status)
 * @param {import('better-sqlite3').Database} db
 * @param {string} guildId
 * @param {string} discordUserId
 * @returns {object|null}
 */
export function getUserData(db, guildId, discordUserId) {
  ensureGlobalPlayer(db, discordUserId);
  
  return db.prepare(`
    SELECT 
      u.id, 
      u.discord_user_id, 
      u.balance,
      gp.luck,
      gp.is_cursed,
      gp.last_daily_claim_at,
      gp.last_pray_date,
      gp.last_pray_delta
    FROM users u
    JOIN global_players gp ON gp.discord_user_id = u.discord_user_id
    WHERE u.guild_id = ? AND u.discord_user_id = ?
  `).get(guildId, discordUserId);
}

/**
 * Apply curse globally (all servers)
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 */
export function applyCurse(db, discordUserId) {
  runImmediate(db, () => {
    ensureGlobalPlayer(db, discordUserId);
    db.prepare('UPDATE global_players SET is_cursed = 1, luck = -3 WHERE discord_user_id = ?').run(discordUserId);
  });
}

/**
 * Remove curse globally (all servers)
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 */
export function removeCurse(db, discordUserId) {
  runImmediate(db, () => {
    ensureGlobalPlayer(db, discordUserId);
    db.prepare('UPDATE global_players SET is_cursed = 0 WHERE discord_user_id = ?').run(discordUserId);
  });
}

/**
 * Check if user is cursed (global)
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @returns {boolean}
 */
export function isCursed(db, discordUserId) {
  ensureGlobalPlayer(db, discordUserId);
  const player = db.prepare('SELECT is_cursed FROM global_players WHERE discord_user_id = ?').get(discordUserId);
  return Boolean(player?.is_cursed);
}

/** @returns {number} Integer in [-3, 3], uniformly distributed. */
export function rollLuck() {
  return randomInt(-3, 4);
}

export const LUCK_BOUND = 3;
export const CHANGE_LUCK_MIN = -99;
export const CHANGE_LUCK_MAX = 99;

/**
 * True while a /change-luck override is active: luck sits outside the natural -3..3
 * pool, so the daily reset will wipe it and /pray cannot touch it.
 * @param {number} luck
 * @returns {boolean}
 */
export function hasLuckOverride(luck) {
  return typeof luck === 'number' && (luck > LUCK_BOUND || luck < -LUCK_BOUND);
}

/**
 * Check if a user can pray today, querying global_players.
 * Thin wrapper used by handler and scheduler.
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} [now]
 * @returns {boolean}
 */
export function canPrayTodayForUser(db, discordUserId, now = nowUnix()) {
  ensureGlobalPlayer(db, discordUserId);
  const player = db.prepare('SELECT last_pray_date FROM global_players WHERE discord_user_id = ?').get(discordUserId);
  return canPrayToday(player?.last_pray_date ?? null, now);
}

/**
 * Update user's luck through prayer - global effect
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} newLuck
 * @returns {{ok: boolean, actualLuck: number, previousLuck: number}}
 */
export function updateLuckViaPray(db, discordUserId, newLuck) {
  const now = nowUnix();

  return runImmediate(db, () => {
    ensureGlobalPlayer(db, discordUserId);
    
    const player = db.prepare('SELECT luck, is_cursed FROM global_players WHERE discord_user_id = ?').get(discordUserId);

    if (!player) return { ok: false, actualLuck: -3, previousLuck: 0 };

    const previousLuck = player.luck;

    // If cursed, don't change luck but record pray attempt
    if (player.is_cursed) {
      db.prepare('UPDATE global_players SET last_pray_date = ? WHERE discord_user_id = ?').run(now, discordUserId);
      return { ok: true, actualLuck: -3, previousLuck };
    }

    // Under a /change-luck override prayer has no effect at all: luck stays as the owner
    // set it, and the daily pray is not consumed.
    if (hasLuckOverride(previousLuck)) {
      return { ok: true, actualLuck: previousLuck, previousLuck, sealed: true };
    }

    const clampedLuck = Math.max(-3, Math.min(3, newLuck));
    const delta = clampedLuck - previousLuck;

    db.prepare('UPDATE global_players SET luck = ?, last_pray_date = ?, last_pray_delta = ? WHERE discord_user_id = ?')
      .run(clampedLuck, now, delta === 0 ? null : delta, discordUserId);

    return { ok: true, actualLuck: clampedLuck, previousLuck };
  });
}

/**
 * Owner-only /change-luck: set a user's luck anywhere in [-99, 99], beyond the natural
 * -3..3 pool. The daily reset rewrites every luck back into the pool, so the override
 * always expires at the next midnight WIB.
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} newLuck
 * @returns {{ok: boolean, previousLuck: number, luck: number}}
 */
export function setLuckOverride(db, discordUserId, newLuck) {
  const clamped = Math.max(CHANGE_LUCK_MIN, Math.min(CHANGE_LUCK_MAX, Math.round(newLuck)));

  return runImmediate(db, () => {
    ensureGlobalPlayer(db, discordUserId);
    const previousLuck = db.prepare('SELECT luck FROM global_players WHERE discord_user_id = ?').get(discordUserId).luck;
    db.prepare('UPDATE global_players SET luck = ? WHERE discord_user_id = ?').run(clamped, discordUserId);
    return { ok: true, previousLuck, luck: clamped };
  });
}

/**
 * Randomize luck for all non-cursed users (daily reset) - global
 * @param {import('better-sqlite3').Database} db
 */
export function randomizeLuckForAllUsers(db) {
  runImmediate(db, () => {
    const players = db.prepare('SELECT discord_user_id, is_cursed FROM global_players').all();
    const setLuck = db.prepare('UPDATE global_players SET luck = ? WHERE discord_user_id = ?');

    for (const player of players) {
      setLuck.run(player.is_cursed ? -3 : rollLuck(), player.discord_user_id);
    }
  });
}

/**
 * Check if user can claim daily reward today (WIB calendar day) - global check
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} [now]
 * @returns {boolean}
 */
export function canClaimDailyToday(db, discordUserId, now = nowUnix()) {
  ensureGlobalPlayer(db, discordUserId);
  const player = db.prepare('SELECT last_daily_claim_at FROM global_players WHERE discord_user_id = ?').get(discordUserId);
  
  if (!player || !player.last_daily_claim_at) return true;
  
  return wibDayIndex(player.last_daily_claim_at) !== wibDayIndex(now);
}

/**
 * Update last daily claim timestamp - global
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @param {number} [now]
 */
export function updateDailyClaim(db, discordUserId, now = nowUnix()) {
  runImmediate(db, () => {
    ensureGlobalPlayer(db, discordUserId);
    db.prepare('UPDATE global_players SET last_daily_claim_at = ? WHERE discord_user_id = ?').run(now, discordUserId);
  });
}

/**
 * Get luck classification text
 * @param {number} luck
 * @returns {string}
 */
export function getLuckClassification(luck) {
  if (luck > LUCK_BOUND) return 'Fate Rewritten';
  if (luck < -LUCK_BOUND) return 'Fate Damned';
  switch (luck) {
    case 3: return 'Extremely Lucky';
    case 2: return 'Very Lucky';
    case 1: return 'Lucky';
    case 0: return 'Neutral';
    case -1: return 'Unlucky';
    case -2: return 'Very Unlucky';
    case -3: return 'Extremely Unlucky';
    default: return 'Unknown';
  }
}

/**
 * Next midnight WIB (00:00 UTC+7) as a Unix timestamp
 * @param {number} [now]
 * @returns {number}
 */
export function getNextMidnightWIB(now = nowUnix()) {
  return (wibDayIndex(now) + 1) * DAY_SEC - WIB_OFFSET_SEC;
}

/**
 * Time until next midnight WIB, formatted like "5h 12m"
 * @param {number} [now]
 * @returns {string}
 */
export function getTimeUntilMidnightWIB(now = nowUnix()) {
  const diff = getNextMidnightWIB(now) - now;

  const hours = Math.floor(diff / 3600);
  const minutes = Math.floor((diff % 3600) / 60);

  return `${hours}h ${minutes}m`;
}
