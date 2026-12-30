/** The api and worker with a stand-in Google that approves everything. For trying the website: npm run dev:up, npm run site, npm run dev -w @mailbridge/web */
import { randomBytes } from 'node:crypto';
import { createPool } from '@mailbridge/core/db';
import { createGoogle } from '../apps/api/src/google.ts';
import { buildServer } from '../apps/api/src/server.ts';
import { createApiStore } from '../apps/api/src/store.ts';
import { fakeGoogle, PICTURE } from '../apps/api/test/fake-google.ts';
import { COURIER_PEM, courierKey, startCourier, TOKEN } from '../apps/courier/test/helpers.ts';
import { createCourierClient } from '../apps/worker/src/courier.ts';
import { createEngine } from '../apps/worker/src/engine.ts';
import { createGmail } from '../apps/worker/src/gmail.ts';
import { createSourceOpener } from '../apps/worker/src/source.ts';
import { createStore } from '../apps/worker/src/store.ts';
import { createWorker } from '../apps/worker/src/worker.ts';
import { createDb, dovecotSource, IMAP, PRIVATE_KEY, PUBLIC_KEY, sealingKey, unwrapperFrom } from '../apps/worker/test/helpers.ts';

const g = await fakeGoogle({ sub: 'you', email: 'you@gmail.com', picture: PICTURE });
const db = await createDb();
const urls = { userInfoUrl: `${g.url}/userinfo`, tokenUrl: `${g.url}/token`, revokeUrl: `${g.url}/revoke` };
const app = buildServer({ origin: 'http://localhost:5173', apiOrigin: 'http://localhost:8787', sealingKey, sealingKeyPem: PUBLIC_KEY, appPasswords: { sealingKey: courierKey, pem: COURIER_PEM }, store: createApiStore(createPool(db.apiUrl), randomBytes(32)),
  google: createGoogle({ clientId: 'client', clientSecret: 's', redirectUri: 'http://localhost:8787/callback', authUrl: `${g.url}/auth`, fetch: g.fetch, picturesFrom: 0, ...urls }) });
const store = createStore(createPool(db.workerUrl)); const gmail = createGmail({ clientId: 'c', clientSecret: 's', apiUrl: g.url, ...urls });
const courier = await startCourier(db.courierUrl);
const worker = createWorker({ store, gmail, courier: createCourierClient({ url: courier.url, token: TOKEN }), engine: createEngine({ store, gmail, hashKey: Buffer.alloc(32) }), open: createSourceOpener(await dovecotSource()), unwrapper: await unwrapperFrom(PRIVATE_KEY), pollSeconds: 5, popPollSeconds: 5, pushWaitMs: 5000 });
await worker.start();
await app.listen({ host: '127.0.0.1', port: 8787 });
console.log('ready. Any mailbox address works; its password is "dev". Gmail app password: ' + IMAP.appPassword);
process.once('SIGINT', async () => { await worker.stop(); await courier.stop(); await app.close(); g.close(); process.exit(0); });
process.once('SIGTERM', () => process.kill(process.pid, 'SIGINT'));
