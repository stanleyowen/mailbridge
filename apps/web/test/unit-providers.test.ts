import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHostname } from '@mailbridge/core/net-guard';
import { guess, PROVIDERS } from '../src/providers.ts';

const host = (a: string) => guess(a)?.host;

test('finds the server from the address', () => {
  assert.equal(host('a@yahoo.com.tw'), 'imap.mail.yahoo.com'); assert.equal(host('a@YAHOO.co.uk'), 'imap.mail.yahoo.com');
  assert.equal(host('a@me.com'), 'imap.mail.me.com'); assert.equal(host('a@ms12.hinet.net'), 'ms12.hinet.net');
  assert.equal(host('a@gmx.de'), 'imap.gmx.net'); assert.equal(host('a@qq.com'), 'imap.qq.com');
  assert.equal(host('a@mail.ntust.edu.tw'), 'mail.ntust.edu.tw'); assert.equal(host('a@school.edu'), 'imap.school.edu');
});
test('says nothing until the address is complete', () => {
  for (const a of ['', 'a', 'a@', 'a@school', 'a@.com', 'a@school.']) assert.equal(guess(a), null, a);
});
test('similar names are not mistaken for a provider', () => {
  for (const a of ['a@yahoo.co.jp', 'a@notyahoo.com', 'a@outlook-mail.example.com', 'a@home.com', 'a@hinet.net.example.org']) assert.equal(guess(a)!.provider, null, a);
});
test('suggests a short label', () => {
  assert.equal(guess('a@mail.ntust.edu.tw')!.label, 'NTUST'); assert.equal(guess('a@company.com')!.label, 'Company'); assert.equal(guess('a@icloud.com')!.label, 'iCloud');
});
test('every provider either has a usable server or says why not', () => {
  assert.equal(new Set(PROVIDERS.map((p) => p.id)).size, PROVIDERS.length);
  for (const p of PROVIDERS) {
    if (p.signIn === 'unsupported') { assert.ok(p.note && !p.imap, p.id); continue; }
    assert.equal(checkHostname(p.imap!), p.imap, p.id);
    if (p.signIn !== 'password') assert.ok(p.note && p.help?.startsWith('https://'), p.id);
  }
});
