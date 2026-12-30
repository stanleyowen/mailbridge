# Mailbridge

Brings mail from any IMAP or POP mailbox into Gmail, around the clock.

Google limits unverified apps to 100 people in total, and Mailbridge won't be verified: that needs a security assessment every year. Everyone else can run their own copy: see [deploy/README.md](deploy/README.md).

**Status: early.** The author has reviewed the security; nobody independent has yet.

## How your password is protected
- Your browser locks it with a public key before sending it. The website refuses any key other than the one it was built with.
- Only the worker holds the private key. The api can store locked passwords but has no right to read them.
- Your browser locks your Google account's ID in with the password. The worker checks it, so even a hacked api can't send your mail to someone else's Gmail.
- The worker opens your mailbox read-only. With Google's permission it can add mail to Gmail, not read or delete it.
- **App passwords for Gmail** are the second way in, for people without one of Google's 100 places. One opens the whole Gmail account, so it is locked for a separate key that only the courier has. The courier accepts messages from the worker, adds them to Gmail, and has no code to read or delete. The worker, which talks to mail servers that strangers choose, never sees an app password. They are left out of backups.
- **What this can't prevent:** the worker must log in for you, so someone with full control of the running server could read active passwords, and with an app password read and delete that person's Gmail. The same goes for anyone able to change the website's code.

## Layout
- `packages/core`: sealed secrets, network checks, input validation, database schema
- `apps/worker`: the sync engine. The only part that can unlock mailbox passwords
- `apps/courier`: adds mail to Gmail for people who use an app password. The only part that can unlock those
- `apps/api`: accounts, Google sign-in, mailboxes. Can store locked passwords but not read them
- `apps/web`: the website, English and 繁體中文
- `apps/admin`: prepares the database
- `apps/monitor`: tells the operator on Discord when something is wrong
- `deploy/`: containers, network guards and backups for one server
- `dev/`: throwaway Postgres and Dovecot for tests, a load test, and `google-proof.ts` and `app-password-proof.ts` to try real Gmail

## Rules that must not be broken
- **Never lose mail.** Record a message as in flight before sending it. Treat it as deleted at the source only when the live server confirms it: after a disconnect, ImapFlow can answer "nothing" instead of failing.
- **Never change the source mailbox.** `source.ts` opens it read-only and has no way to write.
- **Never store or log** passwords, server replies, subjects, senders or bodies. Errors are short fixed codes.
- **The courier never reads.** `box.ts` is the only file that uses an app password, always with `imap.gmail.com`, and it can only add. A test lists the calls it may make.
- **Never connect to an address** that `net-guard.ts` has not checked.
- **Running it costs nothing.** No paid services. The key that unlocks passwords is a file on the server, so it must stay out of the database, its backups and the api.

## Gmail, as tested on 2026-12-28
- An import takes about 2 seconds; 8 at once took 2.7 seconds in total; 20 MB took 6 seconds.
- The same message sent twice within seconds was kept once. Not relied on.
- An import that names a deleted label is refused, so the worker makes the label again and retries.
- A standard spam-test phrase was not caught.
- While the Google project is in Testing, permission ends after 7 days.

With an app password over IMAP, tested on 2026-12-30 with `npm run app-password-proof`:
- A message added to a label and then to the inbox becomes one message with both, also after a new login and with a Chinese label.
- The same message sent twice was kept once. Not relied on.
- Small messages take about 0.7 seconds, 25 MB took 32, and the largest message Gmail accepts is 34 MB. Five logins at once worked.
- The date and "already read" are kept.

## Development
Needs Node 22.17+ and Docker.
```
npm ci
npm run typecheck
npm run test:unit
npm run dev:up            # Postgres and Dovecot, loopback only
npm run test:integration
npm run load -- 300       # memory and delivery time for 300 mailboxes
npm run site              # api, worker and courier with a stand-in Google, then:
npm run dev -w @mailbridge/web
npm run providers-check   # do the mail servers the website suggests still answer?
npm run dev:down          # deletes the test data
```

## Licence
AGPL-3.0. If you run a changed version for other people, share your changes.
