/**
 * Users choose which mail server we connect to. Without these checks they could
 * point us at the private network we run in (SSRF). Resolve once, check every
 * address, then connect to the checked address, so DNS can't change in between.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

export class NetGuardError extends Error {}
export type Lookup = (host: string) => Promise<string[]>;

const GLOBAL_V6 = ipaddr.IPv6.parseCIDR('2000::/3');

export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.parse(address);
  // Everything special (private, loopback, link-local, CGNAT/Tailscale,
  // IPv4-mapped, NAT64, 6to4, Teredo...) has its own range name.
  if (ip.range() !== 'unicast') return false;
  return ip.kind() === 'ipv4' || (ip as ipaddr.IPv6).match(GLOBAL_V6);
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const BLOCKED_TLDS = new Set(['local', 'localhost', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'corp', 'arpa', 'test', 'example', 'invalid', 'onion', 'alt']);

/** Returns the normalised host name, or throws. IP addresses are not accepted. */
export function checkHostname(input: string): string {
  let host: string;
  try {
    host = new URL(`http://${input.trim().replace(/\.$/, '')}/`).hostname; // also converts IDN to punycode
  } catch {
    throw new NetGuardError('not a valid server name');
  }
  const plain = input.trim().replace(/\.$/, '');
  if (/[\s/?#@:\\[\]%]/.test(plain) || host.length > 253) throw new NetGuardError('not a valid server name');
  const labels = host.split('.');
  const tld = labels.at(-1) ?? '';
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(tld)) throw new NetGuardError('not a valid server name');
  if (BLOCKED_TLDS.has(tld)) throw new NetGuardError('this server name is not allowed');
  return host;
}

const systemLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

export async function resolvePublic(hostname: string, lookup: Lookup = systemLookup): Promise<{ host: string; address: string }> {
  const host = checkHostname(hostname);
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch {
    throw new NetGuardError('server name not found');
  }
  if (addresses.length === 0) throw new NetGuardError('server name not found');
  // One private address is enough to refuse: a mixed answer is a rebinding attempt.
  if (!addresses.every(isPublicAddress)) throw new NetGuardError('this server is not on the public internet');
  return { host, address: addresses.find((a) => ipaddr.parse(a).kind() === 'ipv4') ?? addresses[0]! };
}
