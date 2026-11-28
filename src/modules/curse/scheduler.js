import { randomizeLuckForAllUsers, getNextMidnightWIB } from './database.js';

let dailyResetTimeout = null;

/**
 * Schedule daily luck reset at midnight WIB
 * @param {import('better-sqlite3').Database} db
 */
export function scheduleDailyLuckReset(db) {
  // Clear existing timeout if any
  if (dailyResetTimeout) {
    clearTimeout(dailyResetTimeout);
    dailyResetTimeout = null;
  }
  
  const now = Date.now();
  const nextMidnight = getNextMidnightWIB() * 1000;
  const delay = nextMidnight - now;
  
  console.log(`[curse] Scheduling daily luck reset in ${Math.floor(delay / 1000 / 60)} minutes`);
  
  dailyResetTimeout = setTimeout(() => {
    console.log('[curse] Running daily luck reset at midnight WIB');
    
    try {
      randomizeLuckForAllUsers(db);
      console.log('[curse] Daily luck reset completed successfully');
    } catch (err) {
      console.error('[curse] Error during daily luck reset:', err);
    }
    
    // Schedule next reset
    scheduleDailyLuckReset(db);
  }, delay);
}

/**
 * Stop the daily reset scheduler
 */
export function stopDailyLuckReset() {
  if (dailyResetTimeout) {
    clearTimeout(dailyResetTimeout);
    dailyResetTimeout = null;
    console.log('[curse] Daily luck reset scheduler stopped');
  }
}
