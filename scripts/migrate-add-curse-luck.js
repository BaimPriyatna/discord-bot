import { openDatabase } from '../src/shared/database.js';

const dbPath = process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || 'data/bot.db';

console.log(`[migrate] Opening database: ${dbPath}`);
const db = openDatabase(dbPath);

console.log('[migrate] Checking if luck column already exists...');
const userTableInfo = db.prepare("PRAGMA table_info(users)").all();
const hasLuck = userTableInfo.some(col => col.name === 'luck');
const hasIsCursed = userTableInfo.some(col => col.name === 'is_cursed');
const hasLastPrayDate = userTableInfo.some(col => col.name === 'last_pray_date');

if (hasLuck && hasIsCursed && hasLastPrayDate) {
  console.log('[migrate] ✓ All curse & luck columns already exist. No migration needed.');
  process.exit(0);
}

console.log('[migrate] Adding curse & luck columns to users table...');

try {
  if (!hasLuck) {
    console.log('[migrate] Adding luck column...');
    db.exec(`
      ALTER TABLE users ADD COLUMN luck INTEGER NOT NULL DEFAULT 0 CHECK(luck BETWEEN -3 AND 3);
    `);
    console.log('[migrate] ✓ Added luck column');
  }

  if (!hasIsCursed) {
    console.log('[migrate] Adding is_cursed column...');
    db.exec(`
      ALTER TABLE users ADD COLUMN is_cursed INTEGER NOT NULL DEFAULT 0;
    `);
    console.log('[migrate] ✓ Added is_cursed column');
  }

  if (!hasLastPrayDate) {
    console.log('[migrate] Adding last_pray_date column...');
    db.exec(`
      ALTER TABLE users ADD COLUMN last_pray_date INTEGER;
    `);
    console.log('[migrate] ✓ Added last_pray_date column');
  }

  console.log('[migrate] ✓ Migration completed successfully!');
  console.log('[migrate] All users now have luck=0, is_cursed=0, last_pray_date=NULL by default');
} catch (err) {
  console.error('[migrate] ✗ Migration failed:', err);
  process.exit(1);
}

db.close();
