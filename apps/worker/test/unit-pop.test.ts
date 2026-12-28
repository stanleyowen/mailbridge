import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { createEngine } from '../src/engine.ts';
import type { Gmail } from '../src/gmail.ts';
import { loginError, receivedAt } from '../src/pop.ts';
import type { Store } from '../src/store.ts';

test('an IMAP account keeps its key, or every mailbox would start over', () => {
  const e = createEngine({ store: {} as Store, gmail: {} as Gmail, hashKey: Buffer.alloc(32) });
  const live = createHmac('sha256', Buffer.alloc(32)).update('["source","id","mail.a.com","u"]').digest('hex').slice(0, 32);
  assert.equal(e.sourceKey('id', 'mail.a.com', 'u').toString('hex'), live);
  assert.notEqual(e.sourceKey('id', 'mail.a.com', 'u', true).toString('hex'), live);
});

test('a busy server is not mistaken for a wrong password', () => {
  for (const t of ['[IN-USE] Do you have another POP session running?', '[LOGIN-DELAY] minimum time between mail checks', '[SYS/TEMP] try later', 'maildrop already locked: mailbox is locked', 'Mailbox in use', 'Too many connections', 'temporarily unavailable'])
    assert.equal(loginError(t).kind, 'service', t);
  for (const t of ['[AUTH] Authentication failed.', 'invalid password', 'Unable to log on', 'Authentication failed, please try again', '', '[AUTH] too many mistakes'])
    assert.equal(loginError(t).kind, 'login', t);
});

test('the date comes from the server that received the message, not from the sender', () => {
  const date = 'Date: Mon, 1 Jan 2001 10:00:00 +0000\r\n';
  const got = 'Received: from a by b (x; y)\r\n\tfor <u@b>; Mon, 28 Dec 2026 10:00:00 +0800 (CST)\r\nReceived: from c by a; Sun, 27 Dec 2026 10:00:00 +0000\r\n';
  assert.equal(receivedAt(got + date).toISOString(), '2026-12-28T02:00:00.000Z');
  assert.equal(receivedAt(date).getUTCFullYear(), 2001);
  assert.equal(receivedAt(`Received: nonsense\r\n${date}`).getUTCFullYear(), 2001);
  assert.ok(receivedAt('Subject: x\r\n').getTime() > Date.now()); // unknown counts as new
});
