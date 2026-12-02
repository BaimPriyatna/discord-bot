/**
 * Text rendering of the auction board for Discord embeds (the canvas renderer comes later).
 * Pure functions over the public view: hidden items only ever show their footprint.
 *
 * Every item gets one symbol that fills all of its cells; the legend says which symbols are
 * still hidden ("???") and what the revealed ones are.
 */

import { getEmoji, getRarityEmoji, getItemEmoji } from '../../shared/emojis.js';

const SYMBOLS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const num = n => Number(n).toLocaleString('en-US');

export const itemSymbol = idx => SYMBOLS[idx] ?? '?';

export function renderBoardGrid(board) {
  const grid = Array.from({ length: board.rows }, () => new Array(board.cols).fill('.'));
  for (const it of board.items) {
    if (it.sizeRevealed || it.revealed) {
      const sym = itemSymbol(it.revealSeq ?? it.idx);
      for (let y = it.y; y < it.y + it.h; y++) {
        for (let x = it.x; x < it.x + it.w; x++) grid[y][x] = sym;
      }
    } else if (it.rarityRevealed && it.rarityCell) {
      grid[it.rarityCell.y][it.rarityCell.x] = '*';
    }
  }
  return grid.map(row => row.join(' ')).join('\n');
}

export function renderLegend(board, { rich = false, swappedIdx = null } = {}) {
  const visible = board.items
    .filter(it => it.sizeRevealed || it.rarityRevealed || it.revealed)
    .sort((a, b) => (a.revealSeq ?? a.idx) - (b.revealSeq ?? b.idx));

  if (visible.length === 0) {
    return rich ? '*No items revealed yet.*' : 'No items revealed yet.';
  }

  return visible
    .map(it => {
      const symbol = itemSymbol(it.revealSeq ?? it.idx);
      if (it.revealed) {
        if (!rich) return `${symbol}  ${it.item.name} · ${it.item.rarity} · ${it.item.value}`;
        const rarityIcon = getRarityEmoji(it.item.rarity);
        const itemIcon = getItemEmoji(it.item.id);
        const icons = [rarityIcon, itemIcon].filter(Boolean).join(' ');
        const prefix = icons ? `${icons} ` : '';
        const clover = swappedIdx?.has(it.idx) ? ` ${getEmoji('auction_unveil', '🍀')}` : '';
        return `\`${symbol}\` ${prefix}**${it.item.name}** · \`${num(it.item.value)}\`${clover}`;
      }

      if (it.rarityRevealed) {
        const sizeSuffix = it.sizeRevealed ? ` · ${it.w}×${it.h}` : '';
        if (!rich) return `${symbol}  ??? · ${it.rarity}${sizeSuffix}`;
        const rarityIcon = getRarityEmoji(it.rarity);
        const prefix = rarityIcon ? `${rarityIcon} ` : `**${it.rarity}** `;
        return `\`${symbol}\` ${prefix}???${sizeSuffix}`;
      }

      if (!rich) return `${symbol}  ??? · ${it.w}×${it.h}`;
      const hiddenIcon = getEmoji('auction_hidden', '');
      const hiddenPrefix = hiddenIcon ? `${hiddenIcon} ` : '';
      return `\`${symbol}\` ${hiddenPrefix}??? · ${it.w}×${it.h}`;
    })
    .join('\n');
}
