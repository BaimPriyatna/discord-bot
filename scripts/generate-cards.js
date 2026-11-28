import fs from 'node:fs';
import path from 'node:path';
import { encodePNG, encodeGIF } from './lib/pixel-codec.js';

const WIDTH = 128;
const HEIGHT = 128;
const OUT_DIR = path.resolve(process.cwd(), 'assets', 'cards');

// 9-color palette (padded to 16 for 4-bit GIF color table). Index 0 is transparent.
const PALETTE = [
  [0x00, 0x00, 0x00, 0x00], // 0: transparent
  [0x12, 0x12, 0x20, 0xff], // 1: K - dark outline / black ink
  [0xc8, 0x10, 0x2e, 0xff], // 2: R - red ink
  [0xf8, 0xf6, 0xf0, 0xff], // 3: W - cream card face
  [0xdf, 0xdb, 0xd2, 0xff], // 4: S - subtle frame / flip edge shadow
  [0x1b, 0x3a, 0x6b, 0xff], // 5: B - card back navy
  [0x13, 0x29, 0x4b, 0xff], // 6: D - card back dither navy
  [0xd4, 0xaf, 0x37, 0xff], // 7: G - card back gold
  [0xff, 0xe0, 0x66, 0xff], // 8: Y - card back bright gold
];

const COLOR = {
  _: 0,
  K: 1,
  R: 2,
  W: 3,
  S: 4,
  B: 5,
  D: 6,
  G: 7,
  Y: 8,
};

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = [
  { code: 'S', color: COLOR.K },
  { code: 'H', color: COLOR.R },
  { code: 'D', color: COLOR.R },
  { code: 'C', color: COLOR.K },
];

// 5x7 crisp pixel font glyphs for card ranks.
const FONT_5X7 = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  J: ['..###', '....#', '....#', '....#', '#...#', '#...#', '.###.'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
};

// 15x15 suit bitmaps ('#' = ink pixel).
const SUIT_GRIDS = {
  S: [
    '.......#.......',
    '......###......',
    '.....#####.....',
    '....#######....',
    '...#########...',
    '..###########..',
    '.#############.',
    '###############',
    '###############',
    '###############',
    '.#####.#.#####.',
    '..###..#..###..',
    '......###......',
    '.....#####.....',
    '....#######....',
  ],
  H: [
    '..###.....###..',
    '.#####...#####.',
    '#######.#######',
    '###############',
    '###############',
    '###############',
    '###############',
    '.#############.',
    '..###########..',
    '...#########...',
    '....#######....',
    '.....#####.....',
    '......###......',
    '.......#.......',
    '...............',
  ],
  D: [
    '.......#.......',
    '......###......',
    '.....#####.....',
    '....#######....',
    '...#########...',
    '..###########..',
    '.#############.',
    '###############',
    '.#############.',
    '..###########..',
    '...#########...',
    '....#######....',
    '.....#####.....',
    '......###......',
    '.......#.......',
  ],
  C: [
    '.....#####.....',
    '....#######....',
    '....#######....',
    '....#######....',
    '.....#####.....',
    '.###..###..###.',
    '###############',
    '###############',
    '###############',
    '.#############.',
    '..###.###.###..',
    '......###......',
    '.....#####.....',
    '....#######....',
    '...............',
  ],
};

// ── Canvas Drawing Helpers ──────────────────────────────────────────────────

function createCanvas() {
  return new Uint8Array(WIDTH * HEIGHT);
}

function setPixel(buf, x, y, c) {
  if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) {
    buf[y * WIDTH + x] = c;
  }
}

function fillRect(buf, x, y, w, h, c) {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      setPixel(buf, px, py, c);
    }
  }
}

function strokeRect(buf, x, y, w, h, c) {
  fillRect(buf, x, y, w, 1, c);
  fillRect(buf, x, y + h - 1, w, 1, c);
  fillRect(buf, x, y, 1, h, c);
  fillRect(buf, x + w - 1, y, 1, h, c);
}

function drawBitmap(buf, rows, x, y, scaleX, scaleY, color, rotate180 = false) {
  const h = rows.length;
  const w = rows[0].length;
  for (let ry = 0; ry < h; ry++) {
    for (let rx = 0; rx < w; rx++) {
      const sy = rotate180 ? h - 1 - ry : ry;
      const sx = rotate180 ? w - 1 - rx : rx;
      if (rows[sy][sx] !== '.') {
        fillRect(buf, x + rx * scaleX, y + ry * scaleY, scaleX, scaleY, color);
      }
    }
  }
}

function drawGridColored(buf, rows, x, y, scaleX, scaleY) {
  for (let ry = 0; ry < rows.length; ry++) {
    for (let rx = 0; rx < rows[ry].length; rx++) {
      const ch = rows[ry][rx];
      if (ch !== '.' && COLOR[ch] !== undefined) {
        fillRect(buf, x + rx * scaleX, y + ry * scaleY, scaleX, scaleY, COLOR[ch]);
      }
    }
  }
}

function drawRank(buf, rank, x, y, scaleX, scaleY, color, rotate180 = false) {
  const chars = rank.split('');
  const ordered = rotate180 ? [...chars].reverse() : chars;
  const charW = 5 * scaleX;
  const gap = scaleX;

  let cursorX = x;
  for (const ch of ordered) {
    drawBitmap(buf, FONT_5X7[ch], cursorX, y, scaleX, scaleY, color, rotate180);
    cursorX += charW + gap;
  }
}

function rankWidth(rank, scaleX) {
  return rank.length * 5 * scaleX + (rank.length - 1) * scaleX;
}

function roundCardCorners(buf, x, y, w, h, cut, innerCornerSize) {
  // Cut outer transparent corners.
  fillRect(buf, x, y, cut, cut, COLOR._);
  fillRect(buf, x + w - cut, y, cut, cut, COLOR._);
  fillRect(buf, x, y + h - cut, cut, cut, COLOR._);
  fillRect(buf, x + w - cut, y + h - cut, cut, cut, COLOR._);

  // Fill rounded dark corner steps.
  if (innerCornerSize > 0) {
    fillRect(buf, x + cut - 1, y + cut - 1, innerCornerSize, innerCornerSize, COLOR.K);
    fillRect(buf, x + w - cut - innerCornerSize + 1, y + cut - 1, innerCornerSize, innerCornerSize, COLOR.K);
    fillRect(buf, x + cut - 1, y + h - cut - innerCornerSize + 1, innerCornerSize, innerCornerSize, COLOR.K);
    fillRect(buf, x + w - cut - innerCornerSize + 1, y + h - cut - innerCornerSize + 1, innerCornerSize, innerCornerSize, COLOR.K);
  }
}

// ── Card Renderers ──────────────────────────────────────────────────────────

function renderBackFull() {
  const buf = createCanvas();
  fillRect(buf, 16, 2, 96, 124, COLOR.K);
  fillRect(buf, 18, 4, 92, 120, COLOR.W);
  fillRect(buf, 22, 8, 84, 112, COLOR.B);
  strokeRect(buf, 24, 10, 80, 108, COLOR.G);
  strokeRect(buf, 25, 11, 78, 106, COLOR.G);

  // Bayer 2x2 dither on inner navy background.
  for (let py = 13; py < 115; py++) {
    for (let px = 27; px < 101; px++) {
      if ((px + py) % 2 === 0 && buf[py * WIDTH + px] === COLOR.B) {
        buf[py * WIDTH + px] = COLOR.D;
      }
    }
  }

  // 4 corner gold pips.
  fillRect(buf, 28, 14, 5, 5, COLOR.G);
  fillRect(buf, 95, 14, 5, 5, COLOR.G);
  fillRect(buf, 28, 109, 5, 5, COLOR.G);
  fillRect(buf, 95, 109, 5, 5, COLOR.G);

  // Center gold emblem.
  strokeRect(buf, 48, 48, 32, 32, COLOR.G);
  strokeRect(buf, 49, 49, 30, 30, COLOR.G);
  fillRect(buf, 51, 51, 26, 26, COLOR.B);
  drawGridColored(
    buf,
    [
      '....GGGG....',
      '...GGGGGG...',
      '..GGGKKGGG..',
      '.GGGKYYKGGG.',
      'GGGKYYYYKGGG',
      'GGGKYYYYKGGG',
      '.GGGKYYKGGG.',
      '..GGGKKGGG..',
      '...GGGGGG...',
      '....GGGG....',
    ],
    52,
    54,
    2,
    2
  );

  roundCardCorners(buf, 16, 2, 96, 124, 3, 2);
  return buf;
}

function renderBackSquash75() {
  const buf = createCanvas();
  fillRect(buf, 28, 2, 72, 124, COLOR.K);
  fillRect(buf, 94, 4, 4, 120, COLOR.S);
  fillRect(buf, 30, 4, 64, 120, COLOR.W);
  fillRect(buf, 34, 8, 56, 112, COLOR.B);
  strokeRect(buf, 36, 10, 52, 108, COLOR.G);

  for (let py = 12; py < 116; py++) {
    for (let px = 38; px < 86; px++) {
      if ((px + py) % 2 === 0 && buf[py * WIDTH + px] === COLOR.B) {
        buf[py * WIDTH + px] = COLOR.D;
      }
    }
  }

  strokeRect(buf, 51, 49, 22, 30, COLOR.G);
  fillRect(buf, 53, 51, 18, 26, COLOR.B);
  drawGridColored(
    buf,
    [
      '...GGG...',
      '..GGGGG..',
      '.GGKYKGG.',
      'GGKYYYKGG',
      'GGKYYYKGG',
      '.GGKYKGG.',
      '..GGGGG..',
      '...GGG...',
    ],
    53,
    56,
    2,
    2
  );

  roundCardCorners(buf, 28, 2, 72, 124, 2, 0);
  return buf;
}

function renderBackSquash45() {
  const buf = createCanvas();
  fillRect(buf, 44, 1, 40, 126, COLOR.K);
  fillRect(buf, 77, 3, 5, 122, COLOR.S);
  fillRect(buf, 46, 3, 31, 122, COLOR.W);
  fillRect(buf, 49, 7, 25, 114, COLOR.B);
  strokeRect(buf, 51, 9, 21, 110, COLOR.G);
  fillRect(buf, 56, 54, 11, 20, COLOR.G);
  fillRect(buf, 59, 59, 5, 10, COLOR.Y);
  roundCardCorners(buf, 44, 1, 40, 126, 2, 0);
  return buf;
}

function renderEdge() {
  const buf = createCanvas();
  fillRect(buf, 59, 1, 10, 126, COLOR.K);
  fillRect(buf, 61, 3, 4, 122, COLOR.W);
  fillRect(buf, 63, 3, 2, 122, COLOR.S);
  return buf;
}

function renderFrontFull(rank, suitCode, inkColor) {
  const buf = createCanvas();
  fillRect(buf, 16, 2, 96, 124, COLOR.K);
  fillRect(buf, 18, 4, 92, 120, COLOR.W);
  strokeRect(buf, 20, 6, 88, 116, COLOR.S);

  // Top-left & bottom-right 180-rotated rank.
  drawRank(buf, rank, 23, 9, 3, 3, inkColor, false);
  const rw = rankWidth(rank, 3);
  drawRank(buf, rank, 105 - rw, 98, 3, 3, inkColor, true);

  // Center suit logo (15x15 at scale 3 = 45x45).
  const suitY = suitCode === 'H' || suitCode === 'C' ? 43 : 42;
  drawBitmap(buf, SUIT_GRIDS[suitCode], 42, suitY, 3, 3, inkColor, false);

  roundCardCorners(buf, 16, 2, 96, 124, 3, 2);
  return buf;
}

function renderFrontSquash75(rank, suitCode, inkColor) {
  const buf = createCanvas();
  fillRect(buf, 28, 2, 72, 124, COLOR.K);
  fillRect(buf, 30, 4, 4, 120, COLOR.S);
  fillRect(buf, 34, 4, 64, 120, COLOR.W);

  // Face spans x=34..97 (center 66). Rank horizontally squashed 2x3.
  drawRank(buf, rank, 38, 9, 2, 3, inkColor, false);
  const rw = rankWidth(rank, 2);
  drawRank(buf, rank, 94 - rw, 98, 2, 3, inkColor, true);

  // Suit 15x15 at scaleX=2, scaleY=3 -> 30x45 centered at x=66 -> x=51.
  const suitY = suitCode === 'H' || suitCode === 'C' ? 43 : 42;
  drawBitmap(buf, SUIT_GRIDS[suitCode], 51, suitY, 2, 3, inkColor, false);

  roundCardCorners(buf, 28, 2, 72, 124, 2, 0);
  return buf;
}

function renderFrontSquash45(rank, suitCode, inkColor) {
  const buf = createCanvas();
  fillRect(buf, 44, 1, 40, 126, COLOR.K);
  fillRect(buf, 46, 3, 5, 122, COLOR.S);
  fillRect(buf, 51, 3, 31, 122, COLOR.W);

  // Face spans x=51..81 (center 66). Rank horizontally squashed 1x2.
  drawRank(buf, rank, 54, 8, 1, 2, inkColor, false);
  const rw = rankWidth(rank, 1);
  drawRank(buf, rank, 79 - rw, 106, 1, 2, inkColor, true);

  // Suit 15x15 at scaleX=1, scaleY=3 -> 15x45 centered at x=66 -> x=59.
  const suitY = suitCode === 'H' || suitCode === 'C' ? 43 : 42;
  drawBitmap(buf, SUIT_GRIDS[suitCode], 59, suitY, 1, 3, inkColor, false);

  roundCardCorners(buf, 44, 1, 40, 126, 2, 0);
  return buf;
}

// ── Main Generator ──────────────────────────────────────────────────────────

function generateAllCards() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const backFull = renderBackFull();
  const back75 = renderBackSquash75();
  const back45 = renderBackSquash45();
  const edge = renderEdge();

  fs.writeFileSync(path.join(OUT_DIR, 'card_back.png'), encodePNG(backFull, WIDTH, HEIGHT, PALETTE));

  let pngCount = 1;
  let gifCount = 0;

  for (const suit of SUITS) {
    for (const rank of RANKS) {
      const id = `${rank}${suit.code}`;
      const frontFull = renderFrontFull(rank, suit.code, suit.color);
      const front75 = renderFrontSquash75(rank, suit.code, suit.color);
      const front45 = renderFrontSquash45(rank, suit.code, suit.color);

      fs.writeFileSync(path.join(OUT_DIR, `card_${id}.png`), encodePNG(frontFull, WIDTH, HEIGHT, PALETTE));
      pngCount++;

      const flipGif = encodeGIF(
        [
          { pixels: backFull, delayMs: 90 },
          { pixels: back75, delayMs: 60 },
          { pixels: back45, delayMs: 50 },
          { pixels: edge, delayMs: 40 },
          { pixels: front45, delayMs: 50 },
          { pixels: front75, delayMs: 60 },
          { pixels: frontFull, delayMs: 900 },
        ],
        WIDTH,
        HEIGHT,
        PALETTE
      );

      fs.writeFileSync(path.join(OUT_DIR, `card_${id}_flip.gif`), flipGif);
      gifCount++;
    }
  }

  console.log(`Generated ${pngCount} PNGs and ${gifCount} flip GIFs in ${OUT_DIR}`);
}

generateAllCards();
