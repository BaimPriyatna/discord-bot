import { setMessageId } from './persistence.js';
import { buildPayload } from './messages.js';

const UNKNOWN_MESSAGE = 10008;
const MISSING_PERMISSIONS = 50013;
const TERMINAL = new Set(['settled', 'cancelled']);

/**
 * Keeps one public message per auction up to date by EDITING it (never spamming new ones).
 * Edits for one auction are serialized. If the message was deleted, a replacement is posted and
 * its id stored. The very first lobby message is created by the /auction reply itself, so a
 * `lobby` event without a message id is ignored.
 *
 * With a `boardRenderer` the board is attached as board.png (the renderer only redraws when the
 * visual state changed); if rendering fails or is unavailable the text board is used instead.
 */
export function createDiscordNotifier({ client, db, getRunner, boardRenderer = null }) {
  const chains = new Map();

  async function renderImage(view) {
    if (!boardRenderer || view.kind !== 'auction' || view.status === 'cancelled') return null;
    try {
      return await boardRenderer.render(view);
    } catch (err) {
      console.error(`[auction] board render failed for ${view.id}, using the text board:`, err);
      return null;
    }
  }

  async function render(id, event) {
    const view = getRunner().getView(id, null);
    if (!view) return;
    if (!view.messageId && event === 'lobby') return;

    const channel = await client.channels.fetch(view.channelId).catch(() => null);
    if (!channel || !channel.messages) return;

    const boardImage = await renderImage(view);
    const payload = buildPayload(view, { boardImage });
    const textPayload = () => ({ ...buildPayload(view), attachments: [] });

    if (view.messageId) {
      try {
        // `attachments: []` replaces the previous board.png instead of piling attachments up
        await channel.messages.edit(view.messageId, { ...payload, attachments: [] });
        return;
      } catch (err) {
        if (boardImage && err?.code === MISSING_PERMISSIONS) {
          // Missing Attach Files must not freeze the auction board at its lobby state.
          await channel.messages.edit(view.messageId, textPayload());
          return;
        }
        if (err?.code !== UNKNOWN_MESSAGE) throw err;
      }
    }

    let sent;
    try {
      sent = await channel.send(payload);
    } catch (err) {
      if (!boardImage || err?.code !== MISSING_PERMISSIONS) throw err;
      sent = await channel.send(textPayload());
    }
    setMessageId(db, id, sent.id);
  }

  return {
    update(id, event) {
      const previous = chains.get(id) ?? Promise.resolve();
      const next = previous
        .then(() => render(id, event))
        .catch(err => console.error(`[auction] could not update message for ${id}:`, err))
        .finally(() => {
          if (boardRenderer && TERMINAL.has(getRunner().getView(id, null)?.status)) boardRenderer.forget(id);
        });
      chains.set(id, next);
      return next;
    },
  };
}
