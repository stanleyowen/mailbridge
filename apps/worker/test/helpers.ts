/** Real Postgres and Dovecot (npm run dev:up) plus a fake Gmail. */
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { ImapFlow } from 'imapflow';
import { createPool, migrate, type Pool } from '@mailbridge/core/db';
import { importSealingKey, localUnwrapper, seal } from '@mailbridge/core/seal';
import type { SourceOptions } from '../src/connect.ts';

const PG = 'postgres://postgres:dev@127.0.0.1:55432';
export const IMAP = { host: '127.0.0.1', port: 55993, popPort: 55995, password: 'dev', appPassword: 'abcdabcdabcdabcd' };

export async function createDb() {
  const name = `t_${randomBytes(6).toString('hex')}`;
  const root = createPool(`${PG}/postgres`, 1);
  await root.query(`CREATE DATABASE ${name}`);
  const admin = createPool(`${PG}/${name}`, 5);
  await migrate(admin);
  const as = (role: string) => `${PG}/${name}?options=${encodeURIComponent(`-c role=${role}`)}`;
  return {
    admin, workerUrl: as('mailbridge_worker'), apiUrl: as('mailbridge_api'), monitorUrl: as('mailbridge_monitor'), courierUrl: as('mailbridge_courier'),
    async drop() { await admin.end(); await root.query(`DROP DATABASE ${name} WITH (FORCE)`); await root.end(); },
  };
}

const pair = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
export const PRIVATE_KEY = pair.privateKey;
export const PUBLIC_KEY = pair.publicKey;
export const sealingKey = await importSealingKey('test', pair.publicKey);
export async function unwrapperFrom(pem: string) {
  const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  return localUnwrapper({ test: await crypto.subtle.importKey('pkcs8', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']) });
}

/** A certificate for servers that tests run themselves. */
export function selfSigned(): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'mb-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=x', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'k'), 'utf8'), cert: readFileSync(join(dir, 'c'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Trusts exactly the certificate the local test server is using. */
export async function dovecotSource(): Promise<Required<Pick<SourceOptions, 'testOverride'>>> {
  const pem = await new Promise<string>((resolve, reject) => {
    const s = tls.connect({ host: IMAP.host, port: IMAP.port, rejectUnauthorized: false }, () => {
      resolve(`-----BEGIN CERTIFICATE-----\n${s.getPeerCertificate().raw.toString('base64')}\n-----END CERTIFICATE-----`); s.end();
    }).on('error', reject);
  });
  return { testOverride: { address: IMAP.host, port: IMAP.port, popPort: IMAP.popPort, tls: { ca: pem, checkServerIdentity: () => undefined } } };
}

export async function addMailbox(admin: Pool, o: { username?: string; password?: string; includeDays?: number; label?: string; pop?: boolean } = {}) {
  const username = o.username ?? `u${randomUUID()}`;
  const user = (await admin.query(`INSERT INTO users (google_sub, email, gmail_state) VALUES ($1, 'x@example.com', 'connected') RETURNING id`, [randomUUID()])).rows[0].id as string;
  await admin.query('INSERT INTO gmail_credentials VALUES ($1, $2)', [user, await seal(sealingKey, { purpose: 'gmail-token', userId: user }, { refreshToken: `rt-${user}` })]);
  const id = (await admin.query('INSERT INTO mailboxes (user_id, include_days, label_id) VALUES ($1, $2, $3) RETURNING id', [user, o.includeDays ?? 0, o.label ?? null])).rows[0].id as string;
  await admin.query('INSERT INTO mailbox_credentials VALUES ($1, $2)', [id, await seal(sealingKey, { purpose: 'mailbox', userId: user }, { host: 'imap.mailbridge-tests.com', port: o.pop ? 995 : 993, username, password: o.password ?? IMAP.password })]);
  return { id, user, username };
}

export async function imapClient(username: string) {
  const c = new ImapFlow({ host: IMAP.host, port: IMAP.port, secure: true, tls: { rejectUnauthorized: false }, auth: { user: username, pass: IMAP.password }, logger: false });
  await c.connect();
  return c;
}
export async function snapshot(username: string) {
  const c = await imapClient(username);
  await c.mailboxOpen('INBOX', { readOnly: true });
  const out: string[] = [];
  if (c.mailbox && c.mailbox.exists) for await (const m of c.fetch('1:*', { uid: true, flags: true, size: true })) out.push(`${m.uid} ${m.size} ${[...(m.flags ?? [])].filter((f) => f !== '\\Recent').sort()}`);
  await c.logout();
  return out;
}
export const mail = (n: number | string, body = `body ${n}`) =>
  Buffer.from(`From: a@example.com\r\nTo: b@example.com\r\nSubject: m${n}\r\nMessage-ID: <${n}@example.com>\r\nDate: Mon, 21 Dec 2026 10:00:00 +0800\r\n\r\n${body}\r\n`);
export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export type Reply = { status: number; reason?: string } | 'hang' | 'drop';
export async function fakeGmail() {
  const imports: { token: string; labels: string[]; raw: Buffer }[] = [];
  const g = { imports, revoked: false, delayMs: 0, reply: (_raw: Buffer): Reply => ({ status: 200 }), url: '', close: () => {} };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('error', () => {}).on('data', (c) => chunks.push(c)).on('end', () => {
      const body = Buffer.concat(chunks);
      const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.url === '/token') {
        return g.revoked ? json(400, { error: 'invalid_grant' }) : json(200, { access_token: new URLSearchParams(body.toString()).get('refresh_token'), expires_in: 3600 });
      }
      const boundary = /boundary=(\S+)/.exec(req.headers['content-type'] ?? '')![1]!;
      const parts: Buffer[] = [];
      for (let from = body.indexOf(`--${boundary}`); ;) {
        const start = body.indexOf('\r\n\r\n', from) + 4; const end = body.indexOf(`\r\n--${boundary}`, start);
        parts.push(body.subarray(start, end)); from = end + 2;
        if (body.subarray(from + boundary.length + 2, from + boundary.length + 4).toString() === '--') break;
      }
      const raw = Buffer.from(parts[1]!);
      const reply = g.reply(raw);
      if (reply === 'hang') return;
      if (reply === 'drop') return req.socket.destroy();
      if (reply.status !== 200) return json(reply.status, { error: { errors: [{ reason: reply.reason }] } });
      imports.push({ token: (req.headers.authorization ?? '').slice(7), labels: JSON.parse(parts[0]!.toString()).labelIds, raw });
      setTimeout(() => json(200, { id: 'x' }), g.delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  g.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  g.close = () => { server.closeAllConnections(); server.close(); };
  return g;
}

export async function until(what: string, fn: () => boolean | Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms;
  while (!await fn()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 50)); }
}
