import { describe, expect, it, vi } from 'vitest';
import * as handler from '../src/modules/gt-billboard/handler.js';

const USER = '200000000000000001';

describe('GT billboard disabled state', () => {
  it('does not register billboard slash commands while the feature is disabled', () => {
    expect(handler.commands).toEqual([]);
  });

  it('replies clearly when a button from an existing public billboard is used', async () => {
    const interaction = {
      customId: 'gtb:world:old-billboard',
      user: { id: USER },
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      reply: vi.fn(),
    };

    expect(await handler.handleComponent(interaction, {}, null)).toBe(true);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({
      content: expect.stringContaining('temporarily unavailable'), ephemeral: true,
    }));
  });
});
