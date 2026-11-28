import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} from 'discord.js';
import { nowUnix } from '../../shared/database.js';
import { getOrCreateUser } from '../../shared/transactions.js';
import { getEmoji } from '../../shared/emojis.js';
import { ACTION, getAllowedActions } from './core/betting.js';
import { formatNumber, parseChipInt } from './modes/cash-game/buy-in.js';
import { getAddChipsEligibility, addChips } from './modes/cash-game/rebuy.js';
import {
  enqueueTableTask,
  createTableWithCreator,
  setTableDiscordIds,
  joinTable,
  startTable,
  leaveTable,
  kickPlayer,
  submitHandAction,
  processTurnTimeout,
  advanceIntermission,
  forceAdvanceIntermission,
  expireWaitingTable,
  getPrivateCardsView,
  getActiveHandRuntime,
  getTableView,
} from './modes/cash-game/cash-table.js';
import { buildBoardPayload, formatCard, updateTableBoard } from './messages.js';
import { takePendingStartOptions } from './commands.js';
// Nearest active timer per tableId (backed by DB timestamps).
const activeTimers = new Map();

export function clearTableTimer(tableId) {
  const existing = activeTimers.get(tableId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(tableId);
  }
}

/**
 * Schedule only the nearest persisted deadline for a table.
 */
export function scheduleNearestTableTimer(client, db, tableId) {
  clearTableTimer(tableId);

  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
  if (!table || table.status === 'closed') return;

  const now = nowUnix();

  if (table.status === 'waiting') {
    const delayMs = Math.max(0, (table.waiting_expires_at - now) * 1000);
    const timer = setTimeout(() => {
      enqueueTableTask(tableId, async () => {
        const res = expireWaitingTable(db, tableId, nowUnix());
        if (res.closed) {
          await updateTableBoard(client, db, tableId);
        }
      });
    }, delayMs);
    timer.unref();
    activeTimers.set(tableId, timer);
    return;
  }

  // Playing table: check in-progress hand turn deadline first.
  const handRow = db
    .prepare("SELECT id, state_version, turn_deadline_at FROM hands WHERE table_id = ? AND status = 'in_progress'")
    .get(tableId);

  if (handRow && handRow.turn_deadline_at) {
    const delayMs = Math.max(0, (handRow.turn_deadline_at - now) * 1000);
    const timer = setTimeout(() => {
      enqueueTableTask(tableId, async () => {
        const check = processTurnTimeout(db, {
          tableId,
          expectedHandId: handRow.id,
          expectedStateVersion: handRow.state_version,
          now: nowUnix(),
        });
        if (!check.ok) return;

        submitHandAction(db, {
          tableId,
          discordUserId: check.discordUserId,
          action: check.action,
          stateVersion: check.stateVersion,
          now: nowUnix(),
        });
        await updateTableBoard(client, db, tableId);
        scheduleNearestTableTimer(client, db, tableId);
      });
    }, delayMs);
    timer.unref();
    activeTimers.set(tableId, timer);
    return;
  }

  // Intermission / rebuy deadlines.
  const rebuyRow = db
    .prepare(
      "SELECT MIN(rebuy_deadline_at) AS nextRebuy FROM table_players WHERE table_id = ? AND status = 'seated' AND stack = 0 AND rebuy_deadline_at IS NOT NULL"
    )
    .get(tableId);

  const candidates = [];
  if (table.intermission_ends_at) candidates.push(table.intermission_ends_at);
  if (rebuyRow?.nextRebuy) candidates.push(rebuyRow.nextRebuy);
  if (candidates.length === 0) return;

  const nearestAt = Math.min(...candidates);
  const delayMs = Math.max(0, (nearestAt - now) * 1000);
  const timer = setTimeout(() => {
    enqueueTableTask(tableId, async () => {
      advanceIntermission(db, tableId, nowUnix());
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
    });
  }, delayMs);
  timer.unref();
  activeTimers.set(tableId, timer);
}

export async function handleComponentInteraction(interaction, client, db) {
  if (!interaction.guildId) return false;
  const customId = interaction.customId;
  if (!customId.startsWith('poker:')) return false;

  if (interaction.isButton()) {
    await _handleButton(interaction, client, db);
  } else if (interaction.isModalSubmit()) {
    await _handleModal(interaction, client, db);
  } else if (interaction.isStringSelectMenu()) {
    await _handleSelect(interaction, client, db);
  }
  return true;
}

async function _handleButton(interaction, client, db) {
  const parts = interaction.customId.split(':');
  const kind = parts[1];
  const guildId = interaction.guildId;
  const discordUserId = interaction.user.id;
  const now = nowUnix();

  if (kind === 'join') {
    const tableId = parts[2];
    const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
    if (!table || table.status === 'closed') {
      await interaction.reply({ content: 'This table is closed.', ephemeral: true });
      return;
    }
    if (table.status !== 'waiting') {
      await interaction.reply({ content: 'This table has already started.', ephemeral: true });
      return;
    }

    const user = getOrCreateUser(db, guildId, discordUserId, now);
    const activeSeat = db
      .prepare("SELECT table_id FROM table_players WHERE user_id = ? AND status = 'seated'")
      .get(user.id);
    if (activeSeat) {
      await interaction.reply({
        content: activeSeat.table_id === tableId ? "You're already seated at this table." : "You're already seated at another table.",
        ephemeral: true,
      });
      return;
    }

    if (user.balance < table.min_buy_in) {
      await interaction.reply({ content: 'Not enough balance.', ephemeral: true });
      return;
    }

    const title = `Buy-in Table #${String(table.table_number).padStart(2, '0')}`.slice(0, 45);
    const label = `Buy-in amount (balance: ${formatNumber(user.balance)})`.slice(0, 45);
    const modal = new ModalBuilder()
      .setCustomId(`poker:modal_join:${tableId}`)
      .setTitle(title)
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('amount')
            .setLabel(label)
            .setStyle(TextInputStyle.Short)
            .setValue(String(table.min_buy_in))
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return;
  }

  if (kind === 'start') {
    const tableId = parts[2];
    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const res = startTable(db, { guildId, discordUserId, tableId, now: nowUnix() });
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.deleteReply().catch(() => {});
    });
    return;
  }

  if (kind === 'leave') {
    const tableId = parts[2];
    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const res = leaveTable(db, { guildId, discordUserId, tableId, confirmed: false, now: nowUnix() });
      if (res.needsConfirmation) {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`poker:confirm_leave:${tableId}`)
            .setLabel('Confirm Leave')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`poker:cancel_leave:${tableId}`)
            .setLabel('Cancel')
            .setStyle(ButtonStyle.Secondary)
        );
        await interaction.editReply({
          content: 'You are currently in an active hand. Leaving will fold your hand and cash you out after the hand ends. Confirm?',
          components: [row],
        });
        return;
      }
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.editReply({
        content: res.dissolved
          ? `Table dissolved. **${formatNumber(res.cashedOutAmount)}** ${getEmoji('chip', 'chips')} returned to your balance.`
          : `You left the table. **${formatNumber(res.cashedOutAmount ?? 0)}** ${getEmoji('chip', 'chips')} returned to your balance.`,
      });
    });
    return;
  }

  if (kind === 'confirm_leave') {
    const tableId = parts[2];
    await interaction.deferUpdate();
    await enqueueTableTask(tableId, async () => {
      const res = leaveTable(db, { guildId, discordUserId, tableId, confirmed: true, now: nowUnix() });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.editReply({
        content: res.foldedInHand
          ? 'You folded and will be cashed out automatically when the hand finishes.'
          : `You left the table. **${formatNumber(res.cashedOutAmount ?? 0)}** ${getEmoji('chip', 'chips')} returned.`,
        components: [],
      });
    });
    return;
  }

  if (kind === 'cancel_leave') {
    await interaction.update({ content: 'Leave cancelled.', components: [] });
    return;
  }

  if (kind === 'kick') {
    const tableId = parts[2];
    const table = db.prepare('SELECT * FROM tables WHERE id = ? AND guild_id = ?').get(tableId, guildId);
    if (!table || table.status !== 'waiting') {
      await interaction.reply({ content: 'Players can only be kicked while the table is waiting.', ephemeral: true });
      return;
    }
    const hostUser = db.prepare('SELECT id FROM users WHERE guild_id = ? AND discord_user_id = ?').get(guildId, discordUserId);
    if (!hostUser || table.creator_user_id !== hostUser.id) {
      await interaction.reply({ content: 'Only the host can kick players.', ephemeral: true });
      return;
    }

    const targets = db
      .prepare(`
        SELECT u.discord_user_id, tp.stack
        FROM table_players tp
        JOIN users u ON u.id = tp.user_id
        WHERE tp.table_id = ? AND tp.status = 'seated' AND tp.user_id != ?
        ORDER BY tp.seat ASC
      `)
      .all(tableId, table.creator_user_id);

    if (targets.length === 0) {
      await interaction.reply({ content: 'No other players to kick.', ephemeral: true });
      return;
    }

    const menu = new StringSelectMenuBuilder()
      .setCustomId(`poker:kick_select:${tableId}`)
      .setPlaceholder('Choose a player to kick')
      .addOptions(
        targets.map(t => ({
          label: `Player ${t.discord_user_id}`,
          description: `Stack: ${formatNumber(t.stack)} chips (will be refunded)`,
          value: t.discord_user_id,
        }))
      );

    await interaction.reply({
      content: 'Select a player to kick from this waiting table:',
      components: [new ActionRowBuilder().addComponents(menu)],
      ephemeral: true,
    });
    return;
  }

  if (kind === 'play_again') {
    const tableId = parts[2];
    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const table = db.prepare("SELECT * FROM tables WHERE id = ? AND guild_id = ?").get(tableId, guildId);
      if (!table || table.status !== 'playing') {
        await interaction.editReply({ content: 'No active table found.' });
        return;
      }
      const inProgress = db.prepare("SELECT id FROM hands WHERE table_id = ? AND status = 'in_progress'").get(tableId);
      if (inProgress) {
        await interaction.editReply({ content: 'A hand is already in progress.' });
        return;
      }
      const res = forceAdvanceIntermission(db, tableId, nowUnix());
      if (res.closed) {
        await updateTableBoard(client, db, tableId);
        await interaction.editReply({ content: 'Table closed — not enough players.' });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.deleteReply().catch(() => {});
    });
    return;
  }

  if (kind === 'viewcards') {
    const tableId = parts[2];
    const view = getPrivateCardsView(db, tableId, discordUserId);
    if (!view.ok) {
      await interaction.reply({ content: view.error, ephemeral: true });
      return;
    }
    const cardsStr = view.holeCards.map(c => formatCard(c)).join('  ');
    const chip = getEmoji('chip', 'chips');
    const peek = getEmoji('dealer_peek');
    const lines = [
      `${peek ? `${peek} ` : ''}**Your Hole Cards:** ${cardsStr}`,
      view.handName ? `**Current Hand:** ${view.handName}` : null,
      `**Your Stack:** ${formatNumber(view.stack)} ${chip}`,
      `**Amount to Call:** ${formatNumber(view.amountToCall)} ${chip}`,
    ].filter(Boolean);
    await interaction.reply({ content: lines.join('\n'), ephemeral: true });
    return;
  }

  if (kind === 'addchips') {
    const tableId = parts[2];
    const elig = getAddChipsEligibility(db, tableId, discordUserId);
    if (!elig.ok) {
      await interaction.reply({ content: elig.error, ephemeral: true });
      return;
    }

    const modeLabel = elig.mode === 'rebuy' ? 'Rebuy' : 'Top-up';
    const label = `${modeLabel} (${formatNumber(elig.min)}-${formatNumber(elig.max)}, bal: ${formatNumber(elig.balance)})`.slice(0, 45);
    const modal = new ModalBuilder()
      .setCustomId(`poker:modal_addchips:${tableId}`)
      .setTitle('Add Chips')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('amount')
            .setLabel(label)
            .setStyle(TextInputStyle.Short)
            .setValue(String(elig.min))
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return;
  }

  if (kind === 'act') {
    const action = parts[2];
    const tableId = parts[3];
    const stateVersion = Number(parts[4]);

    if (action === ACTION.BET || action === ACTION.RAISE) {
      // Check turn & state version before opening Bet/Raise modal.
      const handRow = db
        .prepare("SELECT * FROM hands WHERE table_id = ? AND status = 'in_progress'")
        .get(tableId);
      const runtime = getActiveHandRuntime(tableId);
      if (!handRow || !runtime || handRow.state_version !== stateVersion) {
        await interaction.reply({ content: 'This action is no longer valid.', ephemeral: true });
        return;
      }

      const currentSeat = runtime.hand.bettingState.currentSeat;
      const currentTp = runtime.seatToTp[currentSeat];
      if (!currentTp || currentTp.discord_user_id !== discordUserId) {
        await interaction.reply({ content: "It's not your turn.", ephemeral: true });
        return;
      }

      const allowed = getAllowedActions(runtime.hand.bettingState);
      const minVal = action === ACTION.BET ? allowed.minBet : allowed.minRaiseTo;
      const maxVal = (runtime.hand.stacks[currentSeat] ?? 0) + (runtime.hand.contributions[currentSeat] ?? 0);
      const label = `Total bet (${formatNumber(minVal)}-${formatNumber(maxVal)})`.slice(0, 45);

      const modal = new ModalBuilder()
        .setCustomId(`poker:modal_bet:${tableId}:${stateVersion}`)
        .setTitle('Bet or Raise to')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount')
              .setLabel(label)
              .setStyle(TextInputStyle.Short)
              .setValue(String(minVal))
              .setRequired(true)
          )
        );
      await interaction.showModal(modal);
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const res = submitHandAction(db, {
        tableId,
        discordUserId,
        action,
        stateVersion,
        interactionId: interaction.id,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.deleteReply().catch(() => {});
    });
  }
}

async function _handleModal(interaction, client, db) {
  const parts = interaction.customId.split(':');
  const kind = parts[1];
  const guildId = interaction.guildId;
  const discordUserId = interaction.user.id;
  const rawAmount = interaction.fields.getTextInputValue('amount');

  if (kind === 'modal_start') {
    const token = parts[2];
    const options = takePendingStartOptions(token);
    await interaction.deferReply();

    let created;
    try {
      created = createTableWithCreator(db, {
        guildId,
        discordUserId,
        buyInAmount: rawAmount,
        interactionId: interaction.id,
        options,
        now: nowUnix(),
      });
    } catch (err) {
      await interaction.editReply({ content: err.message || 'Could not create table.' });
      return;
    }

    if (!created.ok) {
      await interaction.editReply({ content: created.error });
      return;
    }

    const tableNum = String(created.table.table_number).padStart(2, '0');
    const spade = getEmoji('suit_spade', '♠️');
    const starterMsg = await interaction.editReply({
      content: `${spade} **Texas Hold'em — Table #${tableNum}** created by <@${discordUserId}>! Join in the thread below.`,
    });

    const thread = await starterMsg.startThread({
      name: `Table #${tableNum} — Texas Hold'em`,
      autoArchiveDuration: 60,
    });

    const view = getTableView(db, created.table.id);
    const boardMsg = await thread.send(buildBoardPayload(view));
    setTableDiscordIds(db, created.table.id, {
      threadId: thread.id,
      boardMessageId: boardMsg.id,
    });

    scheduleNearestTableTimer(client, db, created.table.id);
    return;
  }

  if (kind === 'modal_join') {
    const tableId = parts[2];
    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const res = joinTable(db, {
        guildId,
        discordUserId,
        tableId,
        amount: rawAmount,
        interactionId: interaction.id,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.editReply({
        content: `Joined the table! Remaining balance: **${formatNumber(res.balanceAfter)}** ${getEmoji('chip', 'chips')}.`,
      });
    });
    return;
  }

  if (kind === 'modal_bet') {
    const tableId = parts[2];
    const stateVersion = Number(parts[3]);
    const parsed = parseChipInt(rawAmount);

    await interaction.deferReply({ ephemeral: true });
    if (parsed === null) {
      await interaction.editReply({ content: 'Please enter a valid positive integer.' });
      return;
    }

    await enqueueTableTask(tableId, async () => {
      const runtime = getActiveHandRuntime(tableId);
      if (!runtime) {
        await interaction.editReply({ content: 'This action is no longer valid.' });
        return;
      }

      const hand = runtime.hand;
      const currentSeat = hand.bettingState.currentSeat;
      const currentTp = runtime.seatToTp[currentSeat];
      if (!currentTp || currentTp.discord_user_id !== discordUserId) {
        await interaction.editReply({ content: "It's not your turn." });
        return;
      }

      const maxTotal = (hand.stacks[currentSeat] ?? 0) + (hand.contributions[currentSeat] ?? 0);
      // If amount equals entire available stack, treat automatically as All-in (SPEC.md §11).
      const action =
        parsed === maxTotal
          ? ACTION.ALL_IN
          : hand.bettingState.currentBet === 0
            ? ACTION.BET
            : ACTION.RAISE;

      const res = submitHandAction(db, {
        tableId,
        discordUserId,
        action,
        amount: parsed,
        stateVersion,
        interactionId: interaction.id,
        now: nowUnix(),
      });

      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.deleteReply().catch(() => {});
    });
    return;
  }

  if (kind === 'modal_addchips') {
    const tableId = parts[2];
    await interaction.deferReply({ ephemeral: true });
    await enqueueTableTask(tableId, async () => {
      const res = addChips(db, {
        tableId,
        discordUserId,
        amount: rawAmount,
        interactionId: interaction.id,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      // Check if all stack-0 players are now resolved and intermission can advance.
      advanceIntermission(db, tableId, nowUnix());
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.editReply({
        content: `Added **${formatNumber(res.amount)}** ${getEmoji('chip', 'chips')}. New stack: **${formatNumber(res.newStack)}** ${getEmoji('chip', 'chips')} (balance: ${formatNumber(res.balanceAfter)} ${getEmoji('chip', 'chips')}).`,
      });
    });
  }
}

async function _handleSelect(interaction, client, db) {
  const parts = interaction.customId.split(':');
  const kind = parts[1];
  const guildId = interaction.guildId;
  const discordUserId = interaction.user.id;

  if (kind === 'kick_select') {
    const tableId = parts[2];
    const targetDiscordId = interaction.values[0];
    await interaction.deferUpdate();
    await enqueueTableTask(tableId, async () => {
      const res = kickPlayer(db, {
        guildId,
        hostDiscordId: discordUserId,
        targetDiscordId,
        tableId,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }
      await updateTableBoard(client, db, tableId);
      scheduleNearestTableTimer(client, db, tableId);
      await interaction.editReply({
        content: `Kicked <@${res.targetDiscordId}> and refunded **${formatNumber(res.refundedAmount)}** ${getEmoji('chip', 'chips')}.`,
        components: [],
      });
    });
  }
}
