import { writeFileSync } from 'node:fs';
import { log, quietCrashes, secret, secretBytes, setting } from '@mailbridge/core/config';
import { createPool } from '@mailbridge/core/db';
import { cachingUnwrapper, localUnwrapper } from '@mailbridge/core/seal';
import { createCourierClient } from './courier.ts';
import { createEngine } from './engine.ts';
import { createGmail } from './gmail.ts';
import { createSourceOpener } from './source.ts';
import { createStore } from './store.ts';
import { createWorker } from './worker.ts';

quietCrashes();
const der = Buffer.from(secret('SEALING_PRIVATE_KEY').replace(/-----[^-]+-----|\s/g, ''), 'base64');
const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
der.fill(0);
const pool = createPool(secret('DATABASE_URL'), 10);
const store = createStore(pool);
const gmail = createGmail({ clientId: setting('GOOGLE_CLIENT_ID'), clientSecret: secret('GOOGLE_CLIENT_SECRET') });
const worker = createWorker({
  store, log, gmail, open: createSourceOpener(),
  ...(process.env.COURIER_URL ? { courier: createCourierClient({ url: process.env.COURIER_URL, token: secret('COURIER_TOKEN') }) } : {}),
  engine: createEngine({ store, gmail, hashKey: secretBytes('HASH_KEY') }),
  unwrapper: cachingUnwrapper(localUnwrapper({ [setting('SEALING_KEY_ID')]: key })),
});
// The health check looks at the age of this file.
const beat = setInterval(() => { if (worker.stats().alive) writeFileSync('/tmp/alive', ''); }, 5_000);
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { clearInterval(beat); void worker.stop().then(() => pool.end()); });
await worker.start();
