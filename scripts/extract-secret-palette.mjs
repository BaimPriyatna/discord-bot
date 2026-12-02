/**
 * Extract dominant colors from assets/rarity/secret.png
 */
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const imgPath = path.resolve(__dirname, '../assets/rarity/secret.png');

const img = await loadImage(readFileSync(imgPath));
const canvas = createCanvas(img.width, img.height);
const g = canvas.getContext('2d');
g.drawImage(img, 0, 0);

const { data } = g.getImageData(0, 0, img.width, img.height);

// Count every unique fully-opaque-ish color (alpha > 200).
const counts = new Map();
for (let i = 0; i < data.length; i += 4) {
  const [r, g2, b, a] = [data[i], data[i+1], data[i+2], data[i+3]];
  if (a < 200) continue;
  // Quantize to 4-bit per channel so near-identical shades group together.
  const key = `${r >> 4},${g2 >> 4},${b >> 4}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

// Sort by frequency descending, pick top 20.
const sorted = [...counts.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20);

console.log('Top colors from secret.png (quantized to 4-bit):');
for (const [key, count] of sorted) {
  const [r, g2, b] = key.split(',').map(x => (parseInt(x) << 4) | 8);
  const hex = '#' + [r, g2, b].map(v => v.toString(16).padStart(2, '0')).join('');
  console.log(`  ${hex}  (${count} pixels)  r=${r} g=${g2} b=${b}`);
}

console.log(`\nImage size: ${img.width}x${img.height}`);
