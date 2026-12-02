import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } from 'discord.js';
import { getEmoji, getTierEmoji, getBotEmoji } from '../../shared/emojis.js';
import { BOT_ROSTER } from './core/bots.js';
import { renderBoardGrid, renderLegend } from './text-board.js';

const COLORS = { lobby: 0x5865f2, active: 0xf1c40f, settled: 0x2ecc71, cancelled: 0x95a5a6 };

const cap = s => s[0].toUpperCase() + s.slice(1);
const num = n => Number(n).toLocaleString('en-US');
const unix = ms => Math.floor(ms / 1000);
const rel = ms => `<t:${unix(ms)}:R>`;
const seatLabel = (seat, showBid = false) => {
  let base;
  if (seat.kind === 'human') {
    const playerIcon = getEmoji('auction_player', '');
    base = `${playerIcon ? `${playerIcon} ` : ''}<@${seat.id}>`;
  } else {
    const botIcon = getBotEmoji(seat.id);
    base = `${botIcon ? `${botIcon} ` : ''}${seat.name}`;
  }
  return showBid && seat.bid > 0 ? `${base} — \`${num(seat.bid)}\`` : base;
};
const quoteOf = name => BOT_ROSTER.find(b => b.name === name)?.quotes;
const tierTitle = (prefix, tier) => {
  const icon = getTierEmoji(tier);
  return `${icon ? `${icon} ` : ''}${prefix} · ${cap(tier)} Room`;
};

function buttons(...defs) {
  return new ActionRowBuilder().addComponents(
    defs.map(d => {
      const btn = new ButtonBuilder()
        .setCustomId(d.id)
        .setLabel(d.label)
        .setStyle(d.style ?? ButtonStyle.Secondary)
        .setDisabled(Boolean(d.disabled));
      if (d.emoji) btn.setEmoji(d.emoji);
      return btn;
    })
  );
}

/** With a rendered image the legend uses rich markdown so custom rarity/item emojis render. */
function boardBlock(board, withImage, swappedIdx = null) {
  if (withImage) return renderLegend(board, { rich: true, swappedIdx });
  return `\`\`\`\n${renderBoardGrid(board)}\n\`\`\`\n\`\`\`\n${renderLegend(board)}\n\`\`\``;
}

/** Attach the rendered board (as board.png) and point the embed image at it. */
function withBoardImage(payload, embed, boardImage) {
  if (!boardImage) return payload;
  embed.setImage('attachment://board.png');
  return { ...payload, files: [new AttachmentBuilder(boardImage.buffer, { name: 'board.png' })] };
}

export function buildLobbyPayload(view) {
  const { tierConfig: t } = view;
  const embed = new EmbedBuilder()
    .setColor(COLORS.lobby)
    .setTitle(tierTitle('Auction', view.tier))
    .setDescription(
      'Hidden bids, five rounds, one winner takes the whole board.\n' +
      `Join window closes ${rel(view.deadlineMs)}.`
    )
    .addFields(
      { name: `Players (${view.players.length}/${view.seats})`, value: view.players.map(p => `<@${p.discord_user_id}>`).join('\n') },
      { name: 'Stakes', value: `Opening bid \`${num(t.openingBid)}\` · min raise \`${num(t.minRaiseIncrement)}\``, inline: true },
      { name: 'Board value', value: `\`${num(t.valueBand[0])} – ${num(t.valueBand[1])}\``, inline: true },
    )
    .setFooter({ text: 'Empty seats are filled by bots. Your Luck is private.' });

  return {
    embeds: [embed],
    components: [buttons(
      { id: `auction:join:${view.id}`, label: 'Join', style: ButtonStyle.Success },
      { id: `auction:start:${view.id}`, label: 'Start now' },
    )],
  };
}

export function buildActivePayload(view, { boardImage = null } = {}) {
  const { auction: a, tierConfig: t } = view;
  const bidding = view.stage === 'bidding';
  const hidden = a.board.items.filter(i => !i.revealed).length;

  const timerIcon = getEmoji('hourglass', '');
  const timerPrefix = timerIcon ? `${timerIcon} ` : '';
  const header = bidding
    ? `**Round ${view.round}/${view.totalRounds}** · ${timerPrefix}bidding closes ${rel(view.deadlineMs)}`
    : `**Round ${view.round + 1}/${view.totalRounds}** · ${timerPrefix}reveal ${rel(view.deadlineMs)}`;

  const embed = new EmbedBuilder()
    .setColor(COLORS.active)
    .setTitle(tierTitle('Auction', view.tier))
    .setDescription(`${header}\n${boardBlock(a.board, Boolean(boardImage))}`)
    .addFields(
      { name: 'Revealed value', value: `\`${num(a.revealedValue)}\``, inline: true },
      { name: 'Still hidden', value: `\`${hidden}\` items`, inline: true },
      { name: 'Stakes', value: `Open \`${num(t.openingBid)}\` · raise \`+${num(t.minRaiseIncrement)}\``, inline: true },
      { name: 'Seats', value: a.seats.map(s => seatLabel(s, true)).join('\n') },
    )
    .setFooter({ text: 'Bids are revealed after each round closes. Unrevealed items are unveiled at the end.' });

  return withBoardImage({
    embeds: [embed],
    components: [buttons(
      { id: `auction:bid:${view.id}`, label: 'Place Bid', style: ButtonStyle.Primary, emoji: getEmoji('auction_gavel') || undefined, disabled: !bidding || Boolean(a.you?.hasBidThisRound) },
      { id: `auction:mine:${view.id}`, label: 'My Status' },
    )],
  }, embed, boardImage);
}

export function buildSettledPayload(view, { boardImage = null } = {}) {
  const { auction: a } = view;
  const r = a.result;
  const winnerSeat = r.winner ? a.seats.find(s => s.id === r.winner.seatId) : null;

  let outcome;
  if (!r.winner) outcome = 'No valid bids. Nothing was sold.';
  else if (r.winner.kind === 'human') {
    outcome = `${seatLabel(winnerSeat)} won for \`${num(r.winner.price)}\` chips. All ${r.items.length} items were added to their \`/stash\`.`;
  } else {
    const quote = quoteOf(r.winner.name)?.win;
    outcome = `${seatLabel(winnerSeat)} won for \`${num(r.winner.price)}\` chips. The items vanished with the bot.${quote ? `\n> *${quote}*` : ''}`;
  }

  const earlyIcon = getEmoji('auction_early_win', '');
  const ended = r.reason === 'early_win'
    ? `${earlyIcon ? `${earlyIcon} ` : ''}Ended early in round ${r.round} (early win).`
    : 'Went the full five rounds.';

  const bids = [...r.bids]
    .filter(b => b.amount > 0)
    .sort((x, y) => y.amount - x.amount || x.seq - y.seq)
    .map((b, i) => {
      const seat = a.seats.find(s => s.id === b.seatId);
      return `${i + 1}. ${seatLabel(seat)} — \`${num(b.amount)}\`${r.winner?.seatId === b.seatId ? ' ✓' : ''}`;
    });

  const gavelIcon = getEmoji('auction_gavel', '');
  const fields = [
    { name: 'Board value', value: `\`${num(r.totalValue)}\``, inline: true },
    { name: 'Result', value: r.winner ? `\`${num(r.totalValue - r.winner.price)}\` vs price` : '—', inline: true },
    { name: `${gavelIcon ? `${gavelIcon} ` : ''}Bids`, value: bids.length ? bids.join('\n') : 'None' },
  ];
  const swappedIdx = new Set((r.swaps ?? []).map(sw => sw.idx));

  const embed = new EmbedBuilder()
    .setColor(COLORS.settled)
    .setTitle(tierTitle('Auction settled', view.tier))
    .setDescription(`${outcome}\n${ended}\n${boardBlock(a.board, Boolean(boardImage), swappedIdx)}`)
    .addFields(fields);

  return withBoardImage({ embeds: [embed], components: [] }, embed, boardImage);
}

export function buildCancelledPayload(view) {
  const embed = new EmbedBuilder()
    .setColor(COLORS.cancelled)
    .setTitle(tierTitle('Auction cancelled', view.tier))
    .setDescription('This auction was cancelled. Every bid held for it has been refunded.');
  return { embeds: [embed], components: [] };
}

/** `boardImage` = { buffer } from the board renderer; omit it to get the text board. */
export function buildPayload(view, options = {}) {
  if (view.status === 'cancelled') return buildCancelledPayload(view);
  if (view.kind === 'lobby') return buildLobbyPayload(view);
  if (view.status === 'settled') return buildSettledPayload(view, options);
  return buildActivePayload(view, options);
}
