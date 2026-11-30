import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { AUCTION_CONFIG } from '../auction/core/config.js';
import { createAuctionContext } from '../auction/core/pool.js';
import { getOrCreateUser } from '../../shared/transactions.js';
import { parseWholeNumber } from '../../shared/numbers.js';
import { getStash, getStashItem, sellFromStash } from './database.js';

const num = n => Number(n).toLocaleString('en-US');
const { sellRate, pageSize } = AUCTION_CONFIG.stash;

let pool = null;
/** Item definition by id; the placeholder pool today, the authored item table later. */
function describeItem(itemId) {
  pool ??= createAuctionContext().pool;
  const def = pool.byId.get(itemId);
  return def
    ? { name: def.name, rarity: def.rarity, value: def.value }
    : { name: itemId, rarity: 'unknown', value: 0 };
}

export const commands = [
  new SlashCommandBuilder()
    .setName('stash')
    .setDescription('View your item stash and sell items for chips'),
].map(c => c.toJSON());

/** Pure: embed and controls for one page of a stash. */
export function buildStashPayload(rows, page = 0, size = pageSize) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  const slice = rows.slice(current * size, (current + 1) * size);

  const embed = new EmbedBuilder().setColor(0x3498db).setTitle('Your Stash');
  if (rows.length === 0) {
    embed.setDescription('Your stash is empty. Win an auction to fill it.');
    return { embeds: [embed], components: [] };
  }

  const totalValue = rows.reduce((s, r) => s + describeItem(r.itemId).value * r.quantity, 0);
  embed
    .setDescription(slice.map(r => {
      const d = describeItem(r.itemId);
      const locked = r.reserved > 0 ? ` (${r.reserved} locked)` : '';
      return `**${d.name}** ×${r.quantity}${locked} · ${d.rarity} · \`${num(d.value)}\` each`;
    }).join('\n'))
    .setFooter({ text: `Page ${current + 1}/${pages} · total value ${num(totalValue)} chips · sells for ${Math.round(sellRate * 100)}% of value` });

  const components = [];
  const sellable = slice.filter(r => r.available > 0 && describeItem(r.itemId).value > 0);
  if (sellable.length > 0) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('stash:select')
        .setPlaceholder('Pick an item to sell')
        .addOptions(sellable.map(r => {
          const d = describeItem(r.itemId);
          return {
            label: `${d.name} (×${r.available})`.slice(0, 100),
            value: r.itemId,
            description: `${d.rarity} · ${num(d.value)} each`.slice(0, 100),
          };
        }))
    ));
  }
  if (pages > 1) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`stash:page:${current - 1}`).setLabel('Previous')
        .setStyle(ButtonStyle.Secondary).setDisabled(current === 0),
      new ButtonBuilder().setCustomId(`stash:page:${current + 1}`).setLabel('Next')
        .setStyle(ButtonStyle.Secondary).setDisabled(current >= pages - 1),
    ));
  }
  return { embeds: [embed], components };
}

const accountOf = (db, interaction) => getOrCreateUser(db, interaction.guildId, interaction.user.id);

export async function handleCommand(interaction, db) {
  if (interaction.commandName !== 'stash') return;
  const user = accountOf(db, interaction);
  await interaction.reply({ ...buildStashPayload(getStash(db, user.id)), ephemeral: true });
}

function parseQuantity(raw, available) {
  const text = String(raw).trim().toLowerCase();
  if (text === 'all' || text === 'max') return available;
  return parseWholeNumber(text);
}

export async function handleComponent(interaction, client, db) {
  const customId = interaction.customId ?? '';
  if (!customId.startsWith('stash:')) return false;

  const user = accountOf(db, interaction);
  const [, action, arg] = customId.split(':');

  if (action === 'page') {
    await interaction.update(buildStashPayload(getStash(db, user.id), Number(arg)));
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
        .setCustomId(`stash:sell:${itemId}`)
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

  if (action === 'sell') {
    const itemId = arg;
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
