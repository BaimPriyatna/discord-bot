import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { buildRoastMessage, OWNER_ID, LOVERS_ID } from './roasts.js';
import { isCursed, applyCurse } from '../curse/database.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('roast')
    .setDescription('Roast a user')
    .addUserOption(o =>
      o.setName('user').setDescription('User to roast').setRequired(true)
    ),
].map(c => c.toJSON());

export async function handleCommand(interaction, db) {
  if (interaction.commandName !== 'roast') return;

  const target = interaction.options.getUser('user', true);
  const caller = interaction.user;
  
  const content = buildRoastMessage({
    callerId: caller.id,
    targetId: target.id,
  });

  // Roasting the owner or their lover curses the caller (globally). The owner
  // talking to their own lover is affection, never a curse.
  const targetIsProtected = target.id === OWNER_ID || target.id === LOVERS_ID;
  const shouldCurse = targetIsProtected && caller.id !== target.id && caller.id !== OWNER_ID;

  if (shouldCurse && !isCursed(db, caller.id)) {
    applyCurse(db, caller.id);

    await interaction.reply({ content });

    await interaction.followUp({
      embeds: [
        new EmbedBuilder()
          .setColor(0x000000)
          .setTitle('⚡ Karma Has Struck!')
          .setDescription(`You made the mistake of messing with someone you shouldn't have.\n\n${caller} has been cursed!`)
          .addFields(
            { name: 'Curse Status', value: '`ACTIVE`', inline: true },
            { name: 'Luck', value: '`-3`', inline: true }
          )
          .setFooter({ text: 'Your luck has been sealed. No amount of prayer can save you now.' })
      ]
    });

    return;
  }

  await interaction.reply({ content });
}

export async function handleComponent() {
  return false;
}

export async function onReady() {}
