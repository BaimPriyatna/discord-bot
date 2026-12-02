/**
 * Auction rows and lobby players. Times in this module are unix MILLISECONDS (`*_ms`), except
 * created_at/updated_at which are unix seconds like the rest of the schema.
 *
 * status: lobby | active | settled | cancelled
 * stage:  lobby | reveal_wait | bidding | done   (mirrors state.clock.stage for queries)
 */

export const OPEN_STATUSES = ['lobby', 'active'];

export function getAuctionRow(db, id) {
  return db.prepare('SELECT * FROM auctions WHERE id = ?').get(id) ?? null;
}

export function listOpenAuctions(db) {
  return db.prepare("SELECT * FROM auctions WHERE status IN ('lobby', 'active') ORDER BY created_at").all();
}

export function getPlayers(db, auctionId) {
  return db
    .prepare('SELECT * FROM auction_players WHERE auction_id = ? ORDER BY joined_at, rowid')
    .all(auctionId);
}

/** The open (lobby/active) auction a user is currently part of in this guild, if any. */
export function findOpenAuctionForUser(db, guildId, discordUserId) {
  return db.prepare(`
    SELECT a.*
    FROM auctions a
    JOIN auction_players p ON p.auction_id = a.id
    WHERE a.guild_id = ? AND p.discord_user_id = ? AND a.status IN ('lobby', 'active')
    LIMIT 1
  `).get(guildId, discordUserId) ?? null;
}

export function insertLobby(db, { id, guildId, channelId, creatorDiscordId, tier, deadlineMs, now }) {
  db.prepare(`
    INSERT INTO auctions
      (id, guild_id, channel_id, creator_discord_id, tier, status, stage, round, deadline_at_ms,
       state_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'lobby', 'lobby', 0, ?, 0, ?, ?)
  `).run(id, guildId, channelId, creatorDiscordId, tier, deadlineMs, now, now);
}

export function insertPlayer(db, { auctionId, discordUserId, displayName, luck, now }) {
  db.prepare(`
    INSERT INTO auction_players (auction_id, discord_user_id, display_name, luck, joined_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(auctionId, discordUserId, displayName, luck, now);
}

/**
 * Optimistic update: throws STATE_CONFLICT if the row changed since `row` was read.
 * patch keys: status, stage, round, deadline_at_ms, message_id, state (object or null).
 */
export function saveAuction(db, row, patch, nowSec) {
  const sets = ['state_version = state_version + 1', 'updated_at = ?'];
  const params = [nowSec];

  for (const key of ['status', 'stage', 'round', 'deadline_at_ms', 'message_id']) {
    if (key in patch) {
      sets.push(`${key} = ?`);
      params.push(patch[key]);
    }
  }
  if ('state' in patch) {
    sets.push('state_json = ?');
    params.push(patch.state === null ? null : JSON.stringify(patch.state));
  }

  params.push(row.id, row.state_version);
  const res = db.prepare(`UPDATE auctions SET ${sets.join(', ')} WHERE id = ? AND state_version = ?`).run(...params);
  if (res.changes !== 1) throw new Error('STATE_CONFLICT');
}

export function setMessageId(db, auctionId, messageId) {
  db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run(messageId, auctionId);
}
