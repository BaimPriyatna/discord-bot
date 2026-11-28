import { SlashCommandBuilder } from 'discord.js';
import { nowUnix } from '../../shared/database.js';
import { getEmoji } from '../../shared/emojis.js';
import { formatNumber } from '../poker/modes/cash-game/buy-in.js';
import {
  createAiSession,
  createPvpChallenge,
  setSessionDiscordIds,
} from './persistence/sessions.js';
import { buildChallengePayload, buildRoundInfoPayload } from './messages.js';
import { scheduleSessionTimer } from './interactions.js';

export const COMMAND_DEFINITIONS = [
  new SlashCommandBuilder()
    .setName('buckshot')
    .setDescription('Start a Buckshot Roulette duel (vs Dealer AI or 1v1 PvP)')
    .addIntegerOption(o =>
      o.setName('bet').setDescription('Bet amount in chips').setRequired(true).setMinValue(1)
    )
    .addUserOption(o =>
      o.setName('opponent').setDescription('Tag a player for 1v1 PvP (leave empty for Dealer AI)')
    ),
].map(c => c.toJSON());

export async function handleSlashCommand(interaction, db) {
  if (interaction.commandName !== 'buckshot') return;

  if (interaction.channel?.isThread()) {
    await interaction.reply({
      content: 'You cannot start a new game inside a thread. Please run `/buckshot` in a regular text channel.',
      ephemeral: true,
    });
    return;
  }

  const guildId = interaction.guildId;
  const discordUserId = interaction.user.id;
  const bet = interaction.options.getInteger('bet', true);
  const opponent = interaction.options.getUser('opponent');
  const now = nowUnix();

  if (opponent) {
    if (opponent.bot) {
      await interaction.reply({ content: 'You cannot challenge a bot. Leave opponent empty to play vs Dealer AI.', ephemeral: true });
      return;
    }
    if (opponent.id === discordUserId) {
      await interaction.reply({ content: 'You cannot challenge yourself.', ephemeral: true });
      return;
    }

    const res = createPvpChallenge(db, {
      guildId,
      p1DiscordId: discordUserId,
      p2DiscordId: opponent.id,
      bet,
      channelId: interaction.channelId,
      now,
    });

    if (!res.ok) {
      const broke = getEmoji('broke_pockets');
      const chip = getEmoji('chip', 'chips');
      const msg = res.reason === 'insufficient_balance'
        ? `${broke ? `${broke} ` : ''}Not enough balance. Your balance: **${formatNumber(res.balance)}** ${chip}.`
        : res.error;
      await interaction.reply({ content: msg, ephemeral: true });
      return;
    }

    const msg = await interaction.reply({ ...buildChallengePayload(res.session), fetchReply: true });
    setSessionDiscordIds(db, res.session.id, { challengeMsgId: msg.id });
    scheduleSessionTimer(interaction.client, db, res.session.id);
    return;
  }

  // vs Dealer AI
  const res = createAiSession(db, {
    guildId,
    discordUserId,
    bet,
    channelId: interaction.channelId,
    now,
  });

  if (!res.ok) {
    const broke = getEmoji('broke_pockets');
    const chip = getEmoji('chip', 'chips');
    const msg = res.reason === 'insufficient_balance'
      ? `${broke ? `${broke} ` : ''}Not enough balance. Your balance: **${formatNumber(res.balance)}** ${chip}.`
      : res.error;
    await interaction.reply({ content: msg, ephemeral: true });
    return;
  }

  const chip = getEmoji('chip', 'chips');
  const starterMsg = await interaction.reply({
    content: `${getEmoji('shell_live', '🔴')} **Buckshot Roulette** — <@${discordUserId}> vs **Dealer** (Bet: **${formatNumber(bet)}** ${chip})`,
    fetchReply: true,
  });

  const thread = await starterMsg.startThread({
    name: `Buckshot — ${interaction.user.username}`,
    autoArchiveDuration: 60,
  });

  const roundMsg = await thread.send(buildRoundInfoPayload(res.session));
  setSessionDiscordIds(db, res.session.id, {
    threadId: thread.id,
    roundInfoMsgId: roundMsg.id,
  });
  scheduleSessionTimer(interaction.client, db, res.session.id);
}
