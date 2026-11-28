import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { OWNER_ID } from '../roast/roasts.js';
import { getEmoji } from '../../shared/emojis.js';
import {
  getUserData,
  applyCurse,
  removeCurse,
  canPrayToday,
  updateLuckViaPray,
  getLuckClassification,
  getTimeUntilMidnightWIB,
  rollLuck,
} from './database.js';
import { scheduleDailyLuckReset } from './scheduler.js';

function headerLine(emojiName, title) {
  const emoji = getEmoji(emojiName);
  return emoji ? `### ${emoji} ${title}` : `### ${title}`;
}

function prefixEmoji(name, text) {
  const emoji = getEmoji(name);
  return emoji ? `${emoji} ${text}` : text;
}

/**
 * Pray log entry: only an actual luck change is recorded, shown with its size,
 * e.g. "`-2 luck`". An unchanged or unknown result has no log (returns null).
 * The pray_wait emoji is a status, never a log entry.
 */
export function formatPrayLog(delta) {
  if (typeof delta !== 'number' || delta === 0) return null;
  const sign = delta > 0 ? '+' : '';
  return prefixEmoji(delta > 0 ? 'pray_miracle' : 'pray_forsaken', `\`${sign}${delta} luck\``);
}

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
  if (interaction.user.id !== OWNER_ID) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x37474F)
          .setDescription('### Access Denied\nOnly the bot owner can use this command.')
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

  if (userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x1A0028)
          .setDescription(
            `${headerLine('curse_exists', 'Already Condemned')}\n` +
            `${target} already walks under the shadow of a curse.\n` +
            `*No need to strike twice — the darkness is already there.*`
          )
      ],
      ephemeral: true
    });
  }

  applyCurse(db, target.id);

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0x1A0028)
        .setDescription(
          `${headerLine('curse_cast', 'A Curse Has Been Cast')}\n` +
          `> *The void whispers your name...*\n\n` +
          `${target} has been bound by a curse. Their luck is shattered, their fate sealed.`
        )
        .addFields(
          { name: 'Curse', value: `${prefixEmoji('curse_cast', '`ACTIVE`')}`, inline: true },
          { name: 'Luck', value: `${getLuckEmoji(-3) ? `${getLuckEmoji(-3)} ` : ''}\`-3\` (Locked)`, inline: true },
          { name: 'Scope', value: 'All servers, all games', inline: true }
        )
        .setFooter({ text: 'The curse follows them everywhere — until cleansed by the owner.' })
        .setTimestamp()
    ]
  });
}

async function handleCleanCommand(interaction, db) {
  if (interaction.user.id !== OWNER_ID) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x37474F)
          .setDescription('### Access Denied\nOnly the bot owner can use this command.')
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

  if (!userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x1B5E20)
          .setDescription(
            `${headerLine('clean_free', 'No Curse Found')}\n` +
            `${target} carries no curse — their soul is already free.`
          )
      ],
      ephemeral: true
    });
  }

  removeCurse(db, target.id);

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xFFD700)
        .setDescription(
          `${headerLine('clean_done', 'The Curse Is Broken')}\n` +
          `> *The shadows recede. The air grows lighter.*\n\n` +
          `The curse binding ${target} has been shattered. They walk free once more.`
        )
        .addFields(
          { name: 'Curse', value: `${prefixEmoji('clean_done', '`CLEARED`')}`, inline: true },
          { name: 'Luck', value: '`-3` rerolls at midnight', inline: true },
          { name: 'Tip', value: 'Use `/pray` to reroll now', inline: true }
        )
        .setFooter({ text: 'May fortune smile upon them again.' })
        .setTimestamp()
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

  const curseStatus = userData.is_cursed
    ? prefixEmoji('curse_cast', '`CURSED`')
    : prefixEmoji('clean_free', '`CLEAN`');
  const luckClassification = getLuckClassification(userData.luck);
  const luckEmoji = getLuckEmoji(userData.luck);
  const luckFlavour = LUCK_FLAVOUR[userData.luck] ?? '';
  const prayAvailable = canPrayToday(userData.last_pray_date);
  const prayStatus = prayAvailable
    ? '`READY`'
    : prefixEmoji('pray_wait', '`WAITING`');
  const prayLog = prayAvailable ? null : formatPrayLog(userData.last_pray_delta);
  const resetTime = getTimeUntilMidnightWIB();

  const embedColor = userData.is_cursed ? 0x1A0028
    : userData.luck >= 2 ? 0x00C853
    : userData.luck >= 1 ? 0x76FF03
    : userData.luck === 0 ? 0xFDD835
    : userData.luck === -1 ? 0xFF7043
    : userData.luck === -2 ? 0xE53935
    : 0x1A0028;

  const fields = [
    { name: 'Chips', value: prefixEmoji('chip', `\`${userData.balance.toLocaleString()}\``), inline: true },
    { name: 'Luck', value: `${luckEmoji ? `${luckEmoji} ` : ''}\`${userData.luck}\` ${luckClassification}`, inline: true },
    { name: 'Curse', value: curseStatus, inline: true },
    { name: 'Daily Pray', value: prayStatus, inline: true },
  ];
  const resetField = { name: 'Reset In', value: prefixEmoji('hourglass', `\`${resetTime}\``), inline: true };
  if (prayLog) {
    fields.push({ name: 'Last Pray', value: prayLog, inline: true }, resetField);
  } else {
    // Keep every row at 3 columns, otherwise Discord widens the last row and misaligns it.
    fields.push(resetField, { name: '\u200b', value: '\u200b', inline: true });
  }

  const embed = new EmbedBuilder()
    .setColor(embedColor)
    .setDescription(
      `${headerLine(LUCK_EMOJI_KEY[userData.luck], 'Player Status')}\n` +
      `${interaction.user}\n> *${luckFlavour}*`
    )
    .addFields(fields)
    .setFooter({ text: 'Luck shifts Poker hands and Buckshot shots. Resets at midnight WIB.' })
    .setTimestamp();

  await interaction.reply({ embeds: [embed] });
}

async function handlePrayCommand(interaction, db) {
  const userData = getUserData(db, interaction.guildId, interaction.user.id);

  if (!userData) {
    return await interaction.reply({
      content: 'You are not registered in the system yet. Try playing a game first!',
      ephemeral: true
    });
  }

  if (!canPrayToday(userData.last_pray_date)) {
    const resetTime = getTimeUntilMidnightWIB();
    const luckEmoji = getLuckEmoji(userData.luck);
    const luckClassification = getLuckClassification(userData.luck);

    const prayLog = formatPrayLog(userData.last_pray_delta);

    const fields = [
      { name: 'Current Luck', value: `${luckEmoji ? `${luckEmoji} ` : ''}\`${userData.luck}\` ${luckClassification}`, inline: true },
    ];
    if (prayLog) fields.push({ name: 'Last Pray', value: prayLog, inline: true });
    fields.push({ name: 'Next Window', value: prefixEmoji('hourglass', `\`${resetTime}\``), inline: true });

    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xFF8F00)
          .setDescription(
            `${headerLine('pray_wait', 'Your Prayers Are Spent')}\n` +
            `The heavens have heard you once today — they will not listen again so soon.\n\n` +
            `*Come back after midnight.*`
          )
          .addFields(fields)
      ]
    });
  }

  // If cursed, prayer doesn't help and does not consume daily pray
  if (userData.is_cursed) {
    return await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x1A0028)
          .setDescription(
            `${headerLine('pray_blocked', 'Your Prayer Dissolves Into Nothing')}\n` +
            `> *The curse swallows your words before they can reach the sky.*\n\n` +
            `No prayer can pierce the veil of this curse. Only the one who cast it can break it.`
          )
          .addFields(
            { name: 'Curse', value: prefixEmoji('curse_cast', '`ACTIVE`'), inline: true },
            { name: 'Luck', value: `${getLuckEmoji(-3) ? `${getLuckEmoji(-3)} ` : ''}\`-3\` (Locked)`, inline: true },
            { name: 'Solution', value: 'Ask the owner to cleanse you', inline: false }
          )
          .setFooter({ text: 'Your daily pray was not consumed.' })
      ]
    });
  }

  const previousLuck = userData.luck;
  const newLuck = rollLuck();
  const actualLuck = updateLuckViaPray(db, userData.id, newLuck);

  let header, description, color;

  if (actualLuck > previousLuck) {
    const gain = actualLuck - previousLuck;
    if (gain >= 3) {
      header = headerLine('pray_miracle', 'Miracle Blessing!');
      description = '*The heavens have answered with overwhelming grace.*\nYour luck has surged dramatically!';
      color = 0xFFD700;
    } else {
      header = headerLine('pray_miracle', 'Fortune Smiles Upon You');
      description = '*A warm light descends. The odds shift in your favor.*\nYour prayer has been answered.';
      color = 0x00C853;
    }
  } else if (actualLuck < previousLuck) {
    const loss = previousLuck - actualLuck;
    if (loss >= 3) {
      header = headerLine('pray_forsaken', 'Forsaken');
      description = '*The void laughs. Your prayer only made things worse.*\nSome offerings are best left unmade.';
      color = 0x1A0028;
    } else {
      header = headerLine('pray_forsaken', 'Fortune Turns Away');
      description = '*The winds of fate shift against you.*\nYour offering was not enough this time.';
      color = 0xE53935;
    }
  } else {
    header = '### The Scales Are Balanced';
    description = '*You prayed. The heavens shrugged.*\nYour luck remains unchanged — the universe is indifferent today.';
    color = 0xFDD835;
  }

  const resultFields = [
    { name: 'Before', value: `${getLuckEmoji(previousLuck) ? `${getLuckEmoji(previousLuck)} ` : ''}\`${previousLuck}\` ${getLuckClassification(previousLuck)}`, inline: true },
    { name: 'After', value: `${getLuckEmoji(actualLuck) ? `${getLuckEmoji(actualLuck)} ` : ''}\`${actualLuck}\` ${getLuckClassification(actualLuck)}`, inline: true },
  ];
  const changeLog = formatPrayLog(actualLuck - previousLuck);
  if (changeLog) resultFields.push({ name: 'Change', value: changeLog, inline: true });

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setColor(color)
        .setDescription(`${header}\n${description}`)
        .addFields(resultFields)
        .setFooter({ text: 'Your luck resets at midnight WIB. Use /status to check anytime.' })
        .setTimestamp()
    ]
  });
}

// 7-tier luck emoji: each tier uses a custom Discord emoji from data/emojis.json
const LUCK_EMOJI_KEY = {
  3:  'luck_p3',
  2:  'luck_p2',
  1:  'luck_p1',
  0:  'luck_zero',
  [-1]: 'luck_m1',
  [-2]: 'luck_m2',
  [-3]: 'luck_m3',
};

function getLuckEmoji(luck) {
  const key = LUCK_EMOJI_KEY[luck];
  return key ? getEmoji(key) : '';
}

// Flavour text per tier shown in /status
const LUCK_FLAVOUR = {
  3:  'The universe bends in your favor.',
  2:  'Fortune smiles upon you.',
  1:  'The odds lean your way.',
  0:  'Neither wind nor tide.',
  [-1]: "Murphy's Law is watching you.",
  [-2]: 'The stars are not aligned for you.',
  [-3]: 'A dark force grips your fate.',
};

export async function handleComponent() {
  return false;
}

export async function onReady(client, db) {
  console.log('[curse] Initializing curse & luck system');
  scheduleDailyLuckReset(db);
}
