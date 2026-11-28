import { runImmediate, nowUnix } from '../../shared/database.js';

/**
 * Apply curse to a user: set is_cursed to 1 and lock luck at -3
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId - Internal user ID
 */
export function applyCurse(db, userId) {
  runImmediate(db, () => {
    db.prepare('UPDATE users SET is_cursed = 1, luck = -3 WHERE id = ?').run(userId);
  });
}

/**
 * Remove curse from a user: set is_cursed to 0, but do NOT change luck
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId - Internal user ID
 */
export function removeCurse(db, userId) {
  runImmediate(db, () => {
    db.prepare('UPDATE users SET is_cursed = 0 WHERE id = ?').run(userId);
  });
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
    SELECT id, discord_user_id, balance, luck, is_cursed, last_pray_date, last_daily_claim_at
    FROM users
    WHERE guild_id = ? AND discord_user_id = ?
  `).get(guildId, discordUserId);
}

/**
 * Check if user can pray today (WIB timezone)
 * @param {number|null} lastPrayDate - Unix timestamp
 * @returns {boolean}
 */
export function canPrayToday(lastPrayDate) {
  if (!lastPrayDate) return true;
  
  const now = new Date();
  const lastPray = new Date(lastPrayDate * 1000);
  
  // Convert to WIB (UTC+7)
  const nowWIB = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
  const lastPrayWIB = new Date(lastPray.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
  
  // Check if same WIB calendar day
  return nowWIB.toDateString() !== lastPrayWIB.toDateString();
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
    
    // Clamp luck between -3 and 3
    const clampedLuck = Math.max(-3, Math.min(3, newLuck));
    
    db.prepare('UPDATE users SET luck = ?, last_pray_date = ? WHERE id = ?')
      .run(clampedLuck, now, userId);
    
    return clampedLuck;
  });
}

/**
 * Randomize luck for all non-cursed users (daily reset)
 * @param {import('better-sqlite3').Database} db
 */
export function randomizeLuckForAllUsers(db) {
  runImmediate(db, () => {
    const users = db.prepare('SELECT id, is_cursed FROM users').all();
    
    for (const user of users) {
      if (user.is_cursed) {
        // Cursed users stay at -3
        db.prepare('UPDATE users SET luck = -3 WHERE id = ?').run(user.id);
      } else {
        // Random luck from -3 to 3
        const randomLuck = Math.floor(Math.random() * 7) - 3;
        db.prepare('UPDATE users SET luck = ? WHERE id = ?').run(randomLuck, user.id);
      }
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
 * Get next midnight WIB timestamp
 * @returns {number} - Unix timestamp
 */
export function getNextMidnightWIB() {
  const now = new Date();
  const nowWIB = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
  
  const nextMidnight = new Date(nowWIB);
  nextMidnight.setHours(24, 0, 0, 0);
  
  return Math.floor(nextMidnight.getTime() / 1000);
}

/**
 * Calculate time until next midnight WIB
 * @returns {string} - Formatted time string
 */
export function getTimeUntilMidnightWIB() {
  const now = Date.now();
  const nextMidnight = getNextMidnightWIB() * 1000;
  const diff = nextMidnight - now;
  
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  
  return `${hours}h ${minutes}m`;
}

/**
 * Apply luck modifier to RNG
 * Luck affects probability by approximately 5% per point
 * @param {number} luck - Luck value (-3 to 3)
 * @param {number} baseChance - Base probability (0 to 1)
 * @returns {number} - Modified probability (0 to 1)
 */
export function applyLuckModifier(luck, baseChance) {
  // Each point of luck adds/subtracts ~5% (0.05)
  const modifier = luck * 0.05;
  const modifiedChance = baseChance + modifier;
  
  // Clamp between 0.05 and 0.95 to avoid guarantees
  return Math.max(0.05, Math.min(0.95, modifiedChance));
}
