import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import { buildRoastMessage, OWNER_ID, LOVERS_ID } from './roasts.js';
import { getUserData, applyCurse } from '../curse/database.js';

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

  // Check if target is owner or lover - if so, automatically curse the caller
  const shouldCurse = (target.id === OWNER_ID || target.id === LOVERS_ID) && caller.id !== target.id;
  
  if (shouldCurse) {
    const userData = getUserData(db, interaction.guildId, caller.id);
    
    if (userData && !userData.is_cursed) {
      // Apply curse to the caller
      applyCurse(db, userData.id);
      
      // Send roast message first
      await interaction.reply({ content });
      
      // Then send curse notification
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
  }

  await interaction.reply({ content });
}

export async function handleComponent() {
  return false;
}

export async function onReady() {}
