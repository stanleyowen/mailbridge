import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import ipaddr from 'ipaddr.js';
import { looksSealed, seal, type SealingKey } from '@mailbridge/core/seal';
import { parseIncludeDays, parseLabel, parseName, parseProtocol, ValidationError } from '@mailbridge/core/validate';
import { GMAIL_SCOPES, type Google } from './google.ts';
import type { ApiStore, User } from './store.ts';

export interface ServerOptions {
  /** Where people open the site, for example https://mail.example.com */
  origin: string;
  /** Where this service is reached. Must share the site's domain, or browsers won't send its cookies. */
  apiOrigin: string;
  /** Addresses that may sign up while sign-ups are closed. */
  earlyAccess?: Set<string>;
  store: ApiStore; google: Google;
  sealingKey: SealingKey; sealingKeyPem: string;
  /** Gmail app passwords: the courier's key, and who may use them. Left out, they are off. */
  appPasswords?: { sealingKey: SealingKey; pem: string; only?: Set<string> };
  /** Header with the visitor's address. Only set this behind a proxy that always overwrites it. */
  clientIpHeader?: string;
  log?: (event: string, fields?: Record<string, string | number>) => void;
  /** Requests a minute from one network. */
  perMinute?: number;
}

const HOUR = 3600;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const random = () => randomBytes(32).toString('base64url');
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

class HttpError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

export function buildServer(o: ServerOptions): FastifyInstance {
  const { store, google, log = () => {} } = o;
  const secure = o.apiOrigin.startsWith('https://');
  for (const url of [o.origin, o.apiOrigin]) {
    if (new URL(url).origin !== url || (!url.startsWith('https://') && new URL(url).hostname !== 'localhost')) throw new Error(`not a usable origin: ${url}`);
  }
  const SESSION = secure ? '__Host-session' : 'session';
  const FLOW = secure ? '__Host-flow' : 'flow';
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024, trustProxy: false });

  const cookies = (req: FastifyRequest, name: string): string | undefined => {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
    }
    return undefined;
  };
  const setCookie = (reply: FastifyReply, name: string, value: string, maxAge: number) =>
    reply.header('set-cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);

  /** One home or phone: an IPv4 address, or an IPv6 /64. */
  function network(req: FastifyRequest): string {
    const header = o.clientIpHeader ? req.headers[o.clientIpHeader] : undefined;
    const raw = typeof header === 'string' ? header : req.ip;
    if (!ipaddr.isValid(raw)) return 'unknown';
    const ip = ipaddr.process(raw);
    return ip.kind() === 'ipv4' ? ip.toString() : (ip as ipaddr.IPv6).parts.slice(0, 4).join(':');
  }
  async function limit(name: string, subject: string, max: number, seconds: number) {
    if (!await store.allow(name, subject, max, seconds)) throw new HttpError(429, 'too_many_tries');
  }
  async function signedIn(req: FastifyRequest): Promise<User> {
    const token = cookies(req, SESSION);
    const user = token ? await store.session(token) : null;
    if (!user) throw new HttpError(401, 'signed_out');
    return user;
  }
  const mailboxId = (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) throw new HttpError(404, 'not_found');
    return id;
  };
  const body = (req: FastifyRequest, allowed: string[]): Record<string, unknown> => {
    const b = req.body;
    if (typeof b !== 'object' || b === null || Array.isArray(b) || Object.keys(b).some((k) => !allowed.includes(k))) throw new HttpError(400, 'invalid_request');
    return b as Record<string, unknown>;
  };
  const appKey = (user: User) => (o.appPasswords && (!o.appPasswords.only || o.appPasswords.only.has(user.email.toLowerCase())) ? o.appPasswords : null);
  const sealed = (v: unknown, key = o.sealingKey) => {
    if (!looksSealed(v, key.keyId)) throw new HttpError(400, 'invalid_sealed_password');
    return v;
  };

  // A cheap first limit, kept in memory so a flood never reaches the database.
  const recent = new Map<string, number>();
  const minute = setInterval(() => recent.clear(), 60_000).unref();
  app.addHook('onClose', async () => clearInterval(minute));

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-site',
      'access-control-allow-origin': o.origin, 'access-control-allow-credentials': 'true', vary: 'origin', ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    const from = network(req); const n = (recent.get(from) ?? 0) + 1;
    if (recent.size < 100_000 || recent.has(from)) recent.set(from, n);
    if (n > (o.perMinute ?? 300)) throw new HttpError(429, 'too_many_tries');
    // Other sites can make a browser send requests here, but can't fake this header.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== o.origin) throw new HttpError(403, 'wrong_origin');
  });
  app.options('/api/*', async (_req, reply) =>
    reply.code(204).headers({ 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '7200' }).send());
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));
  app.setErrorHandler((e: Error & { statusCode?: number }, req, reply) => {
    if (e instanceof HttpError) return reply.code(e.status).send({ error: e.code });
    if (e instanceof ValidationError) return reply.code(400).send({ error: e.message });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'invalid_request' });
    log('request_failed', { route: req.routeOptions.url ?? '', kind: e.name }); // never the message: it can contain data
    return reply.code(500).send({ error: 'server_error' });
  });

  // --- signing in ---
  /** What must come back from Google stays in this browser, so nobody can finish a sign-in started elsewhere. */
  function toGoogle(reply: FastifyReply, gmailFor?: User): string {
    const [state, nonce, verifier] = [random(), random(), random()] as const;
    setCookie(reply, FLOW, [gmailFor ? 'gmail' : 'signin', state, nonce, verifier].join('.'), 900);
    return google.authUrl({ state, nonce, verifier, ...(gmailFor ? { gmailFor: gmailFor.email } : {}) });
  }

  app.get('/auth/google', async (req, reply) => {
    await limit('signin', network(req), 60, 600);
    return reply.redirect(toGoogle(reply));
  });

  app.get('/callback', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const [kind, state, nonce, verifier] = (cookies(req, FLOW) ?? '').split('.');
    const back = (problem?: string) => reply.redirect(`${o.origin}/${problem ? `?problem=${problem}` : ''}`);
    if (!state || !nonce || !verifier || typeof q.state !== 'string' || !same(q.state, state)) return back('link_expired');
    setCookie(reply, FLOW, '', 0);
    // The cookie proves nothing about who sent it, and each code costs us a request to Google.
    if (!await store.allow('callback', network(req), 60, 600)) return back('too_many_tries');
    if (typeof q.code !== 'string') return back('not_allowed');
    let who;
    try { who = await google.exchange(q.code, verifier, nonce); } catch { return back('google_failed'); }

    if (kind === 'gmail') {
      const user = await signedIn(req).catch(() => null);
      if (!user) return back('signed_out');
      if (who.sub !== user.google_sub) return back('wrong_account'); // mail only ever goes to the account they signed in with
      if (!GMAIL_SCOPES.every((s) => who.scopes.includes(s))) return back('permission_missing');
      if (!who.refreshToken) return back('google_failed');
      const secret = await seal(o.sealingKey, { purpose: 'gmail-token', userId: user.id }, { refreshToken: who.refreshToken });
      if (await store.connectGmail(user, secret)) { log('gmail_connected'); return back(); }
      await google.revoke(who.refreshToken).catch(() => {});
      return back('waitlist');
    }

    const known = await store.userBySub(who.sub);
    let id = known?.id;
    if (known) await store.setEmail(known.id, who.email);
    else {
      if (!await store.allow('signup', network(req), 30, 24 * HOUR)) return back('too_many_tries');
      id = await store.signUp(who.sub, who.email, o.earlyAccess?.has(who.email.toLowerCase())) ?? undefined;
      if (!id) return back('signups_closed');
      log('signed_up');
    }
    // If it can't be fetched right now, the one from last time stays.
    const picture = who.picture ? await google.picture(who.picture) : null;
    if (picture || !who.picture) await store.setPicture(id!, picture);
    const old = cookies(req, SESSION);
    if (old) await store.endSession(old);
    setCookie(reply, SESSION, await store.createSession(id!), 30 * 24 * HOUR);
    return back();
  });

  app.post('/api/logout', async (req, reply) => {
    const user = await signedIn(req);
    if (body(req, ['everywhere']).everywhere === true) await store.endAllSessions(user.id);
    else await store.endSession(cookies(req, SESSION)!);
    setCookie(reply, SESSION, '', 0);
    return { ok: true };
  });

  // --- account ---
  app.get('/api/status', () => store.status());
  app.get('/api/health', async () => { await store.status(); return { ok: true }; });
  app.get('/api/me', async (req) => {
    const user = await signedIn(req);
    const app = user.gmail_method === 'app_password' ? await store.appPassword(user.id) : null; const key = appKey(user);
    // The worker only finds out with the next mailbox; the courier may know sooner.
    const gmail = user.gmail_state === 'connected' && app?.error ? 'revoked' : user.gmail_state;
    return { id: user.id, googleId: user.google_sub, email: user.email, gmail, appPassword: app, appSealing: key && { keyId: key.sealingKey.keyId, publicKey: key.pem }, sealing: { keyId: o.sealingKey.keyId, publicKey: o.sealingKeyPem }, mailboxes: await store.mailboxes(user.id) };
  });
  // Apart from /api/me, which the website asks for again and again.
  app.get('/api/picture', async (req) => ({ picture: await store.picture((await signedIn(req)).id) }));
  app.get('/api/export', async (req, reply) => {
    const user = await signedIn(req);
    reply.header('content-disposition', 'attachment; filename="mailbridge-export.json"');
    return store.exportAll(user.id);
  });
  app.delete('/api/me', async (req, reply) => {
    const user = await signedIn(req);
    await store.deleteAccount(user.id);
    setCookie(reply, SESSION, '', 0);
    log('account_deleted');
    return { ok: true };
  });

  // --- Gmail ---
  app.post('/api/gmail/connect', async (req, reply) => {
    const user = await signedIn(req);
    await limit('connect', user.id, 20, HOUR);
    if (!await store.holdPlace(user.id)) return { waitlist: true };
    return { url: toGoogle(reply, user) };
  });
  app.put('/api/gmail/app-password', async (req) => {
    const user = await signedIn(req); const key = appKey(user);
    if (!key) throw new HttpError(404, 'not_found');
    const secret = sealed(body(req, ['sealed']).sealed, key.sealingKey);
    await passwordLimit(user);
    if (!await store.saveAppPassword(user.id, secret)) throw new HttpError(409, 'gmail_already_connected');
    log('gmail_app_connected');
    return { ok: true };
  });
  app.post('/api/gmail/disconnect', async (req) => {
    await store.disconnectGmail((await signedIn(req)).id);
    return { ok: true };
  });

  // --- mailboxes ---
  /** Each new password means a login at someone's mail server. Strict, so this can't be used to try stolen ones. */
  async function passwordLimit(user: User) {
    await limit('password-hour', user.id, 10, HOUR);
    await limit('password-day', user.id, 30, 24 * HOUR);
  }
  app.post('/api/mailboxes', async (req, reply) => {
    const user = await signedIn(req);
    const b = body(req, ['sealed', 'name', 'label', 'includeDays', 'protocol']);
    const box = { sealed: sealed(b.sealed), name: parseName(b.name), label: parseLabel(b.label), includeDays: parseIncludeDays(b.includeDays), protocol: parseProtocol(b.protocol) };
    await passwordLimit(user);
    const r = await store.addMailbox(user.id, box);
    if (typeof r === 'string') throw new HttpError(409, r);
    return reply.code(201).send(r);
  });
  app.put('/api/mailboxes/:id/password', async (req) => {
    const user = await signedIn(req);
    const id = mailboxId(req);
    const b = body(req, ['sealed', 'protocol']);
    const secret = sealed(b.sealed); const protocol = parseProtocol(b.protocol);
    await passwordLimit(user);
    if (!await store.replacePassword(user.id, id, secret, protocol)) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
  app.patch('/api/mailboxes/:id', async (req) => {
    const user = await signedIn(req);
    const id = mailboxId(req);
    const b = body(req, ['name', 'label', 'paused']);
    if (b.paused !== undefined && typeof b.paused !== 'boolean') throw new HttpError(400, 'invalid_request');
    const change = { ...(b.name !== undefined ? { name: parseName(b.name) } : {}), ...(b.label !== undefined ? { label: parseLabel(b.label) } : {}), ...(b.paused !== undefined ? { paused: b.paused as boolean } : {}) };
    if (!await store.changeMailbox(user.id, id, change)) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
  app.delete('/api/mailboxes/:id', async (req) => {
    const user = await signedIn(req);
    if (!await store.removeMailbox(user.id, mailboxId(req))) throw new HttpError(404, 'not_found');
    return { ok: true };
  });

  return app;
}
