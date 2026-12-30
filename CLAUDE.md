# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Mailbridge copies new mail from any IMAP or POP mailbox into Gmail, around the clock. It is live, so real passwords and real mail depend on it. `README.md` lists the **rules that must not be broken**, and `deploy/README.md` covers the server. Read both before changing behaviour.

## Commands
Node runs the TypeScript directly; only the website has a build step. On Node 22 `--experimental-strip-types` is needed, on 26 it isn't.
```
npm run typecheck                       # everything, including the website
npm run test:unit                       # no services needed
npm run dev:up                          # Postgres and Dovecot in Docker, needed by all int-* tests
node --experimental-strip-types --test apps/worker/test/int-delivery.test.ts
node --experimental-strip-types --test --test-name-pattern="part of a name" apps/api/test/int-api.test.ts
npm run site                            # api and worker with a stand-in Google; any address, password "dev"
npm run dev -w @mailbridge/web          # the website, against the line above
npm run providers-check                 # connects to every server in the website's provider list, never logs in
npm run load -- 300                     # memory and delivery time with 300 mailboxes
./deploy/stage.sh <folder>              # lays out the files as on the server, from the last commit
```
Each test file makes its own database, so the `int-*` files can run at the same time. `npm run test:integration` runs them all. There is no linter. A new `int-*` file must be added to the matrix in `.github/workflows/ci.yml`.

## Architecture
```
website (Netlify) ──► api ──► Postgres ◄── worker ──► the user's IMAP or POP server (read-only)
 locks the password            ▲   ▲          └─────► Gmail API (import)
                         monitor   backup
```
The programs share only the database and never call each other, with one exception: the worker hands messages to the **courier**, for people who use a Gmail app password. Each has its own Postgres role with column-level grants. **Those grants are the security boundary**: the api can write sealed secrets but not read them, only the courier can read `gmail_app_credentials`, and the monitor sees states but no secrets. A new column or query usually needs a `GRANT` in a migration. The tests connect with the real roles, so a missing grant shows up there.

**Secrets.** `packages/core/src/seal.ts` runs in the browser and in Node. A secret is bound to its purpose and user ID, and only the worker has the private key. The website refuses any public key that doesn't match `VITE_KEY_PIN` in `netlify.toml`. The browser also seals in the user's Google ID (`gmailSub`), and the worker refuses to deliver to any other account. Mailboxes saved before that check existed have no `gmailSub` and are still accepted.

**Gmail app passwords** (`apps/courier`). The second way into Gmail, without Google's 100 places. An app password opens the whole account, so it has its own key (`courier-1`), its own table and its own container, and the worker must never be able to unlock one. `box.ts` is the only file that uses it and can only add mail; a unit test lists the calls it may make. The worker sends each message with the address the browser locked in with the mailbox password (`gmailAddress`), and the courier refuses if it isn't the app password's own. Mailboxes saved before that have no address and ask for their password again. `users.gmail_method` says which way is used. `GMAIL_APP_PASSWORDS` (`off`, `early`, `on`) switches it on in the api, and the website offers it only if it was built with `VITE_COURIER_KEY_PIN`.

**Who works on what.** Every mailbox belongs to one of 4,096 fixed shards. Workers claim shards with a 30-second lease, and each change of owner raises the shard's `fence`. Writes that move a mailbox's position or state go through `fenced()` in `apps/worker/src/store.ts`. `delivered()` is deliberately not fenced, because Gmail already has the message.

**Delivering a message** (`engine.ts`): `begin` records it in `inflight` and moves `last_uid`, then Gmail import (or the courier), then `delivered`. After a crash in between it is sent again, so a rare duplicate is accepted and a lost message is not. `delivered` keeps keyed hashes for about 30 days to recognise mail when a server renumbers its mailbox (`uidvalidity`).

**POP** (`pop.ts`, port 995; the port in the sealed secret decides, `mailboxes.protocol` is only for display). POP has text IDs, no numbers and no push, so each check is a new login about every 5 minutes. `numberPop()` in `store.ts` gives each message a rising number, and `epoch` plays the part of `uidvalidity`. A new epoch starts over by date when no known message is left, or when one that was gone is back. Fingerprints stay as long as the message is at the server, plus 30 days, so a server that briefly shows the wrong list can't flood Gmail. Servers that announce `EXPIRE 0` delete fetched mail and are refused.

**Errors** are a `SyncError` with a kind and a short fixed code. The kind decides what happens:
- `message`: only this message failed. It uses up one of its 5 attempts.
- `service`: Google or the server is at fault. No attempt is used and the mailbox backs off.
- `login`: after 3 the mailbox becomes `needs_password`.
- `revoked`: the user has to connect Gmail again.
- `lease`: another worker took over. Stop quietly.

Codes shown to users need a `mb_<code>` text in both languages in `apps/web/src/i18n/`.

**Changed credentials.** The api raises `mailboxes.secret_version` whenever the password or Gmail permission changes. A worker still using the old one stops, and its errors don't count. If the server or username changed, `source_key` differs and the mailbox starts over by date.

**Google sign-in** is two steps: identity first, then the Gmail permission, so people without a place (`waitlist` in the code) never see the second. The first also brings the profile picture: the api keeps a small copy in `pictures`, so the browser never loads anything from Google. The name that comes with it is not stored. Pictures start on the day the privacy policy names (`PICTURES_FROM` in `google.ts`; remove it once that has passed). Google allows 100 Gmail connections in total, ever, and Mailbridge will stay unverified (`gmail.insert` is a restricted scope, which needs a security assessment every year), so `service.gmail_places_used` never goes down.

**Mail servers are untrusted.** `net-guard.ts` checks every address before connecting, guard containers block private networks as a second layer, and `source.ts` caps the size of answers.

**Website.** Pages are picked by path in `App.tsx`; no router. `providers.ts` holds every known mail provider and what it needs first. List one only if `npm run providers-check` reaches it. Texts live in `i18n/en.ts` and `i18n/zh.ts`, and a key missing from one is a type error. The content policy in `vite.config.ts` allows nothing from other sites, so fonts and pictures must be in the build. The build also writes the welcome, privacy and terms pages into the HTML (`prerender.tsx`), so they can be read without JavaScript. So nothing those pages render may need the browser. `npm run dev` doesn't apply it: check with a `VITE_LOCAL_BUILD=1` build and `vite preview`. After saving a password, the dialog stays open until the worker has tried it (`LoginResult` in `Forms.tsx`).

## Changing things
- **Database:** migrations that are already on `main` are live. Add a new numbered file in `packages/core/migrations/` and never edit an old one.
- **Deploying:** a push to `main` goes live. Netlify rebuilds the website, and the server updates itself every night. The server's settings don't come from this repository: a new file under `deploy/` must be added to `deploy/stage.sh`, to the `paths=` line in `deploy/README.md` and to the same line on the server. A new secret means running the new `setup.sh` on the server before the update.
- **Containers:** a new workspace needs its `package.json` in `deploy/Dockerfile`. A container that exits counts as a failed update, so helpers must keep running.
- **Shell scripts:** `set -e` is ignored inside functions called from an `if`. `backup.sh` runs itself as a separate process for that reason.
- **Privacy policy:** `apps/web/src/Policy.tsx` makes promises, such as 7 days of backups and what is stored. If behaviour changes, change both languages.
- **Commits:** one per category, as `feat(api): …` or `fix(worker): …`, without `Co-Authored-By` or other attribution lines.
