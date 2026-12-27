/** Guesses server settings from an address, so most people only type a password. */
const HOSTS: Record<string, string> = {
  'yahoo.com': 'imap.mail.yahoo.com', 'yahoo.com.tw': 'imap.mail.yahoo.com', 'ymail.com': 'imap.mail.yahoo.com', 'aol.com': 'imap.aol.com',
  'icloud.com': 'imap.mail.me.com', 'me.com': 'imap.mail.me.com', 'mac.com': 'imap.mail.me.com',
  'gmail.com': 'imap.gmail.com', 'googlemail.com': 'imap.gmail.com',
  'qq.com': 'imap.qq.com', '163.com': 'imap.163.com', '126.com': 'imap.126.com', 'naver.com': 'imap.naver.com',
  'gmx.com': 'imap.gmx.com', 'gmx.net': 'imap.gmx.net', 'gmx.de': 'imap.gmx.net', 'web.de': 'imap.web.de',
  'fastmail.com': 'imap.fastmail.com', 'zoho.com': 'imap.zoho.com', 'yandex.com': 'imap.yandex.com',
};
const MICROSOFT = /^(outlook|hotmail|live|msn)\.[a-z.]+$/;

export interface Guess { host: string; label: string; note?: 'outlook' | 'gmailSource' }
export function guess(address: string): Guess | null {
  const domain = address.trim().toLowerCase().split('@')[1] ?? '';
  if (!/^[^.\s]+(\.[^.\s]+)+$/.test(domain)) return null;
  const label = domain.split('.').findLast((p, i, all) => i < all.length - 1 && !['com', 'edu', 'org', 'net', 'gov', 'ac', 'co'].includes(p)) ?? domain;
  // Addresses like name@mail.school.edu usually name the server itself.
  const host = HOSTS[domain] ?? (domain.startsWith('mail.') ? domain : `imap.${domain}`);
  if (MICROSOFT.test(domain)) return { host: 'outlook.office365.com', label: 'Outlook', note: 'outlook' };
  return { host, label: label.length <= 5 ? label.toUpperCase() : label[0]!.toUpperCase() + label.slice(1), ...(host === 'imap.gmail.com' ? { note: 'gmailSource' as const } : {}) };
}
