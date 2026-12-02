import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import {
  getOrCreateUser,
  transferChips,
  verifyUserLedgerInvariant,
  DEFAULT_STARTING_CHIPS,
} from '../src/shared/transactions.js';
import { handleSlashCommand, isBotOwner } from '../src/modules/poker/commands.js';

const GUILD = '100000000000000001';
const OWNER = '200000000000000000';
const ALICE = '200000000000000001';
const BOB = '200000000000000002';

describe('chip transfer', () => {
  let db;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('deducts from sender and credits recipient for regular members, preserving ledger invariant', () => {
    const alice = getOrCreateUser(db, GUILD, ALICE, 100);
    const bob = getOrCreateUser(db, GUILD, BOB, 100);

    const res = transferChips(db, {
      guildId: GUILD,
      fromDiscordId: ALICE,
      toDiscordId: BOB,
      amount: 350,
      isOwner: false,
      interactionId: 'tx-1',
      now: 200,
    });

    expect(res).toEqual({
      ok: true,
      isOwner: false,
      amount: 350,
      senderBalanceAfter: DEFAULT_STARTING_CHIPS - 350,
      recipientBalanceAfter: DEFAULT_STARTING_CHIPS + 350,
    });
    expect(verifyUserLedgerInvariant(db, alice.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, bob.id)).toBe(true);
  });

  it('rejects regular member transfer when balance is insufficient without changing either account', () => {
    const alice = getOrCreateUser(db, GUILD, ALICE, 100);
    const bob = getOrCreateUser(db, GUILD, BOB, 100);

    const res = transferChips(db, {
      guildId: GUILD,
      fromDiscordId: ALICE,
      toDiscordId: BOB,
      amount: DEFAULT_STARTING_CHIPS + 1,
      isOwner: false,
      interactionId: 'tx-insuff',
      now: 200,
    });

    expect(res.ok).toBe(false);
    expect(res.error).toBe('Not enough balance.');
    expect(getOrCreateUser(db, GUILD, ALICE).balance).toBe(DEFAULT_STARTING_CHIPS);
    expect(getOrCreateUser(db, GUILD, BOB).balance).toBe(DEFAULT_STARTING_CHIPS);
    expect(verifyUserLedgerInvariant(db, alice.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, bob.id)).toBe(true);
  });

  it('rejects self-transfer and invalid amounts for regular members', () => {
    expect(transferChips(db, {
      guildId: GUILD, fromDiscordId: ALICE, toDiscordId: ALICE, amount: 100, interactionId: 'self-1',
    }).ok).toBe(false);

    expect(transferChips(db, {
      guildId: GUILD, fromDiscordId: ALICE, toDiscordId: BOB, amount: 0, interactionId: 'zero-1',
    }).ok).toBe(false);

    expect(transferChips(db, {
      guildId: GUILD, fromDiscordId: ALICE, toDiscordId: BOB, amount: -50, interactionId: 'neg-1',
    }).ok).toBe(false);
  });

  it('allows owner to transfer unlimited chips regardless of owner balance without deducting owner', () => {
    const owner = getOrCreateUser(db, GUILD, OWNER, 100);
    const bob = getOrCreateUser(db, GUILD, BOB, 100);

    const res = transferChips(db, {
      guildId: GUILD,
      fromDiscordId: OWNER,
      toDiscordId: BOB,
      amount: 50_000_000,
      isOwner: true,
      interactionId: 'owner-tx-1',
      now: 200,
    });

    expect(res).toEqual({
      ok: true,
      isOwner: true,
      amount: 50_000_000,
      recipientBalanceAfter: DEFAULT_STARTING_CHIPS + 50_000_000,
    });
    expect(getOrCreateUser(db, GUILD, OWNER).balance).toBe(owner.balance);
    expect(verifyUserLedgerInvariant(db, owner.id)).toBe(true);
    expect(verifyUserLedgerInvariant(db, bob.id)).toBe(true);
  });

  it('enforces idempotency for both member and owner transfers', () => {
    const a1 = transferChips(db, {
      guildId: GUILD, fromDiscordId: ALICE, toDiscordId: BOB, amount: 100, interactionId: 'dup-m',
    });
    const a2 = transferChips(db, {
      guildId: GUILD, fromDiscordId: ALICE, toDiscordId: BOB, amount: 100, interactionId: 'dup-m',
    });
    expect(a1.ok).toBe(true);
    expect(a2.duplicate).toBe(true);

    const o1 = transferChips(db, {
      guildId: GUILD, fromDiscordId: OWNER, toDiscordId: BOB, amount: 5000, isOwner: true, interactionId: 'dup-o',
    });
    const o2 = transferChips(db, {
      guildId: GUILD, fromDiscordId: OWNER, toDiscordId: BOB, amount: 5000, isOwner: true, interactionId: 'dup-o',
    });
    expect(o1.ok).toBe(true);
    expect(o2.duplicate).toBe(true);
  });

  it('detects bot owner from application.owner and handles /transfer slash command', async () => {
    const client = { application: { owner: { id: OWNER } } };
    expect(await isBotOwner(client, OWNER)).toBe(true);
    expect(await isBotOwner(client, ALICE)).toBe(false);

    const reply = vi.fn(async () => {});
    await handleSlashCommand({
      id: 'cmd-1',
      guildId: GUILD,
      commandName: 'transfer',
      user: { id: OWNER },
      client,
      options: {
        getUser: () => ({ id: BOB, bot: false }),
        getInteger: () => 25000,
      },
      reply,
    }, db);

    expect(reply).toHaveBeenCalledTimes(1);
    expect(getOrCreateUser(db, GUILD, BOB).balance).toBe(DEFAULT_STARTING_CHIPS + 25000);
  });
});
