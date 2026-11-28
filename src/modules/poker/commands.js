import {
  SlashCommandBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import { getOrCreateUser, claimDaily } from '../../shared/transactions.js';
import { nowUnix } from '../../shared/database.js';
import { getEmoji } from '../../shared/emojis.js';
import { formatNumber } from './modes/cash-game/buy-in.js';
import { validateTableOptions } from './modes/cash-game/cash-table.js';

// Store pending /start options per interaction ID briefly until modal submission.
const pendingStartOptions = new Map();

export function takePendingStartOptions(key) {
  const opts = pendingStartOptions.get(key) ?? {};
  pendingStartOptions.delete(key);
  return opts;
}

export const COMMAND_DEFINITIONS = [
  new SlashCommandBuilder()
    .setName('poker')
    .setDescription('Create a new Texas Hold\'em Cash Game table')
    .addIntegerOption(o => o.setName('small_blind').setDescription('Small blind (default 10)').setMinValue(1))
    .addIntegerOption(o => o.setName('big_blind').setDescription('Big blind (default 20)').setMinValue(2))
    .addIntegerOption(o => o.setName('min_buy_in').setDescription('Minimum buy-in (default 200)').setMinValue(2))
    .addIntegerOption(o => o.setName('max_buy_in').setDescription('Maximum buy-in (default 2000)').setMinValue(2))
    .addIntegerOption(o => o.setName('max_players').setDescription('Max players 2-6 (default 6)').setMinValue(2).setMaxValue(6))
    .addIntegerOption(o => o.setName('turn_timeout').setDescription('Turn timeout 10-120s (default 30)').setMinValue(10).setMaxValue(120)),
  new SlashCommandBuilder()
    .setName('daily')
    .setDescription('Claim your daily free chips'),
  new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Check your chip balance in this server'),
  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Top 10 chip holders in this server'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show Texas Hold\'em bot guide'),
].map(c => c.toJSON());

export async function handleSlashCommand(interaction, db) {
  if (!interaction.guildId) {
    await interaction.reply({ content: 'This bot can only be used inside a server.', ephemeral: true });
    return;
  }

  const guildId = interaction.guildId;
  const discordUserId = interaction.user.id;
  const now = nowUnix();

  switch (interaction.commandName) {
    case 'balance': {
      const user = getOrCreateUser(db, guildId, discordUserId, now);
      const chip = getEmoji('chip', 'chips');
      await interaction.reply(
        `<@${discordUserId}>, your balance is **${formatNumber(user.balance)}** ${chip}.`
      );
      return;
    }

    case 'leaderboard': {
      const rows = db
        .prepare('SELECT discord_user_id, balance FROM users WHERE guild_id = ? ORDER BY balance DESC, id ASC LIMIT 10')
        .all(guildId);
      const chip = getEmoji('chip', 'chips');
      const trophy = getEmoji('trophy_pot', '🏆');
      if (rows.length === 0) {
        await interaction.reply({ content: 'No players found in this server yet.', ephemeral: true });
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = [
        `${trophy ? `${trophy} ` : ''}**CHIP LEADERBOARD — TOP ${rows.length}**`,
        '',
        ...rows.map((r, i) => {
          const rank = medals[i] ?? `**${i + 1}.**`;
          return `${rank} <@${r.discord_user_id}> — **${formatNumber(r.balance)}** ${chip}`;
        }),
      ];
      await interaction.reply({ content: lines.join('\n') });
      return;
    }

    case 'daily': {
      const res = claimDaily(db, guildId, discordUserId, interaction.id, now);
      if (res.ok) {
        const chip = getEmoji('chip', 'chips');
        const chest = getEmoji('daily_chest');
        await interaction.reply(
          `${chest ? `${chest} ` : ''}<@${discordUserId}> claimed **+${formatNumber(res.reward)}** ${chip}! New balance: **${formatNumber(res.balanceAfter)}** ${chip}.`
        );
      } else if (res.reason === 'cooldown') {
        const sand = getEmoji('hourglass');
        const prefix = sand ? `${sand} ` : '';
        await interaction.reply(
          `${prefix}<@${discordUserId}>, your daily reward will be available <t:${res.nextClaimAt}:R>.`
        );
      } else {
        await interaction.reply({ content: res.error ?? 'Could not process daily claim.', ephemeral: true });
      }
      return;
    }

    case 'help': {
      await interaction.reply([
        '**Game Bot — Quick Guide**',
        '• `/poker` — Create a Texas Hold\'em Cash Game table.',
        '• `/buckshot` — Challenge the Dealer or another player in Buckshot Roulette.',
        '• `/daily` — Claim 200 free chips every 24 hours.',
        '• `/balance` — Check your chip balance in this server.',
        '',
        '**Texas Hold\'em:**',
        '• Join a waiting table with **Join** (2–6 players), host presses **Start**.',
        '• Bet/Raise inputs use **Raise To** (your total bet in the current round).',
        '• Use **View Cards** anytime to see your hole cards privately.',
      ].join('\n'));
      return;
    }

    case 'poker': {
      if (interaction.channel?.isThread()) {
        await interaction.reply({
          content: 'You cannot start a new table inside a thread. Please run `/poker` in a regular text channel.',
          ephemeral: true,
        });
        return;
      }

      const rawOptions = {
        smallBlind: interaction.options.getInteger('small_blind') ?? undefined,
        bigBlind: interaction.options.getInteger('big_blind') ?? undefined,
        minBuyIn: interaction.options.getInteger('min_buy_in') ?? undefined,
        maxBuyIn: interaction.options.getInteger('max_buy_in') ?? undefined,
        maxPlayers: interaction.options.getInteger('max_players') ?? undefined,
        turnTimeoutSec: interaction.options.getInteger('turn_timeout') ?? undefined,
      };

      const validated = validateTableOptions(rawOptions);
      if (!validated.ok) {
        await interaction.reply({ content: validated.error, ephemeral: true });
        return;
      }

      const user = getOrCreateUser(db, guildId, discordUserId, now);
      const activeSeat = db
        .prepare("SELECT table_id FROM table_players WHERE user_id = ? AND status = 'seated'")
        .get(user.id);
      if (activeSeat) {
        await interaction.reply({ content: "You're already seated at another table.", ephemeral: true });
        return;
      }

      const cfg = validated.options;
      if (user.balance < cfg.minBuyIn) {
        const broke = getEmoji('broke_pockets');
        await interaction.reply({ content: `${broke ? `${broke} ` : ''}Not enough balance.`, ephemeral: true });
        return;
      }

      const token = interaction.id;
      pendingStartOptions.set(token, cfg);
      // Clean up stale tokens after 15 minutes.
      setTimeout(() => pendingStartOptions.delete(token), 15 * 60 * 1000).unref();

      const label = `Buy-in (bal: ${formatNumber(user.balance)})`.slice(0, 45);
      const modal = new ModalBuilder()
        .setCustomId(`poker:modal_start:${token}`)
        .setTitle('Buy-in New Table')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel(label)
              .setStyle(TextInputStyle.Short)
              .setValue(String(cfg.minBuyIn))
              .setRequired(true)
          )
        );

      await interaction.showModal(modal);
      return;
    }

    default:
      return;
  }
}
