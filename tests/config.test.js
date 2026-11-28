import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { openDatabase, resolveBotConfig } from '../src/shared/database.js';

describe('bot_config with .env form', () => {
  it('ingests .env values into SQLite, clears .env form, and reads from db afterwards', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-cfg-'));
    const envPath = path.join(tmpDir, '.env');
    const db = openDatabase(':memory:');

    fs.writeFileSync(
      envPath,
      'DISCORD_TOKEN="tok_123"\nDISCORD_CLIENT_ID=app_456\nDISCORD_GUILD_ID=guild_789\n',
      'utf8'
    );

    const first = resolveBotConfig(db, { envPath });
    expect(first.DISCORD_TOKEN).toBe('tok_123');
    expect(first.DISCORD_CLIENT_ID).toBe('app_456');
    expect(first.DISCORD_GUILD_ID).toBe('guild_789');

    // .env form should now be blanked out.
    const clearedEnv = fs.readFileSync(envPath, 'utf8');
    expect(clearedEnv).toContain('DISCORD_TOKEN=\n');
    expect(clearedEnv).not.toContain('tok_123');

    // Second run with blank .env must still return values from SQLite.
    const second = resolveBotConfig(db, { envPath });
    expect(second.DISCORD_TOKEN).toBe('tok_123');
    expect(second.DISCORD_CLIENT_ID).toBe('app_456');
    expect(second.DISCORD_GUILD_ID).toBe('guild_789');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
