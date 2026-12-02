import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { searchItems, resolveItemName, getCatalogInfo } from './catalog/item-search.js';
import {
  getActiveBillboard,
  getBillboard,
  getListings,
  createBillboard,
  updateBillboard,
  publishBillboard,
  addListing,
  removeListing,
  clearListings,
  formatListingPrice,
  formatQuantity,
  logEvent,
} from './database.js';
import {
  handleMakeOffer,
  handleListingSelect,
  handleQuantitySubmit,
  handleComposeSubmit,
  handleOfferConfirm,
  handleOfferEdit,
  handleOfferCancel,
} from './offer-builder.js';

const billboardCommands = [
  new SlashCommandBuilder()
    .setName('gt-billboard')
    .setDescription('Growtopia marketplace billboard')
    .addSubcommand(s => s
      .setName('create')
      .setDescription('Create a new BUY or SELL billboard'))
    .addSubcommand(s => s
      .setName('my')
      .setDescription('View your active billboards'))
    .addSubcommand(s => s
      .setName('view')
      .setDescription('View a billboard by ID')
      .addStringOption(o => o.setName('id').setDescription('Billboard ID').setRequired(true)))
    .addSubcommand(s => s
      .setName('close')
      .setDescription('Close one of your billboards'))
    .addSubcommand(s => s
      .setName('pause')
      .setDescription('Pause one of your billboards'))
    .addSubcommand(s => s
      .setName('resume')
      .setDescription('Resume a paused billboard')),
  new SlashCommandBuilder()
    .setName('gt-transaction')
    .setDescription('Manage your GT trades')
    .addSubcommand(s => s
      .setName('view')
      .setDescription('View a transaction by ID')
      .addStringOption(o => o.setName('id').setDescription('Transaction ID').setRequired(true)))
    .addSubcommand(s => s
      .setName('cancel')
      .setDescription('Cancel a pending transaction')
      .addStringOption(o => o.setName('id').setDescription('Transaction ID').setRequired(true))),
].map(c => c.toJSON());

// Kept loaded only to give existing public buttons a clear temporary-unavailable response.
// An empty command list removes the slash commands at the next Discord registration sync.
const BILLBOARD_ENABLED = false;
export const commands = BILLBOARD_ENABLED ? billboardCommands : [];
const DISABLED_MESSAGE = 'GT Billboard is temporarily unavailable.';

// ── Command router ────────────────────────────────────────────────────────────

export async function handleCommand(interaction, db) {
  const { commandName } = interaction;

  if (!BILLBOARD_ENABLED && (commandName === 'gt-billboard' || commandName === 'gt-transaction')) {
    await interaction.reply({ content: DISABLED_MESSAGE, ephemeral: true });
    return;
  }

  if (commandName === 'gt-billboard') {
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') return handleCreate(interaction, db);
    if (sub === 'my')     return handleMy(interaction, db);
    if (sub === 'view')   return handleView(interaction, db);
    if (sub === 'close')  return handleClose(interaction, db);
    if (sub === 'pause')  return handlePause(interaction, db);
    if (sub === 'resume') return handleResume(interaction, db);
  }

  if (commandName === 'gt-transaction') {
    const sub = interaction.options.getSubcommand();
    if (sub === 'view')   return handleTransactionView(interaction, db);
    if (sub === 'cancel') return handleTransactionCancel(interaction, db);
  }
}

// ── Component router ──────────────────────────────────────────────────────────

export async function handleComponent(interaction, client, db) {
  const id = interaction.customId ?? '';
  if (!id.startsWith('gtb:') && !id.startsWith('gtt:')) return false;

  if (!BILLBOARD_ENABLED) {
    await interaction.reply({ content: DISABLED_MESSAGE, ephemeral: true });
    return true;
  }

  if (interaction.isButton()) {
    if (id.startsWith('gtb:type:'))      return handleTypeSelect(interaction, db, id);
    if (id.startsWith('gtb:method:'))    return handleMethodSelect(interaction, db, id);
    if (id.startsWith('gtb:neg:'))       return handleNegSelect(interaction, db, id);
    if (id.startsWith('gtb:add_item'))   return handleAddItemPrompt(interaction, db, id);
    if (id.startsWith('gtb:rm_item:'))   return handleRemoveItem(interaction, db, id);
    if (id.startsWith('gtb:world'))      return handleWorldPrompt(interaction, db, id);
    if (id.startsWith('gtb:publish:'))   return handlePublish(interaction, db, id);
    if (id.startsWith('gtb:cancel:'))    return handleCancelDraft(interaction, db, id);
    // Offer builder flow
    if (id.startsWith('gtt:offer:'))     return handleMakeOffer(interaction, db, id);
    if (id.startsWith('gtt:ob:confirm:'))return handleOfferConfirm(interaction, db, id);
    if (id.startsWith('gtt:ob:edit:'))   return handleOfferEdit(interaction, db, id);
    if (id.startsWith('gtt:ob:cancel:')) return handleOfferCancel(interaction, db, id);
    // Phase 4 stubs
    if (id.startsWith('gtt:accept:'))    return handleAcceptOffer(interaction, db, id);
    if (id.startsWith('gtt:reject:'))    return handleRejectOffer(interaction, db, id);
    if (id.startsWith('gtt:counter:'))   return handleCounterOffer(interaction, db, id);
  }

  if (interaction.isStringSelectMenu()) {
    if (id.startsWith('gtb:item_select:')) return handleItemSelect(interaction, db, id);
    if (id.startsWith('gtt:ob:sel:'))    return handleListingSelect(interaction, db, id);
  }

  if (interaction.isModalSubmit()) {
    if (id.startsWith('gtb:modal:item_search:')) return handleItemSearchSubmit(interaction, db, id);
    if (id.startsWith('gtb:modal:item:'))    return handleItemModalSubmit(interaction, db, id);
    if (id.startsWith('gtb:modal:world:'))   return handleWorldModalSubmit(interaction, db, id);
    if (id.startsWith('gtt:ob:qty:'))        return handleQuantitySubmit(interaction, db, id);
    if (id.startsWith('gtt:ob:compose:'))    return handleComposeSubmit(interaction, db, id);
    if (id.startsWith('gtt:modal:counter:')) return handleCounterModalSubmit(interaction, db, id);
  }

  if (interaction.isAutocomplete()) {
    if (interaction.commandName === 'gt-billboard') return handleAutocomplete(interaction);
  }

  return false;
}

export async function onReady(client, db) {
  if (!BILLBOARD_ENABLED) return;
  const info = getCatalogInfo();
  console.log(`[gt-billboard] Catalog: ${info.count} items (source: ${info.source ?? 'wiki'})`);
}

// ── Autocomplete ──────────────────────────────────────────────────────────────

export async function handleAutocomplete(interaction) {
  if (!BILLBOARD_ENABLED) return false;
  const focused = interaction.options.getFocused(true);
  if (focused.name === 'item_name') {
    const results = searchItems(focused.value).map(name => ({ name, value: name }));
    await interaction.respond(results);
  }
  return true;
}

// ── /gt-billboard create ──────────────────────────────────────────────────────

async function handleCreate(interaction, db) {
  // Step 1: pick BUY or SELL
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('gtb:type:BUY').setLabel('BUY').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('gtb:type:SELL').setLabel('SELL').setStyle(ButtonStyle.Success),
  );

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x2b2d31)
        .setTitle('📋 Create Billboard')
        .setDescription('Are you looking to **buy** items, or **sell** items?'),
    ],
    components: [row],
    ephemeral: true,
  });
}

async function handleTypeSelect(interaction, db, customId) {
  const type = customId.split(':')[2]; // 'BUY' or 'SELL'

  // Check if user already has an active billboard of this type
  const existing = getActiveBillboard(db, interaction.guildId, interaction.user.id, type);
  if (existing) {
    await interaction.update({
      embeds: [
        new EmbedBuilder()
          .setColor(0xe74c3c)
          .setTitle('❌ Already Exists')
          .setDescription(`You already have an active **${type}** billboard.\nClose it first with \`/gt-billboard close\`.`),
      ],
      components: [],
    });
    return true;
  }

  // A double-click can race past the active-draft check above. Reuse the winning draft.
  let billboardId;
  try {
    billboardId = createBillboard(db, {
      guildId: interaction.guildId,
      discordUserId: interaction.user.id,
      type,
      negotiationMode: 'flexible',
      transactionMethod: 'trade',
    });
  } catch (err) {
    if (err?.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw err;
    const draft = getActiveBillboard(db, interaction.guildId, interaction.user.id, type);
    if (draft) {
      await interaction.update({
        embeds: [buildDraftEmbed(db, draft.id, type)],
        components: buildDraftComponents(db, draft.id, getListings(db, draft.id)),
      });
      return true;
    }

    // The initial schema enforced one row per owner/type, including closed rows.
    // Reuse that retired row as the next draft rather than exposing its SQLite constraint.
    const retired = db.prepare(`
      SELECT * FROM gt_billboards
      WHERE guild_id = ? AND discord_user_id = ? AND type = ? AND status IN ('closed', 'expired')
      LIMIT 1
    `).get(interaction.guildId, interaction.user.id, type);
    if (!retired) throw err;
    clearListings(db, retired.id);
    updateBillboard(db, retired.id, {
      status: 'draft', negotiation_mode: 'flexible', transaction_method: 'trade',
      world_name: null, world_note: null, channel_id: null, message_id: null,
    });
    billboardId = retired.id;
  }

  logEvent(db, { billboardId, eventType: 'billboard_created', actorDiscordId: interaction.user.id });

  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, type)],
    components: buildDraftComponents(db, billboardId, []),
  });
  return true;
}

// ── Draft builder UI ──────────────────────────────────────────────────────────

function buildDraftEmbed(db, billboardId, type) {
  const billboard = getBillboard(db, billboardId);
  const listings  = getListings(db, billboardId);

  const lines = listings.map((l, i) =>
    `**${i + 1}.** ${l.item_name}  ·  ${formatQuantity(l)}  ·  ${formatListingPrice(l)}`
  );

  const method = billboard.transaction_method === 'vending_machine' ? 'Vending Machine' : 'Trade';
  const neg    = billboard.negotiation_mode === 'flexible' ? 'Flexible' : 'Firm';
  const world  = billboard.world_name ? `\`${billboard.world_name}\`` : '_not set_';

  return new EmbedBuilder()
    .setColor(type === 'SELL' ? 0x2ecc71 : 0x3498db)
    .setTitle(`${type === 'SELL' ? '🟢' : '🔵'} ${type} Billboard — Draft`)
    .addFields(
      { name: 'Items', value: lines.length ? lines.join('\n') : '_No items added yet_', inline: false },
      { name: 'Method', value: method, inline: true },
      { name: 'Negotiation', value: neg, inline: true },
      { name: 'World', value: world, inline: true },
    )
    .setFooter({ text: `ID: ${billboardId}` });
}

function buildDraftComponents(db, billboardId, listings) {
  const canPublish = listings.length > 0;

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:add_item:${billboardId}`)
      .setLabel('Search & Add Item')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:world:${billboardId}`)
      .setLabel('Set Meeting World')
      .setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:method:vending_machine:${billboardId}`)
      .setLabel('Delivery: Vending Machine')
      .setStyle(getBillboard(db, billboardId).transaction_method === 'vending_machine' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:method:trade:${billboardId}`)
      .setLabel('Delivery: Trade')
      .setStyle(getBillboard(db, billboardId).transaction_method === 'trade' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:neg:flexible:${billboardId}`)
      .setLabel('Offers Welcome')
      .setStyle(getBillboard(db, billboardId).negotiation_mode === 'flexible' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:neg:firm:${billboardId}`)
      .setLabel('Price Is Firm')
      .setStyle(getBillboard(db, billboardId).negotiation_mode === 'firm' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:publish:${billboardId}`)
      .setLabel('Publish Billboard')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canPublish),
    new ButtonBuilder()
      .setCustomId(`gtb:cancel:${billboardId}`)
      .setLabel('🗑 Discard')
      .setStyle(ButtonStyle.Danger),
  );

  return [row1, row2, row3];
}

// ── Draft action handlers ─────────────────────────────────────────────────────

async function handleMethodSelect(interaction, db, customId) {
  const parts = customId.split(':');
  const method = parts[2];
  const billboardId = parts[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  updateBillboard(db, billboardId, { transaction_method: method });

  const listings = getListings(db, billboardId);
  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, billboard.type)],
    components: buildDraftComponents(db, billboardId, listings),
  });
  return true;
}

async function handleNegSelect(interaction, db, customId) {
  const parts = customId.split(':');
  const mode  = parts[2];
  const billboardId = parts[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  updateBillboard(db, billboardId, { negotiation_mode: mode });

  const listings = getListings(db, billboardId);
  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, billboard.type)],
    components: buildDraftComponents(db, billboardId, listings),
  });
  return true;
}

async function handleAddItemPrompt(interaction, db, customId) {
  const billboardId = customId.split(':')[2];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const modal = new ModalBuilder()
    .setCustomId(`gtb:modal:item_search:${billboardId}`)
    .setTitle('Search the Item Catalog')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('query')
          .setLabel('Item name or keyword')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setPlaceholder('e.g. dirt, diamond lock, lava seed'),
      ),
    );

  await interaction.showModal(modal);
  return true;
}

async function handleItemSearchSubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];
  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const results = searchItems(interaction.fields.getTextInputValue('query'));
  if (results.length === 0) {
    await interaction.reply({ content: 'No catalog items matched that search. Try a shorter keyword.', ephemeral: true });
    return true;
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`gtb:item_select:${billboardId}`)
    .setPlaceholder('Choose an item from the catalog')
    .addOptions(results.map(name => ({ label: name.slice(0, 100), value: name })));
  await interaction.reply({
    content: `Found ${results.length} matching item${results.length === 1 ? '' : 's'}.`,
    components: [new ActionRowBuilder().addComponents(menu)],
    ephemeral: true,
  });
  return true;
}

async function handleItemSelect(interaction, db, customId) {
  const billboardId = customId.split(':')[2];
  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const itemName = resolveItemName(interaction.values[0]);
  if (!itemName) {
    await interaction.reply({ content: 'That catalog item is no longer available. Search again.', ephemeral: true });
    return true;
  }
  await interaction.showModal(buildItemDetailsModal(billboardId, itemName));
  return true;
}

function buildItemDetailsModal(billboardId, itemName) {
  return new ModalBuilder()
    .setCustomId(`gtb:modal:item:${billboardId}`)
    .setTitle('Add Item to Billboard')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('item_name').setLabel('Catalog item').setStyle(TextInputStyle.Short)
          .setValue(itemName).setRequired(true),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('quantity').setLabel('Quantity (number, or "tons")').setStyle(TextInputStyle.Short)
          .setPlaceholder('e.g. 100 or tons').setRequired(true),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('price_amount').setLabel('Price amount (blank = open offer)').setStyle(TextInputStyle.Short)
          .setPlaceholder('e.g. 5').setRequired(false),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('price_currency').setLabel('Currency (WL, DL, or BGL; default WL)').setStyle(TextInputStyle.Short)
          .setPlaceholder('WL').setRequired(false).setMaxLength(3),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('note').setLabel('Note (optional)').setStyle(TextInputStyle.Short)
          .setRequired(false).setMaxLength(100),
      ),
    );
}

async function handleItemModalSubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) {
    await interaction.reply({ content: 'Billboard not found or not yours.', ephemeral: true });
    return true;
  }

  const value = id => {
    try {
      return interaction.fields.getTextInputValue(id);
    } catch {
      return null;
    }
  };
  const itemInput = value('item_name');
  const quantityInput = value('quantity');
  const amountInput = value('price_amount');
  const currencyInput = value('price_currency');
  if ([itemInput, quantityInput, amountInput, currencyInput].some(v => v === null)) {
    await interaction.reply({
      content: 'This item form is out of date. Close it, then use **Search & Add Item** again.',
      ephemeral: true,
    });
    return true;
  }

  const itemName = resolveItemName(itemInput);
  const qtyRaw = quantityInput.trim().toLowerCase();
  const amountRaw = amountInput.trim();
  const currencyRaw = currencyInput.trim().toUpperCase();
  const note = value('note')?.trim() || null;

  // Validate item name
  if (!itemName) {
    await interaction.reply({
      content: `❌ **${itemName}** is not a recognized Growtopia item. Check the spelling.`,
      ephemeral: true,
    });
    return true;
  }

  // Parse quantity
  const isTons   = qtyRaw === 'tons';
  const quantity = isTons ? null : parseInt(qtyRaw, 10);
  if (!isTons && (!Number.isInteger(quantity) || quantity <= 0)) {
    await interaction.reply({
      content: '❌ Quantity must be a positive number or "tons".',
      ephemeral: true,
    });
    return true;
  }

  const parsed = parseStructuredPrice(amountRaw, currencyRaw);
  if (!parsed) {
    await interaction.reply({
      content: '❌ Price must be a positive whole number. Currency must be WL, DL, or BGL.',
      ephemeral: true,
    });
    return true;
  }

  // Add listing
  const listings = getListings(db, billboardId);
  addListing(db, {
    billboardId,
    itemName,
    quantity,
    isTons,
    pricingMode:   parsed.mode,
    priceAmount:   parsed.amount ?? null,
    priceCurrency: parsed.currency ?? null,
    note,
    position: listings.length,
  });

  const updatedListings = getListings(db, billboardId);
  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, billboard.type)],
    components: buildDraftComponents(db, billboardId, updatedListings),
  });
  return true;
}

function parseStructuredPrice(amountRaw, currencyRaw) {
  if (!amountRaw) return { mode: 'open', amount: null, currency: null };
  if (!/^\d+$/.test(amountRaw)) return null;
  const amount = Number(amountRaw);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const currency = currencyRaw || 'WL';
  if (!['WL', 'DL', 'BGL'].includes(currency)) return null;
  return { mode: 'wl_per_item', amount, currency };
}

async function handleRemoveItem(interaction, db, customId) {
  const parts    = customId.split(':');
  const listingId   = parts[2];
  const billboardId = parts[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  removeListing(db, listingId);

  const listings = getListings(db, billboardId);
  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, billboard.type)],
    components: buildDraftComponents(db, billboardId, listings),
  });
  return true;
}

async function handleWorldPrompt(interaction, db, customId) {
  const billboardId = customId.split(':')[2];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const modal = new ModalBuilder()
    .setCustomId(`gtb:modal:world:${billboardId}`)
    .setTitle('Set World')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('world_name')
          .setLabel('World name')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setValue(billboard.world_name ?? '')
          .setPlaceholder('e.g. MYSHOP'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('world_note')
          .setLabel('Note / instructions (optional)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(billboard.world_note ?? '')
          .setPlaceholder('e.g. Vending machine at the entrance'),
      ),
    );

  await interaction.showModal(modal);
  return true;
}

async function handleWorldModalSubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) {
    await interaction.reply({ content: 'Billboard not found or not yours.', ephemeral: true });
    return true;
  }

  const worldName = interaction.fields.getTextInputValue('world_name').trim().toUpperCase();
  const worldNote = interaction.fields.getTextInputValue('world_note').trim() || null;

  updateBillboard(db, billboardId, { world_name: worldName, world_note: worldNote });

  const listings = getListings(db, billboardId);
  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, billboard.type)],
    components: buildDraftComponents(db, billboardId, listings),
  });
  return true;
}

async function handlePublish(interaction, db, customId) {
  const billboardId = customId.split(':')[1];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const listings = getListings(db, billboardId);
  if (listings.length === 0) {
    await interaction.reply({ content: '❌ Add at least one item before publishing.', ephemeral: true });
    return true;
  }

  publishBillboard(db, billboardId);
  logEvent(db, { billboardId, eventType: 'billboard_published', actorDiscordId: interaction.user.id });

  const updated = getBillboard(db, billboardId);
  const embed = buildPublicBillboardEmbed(updated, listings);

  // Post public billboard message in channel
  const msg = await interaction.channel.send({ embeds: [embed], components: buildPublicBillboardComponents(billboardId) });

  updateBillboard(db, billboardId, { channel_id: interaction.channelId, message_id: msg.id });

  await interaction.update({
    embeds: [
      new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('✅ Billboard Published!')
        .setDescription(`Your **${billboard.type}** billboard is now live.`),
    ],
    components: [],
  });
  return true;
}

async function handleCancelDraft(interaction, db, customId) {
  const billboardId = customId.split(':')[1];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  clearListings(db, billboardId);
  updateBillboard(db, billboardId, { status: 'closed' });

  await interaction.update({
    embeds: [
      new EmbedBuilder()
        .setColor(0x95a5a6)
        .setTitle('🗑 Billboard Discarded')
        .setDescription('Your draft billboard has been discarded.'),
    ],
    components: [],
  });
  return true;
}

// ── Public billboard embed ────────────────────────────────────────────────────

function buildPublicBillboardEmbed(billboard, listings) {
  const type   = billboard.type;
  const method = billboard.transaction_method === 'vending_machine' ? 'Vending Machine' : 'Trade';
  const neg    = billboard.negotiation_mode === 'flexible' ? 'Flexible' : 'Firm';
  const world  = billboard.world_name ? `\`${billboard.world_name}\`` : '_Not specified_';
  const note   = billboard.world_note ? `\n> ${billboard.world_note}` : '';

  const lines = listings.map(l => {
    const qty   = formatQuantity(l);
    const price = formatListingPrice(l);
    return `**${l.item_name}**\n  Stock: ${qty}  ·  ${price}${l.note ? `\n  _${l.note}_` : ''}`;
  });

  return new EmbedBuilder()
    .setColor(type === 'SELL' ? 0x2ecc71 : 0x3498db)
    .setTitle(`${type === 'SELL' ? '🟢 SELL' : '🔵 BUY'} — Growtopia Billboard`)
    .setDescription(`Owner: <@${billboard.discord_user_id}>`)
    .addFields(
      { name: 'Items', value: lines.join('\n\n'), inline: false },
      { name: 'Method', value: method, inline: true },
      { name: 'Negotiation', value: neg, inline: true },
      { name: 'World', value: world + note, inline: true },
    )
    .setFooter({ text: `ID: ${billboard.id}  ·  v${billboard.revision}` })
    .setTimestamp();
}

function buildPublicBillboardComponents(billboardId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`gtt:offer:${billboardId}`)
        .setLabel('Make Offer')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

// ── /gt-billboard my ─────────────────────────────────────────────────────────

async function handleMy(interaction, db) {
  const buy  = getActiveBillboard(db, interaction.guildId, interaction.user.id, 'BUY');
  const sell = getActiveBillboard(db, interaction.guildId, interaction.user.id, 'SELL');

  if (!buy && !sell) {
    await interaction.reply({ content: 'You have no active billboards.', ephemeral: true });
    return;
  }

  const fields = [];
  for (const b of [buy, sell].filter(Boolean)) {
    const listings = getListings(db, b.id);
    fields.push({
      name: `${b.type} — ${b.status.toUpperCase()}`,
      value: `Items: ${listings.length}  ·  Method: ${b.transaction_method}\nID: \`${b.id}\``,
    });
  }

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x2b2d31)
        .setTitle('Your Billboards')
        .addFields(fields),
    ],
    ephemeral: true,
  });
}

// ── /gt-billboard view ────────────────────────────────────────────────────────

async function handleView(interaction, db) {
  const id = interaction.options.getString('id', true).trim();
  const billboard = getBillboard(db, id);

  if (!billboard || billboard.guild_id !== interaction.guildId) {
    await interaction.reply({ content: '❌ Billboard not found.', ephemeral: true });
    return;
  }

  const listings = getListings(db, id);
  await interaction.reply({
    embeds: [buildPublicBillboardEmbed(billboard, listings)],
    components: billboard.status === 'active' ? buildPublicBillboardComponents(id) : [],
    ephemeral: true,
  });
}

// ── /gt-billboard close / pause / resume ─────────────────────────────────────

async function handleClose(interaction, db) {
  await handleStatusChange(interaction, db, 'closed');
}

async function handlePause(interaction, db) {
  await handleStatusChange(interaction, db, 'paused');
}

async function handleResume(interaction, db) {
  await handleStatusChange(interaction, db, 'active');
}

async function handleStatusChange(interaction, db, newStatus) {
  const buy  = getActiveBillboard(db, interaction.guildId, interaction.user.id, 'BUY');
  const sell = getActiveBillboard(db, interaction.guildId, interaction.user.id, 'SELL');
  const candidates = [buy, sell].filter(Boolean);

  if (candidates.length === 0) {
    await interaction.reply({ content: 'You have no active billboards.', ephemeral: true });
    return;
  }

  if (candidates.length === 1) {
    updateBillboard(db, candidates[0].id, { status: newStatus });
    await interaction.reply({
      content: `✅ Billboard **${candidates[0].type}** is now **${newStatus}**.`,
      ephemeral: true,
    });
    return;
  }

  // Both exist — ask which one
  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`gtb:status:${newStatus}`)
      .setPlaceholder('Select billboard')
      .addOptions(candidates.map(b => ({ label: `${b.type} — ${b.id.slice(0, 8)}`, value: b.id }))),
  );

  await interaction.reply({ content: 'Which billboard?', components: [row], ephemeral: true });
}

// ── /gt-transaction view / cancel ─────────────────────────────────────────────

async function handleTransactionView(interaction, db) {
  await interaction.reply({ content: '🔧 Transaction view — coming in Phase 4.', ephemeral: true });
}

async function handleTransactionCancel(interaction, db) {
  await interaction.reply({ content: '🔧 Transaction cancel — coming in Phase 4.', ephemeral: true });
}

// ── Phase 4 stubs ─────────────────────────────────────────────────────────────

async function handleAcceptOffer(interaction, db, customId) {
  await interaction.reply({ content: '🔧 Accept — coming in Phase 4.', ephemeral: true });
  return true;
}

async function handleRejectOffer(interaction, db, customId) {
  await interaction.reply({ content: '🔧 Reject — coming in Phase 4.', ephemeral: true });
  return true;
}

async function handleCounterOffer(interaction, db, customId) {
  await interaction.reply({ content: '🔧 Counter-offer — coming in Phase 4.', ephemeral: true });
  return true;
}

async function handleCounterModalSubmit(interaction, db, customId) {
  await interaction.reply({ content: '🔧 Counter submit — coming in Phase 4.', ephemeral: true });
  return true;
}
