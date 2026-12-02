# Auction Item Asset Template

Use this as the handoff template for each new auction item. The auction board is a 12 × 10 grid
with a 96 px cell. Empty cells are deliberate and use the board background; do not create art for
them.

## Definition template

```js
{
  id: 'crystal_lance',
  name: 'Crystal Lance',
  image: 'items/images/crystal_lance.png',
  value: 600,
  rarity: 'legendary',
  width: 2,
  height: 1,
  renderMode: 'art',
}
```

`value` is permanent once published. `width` and `height` define the item footprint and its art
aspect ratio. Use `renderMode: 'emoji'` only for a 1 × 1 emoji asset.

## Board-art PNG

| Footprint | Exact canvas size | File location |
|---|---:|---|
| 1 × 1 | 96 × 96 | `items/images/<id>.png` |
| 2 × 1 | 192 × 96 | `items/images/<id>.png` |
| 3 × 1 | 288 × 96 | `items/images/<id>.png` |
| 4 × 1 | 384 × 96 | `items/images/<id>.png` |
| 1 × 2 | 96 × 192 | `items/images/<id>.png` |
| 2 × 2 | 192 × 192 | `items/images/<id>.png` |
| 3 × 2 | 288 × 192 | `items/images/<id>.png` |
| 4 × 2 | 384 × 192 | `items/images/<id>.png` |
| 1 × 3 | 96 × 288 | `items/images/<id>.png` |
| 2 × 3 | 192 × 288 | `items/images/<id>.png` |
| 3 × 3 | 288 × 288 | `items/images/<id>.png` |
| 4 × 3 | 384 × 288 | `items/images/<id>.png` |
| 1 × 4 | 96 × 384 | `items/images/<id>.png` |
| 2 × 4 | 192 × 384 | `items/images/<id>.png` |
| 3 × 4 | 288 × 384 | `items/images/<id>.png` |
| 4 × 4 | 384 × 384 | `items/images/<id>.png` |

Rules:

- PNG. Keep the subject inside roughly 8 px from every edge.
- **Non-secret items (common → mythic):** include the rarity-coloured panel background and
  inner border in the PNG itself — this is the established pipeline and matches existing assets.
  Do not add a rarity badge, text, or index number; the renderer adds those on top.
- **Secret items:** export PNG with a fully transparent background — no panel, no border. The
  engine renders the crystal gradient background and the multi-colour crystal border at runtime,
  so baking either into the PNG would look wrong. Supply only the item artwork on a transparent
  canvas.
- Export at the exact dimensions above. Larger source art is fine, but export a final PNG at the
  target dimensions.
- Every footprint needs at least two rarities in the item pool so Final Unveil swaps remain valid.

## 1 × 1 emoji PNG

Use this only for `renderMode: 'emoji'` items.

```js
{
  id: 'lucky_orb',
  name: 'Lucky Orb',
  image: 'items/emojis/lucky_orb.png',
  value: 90,
  rarity: 'epic',
  width: 1,
  height: 1,
  renderMode: 'emoji',
}
```

- Canvas: exactly **96 × 96 px**.
- File: `items/emojis/<id>.png`.
- PNG with transparent background.
- Make the emoji large and centered, with a small transparent safety margin; do not add text or a
  rarity border.

## Delivery checklist

1. Put files under the configured `AUCTION_ASSET_DIR`.
2. Run `npm run check:auction-assets -- --assets <folder> --strict 1`.
3. Render a sample with `npm run preview:auction -- --assets <folder> --tier gold --seed 3 --rounds 3 --out output/auction.png`.
4. Restart the bot after replacing assets; images are cached for the process lifetime.
