import { describe, it, expect, vi } from 'vitest';
import { OWNER_ID, LOVERS_ID, ROASTS, OWNER_ROASTS, SELF_ROASTS, SELF_ROAST_OWNER, OWNERS_LOVER, buildRoastMessage } from '../src/modules/roast/roasts.js';
import { commands, handleCommand, handleComponent } from '../src/modules/roast/handler.js';

describe('roast command', () => {
  it('registers /roast with required user option', () => {
    expect(commands).toHaveLength(1);
    expect(commands[0].name).toBe('roast');
    expect(commands[0].options).toHaveLength(1);
    expect(commands[0].options[0].name).toBe('user');
    expect(commands[0].options[0].required).toBe(true);
  });

  it('roasts target user when target is not the owner', () => {
    const msg = buildRoastMessage({
      callerId: '111111111111111111',
      targetId: '222222222222222222',
      rng: () => 0,
    });

    expect(msg).toBe("<@222222222222222222>, your potential is impressive. It's a shame nobody has seen it yet.");
  });

  it('counter-roasts caller when target is the owner', () => {
    const msg = buildRoastMessage({
      callerId: '111111111111111111',
      targetId: OWNER_ID,
      rng: () => 0.1,
    });

    expect(msg).toBe('You came for <@998741553860333678>, but forgot to bring something called a decent argument, <@111111111111111111>.');
  });

  it('uses self_roasting when user targets themselves', () => {
    const msg = buildRoastMessage({
      callerId: '111111111111111111',
      targetId: '111111111111111111',
      rng: () => 0,
    });

    expect(msg).toBe('Wait, <@111111111111111111>... you want me to roast you? Are we really doing this today?');
  });

  it('uses special self_roast_owner when owner targets themselves', () => {
    const ownerSelfMsg = buildRoastMessage({
      callerId: OWNER_ID,
      targetId: OWNER_ID,
      rng: () => 0,
    });

    expect(ownerSelfMsg).toBe(`Wait, <@${OWNER_ID}>? Roast you? I think you accidentally selected the wrong personality.`);
  });

  it('uses aggressive defense when target is owners lover', () => {
    const loversMsg = buildRoastMessage({
      callerId: '111111111111111111',
      targetId: LOVERS_ID,
      rng: () => 0,
    });

    expect(loversMsg).toContain('<@111111111111111111>');
    expect(loversMsg).toContain(`<@${LOVERS_ID}>`);
    expect(loversMsg).toContain(`<@${OWNER_ID}>`);
    expect(loversMsg).toContain("you've got some nerve");
  });

  it('leaves no unreplaced placeholders across all roast templates', () => {
    for (let i = 0; i < ROASTS.length; i++) {
      const msg = buildRoastMessage({
        callerId: '111',
        targetId: '222',
        rng: () => i / ROASTS.length,
      });
      expect(msg).not.toContain('{user}');
      expect(msg).not.toContain('{target}');
      expect(msg).not.toContain('{owner}');
    }

    for (let i = 0; i < OWNER_ROASTS.length; i++) {
      const msg = buildRoastMessage({
        callerId: '111',
        targetId: OWNER_ID,
        rng: () => i / OWNER_ROASTS.length,
      });
      expect(msg).not.toContain('{user}');
      expect(msg).not.toContain('{target}');
      expect(msg).not.toContain('{owner}');
    }

    for (let i = 0; i < SELF_ROASTS.length; i++) {
      const msg = buildRoastMessage({
        callerId: '111',
        targetId: '111',
        rng: () => i / SELF_ROASTS.length,
      });
      expect(msg).not.toContain('{user}');
      expect(msg).not.toContain('{target}');
      expect(msg).not.toContain('{owner}');
    }

    for (let i = 0; i < SELF_ROAST_OWNER.length; i++) {
      const msg = buildRoastMessage({
        callerId: OWNER_ID,
        targetId: OWNER_ID,
        rng: () => i / SELF_ROAST_OWNER.length,
      });
      expect(msg).not.toContain('{user}');
      expect(msg).not.toContain('{target}');
      expect(msg).not.toContain('{owner}');
    }

    for (let i = 0; i < OWNERS_LOVER.length; i++) {
      const msg = buildRoastMessage({
        callerId: '111',
        targetId: LOVERS_ID,
        rng: () => i / OWNERS_LOVER.length,
      });
      expect(msg).not.toContain('{user}');
      expect(msg).not.toContain('{target}');
      expect(msg).not.toContain('{owner}');
    }
  });

  it('handles /roast interaction and ignores other commands', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    // Caller is already cursed, so roasting the owner only sends the roast.
    const mockDb = {
      prepare: vi.fn().mockReturnValue({
        get: vi.fn().mockReturnValue({ is_cursed: 1 }),
        run: vi.fn(),
      }),
      transaction: vi.fn(fn => ({ immediate: () => fn() })),
    };

    await handleCommand({
      commandName: 'poker',
      reply,
    }, mockDb);
    expect(reply).not.toHaveBeenCalled();

    await handleCommand({
      commandName: 'roast',
      guildId: '123456789',
      user: { id: '333333333333333333' },
      options: {
        getUser: () => ({ id: OWNER_ID }),
      },
      reply,
    }, mockDb);

    expect(reply).toHaveBeenCalledTimes(1);
    const payload = reply.mock.calls[0][0];
    expect(typeof payload.content).toBe('string');
    expect(payload.content.length).toBeGreaterThan(0);
    expect(await handleComponent()).toBe(false);
  });
});
