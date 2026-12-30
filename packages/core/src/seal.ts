/**
 * Sealed secrets: anyone with the public key can lock one, only the holder of
 * the private key (Google KMS, or a local key when self-hosting) can open it.
 *
 *   random AES-256-GCM key --> encrypts the secret, bound to its context
 *   RSA-OAEP public key    --> encrypts that AES key
 *
 * Uses only Web Crypto, so the same file runs in the browser and in Node.
 * Format: mb1.<keyId>.<wrapped key>.<iv>.<ciphertext>, each part base64url.
 */
const VERSION = 'mb1';
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
/** Hides the exact length of the secret. */
const PAD_TO = 256;

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export type Purpose = 'mailbox' | 'gmail-token' | 'gmail-app-password';
/** Who and what a secret belongs to. Opening it with any other context fails. */
export interface SealContext { purpose: Purpose; userId: string }

export interface SealingKey { keyId: string; publicKey: CryptoKey }
export interface KeyUnwrapper { unwrap(keyId: string, wrapped: Uint8Array): Promise<Uint8Array> }

export class SealError extends Error {}

const aad = (keyId: string, c: SealContext) => enc.encode(JSON.stringify([VERSION, keyId, c.purpose, c.userId]));

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new SealError('invalid encoding');
  const bin = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function importSealingKey(keyId: string, spkiPem: string): Promise<SealingKey> {
  const der = Uint8Array.from(atob(spkiPem.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  return { keyId, publicKey: await crypto.subtle.importKey('spki', der, RSA, false, ['encrypt']) };
}

export async function seal(key: SealingKey, context: SealContext, value: unknown): Promise<string> {
  let json = JSON.stringify(value);
  const over = enc.encode(json).length % PAD_TO;
  if (over) json += ' '.repeat(PAD_TO - over); // JSON.parse ignores trailing spaces
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const [ct, wrapped] = await Promise.all([
      crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(key.keyId, context) }, aes, enc.encode(json)),
      crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key.publicKey, raw),
    ]);
    return [VERSION, toBase64Url(enc.encode(key.keyId)), toBase64Url(new Uint8Array(wrapped)), toBase64Url(iv), toBase64Url(new Uint8Array(ct))].join('.');
  } finally {
    raw.fill(0);
  }
}

/** Whether this looks like something sealed for keyId. Proves nothing about its contents. */
export function looksSealed(v: unknown, keyId: string): v is string {
  return typeof v === 'string' && v.length <= 4096 && /^mb1(\.[A-Za-z0-9_-]+){4}$/.test(v)
    && v.split('.')[1] === toBase64Url(enc.encode(keyId));
}

export async function openSealed(unwrapper: KeyUnwrapper, context: SealContext, sealed: string): Promise<unknown> {
  const parts = sealed.split('.');
  if (parts.length !== 5 || parts[0] !== VERSION) throw new SealError('unknown format');
  const [keyIdRaw, wrapped, iv, ct] = parts.slice(1).map(fromBase64Url) as [Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>];
  const keyId = dec.decode(keyIdRaw);
  const raw = Uint8Array.from(await unwrapper.unwrap(keyId, wrapped));
  try {
    const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(keyId, context) }, aes, ct);
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new SealError('could not open sealed secret'); // never include details
  } finally {
    raw.fill(0);
  }
}

/** Opens with a private key held in memory. For self-hosting and tests. */
export function localUnwrapper(keys: Record<string, CryptoKey>): KeyUnwrapper {
  return {
    async unwrap(keyId, wrapped) {
      const key = Object.hasOwn(keys, keyId) ? keys[keyId] : undefined;
      if (!key) throw new SealError('unknown key');
      try {
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, Uint8Array.from(wrapped)));
      } catch {
        throw new SealError('could not unwrap key');
      }
    },
  };
}

/**
 * Remembers unwrapped keys for a while, so a check every minute does not mean
 * a KMS call every minute. The TTL is also how long syncing can continue after
 * the KMS key is disabled, so keep it short.
 */
export function cachingUnwrapper(inner: KeyUnwrapper, ttlMs = 3_600_000, max = 20_000, now: () => number = Date.now): KeyUnwrapper {
  const cache = new Map<string, { key: Uint8Array; until: number }>();
  const drop = (id: string) => { cache.get(id)?.key.fill(0); cache.delete(id); };
  return {
    async unwrap(keyId, wrapped) {
      const id = `${keyId}.${toBase64Url(wrapped)}`;
      const hit = cache.get(id);
      if (hit && hit.until > now()) return hit.key.slice();
      if (hit) drop(id);
      const key = await inner.unwrap(keyId, wrapped);
      for (const [k, v] of cache) { if (v.until > now() && cache.size < max) break; drop(k); }
      cache.set(id, { key: key.slice(), until: now() + ttlMs });
      return key;
    },
  };
}
