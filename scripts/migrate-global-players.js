/**
 * Migration: global_players
 *
 * Moves luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta
 * out of the per-guild `users` table into the new `global_players` table so
 * these values are shared across every server.
 *
 * Safe to run multiple times — skips users already in global_players.
 */

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || 'data/bot.db';

console.log(`[migrate] Opening database: ${dbPath}`);

if (!fs.existsSync(dbPath)) {
  console.error(`[migrate] ✗ Database not found at ${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── 1. Ensure global_players table exists ────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS global_players (
    discord_user_id TEXT PRIMARY KEY,
    luck INTEGER NOT NULL DEFAULT 0 CHECK(luck BETWEEN -3 AND 3),
    is_cursed INTEGER NOT NULL DEFAULT 0,
    last_daily_claim_at INTEGER,
    last_pray_date INTEGER,
    last_pray_delta INTEGER,
    created_at INTEGER NOT NULL
  );
`);

console.log('[migrate] ✓ global_players table ready');

// ── 2. Detect which columns exist on `users` ─────────────────────────────────

const userCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
const hasLuck         = userCols.includes('luck');
const hasIsCursed     = userCols.includes('is_cursed');
const hasLastDaily    = userCols.includes('last_daily_claim_at');
const hasLastPray     = userCols.includes('last_pray_date');
const hasLastPrayDelta = userCols.includes('last_pray_delta');

if (!hasLuck && !hasIsCursed && !hasLastDaily && !hasLastPray) {
  console.log('[migrate] ✓ users table already clean — no old columns found, nothing to migrate');
} else {
  // ── 3. Copy data into global_players, one row per discord_user_id ───────────
  // We pick the "best" row per user: highest luck, cursed wins, latest timestamps.

  const selectParts = ['discord_user_id'];
  if (hasLuck)          selectParts.push('luck');
  if (hasIsCursed)      selectParts.push('is_cursed');
  if (hasLastDaily)     selectParts.push('last_daily_claim_at');
  if (hasLastPray)      selectParts.push('last_pray_date');
  if (hasLastPrayDelta) selectParts.push('last_pray_delta');
  selectParts.push('created_at');

  const rows = db.prepare(`SELECT ${selectParts.join(', ')} FROM users`).all();

  // Collapse multiple guild rows for the same discord user into one global row.
  const byUser = new Map();
  for (const row of rows) {
    const existing = byUser.get(row.discord_user_id);
    if (!existing) {
      byUser.set(row.discord_user_id, { ...row });
      continue;
    }
    // Cursed status: if any row is cursed, mark global as cursed.
    if (hasIsCursed && row.is_cursed) existing.is_cursed = 1;
    // Luck: if cursed keep -3, otherwise take whichever row stored the latest pray.
    if (hasLuck && !existing.is_cursed) {
      if (hasLastPray && (row.last_pray_date ?? 0) > (existing.last_pray_date ?? 0)) {
        existing.luck = row.luck;
        if (hasLastPrayDelta) existing.last_pray_delta = row.last_pray_delta;
      }
    }
    // Daily: take the most recent claim.
    if (hasLastDaily && (row.last_daily_claim_at ?? 0) > (existing.last_daily_claim_at ?? 0)) {
      existing.last_daily_claim_at = row.last_daily_claim_at;
    }
    // Pray: take the most recent pray.
    if (hasLastPray && (row.last_pray_date ?? 0) > (existing.last_pray_date ?? 0)) {
      existing.last_pray_date = row.last_pray_date;
    }
    // created_at: take the earliest.
    if (row.created_at < existing.created_at) existing.created_at = row.created_at;
  }

  const insert = db.prepare(`
    INSERT OR IGNORE INTO global_players
      (discord_user_id, luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  db.transaction(() => {
    for (const p of byUser.values()) {
      const luck          = hasLuck          ? (p.luck          ?? 0)    : 0;
      const isCursed      = hasIsCursed      ? (p.is_cursed     ?? 0)    : 0;
      const lastDaily     = hasLastDaily     ? (p.last_daily_claim_at ?? null) : null;
      const lastPray      = hasLastPray      ? (p.last_pray_date ?? null)      : null;
      const lastPrayDelta = hasLastPrayDelta ? (p.last_pray_delta ?? null)     : null;
      const finalLuck     = isCursed ? -3 : luck;

      const result = insert.run(
        p.discord_user_id,
        finalLuck,
        isCursed,
        lastDaily,
        lastPray,
        lastPrayDelta,
        p.created_at
      );
      if (result.changes > 0) inserted++;
    }
  })();

  console.log(`[migrate] ✓ Migrated ${inserted} users into global_players (${byUser.size - inserted} already existed)`);

  // ── 4. Drop old columns from `users` ─────────────────────────────────────────
  // SQLite doesn't support DROP COLUMN before 3.35.0. We recreate the table.

  const sqliteVersion = db.prepare('SELECT sqlite_version() AS v').get().v;
  const [major, minor] = sqliteVersion.split('.').map(Number);
  const supportsDropColumn = major > 3 || (major === 3 && minor >= 35);

  if (supportsDropColumn) {
    db.transaction(() => {
      if (hasLuck)          db.exec('ALTER TABLE users DROP COLUMN luck');
      if (hasIsCursed)      db.exec('ALTER TABLE users DROP COLUMN is_cursed');
      if (hasLastDaily)     db.exec('ALTER TABLE users DROP COLUMN last_daily_claim_at');
      if (hasLastPray)      db.exec('ALTER TABLE users DROP COLUMN last_pray_date');
      if (hasLastPrayDelta) db.exec('ALTER TABLE users DROP COLUMN last_pray_delta');
    })();
    console.log('[migrate] ✓ Dropped old columns from users table');
  } else {
    // Recreate table without the old columns.
    console.log(`[migrate] SQLite ${sqliteVersion} < 3.35 — recreating users table to drop old columns`);
    db.transaction(() => {
      db.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
          discord_user_id TEXT NOT NULL,
          balance INTEGER NOT NULL CHECK(balance >= 0),
          created_at INTEGER NOT NULL,
          UNIQUE(guild_id, discord_user_id)
        );

        INSERT INTO users_new (id, guild_id, discord_user_id, balance, created_at)
        SELECT id, guild_id, discord_user_id, balance, created_at FROM users;

        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_table_per_user
        ON table_players(user_id)
        WHERE status = 'seated';
      `);
    })();
    console.log('[migrate] ✓ users table recreated without old columns');
  }

  // ── 5. Remove global_curses table if it existed (superseded by global_players) ──
  const hasGlobalCurses = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='global_curses'"
  ).get();
  if (hasGlobalCurses) {
    db.exec('DROP TABLE global_curses');
    console.log('[migrate] ✓ Dropped obsolete global_curses table');
  }
}

console.log('[migrate] ✓ Migration completed successfully');
db.close();
