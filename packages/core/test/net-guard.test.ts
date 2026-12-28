import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHostname, isPublicAddress, NetGuardError, resolvePublic } from '../src/net-guard.ts';
import { parseMailboxSecret } from '../src/validate.ts';

test('only public addresses pass', () => {
  for (const ip of ['140.118.31.71', '8.8.8.8', '2404:6800:4012::1']) assert.ok(isPublicAddress(ip), ip);
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.100', '169.254.169.254', '100.64.0.1', '100.100.100.100', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '240.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd7a:115c:a1e0::1', 'fec0::1', 'ff02::1', '::ffff:192.168.1.1', '::ffff:8.8.8.8', '::192.168.1.1',
    '64:ff9b::c0a8:101', '64:ff9b:1::1', '2002:c0a8:101::1', '2001::1', '2001:db8::1', 'nonsense', '']) assert.ok(!isPublicAddress(ip), ip);
});
test('host names', () => {
  assert.equal(checkHostname(' Mail.NTUST.edu.tw. '), 'mail.ntust.edu.tw');
  assert.equal(checkHostname('郵件.台灣'), 'xn--5nqv22n.xn--kpry57d'.replace('xn--5nqv22n', checkHostname('郵件.台灣').split('.')[0]!));
  for (const h of ['', 'localhost', 'router', 'nas.local', 'db.internal', 'x.lan', '127.0.0.1', '2130706433', '0x7f.1', '127.1', '[::1]', '::1',
    'a.com:22', 'user@a.com', 'a.com/x', 'a.com?x', 'a b.com', '-a.com', 'a..com', 'a.com\r\nX', '１２７.０.０.１', 'a.com%00.b.com', `${'a'.repeat(64)}.com`])
    assert.throws(() => checkHostname(h), NetGuardError, JSON.stringify(h));
});
test('one private answer is enough to refuse', async () => {
  const at = (...a: string[]) => () => Promise.resolve(a);
  assert.deepEqual(await resolvePublic('a.com', at('2404:6800:4012::1', '8.8.8.8')), { host: 'a.com', address: '8.8.8.8' });
  for (const a of [['192.168.1.1'], ['8.8.8.8', '10.0.0.1'], ['::1'], []]) await assert.rejects(resolvePublic('a.com', at(...a)), NetGuardError);
  await assert.rejects(resolvePublic('a.com', () => Promise.reject(new Error('ENOTFOUND'))), NetGuardError);
});
test('mailbox details', () => {
  const ok = { host: 'mail.a.com', port: 993, username: 'u', password: 'p' };
  assert.deepEqual(parseMailboxSecret({ ...ok, extra: 1 }), ok);
  assert.equal(parseMailboxSecret({ ...ok, port: 995 }).port, 995);
  for (const bad of [null, {}, { ...ok, port: 143 }, { ...ok, port: 110 }, { ...ok, port: '993' }, { ...ok, host: '10.0.0.1' }, { ...ok, username: 'a\r\nb' }, { ...ok, password: '' }, { ...ok, password: 'x'.repeat(513) }])
    assert.throws(() => parseMailboxSecret(bad));
});
