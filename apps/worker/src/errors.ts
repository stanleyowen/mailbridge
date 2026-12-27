/**
 * What went wrong decides what happens next:
 *  login    the mail server refused the password: stop after 3 and ask the user
 *  revoked  Gmail access is gone: stop until the user reconnects
 *  message  this one message can't be copied: retry a few times, then skip it
 *  service  a server or network problem: try the whole mailbox again later
 *  lease    another worker owns this mailbox now: stop at once
 */
export type ErrorKind = 'login' | 'revoked' | 'message' | 'service' | 'lease';

export class SyncError extends Error {
  readonly kind: ErrorKind;
  /** Short fixed code. Never put server output here: it may contain personal data. */
  readonly code: string;
  constructor(kind: ErrorKind, code: string) {
    super(code);
    this.kind = kind;
    this.code = code;
  }
}
