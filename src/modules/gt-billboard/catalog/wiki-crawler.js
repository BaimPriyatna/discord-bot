/**
 * Growtopia Wiki item catalog crawler.
 *
 * Fetches two lists from the MediaWiki API:
 *   - Category:Item   → all item names (for general autocomplete/validation)
 *   - Category:Farmables → items that have a seed in-game
 *
 * Seed names are derived as "[Item Name] Seed" — there is no separate wiki
 * page for most seeds. The farmables list is the authoritative source for
 * which seeds actually exist.
 *
 * Run manually:
 *   node src/modules/gt-billboard/catalog/wiki-crawler.js
 *
 * Or via:
 *   npm run gt:crawl
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const WIKI_API    = 'https://growtopiawiki.com/api.php';
const OUTPUT_PATH = path.resolve(__dirname, '../../../../data/gt-catalog/items.json');

const REQUEST_DELAY_MS = 500;
const PAGE_BATCH_SIZE  = 500;

// ── Helpers ──────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'DiscordBot-GTBillboard/1.0 (catalog sync)' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.json();
}

// ── Fetch all members of a category (handles pagination) ─────────────────────

async function fetchCategory(categoryTitle) {
  const names = [];
  let cmcontinue = null;
  let page = 0;

  do {
    const params = new URLSearchParams({
      action:  'query',
      list:    'categorymembers',
      cmtitle: categoryTitle,
      cmlimit: String(PAGE_BATCH_SIZE),
      format:  'json',
    });
    if (cmcontinue) params.set('cmcontinue', cmcontinue);

    const data = await fetchJson(`${WIKI_API}?${params}`);

    const members = data?.query?.categorymembers ?? [];
    for (const m of members) {
      if (m.ns === 0 && m.title) names.push(m.title);
    }

    cmcontinue = data?.continue?.cmcontinue ?? null;
    page++;
    process.stdout.write(`\r[crawler] ${categoryTitle} — page ${page}, ${names.length} items...`);

    if (cmcontinue) await sleep(REQUEST_DELAY_MS);
  } while (cmcontinue);

  process.stdout.write('\n');
  return names;
}

// ── Build and save catalog ────────────────────────────────────────────────────

async function crawlAndSave() {
  console.log('[crawler] Fetching Category:Item...');
  const allItems = await fetchCategory('Category:Item');
  console.log(`[crawler] Total items: ${allItems.length}`);

  await sleep(REQUEST_DELAY_MS);

  console.log('[crawler] Fetching Category:Farmables...');
  const farmables = await fetchCategory('Category:Farmables');

  // Filter out meta-pages that sneak into the Farmables category
  // (e.g. "Farmable", "Farmability Guide" are guide pages, not actual items)
  const allItemSet = new Set(allItems);
  const validFarmables = farmables.filter(name => allItemSet.has(name));

  console.log(`[crawler] Farmable items (with seeds): ${validFarmables.length}`);

  const catalog = {
    generated_at: new Date().toISOString(),
    count: allItems.length,
    farmable_count: validFarmables.length,
    // All item names, sorted alphabetically.
    items: [...allItems].sort((a, b) => a.localeCompare(b)),
    // Items that have a seed. Seed name = "[Item Name] Seed".
    farmables: [...validFarmables].sort((a, b) => a.localeCompare(b)),
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(catalog, null, 2), 'utf8');
  console.log(`[crawler] Catalog saved to ${OUTPUT_PATH}`);

  return { itemCount: allItems.length, farmableCount: validFarmables.length };
}

// ── Entry point ───────────────────────────────────────────────────────────────

export async function crawlCatalog() {
  const result = await crawlAndSave();
  return result;
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  crawlCatalog()
    .then(({ itemCount, farmableCount }) => {
      console.log(`[crawler] Done. ${itemCount} items, ${farmableCount} with seeds.`);
      process.exit(0);
    })
    .catch(err => {
      console.error('[crawler] Failed:', err);
      process.exit(1);
    });
}
