import path from 'node:path';

/**
 * Lazy, cached image loader for the auction assets.
 *
 *   auction/board-background.png   any size, scaled to cover the board
 *   auction/unknown.png            tile for hidden items, 128x128, repeated per cell
 *   items/images/<itemId>.png      item art (path comes from the item definition's `image`)
 *   items/emojis/<itemId>.png      1x1 items rendered as emoji (128x128, transparent)
 *   rarity/<rarity>.png            rarity badge, drawn separately from the item art
 *
 * A missing or unreadable file never throws: it resolves to null (warned once) and the renderer
 * falls back to a procedural drawing, so the board works before the art exists.
 */
export function createAssetStore({ assetDir, loadImage, logger = console }) {
  const cache = new Map();
  const root = path.resolve(assetDir);

  async function load(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);

    let image = null;
    const full = path.resolve(root, relPath);
    if (full === root || !full.startsWith(root + path.sep)) {
      logger.warn(`[auction] ignoring asset path outside the asset directory: ${relPath}`);
    } else {
      try {
        image = await loadImage(full);
      } catch {
        logger.warn(`[auction] asset not available, using a placeholder: ${relPath}`);
      }
    }
    cache.set(relPath, image);
    return image;
  }

  return {
    background: () => load('auction/board-background.png'),
    unknown: () => load('auction/unknown.png'),
    item: definition => (definition?.image ? load(definition.image) : Promise.resolve(null)),
    rarity: rarity => load(`rarity/${rarity}.png`),
    /** How many assets resolved to a real image vs. a placeholder (for diagnostics). */
    stats() {
      const values = [...cache.values()];
      return { loaded: values.filter(Boolean).length, missing: values.filter(v => !v).length };
    },
  };
}
