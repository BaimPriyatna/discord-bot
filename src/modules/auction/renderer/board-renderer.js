import { createHash } from 'node:crypto';
import path from 'node:path';
import { createAssetStore } from './assets.js';
import { drawSymbol, symbolSize } from './bitmap-font.js';
import { boardPixelSize, computeLayout, containFit, coverFit } from './layout.js';
import { itemSymbol } from '../text-board.js';

export const RARITY_COLORS = Object.freeze({
  common: '#9aa0a6',
  uncommon: '#43a047',
  rare: '#1e88e5',
  epic: '#8e24aa',
  legendary: '#fb8c00',
  mythic: '#e91e63',
  secret: '#88c8f8',  // blue crystal
});

// Colors extracted directly from assets/rarity/secret.png — the 5 dominant crystal colors + shadow/white.
// Slightly saturated beyond raw extract for distinct gradient stops, but kept pastel (not full vivid).
const CRYSTAL_PALETTE = Object.freeze({
  shadow:   '#180838',  // deep purple-black outline
  white:    '#f8f8f8',  // crystal core highlight
  blue:     '#88c8f8',  // blue crystal — softened from raw #a8d8f8, still distinct
  lavender: '#c898f8',  // lavender — from raw #d8b8f8, pushed slightly violet
  pink:     '#f890e0',  // pink — from raw #f8b8f8, pushed slightly magenta
  gold:     '#f8d868',  // gold — from raw #f8e8a8, warmed up
  mint:     '#70ddb8',  // mint — from raw #98e8d8, slightly more saturated
});

const COLORS = {
  background: '#12151c',
  gridLine: '#1b2029',
  hiddenFill: '#1f2430',
  hiddenMark: '#3b4252',
  hiddenBorder: '#2b303b',
  tag: 'rgba(0, 0, 0, 0.72)',
  tagText: '#ffffff',
  swap: '#ffd54f',
  panelBase: '#101418',
};

/** Mix a #rrggbb colour toward `base` (0 = colour, 1 = base). */
export function tint(hex, base, amount) {
  const parse = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [r1, g1, b1] = parse(hex);
  const [r2, g2, b2] = parse(base);
  const mix = (a, b) => Math.round(a + (b - a) * amount);
  return `rgb(${mix(r1, r2)}, ${mix(g1, g2)}, ${mix(b1, b2)})`;
}

function drawBackground(g, width, height, cellSize, image) {
  if (image) {
    const r = coverFit(image.width, image.height, { x: 0, y: 0, w: width, h: height });
    g.drawImage(image, r.x, r.y, r.w, r.h);
    return;
  }
  g.fillStyle = COLORS.background;
  g.fillRect(0, 0, width, height);
  g.strokeStyle = COLORS.gridLine;
  g.lineWidth = 1;
  for (let x = 0; x <= width; x += cellSize) {
    g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, height); g.stroke();
  }
  for (let y = 0; y <= height; y += cellSize) {
    g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(width, y + 0.5); g.stroke();
  }
}

function drawHiddenTile(g, tile, unknownImage, cellSize) {
  const { rect, inner } = tile;
  if (unknownImage) {
    g.save();
    g.beginPath();
    g.rect(inner.x, inner.y, inner.w, inner.h);
    g.clip();
    for (let cy = 0; cy < tile.cells.h; cy++) {
      for (let cx = 0; cx < tile.cells.w; cx++) {
        g.drawImage(unknownImage, rect.x + cx * cellSize, rect.y + cy * cellSize, cellSize, cellSize);
      }
    }
    g.restore();
    return;
  }
  g.fillStyle = COLORS.hiddenFill;
  g.fillRect(inner.x, inner.y, inner.w, inner.h);
  const scale = Math.max(4, Math.min(10, Math.floor(Math.min(inner.w, inner.h) / 14)));
  const { w, h } = symbolSize(scale);
  drawSymbol(g, '?', inner.x + (inner.w - w) / 2, inner.y + (inner.h - h) / 2, scale, COLORS.hiddenMark);
}

function drawRevealedTile(g, tile, artImage, symbol, config) {
  const { inner } = tile;
  const color = RARITY_COLORS[tile.item.rarity] ?? RARITY_COLORS.common;

  if (tile.item.rarity === 'secret') {
    // Dark base, then 5-color crystal gradient on top at equal intervals.
    g.fillStyle = tint(CRYSTAL_PALETTE.shadow, COLORS.panelBase, 0.5);
    g.fillRect(inner.x, inner.y, inner.w, inner.h);
    const bgGrad = g.createLinearGradient(inner.x, inner.y, inner.x + inner.w, inner.y + inner.h);
    bgGrad.addColorStop(0,    'rgba(136, 200, 248, 0.28)');  // blue
    bgGrad.addColorStop(0.25, 'rgba(200, 152, 248, 0.26)');  // lavender
    bgGrad.addColorStop(0.5,  'rgba(248, 144, 224, 0.24)');  // pink
    bgGrad.addColorStop(0.75, 'rgba(248, 216, 104, 0.20)');  // gold
    bgGrad.addColorStop(1,    'rgba(112, 221, 184, 0.18)');  // mint
    g.fillStyle = bgGrad;
  } else {
    g.fillStyle = tint(color, COLORS.panelBase, 0.78);
  }
  g.fillRect(inner.x, inner.y, inner.w, inner.h);

  const pad = config.render.itemPadding;
  const box = { x: inner.x + pad, y: inner.y + pad, w: inner.w - 2 * pad, h: inner.h - 2 * pad };
  if (artImage) {
    const r = containFit(artImage.width, artImage.height, box);
    g.drawImage(artImage, r.x, r.y, r.w, r.h);
  } else {
    const scale = Math.max(5, Math.min(14, Math.floor(Math.min(box.w, box.h) / 9)));
    const { w, h } = symbolSize(scale);
    drawSymbol(g, symbol, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, scale, color);
  }
}

// 11x11 pixel-art 4-leaf clover (2x scale = 22x22 px) for Final Unveil Luck swaps.
const CLOVER_ROWS = [
  '...KK.KK...',
  '..KLLKLLK..',
  '..KLGKLGK..',
  '.KKGKGKGKK.',
  'KLLGGKGGLLK',
  'KLGGGYGGGLK',
  '.KKGKGKGKK.',
  '..KGDKDGK..',
  '..KKDKDKK..',
  '....KDK....',
  '....KK.....',
];
const CLOVER_PALETTE = {
  K: '#0c0e14',
  D: '#1b5e20',
  G: '#43a047',
  L: '#a5f59c',
  Y: '#ffd54f',
};

function drawSwapClover(g, tile) {
  const scale = 2;
  const size = CLOVER_ROWS.length * scale;
  const x0 = tile.inner.x + tile.inner.w - size - 4;
  const y0 = tile.inner.y + tile.inner.h - size - 4;
  for (let r = 0; r < CLOVER_ROWS.length; r++) {
    const row = CLOVER_ROWS[r];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      g.fillStyle = CLOVER_PALETTE[ch];
      g.fillRect(x0 + c * scale, y0 + r * scale, scale, scale);
    }
  }
}

// Crystal gradient border for secret rarity tiles. Colors extracted from assets/rarity/secret.png.
// 5 colors distributed evenly: blue → lavender → pink → gold → mint.
// Fully within inner bounds so no side is clipped, even for tiles at canvas edge.
function drawSecretBorder(g, tile) {
  const { inner } = tile;
  const lw = 5;
  const inset = lw / 2 + 1;
  const x = inner.x + inset;
  const y = inner.y + inset;
  const w = inner.w - inset * 2;
  const h = inner.h - inset * 2;

  // Glow pass: lavender aura fully inside inner.
  g.save();
  g.shadowColor = CRYSTAL_PALETTE.lavender;
  g.shadowBlur = 14;
  g.lineWidth = lw;
  g.strokeStyle = CRYSTAL_PALETTE.lavender;
  g.strokeRect(x, y, w, h);
  g.restore();

  // Main 5-color gradient stroke.
  const grad = g.createLinearGradient(inner.x, inner.y, inner.x + inner.w, inner.y + inner.h);
  grad.addColorStop(0,    CRYSTAL_PALETTE.blue);
  grad.addColorStop(0.25, CRYSTAL_PALETTE.lavender);
  grad.addColorStop(0.5,  CRYSTAL_PALETTE.pink);
  grad.addColorStop(0.75, CRYSTAL_PALETTE.gold);
  grad.addColorStop(1,    CRYSTAL_PALETTE.mint);
  g.lineWidth = lw;
  g.strokeStyle = grad;
  g.strokeRect(x, y, w, h);

  // Thin white inner shimmer.
  g.lineWidth = 1;
  g.strokeStyle = CRYSTAL_PALETTE.white;
  g.globalAlpha = 0.35;
  g.strokeRect(x + lw, y + lw, w - lw * 2, h - lw * 2);
  g.globalAlpha = 1;
}

function drawBorder(g, tile) {
  const { inner } = tile;
  const rarity = tile.revealed ? tile.item.rarity : (tile.rarityRevealed ? tile.rarity : null);

  if (rarity === 'secret') {
    drawSecretBorder(g, tile);
    return;
  }

  const color = rarity ? (RARITY_COLORS[rarity] ?? RARITY_COLORS.common) : COLORS.hiddenBorder;
  g.lineWidth = 3;
  g.strokeStyle = color;
  const half = g.lineWidth / 2;
  g.strokeRect(inner.x + half, inner.y + half, inner.w - g.lineWidth, inner.h - g.lineWidth);
}

function drawRarityHint(g, cell, rarity, rarityImage, cellSize, gap) {
  const color = RARITY_COLORS[rarity] ?? RARITY_COLORS.common;
  const x = cell.x * cellSize + gap;
  const y = cell.y * cellSize + gap;
  const w = cellSize - 2 * gap;
  const h = cellSize - 2 * gap;
  const cx = x + w / 2;
  const cy = y + h / 2;

  g.save();
  // Soft radial glow inside the single grid cell.
  const grad = g.createRadialGradient(cx, cy, w * 0.05, cx, cy, w * 0.55);
  grad.addColorStop(0, color);
  grad.addColorStop(0.55, tint(color, COLORS.panelBase, 0.45));
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.globalAlpha = 0.65;
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);

  g.globalAlpha = 0.95;
  if (rarityImage) {
    const pad = Math.round(Math.min(w, h) * 0.16);
    const r = containFit(rarityImage.width, rarityImage.height, { x: x + pad, y: y + pad, w: w - 2 * pad, h: h - 2 * pad });
    g.drawImage(rarityImage, r.x, r.y, r.w, r.h);
  } else {
    // Fallback diamond emblem when rarity asset is unavailable.
    const r = Math.min(w, h) * 0.28;
    g.beginPath();
    g.moveTo(cx, cy - r);
    g.lineTo(cx + r * 0.85, cy);
    g.lineTo(cx, cy + r);
    g.lineTo(cx - r * 0.85, cy);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = '#ffffff';
    g.stroke();
  }
  g.restore();
}

function drawTag(g, tile, symbol, scale) {
  const { w, h } = symbolSize(scale);
  const margin = 6;
  g.fillStyle = COLORS.tag;
  g.fillRect(tile.inner.x + 4, tile.inner.y + 4, w + margin * 2, h + margin * 2);
  drawSymbol(g, symbol, tile.inner.x + 4 + margin, tile.inner.y + 4 + margin, scale, COLORS.tagText);
}

/**
 * Renders the auction board to PNG. Re-renders only when the visual state changes (items revealed,
 * final unveil, swaps); a render with an unchanged state returns the cached image. If the canvas
 * module cannot be loaded the renderer disables itself and `render()` returns null, so callers
 * fall back to the text board.
 */
export function createBoardRenderer({
  ctx,
  assetDir = process.env.AUCTION_ASSET_DIR ?? path.resolve('assets'),
  loadCanvas = () => import('@napi-rs/canvas'),
  logger = console,
  maxCached = 20,
}) {
  const { config, pool } = ctx;
  const cache = new Map();
  let lib = null;
  let store = null;
  let disabled = false;

  async function ensureLib() {
    if (disabled) return null;
    if (!lib) {
      try {
        lib = await loadCanvas();
        store = createAssetStore({ assetDir, loadImage: lib.loadImage, logger });
      } catch (err) {
        disabled = true;
        logger.warn(`[auction] canvas renderer unavailable, falling back to the text board: ${err.message}`);
        return null;
      }
    }
    return lib;
  }

  function visualHash(view) {
    const { board, result } = view.auction;
    return createHash('sha1')
      .update(JSON.stringify([
        config.grid.cellSize,
        board.cols, board.rows,
        board.items.map(i => [
          i.idx, i.revealSeq ?? null,
          Boolean(i.sizeRevealed), Boolean(i.rarityRevealed), Boolean(i.revealed),
          i.x ?? null, i.y ?? null, i.w ?? null, i.h ?? null,
          i.rarity ?? null, i.rarityCell ?? null,
          i.revealed ? i.item.id : null,
        ]),
        (result?.swaps ?? []).map(s => s.idx),
      ]))
      .digest('hex');
  }

  async function draw(view) {
    const { board, result } = view.auction;
    const cellSize = config.grid.cellSize;
    const { width, height } = boardPixelSize(board, cellSize);
    const canvas = lib.createCanvas(width, height);
    const g = canvas.getContext('2d');
    const swapped = new Set((result?.swaps ?? []).map(s => s.idx));

    drawBackground(g, width, height, cellSize, await store.background());
    const unknown = await store.unknown();

    for (const tile of computeLayout(board, { cellSize, gap: config.render.tileGap })) {
      const symbol = itemSymbol(tile.revealSeq);
      if (tile.revealed) {
        const art = await store.item(pool.byId.get(tile.item.id));
        drawRevealedTile(g, tile, art, symbol, config);
      } else {
        drawHiddenTile(g, tile, unknown, cellSize);
        if (tile.rarityRevealed && tile.rarityCell) {
          const rarityImg = await store.rarity(tile.rarity);
          drawRarityHint(g, tile.rarityCell, tile.rarity, rarityImg, cellSize, config.render.tileGap);
        }
      }
      drawBorder(g, tile);
      if (swapped.has(tile.idx)) drawSwapClover(g, tile);
      drawTag(g, tile, symbol, config.render.tagScale);
    }

    for (const it of board.items) {
      if (!it.revealed && !it.sizeRevealed && it.rarityRevealed && it.rarityCell) {
        const rarityImg = await store.rarity(it.rarity);
        drawRarityHint(g, it.rarityCell, it.rarity, rarityImg, cellSize, config.render.tileGap);
      }
    }
    return canvas.encode('png');
  }

  /** @returns {Promise<{ buffer: Buffer, hash: string, cached: boolean } | null>} */
  async function render(view) {
    if (!view?.auction?.board) return null;
    if (!(await ensureLib())) return null;

    const hash = visualHash(view);
    const hit = cache.get(view.id);
    if (hit && hit.hash === hash) return { ...hit, cached: true };

    const buffer = await draw(view);
    const entry = { buffer, hash };
    cache.delete(view.id);
    cache.set(view.id, entry);
    if (cache.size > maxCached) cache.delete(cache.keys().next().value);
    return { ...entry, cached: false };
  }

  return {
    render,
    forget: auctionId => cache.delete(auctionId),
    stats: () => (store ? store.stats() : { loaded: 0, missing: 0 }),
  };
}
