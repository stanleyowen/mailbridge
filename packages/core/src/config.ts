/** Settings come from the environment. Secrets come from files, named by <NAME>_FILE, that only their owner can read. */
import { readFileSync, statSync } from 'node:fs';

export function setting(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`${name} is not set`);
  return v;
}
export function secret(name: string): string {
  const path = setting(`${name}_FILE`);
  if (statSync(path).mode & 0o077) throw new Error(`${path} can be read by other users; run: chmod 600 ${path}`);
  const v = readFileSync(path, 'utf8').trim();
  if (!v) throw new Error(`${path} is empty`);
  return v;
}
/** At least 32 random bytes, written as hex or base64. */
export function secretBytes(name: string): Buffer {
  const text = secret(name);
  const b = Buffer.from(text, /^([0-9a-f]{2})+$/i.test(text) ? 'hex' : 'base64');
  if (b.length < 32) throw new Error(`${name} is too short`);
  return b;
}
/** Node prints the whole error when a program crashes, which could include mail or passwords. Print only its kind. */
export function quietCrashes(): void {
  const die = (e: unknown) => {
    const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
    log('crashed', { kind: String(name ?? typeof e), code: String(code ?? ''), at: (e instanceof Error ? e.stack ?? '' : '').split('\n').find((l) => l.startsWith('    at '))?.trim() ?? '' });
    process.exit(1);
  };
  process.on('uncaughtException', die);
  process.on('unhandledRejection', die);
}
export const log = (event: string, fields: Record<string, string | number> = {}) =>
  void process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
