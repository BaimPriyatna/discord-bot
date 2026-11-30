# Auction Mini-game — Specification v2.0

**Status:** Implemented through phase 4; operational hardening and `/offer` remain.

---

## 1. Scope

Auction is a guild-local, no-limit bidding mini-game. One to six human players join a lobby; empty seats are filled with engine-controlled bots when the game starts. The winner receives the board's items in their `/stash`.

This version includes `/auction`, `/stash`, the auction engine, persistence, recovery, ledger-backed escrow, a text board, and an optional canvas board image. Trading through `/offer` is out of scope for this version.

## 2. Board and items

- The board is a 10 by 8 grid.
- A board contains 14 to 30 rectangular items. An item footprint has width and height from 1 to 4 cells.
- Before reveal, the public board shows only each item's footprint. Item identity, rarity, value, and image remain hidden.
- Item value is fixed by its definition; an effect never changes that value. Board footprint does not determine an item's price.
- Boards are generated within the configured tier value band. Public expected value uses the tier's `valueCalibration`, since generation filters can bias the raw pool expectation.
- Each eligible footprint must have definitions in at least two rarities, allowing a Final Unveil swap without changing footprint.

## 3. Lifecycle

```
lobby → reveal 1 → bidding 1 → … → reveal 5 → bidding 5 → final unveil → settled
                                   ↘ early settlement
```

- A lobby needs at least one human player. It opens for the configured join window; its creator may start it sooner.
- A player may be in only one open auction, and a channel may contain only one open auction.
- The game has five reveal and bidding rounds. Reveal is cumulative according to the configured reveal fractions.
- Bids are hidden. Public messages must not expose bid amounts, current leader, other players' Luck, unrevealed item details, bot estimates, or the deck of future bot actions.
- At the end, all remaining board items are unveiled and the result lists Final Unveil swaps.

## 4. Bidding

- Bids are non-negative whole chip amounts. Grouping separators such as `1,000` are accepted; decimals such as `1.5` are not.
- The first bid must be at least the tier opening bid. A raise must be at least the current top bid plus the tier minimum increment. It need not be a multiple of that increment.
- A bidder's escrow increases only by the difference between their existing bid and the new bid.
- A bidder must have sufficient free chips for that difference.
- Bids received after a persisted bidding deadline are rejected.
- Bots calculate from public information only. They neither receive nor infer another participant's hidden bid. Their planned bid time inside the bid window is random and persisted, so recovery does not redraw it.

## 5. Early win and Final Unveil

After bidding rounds one to four, the leading bid ends the auction early only when both conditions hold:

```
topBid >= multiplier[round] × max(secondBid, reserve)
topBid >= 0.95 × publicExpectedValue
```

`reserve` is the configured fraction of public expected value. The second condition prevents a cheap first-round purchase when competing bids are still low. The final bidding round always resolves the auction.

If no participant has bid when bidding closes, the auction has no winner and all items are removed from the auction without entering a stash.

Before final settlement, the winning participant's Luck can swap still-hidden items for equal-footprint alternatives. Each Luck point has a small configured chance of a swap; positive and negative outcomes are intentionally similarly limited. Bot Luck is generated when the bot is created. Human Luck is snapshotted from `global_players` when they join the lobby. The public result contains the swap list but never Luck values.

## 6. Bots

- There are eight named bot personalities; a six-seat auction uses the humans plus enough bots to fill seats.
- Bot estimates combine public revealed value, board expectation, shading, and bounded personality reaction.
- Personality reactions are capped as a fraction of the basic estimate, so one personality cannot dominate auction pricing.
- Bot bankroll, Luck, and timed actions are generated once and stored with auction state.

## 7. Chips, stash, and settlement

Auction escrow is ledger-backed holds, not a separate balance column.

- Holding a bid debits the account with `auction_bid_hold` and a unique idempotency key.
- Losing bids and cancellation are refunded with `auction_refund`.
- The winner's held amount becomes payment; it is not separately debited again.
- Settlement inserts `auction_settlements`, refunds every non-winning hold, adds winner items to `stash_items`, and marks the auction settled in one `BEGIN IMMEDIATE` transaction.
- A failed integrity check or unrecoverable state performs a fail-safe cancellation: every hold is refunded exactly once and the auction is marked cancelled.
- All account changes use `applyAccountDeltaInTx`; no balance update may bypass the ledger.

`/stash` has an English UI, lists available items, and sells whole or partial stacks at a 100% sell rate. Reserved items cannot be sold.

## 8. Persistence and recovery

- `auctions` stores lifecycle state, deadline, state version, public-message reference, and serialized engine state.
- `auction_players` stores participants and their snapshotted Luck.
- `auction_settlements` guards settlement idempotency.
- Every meaningful state change commits auction state and its related hold or settlement in one immediate transaction.
- Deadlines are absolute Unix timestamps. In-memory timers are only prompts to process persisted deadlines.
- On startup, the runner validates holds against persisted auction state. It resumes consistent auctions and safely cancels inconsistent ones.
- If the process was down beyond a phase deadline, that phase is closed and the next phase receives its full new configured window. Players are not penalized for downtime.
- Recovery never redraws a generated board, bot decision, bot timing, or Luck result.

## 9. Discord presentation

- One public message is continuously edited for an auction; the message shows current public state and the most recent actions.
- The renderer may attach `board.png`; the text board is the fallback when image rendering is unavailable.
- If a public message was deleted, the notifier posts a replacement and persists its message ID.
- `My Status` and the bid modal communicate a user's private bid state ephemerally.
- Interaction identifiers include auction state validation; runner-side validation remains authoritative.

## 10. Configuration and operations

- `AUCTION_ASSET_DIR` selects the asset root and defaults to `./assets`. Assets are ignored by Git and cached for the process lifetime; restart after asset changes.
- Asset requirements and validation are documented in `AUCTION-ASSETS.md`.
- Use `npm run simulate:auction` to tune value calibration and balancing. After changing pool, weights, or value band, apply each tier's suggested calibration and keep the measured value bias below 3%.
- The process model is one bot process per SQLite database. Table queues and timers are process-local.

## 11. Deferred work

- Guild active-auction limit and command cooldown.
- Creator/admin cancellation controls, cleanup retention, graceful timer shutdown, and permission fallback when Discord rejects image attachments.
- Final production item pool and its recalibration.
- `/offer` trading, including reservation, counteroffers, a 5% fee on chips received, expiry, and atomic exchanges.
- Post-launch tuning from real auction settlement data.
