/** How much memory and time do many connected mailboxes take? npm run load -- 300 */
import { fork } from 'node:child_process';
import { addMailbox, createDb, fakeGmail, imapClient, mail, PRIVATE_KEY, until } from '../apps/worker/test/helpers.ts';

const N = Number(process.argv[2] ?? 300);
const db = await createDb(); const g = await fakeGmail();
const boxes = await Promise.all(Array.from({ length: N }, () => addMailbox(db.admin)));
const c = fork(new URL('../apps/worker/test/child.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { PATH: process.env.PATH, DB: db.workerUrl, GMAIL: g.url, KEY: PRIVATE_KEY, PER_HOST: String(N * 3) } });
await new Promise((r) => c.once('message', r));
const stats = () => new Promise<{ rss: number; running: number }>((r) => { c.once('message', (m) => r(m as never)); c.send('stats'); });
const ready = async () => (await db.admin.query('SELECT count(*)::int n FROM mailboxes WHERE uidvalidity IS NOT NULL')).rows[0].n;
await until('connected', async () => (await ready()) === N, 40_000).catch(async () => console.log('only', await ready(), 'connected', (await db.admin.query('SELECT last_error, count(*)::int FROM mailboxes GROUP BY 1')).rows));
const idle = await stats();
const sample = boxes.slice(0, 60); const clients = await Promise.all(sample.map((b) => imapClient(b.username)));
const sent = new Map<string, number>(); const took: number[] = []; const push = g.imports.push.bind(g.imports);
g.imports.push = (i) => { const t = sent.get(i.token); if (t) took.push(performance.now() - t); return push(i); };
await Promise.all(clients.map(async (x, n) => { await new Promise((r) => setTimeout(r, n * 40)); sent.set(`rt-${sample[n]!.user}`, performance.now()); await x.append('INBOX', mail(n)); }));
await until('delivered', () => took.length === sample.length, 15_000).catch(() => {});
took.sort((a, b) => a - b); const busy = await stats();
console.log(`${N} mailboxes: ${idle.running} connected, ${Math.round(idle.rss / 2 ** 20)} MB idle, ${Math.round(busy.rss / 2 ** 20)} MB after; ${took.length}/${sample.length} delivered, median ${Math.round(took[took.length >> 1] ?? 0)} ms, slowest ${Math.round(took.at(-1) ?? 0)} ms`);
c.kill('SIGKILL'); for (const x of clients) x.close(); g.close(); await db.drop(); process.exit(0);
