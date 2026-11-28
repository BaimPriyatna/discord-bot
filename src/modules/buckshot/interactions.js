import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { nowUnix } from '../../shared/database.js';
import { getEmoji } from '../../shared/emojis.js';
import { formatNumber } from '../poker/modes/cash-game/buy-in.js';
import { ITEM, getStealableItems } from './core/items.js';
import { decideDealerStep } from './core/dealer-ai.js';
import {
  enqueueSessionTask,
  getSession,
  setSessionDiscordIds,
  createAiSession,
  createPvpChallenge,
  acceptPvpChallenge,
  cancelPvpChallenge,
  markReadyInDb,
  resolvePendingItemsInDb,
  applyItemInDb,
  shootInDb,
  forfeitSessionInDb,
} from './persistence/sessions.js';
import {
  buildChallengePayload,
  buildRoundInfoPayload,
  buildOverflowItemSelectPayload,
  buildBoardPayload,
  buildItemSelectPayload,
  buildAdrenalineSelectPayload,
  buildPrivateRevealText,
  buildBeerPublicText,
} from './messages.js';

const activeTimers = new Map();
const BLANK_ANIM_MS = 1100;  // Dedicated blank click GIF (no blast frames)
const LIVE_ANIM_MS = 1700;   // Dedicated live blast + recoil GIF
const DEATH_ANIM_MS = 1350;  // Death collapse GIF + buffer
const REVIVE_ANIM_MS = 1200; // Revive GIF + buffer
const ITEM_ANIM_MS = 1200;   // Cigarettes / failed medicine animation GIF
const AI_STEP_DELAY_MS = 750;
const THREAD_DELETE_DELAY_MS = 3 * 60 * 1000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function clearSessionTimer(sessionId) {
  const existing = activeTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(sessionId);
  }
}

const scheduledThreadDeletes = new Map();
const pendingBeerNotices = new Map(); // sessionId -> { msg, timer, expiresAt }
const pendingEphemeralReplies = new Map(); // sessionId -> Map<discordUserId, Interaction[]>
const BEER_NOTICE_MS = 10_000;
const BEER_SHORTEN_MS = 2_000;

function trackEphemeralReply(sessionId, discordUserId, interaction) {
  let byUser = pendingEphemeralReplies.get(sessionId);
  if (!byUser) {
    byUser = new Map();
    pendingEphemeralReplies.set(sessionId, byUser);
  }
  const list = byUser.get(discordUserId) ?? [];
  list.push(interaction);
  byUser.set(discordUserId, list);
}

async function clearEphemeralReplies(sessionId, discordUserId = null) {
  const byUser = pendingEphemeralReplies.get(sessionId);
  if (!byUser) return;
  const targets = discordUserId
    ? [byUser.get(discordUserId) ?? []]
    : [...byUser.values()];
  if (discordUserId) {
    byUser.delete(discordUserId);
    if (byUser.size === 0) pendingEphemeralReplies.delete(sessionId);
  } else {
    pendingEphemeralReplies.delete(sessionId);
  }
  await Promise.all(
    targets.flat().map(ix => ix.deleteReply().catch(() => {}))
  );
}

function shortenBeerNotice(sessionId) {
  const entry = pendingBeerNotices.get(sessionId);
  if (!entry) return;
  const remaining = entry.expiresAt - Date.now();
  if (remaining <= BEER_SHORTEN_MS) return;

  clearTimeout(entry.timer);
  entry.expiresAt = Date.now() + BEER_SHORTEN_MS;
  entry.timer = setTimeout(() => {
    pendingBeerNotices.delete(sessionId);
    entry.msg.delete().catch(() => {});
  }, BEER_SHORTEN_MS);
  entry.timer.unref();
}

async function sendBeerPublicNotice(client, session, actorKey, ejectedShell, stolen = false) {
  if (!session.thread_id || !ejectedShell) return;
  const thread = await client.channels.fetch(session.thread_id).catch(() => null);
  if (!thread?.isTextBased()) return;

  const existing = pendingBeerNotices.get(session.id);
  if (existing) {
    clearTimeout(existing.timer);
    pendingBeerNotices.delete(session.id);
    existing.msg.delete().catch(() => {});
  }

  const msg = await thread.send(buildBeerPublicText(session, actorKey, ejectedShell, stolen)).catch(() => null);
  if (!msg) return;

  const expiresAt = Date.now() + BEER_NOTICE_MS;
  const timer = setTimeout(() => {
    pendingBeerNotices.delete(session.id);
    msg.delete().catch(() => {});
  }, BEER_NOTICE_MS);
  timer.unref();
  pendingBeerNotices.set(session.id, { msg, timer, expiresAt });
}

function clearThreadDelete(channelId) {
  const existing = scheduledThreadDeletes.get(channelId);
  if (existing) {
    clearTimeout(existing);
    scheduledThreadDeletes.delete(channelId);
  }
}

function scheduleThreadDelete(channel) {
  if (scheduledThreadDeletes.has(channel.id)) return;

  const timer = setTimeout(() => {
    scheduledThreadDeletes.delete(channel.id);
    channel.delete('Buckshot session finished').catch(() => {});
  }, THREAD_DELETE_DELAY_MS);
  timer.unref();
  scheduledThreadDeletes.set(channel.id, timer);
}

export function scheduleSessionTimer(client, db, sessionId) {
  clearSessionTimer(sessionId);
  const session = getSession(db, sessionId);
  if (!session) return;

  const now = nowUnix();
  if (session.status === 'waiting' && session.expires_at) {
    const delayMs = Math.max(0, (session.expires_at - now) * 1000);
    const timer = setTimeout(() => {
      activeTimers.delete(sessionId);
      enqueueSessionTask(sessionId, async () => {
        const res = cancelPvpChallenge(db, { sessionId, isTimeout: true, now: nowUnix() });
        if (!res.ok) return;
        const ch = await client.channels.fetch(res.session.channel_id).catch(() => null);
        if (ch?.isTextBased() && res.session.challenge_msg_id) {
          const msg = await ch.messages.fetch(res.session.challenge_msg_id).catch(() => null);
          if (msg) await msg.edit({ content: 'Buckshot challenge expired — bet refunded.', components: [] }).catch(() => {});
          if (ch.isThread()) scheduleThreadDelete(ch);
        }
      }).catch(() => {});
    }, delayMs);
    timer.unref();
    activeTimers.set(sessionId, timer);
    return;
  }

  if (session.status === 'active' && !session.state.roundInfo && session.turn_deadline_at) {
    const expectedSv = session.state_version;
    const actorKey = session.state.currentTurn;
    const delayMs = Math.max(0, (session.turn_deadline_at - now) * 1000);
    const timer = setTimeout(() => {
      activeTimers.delete(sessionId);
      enqueueSessionTask(sessionId, async () => {
        const current = getSession(db, sessionId);
        if (!current || current.status !== 'active' || current.state_version !== expectedSv) return;
        const res = shootInDb(db, {
          sessionId,
          actorKey,
          targetKey: actorKey,
          stateVersion: expectedSv,
          isTimeout: true,
          now: nowUnix(),
        });
        if (!res.ok) return;
        if (res.cancelledForInactivity) {
          await clearEphemeralReplies(sessionId);
          await renderMainBoard(client, db, res.session);
          return;
        }
        await playShotAnimationAndContinue(client, db, sessionId, actorKey, actorKey, res);
      }).catch(() => {});
    }, delayMs);
    timer.unref();
    activeTimers.set(sessionId, timer);
  }
}

async function renderMainBoard(client, db, session, poseOpts = {}) {
  if (!session.thread_id) return;
  const thread = await client.channels.fetch(session.thread_id).catch(() => null);
  if (!thread || !thread.isTextBased()) return;

  const payload = buildBoardPayload(session, poseOpts);
  if (session.board_msg_id) {
    const msg = await thread.messages.fetch(session.board_msg_id).catch(() => null);
    if (msg) {
      await msg.edit(payload).catch(() => {});
    }
  } else {
    const msg = await thread.send(payload);
    setSessionDiscordIds(db, session.id, { boardMsgId: msg.id });
  }

  if (session.status !== 'active' && thread.isThread()) {
    scheduleThreadDelete(thread);
  }
}

async function sendNextRoundInfo(client, db, session) {
  if (!session.thread_id) return;
  const thread = await client.channels.fetch(session.thread_id).catch(() => null);
  if (!thread || !thread.isTextBased()) return;
  const msg = await thread.send(buildRoundInfoPayload(session));
  setSessionDiscordIds(db, session.id, { roundInfoMsgId: msg.id });
}

async function playItemAnimation(client, db, session, actorKey, animPose, { targetDead = false } = {}) {
  if (!animPose) return;
  clearSessionTimer(session.id);
  const poseOpts = actorKey === 'p1'
    ? { p1Pose: animPose, p2Pose: 'idle', lockButtons: true, holdTurnLabel: '**Using item...**' }
    : { p1Pose: 'idle', p2Pose: animPose, lockButtons: true, holdTurnLabel: '**Using item...**' };
  await renderMainBoard(client, db, session, poseOpts);
  await delay(ITEM_ANIM_MS);

  if (targetDead) {
    const deathOpts = actorKey === 'p1'
      ? { p1Pose: 'death', p2Pose: 'idle', lockButtons: true, holdTurnLabel: null }
      : { p1Pose: 'idle', p2Pose: 'death', lockButtons: true, holdTurnLabel: null };
    await renderMainBoard(client, db, session, deathOpts);
    await delay(DEATH_ANIM_MS);
    await renderMainBoard(client, db, session, { ...deathOpts, lockButtons: false });
  }
}

async function playShotAnimationAndContinue(client, db, sessionId, actorKey, targetKey, shotRes) {
  clearSessionTimer(sessionId);
  const { session, shell, targetDead, roundStarted, preP1Hp, preP2Hp } = shotRes;
  if (session.state.currentTurn !== actorKey || roundStarted || session.status !== 'active') {
    await clearEphemeralReplies(sessionId);
  }
  const pose = `${actorKey === targetKey ? 'shoot_self' : 'shoot_enemy'}_${shell}`;
  const actorLabel = actorKey === 'p1' ? session.state.p1Label : session.state.p2Label;
  const targetText = actorKey === targetKey ? 'themselves' : (targetKey === 'p1' ? session.state.p1Label : session.state.p2Label);
  const pendingShot = {
    actorLabel,
    targetText,
    p1Hp: preP1Hp ?? session.state.p1Hp,
    p2Hp: preP2Hp ?? session.state.p2Hp,
  };

  const poseOpts = actorKey === 'p1'
    ? { p1Pose: pose, p2Pose: 'idle', lockButtons: true, pendingShot }
    : { p1Pose: 'idle', p2Pose: pose, lockButtons: true, pendingShot };

  // Play shot animation with result hidden until animation finishes.
  await renderMainBoard(client, db, session, poseOpts);
  await delay(shell === 'blank' ? BLANK_ANIM_MS : LIVE_ANIM_MS);

  // Reveal result at the exact moment animation finishes (idle for blank, death/revive for live).
  if (shell === 'live') {
    const holdTurnLabel = targetDead ? null : '**Recovering...**';
    const hitPose = targetKey === 'p1'
      ? { p1Pose: 'death', p2Pose: 'idle', lockButtons: true, holdTurnLabel }
      : { p1Pose: 'idle', p2Pose: 'death', lockButtons: true, holdTurnLabel };
    await renderMainBoard(client, db, session, hitPose);
    await delay(DEATH_ANIM_MS);

    if (targetDead) {
      // Keep defeated player in collapsed death pose on the final board.
      await renderMainBoard(client, db, session, { ...hitPose, lockButtons: false, holdTurnLabel: null });
      return;
    }

    // Survived live hit: play revive animation before switching turn to idle.
    const revivePose = targetKey === 'p1'
      ? { p1Pose: 'revive', p2Pose: 'idle', lockButtons: true, holdTurnLabel: '**Recovering...**' }
      : { p1Pose: 'idle', p2Pose: 'revive', lockButtons: true, holdTurnLabel: '**Recovering...**' };
    await renderMainBoard(client, db, session, revivePose);
    await delay(REVIVE_ANIM_MS);
  }

  await renderMainBoard(client, db, session, { p1Pose: 'idle', p2Pose: 'idle', lockButtons: false });

  if (roundStarted && session.status === 'active') {
    await sendNextRoundInfo(client, db, session);
    return;
  }

  if (session.status === 'active') {
    if (session.state.isAi && session.state.currentTurn === 'p2') {
      await runAiTurnLoop(client, db, sessionId);
    } else {
      scheduleSessionTimer(client, db, sessionId);
    }
  }
}

async function runAiTurnLoop(client, db, sessionId) {
  while (true) {
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active' || session.state.roundInfo || session.state.currentTurn !== 'p2') {
      break;
    }

    await delay(AI_STEP_DELAY_MS);
    const step = decideDealerStep(session.state);

    if (step.type === 'item') {
      const res = applyItemInDb(db, {
        sessionId,
        actorKey: 'p2',
        itemId: step.itemId,
        targetItemId: step.targetItemId ?? null,
        stateVersion: session.state_version,
        now: nowUnix(),
      });
      if (!res.ok) break;
      shortenBeerNotice(sessionId);
      if (res.ejectedShell) {
        await sendBeerPublicNotice(client, res.session, 'p2', res.ejectedShell, step.itemId === ITEM.ADRENALINE);
      }
      if (res.animPose) {
        await playItemAnimation(client, db, res.session, 'p2', res.animPose, { targetDead: res.targetDead });
        if (res.targetDead) break;
      }
      await renderMainBoard(client, db, res.session, { lockButtons: true });
      if (res.roundStarted && res.session.status === 'active') {
        await sendNextRoundInfo(client, db, res.session);
        break;
      }
      if (res.session.status !== 'active') break;
      continue;
    }

    const res = shootInDb(db, {
      sessionId,
      actorKey: 'p2',
      targetKey: step.target,
      stateVersion: session.state_version,
      now: nowUnix(),
    });
    if (!res.ok) break;
    shortenBeerNotice(sessionId);
    await playShotAnimationAndContinue(client, db, sessionId, 'p2', step.target, res);
    break;
  }
}

export async function handleComponentInteraction(interaction, client, db) {
  const customId = interaction.customId ?? '';
  if (!customId.startsWith('buckshot:')) return false;

  const parts = customId.split(':');
  const kind = parts[1];
  const discordUserId = interaction.user.id;
  const guildId = interaction.guildId;

  if (kind === 'accept') {
    const sessionId = parts[2];
    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const res = acceptPvpChallenge(db, { guildId, sessionId, discordUserId, now: nowUnix() });
      if (!res.ok) {
        const broke = getEmoji('broke_pockets');
        const chip = getEmoji('chip', 'chips');
        const msg = res.reason === 'insufficient_balance'
          ? `${broke ? `${broke} ` : ''}Not enough balance. Your balance: **${formatNumber(res.balance)}** ${chip}.`
          : res.error;
        await interaction.followUp({ content: msg, ephemeral: true });
        return;
      }

      clearSessionTimer(sessionId);
      await clearEphemeralReplies(sessionId);
      const chip = getEmoji('chip', 'chips');
      const liveIcon = getEmoji('shell_live');
      let thread;
      if (res.session.thread_id) {
        // Rematch inside existing thread: delete the challenge message so messages don't pile up.
        await interaction.message.delete().catch(() => {});
        thread = await client.channels.fetch(res.session.thread_id).catch(() => null);
      } else {
        const challengeMsg = await interaction.editReply({
          content: `${liveIcon ? `${liveIcon} ` : ''}**Buckshot Roulette** — <@${res.session.p1_discord_id}> vs <@${res.session.p2_discord_id}> (Pot: **${formatNumber(res.session.bet * 2)}** ${chip})`,
          components: [],
        });
        thread = await challengeMsg.startThread({
          name: `Buckshot — 1v1`,
          autoArchiveDuration: 60,
        });
      }

      if (thread?.isTextBased()) {
        const roundMsg = await thread.send(buildRoundInfoPayload(res.session));
        setSessionDiscordIds(db, sessionId, { threadId: thread.id, roundInfoMsgId: roundMsg.id });
      }
    });
    return true;
  }

  if (kind === 'cancel') {
    const sessionId = parts[2];
    await enqueueSessionTask(sessionId, async () => {
      const res = cancelPvpChallenge(db, { sessionId, discordUserId, now: nowUnix() });
      if (!res.ok) {
        await interaction.reply({ content: res.error, ephemeral: true });
        return;
      }
      clearSessionTimer(sessionId);
      await clearEphemeralReplies(sessionId);
      await interaction.update({ content: 'Buckshot challenge cancelled — bet refunded.', components: [] });
    });
    return true;
  }

  if (kind === 'ready') {
    const sessionId = parts[2];
    const sv = Number(parts[3]);
    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const res = markReadyInDb(db, { sessionId, discordUserId, stateVersion: sv, now: nowUnix() });
      if (res.needsItemChoice) {
        const cur = getSession(db, sessionId);
        const pKey = discordUserId === cur.p1_discord_id ? 'p1' : 'p2';
        await interaction.followUp(buildOverflowItemSelectPayload(cur, pKey));
        return;
      }
      if (!res.ok) {
        await interaction.followUp({ content: res.error, ephemeral: true });
        return;
      }

      if (!res.allReady) {
        await interaction.editReply(buildRoundInfoPayload(res.session));
        return;
      }

      // Delete Round Info message once both parties are ready, then show/update main board.
      if (res.session.round_info_msg_id && res.session.thread_id) {
        const thread = await client.channels.fetch(res.session.thread_id).catch(() => null);
        if (thread?.isTextBased()) {
          const rMsg = await thread.messages.fetch(res.session.round_info_msg_id).catch(() => null);
          if (rMsg) await rMsg.delete().catch(() => {});
        }
        setSessionDiscordIds(db, sessionId, { roundInfoMsgId: null });
      }

      await clearEphemeralReplies(sessionId);
      await renderMainBoard(client, db, res.session);
      if (res.session.state.isAi && res.session.state.currentTurn === 'p2') {
        await runAiTurnLoop(client, db, sessionId);
      } else {
        scheduleSessionTimer(client, db, sessionId);
      }
    });
    return true;
  }

  if (kind === 'keepitems') {
    const sessionId = parts[2];
    const sv = Number(parts[3]);
    const selectedIndices = interaction.values ?? [];
    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const res = resolvePendingItemsInDb(db, {
        sessionId,
        discordUserId,
        selectedIndices,
        stateVersion: sv,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }

      await interaction.editReply({ content: 'Items updated and marked Ready!', components: [] });
      trackEphemeralReply(sessionId, discordUserId, interaction);

      if (!res.allReady) {
        if (res.session.round_info_msg_id && res.session.thread_id) {
          const thread = await client.channels.fetch(res.session.thread_id).catch(() => null);
          if (thread?.isTextBased()) {
            const rMsg = await thread.messages.fetch(res.session.round_info_msg_id).catch(() => null);
            if (rMsg) await rMsg.edit(buildRoundInfoPayload(res.session)).catch(() => {});
          }
        }
        return;
      }

      if (res.session.round_info_msg_id && res.session.thread_id) {
        const thread = await client.channels.fetch(res.session.thread_id).catch(() => null);
        if (thread?.isTextBased()) {
          const rMsg = await thread.messages.fetch(res.session.round_info_msg_id).catch(() => null);
          if (rMsg) await rMsg.delete().catch(() => {});
        }
        setSessionDiscordIds(db, sessionId, { roundInfoMsgId: null });
      }

      await clearEphemeralReplies(sessionId);
      await renderMainBoard(client, db, res.session);
      if (res.session.state.isAi && res.session.state.currentTurn === 'p2') {
        await runAiTurnLoop(client, db, sessionId);
      } else {
        scheduleSessionTimer(client, db, sessionId);
      }
    });
    return true;
  }

  if (kind === 'shoot') {
    const targetSide = parts[2];
    const sessionId = parts[3];
    const sv = Number(parts[4]);

    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const session = getSession(db, sessionId);
      if (!session || session.status !== 'active' || session.state_version !== sv) {
        await interaction.followUp({ content: 'This action is no longer valid.', ephemeral: true });
        return;
      }

      const actorKey = discordUserId === session.p1_discord_id ? 'p1'
        : discordUserId === session.p2_discord_id ? 'p2'
        : null;
      if (!actorKey || actorKey !== session.state.currentTurn) {
        await interaction.followUp({ content: "It's not your turn.", ephemeral: true });
        return;
      }

      const targetKey = targetSide === 'self' ? actorKey : (actorKey === 'p1' ? 'p2' : 'p1');
      const res = shootInDb(db, { sessionId, actorKey, targetKey, stateVersion: sv, now: nowUnix() });
      if (!res.ok) {
        await interaction.followUp({ content: res.error, ephemeral: true });
        return;
      }

      shortenBeerNotice(sessionId);
      await playShotAnimationAndContinue(client, db, sessionId, actorKey, targetKey, res);
    });
    return true;
  }

  if (kind === 'useitem') {
    const sessionId = parts[2];
    const sv = Number(parts[3]);
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active' || session.state_version !== sv) {
      await interaction.reply({ content: 'This action is no longer valid.', ephemeral: true });
      return true;
    }

    const actorKey = discordUserId === session.p1_discord_id ? 'p1'
      : discordUserId === session.p2_discord_id ? 'p2'
      : null;
    if (!actorKey || actorKey !== session.state.currentTurn) {
      await interaction.reply({ content: "It's not your turn.", ephemeral: true });
      return true;
    }

    const items = actorKey === 'p1' ? session.state.p1Items : session.state.p2Items;
    if (items.length === 0) {
      await interaction.reply({ content: 'Your item inventory is empty.', ephemeral: true });
      return true;
    }

    await interaction.reply(buildItemSelectPayload(session, actorKey));
    trackEphemeralReply(sessionId, discordUserId, interaction);
    return true;
  }

  if (kind === 'pickitem') {
    const sessionId = parts[2];
    const sv = Number(parts[3]);
    const itemId = interaction.values?.[0];

    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const session = getSession(db, sessionId);
      if (!session || session.status !== 'active' || session.state_version !== sv) {
        await interaction.editReply({ content: 'This action is no longer valid.', components: [] });
        return;
      }

      const actorKey = discordUserId === session.p1_discord_id ? 'p1'
        : discordUserId === session.p2_discord_id ? 'p2'
        : null;
      if (!actorKey || actorKey !== session.state.currentTurn) {
        await interaction.editReply({ content: "It's not your turn.", components: [] });
        return;
      }

      if (itemId === ITEM.ADRENALINE) {
        const oppItems = actorKey === 'p1' ? session.state.p2Items : session.state.p1Items;
        if (getStealableItems(oppItems).length === 0) {
          await interaction.editReply({ content: 'Opponent has no stealable items.', components: [] });
          return;
        }
        await interaction.editReply(buildAdrenalineSelectPayload(session, actorKey));
        return;
      }

      const res = applyItemInDb(db, { sessionId, actorKey, itemId, stateVersion: sv, now: nowUnix() });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }

      shortenBeerNotice(sessionId);
      if (res.ejectedShell) {
        await interaction.deleteReply().catch(() => {});
        await sendBeerPublicNotice(client, res.session, actorKey, res.ejectedShell, false);
      } else {
        await interaction.editReply({ content: buildPrivateRevealText(res.privateReveal, res.logText), components: [] });
        trackEphemeralReply(sessionId, discordUserId, interaction);
      }
      if (res.roundStarted || res.session.status !== 'active') {
        await clearEphemeralReplies(sessionId);
      }
      if (res.animPose) {
        await playItemAnimation(client, db, res.session, actorKey, res.animPose, { targetDead: res.targetDead });
      }
      if (!res.targetDead) {
        await renderMainBoard(client, db, res.session);
      }
      if (res.roundStarted && res.session.status === 'active') {
        await sendNextRoundInfo(client, db, res.session);
      } else if (res.session.status === 'active') {
        scheduleSessionTimer(client, db, sessionId);
      }
    });
    return true;
  }

  if (kind === 'stealitem') {
    const sessionId = parts[2];
    const sv = Number(parts[3]);
    const targetItemId = interaction.values?.[0];

    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const session = getSession(db, sessionId);
      if (!session || session.status !== 'active' || session.state_version !== sv) {
        await interaction.editReply({ content: 'This action is no longer valid.', components: [] });
        return;
      }

      const actorKey = discordUserId === session.p1_discord_id ? 'p1'
        : discordUserId === session.p2_discord_id ? 'p2'
        : null;
      if (!actorKey || actorKey !== session.state.currentTurn) {
        await interaction.editReply({ content: "It's not your turn.", components: [] });
        return;
      }

      const res = applyItemInDb(db, {
        sessionId,
        actorKey,
        itemId: ITEM.ADRENALINE,
        targetItemId,
        stateVersion: sv,
        now: nowUnix(),
      });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }

      shortenBeerNotice(sessionId);
      if (res.ejectedShell) {
        await interaction.deleteReply().catch(() => {});
        await sendBeerPublicNotice(client, res.session, actorKey, res.ejectedShell, true);
      } else {
        await interaction.editReply({ content: buildPrivateRevealText(res.privateReveal, res.logText), components: [] });
        trackEphemeralReply(sessionId, discordUserId, interaction);
      }
      if (res.roundStarted || res.session.status !== 'active') {
        await clearEphemeralReplies(sessionId);
      }
      if (res.animPose) {
        await playItemAnimation(client, db, res.session, actorKey, res.animPose, { targetDead: res.targetDead });
      }
      if (!res.targetDead) {
        await renderMainBoard(client, db, res.session);
      }
      if (res.roundStarted && res.session.status === 'active') {
        await sendNextRoundInfo(client, db, res.session);
      } else if (res.session.status === 'active') {
        scheduleSessionTimer(client, db, sessionId);
      }
    });
    return true;
  }

  if (kind === 'leave') {
    const sessionId = parts[2];
    const session = getSession(db, sessionId);
    if (!session || session.status !== 'active') {
      await interaction.reply({ content: 'This session is already finished.', ephemeral: true });
      return true;
    }
    if (discordUserId !== session.p1_discord_id && discordUserId !== session.p2_discord_id) {
      await interaction.reply({ content: 'You are not a player in this duel.', ephemeral: true });
      return true;
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`buckshot:confirm_leave:${sessionId}`)
        .setLabel('Confirm Leave (Forfeit)')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`buckshot:cancel_leave:${sessionId}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );
    await interaction.reply({
      content: 'Leaving now will forfeit the duel and your bet. Are you sure?',
      components: [row],
      ephemeral: true,
    });
    return true;
  }

  if (kind === 'cancel_leave') {
    await interaction.update({ content: 'Leave cancelled.', components: [] });
    return true;
  }

  if (kind === 'confirm_leave') {
    const sessionId = parts[2];
    await interaction.deferUpdate();
    await enqueueSessionTask(sessionId, async () => {
      const res = forfeitSessionInDb(db, { sessionId, discordUserId, now: nowUnix() });
      if (!res.ok) {
        await interaction.editReply({ content: res.error, components: [] });
        return;
      }

      clearSessionTimer(sessionId);
      await clearEphemeralReplies(sessionId);
      if (res.session.round_info_msg_id && res.session.thread_id) {
        const thread = await client.channels.fetch(res.session.thread_id).catch(() => null);
        if (thread?.isTextBased()) {
          const rMsg = await thread.messages.fetch(res.session.round_info_msg_id).catch(() => null);
          if (rMsg) await rMsg.delete().catch(() => {});
        }
        setSessionDiscordIds(db, sessionId, { roundInfoMsgId: null });
      }

      await renderMainBoard(client, db, res.session);
      await interaction.editReply({ content: 'You left the duel. This thread will be deleted in 3 minutes.', components: [] });
    });
    return true;
  }

  if (kind === 'playagain') {
    const oldSessionId = parts[2];
    const oldSession = getSession(db, oldSessionId);
    if (!oldSession || (oldSession.status !== 'finished' && oldSession.status !== 'cancelled')) {
      await interaction.reply({ content: 'This duel is not finished yet.', ephemeral: true });
      return true;
    }
    if (discordUserId !== oldSession.p1_discord_id && discordUserId !== oldSession.p2_discord_id) {
      await interaction.reply({ content: 'Only players from this duel can use Play Again.', ephemeral: true });
      return true;
    }

    await interaction.deferUpdate();
    await enqueueSessionTask(oldSessionId, async () => {
      if (oldSession.thread_id) clearThreadDelete(oldSession.thread_id);
      const thread = oldSession.thread_id
        ? await client.channels.fetch(oldSession.thread_id).catch(() => null)
        : interaction.channel;
      if (!thread?.isTextBased()) return;

      const broke = getEmoji('broke_pockets');
      const chip = getEmoji('chip', 'chips');

      const nextRound = (oldSession.state?.round ?? 1) + 1;

      if (oldSession.mode === 'ai') {
        const res = createAiSession(db, {
          guildId,
          discordUserId: oldSession.p1_discord_id,
          bet: oldSession.bet,
          channelId: oldSession.channel_id,
          initialRound: nextRound,
          now: nowUnix(),
        });
        if (!res.ok) {
          const msg = res.reason === 'insufficient_balance'
            ? `${broke ? `${broke} ` : ''}Not enough balance. Your balance: **${formatNumber(res.balance)}** ${chip}.`
            : res.error;
          await interaction.followUp({ content: msg, ephemeral: true });
          return;
        }

        await interaction.message.delete().catch(() => {});
        const roundMsg = await thread.send(buildRoundInfoPayload(res.session));
        setSessionDiscordIds(db, res.session.id, {
          threadId: thread.id,
          roundInfoMsgId: roundMsg.id,
        });
        scheduleSessionTimer(client, db, res.session.id);
        return;
      }

      // PvP: clicker challenges the other player in the same thread.
      const otherDiscordId = discordUserId === oldSession.p1_discord_id
        ? oldSession.p2_discord_id
        : oldSession.p1_discord_id;
      const res = createPvpChallenge(db, {
        guildId,
        p1DiscordId: discordUserId,
        p2DiscordId: otherDiscordId,
        bet: oldSession.bet,
        channelId: thread.id,
        initialRound: nextRound,
        now: nowUnix(),
      });
      if (!res.ok) {
        const msg = res.reason === 'insufficient_balance'
          ? `${broke ? `${broke} ` : ''}Not enough balance. Your balance: **${formatNumber(res.balance)}** ${chip}.`
          : res.error;
        await interaction.followUp({ content: msg, ephemeral: true });
        return;
      }

      await interaction.message.delete().catch(() => {});
      const challengeMsg = await thread.send(buildChallengePayload(res.session));
      setSessionDiscordIds(db, res.session.id, {
        threadId: thread.id,
        challengeMsgId: challengeMsg.id,
      });
      scheduleSessionTimer(client, db, res.session.id);
    });
    return true;
  }

  return false;
}
