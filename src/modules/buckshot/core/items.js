import { randomInt } from 'crypto';

export const ITEM = {
  GLASS: 'magnifying_glass',
  BEER: 'beer',
  CIG: 'cigarette',
  CUFFS: 'handcuffs',
  SAW: 'hand_saw',
  INVERTER: 'inverter',
  MEDS: 'medicine',
  ADRENALINE: 'adrenaline',
  PHONE: 'phone',
};

export const ITEM_META = {
  [ITEM.GLASS]: {
    id: ITEM.GLASS,
    name: 'Magnifying Glass',
    emojiName: 'item_glass',
    fallback: '🔍',
    description: 'Privately inspect the current shell in the chamber.',
  },
  [ITEM.BEER]: {
    id: ITEM.BEER,
    name: 'Beer',
    emojiName: 'item_beer',
    fallback: '🍺',
    description: 'Eject the current shell without firing.',
  },
  [ITEM.CIG]: {
    id: ITEM.CIG,
    name: 'Cigarettes',
    emojiName: 'item_cig',
    fallback: '🚬',
    description: 'Restore 1 HP (up to round max).',
  },
  [ITEM.CUFFS]: {
    id: ITEM.CUFFS,
    name: 'Handcuffs',
    emojiName: 'item_cuffs',
    fallback: '🔒',
    description: 'Opponent skips their next turn.',
  },
  [ITEM.SAW]: {
    id: ITEM.SAW,
    name: 'Hand Saw',
    emojiName: 'item_saw',
    fallback: '🪚',
    description: 'Next live shot deals 2 damage.',
  },
  [ITEM.INVERTER]: {
    id: ITEM.INVERTER,
    name: 'Inverter',
    emojiName: 'item_inv',
    fallback: '🔄',
    description: 'Flip current shell between LIVE and BLANK.',
  },
  [ITEM.MEDS]: {
    id: ITEM.MEDS,
    name: 'Expired Medicine',
    emojiName: 'item_meds',
    fallback: '💊',
    description: '50/50: heal +2 HP or lose 1 HP.',
  },
  [ITEM.ADRENALINE]: {
    id: ITEM.ADRENALINE,
    name: 'Adrenaline',
    emojiName: 'item_adren',
    fallback: '💉',
    description: 'Steal and immediately use 1 opponent item.',
  },
  [ITEM.PHONE]: {
    id: ITEM.PHONE,
    name: 'Burner Phone',
    emojiName: 'item_phone',
    fallback: '📱',
    description: 'Privately reveal a random future shell.',
  },
};

export const ALL_ITEM_IDS = Object.keys(ITEM_META);

export function getStealableItems(opponentItems = []) {
  return opponentItems.filter(id => id !== ITEM.ADRENALINE);
}

/**
 * Apply an item effect on GameState (mutates state).
 * Returns { ok, error?, privateReveal?, roundEnded?, logText }.
 */
export function useItem(state, actorKey, itemId, { targetItemId = null, coinFlip = null } = {}) {
  if (state.done) return { ok: false, error: 'Session is already finished.' };
  if (state.currentTurn !== actorKey) return { ok: false, error: 'Not your turn.' };

  const actorItems = actorKey === 'p1' ? state.p1Items : state.p2Items;
  const oppKey = actorKey === 'p1' ? 'p2' : 'p1';
  const oppItems = oppKey === 'p1' ? state.p1Items : state.p2Items;

  const idx = actorItems.indexOf(itemId);
  if (idx === -1) return { ok: false, error: 'You do not have that item.' };

  if (itemId === ITEM.ADRENALINE) {
    const stealable = getStealableItems(oppItems);
    if (stealable.length === 0) {
      return { ok: false, error: 'Opponent has no stealable items.' };
    }
    if (!targetItemId || targetItemId === ITEM.ADRENALINE || !oppItems.includes(targetItemId)) {
      return { ok: false, error: 'Invalid target item to steal.' };
    }
    if (targetItemId === ITEM.CUFFS) {
      if (state.handcuffed === oppKey) {
        return { ok: false, error: 'Opponent is already handcuffed.' };
      }
      if (state.handcuffCooldown === oppKey) {
        return { ok: false, error: 'Cannot handcuff the same opponent two turns in a row.' };
      }
    }
    actorItems.splice(idx, 1);
    const targetIdx = oppItems.indexOf(targetItemId);
    oppItems.splice(targetIdx, 1);

    const stolenRes = _applyItemEffect(state, actorKey, oppKey, targetItemId, { coinFlip, stolen: true });
    state.turnItemLogs.push(stolenRes.logText);
    return { ok: true, ...stolenRes };
  }

  if (itemId === ITEM.CUFFS) {
    if (state.handcuffed === oppKey) {
      return { ok: false, error: 'Opponent is already handcuffed.' };
    }
    if (state.handcuffCooldown === oppKey) {
      return { ok: false, error: 'Cannot handcuff the same opponent two turns in a row.' };
    }
  }

  actorItems.splice(idx, 1);
  const res = _applyItemEffect(state, actorKey, oppKey, itemId, { coinFlip, stolen: false });
  state.turnItemLogs.push(res.logText);
  return { ok: true, ...res };
}

function _applyItemEffect(state, actorKey, oppKey, itemId, { coinFlip = null, stolen = false } = {}) {
  const actorTag = actorKey === 'p1' ? state.p1Label : state.p2Label;
  const prefix = stolen ? `${actorTag} stole & used` : `${actorTag} used`;
  const meta = ITEM_META[itemId];
  const hpKey = actorKey === 'p1' ? 'p1Hp' : 'p2Hp';

  switch (itemId) {
    case ITEM.GLASS: {
      const shell = state.shells[state.shellIndex];
      (state.revealedShells ??= []).push(state.shellIndex);
      if (actorKey === 'p2' && state.isAi) state.dealerKnownShell = shell;
      return {
        privateReveal: { kind: 'glass', shell },
        logText: `${prefix} ${meta.name} — inspected current shell`,
      };
    }

    case ITEM.PHONE: {
      const remaining = state.shells.length - state.shellIndex;
      const offset = remaining <= 1 ? 1 : randomInt(1, remaining + 1);
      const targetIdx = state.shellIndex + offset - 1;
      const shell = state.shells[targetIdx];
      (state.revealedShells ??= []).push(targetIdx);
      if (actorKey === 'p2' && state.isAi) {
        state.dealerKnownFuture = { index: targetIdx, shell };
      }
      return {
        privateReveal: { kind: 'phone', position: offset, shell },
        logText: `${prefix} ${meta.name} — checked a future shell`,
      };
    }

    case ITEM.BEER: {
      const ejected = state.shells[state.shellIndex];
      state.shellIndex += 1;
      state.dealerKnownShell = null;
      const roundEnded = state.shellIndex >= state.shells.length;
      return {
        roundEnded,
        ejectedShell: ejected,
        logText: `${prefix} ${meta.name} — ejected **${ejected.toUpperCase()}**`,
      };
    }

    case ITEM.CIG: {
      const before = state[hpKey];
      state[hpKey] = Math.min(state.maxHp, before + 1);
      const gained = state[hpKey] - before;
      return {
        animPose: 'cig',
        logText: `${prefix} ${meta.name} — +${gained} HP`,
      };
    }

    case ITEM.CUFFS: {
      if (state.handcuffed === oppKey) {
        return { logText: `${prefix} ${meta.name} — opponent already handcuffed` };
      }
      state.handcuffed = oppKey;
      return { logText: `${prefix} ${meta.name} — opponent skips next turn` };
    }

    case ITEM.SAW: {
      state.sawActive = true;
      return { logText: `${prefix} ${meta.name} — next live shot deals 2 damage` };
    }

    case ITEM.INVERTER: {
      const cur = state.shells[state.shellIndex];
      const flipped = cur === 'live' ? 'blank' : 'live';
      state.shells[state.shellIndex] = flipped;
      if (state.dealerKnownShell) state.dealerKnownShell = flipped;
      return { logText: `${prefix} ${meta.name} — inverted current shell` };
    }

    case ITEM.MEDS: {
      const heal = coinFlip !== null ? Boolean(coinFlip) : randomInt(2) === 0;
      if (heal) {
        const before = state[hpKey];
        state[hpKey] = Math.min(state.maxHp, before + 2);
        return { logText: `${prefix} ${meta.name} — healed +${state[hpKey] - before} HP` };
      }
      state[hpKey] = Math.max(0, state[hpKey] - 1);
      const targetDead = state[hpKey] === 0;
      if (targetDead) {
        state.done = true;
        state.winner = oppKey;
      }
      return {
        animPose: 'meds_fail',
        targetDead,
        logText: `${prefix} ${meta.name} — poisoned! -1 HP`,
      };
    }

    default:
      return { logText: `${prefix} ${meta?.name ?? itemId}` };
  }
}
