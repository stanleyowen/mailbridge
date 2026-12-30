import { createHmac } from 'node:crypto';
import { SyncError } from './errors.ts';
import type { Gmail } from './gmail.ts';
import type { MessageInfo, Source } from './source.ts';
import type { Lease, Mailbox, Store } from './store.ts';

/** Numbers looked at per request, and messages copied before others get a turn. */
const WINDOW = 500;
const BATCH = 100;
const DAY_MS = 86_400_000;
const RESYNC_DAYS = 30; // as long as delivered hashes are kept
/** Mail servers keep whole seconds and their clocks can be slow. Copying a little too much beats losing mail. */
const CLOCK_SLACK_MS = 120_000;
/** Mail received before this belongs to the time before the user joined. */
const joinedAt = (m: Mailbox) => m.created_at.getTime() - m.include_days * DAY_MS - CLOCK_SLACK_MS;

export interface EngineDeps { store: Store; gmail: Gmail; hashKey: Buffer; now?: () => number; deliveryTimeoutMs?: number }
/** reopen: a download was cut short, so this connection can't be used again. */
export interface CheckResult { copied: number; more: boolean; reopen: boolean }

export function createEngine({ store, gmail, hashKey, now = Date.now, deliveryTimeoutMs = 120_000 }: EngineDeps) {
  // Includes time and size, so a sender can't hide later mail by reusing a Message-ID.
  const messageKey = (m: Mailbox, i: MessageInfo) =>
    createHmac('sha256', hashKey).update(JSON.stringify([m.id, i.messageId, i.receivedAt.getTime(), i.size])).digest().subarray(0, 16);

  /** Mail from before this is not copied on the first check, or after the server renumbered its mailbox. */
  const startDate = (m: Mailbox) => new Date(m.uidvalidity === null ? joinedAt(m) : Math.max(joinedAt(m), now() - RESYNC_DAYS * DAY_MS));

  /** Where to start in those cases. */
  async function startingPoint(m: Mailbox, src: Source): Promise<number> {
    const next = await src.uidNext();
    if (m.uidvalidity === null && m.include_days === 0) return next - 1;
    return ((await src.firstSince(startDate(m))) ?? next) - 1;
  }

  return {
    /** Recognises an account without storing its server or username. */
    sourceKey: (mailboxId: string, host: string, username: string, pop = false) => // the IMAP form must never change, or every mailbox starts over
      createHmac('sha256', hashKey).update(JSON.stringify(['source', mailboxId, host, username, ...(pop ? ['pop'] : [])])).digest().subarray(0, 16),

    /**
     * One pass over a mailbox. Throws SyncError if the pass could not finish.
     * `signal` stops at once; `draining` stops after the message being sent.
     * `to` is the way into Gmail, and `access` what it needs: a refresh token, or an address for the courier.
     */
    async check(m: Mailbox, lease: Lease, src: Source, access: string, signal: AbortSignal, draining = () => false, to: Pick<Gmail, 'deliver' | 'ensureLabel' | 'labelsByName' | 'timeoutMs'> = gmail): Promise<CheckResult> {
      await src.prepare?.((ids) => store.numberPop(m, lease, startDate(m),
        ids.map((id) => createHmac('sha256', hashKey).update(JSON.stringify(['uidl', m.id, id])).digest().subarray(0, 16))));
      const v = src.uidValidity;
      let labelId = to.labelsByName ? m.label_name : m.label_id;
      if (m.label_name && !labelId) {
        labelId = await to.ensureLabel(m.user_id, access, m.label_name, AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
        await store.setLabel(m, lease, labelId);
      }
      let last = m.last_uid;
      const renumbered = m.uidvalidity !== null && m.uidvalidity !== v;
      if (m.uidvalidity !== v) {
        last = await startingPoint(m, src);
        await store.setPosition(m, lease, v, last);
      }
      const notBefore = joinedAt(m);
      let copied = 0;

      /** False if this message failed on its own account; others can continue. */
      async function send(uid: number, key: Buffer, seen: boolean): Promise<boolean> {
        const slow = AbortSignal.timeout(to.timeoutMs ?? deliveryTimeoutMs);
        const either = AbortSignal.any([signal, slow]);
        try {
          const content = await src.download(uid).catch(() => { throw new SyncError('message', 'source_read_failed'); });
          if (!content) { await store.forget(m, v, uid); return true; } // deleted at the source meanwhile
          try {
            const labelIds = ['INBOX', ...(seen ? [] : ['UNREAD']), ...(labelId ? [labelId] : [])];
            await to.deliver(m.user_id, access, { content, labelIds }, either);
          } finally {
            content.destroy();
          }
        } catch (e) {
          const err = signal.aborted ? new SyncError('service', 'stopped')
            : slow.aborted ? new SyncError('message', 'delivery_timeout')
            : e instanceof SyncError ? e : new SyncError('service', 'unexpected');
          await store.postpone(m, v, uid, err);
          if (err.code === 'gmail_label_missing') await store.setLabel(m, lease, null);
          if (err.kind === 'message') return false;
          throw err;
        }
        await store.delivered(m, v, uid, key);
        copied++;
        return true;
      }

      for (const r of await store.dueRetries(m, v)) {
        if (draining()) return { copied, more: true, reopen: true };
        const [info] = await src.list(r.uid, r.uid);
        if (!info) { await store.forget(m, v, r.uid); continue; }
        if (await store.beginRetry(m, lease, v, r) && !await send(r.uid, r.message_key, info.seen)) return { copied, more: true, reopen: true };
      }

      const next = await src.uidNext();
      while (last < next - 1) {
        const to = Math.min(last + WINDOW, next - 1);
        const infos = await src.list(last + 1, to);
        const keys = infos.map((i) => messageKey(m, i));
        const known = await store.alreadyDelivered(m, keys);
        for (const [n, info] of infos.entries()) {
          signal.throwIfAborted();
          if (draining()) return { copied, more: true, reopen: true };
          if (copied >= BATCH) return { copied, more: true, reopen: false };
          const key = keys[n]!;
          const old = src.isOld ? src.isOld(info) : (renumbered || m.include_days > 0) && info.receivedAt.getTime() < notBefore;
          if (old || known.has(key.toString('hex'))) continue;
          await store.begin(m, lease, v, info.uid, key);
          if (!await send(info.uid, key, info.seen)) return { copied, more: true, reopen: true };
        }
        await store.skipTo(m, lease, to);
        last = to;
      }
      return { copied, more: false, reopen: false };
    },
  };
}
export type Engine = ReturnType<typeof createEngine>;
