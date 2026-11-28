# Migration: Curse & Luck System

## Overview

This migration adds the Curse & Luck system to existing databases.

## What's Added

Three new columns to the `users` table:
- `luck` - INTEGER (default: 0, range: -3 to +3)
- `is_cursed` - INTEGER (default: 0, boolean flag)
- `last_pray_date` - INTEGER (nullable, unix timestamp)

## How to Run

### For Fresh Installation
No migration needed. The schema in `src/shared/database.js` will automatically create these columns.

### For Existing Database

Run the migration script:

```bash
npm run migrate:curse-luck
```

### Manual Migration (if needed)

If you prefer to run SQL manually:

```sql
-- Add luck column (range -3 to +3, default 0)
ALTER TABLE users ADD COLUMN luck INTEGER NOT NULL DEFAULT 0 CHECK(luck BETWEEN -3 AND 3);

-- Add curse flag (default 0 = not cursed)
ALTER TABLE users ADD COLUMN is_cursed INTEGER NOT NULL DEFAULT 0;

-- Add last pray date (nullable unix timestamp)
ALTER TABLE users ADD COLUMN last_pray_date INTEGER;
```

## Verification

After migration, verify the columns exist:

```bash
node -e "import('./src/shared/database.js').then(m => { const db = m.openDatabase('data/bot.db'); console.log(db.prepare('PRAGMA table_info(users)').all().filter(c => ['luck', 'is_cursed', 'last_pray_date'].includes(c.name))); db.close(); })"
```

Expected output:
```
[
  { cid: 6, name: 'luck', type: 'INTEGER', notnull: 1, dflt_value: '0', pk: 0 },
  { cid: 7, name: 'is_cursed', type: 'INTEGER', notnull: 1, dflt_value: '0', pk: 0 },
  { cid: 8, name: 'last_pray_date', type: 'INTEGER', notnull: 0, dflt_value: null, pk: 0 }
]
```

## Default Values

All existing users will have:
- `luck = 0` (Neutral)
- `is_cursed = 0` (Not cursed)
- `last_pray_date = NULL` (Never prayed)

## Rollback

If you need to rollback (not recommended after data is used):

```sql
-- SQLite doesn't support DROP COLUMN in older versions
-- You would need to recreate the table without these columns
-- Backup your data first!
```

## Notes

- Migration is idempotent - safe to run multiple times
- Existing user data (balance, chips) is preserved
- No downtime required for production
- CHECK constraint ensures luck stays within -3 to +3
