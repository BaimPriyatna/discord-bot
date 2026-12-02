import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ContainerBuilder, SectionBuilder,
  TextDisplayBuilder, SeparatorBuilder, MessageFlags,
} from 'discord.js';
import { AUCTION_CONFIG } from '../auction/core/config.js';
import { createAuctionContext, RARITIES } from '../auction/core/pool.js';
import { getOrCreateUser } from '../../shared/transactions.js';
import { getEmoji } from '../../shared/emojis.js';
import { parseWholeNumber } from '../../shared/numbers.js';
import { getStash, getStashItem, sellFromStash } from './database.js';

const num = n => Number(n).toLocaleString('en-US');
const { sellRate, pageSize } = AUCTION_CONFIG.stash;

let pool = null;
const getPool = () => (pool ??= createAuctionContext().pool);

/** Item definition by id, from the auction pool (authored items + legacy placeholder ids). */
function describeItem(itemId) {
  const def = getPool().byId.get(itemId);
  return def
    ? { name: def.name, rarity: def.rarity, value: def.value, width: def.width, height: def.height }
    : { name: itemId, rarity: 'common', value: 0, width: 1, height: 1 };
}

export const commands = [
  new SlashCommandBuilder()
    .setName('stash')
    .setDescription('View your item stash and sell items for chips'),
].map(c => c.toJSON());

const FALLBACK_BADGE = { common: '⬜', uncommon: '🟩', rare: '🟦', epic: '🟪', legendary: '🟧', mythic: '🟥' };

/** Rarity badge: the uploaded `rarity_<rarity>` (or `<rarity>`) emoji, else a coloured square. */
const rarityBadge = rarity =>
  getEmoji(`rarity_${rarity}`) || getEmoji(rarity) || FALLBACK_BADGE[rarity] || '⬛';

/** Item icon: the uploaded `item_<id>` (or `<id>`) emoji, else a neutral box. */
const itemIcon = itemId => getEmoji(`item_${itemId}`) || getEmoji(itemId) || '📦';

const rarityRank = r => RARITIES.indexOf(r);

/** Sort options of the stash select menu. Each comparator gets two { row, d } entries. */
export const SORTS = {
  id: { label: 'Item ID', cmp: (a, b) => a.row.itemId.localeCompare(b.row.itemId) },
  name: { label: 'Name', cmp: (a, b) => a.d.name.localeCompare(b.d.name) },
  rarity: { label: 'Rarity', cmp: (a, b) => rarityRank(b.d.rarity) - rarityRank(a.d.rarity) },
  value: { label: 'Value', cmp: (a, b) => b.d.value - a.d.value },
  quantity: { label: 'Quantity', cmp: (a, b) => b.row.quantity - a.row.quantity },
};
const sortKey = key => (key in SORTS ? key : 'id');

const flagsV2 = MessageFlags.IsComponentsV2;
const flagsV2Ephemeral = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

const text = content => new TextDisplayBuilder().setContent(content);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

function clampPage(page, count, size) {
  const pages = Math.max(1, Math.ceil(count / size));
  return { pages, current: Math.min(Math.max(0, Number(page) || 0), pages - 1) };
}

/** Pure: the ◀ 1/N ▶ row; `idOf(page)` builds the custom id of the target page. */
function pagerRow(current, pages, idOf) {
  return new ActionRowBuilder().addComponents(
    button(idOf(current - 1), '◀', ButtonStyle.Secondary, current === 0),
    button(`stash:noop:${idOf(current)}`, `${current + 1}/${pages}`, ButtonStyle.Secondary, true),
    button(idOf(current + 1), '▶', ButtonStyle.Secondary, current >= pages - 1),
  );
}

/** Pure: one line — rarity badge, item icon, name, price (+ ×quantity in the stash). */
function itemLine(itemId, d, quantity) {
  const price = `\`${num(d.value)}\` ${getEmoji('chip', '🪙')}`;
  const qty = quantity == null ? '' : ` · ×${quantity}`;
  return `${rarityBadge(d.rarity)} ${itemIcon(itemId)} **${d.name}** · ${price}${qty}`;
}

/** Pure: stash page, sorted. `owner` is shown in the title (a mention string). */
export function buildStashPayload(rows, { page = 0, sort = 'id', owner = 'Your', ownerId = '', size = pageSize } = {}) {
  const key = sortKey(sort);
  // Embed ownerId in nav custom IDs so only the owner can interact; omit if not set.
  const ownerSuffix = ownerId ? `:${ownerId}` : '';
  const entries = rows.map(row => ({ row, d: describeItem(row.itemId) })).sort(SORTS[key].cmp);
  const { pages, current } = clampPage(page, entries.length, size);
  const slice = entries.slice(current * size, (current + 1) * size);
  const canSell = slice.some(e => e.row.available > 0 && e.d.value > 0);

  const container = new ContainerBuilder().setAccentColor(0x3498db)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text(`## ${getEmoji('stash_logo', '🎒')} ${owner}'s Stash`))
        .setButtonAccessory(button(`stash:cat:${current}:${key}${ownerSuffix}`, '?')),
      new SectionBuilder()
        .addTextDisplayComponents(text('Sell items for chips'))
        .setButtonAccessory(button(`stash:sellmenu:${current}:${key}${ownerSuffix}`, 'Sell', ButtonStyle.Success, !canSell)),
    )
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`stash:sort${ownerSuffix}`)
        .setPlaceholder(`Sort by ${SORTS[key].label}`)
        .addOptions(Object.entries(SORTS).map(([value, { label }]) => ({
          label: `Sort by ${label}`, value, default: value === key,
        }))),
    ))
    .addSeparatorComponents(new SeparatorBuilder());

  if (entries.length === 0) {
    container.addTextDisplayComponents(text('Your stash is empty. Win an auction to fill it.'));
    return { components: [container], flags: flagsV2 };
  }

  container
    .addTextDisplayComponents(text(slice.map(e => itemLine(e.row.itemId, e.d, e.row.quantity)).join('\n')))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(pagerRow(current, pages, n => `stash:page:${n}:${key}${ownerSuffix}`));
  return { components: [container], flags: flagsV2 };
}

/** Pure: every item definition the bot knows, cheapest first, paged. */
/** `back` is the stash page/sort the ← Back button returns to. */
export function buildCatalogPayload(page = 0, { page: backPage = 0, sort: backSort = 'id', ownerId = '' } = {}, size = pageSize) {
  backSort = sortKey(backSort);
  const ownerSuffix = ownerId ? `:${ownerId}` : '';
  const defs = [...getPool().definitions].sort((a, b) => a.value - b.value || a.id.localeCompare(b.id));
  const { pages, current } = clampPage(page, defs.length, size);
  const slice = defs.slice(current * size, (current + 1) * size);

  const container = new ContainerBuilder().setAccentColor(0x9b59b6)
    .addTextDisplayComponents(text(`## 📖 Item Catalog\n**${defs.length}** items exist in the bot`))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text(slice.map(d => itemLine(d.id, d)).join('\n')))
    .addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(pagerRow(current, pages, n => `stash:catpage:${n}:${backPage}:${backSort}${ownerSuffix}`))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      button(`stash:page:${backPage}:${backSort}${ownerSuffix}`, '← Back', ButtonStyle.Primary),
    ));
  return { components: [container], flags: flagsV2 };
}

/** Pure: item picker of the Sell button — sellable stacks on the shown page, same order. */
export function buildSellMenu(rows, { page = 0, sort = 'id', size = pageSize } = {}) {
  const key = sortKey(sort);
  const entries = rows.map(row => ({ row, d: describeItem(row.itemId) })).sort(SORTS[key].cmp);
  const { current } = clampPage(page, entries.length, size);
  const sellable = entries.slice(current * size, (current + 1) * size)
    .filter(e => e.row.available > 0 && e.d.value > 0);
  if (sellable.length === 0) return null;
  return {
    content: 'Which item do you want to sell?',
    components: [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('stash:select')
        .setPlaceholder('Pick an item to sell')
        .addOptions(sellable.map(({ row, d }) => ({
          label: `${d.name} (×${row.available})`.slice(0, 100),
          value: row.itemId,
          description: `${d.rarity} · ${num(d.value)} each`.slice(0, 100),
        }))),
    )],
  };
}

const accountOf = (db, interaction) => getOrCreateUser(db, interaction.guildId, interaction.user.id);

export async function handleCommand(interaction, db) {
  if (interaction.commandName !== 'stash') return;
  const user = accountOf(db, interaction);
  await interaction.reply({
    ...buildStashPayload(getStash(db, user.id), {
      owner: `<@${interaction.user.id}>`,
      ownerId: interaction.user.id,
    }),
    flags: flagsV2,
  });
}

function parseQuantity(raw, available) {
  const text = String(raw).trim().toLowerCase();
  if (text === 'all' || text === 'max') return available;
  return parseWholeNumber(text);
}

export async function handleComponent(interaction, client, db) {
  const customId = interaction.customId ?? '';
  if (!customId.startsWith('stash:')) return false;

  const parts = customId.split(':');
  const [, action] = parts;

  // Navigation actions embed the owner's Discord user ID as the last segment (optional).
  // If present and belongs to a different user, reject the interaction.
  const navActions = new Set(['page', 'sort', 'cat', 'catpage', 'noop', 'sellmenu']);
  let ownerId = interaction.user.id;

  if (navActions.has(action)) {
    const last = parts[parts.length - 1];
    // Snowflakes are numeric strings 17-20 digits; treat as ownerId only if it looks like one.
    if (/^\d{17,20}$/.test(last)) {
      ownerId = last;
      if (ownerId !== interaction.user.id) {
        await interaction.reply({ content: 'This stash belongs to someone else.', ephemeral: true });
        return true;
      }
    }
  }

  const owner = `<@${ownerId}>`;
  const user = accountOf(db, interaction);
  // For nav, resolve the owner's DB user (may differ from interacting user in future /stash @user).
  const ownerDbUser = ownerId === interaction.user.id
    ? user
    : db.prepare('SELECT * FROM users WHERE guild_id = ? AND discord_user_id = ?').get(interaction.guildId, ownerId);

  if (action === 'noop') {
    await interaction.deferUpdate();
    return true;
  }

  if (action === 'page') {
    const page = parts[2];
    const sort = parts[3];
    await interaction.update(buildStashPayload(
      ownerDbUser ? getStash(db, ownerDbUser.id) : [],
      { page: Number(page), sort, owner, ownerId },
    ));
    return true;
  }

  if (action === 'sort') {
    await interaction.update(buildStashPayload(
      ownerDbUser ? getStash(db, ownerDbUser.id) : [],
      { sort: interaction.values[0], owner, ownerId },
    ));
    return true;
  }

  if (action === 'sellmenu') {
    const page = parts[2];
    const sort = parts[3];
    const menu = buildSellMenu(
      ownerDbUser ? getStash(db, ownerDbUser.id) : [],
      { page: Number(page), sort },
    );
    await interaction.reply({ ...(menu ?? { content: 'Nothing to sell on this page.' }), ephemeral: true });
    return true;
  }

  if (action === 'cat') {
    const page = parts[2];
    const sort = parts[3];
    await interaction.update(buildCatalogPayload(0, { page: Number(page), sort, ownerId }));
    return true;
  }

  if (action === 'catpage') {
    const page = parts[2];
    const backPage = parts[3];
    const backSort = parts[4];
    await interaction.update(buildCatalogPayload(Number(page), { page: Number(backPage), sort: backSort, ownerId }));
    return true;
  }

  if (action === 'select') {
    const itemId = interaction.values[0];
    const row = getStashItem(db, user.id, itemId);
    const d = describeItem(itemId);
    if (!row || row.available < 1) {
      await interaction.reply({ content: 'You no longer have that item available.', ephemeral: true });
      return true;
    }
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(`stash:sellmodal:${itemId}`)
        .setTitle(`Sell ${d.name}`.slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('quantity')
            .setLabel(`Quantity (1-${row.available}, or "all")`.slice(0, 45))
            .setStyle(TextInputStyle.Short)
            .setValue('1')
            .setRequired(true)
            .setMaxLength(10)
        ))
    );
    return true;
  }

  if (action === 'sellmodal') {
    const itemId = parts[2];
    const d = describeItem(itemId);
    const row = getStashItem(db, user.id, itemId);
    const quantity = parseQuantity(interaction.fields.getTextInputValue('quantity'), row?.available ?? 0);

    if (d.value <= 0) {
      await interaction.reply({ content: 'That item cannot be sold.', ephemeral: true });
      return true;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      await interaction.reply({ content: 'Enter a whole number of items, or "all".', ephemeral: true });
      return true;
    }

    const sale = sellFromStash(db, {
      guildId: interaction.guildId,
      userId: user.id,
      itemId,
      quantity,
      unitValue: d.value,
      sellRate,
      interactionId: interaction.id,
    });

    await interaction.reply({
      content: sale.ok
        ? `Sold ${quantity}× **${d.name}** for \`${num(sale.payout)}\` chips. Balance: \`${num(sale.balanceAfter)}\`.`
        : sale.error,
      ephemeral: true,
    });
    return true;
  }

  return false;
}

export async function onReady() {}
