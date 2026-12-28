/** A mail server run by an attacker must not be able to use up our memory. */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import tls from 'node:tls';
import { createSourceOpener } from '../src/source.ts';
import { selfSigned } from './helpers.ts';

const { key, cert } = selfSigned();

const MB = 2 ** 20; const TOTAL = 400 * MB;
const attacks: Record<string, (send: (s: string) => void) => { head: string; fill: string }> = {
  'one huge literal': () => ({ head: `* 1 FETCH (UID 1 BODY[] {${TOTAL}}\r\n`, fill: 'x' }),
  'a line that never ends': () => ({ head: '* SEARCH ', fill: '1 ' }),
  'endless small tokens': () => ({ head: '* 1 FETCH (', fill: 'a ' }),
};
for (const [name, attack] of Object.entries(attacks)) {
  test(`survives ${name}`, { timeout: 30_000 }, async () => {
    let written = 0;
    const server = tls.createServer({ key, cert }, (s) => {
      s.on('error', () => {}); s.write('* OK [CAPABILITY IMAP4rev1 COMPRESS=DEFLATE] hi\r\n'); let text = '';
      s.on('data', (d) => {
        text += d; let end;
        while ((end = text.indexOf('\r\n')) >= 0) {
          const [tag, cmd = ''] = text.slice(0, end).split(' '); text = text.slice(end + 2);
          assert.notEqual(cmd.toUpperCase(), 'COMPRESS');
          if (cmd.toUpperCase() === 'EXAMINE') s.write('* 1 EXISTS\r\n* OK [UIDVALIDITY 1] x\r\n* OK [UIDNEXT 2] x\r\n');
          if (cmd.toUpperCase() !== 'UID') { s.write(`${tag} OK done\r\n`); continue; }
          const { head, fill } = attack(() => {}); s.write(head); const block = Buffer.from(fill.repeat(MB / fill.length));
          const more = () => { while (written < TOTAL && !s.destroyed) { written += MB; if (!s.write(block)) { s.once('drain', more); return; } } };
          more();
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const open = createSourceOpener({ testOverride: { address: '127.0.0.1', port: (server.address() as AddressInfo).port, tls: { ca: cert, checkServerIdentity: () => undefined } } });
    const src = await open({ host: 'x.example.com', port: 993, username: 'u', password: 'p' }, new AbortController().signal);
    await assert.rejects(src.list(1, 10));
    assert.ok(written < 40 * MB, `took in ${written / MB} MB before giving up`);
    server.close();
  });
}

/** command: where the flood starts. limit: MB taken in before giving up; a header may be long, but is thrown away. */
const popAttacks: Record<string, { command: string; head: string; fill: string; limit: number }> = {
  'a POP line that never ends': { command: 'STAT', head: '+OK ', fill: 'x', limit: 5 },
  'an endless POP list': { command: 'UIDL', head: '+OK\r\n', fill: '1 a\r\n', limit: 5 },
  'an endless POP header': { command: 'TOP', head: '+OK\r\n', fill: 'X-A: b\r\n', limit: 100 },
};
for (const [name, a] of Object.entries(popAttacks)) {
  test(`survives ${name}`, { timeout: 30_000 }, async () => {
    let written = 0; let peak = 0; const start = process.memoryUsage().rss;
    const server = tls.createServer({ key, cert }, (s) => {
      s.on('error', () => {}); s.write('+OK hi\r\n'); let text = ''; let tops = 0;
      s.on('data', (d) => {
        text += d; let end;
        while ((end = text.indexOf('\r\n')) >= 0) {
          const [cmd = ''] = text.slice(0, end).split(' '); text = text.slice(end + 2);
          if (cmd === a.command && !(cmd === 'TOP' && tops++ === 0)) {
            s.write(a.head); const block = Buffer.from(a.fill.repeat(Math.ceil(MB / a.fill.length)));
            const more = () => { while (written < TOTAL && !s.destroyed) { written += block.length; peak = Math.max(peak, process.memoryUsage().rss); if (!s.write(block)) { s.once('drain', more); return; } } };
            more();
          } else s.write({ CAPA: '-ERR\r\n', STAT: '+OK 1 10\r\n', UIDL: '+OK\r\n1 a\r\n.\r\n', LIST: '+OK\r\n1 10\r\n.\r\n', TOP: '+OK\r\nX: y\r\n\r\n.\r\n' }[cmd] ?? '+OK\r\n');
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const open = createSourceOpener({ testOverride: { address: '127.0.0.1', port: (server.address() as AddressInfo).port, tls: { ca: cert, checkServerIdentity: () => undefined } } });
    await assert.rejects(async () => {
      const src = await open({ host: 'x.example.com', port: 995, username: 'u', password: 'p' }, new AbortController().signal);
      await src.prepare!(async (ids) => ({ epoch: 1, next: 2, numbers: ids.map((_, i) => i + 1), since: null, sinceUpTo: 0 }));
      await src.list(1, 1);
    }, { kind: 'service', code: 'pop_not_supported' });
    assert.ok(written < a.limit * MB, `took in ${written / MB} MB before giving up`);
    assert.ok(peak - start < 150 * MB, `used ${(peak - start) / MB} MB of memory`);
    server.close();
  });
}
