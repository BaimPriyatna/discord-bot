import { openDatabase } from '../src/shared/database.js';

const dbPath = process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || 'data/bot.db';

console.log(`[migrate] Opening database: ${dbPath}`);
// openDatabase also creates the global_curses table when it is missing.
const db = openDatabase(dbPath);

try {
  const userTableInfo = db.prepare('PRAGMA table_info(users)').all();
  const hasColumn = name => userTableInfo.some(col => col.name === name);

  if (!hasColumn('luck')) {
    db.exec('ALTER TABLE users ADD COLUMN luck INTEGER NOT NULL DEFAULT 0 CHECK(luck BETWEEN -3 AND 3);');
    console.log('[migrate] ✓ Added luck column');
  }

  if (!hasColumn('is_cursed')) {
    db.exec('ALTER TABLE users ADD COLUMN is_cursed INTEGER NOT NULL DEFAULT 0;');
    console.log('[migrate] ✓ Added is_cursed column');
  }

  if (!hasColumn('last_pray_date')) {
    db.exec('ALTER TABLE users ADD COLUMN last_pray_date INTEGER;');
    console.log('[migrate] ✓ Added last_pray_date column');
  }

  if (!hasColumn('last_pray_delta')) {
    db.exec('ALTER TABLE users ADD COLUMN last_pray_delta INTEGER;');
    console.log('[migrate] ✓ Added last_pray_delta column');
  }

  // Curses used to be per guild: promote every existing one to a global curse.
  const now = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    db.prepare(`
      INSERT OR IGNORE INTO global_curses (discord_user_id, cursed_at)
      SELECT DISTINCT discord_user_id, ? FROM users WHERE is_cursed = 1
    `).run(now);
    db.prepare(`
      UPDATE users SET is_cursed = 1, luck = -3
      WHERE discord_user_id IN (SELECT discord_user_id FROM global_curses)
    `).run();
  }).immediate();

  const globalCount = db.prepare('SELECT COUNT(*) AS n FROM global_curses').get().n;
  console.log(`[migrate] ✓ Migration completed. Global curses: ${globalCount}`);
} catch (err) {
  console.error('[migrate] ✗ Migration failed:', err);
  process.exit(1);
}
