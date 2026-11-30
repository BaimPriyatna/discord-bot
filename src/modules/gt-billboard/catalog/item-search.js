/**
 * In-memory item search backed by the catalog JSON.
 *
 * Loaded once at startup; used for autocomplete and validation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname    = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.resolve(__dirname, '../../../../data/gt-catalog/items.json');

const MAX_AUTOCOMPLETE_RESULTS = 25; // Discord autocomplete limit

let _items    = null; // string[] — all items, sorted alphabetically
let _itemsSet = null; // Set<string lowercase> — for O(1) lookup

function loadCatalog() {
  if (!fs.existsSync(CATALOG_PATH)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    return Array.isArray(raw.items) ? raw.items : [];
  } catch {
    return [];
  }
}

function ensureLoaded() {
  if (_items !== null) return;
  _items    = loadCatalog();
  _itemsSet = new Set(_items.map(n => n.toLowerCase()));
}

/**
 * Reload the catalog from disk (after a fresh parse).
 * @returns {number} item count
 */
export function reloadCatalog() {
  _items    = null;
  _itemsSet = null;
  ensureLoaded();
  return _items.length;
}

/**
 * Returns true if the name exactly matches a catalog entry (case-insensitive).
 * @param {string} name
 * @returns {boolean}
 */
export function isValidItem(name) {
  if (!name) return false;
  ensureLoaded();
  return _itemsSet.has(name.toLowerCase().trim());
}

/**
 * Resolve exact item name from catalog (preserving original casing).
 * @param {string} name
 * @returns {string|null}
 */
export function resolveItemName(name) {
  if (!name) return null;
  ensureLoaded();
  const lower = name.toLowerCase().trim();
  return _items.find(i => i.toLowerCase() === lower) ?? null;
}

/**
 * Search items for Discord autocomplete.
 * Returns at most 25 results, prefix matches first.
 * @param {string} query
 * @returns {string[]}
 */
export function searchItems(query) {
  ensureLoaded();
  if (!query || query.trim() === '') {
    return _items.slice(0, MAX_AUTOCOMPLETE_RESULTS);
  }

  const q = query.toLowerCase().trim();
  const startsWith = [];
  const contains   = [];

  for (const item of _items) {
    const lower = item.toLowerCase();
    if (lower.startsWith(q))    startsWith.push(item);
    else if (lower.includes(q)) contains.push(item);
    if (startsWith.length + contains.length >= MAX_AUTOCOMPLETE_RESULTS * 2) break;
  }

  return [...startsWith, ...contains].slice(0, MAX_AUTOCOMPLETE_RESULTS);
}

/**
 * Returns catalog metadata.
 * @returns {{ count: number, source: string|null, generatedAt: string|null }}
 */
export function getCatalogInfo() {
  if (!fs.existsSync(CATALOG_PATH)) {
    return { count: 0, source: null, generatedAt: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    return {
      count:       raw.count        ?? 0,
      source:      raw.source       ?? null,
      generatedAt: raw.generated_at ?? null,
    };
  } catch {
    return { count: 0, source: null, generatedAt: null };
  }
}
