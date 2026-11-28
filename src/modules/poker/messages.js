import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { getEmoji } from '../../shared/emojis.js';
import { getAllowedActions, ACTION } from './core/betting.js';
import { formatNumber } from './modes/cash-game/buy-in.js';
import { getTableView } from './modes/cash-game/cash-table.js';

const SUIT_EMOJI = { s: 'suit_spade', h: 'suit_heart', d: 'suit_diamond', c: 'suit_club' };
const SUIT_FALLBACK = { s: '♠', h: '♥', d: '♦', c: '♣' };
const ACTION_EMOJI_RULES = [
  [/:\s*All-in\b/i, 'act_allin'],
  [/:\s*Raise\b/i, 'act_raise'],
  [/:\s*Bet\b/i, 'act_bet'],
  [/:\s*Call\b/i, 'act_call'],
  [/:\s*Check\b/i, 'act_check'],
  [/:\s*Fold\b/i, 'act_fold'],
];

// Opsi C: rank as text + suit emoji. Hidden cards shown as ??.
export function formatCard(card) {
  if (!card || card.length < 2) return '??';
  const rank = card.slice(0, -1);
  const suitKey = card.slice(-1);
  const suitEmoji = getEmoji(SUIT_EMOJI[suitKey], SUIT_FALLBACK[suitKey] ?? suitKey);
  return `${rank}${suitEmoji}`;
}

export function formatCommunityCards(cards = []) {
  const slots = [];
  for (let i = 0; i < 5; i++) {
    slots.push(cards[i] ? formatCard(cards[i]) : '??');
  }
  return slots.join('  ');
}

function formatRecentAction(text) {
  for (const [pattern, emojiName] of ACTION_EMOJI_RULES) {
    if (pattern.test(text)) {
      const emoji = getEmoji(emojiName);
      return emoji ? `${emoji} ${text}` : text;
    }
  }
  return text;
}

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

function padTableNum(num) {
  return String(num).padStart(2, '0');
}

function formatPositionTags(seatKey, hand) {
  const raw = [];
  if (seatKey === hand.dealerSeat) raw.push(['btn_dealer', 'D']);
  if (seatKey === hand.sbSeat) raw.push(['btn_sb', 'SB']);
  if (seatKey === hand.bbSeat) raw.push(['btn_bb', 'BB']);
  if (raw.length === 0) return '';

  const rendered = raw.map(([emojiName, label]) => getEmoji(emojiName, label));
  const hasCustomEmoji = raw.some(([emojiName]) => Boolean(getEmoji(emojiName)));
  return hasCustomEmoji ? ` ${rendered.join(' ')}` : ` (${rendered.join('/')})`;
}

/**
 * Build board message payload ({ content, components }) from persisted table view.
 */
export function buildBoardPayload(view) {
  const { table, players, handRow, runtime, lastResult } = view;
  const tableNum = padTableNum(table.table_number);

  const spade = getEmoji('suit_spade', '♠️');

  if (table.status === 'closed') {
    const gg = getEmoji('dealer_gg');
    return {
      content: [
        `${spade} **TEXAS HOLD'EM — TABLE #${tableNum} (Closed)**`,
        '',
        `${gg ? `${gg} ` : ''}This table is closed. All remaining stacks have been returned to player balances.`,
      ].join('\n'),
      components: [],
    };
  }

  if (table.status === 'waiting') {
    const chip = getEmoji('chip', 'chips');
    const lines = [
      `${spade} **TEXAS HOLD'EM — TABLE #${tableNum} (Waiting)**`,
      '',
      `Mode: Cash Game | Host: <@${view.creatorDiscordId}>`,
      `Blinds: ${formatNumber(table.small_blind)}/${formatNumber(table.big_blind)} ${chip} | Buy-in: ${formatNumber(table.min_buy_in)}–${formatNumber(table.max_buy_in)} ${chip}`,
      `Max players: ${table.max_players} | Turn timer: ${table.turn_timeout_sec}s`,
      '',
      `**PLAYERS (${players.length}/${table.max_players})**`,
      ...players.map((p, i) => {
        const hostTag = p.user_id === table.creator_user_id ? ' (host)' : '';
        return `${i + 1}. <@${p.discord_user_id}>${hostTag} — ${formatNumber(p.stack)} ${chip}`;
      }),
      '',
      `Table closes ${getEmoji('hourglass') ? `${getEmoji('hourglass')} ` : ''}<t:${table.waiting_expires_at}:R> if not started`,
    ];

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`poker:join:${table.id}`)
        .setLabel('Join')
        .setStyle(ButtonStyle.Success)
        .setDisabled(players.length >= table.max_players),
      new ButtonBuilder()
        .setCustomId(`poker:leave:${table.id}`)
        .setLabel('Leave')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`poker:start:${table.id}`)
        .setLabel('Start')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(players.length < 2),
      new ButtonBuilder()
        .setCustomId(`poker:kick:${table.id}`)
        .setLabel('Kick')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(players.length < 2)
    );

    return { content: lines.join('\n'), components: [row] };
  }

  // Active hand in progress.
  if (handRow && runtime) {
    const { hand, seatToTp, recentActions } = runtime;
    const totalPot = Object.values(hand.totalContributions).reduce((s, v) => s + v, 0);
    const currentSeat = hand.bettingState.currentSeat;
    const currentTp = seatToTp[currentSeat];
    const stateVersion = handRow.state_version;

    const chip = getEmoji('chip', 'chips');
    const turnArrow = getEmoji('turn_arrow', '▶');
    const sand = getEmoji('hourglass');

    const playerLines = hand.seats.map(seatKey => {
      const tp = seatToTp[seatKey];
      const isTurn = seatKey === currentSeat;
      const prefix = isTurn ? `${turnArrow} ` : '  ';
      const tagStr = formatPositionTags(seatKey, hand);

      const status = hand.playerStatuses[seatKey];
      const roundBet = hand.contributions[seatKey] ?? 0;
      const stack = hand.stacks[seatKey] ?? 0;

      if (status === 'folded') {
        const foldIcon = getEmoji('act_fold');
        return `${prefix}<@${tp.discord_user_id}>${tagStr} — ${foldIcon ? `${foldIcon} ` : ''}Folded`;
      }
      if (status === 'all_in') {
        const allInIcon = getEmoji('act_allin');
        const betStr = roundBet > 0 ? ` | Bet: ${formatNumber(roundBet)}` : '';
        return `${prefix}<@${tp.discord_user_id}>${tagStr} — ${formatNumber(stack)} ${chip} (${allInIcon ? `${allInIcon} ` : ''}All-in)${betStr}`;
      }
      const betStr = roundBet > 0 ? ` | Bet: ${formatNumber(roundBet)}` : '';
      return `${prefix}<@${tp.discord_user_id}>${tagStr} — ${formatNumber(stack)} ${chip}${betStr}`;
    });

    const lines = [
      `${spade} **TEXAS HOLD'EM — TABLE #${tableNum} — HAND #${runtime.handNumber}**`,
      '',
      `Pot: ${formatNumber(totalPot)} ${chip} | Current bet: ${formatNumber(hand.bettingState.currentBet)} ${chip}`,
      '',
      '**COMMUNITY CARDS**',
      formatCommunityCards(hand.communityCards),
      '',
      '**PLAYERS**',
      ...playerLines,
      '',
      currentTp && handRow.turn_deadline_at
        ? `**CURRENT TURN:** <@${currentTp.discord_user_id}> ${sand ? `${sand} ` : ''}<t:${handRow.turn_deadline_at}:R>`
        : '',
    ];

    if (recentActions.length > 0) {
      lines.push('', '**RECENT ACTIONS**', ...recentActions.map(formatRecentAction));
    }

    const allowed = getAllowedActions(hand.bettingState);
    const row1 = new ActionRowBuilder().addComponents(
      withOptionalEmoji(
        new ButtonBuilder()
          .setCustomId(`poker:act:${ACTION.FOLD}:${table.id}:${stateVersion}`)
          .setLabel('Fold')
          .setStyle(ButtonStyle.Danger),
        'act_fold'
      ),
      allowed.canCheck
        ? withOptionalEmoji(
            new ButtonBuilder()
              .setCustomId(`poker:act:${ACTION.CHECK}:${table.id}:${stateVersion}`)
              .setLabel('Check')
              .setStyle(ButtonStyle.Secondary),
            'act_check'
          )
        : withOptionalEmoji(
            new ButtonBuilder()
              .setCustomId(`poker:act:${ACTION.CALL}:${table.id}:${stateVersion}`)
              .setLabel(allowed.canCall ? `Call ${formatNumber(allowed.callAmount)}` : 'Call')
              .setStyle(ButtonStyle.Primary)
              .setDisabled(!allowed.canCall),
            'act_call'
          ),
      hand.bettingState.currentBet === 0
        ? withOptionalEmoji(
            new ButtonBuilder()
              .setCustomId(`poker:act:${ACTION.BET}:${table.id}:${stateVersion}`)
              .setLabel('Bet')
              .setStyle(ButtonStyle.Success)
              .setDisabled(!allowed.canBet),
            'act_bet'
          )
        : withOptionalEmoji(
            new ButtonBuilder()
              .setCustomId(`poker:act:${ACTION.RAISE}:${table.id}:${stateVersion}`)
              .setLabel('Raise')
              .setStyle(ButtonStyle.Success)
              .setDisabled(!allowed.canRaise),
            'act_raise'
          ),
      withOptionalEmoji(
        new ButtonBuilder()
          .setCustomId(`poker:act:${ACTION.ALL_IN}:${table.id}:${stateVersion}`)
          .setLabel('All-in')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!allowed.canAllIn),
        'act_allin'
      ),
      withOptionalEmoji(
        new ButtonBuilder()
          .setCustomId(`poker:viewcards:${table.id}`)
          .setLabel('View Cards')
          .setStyle(ButtonStyle.Secondary),
        'card_back'
      )
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`poker:leave:${table.id}`)
        .setLabel('Leave')
        .setStyle(ButtonStyle.Secondary)
    );

    return { content: lines.filter(l => l !== undefined).join('\n'), components: [row1, row2] };
  }

  // Intermission / hand result board.
  const lines = [`${spade} **TEXAS HOLD'EM — TABLE #${tableNum}${lastResult ? ` — HAND #${lastResult.handNumber}` : ''}**`];
  const crown = getEmoji('royal_crown');
  const trophy = getEmoji('trophy_pot');
  const chip = getEmoji('chip', 'chips');

  if (lastResult) {
    lines.push('', '**COMMUNITY CARDS**', formatCommunityCards(lastResult.communityCards));

    if (lastResult.result.type === 'showdown') {
      lines.push('', `${crown ? `${crown} ` : ''}**SHOWDOWN**`);
      for (const [seatKey, tp] of Object.entries(lastResult.seatToTp)) {
        const status = lastResult.playerStatuses[seatKey];
        if (status === 'folded') {
          lines.push(`↳ <@${tp.discord_user_id}> — Folded`);
        } else {
          const cards = lastResult.holeCards[seatKey].map(c => formatCard(c)).join('  ');
          const handName = lastResult.result.evaluations?.[seatKey]?.handName ?? '';
          lines.push(`↳ <@${tp.discord_user_id}> — ${cards}${handName ? ` — **${handName}**` : ''}`);
        }
      }
    }

    lines.push('', `${trophy ? `${trophy} ` : ''}**RESULT**`);
    if (lastResult.result.type === 'no_showdown') {
      const winTp = lastResult.seatToTp[lastResult.result.winner];
      const totalWon = Object.values(lastResult.result.stackDeltas).reduce((s, v) => s + v, 0);
      lines.push(`${trophy ? `${trophy} ` : ''}<@${winTp.discord_user_id}> wins **${formatNumber(totalWon)}** ${chip} — all others folded.`);
    } else {
      for (const [seatKey, amt] of Object.entries(lastResult.result.uncalledReturns)) {
        if (amt > 0) {
          const tp = lastResult.seatToTp[seatKey];
          lines.push(`↳ Uncalled bet **${formatNumber(amt)}** ${chip} returned to <@${tp.discord_user_id}>`);
        }
      }
      lastResult.result.pots.forEach((pot, idx) => {
        const label = idx === 0 ? 'Main Pot' : `Side Pot ${idx}`;
        const winners = lastResult.result.potWinners[idx] ?? [];
        const names = winners.map(s => `<@${lastResult.seatToTp[s].discord_user_id}>`).join(' & ');
        const hasRoyal = winners.some(s => lastResult.result.evaluations?.[s]?.handName === 'Royal Flush');
        const winBadge = hasRoyal && crown ? `${crown} ` : trophy ? `${trophy} ` : '';
        const handLabel = winners.length === 1
          ? (lastResult.result.evaluations?.[winners[0]]?.handName ?? '')
          : '';
        lines.push(`${winBadge}${names} wins **${formatNumber(pot.amount)}** ${chip}${handLabel ? ` — ${handLabel}` : ''} _(${label})_`);
      });
    }
  }

  lines.push(
    '',
    '**STACKS**',
    ...players.map(p => `<@${p.discord_user_id}> — ${formatNumber(p.stack)} ${chip}`)
  );

  if (table.intermission_ends_at) {
    const sand = getEmoji('hourglass');
    lines.push('', `Next hand ${sand ? `${sand} ` : ''}<t:${table.intermission_ends_at}:R>`);
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`poker:play_again:${table.id}`)
      .setLabel('Play Again')
      .setStyle(ButtonStyle.Success),
    withOptionalEmoji(
      new ButtonBuilder()
        .setCustomId(`poker:addchips:${table.id}`)
        .setLabel('Add Chips')
        .setStyle(ButtonStyle.Primary),
      'chip'
    ),
    new ButtonBuilder()
      .setCustomId(`poker:leave:${table.id}`)
      .setLabel('Leave')
      .setStyle(ButtonStyle.Secondary)
  );

  return { content: lines.join('\n'), components: [row] };
}

// Coalescing per-table board edit queue (never two concurrent edits on the same board).
const pendingEdits = new Map();
const runningEdits = new Set();
const scheduledThreadDeletes = new Set();
// Track last hand ID for which we already sent hole-card ephemerals.
const lastDealtHandId = new Map();
const THREAD_DELETE_DELAY_MS = 3 * 60 * 1000;

function scheduleThreadDelete(channel) {
  if (scheduledThreadDeletes.has(channel.id)) return;
  scheduledThreadDeletes.add(channel.id);

  const timer = setTimeout(() => {
    scheduledThreadDeletes.delete(channel.id);
    channel.delete('Poker table closed').catch(() => {});
  }, THREAD_DELETE_DELAY_MS);
  timer.unref();
}

/** Send each player their hole cards privately via DM (never public in thread). */
async function sendHoleCardEphemerals(client, runtime, tableNum) {
  const { hand, seatToTp, handNumber } = runtime;
  const chip = getEmoji('chip', 'chips');
  const peek = getEmoji('dealer_peek');
  for (const [seatKey, tp] of Object.entries(seatToTp)) {
    const cards = hand.holeCards[seatKey];
    if (!cards) continue;
    const cardStr = cards.map(c => formatCard(c)).join('  ');
    const stack = formatNumber(hand.stacks[seatKey] ?? 0);
    const content = `${peek ? `${peek} ` : ''}**Table #${tableNum} — Hand #${handNumber}**\n**Your cards:** ${cardStr}\n**Stack:** ${stack} ${chip}`;
    client.users.fetch(tp.discord_user_id)
      .then(user => user.send({ content }))
      .catch(() => {});
  }
}

export async function updateTableBoard(client, db, tableId) {
  if (runningEdits.has(tableId)) {
    pendingEdits.set(tableId, true);
    return;
  }

  runningEdits.add(tableId);
  try {
    do {
      pendingEdits.delete(tableId);
      const view = getTableView(db, tableId);
      if (!view || !view.table.thread_id || !view.table.board_message_id) break;

      const channel = await client.channels.fetch(view.table.thread_id).catch(() => null);
      if (!channel || !channel.isTextBased()) break;

      const message = await channel.messages.fetch(view.table.board_message_id).catch(() => null);
      if (!message) break;

      // Send hole-card notification once per new hand.
      if (view.handRow && view.runtime) {
        const handId = view.handRow.id;
        if (lastDealtHandId.get(tableId) !== handId) {
          lastDealtHandId.set(tableId, handId);
          sendHoleCardEphemerals(client, view.runtime, padTableNum(view.table.table_number)).catch(err =>
            console.error(`[HoleCards:${tableId}] Failed:`, err)
          );
        }
      } else {
        lastDealtHandId.delete(tableId);
      }

      const payload = buildBoardPayload(view);
      await message.edit(payload);

      if (view.table.status === 'closed' && channel.isThread()) {
        if (!channel.archived) {
          await channel.setArchived(true).catch(() => {});
        }
        scheduleThreadDelete(channel);
      }
    } while (pendingEdits.has(tableId));
  } catch (err) {
    console.error(`[BoardEdit:${tableId}] Failed:`, err);
  } finally {
    runningEdits.delete(tableId);
  }
}
