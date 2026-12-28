/**
 * Known mail providers, and what each one needs before it lets us in. Servers are
 * checked with `npm run providers-check`; one that doesn't answer there is left out.
 */
export type SignIn = 'password' | 'app-password' | 'auth-code' | 'unsupported';
export interface Provider {
  id: string; name: string;
  /** One or two letters shown instead of a logo. */
  tile: string;
  domains: RegExp; signIn: SignIn;
  imap?: string;
  /** The part after the @ is also the name of the server. */
  serverIsDomain?: boolean;
  /** Some of its domains use another server. */
  regional?: { domains: RegExp; imap: string };
  /** What to do first, as a text key, and the provider's own page about it. */
  note?: 'noteAppPassword' | 'noteGmail' | 'noteYandex' | 'noteSwitchOn' | 'noteAuthCode' | 'noteNaver' | 'noteZoho' | 'noOutlook' | 'noProton' | 'noTuta';
  help?: string;
}

export const PROVIDERS: Provider[] = [
  // Yahoo Japan is a separate company with its own servers.
  { id: 'yahoo', name: 'Yahoo', tile: 'Y', domains: /^(yahoo\.(?!co\.jp$)[a-z.]+|ymail\.com|rocketmail\.com)$/, signIn: 'app-password', imap: 'imap.mail.yahoo.com', note: 'noteAppPassword', help: 'https://help.yahoo.com/kb/SLN15241.html' },
  { id: 'icloud', name: 'iCloud', tile: 'iC', domains: /^(icloud|me|mac)\.com$/, signIn: 'app-password', imap: 'imap.mail.me.com', note: 'noteAppPassword', help: 'https://support.apple.com/102654' },
  { id: 'gmail', name: 'Gmail', tile: 'G', domains: /^(gmail|googlemail)\.com$/, signIn: 'app-password', imap: 'imap.gmail.com', note: 'noteGmail', help: 'https://support.google.com/accounts/answer/185833' },
  { id: 'hinet', name: 'HiNet', tile: 'Hi', domains: /^[a-z0-9]+\.hinet\.net$/, signIn: 'password', imap: 'msa.hinet.net', serverIsDomain: true },
  { id: 'aol', name: 'AOL', tile: 'A', domains: /^(aol|aim)\.com$/, signIn: 'app-password', imap: 'imap.aol.com', note: 'noteAppPassword', help: 'https://help.aol.com/articles/create-and-manage-app-password' },
  { id: 'fastmail', name: 'Fastmail', tile: 'F', domains: /^fastmail\.(com|fm)$/, signIn: 'app-password', imap: 'imap.fastmail.com', note: 'noteAppPassword', help: 'https://www.fastmail.help/hc/en-us/articles/360058752854' },
  { id: 'gmx', name: 'GMX', tile: 'GX', domains: /^gmx\.(com|us|co\.uk|net|de|at|ch)$/, signIn: 'password', imap: 'imap.gmx.com', regional: { domains: /^gmx\.(net|de|at|ch)$/, imap: 'imap.gmx.net' }, note: 'noteSwitchOn', help: 'https://support.gmx.com/pop-imap/toggle.html' },
  { id: 'webde', name: 'WEB.DE', tile: 'W', domains: /^web\.de$/, signIn: 'password', imap: 'imap.web.de', note: 'noteSwitchOn', help: 'https://hilfe.web.de/pop-imap/imap/imap-serverdaten.html' },
  { id: 'zoho', name: 'Zoho Mail', tile: 'Z', domains: /^(zoho|zohomail)\.com$/, signIn: 'password', imap: 'imap.zoho.com', note: 'noteZoho', help: 'https://www.zoho.com/mail/help/imap-access.html' },
  { id: 'naver', name: 'Naver', tile: 'N', domains: /^naver\.com$/, signIn: 'app-password', imap: 'imap.naver.com', note: 'noteNaver', help: 'https://help.naver.com/service/30029/contents/21344' },
  { id: '163', name: '163', tile: '163', domains: /^163\.com$/, signIn: 'auth-code', imap: 'imap.163.com', note: 'noteAuthCode', help: 'https://help.mail.163.com/' },
  { id: '126', name: '126', tile: '126', domains: /^126\.com$/, signIn: 'auth-code', imap: 'imap.126.com', note: 'noteAuthCode', help: 'https://help.mail.163.com/' },
  { id: 'yandex', name: 'Yandex', tile: 'Ya', domains: /^(yandex\.(com|ru)|ya\.ru)$/, signIn: 'app-password', imap: 'imap.yandex.com', note: 'noteYandex', help: 'https://yandex.com/support/id/en/authorization/app-passwords' },
  { id: 'outlook', name: 'Outlook', tile: 'O', domains: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, signIn: 'unsupported', note: 'noOutlook', help: 'https://support.microsoft.com/office/c5d65390-9676-4763-b41f-d7986499a90d' },
  { id: 'proton', name: 'Proton Mail', tile: 'P', domains: /^(proton\.me|protonmail\.com|pm\.me)$/, signIn: 'unsupported', note: 'noProton', help: 'https://proton.me/support/imap-smtp-and-pop3-setup' },
  { id: 'tuta', name: 'Tuta', tile: 'T', domains: /^(tuta\.(com|io)|tutanota\.(com|de)|tutamail\.com|keemail\.me)$/, signIn: 'unsupported', note: 'noTuta', help: 'https://tuta.com/support' },
];
/** Not listed, because we couldn't confirm it from here, but worth trying. */
const UNLISTED: Record<string, string> = { 'qq.com': 'imap.qq.com' };

/** Everything after the @, or null while it isn't a full address yet. */
export function domainOf(address: string): string | null {
  const domain = address.trim().toLowerCase().split('@')[1] ?? '';
  return /^[^.\s]+(\.[^.\s]+)+$/.test(domain) ? domain : null;
}

export interface Guess { domain: string; provider: Provider | null; host: string; label: string }
/** Guesses server settings from an address, so most people only type a password. */
export function guess(address: string): Guess | null {
  const domain = domainOf(address);
  if (!domain) return null;
  const provider = PROVIDERS.find((p) => p.domains.test(domain)) ?? null;
  const word = domain.split('.').findLast((p, i, all) => i < all.length - 1 && !['com', 'edu', 'org', 'net', 'gov', 'ac', 'co'].includes(p)) ?? domain;
  const label = provider?.name ?? (word.length <= 5 ? word.toUpperCase() : word[0]!.toUpperCase() + word.slice(1));
  // Addresses like name@mail.school.edu usually name the server itself.
  const host = provider?.serverIsDomain ? domain : provider?.regional?.domains.test(domain) ? provider.regional.imap : provider?.imap ?? UNLISTED[domain] ?? (domain.startsWith('mail.') ? domain : `imap.${domain}`);
  return { domain, provider, host, label };
}
