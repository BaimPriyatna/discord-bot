import { COMMAND_DEFINITIONS, handleSlashCommand } from './commands.js';
import { handleComponentInteraction } from './interactions.js';
import { recoverBuckshotSessions } from './persistence/sessions.js';

export const commands = COMMAND_DEFINITIONS;

export async function handleCommand(interaction, db) {
  return handleSlashCommand(interaction, db);
}

export async function handleComponent(interaction, client, db) {
  return handleComponentInteraction(interaction, client, db);
}

export async function onReady(client, db) {
  const { refunded } = recoverBuckshotSessions(db);
  if (refunded > 0) {
    console.log(`[buckshot] Recovery complete: refunded ${refunded} interrupted session(s).`);
  }
}
