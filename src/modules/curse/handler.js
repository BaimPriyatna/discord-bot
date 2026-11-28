import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { OWNER_ID } from '../roast/roasts.js';
import {
  getUserData,
  applyCurse,
  removeCurse,
  canPrayToday,
  updateLuckViaPray,
  getLuckClassification,
  getTimeUntilMidnightWIB,
} from './database.js';
import { scheduleDailyLuckReset } from './scheduler.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('curse')
    .setDescription('Apply curse to a user (Owner only)')
    .addUserOption(o =>
      o.setName('user').setDescription('User to curse').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('clean')
    .setDescription('Remove curse from a user (Owner only)')
    .addUserOption(o =>
      o.setName('user').setDescription('User to cleanse').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('View your player status'),
  new SlashCommandBuilder()
    .setName('pray')
    .setDescription('Pray to reroll your luck for today'),
].map(c => c.toJSON());

export async function handleCommand(interaction, db) {
  const { commandName } = interaction;
  
  if (commandName === 'curse') {
    await handleCurseCommand(interaction, db);
  } else if (commandName === 'clean') {
    await handleCleanCommand(interaction, db);
  } else if (commandName === 'status') {
    await handleStatusCommand(interaction, db);
  } else if (commandName === 'pray') {
    await handlePrayCommand(interaction, db);
  }
}

async function handleCurseCommand(interaction, db) {
  // Owner permission check
  if (interaction.user.id !== OWNER_ID) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xFF0000)
          .setTitle('🔒 Access Denied')
          .setDescription('Only the bot owner can use this command.')
      ],
      ephemeral: true
    });
  }
  
  const target = interaction.options.getUser('user', true);
  const userData = getUserData(db, interaction.guildId, target.id);
  
  if (!userData) {
    return await interaction.reply({
      content: `${target} is not registered in the system yet.`,
      ephemeral: true
    });
  }
  
  // Check if already cursed
  if (userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x000000)
          .setTitle('☠️ Already Cursed!')
          .setDescription(`${target} is already cursed.`)
      ],
      ephemeral: true
    });
  }
  
  // Apply curse
  applyCurse(db, userData.id);
  
  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x000000)
        .setTitle('☠️ You\'ve Been Cursed!')
        .setDescription(`${target} has been cursed.`)
        .addFields(
          { name: 'Curse Status', value: '`ACTIVE`', inline: true },
          { name: 'Luck', value: '`-3`', inline: true }
        )
        .setFooter({ text: 'Their luck is now locked at -3 until the curse is cleansed.' })
    ]
  });
}

async function handleCleanCommand(interaction, db) {
  // Owner permission check
  if (interaction.user.id !== OWNER_ID) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xFF0000)
          .setTitle('🔒 Access Denied')
          .setDescription('Only the bot owner can use this command.')
      ],
      ephemeral: true
    });
  }
  
  const target = interaction.options.getUser('user', true);
  const userData = getUserData(db, interaction.guildId, target.id);
  
  if (!userData) {
    return await interaction.reply({
      content: `${target} is not registered in the system yet.`,
      ephemeral: true
    });
  }
  
  // Check if not cursed
  if (!userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xFFFFFF)
          .setTitle('✨ Nothing to Clean')
          .setDescription(`${target} is not cursed.`)
      ],
      ephemeral: true
    });
  }
  
  // Remove curse
  removeCurse(db, userData.id);
  
  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xFFD700)
        .setTitle('✨ Curse Cleansed!')
        .setDescription(`The curse surrounding ${target} has been lifted.`)
        .addFields(
          { name: 'Curse Status', value: '`CLEARED`', inline: true },
          { name: 'Current Luck', value: '`-3`', inline: true }
        )
        .setFooter({ text: 'Use /pray to reroll your luck.' })
    ]
  });
}

async function handleStatusCommand(interaction, db) {
  const userData = getUserData(db, interaction.guildId, interaction.user.id);
  
  if (!userData) {
    return await interaction.reply({
      content: 'You are not registered in the system yet. Try playing a game first!',
      ephemeral: true
    });
  }
  
  const curseStatus = userData.is_cursed ? '`ACTIVE`' : '`NONE`';
  const luckClassification = getLuckClassification(userData.luck);
  const prayAvailable = canPrayToday(userData.last_pray_date);
  const prayStatus = prayAvailable ? '✅ Available' : '⏳ Used Today';
  const resetTime = getTimeUntilMidnightWIB();
  
  const embed = new EmbedBuilder()
    .setColor(userData.is_cursed ? 0x000000 : 0x00FF00)
    .setTitle('📊 PLAYER STATUS')
    .setDescription(`Player: ${interaction.user}`)
    .addFields(
      { name: 'Chips', value: `💰 ${userData.balance.toLocaleString()}`, inline: true },
      { name: 'Luck', value: `${getLuckEmoji(userData.luck)} ${userData.luck}`, inline: true },
      { name: 'Classification', value: `\`${luckClassification}\``, inline: true },
      { name: 'Curse', value: curseStatus, inline: true },
      { name: 'Daily Pray', value: prayStatus, inline: true },
      { name: 'Reset In', value: `🕐 ${resetTime}`, inline: true }
    )
    .setFooter({ text: 'Luck affects your gameplay in Poker and Buckshot' })
    .setTimestamp();
  
  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handlePrayCommand(interaction, db) {
  const userData = getUserData(db, interaction.guildId, interaction.user.id);
  
  if (!userData) {
    return await interaction.reply({
      content: 'You are not registered in the system yet. Try playing a game first!',
      ephemeral: true
    });
  }
  
  // Check if already prayed today
  if (!canPrayToday(userData.last_pray_date)) {
    const resetTime = getTimeUntilMidnightWIB();
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xFFA500)
          .setTitle('⏳ You\'ve Already Prayed Today')
          .setDescription('You can only pray once per day.')
          .addFields({ name: 'Next Reset', value: `🕐 ${resetTime}` })
      ],
      ephemeral: true
    });
  }
  
  // If cursed, prayer doesn't help but doesn't consume daily use
  if (userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x000000)
          .setTitle('☠️ Your Prayer Has Been Rejected')
          .setDescription('You may pray all you want, but a curse cannot be overcome by prayer.')
          .addFields(
            { name: 'Curse Status', value: '`ACTIVE`', inline: true },
            { name: 'Luck', value: '`-3`', inline: true }
          )
          .setFooter({ text: 'Ask the owner to cleanse your curse.' })
      ],
      ephemeral: true
    });
  }
  
  const previousLuck = userData.luck;
  
  // Generate new luck (-3 to 3)
  const newLuck = Math.floor(Math.random() * 7) - 3;
  
  // Update luck via pray
  const actualLuck = updateLuckViaPray(db, userData.id, newLuck);
  
  // Determine result type
  let title, description, color;
  
  if (actualLuck > previousLuck) {
    title = '☀️ A Blessing Has Arrived!';
    description = 'Your prayer has been answered.';
    color = 0x00FF00;
  } else if (actualLuck < previousLuck) {
    title = '🌑 Your Prayer Wasn\'t Enough';
    description = 'Fortune has turned its back on you.';
    color = 0xFF0000;
  } else {
    title = '⚖️ Fortune Remains Unchanged';
    description = 'Your luck stays the same.';
    color = 0xFFFF00;
  }
  
  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setDescription(description)
        .addFields(
          { name: 'Previous Luck', value: `${getLuckEmoji(previousLuck)} ${previousLuck}`, inline: true },
          { name: 'New Luck', value: `${getLuckEmoji(actualLuck)} ${actualLuck}`, inline: true }
        )
        .setFooter({ text: 'Your new luck will remain until the next daily reset.' })
    ]
  });
}

function getLuckEmoji(luck) {
  if (luck >= 2) return '🍀';
  if (luck >= 1) return '😊';
  if (luck === 0) return '😐';
  if (luck >= -1) return '😟';
  if (luck >= -2) return '😢';
  return '☠️';
}

export async function handleComponent() {
  return false;
}

export async function onReady(client, db) {
  console.log('[curse] Initializing curse & luck system');
  scheduleDailyLuckReset(db);
}
