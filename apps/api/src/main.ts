import { readFileSync } from 'node:fs';
import { log, quietCrashes, secret, secretBytes, setting } from '@mailbridge/core/config';
import { createPool } from '@mailbridge/core/db';
import { importSealingKey } from '@mailbridge/core/seal';
import { createGoogle } from './google.ts';
import { buildServer } from './server.ts';
import { createApiStore } from './store.ts';

quietCrashes();
const origin = setting('ORIGIN');
const apiOrigin = setting('API_ORIGIN');
const early = (process.env.EARLY_ACCESS ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
const pem = readFileSync(setting('SEALING_PUBLIC_KEY_FILE'), 'utf8');
const pool = createPool(secret('DATABASE_URL'), 10);
const store = createApiStore(pool, secretBytes('LIMIT_KEY'));
const header = process.env.CLIENT_IP_HEADER?.toLowerCase();
const app = buildServer({
  origin, apiOrigin, earlyAccess: new Set(early), store, log, sealingKey: await importSealingKey(setting('SEALING_KEY_ID'), pem), sealingKeyPem: pem,
  google: createGoogle({ clientId: setting('GOOGLE_CLIENT_ID'), clientSecret: secret('GOOGLE_CLIENT_SECRET'), redirectUri: `${apiOrigin}/callback` }),
  ...(header ? { clientIpHeader: header } : {}),
});
const cleanup = setInterval(() => void store.cleanup().catch(() => log('cleanup_failed')), 600_000);
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { clearInterval(cleanup); void app.close().then(() => pool.end()); });
await app.listen({ host: setting('HOST', '127.0.0.1'), port: Number(setting('PORT', '8787')) });
log('api_started');
