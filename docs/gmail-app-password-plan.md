# Plan: a second way into Gmail, with an app password

Google's permission (`gmail.insert`) stays the first choice and is limited to 100 people. An app password has no such limit, but opens the whole Gmail account. **Rule for everything below: the worker never holds an app password**, because it talks to mail servers that strangers choose.

## 0. Find out how Gmail behaves (before any building)
`npm run app-password-proof` with a spare account. What depends on it:

| Result | Consequence |
|---|---|
| A: adding to the label and then the inbox gives **one** message with both | The courier only ever needs "create label" and "add message" |
| Only B works: labelling after adding to the inbox | The courier must also open the inbox to set the label. It still never fetches |
| Neither works | People choose: inbox or label |
| Sending twice gives two copies | A rare duplicate after a crash, as accepted today |

## 1. Shared parts (`packages/core`)
- `seal.ts`: new purpose `gmail-app-password`, locked with a **second key pair** that only the courier has.
- `validate.ts`: `GmailAppSecret { address, password }`. The mailbox secret gains `gmailAddress`, next to `gmailSub`.
- Migration `006`:
  - `users.gmail_method` (`oauth` or `app_password`).
  - `gmail_app_credentials` (user, sealed, updated, checked, error code).
  - Role `mailbridge_courier`: reads that table, writes only its checked and error columns. Nothing else.
  - The api may store, replace and delete, but not read the sealed column. The worker and monitor get nothing.

## 2. The courier (`apps/courier`)
- One internal request: *add this message for user X, to address Y, with label Z*. Whole message in memory, never on disk.
- **Adds only after the complete message has arrived**, so a broken download never becomes a cut-off mail.
- Refuses if the locked-in address is not Y. The login at `imap.gmail.com`, fixed in the code, proves the account.
- One file talks to Gmail and offers no way to read, as `source.ts` does for the other side.
- Tries each new app password within seconds, so people see at once whether it works.
- Caps on size, memory and messages per person. Logs only fixed codes.
- Errors keep today's meaning: refused login is `revoked`, Google's limits are `service`, too large is `message`.

## 3. Worker and api
- Worker: a second implementation of the `Gmail` interface that calls the courier. Delivery order (`begin`, send, `delivered`) stays as it is.
- Mailboxes without a locked-in address are never sent this way. Their owner is asked for that mailbox password once more.
- Api: `PUT /api/gmail/app-password`, with the same strict limits as other passwords. It never uses one of the 100 places.
- Switching ways or disconnecting deletes the old credential and raises `secret_version`.

## 4. Server
- Containers `courier` and `courier-guard`. Out: database, DNS, port 993. In: only the worker, over a network only those two share.
- `guard.sh` learns one more allowed private address, for worker to courier. This is the one exception to "the programs never call each other", because mail must not be stored to hand it over. Update `CLAUDE.md`.
- `setup.sh`: key pair, database password and a shared token. **It must run on the server before the update.**
- `backup.sh` leaves the table's contents out. `restore.sh` marks those people as needing to enter it again.
- Also: `Dockerfile`, `ci.yml`, admin's list of roles, second key pin in `netlify.toml`.

## 5. Website, both languages
- Connect step: Google first. "Use an app password instead" opens the steps, who can't use it, and a plain warning that must be ticked.
- Settings show which way is used. Disconnecting links to Google's page to remove the password, which we can't do for them.
- Correct every "can't read your Gmail" that is then only true for Google's permission: home page, questions, README, privacy policy.

## 6. Tests
- The api and worker cannot read the table; the courier can read nothing else.
- A swapped credential, a wrong address and a missing address are all refused.
- A cut-off message is never added. Crash between adding and `delivered`: sent again, never lost.
- Containers: the courier can't reach port 443 or the home network; only the worker reaches the courier.
- The existing suites pass unchanged for Google's permission.

## 7. Going live, in this order
1. Privacy notice, at least 7 days ahead.
2. `setup.sh` on the server.
3. Core, courier, worker, api and server. Nothing visible yet.
4. Try it live with the spare account.
5. Website, on or after the announced date.

Going back: hide the choice on the website and stop `courier`. Google's permission is unaffected, and mail waits instead of being lost.

## Accepted risk
Full control of the running server, or of the website's code, would expose the whole Gmail of everyone using this way. Accepted by the owner on 2026-12-30.
