/**
 * Phase 3 — Exchange Engine & Offer Builder
 *
 * Multi-step ephemeral flow for making an offer on a billboard:
 *
 *   Step 1  gtt:offer:<billboardId>        Button on public billboard → listing selector
 *   Step 2  gtt:ob:sel:<billboardId>       StringSelect submit        → quantity modal
 *   Step 3  gtt:ob:qty:<billboardId>       Modal submit               → composer modal
 *   Step 4  gtt:ob:compose:<billboardId>   Modal submit               → preview embed
 *   Step 5  gtt:ob:confirm:<billboardId>   Button                     → persist + notify owner
 *   Step 5b gtt:ob:edit:<billboardId>      Button                     → back to composer modal
 *   Step 5c gtt:ob:cancel:<billboardId>    Button                     → discard
 *
 * In-process session state is held in a Map keyed by Discord user ID.
 * Sessions expire after 15 minutes.
 */

import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import {
  getBillboard,
  getListings,
  getOpenTransaction,
  createTransactionWithOffer,
  logEvent,
  formatListingPrice,
  formatQuantity,
} from './database.js';

// ── Session store ─────────────────────────────────────────────────────────────

const SESSION_TTL_MS = 15 * 60 * 1000;

/** @type {Map<string, {expiresAt: number, data: object}>} */
const sessions = new Map();

function setSession(userId, data) {
  sessions.set(userId, { expiresAt: Date.now() + SESSION_TTL_MS, data });
}

function getSession(userId) {
  const entry = sessions.get(userId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { sessions.delete(userId); return null; }
  return entry.data;
}

function clearSession(userId) {
  sessions.delete(userId);
}

// ── Step 1 — Show listing selector ───────────────────────────────────────────

/**
 * Entry point: counterparty presses "Make Offer" on a public billboard.
 * custom-id: gtt:offer:<billboardId>
 */
export async function handleMakeOffer(interaction, db, customId) {
  const billboardId = customId.split(':')[2];
  const billboard   = getBillboard(db, billboardId);

  if (!billboard || billboard.status !== 'active') {
    await interaction.reply({ content: '❌ This billboard is no longer active.', ephemeral: true });
    return true;
  }

  if (billboard.discord_user_id === interaction.user.id) {
    await interaction.reply({ content: '❌ You cannot make an offer on your own billboard.', ephemeral: true });
    return true;
  }

  const existing = getOpenTransaction(db, billboardId, interaction.user.id);
  if (existing) {
    await interaction.reply({
      content: `❌ You already have an open negotiation on this billboard (\`${existing.id.slice(0, 8)}\`). Cancel it first with \`/gt-transaction cancel\`.`,
      ephemeral: true,
    });
    return true;
  }

  const listings = getListings(db, billboardId).filter(l =>
    l.is_tons || (l.quantity - l.reserved_quantity) > 0
  );

  if (listings.length === 0) {
    await interaction.reply({ content: '❌ All items on this billboard are sold out.', ephemeral: true });
    return true;
  }

  const options = listings.slice(0, 25).map(l => ({
    label: l.item_name.length > 100 ? l.item_name.slice(0, 97) + '…' : l.item_name,
    description: `${formatQuantity(l)} available  ·  ${formatListingPrice(l)}`.slice(0, 100),
    value: l.id,
  }));

  const select = new StringSelectMenuBuilder()
    .setCustomId(`gtt:ob:sel:${billboardId}`)
    .setPlaceholder('Select item(s) you want…')
    .setMinValues(1)
    .setMaxValues(Math.min(options.length, 5))
    .addOptions(options);

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('📋 Make Offer')
    .setDescription(
      `**${billboard.type} Billboard** by <@${billboard.discord_user_id}>\n\n` +
      `Select the item(s) you want. You can pick up to **5** at a time.`
    )
    .setFooter({ text: `Billboard ${billboardId.slice(0, 8)}` });

  await interaction.reply({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(select)],
    ephemeral: true,
  });
  return true;
}

// ── Step 2 — Listing select → quantity modal ──────────────────────────────────

/**
 * custom-id: gtt:ob:sel:<billboardId>
 */
export async function handleListingSelect(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const billboard   = getBillboard(db, billboardId);

  if (!billboard || billboard.status !== 'active') {
    await interaction.update({ content: '❌ Billboard is no longer active.', embeds: [], components: [] });
    return true;
  }

  const listings   = getListings(db, billboardId);
  const listingMap = Object.fromEntries(listings.map(l => [l.id, l]));
  const chosen     = interaction.values.map(id => listingMap[id]).filter(Boolean);

  if (chosen.length === 0) {
    await interaction.update({ content: '❌ No valid listings selected.', embeds: [], components: [] });
    return true;
  }

  setSession(interaction.user.id, {
    billboardId,
    chosenListingIds: chosen.map(l => l.id),
    step: 'qty',
  });

  const modal = new ModalBuilder()
    .setCustomId(`gtt:ob:qty:${billboardId}`)
    .setTitle('Enter Quantities');

  for (const listing of chosen.slice(0, 5)) {
    const max = listing.is_tons ? '' : ` (max ${listing.quantity - listing.reserved_quantity})`;
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId(`qty_${listing.id}`)
          .setLabel(`${listing.item_name}${max}`.slice(0, 45))
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setPlaceholder('e.g. 10'),
      )
    );
  }

  await interaction.showModal(modal);
  return true;
}

// ── Step 3 — Quantity modal submit → composer modal ───────────────────────────

/**
 * custom-id: gtt:ob:qty:<billboardId>
 */
export async function handleQuantitySubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const session     = getSession(interaction.user.id);

  if (!session || session.billboardId !== billboardId || session.step !== 'qty') {
    await interaction.reply({ content: '❌ Session expired. Press **Make Offer** again.', ephemeral: true });
    return true;
  }

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.status !== 'active') {
    clearSession(interaction.user.id);
    await interaction.reply({ content: '❌ Billboard is no longer active.', ephemeral: true });
    return true;
  }

  const listings   = getListings(db, billboardId);
  const listingMap = Object.fromEntries(listings.map(l => [l.id, l]));

  const selectedItems = [];
  for (const lid of session.chosenListingIds) {
    const listing = listingMap[lid];
    if (!listing) continue;

    const raw = interaction.fields.getTextInputValue(`qty_${lid}`)?.trim();
    const qty = parseInt(raw, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      await interaction.reply({
        content: `❌ Invalid quantity for **${listing.item_name}**. Enter a positive whole number.`,
        ephemeral: true,
      });
      return true;
    }

    const available = listing.is_tons ? Infinity : (listing.quantity - listing.reserved_quantity);
    if (qty > available) {
      await interaction.reply({
        content: `❌ Only **${available}** of **${listing.item_name}** are available.`,
        ephemeral: true,
      });
      return true;
    }

    selectedItems.push({ listingId: lid, itemName: listing.item_name, quantity: qty });
  }

  if (selectedItems.length === 0) {
    await interaction.reply({ content: '❌ No valid items. Press **Make Offer** again.', ephemeral: true });
    return true;
  }

  setSession(interaction.user.id, { ...session, selectedItems, step: 'compose' });
  await openComposerModal(interaction, billboardId);
  return true;
}

// ── Composer modal ─────────────────────────────────────────────────────────────

function openComposerModal(interaction, billboardId) {
  const modal = new ModalBuilder()
    .setCustomId(`gtt:ob:compose:${billboardId}`)
    .setTitle('Your Offer — What do you give?');

  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('currency')
        .setLabel('Currency (e.g. 50 WL, 1 DL + 20 WL, or none)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setPlaceholder('50 WL  |  1 DL + 20 WL  |  2 BGL  |  none'),
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('barter_items')
        .setLabel('Barter items — "Name: qty", one per line')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setPlaceholder('Diamond Lock: 1\nDirt: 50'),
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('note')
        .setLabel('Message to owner (optional)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(200),
    ),
  );

  return interaction.showModal(modal);
}

// ── Step 4 — Compose modal submit → preview ───────────────────────────────────

/**
 * custom-id: gtt:ob:compose:<billboardId>
 */
export async function handleComposeSubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const session     = getSession(interaction.user.id);

  if (!session || session.billboardId !== billboardId || session.step !== 'compose') {
    await interaction.reply({ content: '❌ Session expired. Press **Make Offer** again.', ephemeral: true });
    return true;
  }

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.status !== 'active') {
    clearSession(interaction.user.id);
    await interaction.reply({ content: '❌ Billboard is no longer active.', ephemeral: true });
    return true;
  }

  const currencyRaw = interaction.fields.getTextInputValue('currency')?.trim() || '';
  const barterRaw   = interaction.fields.getTextInputValue('barter_items')?.trim() || '';
  const note        = interaction.fields.getTextInputValue('note')?.trim() || null;

  const currencyComponents = parseCurrencyInput(currencyRaw);
  if (currencyComponents === null) {
    await interaction.reply({
      content: '❌ Could not parse currency. Use formats like `50 WL`, `1 DL + 20 WL`, `2 BGL`, or leave blank.',
      ephemeral: true,
    });
    return true;
  }

  const barterComponents = parseBarterInput(barterRaw);
  if (barterComponents === null) {
    await interaction.reply({
      content: '❌ Could not parse barter items. Use format:\n```\nDiamond Lock: 1\nDirt: 50\n```',
      ephemeral: true,
    });
    return true;
  }

  if (currencyComponents.length === 0 && barterComponents.length === 0) {
    await interaction.reply({
      content: '❌ Your offer is empty. Enter at least one currency amount or barter item.',
      ephemeral: true,
    });
    return true;
  }

  // For SELL: seller (owner) gives the selected items; buyer (counterparty) gives currency/barter.
  // For BUY:  owner is buyer (wants items), counterparty is seller (provides items and receives payment).
  const isBuy = billboard.type === 'BUY';

  const ownerGivesItems = session.selectedItems.map(item => ({
    side: isBuy ? 'buyer_gives' : 'seller_gives',
    componentType: 'item',
    itemName: item.itemName,
    quantity: item.quantity,
  }));

  const counterpartyGives = [
    ...barterComponents.map(b => ({
      side: isBuy ? 'seller_gives' : 'buyer_gives',
      componentType: 'item',
      itemName: b.name,
      quantity: b.quantity,
    })),
    ...currencyComponents.map(c => ({
      side: isBuy ? 'seller_gives' : 'buyer_gives',
      componentType: 'currency',
      currency: c.currency,
      quantity: c.amount,
    })),
  ];

  const allComponents = [...ownerGivesItems, ...counterpartyGives];

  setSession(interaction.user.id, { ...session, offerComponents: allComponents, note, step: 'preview' });

  const embed = buildPreviewEmbed(billboard, allComponents, note);

  await interaction.reply({
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`gtt:ob:confirm:${billboardId}`)
          .setLabel('✅ Send Offer')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`gtt:ob:edit:${billboardId}`)
          .setLabel('✏️ Edit')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`gtt:ob:cancel:${billboardId}`)
          .setLabel('✖ Cancel')
          .setStyle(ButtonStyle.Danger),
      ),
    ],
    ephemeral: true,
  });
  return true;
}

// ── Step 5 — Confirm ──────────────────────────────────────────────────────────

/**
 * custom-id: gtt:ob:confirm:<billboardId>
 */
export async function handleOfferConfirm(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const session     = getSession(interaction.user.id);

  if (!session || session.billboardId !== billboardId || session.step !== 'preview') {
    await interaction.update({ content: '❌ Session expired. Press **Make Offer** again.', embeds: [], components: [] });
    return true;
  }

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.status !== 'active') {
    clearSession(interaction.user.id);
    await interaction.update({ content: '❌ Billboard is no longer active.', embeds: [], components: [] });
    return true;
  }

  // Re-validate stock at confirm time
  const listings   = getListings(db, billboardId);
  const listingMap = Object.fromEntries(listings.map(l => [l.id, l]));
  for (const item of session.selectedItems) {
    const listing = listingMap[item.listingId];
    if (!listing) {
      clearSession(interaction.user.id);
      await interaction.update({ content: `❌ Listing for **${item.itemName}** no longer exists.`, embeds: [], components: [] });
      return true;
    }
    if (!listing.is_tons) {
      const available = listing.quantity - listing.reserved_quantity;
      if (item.quantity > available) {
        clearSession(interaction.user.id);
        await interaction.update({
          content: `❌ Only **${available}** of **${item.itemName}** are available now. Press **Make Offer** to start over.`,
          embeds: [], components: [],
        });
        return true;
      }
    }
  }

  const isBuy = billboard.type === 'BUY';
  const buyerDiscordId  = isBuy ? billboard.discord_user_id : interaction.user.id;
  const sellerDiscordId = isBuy ? interaction.user.id : billboard.discord_user_id;

  const { transactionId } = createTransactionWithOffer(db, {
    billboardId,
    ownerDiscordId:        billboard.discord_user_id,
    counterpartyDiscordId: interaction.user.id,
    buyerDiscordId,
    sellerDiscordId,
    transactionMethod:     billboard.transaction_method,
    billboardRevision:     billboard.revision,
    selectedItems:         session.selectedItems,
    offerComponents:       session.offerComponents,
    note:                  session.note,
  });

  logEvent(db, {
    billboardId,
    transactionId,
    eventType: 'offer_created',
    actorDiscordId: interaction.user.id,
  });

  clearSession(interaction.user.id);

  await interaction.update({
    embeds: [
      new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('✅ Offer Sent!')
        .setDescription(
          `Your offer has been sent to the billboard owner.\n` +
          `Transaction ID: \`${transactionId.slice(0, 8)}\``
        ),
    ],
    components: [],
  });

  await notifyOwner(interaction.client, billboard, transactionId, session);
  return true;
}

// ── Step 5b — Edit ────────────────────────────────────────────────────────────

/**
 * custom-id: gtt:ob:edit:<billboardId>
 */
export async function handleOfferEdit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const session     = getSession(interaction.user.id);

  if (!session || session.billboardId !== billboardId) {
    await interaction.reply({ content: '❌ Session expired. Press **Make Offer** again.', ephemeral: true });
    return true;
  }

  setSession(interaction.user.id, { ...session, step: 'compose' });
  await openComposerModal(interaction, billboardId);
  return true;
}

// ── Step 5c — Cancel ──────────────────────────────────────────────────────────

/**
 * custom-id: gtt:ob:cancel:<billboardId>
 */
export async function handleOfferCancel(interaction, db, customId) {
  clearSession(interaction.user.id);
  await interaction.update({
    embeds: [
      new EmbedBuilder()
        .setColor(0x95a5a6)
        .setTitle('Offer Cancelled')
        .setDescription('Your offer has been discarded.'),
    ],
    components: [],
  });
  return true;
}

// ── Owner notification ────────────────────────────────────────────────────────

async function notifyOwner(client, billboard, transactionId, session) {
  const components  = session.offerComponents;
  const embed       = buildOwnerNotificationEmbed(billboard, transactionId, components, session.note);

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtt:accept:${transactionId}`)
      .setLabel('✅ Accept')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`gtt:counter:${transactionId}`)
      .setLabel('↩ Counter')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`gtt:reject:${transactionId}`)
      .setLabel('✖ Reject')
      .setStyle(ButtonStyle.Danger),
  );

  try {
    const owner = await client.users.fetch(billboard.discord_user_id);
    await owner.send({ embeds: [embed], components: [actionRow] });
    return;
  } catch {
    // DM failed — fall through to channel fallback
  }

  if (billboard.channel_id) {
    try {
      const channel = await client.channels.fetch(billboard.channel_id);
      await channel.send({
        content: `<@${billboard.discord_user_id}> — New offer on your billboard (DM unavailable):`,
        embeds: [embed],
        components: [actionRow],
      });
    } catch {
      // Both paths failed; transaction is persisted, owner can find it via /gt-transaction view
    }
  }
}

// ── Embed builders ────────────────────────────────────────────────────────────

function fmtComponents(cs) {
  if (!cs.length) return '_nothing_';
  return cs.map(c =>
    c.componentType === 'item'
      ? `• ${c.quantity}× ${c.itemName}`
      : `• ${c.quantity} ${c.currency}`
  ).join('\n');
}

function buildPreviewEmbed(billboard, components, note) {
  const sellerGives = components.filter(c => c.side === 'seller_gives');
  const buyerGives  = components.filter(c => c.side === 'buyer_gives');
  const method      = billboard.transaction_method === 'vending_machine' ? 'Vending Machine' : 'Trade';

  return new EmbedBuilder()
    .setColor(0xf39c12)
    .setTitle('📦 Offer Preview')
    .setDescription('Review your offer before sending.\n\u200b')
    .addFields(
      { name: 'Seller gives', value: fmtComponents(sellerGives), inline: true },
      { name: 'Buyer gives',  value: fmtComponents(buyerGives),  inline: true },
      { name: 'Method',       value: method,                     inline: false },
      ...(note ? [{ name: 'Note', value: note, inline: false }] : []),
    )
    .setFooter({ text: `Billboard ${billboard.id.slice(0, 8)}` });
}

function buildOwnerNotificationEmbed(billboard, transactionId, components, note) {
  const sellerGives = components.filter(c => c.side === 'seller_gives');
  const buyerGives  = components.filter(c => c.side === 'buyer_gives');
  const method      = billboard.transaction_method === 'vending_machine' ? 'Vending Machine' : 'Trade';
  const world       = billboard.world_name ?? '_not set_';

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🔔 New Trade Offer')
    .setDescription(`Billboard **${billboard.type}** · \`${billboard.id.slice(0, 8)}\`\n\u200b`)
    .addFields(
      { name: 'Seller gives', value: fmtComponents(sellerGives), inline: true },
      { name: 'Buyer gives',  value: fmtComponents(buyerGives),  inline: true },
      { name: '\u200b',       value: '\u200b',                   inline: false },
      { name: 'Method',       value: method,                     inline: true },
      { name: 'World',        value: world,                      inline: true },
      ...(note ? [{ name: 'Note', value: note, inline: false }] : []),
    )
    .setFooter({ text: `Transaction ${transactionId.slice(0, 8)}` });
}

// ── Parsers ───────────────────────────────────────────────────────────────────

/**
 * Parse "50 WL", "1 DL + 20 WL", "2 BGL", "none", ""
 * Returns array of { currency, amount } or null on error. Returns [] for blank/none.
 */
export function parseCurrencyInput(raw) {
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === '-') return [];

  const parts = s.split('+').map(p => p.trim()).filter(Boolean);
  const result = [];

  for (const part of parts) {
    const m = part.match(/^(\d+)\s*(wl|dl|bgl)$/);
    if (!m) return null;
    result.push({ currency: m[2].toUpperCase(), amount: parseInt(m[1], 10) });
  }

  return result.length > 0 ? result : null;
}

/**
 * Parse barter items "Name: qty\nName: qty\n..."
 * Returns array of { name, quantity } or null on error. Returns [] for blank.
 */
export function parseBarterInput(raw) {
  const s = raw.trim();
  if (!s) return [];

  const result = [];
  for (const line of s.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const colonIdx = line.lastIndexOf(':');
    if (colonIdx < 1) return null;
    const name   = line.slice(0, colonIdx).trim();
    const qty    = parseInt(line.slice(colonIdx + 1).trim(), 10);
    if (!name || !Number.isInteger(qty) || qty <= 0) return null;
    result.push({ name, quantity: qty });
  }

  return result;
}
