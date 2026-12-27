/** A worker in its own process, so tests can kill or freeze it. */
import { createPool } from '@mailbridge/core/db';
import { createEngine } from '../src/engine.ts';
import { createGmail } from '../src/gmail.ts';
import { createSourceOpener } from '../src/source.ts';
import { createStore } from '../src/store.ts';
import { createWorker } from '../src/worker.ts';
import { dovecotSource, unwrapperFrom } from './helpers.ts';

const e = process.env as Record<string, string>;
const store = createStore(createPool(e.DB!, 10), { leaseSeconds: 3, sendingSeconds: 4, retrySpeedup: 60 });
const gmail = createGmail({ clientId: 'c', clientSecret: 's', apiUrl: e.GMAIL!, tokenUrl: `${e.GMAIL}/token` });
const worker = createWorker({
  store, engine: createEngine({ store, gmail, hashKey: Buffer.alloc(32, 1), deliveryTimeoutMs: 3000 }), open: createSourceOpener(await dovecotSource()),
  log: (ev, f) => { if (ev !== 'copied') console.log(`#   ${ev} ${JSON.stringify(f)}`); },
  revoke: gmail.revoke, unwrapper: await unwrapperFrom(e.KEY!), heartbeatMs: 700, tickMs: 100, pollSeconds: 1, pushWaitMs: 1000, perHost: Number(e.PER_HOST ?? 200), concurrency: 1000,
});
process.on('SIGTERM', () => void worker.stop().then(() => process.exit(0)));
await worker.start();
process.send?.('ready');
process.on('message', () => process.send?.({ rss: process.memoryUsage().rss, ...worker.stats() }));
