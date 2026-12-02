import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  starting_chips INTEGER NOT NULL CHECK(starting_chips >= 0),
  daily_reward INTEGER NOT NULL CHECK(daily_reward >= 0),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS global_players (
  -- luck can go beyond ±3 via the owner /change-luck override; the daily reset pulls it
  -- back into the natural -3..3 pool, so the range is enforced by the application, not here.
  discord_user_id TEXT PRIMARY KEY,
  luck INTEGER NOT NULL DEFAULT 0,
  is_cursed INTEGER NOT NULL DEFAULT 0,
  last_daily_claim_at INTEGER,
  last_pray_date INTEGER,
  last_pray_delta INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  discord_user_id TEXT NOT NULL,
  balance INTEGER NOT NULL CHECK(balance >= 0),
  created_at INTEGER NOT NULL,
  UNIQUE(guild_id, discord_user_id)
);

CREATE TABLE IF NOT EXISTS chip_transactions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  account_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
  table_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stash_items (
  user_id TEXT NOT NULL REFERENCES users(id),
  item_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id),
  CHECK(reserved <= quantity)
);

CREATE TABLE IF NOT EXISTS auction_settlements (
  auction_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  outcome TEXT NOT NULL,
  settled_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auctions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  channel_id TEXT NOT NULL,
  message_id TEXT,
  creator_discord_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  stage TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 0,
  deadline_at_ms INTEGER,
  state_json TEXT,
  state_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_auction_per_channel
ON auctions(channel_id)
WHERE status IN ('lobby', 'active');

CREATE TABLE IF NOT EXISTS auction_players (
  auction_id TEXT NOT NULL REFERENCES auctions(id),
  discord_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  luck INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (auction_id, discord_user_id)
);

CREATE TABLE IF NOT EXISTS tables (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  table_number INTEGER NOT NULL,
  thread_id TEXT,
  board_message_id TEXT,
  creator_user_id TEXT NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  small_blind INTEGER NOT NULL CHECK(small_blind > 0),
  big_blind INTEGER NOT NULL CHECK(big_blind > small_blind),
  min_buy_in INTEGER NOT NULL CHECK(min_buy_in >= big_blind),
  max_buy_in INTEGER NOT NULL CHECK(max_buy_in >= min_buy_in),
  max_players INTEGER NOT NULL CHECK(max_players BETWEEN 2 AND 6),
  turn_timeout_sec INTEGER NOT NULL CHECK(turn_timeout_sec BETWEEN 10 AND 120),
  blind_mode TEXT NOT NULL,
  waiting_expires_at INTEGER NOT NULL,
  intermission_ends_at INTEGER,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  closed_at INTEGER,
  UNIQUE(guild_id, table_number)
);

CREATE TABLE IF NOT EXISTS table_players (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL,
  stack INTEGER NOT NULL CHECK(stack >= 0),
  status TEXT NOT NULL,
  left_reason TEXT,
  rebuy_deadline_at INTEGER,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  UNIQUE(table_id, seat),
  UNIQUE(table_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_table_per_user
ON table_players(user_id)
WHERE status = 'seated';

CREATE TABLE IF NOT EXISTS hands (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id),
  hand_number INTEGER NOT NULL,
  dealer_seat INTEGER NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  phase TEXT NOT NULL,
  status TEXT NOT NULL,
  community_cards TEXT,
  deck_order TEXT,
  current_seat INTEGER,
  turn_deadline_at INTEGER,
  state_version INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE(table_id, hand_number)
);

CREATE TABLE IF NOT EXISTS hand_players (
  id TEXT PRIMARY KEY,
  hand_id TEXT NOT NULL REFERENCES hands(id),
  table_player_id TEXT NOT NULL REFERENCES table_players(id),
  hole_cards TEXT,
  starting_stack INTEGER NOT NULL CHECK(starting_stack >= 0),
  status TEXT NOT NULL,
  total_contributed INTEGER NOT NULL DEFAULT 0 CHECK(total_contributed >= 0),
  won_amount INTEGER NOT NULL DEFAULT 0 CHECK(won_amount >= 0),
  hand_name TEXT,
  UNIQUE(hand_id, table_player_id)
);

CREATE TABLE IF NOT EXISTS bets (
  id TEXT PRIMARY KEY,
  hand_id TEXT NOT NULL REFERENCES hands(id),
  hand_player_id TEXT NOT NULL REFERENCES hand_players(id),
  sequence INTEGER NOT NULL,
  phase TEXT NOT NULL,
  action TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  interaction_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  UNIQUE(hand_id, sequence)
);

CREATE TABLE IF NOT EXISTS bot_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS buckshot_sessions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  mode TEXT NOT NULL,
  p1_user_id TEXT NOT NULL REFERENCES users(id),
  p1_discord_id TEXT NOT NULL,
  p2_user_id TEXT REFERENCES users(id),
  p2_discord_id TEXT,
  channel_id TEXT NOT NULL,
  challenge_msg_id TEXT,
  thread_id TEXT,
  board_msg_id TEXT,
  round_info_msg_id TEXT,
  bet INTEGER NOT NULL CHECK(bet > 0),
  status TEXT NOT NULL DEFAULT 'waiting',
  winner TEXT,
  state_json TEXT NOT NULL,
  state_version INTEGER NOT NULL DEFAULT 0,
  turn_deadline_at INTEGER,
  expires_at INTEGER,
  consecutive_timeouts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gt_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gt_billboards (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(guild_id),
  discord_user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('BUY', 'SELL')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'active', 'paused', 'closed', 'expired')),
  negotiation_mode TEXT NOT NULL DEFAULT 'flexible' CHECK(negotiation_mode IN ('flexible', 'firm')),
  transaction_method TEXT NOT NULL CHECK(transaction_method IN ('vending_machine', 'trade')),
  world_name TEXT,
  world_note TEXT,
  channel_id TEXT,
  message_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- One active BUY and one active SELL per user per guild
  UNIQUE(guild_id, discord_user_id, type)
);

CREATE TABLE IF NOT EXISTS gt_listings (
  id TEXT PRIMARY KEY,
  billboard_id TEXT NOT NULL REFERENCES gt_billboards(id),
  item_name TEXT NOT NULL,
  quantity INTEGER CHECK(quantity > 0),
  is_tons INTEGER NOT NULL DEFAULT 0,
  pricing_mode TEXT NOT NULL CHECK(pricing_mode IN ('wl_per_item', 'per_wl', 'open')),
  price_amount INTEGER CHECK(price_amount > 0),
  price_currency TEXT CHECK(price_currency IN ('WL', 'DL', 'BGL')),
  reserved_quantity INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gt_transactions (
  id TEXT PRIMARY KEY,
  billboard_id TEXT NOT NULL REFERENCES gt_billboards(id),
  owner_discord_id TEXT NOT NULL,
  counterparty_discord_id TEXT NOT NULL,
  buyer_discord_id TEXT NOT NULL,
  seller_discord_id TEXT NOT NULL,
  transaction_method TEXT NOT NULL DEFAULT 'trade',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'countered', 'completed', 'rejected', 'cancelled', 'expired')),
  current_offer_id TEXT,
  billboard_revision INTEGER NOT NULL,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gt_transaction_items (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES gt_transactions(id),
  listing_id TEXT NOT NULL REFERENCES gt_listings(id),
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  agreed_quantity INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gt_offers (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES gt_transactions(id),
  version INTEGER NOT NULL,
  created_by_discord_id TEXT NOT NULL,
  -- currency_amount_wl / currency_display kept for backwards compat; superseded by gt_offer_components
  currency_amount_wl INTEGER NOT NULL DEFAULT 0,
  currency_display TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected', 'cancelled', 'expired', 'superseded')),
  created_at INTEGER NOT NULL,
  responded_at INTEGER,
  UNIQUE(transaction_id, version)
);

-- Each offer's exchange is stored as individual components (item or currency per side).
CREATE TABLE IF NOT EXISTS gt_offer_components (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES gt_offers(id),
  side TEXT NOT NULL CHECK(side IN ('seller_gives', 'buyer_gives')),
  component_type TEXT NOT NULL CHECK(component_type IN ('item', 'currency')),
  item_name TEXT,
  currency TEXT CHECK(currency IN ('WL', 'DL', 'BGL')),
  quantity INTEGER NOT NULL CHECK(quantity > 0)
);

CREATE TABLE IF NOT EXISTS gt_transaction_events (
  id TEXT PRIMARY KEY,
  billboard_id TEXT REFERENCES gt_billboards(id),
  transaction_id TEXT REFERENCES gt_transactions(id),
  event_type TEXT NOT NULL,
  actor_discord_id TEXT,
  payload_json TEXT,
  created_at INTEGER NOT NULL
);
`;

/**
 * Open SQLite database with WAL mode, foreign keys, and schema initialization.
 * @param {string} dbPath
 * @returns {import('better-sqlite3').Database}
 */
export function openDatabase(dbPath = 'data/bot.db') {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA_SQL);
  applyMigrations(db);
  return db;
}

/**
 * Idempotent migrations for schema changes that ALTER TABLE can handle.
 */
function applyMigrations(db) {
  const existing = col => db.prepare(
    `SELECT COUNT(*) AS n FROM pragma_table_info(?) WHERE name = ?`
  ).get(col.table, col.col).n > 0;

  if (!existing({ table: 'gt_transactions', col: 'transaction_method' })) {
    db.exec(`ALTER TABLE gt_transactions ADD COLUMN transaction_method TEXT NOT NULL DEFAULT 'trade'`);
  }
  if (!existing({ table: 'gt_offers', col: 'note' })) {
    db.exec(`ALTER TABLE gt_offers ADD COLUMN note TEXT`);
  }

  // Old databases constrained global_players.luck to -3..3; /change-luck needs the full
  // -99..99 range. SQLite cannot drop a CHECK, so rebuild the table without it.
  const tableSql = db.prepare(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'global_players'`
  ).get()?.sql;
  if (tableSql && tableSql.includes('luck BETWEEN -3 AND 3')) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE global_players_migrated (
        discord_user_id TEXT PRIMARY KEY,
        luck INTEGER NOT NULL DEFAULT 0,
        is_cursed INTEGER NOT NULL DEFAULT 0,
        last_daily_claim_at INTEGER,
        last_pray_date INTEGER,
        last_pray_delta INTEGER,
        created_at INTEGER NOT NULL
      );
      INSERT INTO global_players_migrated
        SELECT discord_user_id, luck, is_cursed, last_daily_claim_at, last_pray_date, last_pray_delta, created_at
        FROM global_players;
      DROP TABLE global_players;
      ALTER TABLE global_players_migrated RENAME TO global_players;
      COMMIT;
    `);
  }
}

const CONFIG_KEYS = ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_GUILD_ID', 'BOT_DB_PATH'];

const ENV_FORM_TEMPLATE = [
  '# Formulir sementara: isi nilai lalu jalankan bot untuk menyimpan ke database.',
  '# Setelah tersimpan ke data/bot.db, formulir ini otomatis dikosongkan lagi.',
  'DISCORD_TOKEN=',
  'DISCORD_CLIENT_ID=',
  'DISCORD_GUILD_ID=',
  '',
].join('\n');

export function parseEnvFile(envPath = '.env') {
  if (!fs.existsSync(envPath)) return {};
  const result = {};
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val) result[key] = val;
  }
  return result;
}

/**
 * Ingest non-empty values from .env form into SQLite bot_config, clear the form,
 * then return effective config (process.env overrides persisted DB values).
 */
export function resolveBotConfig(db, { envPath = '.env' } = {}) {
  const formValues = parseEnvFile(envPath);
  const now = nowUnix();

  const upsert = db.prepare(`
    INSERT INTO bot_config (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);

  let ingested = false;
  runImmediate(db, () => {
    for (const key of CONFIG_KEYS) {
      if (formValues[key]) {
        upsert.run(key, formValues[key], now);
        ingested = true;
      }
    }
  });

  if (ingested && fs.existsSync(envPath)) {
    fs.writeFileSync(envPath, ENV_FORM_TEMPLATE, 'utf8');
  }

  const stored = {};
  for (const row of db.prepare('SELECT key, value FROM bot_config').all()) {
    stored[row.key] = row.value;
  }

  return {
    DISCORD_TOKEN: process.env.DISCORD_TOKEN || stored.DISCORD_TOKEN,
    DISCORD_CLIENT_ID: process.env.DISCORD_CLIENT_ID || stored.DISCORD_CLIENT_ID,
    DISCORD_GUILD_ID: process.env.DISCORD_GUILD_ID || stored.DISCORD_GUILD_ID,
    BOT_DB_PATH: process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || stored.BOT_DB_PATH || 'data/bot.db',
  };
}

/**
 * Run a synchronous function inside a BEGIN IMMEDIATE transaction.
 * @template T
 * @param {import('better-sqlite3').Database} db
 * @param {() => T} fn
 * @returns {T}
 */
export function runImmediate(db, fn) {
  return db.transaction(fn).immediate();
}

export function nowUnix() {
  return Math.floor(Date.now() / 1000);
}
