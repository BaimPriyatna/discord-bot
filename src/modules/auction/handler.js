import {
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
} from 'discord.js';
import { AUCTION_CONFIG } from './core/config.js';
import { createAuctionContext } from './core/pool.js';
import { createAuctionRunner } from './runner.js';
import { createDiscordNotifier } from './discord-notifier.js';
import { createBoardRenderer } from './renderer/board-renderer.js';
import { buildPayload } from './messages.js';
import { setMessageId } from './persistence.js';
import { parseWholeNumber } from '../../shared/numbers.js';

const num = n => Number(n).toLocaleString('en-US');
const signed = n => (n > 0 ? `+${n}` : String(n));

export const commands = [
  new SlashCommandBuilder()
    .setName('auction')
    .setDescription('Open a Magic Auction room: hidden bids, one winner takes the whole board')
    .addStringOption(o => {
      o.setName('tier').setDescription('Room tier (default: bronze)');
      for (const [name, t] of Object.entries(AUCTION_CONFIG.tiers)) {
        o.addChoices({
          name: `${name[0].toUpperCase()}${name.slice(1)} (board ${num(t.valueBand[0])}–${num(t.valueBand[1])})`,
          value: name,
        });
      }
      return o;
    }),
].map(c => c.toJSON());

// The runner is shared by the command, the component handlers and recovery.
let runner = null;

/** Test hook: inject a runner (with a fake clock/notifier). */
export function __setRunner(instance) {
  runner = instance;
}

function ensureRunner(client, db) {
  if (!runner) {
    const ctx = createAuctionContext();
    const notifier = createDiscordNotifier({
      client, db, getRunner: () => runner, boardRenderer: createBoardRenderer({ ctx }),
    });
    runner = createAuctionRunner({ db, ctx, notifier });
  }
  return runner;
}

const playerOf = interaction => ({
  discordUserId: interaction.user.id,
  name: interaction.member?.displayName ?? interaction.user.username,
});

const say = (interaction, content) => interaction.reply({ content, ephemeral: true });

export async function handleCommand(interaction, db) {
  if (interaction.commandName !== 'auction') return;

  if (interaction.channel?.isThread?.()) {
    await say(interaction, 'Run `/auction` in a regular text channel, not inside a thread.');
    return;
  }

  const r = ensureRunner(interaction.client, db);
  const res = r.createLobby({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    creator: playerOf(interaction),
    tier: interaction.options.getString('tier') ?? 'bronze',
  });
  if (!res.ok) {
    await say(interaction, res.error);
    return;
  }

  const message = await interaction.reply({ ...buildPayload(r.getView(res.auctionId, null)), fetchReply: true });
  setMessageId(db, res.auctionId, message.id);
}

function nextMinimumBid(view) {
  const { you } = view.auction;
  return you.bid === 0 ? view.tierConfig.openingBid : you.bid + view.tierConfig.minRaiseIncrement;
}

function statusText(view, balance) {
  const { you } = view.auction;
  const when = view.stage === 'bidding'
    ? `bidding closes <t:${Math.floor(view.deadlineMs / 1000)}:R>`
    : `next reveal <t:${Math.floor(view.deadlineMs / 1000)}:R>`;
  return [
    '**Your status**',
    `Current bid: ${you.bid > 0 ? `\`${num(you.bid)}\`` : 'none yet'}`,
    `Free chips: \`${num(balance)}\``,
    `Luck (private): \`${signed(you.luck)}\``,
    you.hasBidThisRound ? 'This round: **bid submitted**' : `Next minimum bid: \`${num(nextMinimumBid(view))}\``,
    `Round ${view.round}/${view.totalRounds} · ${when}`,
  ].join('\n');
}

function bidModal(view) {
  return new ModalBuilder()
    .setCustomId(`auction:bidmodal:${view.id}`)
    .setTitle('Place your bid')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('amount')
          .setLabel(`Bid in chips (minimum ${num(nextMinimumBid(view))})`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(String(nextMinimumBid(view)))
          .setRequired(true)
          .setMaxLength(12)
      )
    );
}

export async function handleComponent(interaction, client, db) {
  const customId = interaction.customId ?? '';
  if (!customId.startsWith('auction:')) return false;

  const [, action, auctionId] = customId.split(':');
  const r = ensureRunner(client, db);
  const userId = interaction.user.id;

  if (action === 'join') {
    const res = await r.join(auctionId, playerOf(interaction));
    await say(interaction, res.ok
      ? `You joined the auction. Your Luck for this auction: \`${signed(res.luck)}\` (only you can see this).`
      : res.error);
    return true;
  }

  if (action === 'start') {
    const res = await r.startNow(auctionId, userId);
    await say(interaction, res.ok ? 'Starting the auction now.' : res.error);
    return true;
  }

  if (action === 'bid' || action === 'mine') {
    const view = r.getView(auctionId, userId);
    if (!view || view.kind !== 'auction' || view.status !== 'active') {
      await say(interaction, 'This auction is not running.');
      return true;
    }
    if (!view.auction.you) {
      await say(interaction, 'You are not part of this auction.');
      return true;
    }
    if (action === 'bid') {
      if (view.stage !== 'bidding') {
        await say(interaction, 'Bidding is not open right now. Wait for the next reveal.');
        return true;
      }
      if (view.auction.you.hasBidThisRound) {
        await say(interaction, 'You have already submitted one bid this round. Wait for the next reveal.');
        return true;
      }
      await interaction.showModal(bidModal(view));
      return true;
    }

    const balance = db
      .prepare('SELECT balance FROM users WHERE guild_id = ? AND discord_user_id = ?')
      .get(view.guildId, userId)?.balance ?? 0;
    await say(interaction, statusText(view, balance));
    return true;
  }

  if (action === 'bidmodal') {
    const amount = parseWholeNumber(interaction.fields.getTextInputValue('amount'));
    if (!Number.isInteger(amount) || amount <= 0) {
      await say(interaction, 'Enter a whole number of chips.');
      return true;
    }
    const res = await r.bid(auctionId, userId, amount);
    await say(interaction, res.ok
      ? `Bid placed: \`${num(res.amount)}\` chips (\`${num(res.delta)}\` newly held). Free chips: \`${num(res.balanceAfter)}\`. Bids stay hidden until the auction ends.`
      : res.error);
    return true;
  }

  return false;
}

export async function onReady(client, db) {
  const r = ensureRunner(client, db);
  const { resumed, cancelled } = await r.recover();
  if (resumed.length > 0 || cancelled.length > 0) {
    console.log(`[auction] Recovery: resumed ${resumed.length}, cancelled and refunded ${cancelled.length}.`);
  }
}
