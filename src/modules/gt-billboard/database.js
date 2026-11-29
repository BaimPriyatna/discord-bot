import { randomUUID } from 'node:crypto';
import { runImmediate, nowUnix } from '../../shared/database.js';

// WL denomination constants
export const WL_PER_DL  = 100;
export const WL_PER_BGL = 10_000;

/**
 * Normalize a currency amount to WL integer.
 * @param {number} amount
 * @param {'WL'|'DL'|'BGL'} currency
 * @returns {number}
 */
export function toWL(amount, currency) {
  if (currency === 'DL')  return amount * WL_PER_DL;
  if (currency === 'BGL') return amount * WL_PER_BGL;
  return amount;
}

/**
 * Format a WL integer as human-readable string, e.g. "1 DL + 50 WL".
 * @param {number} wl
 * @returns {string}
 */
export function formatWL(wl) {
  if (wl <= 0) return '0 WL';
  const bgl = Math.floor(wl / WL_PER_BGL);
  const dl  = Math.floor((wl % WL_PER_BGL) / WL_PER_DL);
  const rem = wl % WL_PER_DL;
  const parts = [];
  if (bgl) parts.push(`${bgl} BGL`);
  if (dl)  parts.push(`${dl} DL`);
  if (rem) parts.push(`${rem} WL`);
  return parts.join(' + ');
}

// ── Billboard ─────────────────────────────────────────────────────────────────

/**
 * Get active billboard for a user+type in a guild, or null.
 * @param {import('better-sqlite3').Database} db
 * @param {string} guildId
 * @param {string} discordUserId
 * @param {'BUY'|'SELL'} type
 */
export function getActiveBillboard(db, guildId, discordUserId, type) {
  return db.prepare(`
    SELECT * FROM gt_billboards
    WHERE guild_id = ? AND discord_user_id = ? AND type = ?
      AND status IN ('draft', 'active', 'paused')
  `).get(guildId, discordUserId, type);
}

/**
 * Get a billboard by ID.
 */
export function getBillboard(db, billboardId) {
  return db.prepare('SELECT * FROM gt_billboards WHERE id = ?').get(billboardId);
}

/**
 * Get listings for a billboard, ordered by position.
 */
export function getListings(db, billboardId) {
  return db.prepare(
    'SELECT * FROM gt_listings WHERE billboard_id = ? ORDER BY position ASC'
  ).all(billboardId);
}

/**
 * Create a billboard in draft status.
 * Throws SQLITE UNIQUE constraint if user already has an active billboard of this type.
 */
export function createBillboard(db, {
  guildId,
  discordUserId,
  type,
  negotiationMode,
  transactionMethod,
  worldName,
  worldNote,
  expiresAt,
  now = nowUnix(),
}) {
  const id = randomUUID();
  runImmediate(db, () => {
    db.prepare(`
      INSERT INTO gt_billboards
        (id, guild_id, discord_user_id, type, status, negotiation_mode,
         transaction_method, world_name, world_note, revision, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(id, guildId, discordUserId, type, negotiationMode, transactionMethod,
           worldName ?? null, worldNote ?? null, expiresAt ?? null, now, now);
  });
  return id;
}

/**
 * Update billboard fields (partial update).
 */
export function updateBillboard(db, billboardId, fields, now = nowUnix()) {
  const allowed = ['status', 'negotiation_mode', 'transaction_method',
                   'world_name', 'world_note', 'channel_id', 'message_id',
                   'revision', 'expires_at'];
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    if (allowed.includes(k)) { sets.push(`${k} = ?`); vals.push(v); }
  }
  if (sets.length === 0) return;
  vals.push(now, billboardId);
  db.prepare(`UPDATE gt_billboards SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals);
}

/**
 * Publish a draft billboard: set status to active, bump revision.
 */
export function publishBillboard(db, billboardId, now = nowUnix()) {
  runImmediate(db, () => {
    const b = db.prepare('SELECT * FROM gt_billboards WHERE id = ?').get(billboardId);
    if (!b || b.status !== 'draft') return;
    db.prepare(`
      UPDATE gt_billboards
      SET status = 'active', revision = revision + 1, updated_at = ?
      WHERE id = ?
    `).run(now, billboardId);
  });
}

// ── Listings ──────────────────────────────────────────────────────────────────

/**
 * Add a listing to a billboard.
 */
export function addListing(db, {
  billboardId,
  itemName,
  quantity,
  isTons,
  pricingMode,
  priceAmount,
  priceCurrency,
  note,
  position,
  now = nowUnix(),
}) {
  const id = randomUUID();
  db.prepare(`
    INSERT INTO gt_listings
      (id, billboard_id, item_name, quantity, is_tons, pricing_mode,
       price_amount, price_currency, note, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, billboardId, itemName,
         isTons ? null : (quantity ?? null),
         isTons ? 1 : 0,
         pricingMode,
         priceAmount ?? null, priceCurrency ?? null,
         note ?? null,
         position ?? 0,
         now, now);
  return id;
}

/**
 * Remove a listing from a draft billboard.
 */
export function removeListing(db, listingId) {
  db.prepare('DELETE FROM gt_listings WHERE id = ?').run(listingId);
}

/**
 * Delete all listings for a billboard (used when rebuilding during draft).
 */
export function clearListings(db, billboardId) {
  db.prepare('DELETE FROM gt_listings WHERE billboard_id = ?').run(billboardId);
}

// ── Transactions ──────────────────────────────────────────────────────────────

/**
 * Get transaction by ID.
 */
export function getTransaction(db, transactionId) {
  return db.prepare('SELECT * FROM gt_transactions WHERE id = ?').get(transactionId);
}

/**
 * Get all transactions for a billboard that are not terminal.
 */
export function getActiveTransactionsForBillboard(db, billboardId) {
  return db.prepare(`
    SELECT * FROM gt_transactions
    WHERE billboard_id = ? AND status IN ('pending', 'countered')
  `).all(billboardId);
}

/**
 * Get a pending/countered transaction for a specific counterparty on a billboard.
 */
export function getOpenTransaction(db, billboardId, counterpartyDiscordId) {
  return db.prepare(`
    SELECT * FROM gt_transactions
    WHERE billboard_id = ? AND counterparty_discord_id = ?
      AND status IN ('pending', 'countered')
    LIMIT 1
  `).get(billboardId, counterpartyDiscordId);
}

/**
 * Create a new transaction and its first offer components in one atomic write.
 *
 * @param {object} opts
 * @param {string} opts.billboardId
 * @param {string} opts.ownerDiscordId
 * @param {string} opts.counterpartyDiscordId
 * @param {string} opts.buyerDiscordId
 * @param {string} opts.sellerDiscordId
 * @param {string} opts.transactionMethod  'trade' | 'vending_machine'
 * @param {number} opts.billboardRevision
 * @param {Array<{listingId: string, itemName: string, quantity: number}>} opts.selectedItems
 * @param {Array<{side: string, componentType: string, itemName?: string, currency?: string, quantity: number}>} opts.offerComponents
 * @param {string|null} opts.note
 * @param {number} [opts.expiresAt]
 * @param {number} [opts.now]
 * @returns {{ transactionId: string, offerId: string }}
 */
export function createTransactionWithOffer(db, {
  billboardId,
  ownerDiscordId,
  counterpartyDiscordId,
  buyerDiscordId,
  sellerDiscordId,
  transactionMethod,
  billboardRevision,
  selectedItems,
  offerComponents,
  note,
  expiresAt,
  now = nowUnix(),
}) {
  const txId     = randomUUID();
  const offerId  = randomUUID();

  runImmediate(db, () => {
    db.prepare(`
      INSERT INTO gt_transactions
        (id, billboard_id, owner_discord_id, counterparty_discord_id,
         buyer_discord_id, seller_discord_id, transaction_method,
         status, current_offer_id, billboard_revision,
         expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
    `).run(txId, billboardId, ownerDiscordId, counterpartyDiscordId,
           buyerDiscordId, sellerDiscordId, transactionMethod,
           offerId, billboardRevision, expiresAt ?? null, now, now);

    db.prepare(`
      INSERT INTO gt_offers
        (id, transaction_id, version, created_by_discord_id, note, status, created_at)
      VALUES (?, ?, 1, ?, ?, 'pending', ?)
    `).run(offerId, txId, counterpartyDiscordId, note ?? null, now);

    const insertItem = db.prepare(`
      INSERT INTO gt_transaction_items
        (id, transaction_id, listing_id, item_name, quantity, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const item of selectedItems) {
      insertItem.run(randomUUID(), txId, item.listingId, item.itemName, item.quantity, now);
    }

    const insertComp = db.prepare(`
      INSERT INTO gt_offer_components
        (id, offer_id, side, component_type, item_name, currency, quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of offerComponents) {
      insertComp.run(
        randomUUID(), offerId, c.side, c.componentType,
        c.itemName ?? null, c.currency ?? null, c.quantity
      );
    }
  });

  return { transactionId: txId, offerId };
}

/**
 * Get offer by ID.
 */
export function getOffer(db, offerId) {
  return db.prepare('SELECT * FROM gt_offers WHERE id = ?').get(offerId);
}

/**
 * Get all components for an offer, ordered by side then rowid.
 * @returns {Array<{id, offer_id, side, component_type, item_name, currency, quantity}>}
 */
export function getOfferComponents(db, offerId) {
  return db.prepare(`
    SELECT * FROM gt_offer_components
    WHERE offer_id = ?
    ORDER BY side, rowid
  `).all(offerId);
}

/**
 * Get selected items for a transaction.
 */
export function getTransactionItems(db, transactionId) {
  return db.prepare(`
    SELECT ti.*, l.pricing_mode, l.price_amount, l.price_currency, l.is_tons
    FROM gt_transaction_items ti
    JOIN gt_listings l ON l.id = ti.listing_id
    WHERE ti.transaction_id = ?
  `).all(transactionId);
}

/**
 * Update transaction status and optionally its current_offer_id.
 */
export function updateTransactionStatus(db, transactionId, status, currentOfferId, now = nowUnix()) {
  if (currentOfferId !== undefined) {
    db.prepare(`
      UPDATE gt_transactions SET status = ?, current_offer_id = ?, updated_at = ? WHERE id = ?
    `).run(status, currentOfferId, now, transactionId);
  } else {
    db.prepare(`
      UPDATE gt_transactions SET status = ?, updated_at = ? WHERE id = ?
    `).run(status, now, transactionId);
  }
}

/**
 * Mark an offer as superseded / rejected / cancelled / accepted.
 */
export function updateOfferStatus(db, offerId, status, now = nowUnix()) {
  db.prepare(`
    UPDATE gt_offers SET status = ?, responded_at = ? WHERE id = ?
  `).run(status, now, offerId);
}

// ── Pricing helpers ───────────────────────────────────────────────────────────

/**
 * Format a listing price as a human-readable string.
 * @param {object} listing
 * @returns {string}
 */
export function formatListingPrice(listing) {
  if (listing.pricing_mode === 'open') return 'Open offer';

  const amount = listing.price_amount;
  const currency = listing.price_currency ?? 'WL';

  if (listing.pricing_mode === 'wl_per_item') {
    return `${amount} ${currency} / item`;
  }
  if (listing.pricing_mode === 'per_wl') {
    return `${amount} items / 1 WL`;
  }
  return '—';
}

/**
 * Format quantity display.
 * @param {object} listing
 * @returns {string}
 */
export function formatQuantity(listing) {
  if (listing.is_tons) return 'tons';
  return listing.quantity?.toLocaleString() ?? '1';
}

// ── Event log ─────────────────────────────────────────────────────────────────

export function logEvent(db, { billboardId, transactionId, eventType, actorDiscordId, payload, now = nowUnix() }) {
  db.prepare(`
    INSERT INTO gt_transaction_events
      (id, billboard_id, transaction_id, event_type, actor_discord_id, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    billboardId ?? null,
    transactionId ?? null,
    eventType,
    actorDiscordId ?? null,
    payload ? JSON.stringify(payload) : null,
    now
  );
}
