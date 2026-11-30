/**
 * Text rendering of the auction board for Discord embeds (the canvas renderer comes later).
 * Pure functions over the public view: hidden items only ever show their footprint.
 *
 * Every item gets one symbol that fills all of its cells; the legend says which symbols are
 * still hidden ("???") and what the revealed ones are.
 */

const SYMBOLS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const itemSymbol = idx => SYMBOLS[idx] ?? '?';

export function renderBoardGrid(board) {
  const grid = Array.from({ length: board.rows }, () => new Array(board.cols).fill('.'));
  for (const it of board.items) {
    for (let y = it.y; y < it.y + it.h; y++) {
      for (let x = it.x; x < it.x + it.w; x++) grid[y][x] = itemSymbol(it.idx);
    }
  }
  return grid.map(row => row.join(' ')).join('\n');
}

export function renderLegend(board) {
  return board.items
    .map(it => {
      const symbol = itemSymbol(it.idx);
      return it.revealed
        ? `${symbol}  ${it.item.name} · ${it.item.rarity} · ${it.item.value}`
        : `${symbol}  ??? · ${it.w}×${it.h}`;
    })
    .join('\n');
}
