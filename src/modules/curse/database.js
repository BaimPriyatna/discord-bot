import { randomInt } from 'node:crypto';
import { runImmediate, nowUnix } from '../../shared/database.js';

const WIB_OFFSET_SEC = 7 * 60 * 60;
const DAY_SEC = 24 * 60 * 60;

/**
 * Curse a Discord user in every guild: record it globally, lock luck at -3 on
 * all existing accounts. New accounts inherit the curse in ensureUserAccountInTx.
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 */
export function applyCurse(db, discordUserId) {
  runImmediate(db, () => {
    db.prepare('INSERT OR IGNORE INTO global_curses (discord_user_id, cursed_at) VALUES (?, ?)')
      .run(discordUserId, nowUnix());
    db.prepare('UPDATE users SET is_cursed = 1, luck = -3 WHERE discord_user_id = ?').run(discordUserId);
  });
}

/**
 * Lift the curse everywhere. Luck is NOT changed; it stays -3 until the next
 * daily reset or a successful /pray.
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 */
export function removeCurse(db, discordUserId) {
  runImmediate(db, () => {
    db.prepare('DELETE FROM global_curses WHERE discord_user_id = ?').run(discordUserId);
    db.prepare('UPDATE users SET is_cursed = 0 WHERE discord_user_id = ?').run(discordUserId);
  });
}

/**
 * Works for users who have no account in any guild yet.
 * @param {import('better-sqlite3').Database} db
 * @param {string} discordUserId
 * @returns {boolean}
 */
export function isCursed(db, discordUserId) {
  return Boolean(db.prepare('SELECT 1 FROM global_curses WHERE discord_user_id = ?').get(discordUserId));
}

/**
 * Get user data including luck and curse status
 * @param {import('better-sqlite3').Database} db
 * @param {string} guildId
 * @param {string} discordUserId
 * @returns {object|null}
 */
export function getUserData(db, guildId, discordUserId) {
  return db.prepare(`
    SELECT id, discord_user_id, balance, luck, is_cursed, last_pray_date, last_pray_delta, last_daily_claim_at
    FROM users
    WHERE guild_id = ? AND discord_user_id = ?
  `).get(guildId, discordUserId);
}

/** @returns {number} Integer in [-3, 3], uniformly distributed. */
export function rollLuck() {
  return randomInt(-3, 4);
}

// WIB is UTC+7 all year (no DST), so day boundaries are plain integer math and
// do not depend on the server's timezone.
function wibDayIndex(unixSec) {
  return Math.floor((unixSec + WIB_OFFSET_SEC) / DAY_SEC);
}

/**
 * Check if user can pray today (WIB calendar day)
 * @param {number|null} lastPrayDate - Unix timestamp
 * @param {number} [now] - Unix timestamp
 * @returns {boolean}
 */
export function canPrayToday(lastPrayDate, now = nowUnix()) {
  if (!lastPrayDate) return true;
  return wibDayIndex(lastPrayDate) !== wibDayIndex(now);
}

/**
 * Update user's luck through prayer
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId - Internal user ID
 * @param {number} newLuck - New luck value (-3 to 3)
 * @returns {number} - The actual luck that was set
 */
export function updateLuckViaPray(db, userId, newLuck) {
  const now = nowUnix();

  return runImmediate(db, () => {
    const user = db.prepare('SELECT is_cursed, luck FROM users WHERE id = ?').get(userId);

    if (!user) return -3;

    // If cursed, always force luck to -3
    if (user.is_cursed) {
      db.prepare('UPDATE users SET last_pray_date = ? WHERE id = ?').run(now, userId);
      return -3;
    }

    const clampedLuck = Math.max(-3, Math.min(3, newLuck));
    const delta = clampedLuck - user.luck;

    db.prepare('UPDATE users SET luck = ?, last_pray_date = ?, last_pray_delta = ? WHERE id = ?')
      .run(clampedLuck, now, delta === 0 ? null : delta, userId);

    return clampedLuck;
  });
}

/**
 * Randomize luck for all non-cursed users (daily reset); cursed users stay at -3
 * @param {import('better-sqlite3').Database} db
 */
export function randomizeLuckForAllUsers(db) {
  runImmediate(db, () => {
    const users = db.prepare('SELECT id, is_cursed FROM users').all();
    const setLuck = db.prepare('UPDATE users SET luck = ? WHERE id = ?');

    for (const user of users) {
      setLuck.run(user.is_cursed ? -3 : rollLuck(), user.id);
    }
  });
}

/**
 * Get luck classification text
 * @param {number} luck
 * @returns {string}
 */
export function getLuckClassification(luck) {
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
 * @param {number} [now] - Unix timestamp
 * @returns {number}
 */
export function getNextMidnightWIB(now = nowUnix()) {
  return (wibDayIndex(now) + 1) * DAY_SEC - WIB_OFFSET_SEC;
}

/**
 * Time until next midnight WIB, formatted like "5h 12m"
 * @param {number} [now] - Unix timestamp
 * @returns {string}
 */
export function getTimeUntilMidnightWIB(now = nowUnix()) {
  const diff = getNextMidnightWIB(now) - now;

  const hours = Math.floor(diff / 3600);
  const minutes = Math.floor((diff % 3600) / 60);

  return `${hours}h ${minutes}m`;
}
