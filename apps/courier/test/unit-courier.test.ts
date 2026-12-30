import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseAppPassword } from '@mailbridge/core/app-password';
import { parseGmailAppSecret } from '@mailbridge/core/validate';
import { sentAt } from '../src/courier.ts';

test('only app passwords are accepted, not real ones', () => {
  assert.equal(parseAppPassword('abcd efgh ijkl mnop'), 'abcdefghijklmnop'); assert.equal(parseAppPassword(' ABCDefghijklmnop '), 'abcdefghijklmnop');
  for (const bad of ['', 'hunter2', 'correct horse battery', 'abcdefghijklmno1', 'abcdefghijklmnopq', null, 5]) assert.throws(() => parseAppPassword(bad), String(bad));
  assert.throws(() => parseGmailAppSecret({ address: 'nobody', password: 'abcdefghijklmnop' }));
  assert.throws(() => parseGmailAppSecret({ address: 'a@gmail.com\r\nX', password: 'abcdefghijklmnop' }));
});
test('the date comes from the message, unless it makes no sense', () => {
  const at = (h: string) => sentAt(Buffer.from(`${h}\r\n\r\nDate: Mon, 1 Jan 2001 00:00:00 +0000\r\n`))?.toISOString();
  assert.equal(at('Subject: x\r\nDate: Mon, 21 Dec 2026 10:00:00 +0800 (CST)'), '2026-12-21T02:00:00.000Z');
  for (const h of ['Subject: x', 'Date: soon', 'Date: Mon, 21 Dec 2099 10:00:00 +0800', 'Date: ']) assert.equal(at(h), undefined, h);
});
test('nothing in the courier can read, search or delete mail', () => {
  const code = ['box', 'courier', 'main', 'store'].map((f) => readFileSync(new URL(`../src/${f}.ts`, import.meta.url), 'utf8')).join('\n');
  const used = new Set([...code.matchAll(/\bclient\.(\w+)/g)].map((m) => m[1]!));
  assert.deepEqual([...used].sort(), ['append', 'close', 'connect', 'logout', 'mailboxCreate', 'on', 'usable']);
  assert.equal(code.match(/imap\.gmail\.com/g)?.length, 1);
});
