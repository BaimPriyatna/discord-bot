import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} from 'discord.js';
import { getEmoji } from '../../shared/emojis.js';
import { formatNumber } from '../poker/modes/cash-game/buy-in.js';
import { ITEM_META, getStealableItems } from './core/items.js';

function withOptionalEmoji(button, emojiName) {
  const raw = getEmoji(emojiName);
  if (!raw) return button;
  const match = raw.match(/^<(a?):([^:]+):(\d+)>$/);
  if (match) {
    button.setEmoji({ animated: match[1] === 'a', name: match[2], id: match[3] });
  } else {
    button.setEmoji(raw);
  }
  return button;
}

function parseEmojiOption(emojiName, fallback) {
  const raw = getEmoji(emojiName);
  if (!raw) return fallback;
  const match = raw.match(/^<(a?):([^:]+):(\d+)>$/);
  return match ? { animated: match[1] === 'a', name: match[2], id: match[3] } : raw;
}

function renderHp(hp, maxHp) {
  const full = getEmoji('suit_heart', '❤️');
  const empty = getEmoji('hp_empty', '🖤');
  return Array.from({ length: maxHp }, (_, i) => (i < hp ? full : empty)).join(' ');
}

const MAX_ITEM_SLOTS = 8;

function renderItems(items = []) {
  const emptyIcon = getEmoji('slot_empty', '　');
  const slots = [];
  for (let i = 0; i < MAX_ITEM_SLOTS; i++) {
    if (i < items.length) {
      const meta = ITEM_META[items[i]];
      const icon = meta ? getEmoji(meta.emojiName, meta.fallback) : items[i];
      slots.push(`[${icon}]`);
    } else {
      slots.push(`[${emptyIcon}]`);
    }
  }
  return slots.join('');
}

function formatShootLog(text) {
  if (!text) return text;
  const liveIcon = getEmoji('shell_live');
  const blankIcon = getEmoji('shell_blank');
  return text
    .replace('**LIVE!**', `${liveIcon ? `${liveIcon} ` : ''}**LIVE!**`)
    .replace('**BLANK**', `${blankIcon ? `${blankIcon} ` : ''}**BLANK**`);
}

function formatItemLog(text) {
  if (!text) return text;
  let out = text;
  if (out.includes('stole & used ')) {
    const adrenIcon = getEmoji('item_adren');
    if (adrenIcon) out = out.replace('stole & used ', `${adrenIcon} stole & used `);
  }
  for (const meta of Object.values(ITEM_META)) {
    if (out.includes(meta.name)) {
      const icon = getEmoji(meta.emojiName);
      if (icon) out = out.replace(meta.name, `${icon} ${meta.name}`);
      break;
    }
  }
  const liveIcon = getEmoji('shell_live');
  const blankIcon = getEmoji('shell_blank');
  return out
    .replace('**LIVE**', `${liveIcon ? `${liveIcon} ` : ''}**LIVE**`)
    .replace('**BLANK**', `${blankIcon ? `${blankIcon} ` : ''}**BLANK**`);
}

export function buildBeerPublicText(session, actorKey, ejectedShell, stolen = false) {
  const beerIcon = getEmoji('item_beer');
  const adrenIcon = getEmoji('item_adren');
  const shellIcon = getEmoji(ejectedShell === 'live' ? 'shell_live' : 'shell_blank');
  const actorLabel = actorKey === 'p1' ? session.state.p1Label : session.state.p2Label;
  const prefix = stolen
    ? `${adrenIcon ? `${adrenIcon} ` : ''}${actorLabel} stole & used ${beerIcon ? `${beerIcon} ` : ''}**Beer**`
    : `${actorLabel} used ${beerIcon ? `${beerIcon} ` : ''}**Beer**`;
  return `${prefix} — ejected ${shellIcon ? `${shellIcon} ` : ''}**${ejectedShell.toUpperCase()}**!`;
}

export function buildChallengePayload(session) {
  const chip = getEmoji('chip', 'chips');
  const sand = getEmoji('hourglass');
  const live = getEmoji('shell_live');
  const lines = [
    `${live ? `${live} ` : ''}**BUCKSHOT ROULETTE — 1v1 CHALLENGE**`,
    `<@${session.p1_discord_id}> challenges <@${session.p2_discord_id}>!`,
    `Bet: **${formatNumber(session.bet)}** ${chip} each (Pot: **${formatNumber(session.bet * 2)}** ${chip})`,
    `Expires ${sand ? `${sand} ` : ''}<t:${session.expires_at}:R>`,
  ];

  const row = new ActionRowBuilder().addComponents(
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:accept:${session.id}`)
        .setLabel('Accept Bet')
        .setStyle(ButtonStyle.Success),
      'act_check'
    ),
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:cancel:${session.id}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Danger),
      'act_fold'
    )
  );

  return { content: lines.join('\n'), components: [row] };
}

export function buildRoundInfoPayload(session) {
  const { state } = session;
  const info = state.roundInfo;
  const liveIcon = getEmoji('shell_live');
  const blankIcon = getEmoji('shell_blank');
  const bagIcon = getEmoji('btn_bag');

  const liveLine = liveIcon ? ` ${Array(info.liveCount).fill(liveIcon).join(' ')}` : '';
  const blankLine = blankIcon ? ` ${Array(info.blankCount).fill(blankIcon).join(' ')}` : '';

  const p1Ready = state.readyStatus.p1 ? getEmoji('act_check', '[Ready]') : getEmoji('hourglass', '[Waiting]');
  const p2Ready = state.readyStatus.p2 ? getEmoji('act_check', '[Ready]') : getEmoji('hourglass', '[Waiting]');

  const title = info.isReload
    ? `**ROUND ${info.round} — RELOAD & ITEMS**`
    : `**ROUND ${info.round} — SHELL & ITEM BRIEFING**`;
  const itemsLabel = info.itemCount === 0 ? 'None (0)' : `**${info.itemCount}** each`;

  const lines = [
    title,
    `Max HP: **${info.maxHp}**`,
    `Shells: **${info.liveCount} Live**${liveLine}  |  **${info.blankCount} Blank**${blankLine}`,
    `Items dealt: ${bagIcon ? `${bagIcon} ` : ''}${itemsLabel}`,
    '',
    `Ready: ${state.p1Label} ${p1Ready}  |  ${state.p2Label} ${p2Ready}`,
  ];

  const row = new ActionRowBuilder().addComponents(
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:ready:${session.id}:${session.state_version}`)
        .setLabel('Ready')
        .setStyle(ButtonStyle.Success),
      'act_check'
    ),
    new ButtonBuilder()
      .setCustomId(`buckshot:leave:${session.id}`)
      .setLabel('Leave')
      .setStyle(ButtonStyle.Secondary)
  );

  return { content: lines.join('\n'), components: [row] };
}

export function buildOverflowItemSelectPayload(session, playerKey) {
  const current = playerKey === 'p1' ? session.state.p1Items : session.state.p2Items;
  const dealt = session.state.roundInfo?.pendingItemChoices?.[playerKey] ?? [];
  const freeSlots = Math.max(0, MAX_ITEM_SLOTS - current.length);
  const pickCount = Math.min(freeSlots, dealt.length);

  const options = dealt.map((id, idx) => {
    const meta = ITEM_META[id];
    return {
      label: `${meta ? meta.name : id} (#${idx + 1})`,
      value: String(idx),
      description: meta ? meta.description.slice(0, 100) : id,
      emoji: parseEmojiOption(meta?.emojiName, meta?.fallback),
    };
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`buckshot:keepitems:${session.id}:${session.state_version}`)
    .setPlaceholder(`Select ${pickCount} item(s) to take`)
    .setMinValues(pickCount)
    .setMaxValues(pickCount)
    .addOptions(options);

  return {
    content: `You have **${freeSlots}** empty slot(s) left (**${current.length}/${MAX_ITEM_SLOTS}**), and **${dealt.length}** items were dealt. Select **${pickCount}** item(s) to take:`,
    components: [new ActionRowBuilder().addComponents(menu)],
    ephemeral: true,
  };
}

export function buildBoardPayload(session, { p1Pose = 'idle', p2Pose = 'idle', lockButtons = false, pendingShot = null, holdTurnLabel = null } = {}) {
  const { state } = session;
  const chip = getEmoji('chip', 'chips');
  const sand = getEmoji('hourglass');
  const arrow = getEmoji('turn_arrow', '▶');
  const crown = getEmoji('royal_crown');
  const trophy = getEmoji('trophy_pot');
  const gg = getEmoji('dealer_gg');

  const p1Sprite = getEmoji(`duel_p1_${p1Pose}`, '🧍');
  const p2Sprite = getEmoji(`duel_p2_${p2Pose}`, '🧍');

  const shownP1Hp = pendingShot ? pendingShot.p1Hp : state.p1Hp;
  const shownP2Hp = pendingShot ? pendingShot.p2Hp : state.p2Hp;

  const lines = [
    `**BUCKSHOT ROULETTE — ROUND ${state.round}** | Pot: **${formatNumber(session.bet * 2)}** ${chip}`,
    '',
    `${state.p1Label}: ${renderHp(shownP1Hp, state.maxHp)}`,
    `${state.p2Label}: ${renderHp(shownP2Hp, state.maxHp)}`,
    '',
    `${p1Sprite}  ━━━━━━━━━━  ${p2Sprite}`,
    '',
    `**${state.p1Label} Items:**`,
    renderItems(state.p1Items),
    `**${state.p2Label} Items:**`,
    renderItems(state.p2Items),
  ];

  if (state.sawActive) {
    lines.push(`${getEmoji('item_saw', '🪚')} **Hand Saw active** (next live shot = 2 DMG)`);
  }
  if (state.handcuffed) {
    const cuffedLabel = state.handcuffed === 'p1' ? state.p1Label : state.p2Label;
    lines.push(`${getEmoji('item_cuffs', '🔒')} **Handcuffed:** ${cuffedLabel}`);
  }

  if (session.status === 'cancelled') {
    lines.push('', `${gg ? `${gg} ` : ''}Session cancelled — bets refunded.`);
    return { content: lines.join('\n'), components: [] };
  }

  if (pendingShot) {
    lines.push('', `${arrow} **ACTION:** ${pendingShot.actorLabel} aims at ${pendingShot.targetText}...`);
  } else if (holdTurnLabel) {
    lines.push('', `${sand ? `${sand} ` : ''}${holdTurnLabel}`);
  } else if (state.done || session.status === 'finished') {
    const winLabel = state.winner === 'p1' ? state.p1Label : state.p2Label;
    const badge = crown ?? trophy ?? '🏆';
    lines.push('', `${badge} **WINNER:** ${winLabel} wins **${formatNumber(session.bet * 2)}** ${chip}!`);
  } else if (state.roundInfo) {
    lines.push('', `${sand ? `${sand} ` : ''}Waiting for players to be ready...`);
  } else {
    const turnLabel = state.currentTurn === 'p1' ? state.p1Label : state.p2Label;
    const timer = session.turn_deadline_at ? ` ${sand ? `${sand} ` : ''}<t:${session.turn_deadline_at}:R>` : '';
    lines.push('', `${arrow} **TURN:** ${turnLabel}${timer}`);
  }

  // Items already used during the current turn (visible immediately to both players).
  if (!pendingShot && state.turnItemLogs?.length > 0) {
    lines.push('', '**THIS TURN**');
    for (const itemLog of state.turnItemLogs) {
      lines.push(`• ${formatItemLog(itemLog)}`);
    }
  }

  // Last turn log: top bullet = shoot result (hidden until animation finishes), sub-bullets = items used in that turn.
  if (pendingShot) {
    lines.push('', '**LAST TURN**', `• ${pendingShot.actorLabel} pulls the trigger (${pendingShot.targetText})...`);
    for (const itemLog of state.lastTurnLog?.itemLogs ?? []) {
      lines.push(`• ${formatItemLog(itemLog)}`);
    }
  } else if (state.lastTurnLog) {
    lines.push('', '**LAST TURN**', `• ${formatShootLog(state.lastTurnLog.shootLog)}`);
    for (const itemLog of state.lastTurnLog.itemLogs) {
      lines.push(`• ${formatItemLog(itemLog)}`);
    }
  }

  if (!pendingShot && (session.status !== 'active' || state.done || state.roundInfo)) {
    if (session.status === 'finished' || session.status === 'cancelled') {
      const playAgainRow = new ActionRowBuilder().addComponents(
        withOptionalEmoji(
          new ButtonBuilder()
            .setCustomId(`buckshot:playagain:${session.id}`)
            .setLabel('Play Again')
            .setStyle(ButtonStyle.Success),
          'btn_shoot'
        )
      );
      return { content: lines.join('\n'), components: [playAgainRow] };
    }
    return { content: lines.join('\n'), components: [] };
  }

  const sv = session.state_version;
  const oppLabel = state.isAi ? 'Shoot Dealer' : 'Shoot Opponent';
  const row = new ActionRowBuilder().addComponents(
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:shoot:enemy:${session.id}:${sv}`)
        .setLabel(oppLabel)
        .setStyle(ButtonStyle.Danger)
        .setDisabled(lockButtons),
      'btn_shoot'
    ),
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:shoot:self:${session.id}:${sv}`)
        .setLabel('Shoot Self')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(lockButtons),
      'btn_shoot'
    ),
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`buckshot:useitem:${session.id}:${sv}`)
        .setLabel('Use Item')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(lockButtons),
      'btn_bag'
    ),
    new ButtonBuilder()
      .setCustomId(`buckshot:leave:${session.id}`)
      .setLabel('Leave')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(lockButtons)
  );

  return { content: lines.join('\n'), components: [row] };
}

export function buildItemSelectPayload(session, actorKey) {
  const items = actorKey === 'p1' ? session.state.p1Items : session.state.p2Items;
  const unique = [...new Set(items)];
  const options = unique.map(id => {
    const meta = ITEM_META[id];
    const count = items.filter(x => x === id).length;
    return {
      label: count > 1 ? `${meta.name} (x${count})` : meta.name,
      value: id,
      description: meta.description.slice(0, 100),
      emoji: parseEmojiOption(meta.emojiName, meta.fallback),
    };
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`buckshot:pickitem:${session.id}:${session.state_version}`)
    .setPlaceholder('Choose an item to use')
    .addOptions(options);

  return {
    content: 'Select an item to use on this turn:',
    components: [new ActionRowBuilder().addComponents(menu)],
    ephemeral: true,
  };
}

export function buildAdrenalineSelectPayload(session, actorKey) {
  const oppItems = actorKey === 'p1' ? session.state.p2Items : session.state.p1Items;
  const stealable = [...new Set(getStealableItems(oppItems))];
  const options = stealable.map(id => {
    const meta = ITEM_META[id];
    return {
      label: meta.name,
      value: id,
      description: meta.description.slice(0, 100),
      emoji: parseEmojiOption(meta.emojiName, meta.fallback),
    };
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`buckshot:stealitem:${session.id}:${session.state_version}`)
    .setPlaceholder('Choose opponent item to steal & use')
    .addOptions(options);

  return {
    content: `${getEmoji('item_adren', '💉')} Choose which opponent item to steal and immediately use:`,
    components: [new ActionRowBuilder().addComponents(menu)],
  };
}

export function buildPrivateRevealText(reveal, fallbackLog = null) {
  if (!reveal) return fallbackLog ? formatItemLog(fallbackLog) : 'Item used.';
  if (reveal.kind === 'glass') {
    const icon = getEmoji('dealer_glass', '🔍');
    const shellEmoji = getEmoji(reveal.shell === 'live' ? 'shell_live' : 'shell_blank', '');
    return `${icon} Current chamber shell: ${shellEmoji} **${reveal.shell.toUpperCase()}**`;
  }
  if (reveal.kind === 'phone') {
    const icon = getEmoji('dealer_phone', '📱');
    const shellEmoji = getEmoji(reveal.shell === 'live' ? 'shell_live' : 'shell_blank', '');
    return `${icon} Shell **#${reveal.position}** from now: ${shellEmoji} **${reveal.shell.toUpperCase()}**`;
  }
  return 'Item used.';
}
