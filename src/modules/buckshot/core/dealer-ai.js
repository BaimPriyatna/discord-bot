import { randomInt } from 'crypto';
import { ITEM, getStealableItems } from './items.js';

/**
 * Decide a single action for the Dealer AI ('p2').
 * Never peeks at unrevealed shells.
 */
export function decideDealerStep(state) {
  const items = state.p2Items;
  const oppItems = state.p1Items;

  // Determine known current shell from Magnifying Glass or Burner Phone index match.
  let known = state.dealerKnownShell;
  if (!known && state.dealerKnownFuture && state.dealerKnownFuture.index === state.shellIndex) {
    known = state.dealerKnownFuture.shell;
  }

  // 1. Heal if low HP.
  if (items.includes(ITEM.CIG) && state.p2Hp < state.maxHp && state.p2Hp <= 2) {
    return { type: 'item', itemId: ITEM.CIG };
  }
  if (items.includes(ITEM.MEDS) && state.p2Hp === 1) {
    return { type: 'item', itemId: ITEM.MEDS };
  }

  // 2. Inspect chamber or future shell if unknown.
  if (!known && items.includes(ITEM.GLASS)) {
    return { type: 'item', itemId: ITEM.GLASS };
  }
  if (!state.dealerKnownFuture && items.includes(ITEM.PHONE) && state.shells.length - state.shellIndex >= 2) {
    return { type: 'item', itemId: ITEM.PHONE };
  }

  // 3. If shell is known LIVE -> saw + shoot player.
  if (known === 'live') {
    if (!state.sawActive && items.includes(ITEM.SAW)) {
      return { type: 'item', itemId: ITEM.SAW };
    }
    return { type: 'shoot', target: 'p1' };
  }

  // 4. If shell is known BLANK -> invert if we have inverter, else shoot self for bonus turn.
  if (known === 'blank') {
    if (items.includes(ITEM.INVERTER)) {
      return { type: 'item', itemId: ITEM.INVERTER };
    }
    return { type: 'shoot', target: 'p2' };
  }

  // 5. Shell unknown: consider steal, handcuffs, beer, or count remaining live vs blank.
  const canCuff = !state.handcuffed && state.handcuffCooldown !== 'p1';
  const stealable = getStealableItems(oppItems).filter(id => id !== ITEM.CUFFS || canCuff);
  if (items.includes(ITEM.ADRENALINE) && stealable.length > 0) {
    const priority = [ITEM.GLASS, ITEM.SAW, ITEM.CUFFS, ITEM.CIG, ITEM.INVERTER, ITEM.BEER];
    const pick = priority.find(id => stealable.includes(id)) ?? stealable[0];
    return { type: 'item', itemId: ITEM.ADRENALINE, targetItemId: pick };
  }

  if (canCuff && items.includes(ITEM.CUFFS) && state.p1Hp <= 2) {
    return { type: 'item', itemId: ITEM.CUFFS };
  }

  const remaining = state.shells.slice(state.shellIndex);
  const liveLeft = remaining.filter(s => s === 'live').length;
  const blankLeft = remaining.length - liveLeft;

  if (items.includes(ITEM.BEER) && liveLeft > 0 && blankLeft > 0 && liveLeft === blankLeft) {
    return { type: 'item', itemId: ITEM.BEER };
  }

  if (liveLeft > blankLeft) return { type: 'shoot', target: 'p1' };
  if (blankLeft > liveLeft) return { type: 'shoot', target: 'p2' };
  return { type: 'shoot', target: randomInt(2) === 0 ? 'p1' : 'p2' };
}
