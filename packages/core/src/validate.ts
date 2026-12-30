/** The single place for checking data that comes from outside. */
import { checkHostname } from './net-guard.ts';

export const IMAP_PORT = 993;
export const POP_PORT = 995;
/** The port decides the protocol. Both are encrypted from the first byte; no others are allowed. */
export interface MailboxSecret { host: string; port: typeof IMAP_PORT | typeof POP_PORT; username: string; password: string;
  /** Google's ID for the only account this mail may go to. Locked in with the password, so the api can't change it. */
  gmailSub?: string;
  /** The same for app passwords, which can only be checked by address. Missing in mailboxes saved before there were any. */
  gmailAddress?: string }
export interface GmailSecret { refreshToken: string }
export interface GmailAppSecret { address: string; password: string }

export class ValidationError extends Error {}

const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v); // no CR/LF: IMAP command injection

export function parseMailboxSecret(v: unknown): MailboxSecret {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (!isText(o.host, 253) || !isText(o.username, 320) || !isText(o.password, 512)) throw new ValidationError('invalid mailbox details');
  if (o.port !== IMAP_PORT && o.port !== POP_PORT) throw new ValidationError('only ports 993 and 995 are supported');
  if (o.gmailSub !== undefined && !isText(o.gmailSub, 255)) throw new ValidationError('invalid mailbox details');
  if (o.gmailAddress !== undefined && !isText(o.gmailAddress, 320)) throw new ValidationError('invalid mailbox details');
  return { host: checkHostname(o.host), port: o.port, username: o.username, password: o.password, ...(o.gmailSub === undefined ? {} : { gmailSub: o.gmailSub }), ...(o.gmailAddress === undefined ? {} : { gmailAddress: o.gmailAddress }) };
}

/** Google's app passwords are 16 letters, shown in groups of four. Nothing else is accepted, so nobody gives us their real password by mistake. */
export function parseAppPassword(v: unknown): string {
  const plain = typeof v === 'string' ? v.replace(/\s/g, '').toLowerCase() : '';
  if (!/^[a-z]{16}$/.test(plain)) throw new ValidationError('invalid_app_password');
  return plain;
}
export function parseGmailAppSecret(v: unknown): GmailAppSecret {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (!isText(o.address, 320) || !/^[^\s@]+@[^\s@]+$/.test(o.address)) throw new ValidationError('invalid Gmail address');
  return { address: o.address, password: parseAppPassword(o.password) };
}

export function parseGmailSecret(v: unknown): GmailSecret {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (!isText(o.refreshToken, 2048)) throw new ValidationError('invalid Gmail token');
  return { refreshToken: o.refreshToken };
}

// Gmail keeps these names for itself.
const RESERVED = new Set(['inbox', 'sent', 'draft', 'drafts', 'spam', 'trash', 'bin', 'unread', 'starred', 'important', 'chat', 'chats', 'scheduled', 'snoozed', 'all mail', 'muted']);

export function parseName(v: unknown): string {
  if (typeof v !== 'string' || !isText(v.trim(), 320)) throw new ValidationError('invalid_name');
  return v.trim();
}
/** A Gmail label, or null for none. */
export function parseLabel(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !isText(v.trim(), 100)) throw new ValidationError('invalid_label');
  const name = v.trim();
  if (RESERVED.has(name.toLowerCase()) || name.split('/').some((p) => !p.trim())) throw new ValidationError('invalid_label');
  return name;
}
/** For display only. Older versions of the website don't send it, and only know IMAP. */
export function parseProtocol(v: unknown): 'imap' | 'pop' {
  if (v === undefined || v === 'imap') return 'imap';
  if (v === 'pop') return 'pop';
  throw new ValidationError('invalid_protocol');
}
export function parseIncludeDays(v: unknown): 0 | 7 {
  if (v === undefined || v === 0) return 0;
  if (v === 7) return 7;
  throw new ValidationError('invalid_days');
}
