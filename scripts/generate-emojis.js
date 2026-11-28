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
  [0x26, 0x2c, 0x40, 0xff], // 24: k - dark slate vest/hair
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

const FONT_5X7 = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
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
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      setPixel(buf, px, py, color);
    }
  }
}

function strokeRect(buf, x, y, w, h, color, thickness = 1) {
  fillRect(buf, x, y, w, thickness, color);
  fillRect(buf, x, y + h - thickness, w, thickness, color);
  fillRect(buf, x, y, thickness, h, color);
  fillRect(buf, x + w - thickness, y, thickness, h, color);
}

function fillRoundedRect(buf, x, y, w, h, r, color) {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      const dx = Math.max(0, x + r - 1 - px, px - (x + w - r));
      const dy = Math.max(0, y + r - 1 - py, py - (y + h - r));
      if (dx * dx + dy * dy <= r * r) {
        setPixel(buf, px, py, color);
      }
    }
  }
}

function fillCircle(buf, cx, cy, r, color) {
  fillEllipse(buf, cx, cy, r, r, color);
}

function fillEllipse(buf, cx, cy, rx, ry, color) {
  if (rx <= 0 || ry <= 0) return;
  for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
    for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
      const nx = (px - cx) / rx;
      const ny = (py - cy) / ry;
      if (nx * nx + ny * ny <= 1.0) {
        setPixel(buf, px, py, color);
      }
    }
  }
}

function drawText(buf, text, x, y, scaleX, scaleY, color, shadowColor = C.K) {
  let cursorX = x;
  for (const ch of text) {
    const glyph = FONT_5X7[ch];
    const gw = glyph[0].length;
    for (let ry = 0; ry < 7; ry++) {
      for (let rx = 0; rx < gw; rx++) {
        if (glyph[ry][rx] === '#') {
          if (shadowColor !== null) {
            fillRect(buf, cursorX + rx * scaleX + 2, y + ry * scaleY + 2, scaleX, scaleY, shadowColor);
          }
          fillRect(buf, cursorX + rx * scaleX, y + ry * scaleY, scaleX, scaleY, color);
        }
      }
    }
    cursorX += gw * scaleX + scaleX;
  }
}

function measureTextWidth(text, scaleX) {
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    total += FONT_5X7[text[i]][0].length * scaleX;
    if (i < text.length - 1) total += scaleX;
  }
  return total;
}

function addOutline(buf, outlineColor, thickness = 2) {
  const copy = new Uint8Array(buf);
  for (let py = 0; py < HEIGHT; py++) {
    for (let px = 0; px < WIDTH; px++) {
      if (copy[py * WIDTH + px] !== C._) continue;
      let hit = false;
      for (let dy = -thickness; dy <= thickness && !hit; dy++) {
        for (let dx = -thickness; dx <= thickness; dx++) {
          if (dx * dx + dy * dy > thickness * thickness + 1) continue;
          const nx = px + dx;
          const ny = py + dy;
          if (nx >= 0 && nx < WIDTH && ny >= 0 && ny < HEIGHT && copy[ny * WIDTH + nx] !== C._) {
            hit = true;
            break;
          }
        }
      }
      if (hit) buf[py * WIDTH + px] = outlineColor;
    }
  }
}

function drawLineThick(buf, x1, y1, x2, y2, radius, color) {
  const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) * 2 + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(buf, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, color);
  }
}

// ── 1. turn_arrow.gif ───────────────────────────────────────────────────────

function renderTurnArrowFrame(dx, brightCore, sparkPhase) {
  const buf = createCanvas();
  const ox = 64 + dx;

  // Arrow shape centered at y=64 (pointing right): shaft + triangle head.
  fillRect(buf, ox - 38, 49, 44, 30, C.G);
  fillRect(buf, ox - 35, 52, 38, 10, C.g);

  // Triangle head from x=ox-4 to x=ox+36, height tapering from 52px to 2px.
  for (let col = 0; col <= 40; col++) {
    const halfH = Math.round(44 * (1 - col / 40));
    if (halfH <= 0) break;
    fillRect(buf, ox - 4 + col, 64 - halfH, 1, halfH * 2, C.G);
    if (halfH > 8) {
      const innerH = halfH - 8;
      fillRect(buf, ox - 2 + col, 64 - innerH, 1, Math.max(2, Math.round(innerH * 0.6)), brightCore);
    }
  }

  // Highlight stripe along top edge of shaft.
  fillRect(buf, ox - 36, 51, 36, 5, brightCore);

  // Trailing motion bars on left.
  const trailLen = sparkPhase ? 14 : 9;
  fillRect(buf, ox - 56, 56, trailLen, 5, C.g);
  fillRect(buf, ox - 52, 65, trailLen - 2, 5, C.Y);

  addOutline(buf, C.K, 3);
  return buf;
}

function generateTurnArrow() {
  const offsets = [-7, -2, 4, 8, 4, -2];
  const cores = [C.g, C.y, C.H, C.y, C.g, C.g];
  const frames = offsets.map((dx, i) => ({
    pixels: renderTurnArrowFrame(dx, cores[i], i % 2 === 1),
    delayMs: 90,
  }));
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 2. chip.gif (1 single chip spinning / flipping horizontally) ───────────

function renderChipFace(rx, edgeOffset, spotShiftAngle) {
  const buf = createCanvas();
  const cx = 64;
  const cy = 64;
  const ry = 48;

  // Draw 3D rim thickness behind tilted chip.
  if (edgeOffset !== 0) {
    const step = edgeOffset > 0 ? 1 : -1;
    for (let s = Math.abs(edgeOffset); s >= 1; s--) {
      const ex = cx + s * step;
      for (let py = cy - ry; py <= cy + ry; py++) {
        for (let px = Math.floor(ex - rx); px <= Math.ceil(ex + rx); px++) {
          const nx = (px - ex) / rx;
          const ny = (py - cy) / ry;
          if (nx * nx + ny * ny <= 1.0) {
            // Alternating red & cream stripes on the chip edge.
            const stripe = Math.floor((py + 8) / 14) % 2 === 0;
            setPixel(buf, px, py, stripe ? C.d : C.S);
          }
        }
      }
    }
  }

  // Main chip body.
  for (let py = cy - ry; py <= cy + ry; py++) {
    for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
      const nx = (px - cx) / rx;
      const ny = (py - cy) / ry;
      const distSq = nx * nx + ny * ny;
      if (distSq > 1.0) continue;

      const dist = Math.sqrt(distSq);
      let color = C.R;

      if (dist > 0.72) {
        // Outer red ring with 6 rotating cream edge spots.
        const angle = Math.atan2(ny, nx) + spotShiftAngle;
        const sector = (((angle * 6) / (Math.PI * 2)) % 1 + 1) % 1;
        if (sector < 0.34) color = C.W;
      } else if (dist > 0.62) {
        // Inner gold dashed ring.
        const angle = Math.atan2(ny, nx);
        const dash = (((angle * 12) / (Math.PI * 2)) % 1 + 1) % 1;
        color = dash < 0.6 ? C.Y : C.d;
      } else if (dist > 0.56) {
        color = C.d;
      } else {
        // Cream center medallion with crimson diamond center.
        color = C.W;
        if (Math.abs(nx) + Math.abs(ny) < 0.28) {
          color = C.R;
        } else if (Math.abs(nx) + Math.abs(ny) < 0.34) {
          color = C.Y;
        }
      }

      setPixel(buf, px, py, color);
    }
  }

  addOutline(buf, C.K, 3);
  return buf;
}

function renderChipEdge() {
  const buf = createCanvas();
  // Vertical edge-on chip rim with alternating crimson & cream stripes.
  fillRoundedRect(buf, 58, 16, 12, 96, 4, C.d);
  for (let py = 20; py < 108; py++) {
    const stripe = Math.floor((py + 8) / 14) % 2 === 0;
    fillRect(buf, 59, py, 10, 1, stripe ? C.R : C.W);
    fillRect(buf, 60, py, 3, 1, stripe ? C.r : C.H);
  }
  addOutline(buf, C.K, 3);
  return buf;
}

function generateChipGif() {
  const frames = [
    { pixels: renderChipFace(48, 0, 0), delayMs: 70 },
    { pixels: renderChipFace(40, 4, 0.1), delayMs: 60 },
    { pixels: renderChipFace(25, 6, 0.2), delayMs: 55 },
    { pixels: renderChipFace(11, 6, 0.3), delayMs: 50 },
    { pixels: renderChipEdge(), delayMs: 50 },
    { pixels: renderChipFace(11, -6, -0.3), delayMs: 50 },
    { pixels: renderChipFace(25, -6, -0.2), delayMs: 55 },
    { pixels: renderChipFace(40, -4, -0.1), delayMs: 60 },
  ];
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 3. Poker Action Emojis (Icon + Clear Text Label) ────────────────────────

function drawActionBanner(buf, label, bgColor, highlightColor, borderColor = C.K) {
  // Bottom banner across x=4..123, y=76..121.
  fillRoundedRect(buf, 4, 76, 120, 46, 8, borderColor);
  fillRoundedRect(buf, 7, 79, 114, 40, 6, bgColor);
  fillRect(buf, 10, 80, 108, 4, highlightColor);

  const scaleX = label.length >= 5 ? 3 : 4;
  const scaleY = 4;
  const tw = measureTextWidth(label, scaleX);
  const tx = Math.round(64 - tw / 2);
  const ty = 86;
  drawText(buf, label, tx, ty, scaleX, scaleY, C.W, C.K);
}

function drawMiniChip(buf, cx, cy, rx, ry, mainCol, spotCol, centerCol) {
  fillEllipse(buf, cx, cy, rx + 3, ry + 3, C.K);
  fillEllipse(buf, cx, cy, rx, ry, mainCol);
  // Top/left/right spots.
  fillRect(buf, cx - 3, cy - ry, 6, 5, spotCol);
  fillRect(buf, cx - 3, cy + ry - 4, 6, 5, spotCol);
  fillRect(buf, cx - rx, cy - 3, 5, 6, spotCol);
  fillRect(buf, cx + rx - 4, cy - 3, 5, 6, spotCol);
  fillEllipse(buf, cx, cy, Math.round(rx * 0.55), Math.round(ry * 0.55), centerCol);
}

function generateActFold() {
  const buf = createCanvas();
  // Two dimmed gray cards with a bold red X.
  const icon = createCanvas();
  fillRoundedRect(icon, 28, 10, 38, 52, 4, C.M);
  fillRoundedRect(icon, 32, 14, 30, 44, 2, C.S);
  fillRoundedRect(icon, 60, 14, 38, 52, 4, C.M);
  fillRoundedRect(icon, 64, 18, 30, 44, 2, C.S);
  addOutline(icon, C.K, 3);

  // Red X slash.
  drawLineThick(icon, 38, 16, 88, 60, 4, C.K);
  drawLineThick(icon, 88, 16, 38, 60, 4, C.K);
  drawLineThick(icon, 38, 16, 88, 60, 2, C.r);
  drawLineThick(icon, 88, 16, 38, 60, 2, C.r);

  buf.set(icon);
  drawActionBanner(buf, 'FOLD', C.R, C.r);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateActCheck() {
  const buf = createCanvas();
  const icon = createCanvas();
  fillCircle(icon, 64, 38, 28, C.G);
  fillCircle(icon, 64, 38, 23, C.v);
  // Crisp white checkmark.
  drawLineThick(icon, 48, 39, 59, 50, 4, C.H);
  drawLineThick(icon, 59, 50, 82, 26, 4, C.H);
  addOutline(icon, C.K, 3);

  buf.set(icon);
  drawActionBanner(buf, 'CHECK', C.G, C.g);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateActCall() {
  const buf = createCanvas();
  const icon = createCanvas();
  // Two matching blue/gold chips side by side.
  drawMiniChip(icon, 43, 39, 22, 22, C.B, C.W, C.b);
  drawMiniChip(icon, 85, 39, 22, 22, C.B, C.W, C.b);
  // Crisp '=' match badge in center.
  fillRoundedRect(icon, 52, 28, 24, 22, 4, C.K);
  fillRect(icon, 56, 33, 16, 4, C.Y);
  fillRect(icon, 56, 41, 16, 4, C.Y);

  buf.set(icon);
  drawActionBanner(buf, 'CALL', C.B, C.b);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateActBet() {
  const buf = createCanvas();
  const icon = createCanvas();
  // Motion lines pushing an emerald/gold chip forward.
  fillRect(icon, 20, 26, 22, 5, C.g);
  fillRect(icon, 14, 37, 26, 5, C.y);
  fillRect(icon, 22, 48, 20, 5, C.g);
  addOutline(icon, C.K, 2);

  drawMiniChip(icon, 74, 39, 26, 26, C.G, C.W, C.Y);

  buf.set(icon);
  drawActionBanner(buf, 'BET', C.G, C.g);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateActRaise() {
  const buf = createCanvas();
  const icon = createCanvas();
  // Bold upward arrow + chip stack.
  drawMiniChip(icon, 42, 49, 20, 14, C.O, C.W, C.Y);
  drawMiniChip(icon, 42, 37, 20, 14, C.R, C.W, C.y);

  // Upward double arrow on right.
  for (let row = 0; row < 20; row++) {
    const halfW = Math.round(row * 0.9);
    fillRect(icon, 86 - halfW, 12 + row, halfW * 2 + 1, 1, C.y);
  }
  fillRect(icon, 79, 32, 15, 28, C.O);
  fillRect(icon, 82, 32, 5, 28, C.y);
  addOutline(icon, C.K, 3);

  buf.set(icon);
  drawActionBanner(buf, 'RAISE', C.O, C.o);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function renderAllInFrame(phase) {
  const buf = createCanvas();
  const icon = createCanvas();

  // Animated flames rising behind chip stack.
  const flameH = [24, 30, 26, 32, 25, 28][phase];
  const sway = [0, 3, -2, 2, -3, 1][phase];
  fillEllipse(icon, 64 + sway, 42, 42, flameH, C.r);
  fillEllipse(icon, 44 - sway, 46, 18, flameH - 6, C.o);
  fillEllipse(icon, 84 + sway, 46, 18, flameH - 6, C.o);
  fillEllipse(icon, 64, 48, 28, flameH - 8, C.y);

  // Stacked chips in front.
  drawMiniChip(icon, 48, 52, 22, 13, C.R, C.W, C.Y);
  drawMiniChip(icon, 80, 52, 22, 13, C.Y, C.K, C.W);
  drawMiniChip(icon, 64, 42, 24, 15, C.R, C.W, C.y);
  drawMiniChip(icon, 64, 31, 24, 14, C.Y, C.R, C.W);

  // Floating sparks.
  const sparkY = 14 - (phase % 3) * 4;
  fillRect(icon, 30 + phase * 2, sparkY + 6, 4, 4, C.y);
  fillRect(icon, 92 - phase * 2, sparkY, 4, 4, C.H);
  addOutline(icon, C.K, 2);

  buf.set(icon);
  const borderCol = phase % 2 === 0 ? C.Y : C.K;
  drawActionBanner(buf, 'ALL IN', C.R, C.y, borderCol);
  return buf;
}

function generateActAllIn() {
  const frames = Array.from({ length: 6 }, (_, i) => ({
    pixels: renderAllInFrame(i),
    delayMs: 90,
  }));
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 4. hourglass.gif (2D clockwise rotation, NOT horizontal flip!) ──────────

function hourglassWidthAt(ay) {
  // Distance from center axis (lx = 0) to glass interior wall for |ly| in [0..34].
  if (ay <= 4) return 3.5;
  const t = Math.min(1, (ay - 4) / 30);
  // Smooth bulb curve widening to 23px then tapering slightly to cap at |ly|=34.
  return 3.5 + 20.5 * Math.sin(t * Math.PI * 0.68);
}

function sampleHourglass(lx, ly, progress) {
  const ax = Math.abs(lx);
  const ay = Math.abs(ly);

  // Outer bounds check.
  if (ax > 36 || ay > 48) return C._;

  // Top & bottom wooden/gold caps (|ly| in 35..47).
  if (ay >= 35 && ay <= 47) {
    if (ax <= 35) {
      const isBorder = ay >= 44 || ax >= 32 || (ay === 35 && ax >= 25);
      if (isBorder) return C.K;
      if (ay >= 41) return C.u;
      if (ay <= 37) return C.y;
      return C.Y;
    }
    return C._;
  }

  // Side vertical gold pillars (|lx| in 27..33, |ly| < 35).
  if (ax >= 27 && ax <= 33) {
    if (ax === 27 || ax === 33) return C.K;
    return lx < 0 ? C.y : C.Y;
  }

  // Glass bulb interior & outline (|ly| < 35).
  const glassW = hourglassWidthAt(ay);
  if (ax <= glassW + 3) {
    if (ax > glassW) return C.K;

    // Sand fill levels:
    // Top bulb (ly < 0): shrinks from ly = -33 up to ly = -4 as progress goes 0 -> 1.
    // Bottom bulb (ly > 0): rises in a mound as progress goes 0 -> 1.
    if (ly < 0) {
      const topFillHeight = (1 - progress) * 31;
      // Sand rests at bottom of top bulb (near ly = -3) with slight funnel dip at center.
      const funnel = progress === 0 ? 0 : Math.max(0, 4 - ax * 0.4);
      const topSurfaceY = -4 - topFillHeight + funnel;
      if (ly >= topSurfaceY && ly <= -2) {
        return ax < glassW * 0.45 ? C.P : C.p;
      }
    } else if (ly > 0) {
      // Falling sand stream in center neck while draining.
      if (progress > 0 && progress < 1 && ax <= 1.6) {
        return C.P;
      }
      // Rising cone pile at bottom (ly up to 34).
      if (progress === 0) return C.C;
      const conePeak = 34 - progress * 25;
      const sandSurfaceY = Math.min(34, conePeak + ax * 0.55);
      if (ly >= sandSurfaceY) {
        return lx < 0 ? C.P : C.p;
      }
    }

    // Specular glass highlight strip on left wall.
    if (lx < 0 && ax >= glassW - 4 && ax <= glassW - 1.5 && ay > 6) {
      return C.H;
    }
    return C.C;
  }

  return C._;
}

function renderHourglass(angleDeg, progress) {
  const buf = createCanvas();
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(-rad);
  const sin = Math.sin(-rad);

  for (let py = 0; py < HEIGHT; py++) {
    const dy = py - 64;
    for (let px = 0; px < WIDTH; px++) {
      const dx = px - 64;
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const c = sampleHourglass(lx, ly, progress);
      if (c !== C._) buf[py * WIDTH + px] = c;
    }
  }
  return buf;
}

function generateHourglass() {
  const frames = [
    // Upright draining phase.
    { pixels: renderHourglass(0, 0.0), delayMs: 140 },
    { pixels: renderHourglass(0, 0.25), delayMs: 120 },
    { pixels: renderHourglass(0, 0.48), delayMs: 120 },
    { pixels: renderHourglass(0, 0.72), delayMs: 120 },
    { pixels: renderHourglass(0, 0.94), delayMs: 120 },
    { pixels: renderHourglass(0, 1.0), delayMs: 150 },
    // 2D clockwise rotation carrying full sand back to top (180° = 0°).
    { pixels: renderHourglass(26, 1.0), delayMs: 65 },
    { pixels: renderHourglass(55, 1.0), delayMs: 65 },
    { pixels: renderHourglass(90, 1.0), delayMs: 70 },
    { pixels: renderHourglass(125, 1.0), delayMs: 65 },
    { pixels: renderHourglass(154, 1.0), delayMs: 65 },
  ];
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 5. royal_crown.gif (animated sparkling gold crown) ──────────────────────

function drawSparkle(buf, cx, cy, size, color) {
  fillRect(buf, cx - size, cy - 1, size * 2 + 1, 3, color);
  fillRect(buf, cx - 1, cy - size, 3, size * 2 + 1, color);
  fillRect(buf, cx - 2, cy - 2, 5, 5, C.H);
}

function renderCrownFrame(phase) {
  const buf = createCanvas();

  // Velvet crimson inner cap behind crown points.
  fillEllipse(buf, 64, 62, 34, 22, C.d);

  // 3 pointed crown spires + base body (y=34..98, x=18..109).
  for (let py = 36; py <= 92; py++) {
    for (let px = 18; px <= 109; px++) {
      // Left spire peak (24, 36), center peak (64, 28), right spire peak (103, 36).
      const dLeft = Math.abs(px - 24) * 1.45;
      const dCenter = Math.abs(px - 64) * 1.15;
      const dRight = Math.abs(px - 103) * 1.45;
      const spireY = Math.min(28 + dCenter, 36 + dLeft, 36 + dRight, 66);
      if (py >= spireY) {
        // Diagonal shine sweep across gold crown.
        const diag = px + py;
        const sweep = 75 + phase * 24;
        const isShine = Math.abs(diag - sweep) <= 7;
        setPixel(buf, px, py, isShine ? C.y : py > 84 ? C.O : C.Y);
      }
    }
  }

  // Crown tip orbs.
  fillCircle(buf, 24, 35, 6, C.y);
  fillCircle(buf, 64, 26, 7, C.y);
  fillCircle(buf, 103, 35, 6, C.y);

  // Bottom crimson & gold band.
  fillRoundedRect(buf, 20, 88, 88, 16, 4, C.R);
  fillRect(buf, 22, 86, 84, 5, C.y);
  fillRect(buf, 22, 101, 84, 5, C.O);

  // Jewels.
  fillCircle(buf, 64, 68, 8, C.R);
  fillCircle(buf, 62, 66, 3, C.H);
  fillCircle(buf, 38, 72, 6, C.B);
  fillCircle(buf, 36, 70, 2, C.H);
  fillCircle(buf, 90, 72, 6, C.B);
  fillCircle(buf, 88, 70, 2, C.H);

  addOutline(buf, C.K, 3);

  // Twinkling sparkles outside outline.
  if (phase % 2 === 0) drawSparkle(buf, 20, 20, 6, C.y);
  if (phase % 3 === 1) drawSparkle(buf, 106, 22, 7, C.H);
  if (phase >= 3) drawSparkle(buf, 64, 10, 6, C.y);

  return buf;
}

function generateRoyalCrown() {
  const frames = Array.from({ length: 6 }, (_, i) => ({
    pixels: renderCrownFrame(i),
    delayMs: 110,
  }));
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 6. trophy_pot.png (gold trophy filled with chips) ───────────────────────

function generateTrophyPot() {
  const buf = createCanvas();

  // Overflowing chips inside cup top.
  drawMiniChip(buf, 44, 27, 15, 11, C.R, C.W, C.Y);
  drawMiniChip(buf, 82, 27, 15, 11, C.B, C.W, C.b);
  drawMiniChip(buf, 64, 22, 17, 12, C.G, C.W, C.y);
  drawMiniChip(buf, 62, 33, 16, 11, C.Y, C.R, C.W);

  // Left & right handles.
  fillEllipse(buf, 24, 48, 12, 18, C.O);
  fillEllipse(buf, 26, 48, 7, 11, C._);
  fillEllipse(buf, 103, 48, 12, 18, C.O);
  fillEllipse(buf, 101, 48, 7, 11, C._);

  // Cup body (tapering downward y=32..78).
  for (let py = 32; py <= 78; py++) {
    const t = (py - 32) / 46;
    const halfW = Math.round(35 - t * t * 23);
    fillRect(buf, 64 - halfW, py, halfW * 2, 1, C.Y);
    fillRect(buf, 64 - halfW + 4, py, Math.max(2, Math.round(halfW * 0.45)), 1, C.y);
    fillRect(buf, 64 + Math.round(halfW * 0.5), py, Math.round(halfW * 0.45), 1, C.O);
  }
  fillRect(buf, 27, 30, 74, 7, C.y);

  // Stem & base.
  fillRect(buf, 57, 78, 14, 18, C.O);
  fillRect(buf, 59, 78, 5, 18, C.y);
  fillRoundedRect(buf, 40, 95, 48, 10, 3, C.Y);
  fillRoundedRect(buf, 32, 104, 64, 13, 4, C.u);
  fillRect(buf, 48, 107, 32, 6, C.y);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 7. Table Position Buttons (btn_dealer, btn_sb, btn_bb) ──────────────────

function renderTableButton(label, bgCol, rimCol, textCol, spotCol) {
  const buf = createCanvas();
  fillCircle(buf, 64, 64, 50, bgCol);

  // Outer dashed/spotted rim.
  for (let py = 14; py <= 114; py++) {
    for (let px = 14; px <= 114; px++) {
      const dx = px - 64;
      const dy = py - 64;
      const r = Math.hypot(dx, dy);
      if (r <= 50 && r >= 40) {
        const ang = Math.atan2(dy, dx);
        const seg = (((ang * 8) / (Math.PI * 2)) % 1 + 1) % 1;
        setPixel(buf, px, py, seg < 0.4 ? spotCol : rimCol);
      } else if (r < 40 && r >= 36) {
        setPixel(buf, px, py, C.K);
      }
    }
  }

  const scaleX = label.length === 1 ? 7 : 5;
  const scaleY = label.length === 1 ? 7 : 6;
  const tw = measureTextWidth(label, scaleX);
  const tx = Math.round(64 - tw / 2);
  const ty = Math.round(64 - (7 * scaleY) / 2);
  drawText(buf, label, tx, ty, scaleX, scaleY, textCol, textCol === C.K ? C.S : C.K);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 8. Suit Icons (suit_spade, suit_heart, suit_diamond, suit_club) ─────────

const SUIT_LARGE_GRIDS = {
  spade: [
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
  heart: [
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
  diamond: [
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
  club: [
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

function generateSuitIcon(name, mainCol, glintCol) {
  const buf = createCanvas();
  const rows = SUIT_LARGE_GRIDS[name];
  const scale = 6; // 15 * 6 = 90px
  const ox = 19;
  const oy = name === 'heart' || name === 'club' ? 22 : 19;

  for (let ry = 0; ry < rows.length; ry++) {
    for (let rx = 0; rx < rows[ry].length; rx++) {
      if (rows[ry][rx] === '#') {
        const col = rx >= 3 && rx <= 5 && ry >= 2 && ry <= 5 ? glintCol : mainCol;
        fillRect(buf, ox + rx * scale, oy + ry * scale, scale, scale, col);
      }
    }
  }

  // Dark outline + crisp outer silver rim so black suits stay visible on Discord Dark Mode.
  addOutline(buf, C.K, 3);
  addOutline(buf, C.S, 2);
  addOutline(buf, C.K, 2);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 9. daily_chest.gif (animated treasure chest opening with chips) ─────────

function renderChestFrame(phase) {
  const buf = createCanvas();
  const lidLift = [0, 3, 6, 8, 6, 3][phase];

  // Golden glow rays behind open chest.
  if (lidLift >= 3) {
    fillEllipse(buf, 64, 52, 34, 20 + lidLift, C.y);
  }

  // Chest lower box (x=22..105, y=58..112).
  fillRoundedRect(buf, 22, 58, 84, 54, 6, C.w);
  fillRect(buf, 26, 62, 76, 46, C.u);
  // Horizontal planks.
  fillRect(buf, 26, 77, 76, 3, C.w);
  fillRect(buf, 26, 93, 76, 3, C.w);
  // Gold straps.
  fillRect(buf, 30, 58, 10, 54, C.Y);
  fillRect(buf, 88, 58, 10, 54, C.Y);

  // Chips & coins overflowing from opening.
  drawMiniChip(buf, 44, 55, 13, 9, C.R, C.W, C.Y);
  drawMiniChip(buf, 82, 55, 13, 9, C.B, C.W, C.b);
  drawMiniChip(buf, 64, 51, 15, 10, C.Y, C.H, C.y);

  // Chest lid rising with animation.
  const ly = 26 - lidLift;
  fillRoundedRect(buf, 20, ly, 88, 30, 10, C.w);
  fillRoundedRect(buf, 24, ly + 4, 80, 22, 7, C.u);
  fillRect(buf, 30, ly, 10, 30, C.Y);
  fillRect(buf, 88, ly, 10, 30, C.Y);
  fillRect(buf, 20, ly + 25, 88, 6, C.y);

  // Center gold lock plate.
  fillRoundedRect(buf, 54, 54, 20, 22, 4, C.y);
  fillRect(buf, 61, 61, 6, 10, C.K);

  addOutline(buf, C.K, 3);

  // Floating coin sparkles rising upward.
  const sy = 14 - (phase % 3) * 4;
  drawSparkle(buf, 32, sy + 6, 4, C.y);
  drawSparkle(buf, 96, sy, 5, C.H);

  return buf;
}

function generateDailyChest() {
  const frames = Array.from({ length: 6 }, (_, i) => ({
    pixels: renderChestFrame(i),
    delayMs: 110,
  }));
  return encodeGIF(frames, WIDTH, HEIGHT, PALETTE, { loop: true });
}

// ── 10. broke_pockets.png (inside-out empty pocket + cracked chip) ───────────

function generateBrokePockets() {
  const buf = createCanvas();

  // Outer pocket trouser seam bar at top.
  fillRoundedRect(buf, 18, 16, 92, 22, 6, C.D);
  fillRect(buf, 22, 20, 84, 4, C.M);

  // Pulled inside-out drooping cloth pouch.
  for (let py = 36; py <= 96; py++) {
    const t = (py - 36) / 60;
    const leftX = Math.round(30 + Math.sin(t * Math.PI * 0.6) * 10);
    const rightX = Math.round(98 - t * 24);
    if (rightX > leftX) {
      fillRect(buf, leftX, py, rightX - leftX, 1, py % 10 < 2 ? C.M : C.S);
    }
  }
  // Stitch marks along pocket curve.
  for (let py = 42; py <= 90; py += 8) {
    fillRect(buf, 44, py, 3, 4, C.D);
    fillRect(buf, 74 - Math.round((py - 42) * 0.25), py, 3, 4, C.D);
  }

  // Cracked broken chip falling at bottom-right.
  fillCircle(buf, 94, 98, 14, C.R);
  fillCircle(buf, 94, 98, 7, C.W);
  drawLineThick(buf, 84, 88, 104, 108, 2, C.K);
  // Dust puffs.
  fillCircle(buf, 36, 104, 6, C.S);
  fillCircle(buf, 46, 108, 4, C.M);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── 11. Original Pixel-Art Dealer Emojis (dealer_peek, dealer_gg) ───────────

function drawDealerHeadAndSuit(buf, { smirk = false, eyesY = 48 } = {}) {
  // Shoulders & vest (y=78..122).
  fillRoundedRect(buf, 24, 80, 80, 42, 16, C.k);
  // White shirt V-neck + crimson bow tie.
  for (let row = 0; row < 28; row++) {
    const halfW = Math.max(2, 18 - Math.floor(row * 0.6));
    fillRect(buf, 64 - halfW, 82 + row, halfW * 2, 1, C.W);
  }
  // Crimson bow tie.
  fillRect(buf, 50, 86, 11, 10, C.R);
  fillRect(buf, 67, 86, 11, 10, C.R);
  fillRect(buf, 60, 88, 8, 6, C.r);

  // Neck + rounded face (x=38..89, y=30..82).
  fillRect(buf, 56, 74, 16, 12, C.f);
  fillRoundedRect(buf, 38, 30, 52, 50, 14, C.F);
  // Subtle chin/cheek shadow.
  fillRect(buf, 42, 72, 44, 6, C.f);

  // Styled dark hair at sides & top.
  fillRoundedRect(buf, 36, 18, 56, 20, 10, C.k);
  fillRect(buf, 36, 30, 8, 24, C.k);
  fillRect(buf, 84, 30, 8, 24, C.k);

  // Classic green translucent dealer visor + gold band.
  fillRoundedRect(buf, 34, 26, 60, 10, 4, C.Y);
  fillRoundedRect(buf, 28, 34, 72, 12, 5, C.G);
  fillRect(buf, 34, 36, 54, 4, C.g);

  // Eyes beneath visor.
  fillRect(buf, 47, eyesY, 8, 8, C.W);
  fillRect(buf, 50, eyesY + 2, 5, 5, C.K);
  fillRect(buf, 73, eyesY, 8, 8, C.W);
  fillRect(buf, 75, eyesY + 2, 5, 5, C.K);

  // Eyebrows / expression.
  fillRect(buf, 46, eyesY - 4, 10, 3, C.k);
  fillRect(buf, 72, eyesY - 4, 10, 3, C.k);

  if (smirk) {
    fillRect(buf, 57, 67, 14, 3, C.K);
    fillRect(buf, 70, 64, 5, 3, C.K);
  }
}

function generateDealerPeek() {
  const buf = createCanvas();
  drawDealerHeadAndSuit(buf, { smirk: false, eyesY: 50 });

  // Raised fanned cards held in front of lower face (y=64..120).
  fillRoundedRect(buf, 26, 68, 42, 54, 5, C.K);
  fillRoundedRect(buf, 29, 71, 36, 48, 3, C.B);
  fillRect(buf, 33, 75, 28, 40, C.n);

  fillRoundedRect(buf, 60, 64, 42, 56, 5, C.K);
  fillRoundedRect(buf, 63, 67, 36, 50, 3, C.B);
  fillRect(buf, 67, 71, 28, 42, C.n);
  // Gold diamond pip on peeking card back.
  fillRect(buf, 77, 86, 8, 10, C.Y);

  // White gloved fingertips gripping cards.
  fillRoundedRect(buf, 20, 86, 12, 18, 4, C.W);
  fillRoundedRect(buf, 96, 84, 12, 18, 4, C.W);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

function generateDealerGG() {
  const buf = createCanvas();
  drawDealerHeadAndSuit(buf, { smirk: true, eyesY: 50 });

  // White-gloved hand tipping the green visor brim on left.
  fillRoundedRect(buf, 16, 30, 18, 16, 5, C.W);
  fillRect(buf, 26, 44, 10, 18, C.k);

  // Crisp gold "GG" badge at bottom-right.
  fillRoundedRect(buf, 78, 86, 44, 32, 6, C.K);
  fillRoundedRect(buf, 81, 89, 38, 26, 4, C.Y);
  drawText(buf, 'GG', 86, 92, 3, 3, C.K, null);

  addOutline(buf, C.K, 3);
  return encodePNG(buf, WIDTH, HEIGHT, PALETTE);
}

// ── Main ────────────────────────────────────────────────────────────────────

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const outputs = [
    ['turn_arrow.gif', generateTurnArrow()],
    ['chip.gif', generateChipGif()],
    ['act_fold.png', generateActFold()],
    ['act_check.png', generateActCheck()],
    ['act_call.png', generateActCall()],
    ['act_bet.png', generateActBet()],
    ['act_raise.png', generateActRaise()],
    ['act_allin.gif', generateActAllIn()],
    ['hourglass.gif', generateHourglass()],
    ['royal_crown.gif', generateRoyalCrown()],
    ['trophy_pot.png', generateTrophyPot()],
    ['btn_dealer.png', renderTableButton('D', C.W, C.S, C.K, C.Y)],
    ['btn_sb.png', renderTableButton('SB', C.B, C.n, C.W, C.W)],
    ['btn_bb.png', renderTableButton('BB', C.Y, C.O, C.K, C.W)],
    ['suit_spade.png', generateSuitIcon('spade', C.K, C.D)],
    ['suit_heart.png', generateSuitIcon('heart', C.R, C.r)],
    ['suit_diamond.png', generateSuitIcon('diamond', C.R, C.r)],
    ['suit_club.png', generateSuitIcon('club', C.K, C.D)],
    ['daily_chest.gif', generateDailyChest()],
    ['broke_pockets.png', generateBrokePockets()],
    ['dealer_peek.png', generateDealerPeek()],
    ['dealer_gg.png', generateDealerGG()],
  ];

  for (const [name, data] of outputs) {
    fs.writeFileSync(path.join(OUT_DIR, name), data);
    console.log(`Generated ${name} (${data.length} bytes)`);
  }
}

main();
