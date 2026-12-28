/** What IMAP and POP have in common: finding the server safely, and naming what went wrong. */
import type { ConnectionOptions } from 'node:tls';
import { NetGuardError, resolvePublic, type Lookup } from '@mailbridge/core/net-guard';
import { SyncError } from './errors.ts';

export interface SourceOptions {
  lookup?: Lookup;
  /** Tests only: a local server with its own certificate and ports. */
  testOverride?: { address: string; port: number; popPort?: number; tls: ConnectionOptions };
}

/** The checked address to connect to. Nothing may connect to a server without asking here first. */
export async function findServer(host: string, o: SourceOptions): Promise<{ host: string; address: string }> {
  try {
    return o.testOverride ? { host, address: o.testOverride.address } : await resolvePublic(host, o.lookup);
  } catch (e) {
    throw new SyncError('service', e instanceof NetGuardError ? 'server_not_allowed' : 'server_not_found');
  }
}

export function connectError(e: unknown): SyncError {
  const code = String((e as { code?: unknown } | null)?.code ?? '');
  return new SyncError('service', /CERT|SELF_SIGNED|ALTNAME|UNABLE_TO/.test(code) ? 'bad_certificate' : 'cannot_connect');
}

/** The first header with this name, on one line, or ''. */
export function header(block: string, name: string): string {
  return new RegExp(`^${name}:\\s*(.+)$`, 'im').exec(block.replace(/\r?\n[ \t]+/g, ' '))?.[1]?.trim() ?? '';
}
