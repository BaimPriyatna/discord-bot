import fs from 'node:fs';
import path from 'node:path';
import { REST, Routes } from 'discord.js';
import { openDatabase, parseEnvFile, resolveBotConfig } from '../src/shared/database.js';

const ROOT = process.cwd();
// `prefix` is added to the file name, so rarity/epic.png becomes the emoji `rarity_epic`
// and items/emojis/epic_1x1_a.png becomes `item_epic_1x1_a` (what /stash looks up).
const ASSET_DIRS = {
  cards: { dir: path.join(ROOT, 'assets', 'cards'), prefix: '' },
  emojis: { dir: path.join(ROOT, 'assets', 'emojis'), prefix: '' },
  auction: { dir: path.join(ROOT, 'assets', 'auction', 'emojis'), prefix: '' },
  rarity: { dir: path.join(ROOT, 'assets', 'rarity'), prefix: 'rarity_' },
  items: { dir: path.join(ROOT, 'assets', 'items', 'emojis'), prefix: 'item_' },
};
const MANIFEST_PATH = path.join(ROOT, 'data', 'emojis.json');

function parseArgs(argv) {
  const args = new Set(argv.slice(2));
  const onlyArg = argv.slice(2).find(a => a.startsWith('--only='));
  const namesArg = argv.slice(2).find(a => a.startsWith('--names='));
  return {
    force: args.has('--force'),
    dryRun: args.has('--dry-run'),
    only: onlyArg ? onlyArg.split('=')[1] : null,
    names: namesArg ? new Set(namesArg.split('=')[1].split(',').map(s => s.trim()).filter(Boolean)) : null,
  };
}

function collectEmojiFiles(only, names) {
  const dirs = only && ASSET_DIRS[only] ? [ASSET_DIRS[only]] : Object.values(ASSET_DIRS);
  const byName = new Map();

  for (const { dir, prefix } of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir).sort()) {
      const ext = path.extname(entry).toLowerCase();
      if (ext !== '.png' && ext !== '.gif') continue;
      const name = prefix + path.basename(entry, ext);
      if (names && !names.has(name)) continue;
      if (!/^[a-zA-Z0-9_]{2,32}$/.test(name)) {
        console.warn(`[skip] Invalid Discord emoji name: ${entry}`);
        continue;
      }
      // rarity/ and items/emojis/ ship both a .png and a .gif for some names; an emoji name can
      // exist only once, so the animated version wins.
      if (byName.get(name)?.animated && ext !== '.gif') continue;
      byName.set(name, { name, ext, animated: ext === '.gif', filePath: path.join(dir, entry) });
    }
  }
  return [...byName.values()];
}

function toDataUri(filePath, ext) {
  const mime = ext === '.gif' ? 'image/gif' : 'image/png';
  const base64 = fs.readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${base64}`;
}

function formatEmojiTag(emoji) {
  return emoji.animated ? `<a:${emoji.name}:${emoji.id}>` : `<:${emoji.name}:${emoji.id}>`;
}

async function main() {
  const { force, dryRun, only, names } = parseArgs(process.argv);
  const files = collectEmojiFiles(only, names);

  if (files.length === 0) {
    console.log('No emoji assets found in assets/cards, emojis, auction/emojis, rarity or items/emojis.');
    return;
  }

  if (dryRun) {
    console.log(`[dry-run] Found ${files.length} emoji files ready to upload:`);
    for (const f of files.slice(0, 10)) {
      console.log(`  - ${f.name} (${f.ext})`);
    }
    if (files.length > 10) console.log(`  ... and ${files.length - 10} more`);
    return;
  }

  const formEnv = parseEnvFile(path.join(ROOT, '.env'));
  const dbPath = process.env.BOT_DB_PATH || process.env.POKER_DB_PATH || formEnv.BOT_DB_PATH || 'data/bot.db';
  const db = openDatabase(dbPath);
  const cfg = resolveBotConfig(db, { envPath: path.join(ROOT, '.env') });

  const token = cfg.DISCORD_TOKEN;
  const clientId = cfg.DISCORD_CLIENT_ID;
  if (!token) throw new Error('DISCORD_TOKEN is required (fill .env form or set env var).');
  if (!clientId) throw new Error('DISCORD_CLIENT_ID is required (fill .env form or set env var).');

  const rest = new REST({ version: '10' }).setToken(token);
  const res = await rest.get(Routes.applicationEmojis(clientId));
  const existing = new Map((res.items ?? []).map(e => [e.name, e]));

  const manifest = {};
  for (const e of existing.values()) {
    manifest[e.name] = formatEmojiTag(e);
  }

  let uploaded = 0;
  let skipped = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const current = existing.get(file.name);

    if (current && !force) {
      skipped++;
      continue;
    }

    if (current && force) {
      await rest.delete(Routes.applicationEmoji(clientId, current.id));
    }

    const created = await rest.post(Routes.applicationEmojis(clientId), {
      body: {
        name: file.name,
        image: toDataUri(file.filePath, file.ext),
      },
    });

    manifest[created.name] = formatEmojiTag(created);
    uploaded++;
    console.log(`[${i + 1}/${files.length}] Uploaded ${formatEmojiTag(created)}`);
  }

  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');

  console.log(`Done. Uploaded: ${uploaded}, Skipped: ${skipped}, Total in manifest: ${Object.keys(manifest).length}`);
  console.log(`Saved emoji map -> ${MANIFEST_PATH}`);
}

main().catch(err => {
  console.error('[upload-emojis] Failed:', err.message || err);
  process.exit(1);
});
