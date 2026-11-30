import { pathToFileURL } from 'url';
import { Client, GatewayIntentBits, REST, Routes, Events } from 'discord.js';
import { openDatabase, parseEnvFile, resolveBotConfig } from './shared/database.js';
import { syncAppEmojis } from './shared/emojis.js';

// ── Game handlers ────────────────────────────────────────────────────────────
// Add a new module by importing its handler and pushing it to this array.
// Each handler must export: commands[], handleCommand(), handleComponent(), onReady()
import * as pokerHandler from './modules/poker/handler.js';
import * as buckshotHandler from './modules/buckshot/handler.js';
import * as roastHandler from './modules/roast/handler.js';
import * as curseHandler from './modules/curse/handler.js';
import * as auctionHandler from './modules/auction/handler.js';
import * as stashHandler from './modules/stash/handler.js';
import * as gtBillboardHandler from './modules/gt-billboard/handler.js';

const GAME_HANDLERS = [
  pokerHandler, buckshotHandler, roastHandler, curseHandler,
  auctionHandler, stashHandler, gtBillboardHandler,
];

// ── Build combined command list ──────────────────────────────────────────────
const ALL_COMMANDS = GAME_HANDLERS.flatMap(h => h.commands);

// ── Bot startup ──────────────────────────────────────────────────────────────
export async function startBot({
  token,
  clientId,
  guildId,
  dbPath,
} = {}) {
  const formEnv = parseEnvFile('.env');
  const resolvedDbPath =
    dbPath || process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || formEnv.BOT_DB_PATH || 'data/bot.db';

  const db = openDatabase(resolvedDbPath);
  const cfg = resolveBotConfig(db, { envPath: '.env' });

  token = token || cfg.DISCORD_TOKEN;
  clientId = clientId || cfg.DISCORD_CLIENT_ID;
  guildId = guildId || cfg.DISCORD_GUILD_ID;

  if (!token)    throw new Error('DISCORD_TOKEN is required (fill .env form or set env var).');
  if (!clientId) throw new Error('DISCORD_CLIENT_ID is required (fill .env form or set env var).');

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  // Register slash commands.
  const rest = new REST({ version: '10' }).setToken(token);
  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: ALL_COMMANDS });
    console.log(`[bot] Registered ${ALL_COMMANDS.length} guild commands for ${guildId}`);
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body: ALL_COMMANDS });
    console.log(`[bot] Registered ${ALL_COMMANDS.length} global commands (use DISCORD_GUILD_ID for instant sync)`);
  }

  // On ready: sync application emojis, then run each module's recovery/init.
  client.once(Events.ClientReady, async c => {
    console.log(`[bot] Logged in as ${c.user.tag}`);
    await syncAppEmojis(client);
    for (const handler of GAME_HANDLERS) {
      await handler.onReady(client, db);
    }
  });

  // Dispatch interactions to the correct game handler.
  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.guildId) return;
    try {
      if (interaction.isChatInputCommand()) {
        for (const handler of GAME_HANDLERS) {
          await handler.handleCommand(interaction, db);
        }
      } else if (interaction.isButton() || interaction.isModalSubmit() || interaction.isStringSelectMenu()) {
        for (const handler of GAME_HANDLERS) {
          const handled = await handler.handleComponent(interaction, client, db);
          if (handled) break;
        }
      }
    } catch (err) {
      console.error('[bot] Unhandled interaction error:', err);
      const payload = { content: 'An unexpected error occurred.', ephemeral: true };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
  });

  await client.login(token);
  return { client, db };
}

// Run directly when executed as main module.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startBot().catch(err => {
    console.error('[bot] Failed to start:', err);
    process.exit(1);
  });
}
