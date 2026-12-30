/** Apart from validate.ts because the website uses it too, and that file needs Node. */
export class ValidationError extends Error {}

/** Google's app passwords are 16 letters, shown in groups of four. Nothing else is accepted, so nobody gives us their real password by mistake. */
export function parseAppPassword(v: unknown): string {
  const plain = typeof v === 'string' ? v.replace(/\s/g, '').toLowerCase() : '';
  if (!/^[a-z]{16}$/.test(plain)) throw new ValidationError('invalid_app_password');
  return plain;
}
