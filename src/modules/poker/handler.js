/**
 * Poker game handler — implements the standard game plugin interface.
 *
 * Every game module exposes:
 *   commands       — array of SlashCommandBuilder JSON definitions
 *   handleCommand  — (interaction, db) => Promise<void>
 *   handleComponent — (interaction, client, db) => Promise<void>  returns true if handled
 *   onReady        — (client, db) => Promise<void>
 */
export { COMMAND_DEFINITIONS as commands, handleSlashCommand as handleCommand } from './commands.js';
export { handleComponentInteraction as handleComponent, scheduleNearestTableTimer } from './interactions.js';

import { recoverTables } from '../../shared/recovery.js';
import { nowUnix } from '../../shared/database.js';
import { scheduleNearestTableTimer } from './interactions.js';
import { updateTableBoard } from './messages.js';

export async function onReady(client, db) {
  const { closedTableIds, preservedWaitingIds } = recoverTables(db, nowUnix());
  for (const tableId of closedTableIds) {
    await updateTableBoard(client, db, tableId);
  }
  for (const tableId of preservedWaitingIds) {
    scheduleNearestTableTimer(client, db, tableId);
  }
}
