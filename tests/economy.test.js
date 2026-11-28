import { describe, it, expect, beforeEach } from 'vitest';
import { openDatabase } from '../src/shared/database.js';
import {
  getOrCreateUser,
  claimDaily,
  verifyUserLedgerInvariant,
  DAILY_COOLDOWN_SEC,
} from '../src/shared/transactions.js';

describe('economy & ledger', () => {
  let db;
  const guildId = '111111111111111111';
  const userId = '222222222222222222';

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('grants starting chips on first interaction and satisfies ledger invariant', () => {
    const user = getOrCreateUser(db, guildId, userId, 1000);
    expect(user.balance).toBe(1000);
    expect(verifyUserLedgerInvariant(db, user.id)).toBe(true);

    // Second call returns same account without granting again.
    const same = getOrCreateUser(db, guildId, userId, 1005);
    expect(same.id).toBe(user.id);
    expect(same.balance).toBe(1000);
  });

  it('enforces rolling 24h UTC cooldown and idempotency on daily claim', () => {
    const t0 = 1700000000;
    const first = claimDaily(db, guildId, userId, 'int-1', t0);
    expect(first.ok).toBe(true);
    expect(first.reward).toBe(200);
    expect(first.balanceAfter).toBe(1200);

    // Duplicate interaction ID is rejected even if time passed.
    const dup = claimDaily(db, guildId, userId, 'int-1', t0 + DAILY_COOLDOWN_SEC + 10);
    expect(dup.ok).toBe(false);
    expect(dup.duplicate).toBe(true);

    // Claim before 24h is rejected with cooldown.
    const early = claimDaily(db, guildId, userId, 'int-2', t0 + DAILY_COOLDOWN_SEC - 1);
    expect(early.ok).toBe(false);
    expect(early.reason).toBe('cooldown');
    expect(early.nextClaimAt).toBe(t0 + DAILY_COOLDOWN_SEC);

    // Claim at exactly 24h succeeds.
    const second = claimDaily(db, guildId, userId, 'int-3', t0 + DAILY_COOLDOWN_SEC);
    expect(second.ok).toBe(true);
    expect(second.balanceAfter).toBe(1400);

    const user = getOrCreateUser(db, guildId, userId, t0);
    expect(verifyUserLedgerInvariant(db, user.id)).toBe(true);
  });
});
