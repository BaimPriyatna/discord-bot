/**
 * Migration: GT Billboard tables
 *
 * The schema uses CREATE TABLE IF NOT EXISTS, so running openDatabase()
 * is enough for fresh installs. This script handles existing databases
 * that may have stale state or need verification.
 *
 * Safe to run multiple times.
 *
 * Usage:
 *   node scripts/migrate-gt-billboard.js
 */

import { openDatabase } from '../src/shared/database.js';

const dbPath = process.env.BOT_DB_PATH || 'data/bot.db';

console.log(`[migrate] Opening database: ${dbPath}`);
const db = openDatabase(dbPath);

// openDatabase() already ran CREATE TABLE IF NOT EXISTS for all GT tables.
// Just verify they exist and report counts.

const tables = [
  'gt_items',
  'gt_billboards',
  'gt_listings',
  'gt_transactions',
  'gt_transaction_items',
  'gt_offers',
  'gt_transaction_events',
];

for (const table of tables) {
  const exists = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(table);

  if (exists) {
    const count = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    console.log(`[migrate] ✓ ${table} (${count} rows)`);
  } else {
    console.error(`[migrate] ✗ ${table} missing — schema init may have failed`);
    process.exit(1);
  }
}

console.log('[migrate] ✓ GT Billboard migration complete');
db.close();
