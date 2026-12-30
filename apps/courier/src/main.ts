import { writeFileSync } from 'node:fs';
import { log, quietCrashes, secret, setting } from '@mailbridge/core/config';
import { createPool } from '@mailbridge/core/db';
import { localUnwrapper } from '@mailbridge/core/seal';
import { createBoxOpener } from './box.ts';
import { createCourier } from './courier.ts';
import { createCourierStore } from './store.ts';

quietCrashes();
const der = Buffer.from(secret('COURIER_PRIVATE_KEY').replace(/-----[^-]+-----|\s/g, ''), 'base64');
const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
der.fill(0);
const pool = createPool(secret('DATABASE_URL'), 5);
const courier = createCourier({ store: createCourierStore(pool), open: createBoxOpener(), unwrapper: localUnwrapper({ [setting('COURIER_KEY_ID')]: key }), token: secret('COURIER_TOKEN'), log });
// The health check looks at the age of this file.
const beat = setInterval(() => { if (courier.alive()) writeFileSync('/tmp/alive', ''); }, 5_000);
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { clearInterval(beat); void courier.stop().then(() => pool.end()); });
await courier.start(Number(setting('PORT', '8790')), setting('HOST', '127.0.0.1'));
log('courier_started');
