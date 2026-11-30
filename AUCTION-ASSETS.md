# Auction Board Assets

The auction board is rendered to a PNG (`board.png`) by `src/modules/auction/renderer/`.
Assets are plain PNG files read from the **asset directory**:

- default: `./assets` (git-ignored)
- override: environment variable `AUCTION_ASSET_DIR`

Missing or unreadable files never break the bot: the renderer draws a placeholder for each gap, so
art can be added gradually. Assets are loaded once per process; **restart the bot after changing files**.

## Files

| Path | Size | Notes |
|---|---|---|
| `auction/board-background.png` | at least 1280 × 1024 | Scaled to cover the board. Only visible in the 3 px gaps between tiles, so keep it calm. |
| `auction/unknown.png` | 128 × 128 | Tile for hidden items. Repeated once **per cell**, so a 3 × 2 item shows six tiles; it must tile cleanly. |
| `rarity/<rarity>.png` | up to 128 px, square-ish | One badge per rarity: `common`, `uncommon`, `rare`, `epic`, `legendary`, `mythic`. Drawn at 44 px, bottom-right of the tile. |
| `<item.image>` | see below | One per item definition. The path comes from the definition's `image` field. |

### Item art

- Path: whatever the item definition's `image` says. With the placeholder pool it is
  `items/images/<id>.png`, e.g. `items/images/epic_2x2_a.png`. When the authored item table
  replaces the placeholder pool, filenames follow its `image` values.
- Aspect ratio **must match the footprint** (width : height). A 3 × 2 item is 3:2 (for example
  384 × 256), a 2 × 3 item is 2:3. The art is fitted inside the tile (aspect kept, 8 px padding), so a
  wrong ratio leaves empty margins.
- Use a **transparent background**. The tile behind the art is tinted with the item's rarity colour.
- Do **not** bake the rarity badge or any text into the art; the badge is a separate file.
- Item art must not rely on the rarity colours (they are fixed in code, see `RARITY_COLORS`).
- Footprints are rectangles with sides 1 to 4 (16 sizes: 1×1 … 4×4), landscape and portrait both
  valid. Every size needs several items across at least two rarities (Luck swaps items within a
  footprint).
- Emoji items (`renderMode: "emoji"`) are always 1 × 1 and exactly 128 × 128 with a transparent
  background. Their `image` points into `items/emojis/`.

## Checking and previewing

```bash
# list missing files and wrong sizes/ratios (add --strict 1 to exit non-zero when anything is missing)
npm run check:auction-assets -- --assets /path/to/assets

# render a sample board with your assets (view the PNG afterwards)
npm run preview:auction -- --assets /path/to/assets --tier gold --seed 3 --rounds 3 --out output/preview.png
npm run preview:auction -- --assets /path/to/assets --tier gold --seed 3 --final 1 --out output/final.png
```

`--rounds N` reveals as if N rounds had started (0 = everything hidden); `--final 1` runs to the end,
including the Final Unveil, where items swapped by Luck get a gold border.

## What is drawn where

- Hidden item: `unknown.png` per cell, dark border, a small index tag (top-left) matching the legend
  in the embed.
- Revealed item: rarity-tinted panel, item art, rarity badge, rarity-coloured border, index tag.
- The index tag uses a built-in pixel font, so no system fonts are required on the server.
