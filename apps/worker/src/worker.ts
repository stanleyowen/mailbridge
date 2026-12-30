import { randomUUID } from 'node:crypto';
import { openSealed, type KeyUnwrapper } from '@mailbridge/core/seal';
import { parseGmailSecret, parseMailboxSecret, POP_PORT } from '@mailbridge/core/validate';
import type { Courier } from './courier.ts';
import type { Engine } from './engine.ts';
import { SyncError } from './errors.ts';
import type { Gmail } from './gmail.ts';
import type { OpenSource, Source } from './source.ts';
import { SHARDS, type Lease, type Mailbox, type Store } from './store.ts';

export interface WorkerOptions {
  store: Store; engine: Engine; open: OpenSource; unwrapper: KeyUnwrapper;
  gmail: Pick<Gmail, 'owner' | 'revoke'>;
  /** For people who use an app password. */
  courier?: Courier;
  log?: (event: string, fields?: Record<string, string | number>) => void;
  /** Mailboxes handled at once, and connections to any one mail server. */
  concurrency?: number; perHost?: number;
  heartbeatMs?: number; pollSeconds?: number; popPollSeconds?: number; pushWaitMs?: number; tickMs?: number; revokeMs?: number;
}

export function createWorker(o: WorkerOptions) {
  const { store, engine, log = () => {}, concurrency = 400, perHost = 10, heartbeatMs = 8_000, pollSeconds = 60, popPollSeconds = 300, pushWaitMs = 60_000, tickMs = 1_000, revokeMs = 10_000 } = o;
  const id = randomUUID();
  const running = new Map<string, { shard: number; drain: AbortController; stop: AbortController; done: Promise<void> }>();
  const hosts = new Map<string, number>();
  let owned = new Map<number, number>();
  let leaseUntil = 0;
  const giveAway = new Set<number>();
  let stopping = false;
  const timers = new Map<string, NodeJS.Timeout>();
  const active = new Map<string, Promise<void>>();

  const jitter = (s: number) => s * (0.85 + Math.random() * 0.3);
  const backoff = (failures: number, base: number) => jitter(Math.min(base * 2 ** Math.min(failures, 6), 3600));

  function stopRunning(shouldStop: (shard: number) => boolean) {
    for (const r of running.values()) if (shouldStop(r.shard)) r.stop.abort();
  }

  /** Finish the message being sent, then stop. Avoids duplicates on normal shutdowns. */
  function drainRunning(shouldStop: (shard: number) => boolean) {
    for (const r of running.values()) if (shouldStop(r.shard)) r.drain.abort();
  }

  async function heartbeat() {
    const started = performance.now();
    await store.heartbeat(id);
    giveAway.clear();
    const target = Math.ceil(SHARDS / Math.max(1, await store.liveWorkers()));
    let mine = await store.owned(id);
    if (mine.size > target) {
      const extra = [...mine.keys()].slice(target);
      const set = new Set(extra);
      drainRunning((s) => set.has(s));
      const busy = new Set([...running.values()].map((r) => r.shard));
      for (const s of extra) giveAway.add(s); // start nothing new on these
      await store.release(id, extra.filter((s) => !busy.has(s))); // busy ones follow next time
      mine = await store.owned(id);
    } else if (mine.size < target && !stopping) {
      if (await store.claim(id, target - mine.size)) mine = await store.owned(id);
    }
    // A shard lost and won back has a new fence; work under the old one must stop.
    const before = owned;
    owned = mine;
    stopRunning((s) => mine.get(s) !== before.get(s));
    leaseUntil = started + store.leaseSeconds * 1000 * 0.8; // measured from before the update: always the safe side
  }

  async function run(m: Mailbox, lease: Lease, signal: AbortSignal, drain: AbortSignal): Promise<void> {
    const wake = AbortSignal.any([signal, drain]);
    let src: Source | undefined;
    let host: string | undefined;
    let poll = pollSeconds;
    try {
      const sealed = await store.credentials(m);
      if (!sealed) throw new SyncError('service', 'no_credentials');
      const opened = await openSealed(o.unwrapper, { purpose: 'mailbox', userId: m.user_id }, sealed.mailbox);
      let secret;
      try { secret = parseMailboxSecret(opened); } catch { throw new SyncError('service', 'server_not_allowed'); }
      const soon = () => AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
      let access: string; const courier = sealed.method === 'app_password' ? o.courier : undefined;
      // The api can store a Gmail permission or app password but must not be able to choose where mail goes.
      if (sealed.method === 'app_password') {
        if (!courier) throw new SyncError('service', 'courier_unreachable');
        if (!secret.gmailAddress) throw new SyncError('login', 'gmail_address_missing'); // asks for the password again, which locks the address in
        access = secret.gmailAddress;
        await courier.ready(m.user_id, access, soon());
      } else {
        if (!sealed.gmail) throw new SyncError('service', 'no_credentials');
        access = parseGmailSecret(await openSealed(o.unwrapper, { purpose: 'gmail-token', userId: m.user_id }, sealed.gmail)).refreshToken;
        if (secret.gmailSub && secret.gmailSub !== await o.gmail.owner(m.user_id, access, soon())) throw new SyncError('service', 'gmail_account_mismatch');
      }
      const pop = secret.port === POP_PORT;
      if (pop) poll = popPollSeconds;
      const open = hosts.get(secret.host) ?? 0;
      if (open >= perHost) return await store.defer(m, lease, 5 + Math.random() * 10);
      host = secret.host;
      hosts.set(host, open + 1);
      src = await o.open(secret, signal);
      let current: Mailbox | null = await store.bindSource(m, lease, engine.sourceKey(m.id, secret.host, secret.username, pop));
      while (current && current.secret_version === m.secret_version && !wake.aborted) {
        const r = await engine.check(current, lease, src, access, signal, () => drain.aborted, courier);
        if (r.copied) log('copied', { mailbox: m.id, count: r.copied });
        // Coming back for more over the same connection needs no login; a new one has to respect the server's wish.
        const pause = Math.max(r.more ? 0 : jitter(poll), r.more && !r.reopen ? 0 : src.loginDelay ?? 0);
        await store.checked(current, lease, pause);
        // Keep the connection for instant delivery, but leave half the slots for others.
        if (r.reopen) return;
        if (r.more) { current = await store.reload(m.id); continue; }
        if (!src.canPush || (hosts.get(host) ?? 0) > perHost / 2) return;
        await src.waitForMail(pushWaitMs, wake);
        current = await store.reload(m.id);
      }
    } catch (e) {
      if (signal.aborted) return;
      const err = e instanceof SyncError ? e : new SyncError('service', 'unexpected');
      if (err.kind === 'lease') return;
      log('check_failed', { mailbox: m.id, kind: err.kind, code: err.code });
      await store.checkFailed(m, lease, err, Math.max(backoff(m.failures, poll), src?.loginDelay ?? 0)).catch(() => {});
    } finally {
      await src?.close().catch(() => {});
      if (host) hosts.set(host, (hosts.get(host) ?? 1) - 1);
    }
  }

  async function tick() {
    if (performance.now() > leaseUntil) { stopRunning(() => true); return; } // can't prove ownership
    const room = concurrency - running.size;
    if (stopping || room <= 0 || owned.size === 0) return;
    for (const m of await store.due([...owned.keys()], [...running.keys()], room)) {
      const fence = owned.get(m.shard);
      if (fence === undefined || stopping || giveAway.has(m.shard)) continue;
      const stop = new AbortController();
      const drain = new AbortController();
      const done = run(m, { workerId: id, shard: m.shard, fence }, stop.signal, drain.signal).catch(() => {}).finally(() => running.delete(m.id));
      running.set(m.id, { shard: m.shard, drain, stop, done });
    }
  }

  /** People who left: give their Gmail permission back to Google. */
  async function revokeLeavers() {
    for (let r; !stopping && (r = await store.takeRevocation());) {
      const { refreshToken } = parseGmailSecret(await openSealed(o.unwrapper, { purpose: 'gmail-token', userId: r.user_id }, r.sealed));
      await o.gmail.revoke(refreshToken);
      await store.revocationDone(r.user_id);
      log('gmail_revoked');
    }
  }

  /** Runs fn now and then again `ms` after each time it finishes. */
  function every(ms: number, name: string, fn: () => Promise<void>): Promise<void> {
    const once = (): Promise<void> => {
      if (stopping) return Promise.resolve();
      const p = fn().catch(() => log('loop_error', { loop: name })).then(() => {
        if (!stopping) timers.set(name, setTimeout(once, ms));
      });
      active.set(name, p);
      return p;
    };
    return once();
  }

  return {
    id,
    stats: () => ({ shards: owned.size, running: running.size, alive: performance.now() < leaseUntil }),
    async start() {
      await every(3_600_000, 'housekeeping', () => store.housekeeping());
      await every(heartbeatMs, 'heartbeat', heartbeat);
      void every(tickMs, 'tick', tick);
      void every(revokeMs, 'revoke', revokeLeavers);
      log('started', { worker: id, shards: owned.size });
    },
    async stop() {
      stopping = true;
      for (const t of timers.values()) clearTimeout(t);
      await Promise.all(active.values()); // a late heartbeat must not sign us in again
      drainRunning(() => true);
      // Stay within the time the last heartbeat bought us.
      const hard = setTimeout(() => stopRunning(() => true), Math.max(0, Math.min(15_000, leaseUntil - performance.now())));
      await Promise.all([...running.values()].map((r) => r.done));
      clearTimeout(hard);
      await store.leave(id);
      log('stopped', { worker: id });
    },
  };
}
