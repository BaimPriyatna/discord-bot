/**
 * Generate bot-icon.png (1024x1024) — concept 3: "Dice + Cards + Gavel".
 * Two fanned playing cards behind, an auction gavel across the middle,
 * two casino dice in front. Pixel-art 96x96 logic, upscaled to 1024x1024.
 *
 * Usage: node scripts/generate-bot-icon.mjs
 */

import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '../assets/bot-icon.png');

const W = 96;
const H = 96;

const C = {
  bg:      '#0e1020',
  bgDeep:  '#171a30',
  glow:    'rgba(58,70,140,0.35)',
  glow2:   'rgba(42,50,120,0.25)',
  outline: '#0a0c14',

  // Card face
  card:    '#f5f5f0',
  cardHi:  '#ffffff',
  cardSh:  '#d0d0c8',
  // Card back
  back:    '#1d3a8a',
  backHi:  '#2a52c0',
  backPat: '#3d6ae0',
  backBrd: '#f8d868',

  // Suits
  black:   '#1a1a22',
  red:     '#d42a2a',
  redHi:   '#f05050',

  // Gavel
  wood:    '#8a5a2a',
  woodHi:  '#b88040',
  woodLo:  '#5a3a18',
  band:    '#f8d868',
  bandHi:  '#fff2b0',
  handle:  '#a06a30',

  // Dice
  die:     '#f8f8f2',
  dieHi:   '#ffffff',
  dieSh:   '#c8c8c0',
  pipR:    '#d42a2a',
  pipB:    '#1a1a22',

  // Sparks
  gold:    '#f8d868',
  cyan:    '#88c8f8',
  lav:     '#c898f8',
};

const canvas = createCanvas(W, H);
const g = canvas.getContext('2d');
g.imageSmoothingEnabled = false;

const px = (x, y, c, w = 1, h = 1) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const row = (y, x1, x2, c) => px(x1, y, c, x2 - x1 + 1, 1);
const col = (x, y1, y2, c) => px(x, y1, c, 1, y2 - y1 + 1);

function aura(cx, cy, r, color) {
  for (let dy = -r; dy <= r; dy++) {
    const hw = Math.round(Math.sqrt(Math.max(0, r * r - dy * dy)));
    px(cx - hw, cy + dy, color, hw * 2, 1);
  }
}

// ── Background ──────────────────────────────────────────────────────────────
px(0, 0, C.bg, W, H);
aura(48, 46, 40, C.glow2);
aura(48, 46, 32, C.glow);
aura(48, 46, 24, C.glow2);
// vignette
for (let i = 0; i < 12; i++) {
  px(0, i, C.bgDeep, i + 3, 1);
  px(0, 95 - i, C.bgDeep, i + 3, 1);
  px(96 - i - 3, i, C.bgDeep, i + 3, 1);
  px(96 - i - 3, 95 - i, C.bgDeep, i + 3, 1);
}

// ── Card drawing (local frame, then rotated) ───────────────────────────────
// Card: 26 wide x 38 tall, corner radius 2.
function drawCard(cx, cy, angleDeg, { back = false, suit = 'spade', rank = 'A' } = {}) {
  g.save();
  g.translate(cx, cy);
  g.rotate((angleDeg * Math.PI) / 180);

  const w = 26, h = 38;
  const x0 = -w / 2, y0 = -h / 2;

  // Outline
  g.fillStyle = C.outline;
  g.fillRect(x0 - 1, y0 - 1, w + 2, h + 2);

  // Face / back base
  g.fillStyle = back ? C.back : C.card;
  g.fillRect(x0, y0, w, h);

  // Top-left highlight, bottom-right shade
  g.fillStyle = back ? C.backHi : C.cardHi;
  g.fillRect(x0, y0, w, 2);
  g.fillRect(x0, y0, 2, h);
  g.fillStyle = back ? '#16307a' : C.cardSh;
  g.fillRect(x0, y0 + h - 2, w, 2);
  g.fillRect(x0 + w - 2, y0, 2, h);

  if (back) {
    // Gold border frame
    g.fillStyle = C.backBrd;
    g.fillRect(x0 + 2, y0 + 2, w - 4, 2);
    g.fillRect(x0 + 2, y0 + h - 4, w - 4, 2);
    g.fillRect(x0 + 2, y0 + 2, 2, h - 4);
    g.fillRect(x0 + w - 4, y0 + 2, 2, h - 4);
    // Diamond lattice pattern
    g.fillStyle = C.backPat;
    for (let yy = 5; yy < h - 6; yy += 5) {
      for (let xx = 5; xx < w - 6; xx += 5) {
        if ((xx + yy) % 10 === 0) g.fillRect(x0 + xx, y0 + yy, 2, 2);
        else g.fillRect(x0 + xx, y0 + yy, 1, 1);
      }
    }
    // Center emblem
    g.fillStyle = C.backBrd;
    g.fillRect(-2, -3, 4, 6);
    g.fillStyle = C.backHi;
    g.fillRect(-1, -2, 2, 4);
  } else {
    const suitColor = suit === 'heart' || suit === 'diamond' ? C.red : C.black;
    // Border line
    g.fillStyle = C.cardSh;
    g.fillRect(x0 + 1, y0 + 1, w - 2, 1);
    g.fillRect(x0 + 1, y0 + 1, 1, h - 2);

    // Corner rank + suit (top-left, bottom-right rotated)
    const corner = (sign) => {
      const ox = sign > 0 ? x0 + 3 : x0 + w - 6;
      const oy = sign > 0 ? y0 + 3 : y0 + h - 9;
      // rank letter (2x3-ish blocks)
      g.fillStyle = suitColor;
      const R = { A: [[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[1,2]], K: [[0,0],[1,0],[0,1],[1,1],[2,1],[1,2]] }[rank];
      if (R) for (const [dx, dy] of R) g.fillRect(ox + dx, oy + dy, 1, 1);
      // mini suit below
      const sy = oy + 5;
      if (suit === 'spade') {
        g.fillRect(ox, sy, 3, 1); g.fillRect(ox + 1, sy - 1, 1, 1); g.fillRect(ox + 1, sy + 1, 1, 2);
      } else if (suit === 'heart') {
        g.fillRect(ox, sy - 1, 1, 1); g.fillRect(ox + 2, sy - 1, 1, 1);
        g.fillRect(ox, sy, 3, 1); g.fillRect(ox + 1, sy + 1, 1, 2);
      } else if (suit === 'diamond') {
        g.fillRect(ox + 1, sy - 1, 1, 1); g.fillRect(ox, sy, 3, 1); g.fillRect(ox + 1, sy + 1, 1, 1);
      } else if (suit === 'club') {
        g.fillRect(ox + 1, sy - 1, 1, 1); g.fillRect(ox, sy, 3, 1); g.fillRect(ox + 1, sy + 1, 1, 2);
      }
    };
    corner(1);
    // bottom-right corner (mirrored) — skip letter, just suit mark
    {
      const ox = x0 + w - 5, oy = y0 + h - 7;
      g.fillStyle = suitColor;
      if (suit === 'spade') { g.fillRect(ox, 1 + oy, 3, 1); g.fillRect(ox + 1, oy, 1, 1); g.fillRect(ox + 1, oy + 2, 1, 2); }
      else if (suit === 'heart') { g.fillRect(ox, oy, 1, 1); g.fillRect(ox + 2, oy, 1, 1); g.fillRect(ox, oy + 1, 3, 1); g.fillRect(ox + 1, oy + 2, 1, 2); }
    }

    // Big center suit
    const bigSuit = (sx, sy, color) => {
      g.fillStyle = color;
      if (suit === 'spade') {
        // body
        g.fillRect(sx - 4, sy - 2, 9, 4);
        g.fillRect(sx - 3, sy - 4, 7, 2);
        g.fillRect(sx - 1, sy - 6, 3, 2);
        g.fillRect(sx - 2, sy + 2, 5, 2);
        g.fillRect(sx - 1, sy + 4, 3, 3);
        g.fillRect(sx, sy + 7, 1, 2);
        // notch
        g.fillStyle = C.card;
        g.fillRect(sx - 2, sy - 2, 1, 2);
      } else if (suit === 'heart') {
        g.fillRect(sx - 4, sy - 3, 3, 3);
        g.fillRect(sx + 2, sy - 3, 3, 3);
        g.fillRect(sx - 5, sy - 1, 11, 3);
        g.fillRect(sx - 3, sy + 2, 7, 2);
        g.fillRect(sx - 1, sy + 4, 3, 2);
        g.fillRect(sx, sy + 6, 1, 1);
      }
    };
    bigSuit(0, -1, suitColor);
    if (suit === 'heart' || suit === 'diamond') {
      g.fillStyle = suit === 'heart' ? C.redHi : C.redHi;
      g.fillRect(-3, -3, 1, 1);
    }
  }
  g.restore();
}

// ── Fanned cards ────────────────────────────────────────────────────────────
drawCard(37, 27, -18, { back: true });
drawCard(61, 27, 18, { suit: 'spade', rank: 'A' });
// Small heart card peeking between
drawCard(48, 24, -4, { suit: 'heart', rank: 'A' });

// ── Gavel ────────────────────────────────────────────────────────────────────
// Head: horizontal rounded block, x 22..74, y 50..62
function roundRect(x, y, w, h, r, color) {
  g.fillStyle = color;
  g.fillRect(x + r, y, w - 2 * r, h);
  g.fillRect(x, y + r, w, h - 2 * r);
  g.fillRect(x + r, y + r, w - 2 * r, h - 2 * r);
}

// Outline pass first (slightly bigger)
roundRect(21, 49, 54, 14, 3, C.outline);
// Body
roundRect(22, 50, 52, 12, 3, C.wood);
// Wood shading
roundRect(22, 50, 52, 4, 3, C.woodHi);
roundRect(22, 59, 52, 3, 2, C.woodLo);
// Wood grain lines
g.fillStyle = C.woodLo;
g.fillRect(30, 55, 6, 1);
g.fillRect(46, 54, 8, 1);
g.fillRect(60, 56, 5, 1);

// Gold bands on head ends
g.fillStyle = C.band;
g.fillRect(25, 49, 4, 14);
g.fillRect(67, 49, 4, 14);
g.fillStyle = C.bandHi;
g.fillRect(25, 49, 4, 2);
g.fillRect(67, 49, 4, 2);
g.fillStyle = '#b8862a';
g.fillRect(25, 61, 4, 2);
g.fillRect(67, 61, 4, 2);
// Band outlines
g.fillStyle = C.outline;
g.fillRect(24, 48, 1, 16);
g.fillRect(29, 48, 1, 16);
g.fillRect(66, 48, 1, 16);
g.fillRect(71, 48, 1, 16);
g.fillRect(24, 48, 7, 1);
g.fillRect(24, 63, 7, 1);
g.fillRect(66, 48, 7, 1);
g.fillRect(66, 63, 7, 1);

// Center emblem on head — gold chip diamond
g.fillStyle = C.outline;
g.fillRect(44, 52, 9, 9);
g.fillStyle = C.band;
g.fillRect(45, 53, 7, 7);
g.fillStyle = C.bandHi;
g.fillRect(46, 54, 2, 2);
g.fillStyle = C.outline;
g.fillRect(47, 56, 3, 1);

// Handle: diagonal from head bottom center to bottom-right
for (let t = 0; t < 30; t++) {
  const x = 52 + Math.round(t * 0.6);
  const y = 64 + t;
  if (x > 92 || y > 94) break;
  g.fillStyle = C.handle;
  g.fillRect(x, y, 3, 1);
  g.fillStyle = C.woodHi;
  g.fillRect(x, y, 1, 1);
  g.fillStyle = C.woodLo;
  g.fillRect(x + 2, y, 1, 1);
}
// Handle outline
for (let t = 0; t < 30; t++) {
  const x = 52 + Math.round(t * 0.6);
  const y = 64 + t;
  if (x > 92 || y > 94) break;
  g.fillStyle = C.outline;
  g.fillRect(x - 1, y, 1, 1);
  g.fillRect(x + 3, y, 1, 1);
}

// Sound block (bottom-right, where handle points)
roundRect(74, 76, 14, 10, 2, C.outline);
roundRect(75, 77, 12, 8, 2, C.wood);
g.fillStyle = C.woodHi;
g.fillRect(76, 78, 10, 2);
g.fillStyle = C.woodLo;
g.fillRect(76, 83, 10, 2);

// ── Dice ────────────────────────────────────────────────────────────────────
function drawDie(x, y, size, face, { pips = C.pipB, rotate = 0 } = {}) {
  g.save();
  g.translate(x + size / 2, y + size / 2);
  g.rotate((rotate * Math.PI) / 180);
  const s = size, h2 = s / 2;

  // Outline + body
  g.fillStyle = C.outline;
  g.fillRect(-h2 - 1, -h2 - 1, s + 2, s + 2);
  g.fillStyle = C.die;
  g.fillRect(-h2, -h2, s, s);
  g.fillStyle = C.dieHi;
  g.fillRect(-h2, -h2, s, 2);
  g.fillRect(-h2, -h2, 2, s);
  g.fillStyle = C.dieSh;
  g.fillRect(-h2, h2 - 2, s, 2);
  g.fillRect(h2 - 2, -h2, 2, s);

  const p = (dx, dy, color) => {
    g.fillStyle = color;
    g.fillRect(dx - 1, dy - 1, 3, 3);
    g.fillStyle = C.dieHi;
    g.fillRect(dx - 1, dy - 1, 1, 1);
    g.fillStyle = color;
  };

  const q = s / 4;
  if (face === 5) {
    p(-q, -q, pips); p(q, -q, pips); p(-q, q, pips); p(q, q, pips); p(0, 0, pips);
  } else if (face === 3) {
    p(-q, -q, pips); p(q, q, pips); p(0, 0, pips);
  } else if (face === 6) {
    p(-q, -q, pips); p(q, -q, pips); p(-q, 0, pips); p(q, 0, pips); p(-q, q, pips); p(q, q, pips);
  } else if (face === 1) {
    p(0, 0, pips);
  } else if (face === 4) {
    p(-q, -q, pips); p(q, -q, pips); p(-q, q, pips); p(q, q, pips);
  } else if (face === 2) {
    p(-q, -q, pips); p(q, q, pips);
  }
  g.restore();
}

// Two dice in front, bottom-left area
drawDie(16, 72, 17, 5, { pips: C.pipR, rotate: -12 });
drawDie(35, 79, 15, 3, { pips: C.pipR, rotate: 8 });

// Tiny third die peeking
drawDie(8, 84, 12, 1, { pips: C.pipB, rotate: 18 });

// ── Sparks & accents ───────────────────────────────────────────────────────
const sparks = [
  [12, 20, C.gold], [14, 23, C.gold], [11, 24, C.cyan],
  [84, 22, C.cyan], [86, 25, C.lav], [82, 19, C.gold],
  [80, 44, C.lav], [83, 47, C.gold],
  [10, 52, C.cyan], [8, 55, C.lav],
  [46, 90, C.gold], [50, 92, C.cyan],
  [68, 12, C.lav], [72, 15, C.gold],
  [30, 10, C.gold], [26, 13, C.cyan],
];
for (const [x, y, c] of sparks) px(x, y, c);

// ── Upscale ─────────────────────────────────────────────────────────────────
const big = createCanvas(1024, 1024);
const bg2 = big.getContext('2d');
bg2.imageSmoothingEnabled = false;
bg2.drawImage(canvas, 0, 0, 1024, 1024);

const buf = big.toBuffer('image/png');
writeFileSync(OUT, buf);
console.log(`Generated: ${OUT}  (${buf.length} bytes)`);
console.log('Concept: 3 — Dice + Cards + Gavel');
