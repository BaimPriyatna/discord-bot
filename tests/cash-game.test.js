import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser, verifyUserLedgerInvariant } from '../src/shared/transactions.js';
import {
  enqueueTableTask,
  createTableWithCreator,
  joinTable,
  startTable,
  leaveTable,
  kickPlayer,
  submitHandAction,
  advanceIntermission,
  getTableView,
} from '../src/modules/poker/modes/cash-game/cash-table.js';
import { addChips } from '../src/modules/poker/modes/cash-game/rebuy.js';
import { ACTION } from '../src/modules/poker/core/betting.js';

describe('cash game & concurrency', () => {
  let db;
  const guildId = '100000000000000001';
  const u1 = '200000000000000001';
  const u2 = '200000000000000002';
  const u3 = '200000000000000003';

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('prevents concurrent join overflow and double buy-in', async () => {
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 500,
      interactionId: 'start-1',
      options: { maxPlayers: 2 },
      now: 1000,
    });
    expect(created.ok).toBe(true);
    const tableId = created.table.id;

    // Concurrent join attempts: u2, u2 duplicate, and u3 trying to exceed maxPlayers=2.
    const results = await Promise.all([
      enqueueTableTask(tableId, () =>
        joinTable(db, { guildId, discordUserId: u2, tableId, amount: 500, interactionId: 'j-1', now: 1001 })
      ),
      enqueueTableTask(tableId, () =>
        joinTable(db, { guildId, discordUserId: u2, tableId, amount: 500, interactionId: 'j-2', now: 1001 })
      ),
      enqueueTableTask(tableId, () =>
        joinTable(db, { guildId, discordUserId: u3, tableId, amount: 500, interactionId: 'j-3', now: 1001 })
      ),
    ]);

    expect(results[0].ok).toBe(true);
    expect(results[0].autoStarted).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[2].ok).toBe(false);

    const view = getTableView(db, tableId);
    expect(view.table.status).toBe('playing');
    expect(view.players).toHaveLength(2);
  });

  it('rejects stale state_version buttons and enforces chip conservation + ledger invariant', () => {
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 500,
      interactionId: 'start-1',
      now: 1000,
    });
    const tableId = created.table.id;

    joinTable(db, { guildId, discordUserId: u2, tableId, amount: 500, interactionId: 'j-1', now: 1001 });
    const started = startTable(db, { guildId, discordUserId: u1, tableId, now: 1002 });
    expect(started.ok).toBe(true);

    // Stale state_version 999 must be rejected.
    const staleRes = submitHandAction(db, {
      tableId,
      discordUserId: u1,
      action: ACTION.CALL,
      stateVersion: 999,
      interactionId: 'act-stale',
      now: 1003,
    });
    expect(staleRes.ok).toBe(false);

    // Valid fold from first-to-act (u1 = dealer/SB in heads-up).
    const foldRes = submitHandAction(db, {
      tableId,
      discordUserId: u1,
      action: ACTION.FOLD,
      stateVersion: 0,
      interactionId: 'act-1',
      now: 1004,
    });
    expect(foldRes.ok).toBe(true);
    expect(foldRes.settled).toBe(true);

    const view = getTableView(db, tableId);
    const totalStack = view.players.reduce((s, p) => s + p.stack, 0);
    expect(totalStack).toBe(1000);

    // Top-up during intermission.
    const topUp = addChips(db, {
      tableId,
      discordUserId: u1,
      amount: 100,
      interactionId: 'topup-1',
      now: 1005,
    });
    expect(topUp.ok).toBe(true);
    expect(topUp.mode).toBe('top_up');

    // Advance intermission after 10s -> starts Hand #2.
    const adv = advanceIntermission(db, tableId, 1020);
    expect(adv.startedNextHand).toBe(true);

    // Add Chips modal submitted AFTER next hand started must be rejected.
    const lateTopUp = addChips(db, {
      tableId,
      discordUserId: u1,
      amount: 50,
      interactionId: 'topup-late',
      now: 1021,
    });
    expect(lateTopUp.ok).toBe(false);

    // Verify ledger invariant for both users.
    const dbU1 = getOrCreateUser(db, guildId, u1, 1000);
    const dbU2 = getOrCreateUser(db, guildId, u2, 1000);
    expect(verifyUserLedgerInvariant(db, dbU1.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, dbU2.id)).toBe(true);
  });

  it('dissolves waiting table and refunds all players when host leaves', () => {
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 400,
      interactionId: 'start-1',
      now: 1000,
    });
    const tableId = created.table.id;
    joinTable(db, { guildId, discordUserId: u2, tableId, amount: 300, interactionId: 'j-1', now: 1001 });

    const leaveRes = leaveTable(db, { guildId, discordUserId: u1, tableId, now: 1002 });
    expect(leaveRes.ok).toBe(true);
    expect(leaveRes.dissolved).toBe(true);

    const dbU1 = getOrCreateUser(db, guildId, u1, 1000);
    const dbU2 = getOrCreateUser(db, guildId, u2, 1000);
    expect(dbU1.balance).toBe(1000);
    expect(dbU2.balance).toBe(1000);
    expect(verifyUserLedgerInvariant(db, dbU1.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, dbU2.id)).toBe(true);
  });

  it('allows host to kick a waiting player and dissolves playing table when host leaves', () => {
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 400,
      interactionId: 'start-kick',
      now: 1000,
    });
    const tableId = created.table.id;
    joinTable(db, { guildId, discordUserId: u2, tableId, amount: 300, interactionId: 'j-kick-1', now: 1001 });
    joinTable(db, { guildId, discordUserId: u3, tableId, amount: 300, interactionId: 'j-kick-2', now: 1002 });

    // Non-host cannot kick.
    const badKick = kickPlayer(db, { guildId, hostDiscordId: u2, targetDiscordId: u3, tableId, now: 1003 });
    expect(badKick.ok).toBe(false);

    // Host kicks u3 -> u3 refunded.
    const kickRes = kickPlayer(db, { guildId, hostDiscordId: u1, targetDiscordId: u3, tableId, now: 1004 });
    expect(kickRes.ok).toBe(true);
    expect(kickRes.refundedAmount).toBe(300);
    expect(getOrCreateUser(db, guildId, u3, 1000).balance).toBe(1000);

    // Start table, then host leaves -> table closes & refunds remaining stacks.
    startTable(db, { guildId, discordUserId: u1, tableId, now: 1005 });
    const hostLeave = leaveTable(db, { guildId, discordUserId: u1, tableId, now: 1006 });
    expect(hostLeave.ok).toBe(true);
    expect(hostLeave.dissolved).toBe(true);
    expect(getTableView(db, tableId).table.status).toBe('closed');
  });
});
