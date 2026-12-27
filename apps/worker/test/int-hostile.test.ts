/** A mail server run by an attacker must not be able to use up our memory. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import tls from 'node:tls';
import { createSourceOpener } from '../src/source.ts';

let dir: string; let key: string; let cert: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'mb-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=x', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' });
  key = readFileSync(join(dir, 'k'), 'utf8'); cert = readFileSync(join(dir, 'c'), 'utf8');
});
after(() => rmSync(dir, { recursive: true, force: true }));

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
