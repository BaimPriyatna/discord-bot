import fs from 'node:fs';
import path from 'node:path';

const MANIFEST_PATH = path.resolve(process.cwd(), 'data', 'emojis.json');

let emojiMap = loadManifest();

function loadManifest() {
  try {
    if (fs.existsSync(MANIFEST_PATH)) {
      return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    }
  } catch {
    // Ignore malformed manifest and fall back to text.
  }
  return {};
}

export function reloadEmojiManifest() {
  emojiMap = loadManifest();
  return emojiMap;
}

export function setEmojiMap(map) {
  emojiMap = { ...map };
}

/**
 * Sync application emojis from Discord API on startup when manifest is empty or missing.
 */
export async function syncAppEmojis(client) {
  if (Object.keys(emojiMap).length > 0) return emojiMap;
  if (!client?.application?.emojis) return emojiMap;

  try {
    const fetched = await client.application.emojis.fetch();
    const map = {};
    for (const emoji of fetched.values()) {
      map[emoji.name] = emoji.animated
        ? `<a:${emoji.name}:${emoji.id}>`
        : `<:${emoji.name}:${emoji.id}>`;
    }
    if (Object.keys(map).length > 0) {
      emojiMap = map;
      fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
      fs.writeFileSync(MANIFEST_PATH, JSON.stringify(map, null, 2) + '\n');
    }
  } catch (err) {
    console.warn('[emojis] Could not fetch application emojis:', err.message || err);
  }
  return emojiMap;
}

export function getEmoji(name, fallback = '') {
  return emojiMap[name] ?? fallback;
}

export function getRarityEmoji(rarity) {
  return rarity ? getEmoji(`rarity_${rarity}`, '') : '';
}

export function getItemEmoji(itemId) {
  return itemId ? getEmoji(`item_${itemId}`, '') : '';
}

export function getTierEmoji(tier) {
  return tier ? getEmoji(`tier_${tier}`, '') : '';
}

export function getBotEmoji(botId) {
  if (!botId) return '';
  const clean = botId.startsWith('bot:') ? botId.slice(4) : botId;
  return getEmoji(`bot_${clean}`, '');
}

export function cardToEmojiName(card, { flip = false } = {}) {
  if (!card || card.length < 2) return null;
  const rawRank = card.slice(0, -1).toUpperCase();
  const rank = rawRank === 'T' ? '10' : rawRank;
  const suit = card.slice(-1).toUpperCase();
  return `card_${rank}${suit}${flip ? '_flip' : ''}`;
}
