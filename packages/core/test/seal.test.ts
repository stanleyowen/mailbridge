import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cachingUnwrapper, importSealingKey, localUnwrapper, openSealed, seal, SealError, toBase64Url, type SealContext } from '../src/seal.ts';

const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
const pem = `-----BEGIN PUBLIC KEY-----\n${Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')}\n-----END PUBLIC KEY-----`;
const key = await importSealingKey('k/1', pem);
const unwrapper = localUnwrapper({ 'k/1': pair.privateKey });
const alice: SealContext = { purpose: 'mailbox', userId: 'alice' };
const secret = { host: 'mail.a.com', password: 'pässwörd 密碼 "quoted"' };

test('round trip', async () => {
  assert.deepEqual(await openSealed(unwrapper, alice, await seal(key, alice, secret)), secret);
});
test('another user or purpose cannot open it', async () => {
  const s = await seal(key, alice, secret);
  await assert.rejects(openSealed(unwrapper, { ...alice, userId: 'bob' }, s), SealError);
  await assert.rejects(openSealed(unwrapper, { ...alice, purpose: 'gmail-token' }, s), SealError);
});
test('any change is detected', async () => {
  const parts = (await seal(key, alice, secret)).split('.');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!; const flipped = (p[3] === 'A' ? 'B' : 'A');
    const bad = parts.with(i, p.slice(0, 1) + flipped + p.slice(2)).join('.');
    if (bad !== parts.join('.')) await assert.rejects(openSealed(unwrapper, alice, bad), SealError, `part ${i}`);
  }
  await assert.rejects(openSealed(unwrapper, alice, 'nonsense'), SealError);
});
test('contents and exact length do not show', async () => {
  const a = await seal(key, alice, { password: 'x' }); const b = await seal(key, alice, { password: 'x'.repeat(60) });
  assert.equal(a.length, b.length); assert.notEqual(a, await seal(key, alice, { password: 'x' }));
  assert.ok(!Buffer.from(a.split('.')[4]!, 'base64url').includes('password'));
});
test('cache saves calls, expires, and never hands out its own copy', async () => {
  let calls = 0; let now = 0;
  const c = cachingUnwrapper({ async unwrap() { calls++; return new Uint8Array(32).fill(7); } }, 100, 2, () => now);
  const w = (n: number) => new Uint8Array([n]);
  (await c.unwrap('k', w(1))).fill(0); (await c.unwrap('k', w(1))).fill(0);
  assert.equal((await c.unwrap('k', w(1)))[0], 7); assert.equal(calls, 1);
  now = 101; await c.unwrap('k', w(1)); assert.equal(calls, 2);
  await c.unwrap('k', w(2)); await c.unwrap('k', w(3)); await c.unwrap('k', w(3)); assert.equal(calls, 4);
  assert.ok(toBase64Url(w(1)));
});
