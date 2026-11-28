import { randomInt } from 'crypto';
import { ALL_ITEM_IDS, useItem } from './items.js';

const MAX_ITEMS = 8;

function shuffleCrypto(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const LUCK_SHOT_PERCENT_PER_POINT = 8;

/**
 * Luck acts on whoever a shot is aimed at (self included): a lucky target may dodge a
 * live shell, an unlucky target may take one in place of a blank. The swap keeps the
 * live/blank counts intact and never touches a shell a player has already inspected.
 */
function applyLuckToShot(state, targetKey) {
  const luck = (targetKey === 'p1' ? state.p1Luck : state.p2Luck) ?? 0;
  if (luck === 0) return;
  if (randomInt(100) >= Math.abs(luck) * LUCK_SHOT_PERCENT_PER_POINT) return;

  const current = state.shellIndex;
  const revealed = state.revealedShells ?? [];
  const facing = luck > 0 ? 'live' : 'blank';
  const replacement = luck > 0 ? 'blank' : 'live';
  if (state.shells[current] !== facing || revealed.includes(current)) return;

  const candidates = [];
  for (let i = current + 1; i < state.shells.length; i++) {
    if (state.shells[i] === replacement && !revealed.includes(i)) candidates.push(i);
  }
  if (candidates.length === 0) return;

  const swapIdx = candidates[randomInt(candidates.length)];
  [state.shells[current], state.shells[swapIdx]] = [state.shells[swapIdx], state.shells[current]];
}

export function createSessionState({ p1Id, p2Id = 'dealer', isAi = false, p1Label = 'Player 1', p2Label = 'Dealer', initialRound = 1, p1Luck = 0, p2Luck = 0 }) {
  const state = {
    p1Id,
    p2Id,
    isAi,
    p1Label,
    p2Label,
    p1Luck,
    p2Luck,
    round: 0,
    p1Hp: 2,
    p2Hp: 2,
    maxHp: 2,
    shells: [],
    shellIndex: 0,
    p1Items: [],
    p2Items: [],
    handcuffed: null,
    handcuffCooldown: null,
    sawActive: false,
    currentTurn: 'p1',
    dealerKnownShell: null,
    dealerKnownFuture: null,
    turnItemLogs: [],
    lastTurnLog: null, // { shootLog: string, itemLogs: string[] }
    readyStatus: { p1: false, p2: isAi },
    roundInfo: null,
    done: false,
    winner: null,
  };

  setupRound(state, initialRound, { isReload: false });
  return state;
}

export function setupRound(state, roundNum, { isReload = false } = {}) {
  state.round = roundNum;
  const rolledMaxHp =
    roundNum === 1 ? randomInt(2, 5)
    : roundNum === 2 ? randomInt(3, 5)
    : randomInt(4, 7);
  const maxHp = isReload ? Math.max(state.maxHp, rolledMaxHp) : rolledMaxHp;
  state.maxHp = maxHp;

  if (!isReload) {
    state.p1Hp = maxHp;
    state.p2Hp = maxHp;
  } else {
    state.p1Hp = Math.min(maxHp, state.p1Hp);
    state.p2Hp = Math.min(maxHp, state.p2Hp);
  }

  const prevLive = isReload ? state.shells.filter(s => s === 'live').length : null;
  const prevBlank = isReload ? state.shells.filter(s => s === 'blank').length : null;
  const prevItemCount = isReload && state.lastItemCount !== undefined ? state.lastItemCount : null;

  let liveCount = randomInt(2, 5); // 2..4
  let blankCount = randomInt(2, 5); // 2..4
  if (isReload && prevLive !== null && prevBlank !== null) {
    while (liveCount === prevLive && blankCount === prevBlank) {
      liveCount = randomInt(2, 5);
      blankCount = randomInt(2, 5);
    }
  }

  const rawShells = [
    ...Array(liveCount).fill('live'),
    ...Array(blankCount).fill('blank'),
  ];
  state.shells = shuffleCrypto(rawShells);
  state.shellIndex = 0;
  state.revealedShells = [];

  let itemCount = randomInt(0, 5); // 0..4 per player
  if (isReload && prevItemCount !== null) {
    while (itemCount === prevItemCount) {
      itemCount = randomInt(0, 5);
    }
  }
  state.lastItemCount = itemCount;
  const pendingItemChoices = { p1: null, p2: null };
  const queuedItems = { p1: [], p2: [] };

  const dealToPlayer = (playerKey, itemsArr) => {
    const freeSlots = MAX_ITEMS - itemsArr.length;
    if (freeSlots <= 0 || itemCount === 0) return;

    const dealt = [];
    for (let i = 0; i < itemCount; i++) {
      dealt.push(ALL_ITEM_IDS[randomInt(ALL_ITEM_IDS.length)]);
    }

    if (dealt.length <= freeSlots) {
      queuedItems[playerKey] = dealt;
    } else if (state.isAi && playerKey === 'p2') {
      queuedItems[playerKey] = dealt.slice(0, freeSlots);
    } else {
      pendingItemChoices[playerKey] = dealt;
    }
  };

  dealToPlayer('p1', state.p1Items);
  dealToPlayer('p2', state.p2Items);

  state.handcuffed = null;
  state.handcuffCooldown = null;
  state.sawActive = false;
  state.dealerKnownShell = null;
  state.dealerKnownFuture = null;
  state.currentTurn = randomInt(2) === 0 ? 'p1' : 'p2';
  state.readyStatus = { p1: false, p2: state.isAi };
  state.roundInfo = {
    round: roundNum,
    liveCount,
    blankCount,
    itemCount,
    maxHp,
    isReload,
    pendingItemChoices,
    queuedItems,
  };
}

function _flushQueuedItems(state) {
  const queued = state.roundInfo?.queuedItems;
  if (!queued) return;
  if (queued.p1?.length) state.p1Items.push(...queued.p1);
  if (queued.p2?.length) state.p2Items.push(...queued.p2);
}

export function resolvePendingItems(state, playerKey, selectedIndices = []) {
  if (state.done || !state.roundInfo) return { ok: false, error: 'No round waiting for item selection.' };
  const pending = state.roundInfo.pendingItemChoices?.[playerKey];
  if (!pending || pending.length === 0) {
    return { ok: false, error: 'No pending item selection.' };
  }

  const currentItems = playerKey === 'p1' ? state.p1Items : state.p2Items;
  const freeSlots = Math.max(0, MAX_ITEMS - currentItems.length);
  const expectedCount = Math.min(freeSlots, pending.length);
  const uniqueIdx = [...new Set(selectedIndices.map(Number))].filter(
    i => Number.isInteger(i) && i >= 0 && i < pending.length
  );

  if (uniqueIdx.length !== expectedCount) {
    return { ok: false, error: `Please select exactly ${expectedCount} item(s) to fill your remaining slots.` };
  }

  state.roundInfo.queuedItems ??= { p1: [], p2: [] };
  state.roundInfo.queuedItems[playerKey] = uniqueIdx.map(idx => pending[idx]);

  state.roundInfo.pendingItemChoices[playerKey] = null;
  return markPlayerReady(state, playerKey);
}

export function finishReloadBriefing(state) {
  if (state.done || !state.roundInfo) return { ok: false };
  _flushQueuedItems(state);
  state.roundInfo = null;
  return { ok: true };
}

export function markPlayerReady(state, playerKey) {
  if (state.done || !state.roundInfo) return { ok: false, error: 'No round waiting for ready.' };
  state.readyStatus[playerKey] = true;
  const allReady = state.readyStatus.p1 && state.readyStatus.p2;
  if (allReady) {
    _flushQueuedItems(state);
    state.roundInfo = null;
  }
  return { ok: true, allReady };
}

export function applyItemAction(state, actorKey, itemId, opts = {}) {
  if (state.roundInfo) return { ok: false, error: 'Waiting for players to be ready.' };
  const res = useItem(state, actorKey, itemId, opts);
  if (!res.ok) return res;

  if (!state.done && res.roundEnded) {
    const itemLogs = [...state.turnItemLogs];
    state.turnItemLogs = [];
    state.lastTurnLog = {
      shootLog: 'Last shell ejected — loading next round.',
      itemLogs,
    };
    setupRound(state, state.round, { isReload: true });
    return { ...res, roundStarted: true };
  }

  return { ...res, roundStarted: false };
}

export function shoot(state, actorKey, targetKey) {
  if (state.done) return { ok: false, error: 'Session is already finished.' };
  if (state.roundInfo) return { ok: false, error: 'Waiting for players to be ready.' };
  if (state.currentTurn !== actorKey) return { ok: false, error: 'Not your turn.' };
  if (targetKey !== 'p1' && targetKey !== 'p2') return { ok: false, error: 'Invalid target.' };

  applyLuckToShot(state, targetKey);
  const shell = state.shells[state.shellIndex++];
  const damage = shell === 'live' ? (state.sawActive ? 2 : 1) : 0;
  state.sawActive = false;
  state.dealerKnownShell = null;

  if (shell === 'live') {
    const hpKey = targetKey === 'p1' ? 'p1Hp' : 'p2Hp';
    state[hpKey] = Math.max(0, state[hpKey] - damage);
  }

  const actorLabel = actorKey === 'p1' ? state.p1Label : state.p2Label;
  const targetLabel = targetKey === 'p1' ? state.p1Label : state.p2Label;
  const shootTargetText = actorKey === targetKey ? 'themselves' : targetLabel;
  let shootLog =
    shell === 'live'
      ? `${actorLabel} shot ${shootTargetText} — **LIVE!** (-${damage} HP)`
      : `${actorLabel} shot ${shootTargetText} — **BLANK**`;

  const itemLogs = [...state.turnItemLogs];
  state.turnItemLogs = [];

  const oppKey = actorKey === 'p1' ? 'p2' : 'p1';
  if (state.p1Hp === 0 || state.p2Hp === 0) {
    state.done = true;
    state.winner = state.p1Hp === 0 ? 'p2' : 'p1';
    state.lastTurnLog = { shootLog, itemLogs };
    return { ok: true, shell, damage, targetDead: true, roundStarted: false };
  }

  // Turn transition: blank on self grants bonus turn; otherwise switch unless handcuffed.
  if (targetKey === actorKey && shell === 'blank') {
    shootLog += ' (bonus turn)';
    state.currentTurn = actorKey;
  } else if (state.handcuffed === oppKey) {
    state.handcuffed = null;
    state.handcuffCooldown = oppKey;
    const oppLabel = oppKey === 'p1' ? state.p1Label : state.p2Label;
    shootLog += ` (${oppLabel} handcuffed — turn skipped)`;
    state.currentTurn = actorKey;
  } else {
    state.handcuffCooldown = null;
    state.currentTurn = oppKey;
  }

  state.lastTurnLog = { shootLog, itemLogs };

  let roundStarted = false;
  if (state.shellIndex >= state.shells.length) {
    setupRound(state, state.round, { isReload: true });
    roundStarted = true;
  }

  return { ok: true, shell, damage, targetDead: false, roundStarted };
}
