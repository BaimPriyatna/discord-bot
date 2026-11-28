import fs from 'node:fs';
import path from 'node:path';
import { encodePNG, encodeGIF } from './lib/pixel-codec.js';

const WIDTH = 128;
const HEIGHT = 128;
const OUT_DIR = path.resolve(process.cwd(), 'assets', 'emojis');

const PALETTE = [
  [0x00, 0x00, 0x00, 0x00], // 0: transparent
  [0x12, 0x12, 0x20, 0xff], // 1: K - dark outline
  [0xf8, 0xf6, 0xf0, 0xff], // 2: W - cream white
  [0xc8, 0xce, 0xd8, 0xff], // 3: S - silver / light gray
  [0x70, 0x7a, 0x8e, 0xff], // 4: M - mid slate
  [0x32, 0x38, 0x46, 0xff], // 5: D - dark slate
  [0xc8, 0x10, 0x2e, 0xff], // 6: R - crimson red
  [0xff, 0x47, 0x57, 0xff], // 7: r - bright red
  [0x8a, 0x0b, 0x20, 0xff], // 8: d - dark red
  [0x2e, 0xa0, 0x43, 0xff], // 9: G - emerald green
  [0x5c, 0xff, 0x8d, 0xff], // 10: g - neon green
  [0x17, 0x69, 0x29, 0xff], // 11: v - dark green
  [0x1f, 0x6f, 0xeb, 0xff], // 12: B - royal blue
  [0x58, 0xa6, 0xff, 0xff], // 13: b - sky blue
  [0x11, 0x42, 0x8e, 0xff], // 14: n - deep blue
  [0xd9, 0x77, 0x06, 0xff], // 15: O - amber orange
  [0xff, 0x9f, 0x1c, 0xff], // 16: o - bright orange
  [0x9a, 0x4d, 0x00, 0xff], // 17: u - dark amber / wood
  [0xd4, 0xaf, 0x37, 0xff], // 18: Y - gold
  [0xff, 0xe0, 0x66, 0xff], // 19: y - bright gold
  [0xf5, 0xd7, 0x98, 0xff], // 20: P - warm sand
  [0xe6, 0xb8, 0x5c, 0xff], // 21: p - sand shade
  [0x7c, 0xc6, 0xfe, 0xff], // 22: C - glass cyan
  [0xff, 0xff, 0xff, 0xff], // 23: H - pure white highlight
  [0x26, 0x2c, 0x40, 0xff], // 24: k - dark slate vest
  [0xf2, 0xc6, 0xa0, 0xff], // 25: F - warm skin tone
  [0xd4, 0x9a, 0x73, 0xff], // 26: f - skin shadow
  [0x6e, 0x35, 0x08, 0xff], // 27: w - dark wood
];

const C = {
  _: 0, K: 1, W: 2, S: 3, M: 4, D: 5,
  R: 6, r: 7, d: 8,
  G: 9, g: 10, v: 11,
  B: 12, b: 13, n: 14,
  O: 15, o: 16, u: 17,
  Y: 18, y: 19, P: 20, p: 21,
  C: 22, H: 23,
  k: 24, F: 25, f: 26, w: 27,
};

function createCanvas() {
  return new Uint8Array(WIDTH * HEIGHT);
}

function setPixel(buf, x, y, color) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix >= 0 && ix < WIDTH && iy >= 0 && iy < HEIGHT) {
    buf[iy * WIDTH + ix] = color;
  }
}

function fillRect(buf, x, y, w, h, color) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(WIDTH, Math.round(x + w));
  const y1 = Math.min(HEIGHT, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      buf[py * WIDTH + px] = color;
    }
  }
}

function fillRoundedRect(buf, x, y, w, h, r, color) {
  const x0 = Math.round(x), y0 = Math.round(y), x1 = Math.round(x + w), y1 = Math.round(y + h);
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const dx = px < x0 + r ? x0 + r - px : px >= x1 - r ? px - (x1 - r - 1) : 0;
      const dy = py < y0 + r ? y0 + r - py : py >= y1 - r ? py - (y1 - r - 1) : 0;
      if (dx * dx + dy * dy <= r * r) setPixel(buf, px, py, color);
    }
  }
}

function fillCircle(buf, cx, cy, r, color) {
  for (let py = Math.floor(cy - r); py <= Math.ceil(cy + r); py++) {
    for (let px = Math.floor(cx - r); px <= Math.ceil(cx + r); px++) {
      if ((px - cx) ** 2 + (py - cy) ** 2 <= r * r) setPixel(buf, px, py, color);
    }
  }
}

function fillEllipse(buf, cx, cy, rx, ry, color) {
  for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
    for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
      const nx = (px - cx) / rx, ny = (py - cy) / ry;
      if (nx * nx + ny * ny <= 1) setPixel(buf, px, py, color);
    }
  }
}

function drawLineThick(buf, x1, y1, x2, y2, radius, color) {
  const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1) * 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(buf, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, color);
  }
}

function addOutline(buf, outlineColor, thickness = 2) {
  const src = new Uint8Array(buf);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (src[y * WIDTH + x] !== 0) continue;
      let hit = false;
      for (let dy = -thickness; dy <= thickness && !hit; dy++) {
        for (let dx = -thickness; dx <= thickness; dx++) {
          if (dx * dx + dy * dy > thickness * thickness + 1) continue;
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < WIDTH && ny >= 0 && ny < HEIGHT && src[ny * WIDTH + nx] !== 0) {
            hit = true;
            break;
          }
        }
      }
      if (hit) buf[y * WIDTH + x] = outlineColor;
    }
  }
}

function mirrorBuffer(src) {
  const out = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      out[y * WIDTH + (WIDTH - 1 - x)] = src[y * WIDTH + x];
    }
  }
  return out;
}

// ── Shared Dealer Head ───────────────────────────────────────────────────────
function drawDealerHeadAndSuit(buf, { smirk = false, eyesY = 50 } = {}) {
  fillRoundedRect(buf, 22, 74, 84, 52, 16, C.k);
  fillRect(buf, 54, 72, 20, 52, C.W);
  fillRect(buf, 60, 76, 8, 12, C.R);
  fillRect(buf, 52, 74, 10, 8, C.R);
  fillRect(buf, 66, 74, 10, 8, C.R);
  fillEllipse(buf, 64, 50, 26, 28, C.F);
  fillEllipse(buf, 64, 34, 27, 16, C.D);
  fillRoundedRect(buf, 36, 24, 56, 12, 5, C.G);
  fillRect(buf, 34, 34, 60, 5, C.g);
  fillEllipse(buf, 64, 41, 34, 6, C.G);
  fillRect(buf, 52, eyesY, 6, 6, C.K);
  fillRect(buf, 70, eyesY, 6, 6, C.K);
  fillRect(buf, 53, eyesY + 1, 2, 2, C.H);
  fillRect(buf, 71, eyesY + 1, 2, 2, C.H);
  if (smirk) {
    fillRect(buf, 56, 64, 14, 3, C.K);
    fillRect(buf, 69, 62, 5, 3, C.K);
  } else {
    fillRect(buf, 58, 64, 12, 3, C.K);
  }
}

// ── 1. Dealer Reveal Emojis ──────────────────────────────────────────────────
function generateDealerGlass() {
  const buf = createCanvas();
  drawDealerHeadAndSuit(buf, { smirk: false, eyesY: 48 });
  // Handle
  drawLineThick(buf, 96, 114, 74, 92, 5, C.w);
  // Lens rim
  fillCircle(buf, 58, 76, 24, C.Y);
  fillCircle(buf, 58, 76, 18, C.C);
  fillCircle(buf, 52, 70, 5, C.H);
  // Gloved hand
  fillRoundedRect(buf, 82, 92, 18, 22, 6, C.W);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateDealerPhone() {
  const buf = createCanvas();
  drawDealerHeadAndSuit(buf, { smirk: true, eyesY: 50 });
  // Burner phone held up on right
  fillRoundedRect(buf, 74, 56, 32, 62, 5, C.D);
  fillRect(buf, 98, 40, 6, 18, C.M); // antenna
  fillRoundedRect(buf, 80, 62, 20, 20, 2, C.g); // glowing screen
  fillRect(buf, 82, 88, 16, 22, C.M); // keypad
  fillRoundedRect(buf, 66, 84, 14, 22, 4, C.W); // hand
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 2. HP Empty (exact suit_heart silhouette, hollowed dark/dim) ───────────────
const HEART_GRID = [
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
];

function generateHpEmpty() {
  const buf = createCanvas();
  const scale = 6; // 15 * 6 = 90px (matches suit_heart.png 1:1)
  const ox = 19;
  const oy = 22;
  const isHeart = (rx, ry) => HEART_GRID[ry]?.[rx] === '#';

  for (let ry = 0; ry < HEART_GRID.length; ry++) {
    for (let rx = 0; rx < HEART_GRID[ry].length; rx++) {
      if (!isHeart(rx, ry)) continue;
      const isEdge = !isHeart(rx - 1, ry) || !isHeart(rx + 1, ry) || !isHeart(rx, ry - 1) || !isHeart(rx, ry + 1);
      // Hollow dark interior with bright silver-gray rim so empty HP looks unmistakably drained
      if (isEdge) {
        fillRect(buf, ox + rx * scale, oy + ry * scale, scale, scale, C.M);
      } else {
        fillRect(buf, ox + rx * scale, oy + ry * scale, scale, scale, C.K);
      }
    }
  }
  // Jagged crack cutting down the heart
  drawLineThick(buf, 66, 36, 56, 56, 3, C.S);
  drawLineThick(buf, 56, 56, 70, 74, 3, C.S);
  drawLineThick(buf, 70, 74, 60, 96, 3, C.S);
  drawLineThick(buf, 66, 36, 56, 56, 1, C._);
  drawLineThick(buf, 56, 56, 70, 74, 1, C._);
  drawLineThick(buf, 70, 74, 60, 96, 1, C._);

  addOutline(buf, C.K, 3);
  addOutline(buf, C.S, 2);
  addOutline(buf, C.K, 2);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 3. Vertical Shotgun Shells (Simple color variants) ───────────────────────
function generateShell(bodyCol, hiCol, shadeCol) {
  const buf = createCanvas();
  // Top crimp with ridges
  fillRoundedRect(buf, 44, 14, 40, 12, 4, shadeCol);
  fillRect(buf, 52, 14, 4, 8, hiCol);
  fillRect(buf, 72, 14, 4, 8, hiCol);
  // Plastic hull
  fillRoundedRect(buf, 42, 22, 44, 66, 4, bodyCol);
  fillRect(buf, 48, 26, 8, 58, hiCol);
  fillRect(buf, 76, 26, 8, 58, shadeCol);
  // Brass rim + base + primer dot
  fillRoundedRect(buf, 40, 86, 48, 26, 3, C.Y);
  fillRect(buf, 46, 88, 8, 22, C.y);
  fillRoundedRect(buf, 36, 106, 56, 10, 3, C.O);
  fillRect(buf, 58, 108, 12, 6, C.S);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 4. Action Buttons (btn_shoot, btn_bag) ───────────────────────────────────
function generateBtnShoot() {
  const buf = createCanvas();
  // Crosshair + red target dot
  fillCircle(buf, 64, 64, 44, C.R);
  fillCircle(buf, 64, 64, 34, C._);
  fillRect(buf, 60, 10, 8, 28, C.W);
  fillRect(buf, 60, 90, 8, 28, C.W);
  fillRect(buf, 10, 60, 28, 8, C.W);
  fillRect(buf, 90, 60, 28, 8, C.W);
  fillCircle(buf, 64, 64, 10, C.r);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateBtnBag() {
  const buf = createCanvas();
  // Handle
  fillRoundedRect(buf, 46, 18, 36, 18, 6, C.u);
  fillRoundedRect(buf, 52, 24, 24, 12, 3, C._);
  // Bag body
  fillRoundedRect(buf, 22, 34, 84, 76, 14, C.O);
  fillRoundedRect(buf, 22, 34, 84, 34, 12, C.u);
  // Gold clasp
  fillRoundedRect(buf, 56, 58, 16, 18, 3, C.Y);
  fillRect(buf, 60, 62, 8, 10, C.y);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 5. 9 Item Emojis ─────────────────────────────────────────────────────────
function generateItemGlass() {
  const buf = createCanvas();
  drawLineThick(buf, 28, 100, 56, 72, 6, C.u);
  fillCircle(buf, 74, 52, 34, C.Y);
  fillCircle(buf, 74, 52, 25, C.C);
  fillCircle(buf, 64, 42, 8, C.H);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemBeer() {
  const buf = createCanvas();
  // Foam + bubbles
  fillCircle(buf, 46, 30, 14, C.W);
  fillCircle(buf, 64, 24, 17, C.H);
  fillCircle(buf, 82, 32, 13, C.W);
  fillCircle(buf, 54, 14, 5, C.H);
  // Glass mug + rim
  fillRoundedRect(buf, 34, 34, 56, 76, 6, C.Y);
  fillRect(buf, 34, 34, 56, 5, C.H);
  fillRect(buf, 42, 42, 10, 60, C.y);
  fillRect(buf, 76, 42, 8, 60, C.O);
  // Handle
  fillRoundedRect(buf, 88, 48, 22, 42, 8, C.S);
  fillRoundedRect(buf, 88, 56, 14, 26, 4, C._);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemCig() {
  const buf = createCanvas();
  // Filter + body
  fillRoundedRect(buf, 18, 66, 28, 22, 3, C.O);
  fillRect(buf, 24, 70, 4, 4, C.o);
  fillRect(buf, 34, 78, 4, 4, C.u);
  fillRoundedRect(buf, 44, 66, 60, 22, 2, C.W);
  fillRect(buf, 44, 66, 60, 5, C.H);
  // Lit ember
  fillRect(buf, 102, 66, 10, 22, C.R);
  fillRect(buf, 106, 70, 6, 14, C.o);
  fillRect(buf, 108, 74, 4, 6, C.y);
  // Smoke curls
  fillCircle(buf, 104, 48, 6, C.S);
  fillCircle(buf, 96, 32, 8, C.W);
  fillCircle(buf, 106, 18, 6, C.H);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemCuffs() {
  const buf = createCanvas();
  // Two cuffs + chain
  fillCircle(buf, 36, 74, 24, C.S);
  fillCircle(buf, 36, 74, 14, C._);
  fillCircle(buf, 92, 74, 24, C.S);
  fillCircle(buf, 92, 74, 14, C._);
  drawLineThick(buf, 46, 54, 64, 36, 4, C.M);
  drawLineThick(buf, 64, 36, 82, 54, 4, C.M);
  fillCircle(buf, 64, 36, 6, C.W);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemSaw() {
  const buf = createCanvas();
  // Handle
  fillRoundedRect(buf, 16, 36, 30, 38, 6, C.u);
  fillRoundedRect(buf, 22, 44, 16, 20, 3, C._);
  // Blade + teeth
  fillRect(buf, 44, 40, 68, 22, C.S);
  fillRect(buf, 44, 40, 68, 6, C.H);
  for (let x = 46; x < 108; x += 12) {
    fillRect(buf, x, 62, 6, 8, C.S);
  }
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemInverter() {
  const buf = createCanvas();
  // Polarity inverter handheld gadget: top red/blue terminals + dark chassis
  fillRoundedRect(buf, 34, 14, 14, 22, 4, C.R);
  fillRect(buf, 38, 16, 4, 14, C.r);
  fillRoundedRect(buf, 80, 14, 14, 22, 4, C.B);
  fillRect(buf, 84, 16, 4, 14, C.b);

  // Metallic body + top rim
  fillRoundedRect(buf, 24, 30, 80, 84, 14, C.D);
  fillRoundedRect(buf, 28, 34, 72, 76, 10, C.k);
  fillRect(buf, 32, 34, 64, 5, C.M);

  // Split polarity dial (left red = LIVE, right blue = BLANK)
  fillCircle(buf, 64, 66, 24, C.K);
  for (let py = 44; py <= 88; py++) {
    for (let px = 42; px <= 86; px++) {
      if ((px - 64) ** 2 + (py - 66) ** 2 <= 20 * 20) {
        setPixel(buf, px, py, px < 64 ? C.r : C.b);
      }
    }
  }
  // White lightning-swap Z-bolt across the split core
  drawLineThick(buf, 52, 56, 74, 56, 3, C.H);
  drawLineThick(buf, 74, 56, 54, 76, 3, C.y);
  drawLineThick(buf, 54, 76, 76, 76, 3, C.H);

  // Bottom physical toggle switch
  fillRoundedRect(buf, 44, 94, 40, 10, 4, C.M);
  fillRoundedRect(buf, 66, 92, 16, 14, 3, C.Y);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemMeds() {
  const buf = createCanvas();
  // Ridged cap + bottle
  fillRoundedRect(buf, 40, 18, 48, 18, 4, C.W);
  for (let x = 44; x <= 80; x += 8) {
    fillRect(buf, x, 20, 3, 12, C.S);
  }
  fillRoundedRect(buf, 34, 36, 60, 74, 8, C.O);
  fillRect(buf, 38, 40, 8, 66, C.o);
  // White label + red cross
  fillRect(buf, 40, 52, 48, 40, C.H);
  fillRect(buf, 60, 58, 8, 28, C.R);
  fillRect(buf, 50, 68, 28, 8, C.R);
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemAdren() {
  const buf = createCanvas();
  // Syringe diagonal
  drawLineThick(buf, 22, 106, 44, 84, 4, C.S); // needle
  drawLineThick(buf, 44, 84, 84, 44, 12, C.C); // barrel
  drawLineThick(buf, 48, 80, 72, 56, 8, C.g); // green serum
  drawLineThick(buf, 84, 44, 104, 24, 5, C.W); // plunger
  fillCircle(buf, 106, 22, 8, C.R); // thumb ring
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateItemPhone() {
  const buf = createCanvas();
  fillRoundedRect(buf, 38, 26, 52, 88, 8, C.D);
  fillRect(buf, 78, 10, 8, 20, C.M); // antenna
  fillRoundedRect(buf, 46, 34, 36, 32, 3, C.g); // screen
  for (let y = 74; y <= 98; y += 10) {
    for (let x = 48; x <= 74; x += 12) {
      fillRect(buf, x, y, 8, 6, C.S);
    }
  }
  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 6. Duel Character (Close-up waist-up, detailed, poses × 2 players) ─────
function drawFighterBase(buf, accentCol, { bodyY = 64, headY = 38, collapsed = false, sick = false, hurt = false } = {}) {
  const shadeCol = accentCol === C.B ? C.n : C.d;
  const hiCol = accentCol === C.B ? C.b : C.r;
  const skinCol = sick ? C.g : C.F;
  const skinShade = sick ? C.G : C.f;

  if (collapsed) {
    // Collapsed close-up on floor
    fillRoundedRect(buf, 10, 88, 96, 32, 10, accentCol);
    fillRoundedRect(buf, 26, 92, 64, 24, 6, C.k);
    fillCircle(buf, 34, 86, 20, skinCol);
    fillRoundedRect(buf, 16, 68, 36, 14, 6, accentCol);
    // X-eyes
    drawLineThick(buf, 36, 82, 44, 90, 2, C.K);
    drawLineThick(buf, 44, 82, 36, 90, 2, C.K);
    return;
  }

  // Waist-up jacket torso + shoulder highlight + dark inner shirt + lapels
  fillRoundedRect(buf, 16, bodyY, 64, 64, 14, accentCol);
  fillRoundedRect(buf, 16, bodyY, 16, 60, 10, shadeCol);
  fillRect(buf, 26, bodyY + 2, 22, 4, hiCol);
  fillRect(buf, 36, bodyY + 4, 28, 60, C.k);
  fillRect(buf, 46, bodyY + 12, 8, 52, C.W);
  // Jacket lapels & buttons
  drawLineThick(buf, 32, bodyY + 4, 44, bodyY + 30, 3, C.K);
  drawLineThick(buf, 66, bodyY + 4, 56, bodyY + 30, 3, C.K);
  fillCircle(buf, 40, bodyY + 36, 3, C.Y);
  fillCircle(buf, 40, bodyY + 50, 3, C.Y);

  // Neck + collar
  fillRect(buf, 38, headY + 14, 18, 14, skinShade);

  // Close-up head facing right
  fillCircle(buf, 46, headY, 24, skinCol);
  // Ear on left side
  fillCircle(buf, 23, headY + 2, 6, skinShade);
  // Cap / visor facing right
  fillRoundedRect(buf, 20, headY - 24, 52, 16, 7, accentCol);
  fillRect(buf, 26, headY - 22, 34, 4, hiCol);
  fillRect(buf, 46, headY - 14, 30, 6, C.K); // visor brim
  // Brow + expressive eye
  if (sick || hurt) {
    drawLineThick(buf, 49, headY - 4, 59, headY + 3, 2, C.K);
    drawLineThick(buf, 59, headY - 4, 49, headY + 3, 2, C.K);
    fillRoundedRect(buf, 49, headY + 9, 14, 5, 2, C.K);
  } else {
    fillRect(buf, 48, headY - 7, 14, 3, C.K);
    fillRect(buf, 49, headY - 3, 10, 7, C.H);
    fillRect(buf, 54, headY - 2, 5, 5, C.K);
    fillRect(buf, 50, headY + 11, 12, 3, C.K);
  }
}

function drawShotgunPose(buf, mode, flashStage = 0, bodyY = 64) {
  if (mode === 'none') return;

  if (mode === 'idle') {
    // Detailed shotgun held across chest/waist
    fillRoundedRect(buf, 28, bodyY + 24, 24, 12, 4, C.w); // wood stock
    fillRect(buf, 50, bodyY + 22, 22, 10, C.D); // receiver
    fillRect(buf, 70, bodyY + 20, 40, 7, C.D); // barrel
    fillRect(buf, 70, bodyY + 20, 40, 2, C.S); // highlight
    fillRoundedRect(buf, 74, bodyY + 27, 18, 6, 2, C.u); // pump grip
    fillCircle(buf, 58, bodyY + 30, 7, C.W); // gloved trigger hand
    fillCircle(buf, 82, bodyY + 30, 7, C.W); // gloved pump hand
    return;
  }

  if (mode === 'enemy') {
    // Shotgun aimed forward at opponent (kickback on flashStage 1..3)
    const kick = flashStage >= 1 && flashStage <= 3 ? -6 : 0;
    fillRoundedRect(buf, 34 + kick, bodyY + 8, 22, 11, 4, C.w);
    fillRect(buf, 54 + kick, bodyY + 6, 22, 10, C.D);
    fillRect(buf, 74 + kick, bodyY + 4, 38, 7, C.D);
    fillRect(buf, 74 + kick, bodyY + 4, 38, 2, C.S);
    fillRoundedRect(buf, 78 + kick, bodyY + 11, 18, 6, 2, C.u);
    fillCircle(buf, 62 + kick, bodyY + 14, 7, C.W);
    fillCircle(buf, 86 + kick, bodyY + 14, 7, C.W);

    if (flashStage === -1) {
      // Dry-fire click puff (blank) — no muzzle blast
      const mx = 112 + kick;
      const my = bodyY + 7;
      fillCircle(buf, mx + 2, my - 2, 5, C.S);
      fillCircle(buf, mx + 6, my - 6, 3, C.W);
    } else if (flashStage > 0) {
      const mx = 112 + kick;
      const my = bodyY + 7;
      if (flashStage <= 2) {
        // Dramatic multi-spike muzzle blast + sparks
        fillCircle(buf, mx, my, flashStage === 1 ? 20 : 16, C.R);
        fillCircle(buf, mx, my, flashStage === 1 ? 15 : 11, C.o);
        fillCircle(buf, mx, my, flashStage === 1 ? 9 : 6, C.y);
        fillCircle(buf, mx, my, 4, C.H);
        drawLineThick(buf, mx, my, mx + 14, my - 16, 2, C.y);
        drawLineThick(buf, mx, my, mx + 16, my, 3, C.H);
        drawLineThick(buf, mx, my, mx + 14, my + 16, 2, C.o);
      } else {
        // Expanding smoke & embers
        fillCircle(buf, mx + 4, my - 8, 10, C.S);
        fillCircle(buf, mx - 4, my - 16, 7, C.M);
        fillCircle(buf, mx + 10, my + 4, 3, C.o);
      }
    }
    return;
  }

  if (mode === 'self') {
    const kick = flashStage >= 1 && flashStage <= 3 ? 4 : 0;
    drawLineThick(buf, 72, bodyY + 26 + kick, 56, bodyY - 12 + kick, 5, C.D);
    fillRoundedRect(buf, 66, bodyY + 20 + kick, 14, 18, 4, C.w);
    fillCircle(buf, 70, bodyY + 16 + kick, 7, C.W);
    fillCircle(buf, 62, bodyY + 2 + kick, 7, C.W);

    if (flashStage === -1) {
      // Dry-fire click puff (blank) — no muzzle blast
      const mx = 54;
      const my = bodyY - 20 + kick;
      fillCircle(buf, mx, my - 4, 5, C.S);
      fillCircle(buf, mx - 4, my - 8, 3, C.W);
    } else if (flashStage > 0) {
      const mx = 54;
      const my = bodyY - 20 + kick;
      if (flashStage <= 2) {
        fillCircle(buf, mx, my, flashStage === 1 ? 20 : 16, C.R);
        fillCircle(buf, mx, my, flashStage === 1 ? 15 : 11, C.o);
        fillCircle(buf, mx, my, flashStage === 1 ? 9 : 6, C.y);
        fillCircle(buf, mx, my, 4, C.H);
        drawLineThick(buf, mx, my, mx - 16, my - 14, 2, C.y);
        drawLineThick(buf, mx, my, mx + 16, my - 14, 2, C.o);
        drawLineThick(buf, mx, my, mx, my - 18, 3, C.H);
      } else {
        fillCircle(buf, mx - 6, my - 10, 10, C.S);
        fillCircle(buf, mx + 6, my - 16, 7, C.M);
        fillCircle(buf, mx + 10, my - 4, 3, C.o);
      }
    }
  }
}

function drawBloodBurst(buf, stage) {
  if (stage === 1) {
    // Immediate violent impact splatter across torso/head
    fillCircle(buf, 54, 52, 16, C.R);
    fillCircle(buf, 58, 50, 10, C.r);
    drawLineThick(buf, 54, 52, 26, 36, 3, C.R);
    drawLineThick(buf, 54, 52, 82, 34, 3, C.r);
    drawLineThick(buf, 54, 52, 88, 62, 3, C.R);
    fillCircle(buf, 22, 32, 4, C.r);
    fillCircle(buf, 92, 44, 5, C.R);
  } else if (stage === 2) {
    // Falling splatter droplets
    fillCircle(buf, 48, 72, 12, C.d);
    fillCircle(buf, 34, 62, 5, C.R);
    fillCircle(buf, 74, 70, 5, C.r);
    fillCircle(buf, 86, 86, 4, C.R);
  } else if (stage === 3) {
    // Blood pool beneath collapsed body
    fillEllipse(buf, 52, 114, 42, 7, C.d);
    fillEllipse(buf, 48, 113, 28, 4, C.R);
  }
}

function buildDuelPose(accentCol, pose, isMirrored) {
  const mkFrame = (opts) => {
    const buf = createCanvas();
    const bodyY = opts.bodyY ?? 64;
    const headY = opts.headY ?? 38;
    drawFighterBase(buf, accentCol, opts);
    if (!opts.collapsed) drawShotgunPose(buf, opts.gun ?? 'idle', opts.flashStage ?? 0, bodyY);
    if (opts.cigStage) {
      // Cigarette in mouth + ember + rising smoke + green heal sparkles
      fillRect(buf, 60, headY + 10, 18, 4, C.W);
      fillRect(buf, 76, headY + 10, 4, 4, opts.cigStage % 2 === 0 ? C.o : C.R);
      const sy = opts.cigStage * 5;
      fillCircle(buf, 82, headY + 4 - sy, 4, C.S);
      fillCircle(buf, 88, headY - 6 - sy, 5, C.W);
      fillCircle(buf, 22, 82 - sy, 4, C.g);
      fillCircle(buf, 96, 76 - sy, 4, C.G);
    }
    if (opts.poisonStage) {
      // Poison bottle / sick bubbles / red -1 damage sparks
      const dy = opts.poisonStage * 5;
      fillCircle(buf, 82, headY - 6 - dy, 4, C.g);
      fillCircle(buf, 24, headY + 6 - dy, 4, C.R);
      fillCircle(buf, 92, 74 - dy, 5, C.r);
    }
    if (opts.bloodStage) drawBloodBurst(buf, opts.bloodStage);
    if (opts.reviveStage) {
      const dy = opts.reviveStage * 10;
      fillCircle(buf, 22, 96 - dy, 4, C.g);
      fillCircle(buf, 78, 90 - dy, 5, C.G);
      fillCircle(buf, 52, 68 - dy, 4, C.y);
    }
    addOutline(buf, C.K, 3);
    return isMirrored ? mirrorBuffer(buf) : buf;
  };

  if (pose === 'idle') {
    return encodePNG(mkFrame({ gun: 'none' }), WIDTH, HEIGHT, PALETTE);
  }
  if (pose === 'cig') {
    const frames = [];
    for (let i = 0; i < 8; i++) {
      const bob = i % 2 === 0 ? 0 : 1;
      frames.push({
        pixels: mkFrame({ gun: 'none', cigStage: i + 1, bodyY: 64 + bob, headY: 38 + bob }),
        delayMs: 140,
      });
    }
    return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
  }
  if (pose === 'meds_fail') {
    const frames = [];
    for (let i = 0; i < 8; i++) {
      const shake = i % 2 === 0 ? 2 : -2;
      frames.push({
        pixels: mkFrame({ gun: 'none', sick: true, hurt: true, poisonStage: i + 1, bodyY: 64 + Math.abs(shake), headY: 38 + shake }),
        delayMs: 140,
      });
    }
    return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
  }
  if (pose === 'shoot_enemy_blank' || pose === 'shoot_self_blank') {
    const gun = pose === 'shoot_enemy_blank' ? 'enemy' : 'self';
    const frames = [];
    for (let i = 0; i < 6; i++) {
      const jitter = i >= 4 && i % 2 === 1 ? 1 : 0;
      frames.push({
        pixels: mkFrame({ gun, flashStage: 0, bodyY: 64 + jitter, headY: 38 + jitter }),
        delayMs: 90,
      });
    }
    for (let i = 0; i < 4; i++) {
      frames.push({
        pixels: mkFrame({ gun, flashStage: i < 2 ? -1 : 0, bodyY: 64 + (i === 0 ? 1 : 0), headY: 38 + (i === 0 ? 1 : 0) }),
        delayMs: 120,
      });
    }
    return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
  }
  if (pose === 'shoot_enemy_live' || pose === 'shoot_self_live') {
    const gun = pose === 'shoot_enemy_live' ? 'enemy' : 'self';
    const frames = [];
    for (let i = 0; i < 8; i++) {
      const jitter = i >= 5 && i % 2 === 1 ? 1 : 0;
      frames.push({
        pixels: mkFrame({ gun, flashStage: 0, bodyY: 64 + jitter, headY: 38 + jitter }),
        delayMs: 90,
      });
    }
    for (let i = 0; i < 8; i++) {
      const isSelf = pose === 'shoot_self_live';
      const recoil = isSelf ? (i < 3 ? 4 : 5) : (i < 3 ? 4 : i < 5 ? 2 : 0);
      const flashStage = i < 2 ? 1 : i < 4 ? 2 : i < 7 ? 3 : 0;
      const frameGun = isSelf && i >= 6 ? 'none' : gun;
      frames.push({
        pixels: mkFrame({ gun: frameGun, flashStage, bodyY: 64 + recoil, headY: 38 + recoil }),
        delayMs: 100,
      });
    }
    return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
  }
  if (pose === 'death') {
    // Starts at same recoil height as end of shoot_self, no weapon held, blood burst -> collapse
    const frames = [
      { pixels: mkFrame({ gun: 'none', bodyY: 69, headY: 43, bloodStage: 1 }), delayMs: 180 },
      { pixels: mkFrame({ gun: 'none', bodyY: 79, headY: 53, bloodStage: 2 }), delayMs: 160 },
      { pixels: mkFrame({ gun: 'none', bodyY: 91, headY: 65, bloodStage: 2 }), delayMs: 140 },
      { pixels: mkFrame({ collapsed: true, bloodStage: 3 }), delayMs: 650 },
    ];
    return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
  }
  // revive (no weapon held, rising with green/gold revive sparks)
  const frames = [
    { pixels: mkFrame({ collapsed: true, reviveStage: 1 }), delayMs: 160 },
    { pixels: mkFrame({ gun: 'none', bodyY: 86, headY: 60, reviveStage: 2 }), delayMs: 160 },
    { pixels: mkFrame({ gun: 'none', bodyY: 74, headY: 48, reviveStage: 3 }), delayMs: 160 },
    { pixels: mkFrame({ gun: 'none', reviveStage: 4 }), delayMs: 500 },
  ];
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE);
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outputs = [
    ['dealer_glass.png', generateDealerGlass()],
    ['dealer_phone.png', generateDealerPhone()],
    ['hp_empty.png', generateHpEmpty()],
    ['slot_empty.png', encodePNG(createCanvas(), WIDTH, HEIGHT, PALETTE)],
    ['shell_live.png', generateShell(C.R, C.r, C.d)],
    ['shell_blank.png', generateShell(C.B, C.b, C.n)],
    ['btn_shoot.png', generateBtnShoot()],
    ['btn_bag.png', generateBtnBag()],
    ['item_glass.png', generateItemGlass()],
    ['item_beer.png', generateItemBeer()],
    ['item_cig.png', generateItemCig()],
    ['item_cuffs.png', generateItemCuffs()],
    ['item_saw.png', generateItemSaw()],
    ['item_inv.png', generateItemInverter()],
    ['item_meds.png', generateItemMeds()],
    ['item_adren.png', generateItemAdren()],
    ['item_phone.png', generateItemPhone()],
    ['duel_p1_idle.png', buildDuelPose(C.B, 'idle', false)],
    ['duel_p2_idle.png', buildDuelPose(C.R, 'idle', true)],
    ['duel_p1_shoot_self_blank.gif', buildDuelPose(C.B, 'shoot_self_blank', false)],
    ['duel_p2_shoot_self_blank.gif', buildDuelPose(C.R, 'shoot_self_blank', true)],
    ['duel_p1_shoot_self_live.gif', buildDuelPose(C.B, 'shoot_self_live', false)],
    ['duel_p2_shoot_self_live.gif', buildDuelPose(C.R, 'shoot_self_live', true)],
    ['duel_p1_shoot_enemy_blank.gif', buildDuelPose(C.B, 'shoot_enemy_blank', false)],
    ['duel_p2_shoot_enemy_blank.gif', buildDuelPose(C.R, 'shoot_enemy_blank', true)],
    ['duel_p1_shoot_enemy_live.gif', buildDuelPose(C.B, 'shoot_enemy_live', false)],
    ['duel_p2_shoot_enemy_live.gif', buildDuelPose(C.R, 'shoot_enemy_live', true)],
    ['duel_p1_cig.gif', buildDuelPose(C.B, 'cig', false)],
    ['duel_p2_cig.gif', buildDuelPose(C.R, 'cig', true)],
    ['duel_p1_meds_fail.gif', buildDuelPose(C.B, 'meds_fail', false)],
    ['duel_p2_meds_fail.gif', buildDuelPose(C.R, 'meds_fail', true)],
    ['duel_p1_death.gif', buildDuelPose(C.B, 'death', false)],
    ['duel_p2_death.gif', buildDuelPose(C.R, 'death', true)],
    ['duel_p1_revive.gif', buildDuelPose(C.B, 'revive', false)],
    ['duel_p2_revive.gif', buildDuelPose(C.R, 'revive', true)],
  ];

  for (const [name, data] of outputs) {
    fs.writeFileSync(path.join(OUT_DIR, name), data);
    console.log(`Generated ${name} (${data.length} bytes)`);
  }
}

main();
