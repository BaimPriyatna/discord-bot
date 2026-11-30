import { setMessageId } from './persistence.js';
import { buildPayload } from './messages.js';

const UNKNOWN_MESSAGE = 10008;

/**
 * Keeps one public message per auction up to date by EDITING it (never spamming new ones).
 * Edits for one auction are serialized. If the message was deleted, a replacement is posted and
 * its id stored. The very first lobby message is created by the /auction reply itself, so a
 * `lobby` event without a message id is ignored.
 */
export function createDiscordNotifier({ client, db, getRunner }) {
  const chains = new Map();

  async function render(id, event) {
    const view = getRunner().getView(id, null);
    if (!view) return;
    if (!view.messageId && event === 'lobby') return;

    const channel = await client.channels.fetch(view.channelId).catch(() => null);
    if (!channel || !channel.messages) return;

    const payload = buildPayload(view);

    if (view.messageId) {
      try {
        await channel.messages.edit(view.messageId, payload);
        return;
      } catch (err) {
        if (err?.code !== UNKNOWN_MESSAGE) throw err;
      }
    }

    const sent = await channel.send(payload);
    setMessageId(db, id, sent.id);
  }

  return {
    update(id, event) {
      const previous = chains.get(id) ?? Promise.resolve();
      const next = previous
        .then(() => render(id, event))
        .catch(err => console.error(`[auction] could not update message for ${id}:`, err));
      chains.set(id, next);
      return next;
    },
  };
}
