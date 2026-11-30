import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { searchItems, isValidItem, getCatalogInfo } from './catalog/item-search.js';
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

export const commands = [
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

// ── Command router ────────────────────────────────────────────────────────────

export async function handleCommand(interaction, db) {
  const { commandName } = interaction;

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
    if (id.startsWith('gtt:ob:sel:'))    return handleListingSelect(interaction, db, id);
  }

  if (interaction.isModalSubmit()) {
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
  const info = getCatalogInfo();
  console.log(`[gt-billboard] Catalog: ${info.count} items (source: ${info.source ?? 'wiki'})`);
}

// ── Autocomplete ──────────────────────────────────────────────────────────────

export async function handleAutocomplete(interaction) {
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

  // Create draft billboard
  const billboardId = createBillboard(db, {
    guildId: interaction.guildId,
    discordUserId: interaction.user.id,
    type,
    negotiationMode: 'flexible',
    transactionMethod: 'trade',
  });

  logEvent(db, { billboardId, eventType: 'billboard_created', actorDiscordId: interaction.user.id });

  await interaction.update({
    embeds: [buildDraftEmbed(db, billboardId, type)],
    components: buildDraftComponents(billboardId, []),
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

function buildDraftComponents(billboardId, listings) {
  const canPublish = listings.length > 0;

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:add_item:${billboardId}`)
      .setLabel('+ Add Item')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:world:${billboardId}`)
      .setLabel('Set World')
      .setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:method:vending_machine:${billboardId}`)
      .setLabel('Vending Machine')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:method:trade:${billboardId}`)
      .setLabel('Trade')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:neg:flexible:${billboardId}`)
      .setLabel('Flexible')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`gtb:neg:firm:${billboardId}`)
      .setLabel('Firm')
      .setStyle(ButtonStyle.Secondary),
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`gtb:publish:${billboardId}`)
      .setLabel('✅ Publish')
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
    components: buildDraftComponents(billboardId, listings),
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
    components: buildDraftComponents(billboardId, listings),
  });
  return true;
}

async function handleAddItemPrompt(interaction, db, customId) {
  const billboardId = customId.split(':')[2];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) return false;

  const modal = new ModalBuilder()
    .setCustomId(`gtb:modal:item:${billboardId}`)
    .setTitle('Add Item to Billboard')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('item_name')
          .setLabel('Item name (exact, from catalog)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setPlaceholder('e.g. Dirt, Diamond Lock, Lava Seed'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('quantity')
          .setLabel('Quantity (number, or type "tons")')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setPlaceholder('e.g. 100 or tons'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('pricing')
          .setLabel('Price (e.g. 5 WL/item, 2 items/WL, open)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setPlaceholder('5 WL/item  |  2/WL  |  open'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('note')
          .setLabel('Note (optional)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(100),
      ),
    );

  await interaction.showModal(modal);
  return true;
}

async function handleItemModalSubmit(interaction, db, customId) {
  const billboardId = customId.split(':')[3];

  const billboard = getBillboard(db, billboardId);
  if (!billboard || billboard.discord_user_id !== interaction.user.id) {
    await interaction.reply({ content: 'Billboard not found or not yours.', ephemeral: true });
    return true;
  }

  const itemName  = interaction.fields.getTextInputValue('item_name').trim();
  const qtyRaw    = interaction.fields.getTextInputValue('quantity').trim().toLowerCase();
  const pricingRaw = interaction.fields.getTextInputValue('pricing').trim().toLowerCase();
  const note      = interaction.fields.getTextInputValue('note').trim() || null;

  // Validate item name
  if (!isValidItem(itemName)) {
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

  // Parse pricing
  const parsed = parsePricing(pricingRaw);
  if (!parsed) {
    await interaction.reply({
      content: '❌ Could not parse price. Use formats like `5 WL/item`, `2/WL`, or `open`.',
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
    components: buildDraftComponents(billboardId, updatedListings),
  });
  return true;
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
    components: buildDraftComponents(billboardId, listings),
  });
  return true;
}

async function handleWorldPrompt(interaction, db, customId) {
  const billboardId = customId.split(':')[1];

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
    components: buildDraftComponents(billboardId, listings),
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

// ── Pricing parser ────────────────────────────────────────────────────────────

/**
 * Parse a free-text pricing string into a structured object.
 * Supported formats:
 *   "5 WL/item" | "5 DL/item" | "5 BGL/item"  -> { mode: 'wl_per_item', amount: 5, currency: 'WL' }
 *   "2/WL" | "2 items/WL"                      -> { mode: 'per_wl', amount: 2 }
 *   "open"                                      -> { mode: 'open' }
 * @param {string} raw
 * @returns {{ mode: string, amount?: number, currency?: string }|null}
 */
function parsePricing(raw) {
  const s = raw.trim().toLowerCase();

  if (s === 'open' || s === 'open offer') return { mode: 'open' };

  // e.g. "5 wl/item" "5 dl/item" "5 bgl/item"
  const perItemMatch = s.match(/^(\d+)\s*(wl|dl|bgl)\s*\/\s*item$/);
  if (perItemMatch) {
    return {
      mode:     'wl_per_item',
      amount:   parseInt(perItemMatch[1], 10),
      currency: perItemMatch[2].toUpperCase(),
    };
  }

  // e.g. "2/wl" "2 items/wl" "2 item/wl"
  const perWLMatch = s.match(/^(\d+)\s*(?:items?)?\s*\/\s*wl$/);
  if (perWLMatch) {
    return {
      mode:   'per_wl',
      amount: parseInt(perWLMatch[1], 10),
    };
  }

  return null;
}
