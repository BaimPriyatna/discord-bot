import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import { getOrCreateUser, verifyUserLedgerInvariant } from '../src/shared/transactions.js';
import { recoverTables } from '../src/shared/recovery.js';
import {
  createTableWithCreator,
  joinTable,
  startTable,
  leaveTable,
  submitHandAction,
  WAITING_TIMEOUT_SEC,
} from '../src/modules/poker/modes/cash-game/cash-table.js';
import { ACTION } from '../src/modules/poker/core/betting.js';

describe('recovery', () => {
  let db;
  const guildId = '100000000000000001';
  const u1 = '200000000000000001';
  const u2 = '200000000000000002';

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('voids in-progress hand, refunds stacks with recovery_refund, and is idempotent', () => {
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 400,
      interactionId: 'start-1',
      now: 1000,
    });
    const tableId = created.table.id;
    joinTable(db, { guildId, discordUserId: u2, tableId, amount: 300, interactionId: 'j-1', now: 1001 });
    startTable(db, { guildId, discordUserId: u1, tableId, now: 1002 });

    // One bet placed in-memory, DB hand is in_progress.
    submitHandAction(db, {
      tableId,
      discordUserId: u1,
      action: ACTION.CALL,
      stateVersion: 0,
      interactionId: 'act-1',
      now: 1003,
    });

    const res1 = recoverTables(db, 1050);
    expect(res1.closedTableIds).toEqual([tableId]);

    const hand = db.prepare('SELECT status FROM hands WHERE table_id = ?').get(tableId);
    expect(hand.status).toBe('voided');

    const table = db.prepare('SELECT status FROM tables WHERE id = ?').get(tableId);
    expect(table.status).toBe('closed');

    // Balances restored to pre-hand stacks (1000 each).
    const dbU1 = getOrCreateUser(db, guildId, u1, 1000);
    const dbU2 = getOrCreateUser(db, guildId, u2, 1000);
    expect(dbU1.balance).toBe(1000);
    expect(dbU2.balance).toBe(1000);
    expect(verifyUserLedgerInvariant(db, dbU1.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, dbU2.id)).toBe(true);

    // Ledger used recovery_refund.
    const txs = db
      .prepare("SELECT type FROM chip_transactions WHERE type = 'recovery_refund'")
      .all();
    expect(txs).toHaveLength(2);

    // Running recovery again does not double-refund.
    const res2 = recoverTables(db, 1060);
    expect(res2.closedTableIds).toEqual([]);
    expect(getOrCreateUser(db, guildId, u1, 1000).balance).toBe(1000);
    expect(getOrCreateUser(db, guildId, u2, 1000).balance).toBe(1000);
  });

  it('refunds seated players during intermission on recovery', () => {
    const u3 = '200000000000000003';
    const created = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 500,
      interactionId: 'start-1',
      now: 1000,
    });
    const tableId = created.table.id;
    joinTable(db, { guildId, discordUserId: u2, tableId, amount: 500, interactionId: 'j-1', now: 1001 });
    joinTable(db, { guildId, discordUserId: u3, tableId, amount: 500, interactionId: 'j-2', now: 1001 });
    startTable(db, { guildId, discordUserId: u1, tableId, now: 1002 });

    // Play a quick hand to reach intermission (u1 folds, u2 folds, u3 wins).
    submitHandAction(db, { tableId, discordUserId: u1, action: ACTION.FOLD, stateVersion: 0, interactionId: 'a-1', now: 1003 });
    submitHandAction(db, { tableId, discordUserId: u2, action: ACTION.FOLD, stateVersion: 1, interactionId: 'a-2', now: 1004 });

    // Now in intermission with 3 seated players: recoverTables closes table and refunds all 3.
    const res = recoverTables(db, 1005);
    expect(res.closedTableIds).toEqual([tableId]);

    const dbU1 = getOrCreateUser(db, guildId, u1, 1000);
    const dbU2 = getOrCreateUser(db, guildId, u2, 1000);
    const dbU3 = getOrCreateUser(db, guildId, u3, 1000);
    expect(dbU1.balance + dbU2.balance + dbU3.balance).toBe(3000);
    expect(verifyUserLedgerInvariant(db, dbU1.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, dbU2.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, dbU3.id)).toBe(true);
  });

  it('preserves unexpired waiting tables and closes expired waiting tables', () => {
    const t1 = createTableWithCreator(db, {
      guildId,
      discordUserId: u1,
      buyInAmount: 300,
      interactionId: 'start-1',
      now: 1000,
    }).table.id;

    const t2 = createTableWithCreator(db, {
      guildId,
      discordUserId: u2,
      buyInAmount: 300,
      interactionId: 'start-2',
      now: 1500,
    }).table.id;

    // Recover at 1650: t1 expired (1000 + 600 = 1600 <= 1650), t2 still waiting (1500 + 600 = 2100 > 1650).
    const res = recoverTables(db, 1000 + WAITING_TIMEOUT_SEC + 50);
    expect(res.closedTableIds).toEqual([t1]);
    expect(res.preservedWaitingIds).toEqual([t2]);

    expect(getOrCreateUser(db, guildId, u1, 1000).balance).toBe(1000);
    expect(getOrCreateUser(db, guildId, u2, 1000).balance).toBe(700);
  });
});
