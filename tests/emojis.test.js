import { describe, it, expect, beforeEach } from 'vitest';
import { setEmojiMap, cardToEmojiName, getEmoji } from '../src/shared/emojis.js';
import { formatCard, formatCommunityCards, buildBoardPayload } from '../src/modules/poker/messages.js';

describe('emoji integration', () => {
  beforeEach(() => {
    setEmojiMap({});
  });

  it('maps deck card codes including T (10) to emoji names', () => {
    expect(cardToEmojiName('Ts')).toBe('card_10S');
    expect(cardToEmojiName('Ah', { flip: true })).toBe('card_AH_flip');
    expect(cardToEmojiName('kc')).toBe('card_KC');
  });

  it('falls back to rank+suit text when suit emojis not loaded', () => {
    // Opsi C: rank as text + suit emoji (fallback to unicode if no emoji)
    expect(formatCard('As')).toBe('A♠');
    expect(formatCard('Td')).toBe('T♦');
    expect(formatCard('')).toBe('??');
    expect(formatCommunityCards(['As', 'Td'])).toBe('A♠  T♦  ??  ??  ??');
  });

  it('uses suit emojis when loaded (Opsi C format)', () => {
    setEmojiMap({
      suit_spade: '<:suit_spade:100>',
      suit_heart: '<:suit_heart:101>',
      suit_diamond: '<:suit_diamond:102>',
      suit_club: '<:suit_club:103>',
    });

    expect(formatCard('As')).toBe('A<:suit_spade:100>');
    expect(formatCard('Kh')).toBe('K<:suit_heart:101>');
    expect(formatCommunityCards(['As', 'Td'])).toBe('A<:suit_spade:100>  T<:suit_diamond:102>  ??  ??  ??');
  });

  it('renders board payload with turn_arrow, chip, hourglass, and action emojis', () => {
    setEmojiMap({
      turn_arrow: '<a:turn_arrow:10>',
      chip: '<a:chip:11>',
      hourglass: '<a:hourglass:12>',
      act_raise: '<:act_raise:13>',
      act_fold: '<:act_fold:14>',
      act_check: '<:act_check:15>',
      act_allin: '<a:act_allin:16>',
    });

    const payload = buildBoardPayload({
      table: {
        id: 't1',
        table_number: 1,
        status: 'playing',
        turn_timeout_sec: 30,
      },
      players: [],
      handRow: { id: 'h1', state_version: 2, turn_deadline_at: 1700000100 },
      runtime: {
        handNumber: 1,
        recentActions: ['<@u1>: Raise to 60', '<@u2>: Fold'],
        seatToTp: {
          0: { discord_user_id: 'u1' },
          1: { discord_user_id: 'u2' },
        },
        hand: {
          seats: ['0', '1'],
          dealerSeat: '0',
          sbSeat: '0',
          bbSeat: '1',
          communityCards: ['As'],
          stacks: { 0: 940, 1: 980 },
          contributions: { 0: 60, 1: 20 },
          totalContributions: { 0: 60, 1: 20 },
          playerStatuses: { 0: 'active', 1: 'folded' },
          bettingState: {
            currentSeat: '0',
            currentBet: 60,
            minRaiseIncrement: 40,
            bigBlind: 20,
            stacks: { 0: 940, 1: 980 },
            contributions: { 0: 60, 1: 20 },
            statuses: { 0: 'active', 1: 'folded' },
            actedSeats: new Set(['1']),
            lockedSeats: new Set(),
            lastFullRaiseAt: 60,
          },
        },
      },
    });

    expect(payload.content).toContain('<a:turn_arrow:10> <@u1>');
    expect(payload.content).toContain('<a:chip:11>');
    expect(payload.content).toContain('<a:hourglass:12> <t:1700000100:R>');
    expect(payload.content).toContain('<:act_raise:13> <@u1>: Raise to 60');
    expect(payload.content).toContain('<:act_fold:14> <@u2>: Fold');
    expect(getEmoji('chip')).toBe('<a:chip:11>');

    const row1Buttons = payload.components[0].toJSON().components;
    expect(row1Buttons[0].label).toBe('Fold');
    expect(row1Buttons[0].emoji).toEqual({ id: '14', name: 'act_fold', animated: false });
    expect(row1Buttons[1].label).toBe('Check');
    expect(row1Buttons[1].emoji).toEqual({ id: '15', name: 'act_check', animated: false });
    expect(row1Buttons[2].label).toBe('Raise');
    expect(row1Buttons[2].emoji).toEqual({ id: '13', name: 'act_raise', animated: false });
    expect(row1Buttons[3].label).toBe('All-in');
    expect(row1Buttons[3].emoji).toEqual({ id: '16', name: 'act_allin', animated: true });
    expect(row1Buttons[4].label).toBe('View Cards');
  });
});

