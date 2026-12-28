/**
 * Connects to every mail server in the website's provider list and checks its
 * certificate and greeting. Never logs in. Run: npm run providers-check
 */
import tls from 'node:tls';
import { resolvePublic } from '@mailbridge/core/net-guard';
import { PROVIDERS } from '../apps/web/src/providers.ts';

async function greeting(host: string): Promise<string> {
  const { address } = await resolvePublic(host);
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host: address, port: 993, servername: host, minVersion: 'TLSv1.2', timeout: 15_000 });
    s.on('error', reject).on('timeout', () => s.destroy(new Error('no answer')));
    s.once('data', (d) => {
      const line = d.toString('latin1').split('\r\n')[0]!;
      s.end('a LOGOUT\r\n');
      if (line.startsWith('* OK')) resolve(line.slice(0, 70)); else reject(new Error(`unexpected greeting: ${line.slice(0, 70)}`));
    });
  });
}

const hosts = [...new Set(PROVIDERS.flatMap((p) => [p.imap, p.regional?.imap].filter((h) => h !== undefined)))];
const results = await Promise.all(hosts.map(async (host) => {
  try { return { ok: true, text: `ok    ${host}  ${await greeting(host)}` }; }
  catch (e) { return { ok: false, text: `FAIL  ${host}  ${(e as { code?: string }).code ?? (e as Error).message}` }; }
}));
for (const r of results) console.log(r.text);
process.exit(results.every((r) => r.ok) ? 0 : 1);
