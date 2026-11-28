# AGENTS.md — Development Rules

## 1. Mission

Build and maintain the Texas Hold'em Discord Bot according to the project's specification.

Primary goals:

- Correct behavior.
- Clean and maintainable code.
- Efficient implementation.
- Minimal complexity.
- Consistent architecture.
- Reliable chip economy and game state.

**Core principle: Simple, correct, efficient.**

Do not make the project more complicated than necessary.

---

## 2. Working Philosophy

Follow a Caveman-style engineering approach:

1. Understand the task.
2. Inspect relevant existing code.
3. Identify the simplest correct solution.
4. Implement only what is needed.
5. Test the affected behavior.
6. Report the result.

Rules:

- Prefer direct solutions over elaborate abstractions.
- Prefer existing utilities over creating new ones.
- Avoid unnecessary dependencies.
- Avoid unnecessary files and folders.
- Avoid premature optimization.
- Avoid speculative features.
- Do not build infrastructure for hypothetical future needs.
- Do not rewrite working code without a clear reason.
- Do not add configuration options unless required.
- Do not introduce design patterns just to make code look sophisticated.

If a simple function solves the problem, use a simple function.

If existing architecture already supports the feature, extend it instead of replacing it.

---

## 3. Specification Priority

The project's Texas Hold'em Bot Specification v1 is the primary source of truth.

Before implementing a feature:

1. Read the relevant specification section.
2. Identify its rules and constraints.
3. Check related existing implementations.
4. Implement according to the specification.

Never silently change:

- Poker rules.
- Betting behavior.
- Chip economy.
- Ledger transaction types.
- Table lifecycle.
- Hand lifecycle.
- Recovery behavior.
- Discord interaction behavior.

If requirements conflict:

- Identify the conflict.
- Explain its impact.
- Propose the smallest correction.
- Do not silently invent a new rule.

Do not implement deferred features unless explicitly requested.

Deferred features include Tournament, leaderboard, statistics, spectator mode, and scheduled tournaments.

---

## 4. Code Quality

### General Rules

- Write readable, straightforward code.
- Use descriptive names.
- Keep functions focused.
- Keep modules responsible for one clear concern.
- Avoid deeply nested conditions.
- Avoid duplicated logic.
- Avoid unnecessary intermediate variables.
- Avoid overly generic utility functions.
- Avoid functions with unrelated responsibilities.
- Prefer early returns when they improve readability.
- Keep control flow easy to follow.

Do not sacrifice readability for fewer lines.

Do not sacrifice simplicity for excessive flexibility.

### Function Design

A function should have one clear purpose.

Prefer:

```js
function canJoinTable(table, player) {
  if (table.status !== "waiting") return false;
  if (table.players.length >= table.maxPlayers) return false;

  return !player.activeTableId;
}
```

Avoid:

- Functions handling unrelated workflows.
- Functions with too many parameters.
- Functions that silently modify unrelated state.
- Large functions containing database, game logic, and Discord presentation together.

Extract a function only when it improves clarity, reuse, or testability.

### Naming

Use consistent naming:

- `camelCase` for variables and functions.
- `PascalCase` for classes.
- `UPPER_SNAKE_CASE` for constants when appropriate.
- Clear names for database fields.
- Consistent terminology from the game specification.

Prefer:

```js
currentBet
turnDeadlineAt
tablePlayerId
rebuyDeadlineAt
```

Avoid vague names:

```js
data
value
temp
thing
processStuff
```

Use short names only when their meaning is obvious in context, such as `i` in a small loop.

---

## 5. Comments and Documentation

**Comments are for information that code cannot clearly express by itself.**

Do not comment every line or explain obvious code.

Good comments explain:

- Non-obvious poker rules.
- Important business constraints.
- Security considerations.
- Transaction boundaries.
- Intentional simplifications.
- Workarounds for external API limitations.

Example:

```js
// Short all-ins do not cumulatively reopen betting in v1.
```

Avoid:

```js
// Set the player balance.
player.balance = balance;

// Check whether the table is waiting.
if (table.status === "waiting") {
```

### Comment Rules

- Use short, natural language.
- Place comments immediately above the relevant code.
- Keep comments accurate when code changes.
- Remove outdated comments.
- Avoid redundant comments.
- Avoid decorative comment banners.
- Avoid excessive section separators.
- Avoid ASCII art.
- Avoid emojis in source comments.
- Avoid artificial comments describing every implementation step.
- Do not use comments as a substitute for good naming.

Do not add comments merely to make code appear documented.

### Documentation

Write documentation only when it helps developers understand:

- Architecture.
- Setup.
- Important decisions.
- Public interfaces.
- Complex game rules.
- Database constraints.
- Recovery behavior.

Keep documentation synchronized with implementation.

---

## 6. Architecture and Separation of Concerns

Follow the project architecture:

```text
core/
modes/
  cash-game/
persistence/
discord/
```

### Core

Contains game logic:

- Deck.
- Evaluator.
- Betting.
- Pot manager.
- Hand manager.
- Player manager.

Core must not depend on Discord.js or database implementation.

### Modes

Contains game mode behavior.

Cash Game handles:

- Table lifecycle.
- Buy-in.
- Rebuy.
- Top-up.
- Cash-out.

Tournament remains deferred.

### Persistence

Handles:

- Database access.
- Transactions.
- Ledger.
- State persistence.
- Recovery.

### Discord

Handles:

- Slash commands.
- Buttons.
- Modals.
- Interactions.
- Embeds.
- Threads.
- Board rendering.

Do not put poker rules directly inside Discord interaction handlers.

Do not put Discord-specific logic inside the core engine.

Avoid unnecessary abstraction between these layers.

---

## 7. Database and Chip Economy

Chip correctness is critical.

### Database

- Use SQLite with WAL mode.
- Enable foreign keys.
- Use transactions for related writes.
- Use `BEGIN IMMEDIATE` for critical write transactions.
- Store Discord snowflake IDs as TEXT.
- Store chips as integers.
- Store timestamps as UTC Unix timestamps.
- Enforce database constraints where possible.

Do not rely exclusively on application-level validation for database invariants.

### Ledger

`chip_transactions` is append-only.

Never:

- Edit old ledger entries.
- Delete ledger entries.
- Update balances without a corresponding ledger entry.
- Process the same transaction twice.

Every balance change must update the account and insert its ledger record in the same transaction.

Balance invariant:

```text
users.balance = SUM(chip_transactions.account_delta)
```

Use idempotency keys for all economic operations.

### Chip Conservation

Never create or destroy chips during a hand.

Validate:

```text
Total contributions
=
Uncalled refunds + Distributed pots
```

And:

```text
Total table stack before settlement
=
Total table stack after settlement
```

Any failed invariant must abort the transaction.

Do not partially settle a hand.

### Transactions

Keep critical operations atomic:

- Starting grant.
- Daily claim.
- Buy-in.
- Rebuy.
- Top-up.
- Cash-out.
- Hand settlement.
- Recovery refund.
- Table dissolution.

Do not split one logical economic operation across multiple independent transactions.

---

## 8. Game Rules

Implement poker rules exactly as specified.

Important constraints:

- No-Limit Texas Hold'em.
- 52-card deck.
- Two private cards per player.
- Five community cards.
- Best five-card hand from seven cards.
- Main Pot and Side Pot.
- Automatic showdown.
- Uncalled bet refund.
- Odd Chip Rule.
- Heads-up action order.
- Big Blind option.
- Minimum raise rules.
- Short all-in behavior.
- Automatic Check/Fold on timeout.

Do not simplify poker rules unless the specification explicitly permits it.

Keep betting calculations independent from Discord button handling.

Test edge cases, especially:

- Multiple All-ins.
- Different stack sizes.
- Side pots.
- Tied hands.
- Uncalled bets.
- Short raises.
- Heads-up.
- Big Blind option.
- Players folding during betting.

---

## 9. Discord Interactions

Keep interaction handlers small.

A handler should generally:

1. Acknowledge the interaction.
2. Parse and validate basic input.
3. Send the event to the correct table queue.
4. Return the result.
5. Update the board when necessary.

Do not put the entire game workflow inside a button callback.

### Modal Validation

Modal input is untrusted.

Always validate again when the modal is submitted.

Recheck:

- Table status.
- Hand phase.
- Player identity.
- Turn ownership.
- Stack.
- Account balance.
- Buy-in limits.
- Rebuy or Top-up eligibility.

Opening a modal does not reserve a valid action.

A modal opened during intermission must be rejected if the next hand has started before submission.

### Private Information

Never expose:

- Another player's hole cards.
- Secret deck order.
- Private account data beyond the intended command output.

View Cards must only return the requesting player's cards.

### Board Rendering

- One continuously edited board per table.
- Show only the latest 4–5 actions.
- Reset recent actions at the beginning of a new hand.
- Use Discord relative timestamps.
- Never edit the board every second for countdowns.
- Render from persisted state.
- Serialize edits per table.

Avoid unnecessary Discord API requests.

---

## 10. Concurrency and Timers

All events belonging to one table must be processed sequentially.

Events include:

- Button interactions.
- Modal submissions.
- Turn timeouts.
- Waiting timeouts.
- Intermission deadlines.
- Rebuy deadlines.

Different tables may run concurrently.

### State Protection

- Use `state_version` to reject stale buttons.
- Validate state inside the table queue.
- Recheck critical conditions inside database transactions.
- Never trust in-memory state as the only source of truth.

### Timers

All deadlines must be persisted as absolute timestamps.

Required fields:

- `waiting_expires_at`
- `intermission_ends_at`
- `turn_deadline_at`
- `rebuy_deadline_at`

Do not rely only on `setTimeout`.

On restart:

- Scan persisted deadlines.
- Execute expired events.
- Restore future timers using remaining time.
- Preserve waiting tables.
- Void interrupted hands.
- Refund stacks exactly once.

---

## 11. Error Handling

Handle expected failures explicitly:

- Invalid input.
- Insufficient balance.
- Wrong turn.
- Stale interaction.
- Full table.
- Closed table.
- Expired deadline.
- Duplicate interaction.
- Database failure.
- Discord API failure.

Rules:

- Do not silently swallow errors.
- Do not expose internal stack traces to players.
- Use short, clear player-facing messages.
- Log technical details on the server.
- Do not retry economic transactions blindly.
- Use idempotency protection for retryable operations.

Avoid excessive try/catch blocks.

Catch errors at meaningful boundaries.

---

## 12. Performance and Efficiency

Optimize where it matters.

Priorities:

1. Correctness.
2. Database consistency.
3. Discord API efficiency.
4. Maintainability.
5. Runtime performance.

Rules:

- Avoid unnecessary database queries.
- Avoid repeated calculations when the result is already available.
- Avoid unnecessary object copying.
- Avoid unnecessary dependencies.
- Avoid excessive polling.
- Avoid unnecessary message edits.
- Avoid repeated parsing of unchanged data.
- Batch related database operations where appropriate.
- Use indexes for frequently queried columns.
- Keep table queues isolated.

Do not introduce caching without a clear need and invalidation strategy.

Do not optimize tiny operations without evidence of a real bottleneck.

---

## 13. Testing

Test behavior, not implementation details.

Required tests include:

- Evaluator correctness.
- Betting rules.
- Side pot calculations.
- Chip conservation.
- Ledger consistency.
- Idempotency.
- Concurrent Join.
- Concurrent Buy-in.
- Stale button rejection.
- Modal submission after state changes.
- Timer recovery.
- Waiting recovery.
- Hand void recovery.
- Refund idempotency.

For bug fixes:

1. Reproduce the bug.
2. Add or update a regression test.
3. Fix the underlying issue.
4. Run relevant tests.

Do not claim tests passed unless they were actually executed.

Do not remove tests simply because they fail after a change.

---

## 14. Dependencies

Before adding a dependency:

1. Check whether an existing dependency already solves the problem.
2. Check package maintenance and compatibility.
3. Check whether the dependency is necessary.
4. Prefer small, reliable dependencies.

Do not add dependencies for trivial utility functions.

Pin and update dependencies deliberately.

Do not change package versions without a reason.

---

## 15. Git and Change Management

- Inspect the working tree before editing.
- Do not overwrite unrelated user changes.
- Keep changes focused.
- Avoid unrelated refactoring.
- Do not modify generated files unless required.
- Do not commit unless explicitly requested.
- Do not discard existing changes.
- Keep the project buildable after meaningful changes.

Before finishing, inspect the diff for:

- Unrelated modifications.
- Duplicate code.
- Unused imports.
- Debug output.
- Temporary files.
- Accidental configuration changes.

---

## 16. Implementation Workflow

For every task, follow this workflow:

### Step 1 — Inspect

Read the relevant specification and existing code.

Do not inspect the entire project if the task only requires one small area.

### Step 2 — Plan

Identify:

- Required behavior.
- Affected modules.
- Database impact.
- Possible edge cases.
- Tests needed.

Keep the plan short.

### Step 3 — Implement

- Make the smallest complete change.
- Reuse existing patterns.
- Keep code simple.
- Avoid unrelated refactoring.
- Do not add speculative functionality.

### Step 4 — Verify

Run the relevant tests and checks.

Inspect the final diff.

Fix regressions caused by the change.

### Step 5 — Report

Provide a concise summary:

- What changed.
- Important implementation decisions.
- Tests executed.
- Remaining issues, if any.

Do not claim completion when important checks remain unverified.

---

## 17. Things to Avoid

Never:

- Overengineer simple features.
- Create unnecessary abstractions.
- Duplicate business logic.
- Mix Discord, poker, and database logic.
- Add comments to obvious code.
- Write decorative or excessive comments.
- Add unnecessary documentation.
- Add speculative features.
- Silently change specifications.
- Ignore failed tests.
- Ignore database consistency.
- Trust modal input.
- Trust stale button state.
- Use `Math.random` for card shuffling.
- Store Discord snowflakes as JavaScript numbers.
- Update account balance without a ledger entry.
- Depend exclusively on in-memory timers.
- Expose private cards.
- Perform chip transactions without idempotency.

---

## 18. Final Rule

**Do the simplest thing that correctly satisfies the specification.**

Write code that another developer can understand quickly.

Keep files focused, functions clear, comments minimal, and dependencies controlled.

Do not make the project complicated to demonstrate engineering skill.

Understand. Implement. Verify. Finish.