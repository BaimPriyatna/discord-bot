/** Pure geometry for the board image (no canvas involved). */

export function boardPixelSize(board, cellSize) {
  return { width: board.cols * cellSize, height: board.rows * cellSize };
}

/**
 * Pixel rectangles for every item: `rect` is the full footprint, `inner` is inset by `gap` so
 * neighbouring items are visibly separated.
 */
export function computeLayout(board, { cellSize, gap }) {
  return board.items
    .filter(it => it.x != null && it.w != null && (it.sizeRevealed || it.revealed || it.sizeRevealed === undefined))
    .map(it => {
      const rect = { x: it.x * cellSize, y: it.y * cellSize, w: it.w * cellSize, h: it.h * cellSize };
      return {
        idx: it.idx,
        revealSeq: it.revealSeq ?? it.idx,
        revealed: it.revealed,
        sizeRevealed: Boolean(it.sizeRevealed || it.revealed || it.sizeRevealed === undefined),
        rarityRevealed: Boolean(it.rarityRevealed || it.revealed),
        rarity: it.rarity ?? it.item?.rarity ?? null,
        rarityCell: it.rarityCell ?? null,
        item: it.item ?? null,
        cells: { w: it.w, h: it.h },
        rect,
        inner: { x: rect.x + gap, y: rect.y + gap, w: rect.w - 2 * gap, h: rect.h - 2 * gap },
      };
    });
}

/** Largest rectangle with the source aspect ratio that fits inside `box`, centered. */
export function containFit(srcW, srcH, box) {
  const scale = Math.min(box.w / srcW, box.h / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Smallest rectangle with the source aspect ratio that covers `box` (crop overflow). */
export function coverFit(srcW, srcH, box) {
  const scale = Math.max(box.w / srcW, box.h / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
