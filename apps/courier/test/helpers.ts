/** A courier with its own key, and Dovecot in the place of Gmail. */
import { generateKeyPairSync } from 'node:crypto';
import { createPool } from '@mailbridge/core/db';
import { importSealingKey, localUnwrapper, seal } from '@mailbridge/core/seal';
import { dovecotSource, IMAP } from '../../worker/test/helpers.ts';
import { createBoxOpener, type OpenBox } from '../src/box.ts';
import { createCourier, type CourierOptions } from '../src/courier.ts';
import { createCourierStore } from '../src/store.ts';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'der' } });
export const COURIER_PEM = pair.publicKey;
export const courierKey = await importSealingKey('courier-test', pair.publicKey);
const unwrapper = localUnwrapper({ 'courier-test': await crypto.subtle.importKey('pkcs8', Uint8Array.from(pair.privateKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']) });
export const TOKEN = 'a-token-only-worker-and-courier-know';
export const appSecret = (userId: string, address: string, password: string = IMAP.appPassword) => seal(courierKey, { purpose: 'gmail-app-password', userId }, { address, password });

/** Dovecot has one password for everybody; app passwords must have 16 letters. */
export async function dovecotBox(): Promise<OpenBox> {
  const open = createBoxOpener(await dovecotSource());
  return (s) => open({ ...s, password: s.password === IMAP.appPassword ? IMAP.password : s.password });
}
export async function startCourier(databaseUrl: string, o: Partial<CourierOptions> = {}) {
  const pool = createPool(databaseUrl, 5);
  const courier = createCourier({ store: createCourierStore(pool), unwrapper, open: await dovecotBox(), token: TOKEN, tryMs: 50, ...o });
  const url = `http://127.0.0.1:${await courier.start(0, '127.0.0.1')}`;
  return { url, pool, async stop() { await courier.stop(); await pool.end(); } };
}
