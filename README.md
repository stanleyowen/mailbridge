![Any mailbox, inside Gmail. Letters from a school, a work and a family mailbox cross a bridge into one Gmail inbox.](docs/assets/hero.svg)

# Mailbridge

[![CI](https://github.com/stanleyowen/mailbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/stanleyowen/mailbridge/actions/workflows/ci.yml)

Mailbridge copies new mail from your school, work or personal mailbox into Gmail, day and night. You read, search and label all of it in one place, and the old mailbox stays exactly as it was.

In January 2027 Gmail [stops fetching mail from other accounts](https://support.google.com/mail/answer/16604719). Mailbridge does that job from outside Gmail. It is free, open source, and has no advertising.

**[Open Mailbridge](https://mailbridge.stanleyowen.com)** · [Will my mailbox work?](#will-my-mailbox-work) · [How it works](#how-it-works) · [Where your password goes](#where-your-password-goes) · [Run your own](#run-your-own)

> [!NOTE]
> **Status: early.** The author has reviewed the security; nobody independent has yet. Read [what this can't prevent](#what-this-cant-prevent) before you add a mailbox.

## What you get
- **New mail within seconds**, or in about a minute on older servers.
- **A label for each mailbox**, so you can see where a message came from.
- **A quiet start.** Only new mail is copied, or also the last 7 days if you like.
- **Up to 3 mailboxes** per person, in English or 繁體中文.

It copies the inbox, not other folders. It only brings mail in, so a reply from Gmail comes from your Gmail address.

## Will my mailbox work?

| What you need | Providers |
|---|---|
| Your usual password | HiNet, and most schools, companies and web hosts with IMAP |
| An app password | Yahoo, iCloud, AOL, Fastmail, Yandex, another Gmail |
| To turn on IMAP first | GMX, WEB.DE, Naver, and Zoho Mail if your plan has it |
| An authorization code | 163, 126 |
| **Not possible yet** | Outlook, Hotmail, Microsoft 365, Proton Mail, Tuta |

The website tells you what to do for each one. The worker can also fetch over POP, but the website doesn't offer that yet.

## How it works

```mermaid
flowchart TB
  browser["<b>Your browser</b><br/>locks the password"]
  api["<b>api</b><br/>accounts, sign-in"]
  db[("<b>Postgres</b><br/>locked passwords")]
  source["<b>Your mailbox</b><br/>IMAP or POP"]
  worker["<b>worker</b><br/>fetches mail"]
  courier["<b>courier</b><br/>only adds mail"]
  gmail["<b>Your Gmail</b>"]

  browser -- "locked password" --> api
  api -- "can store it, not read it" --> db
  db --> worker
  source -- "read-only" --> worker
  worker -- "with Google's permission" --> gmail
  worker -- "with an app password" --> courier
  courier --> gmail

  classDef key fill:#0b6b53,stroke:#0b6b53,color:#ffffff
  class worker,courier key
```

The two green programs each hold a private key. Nothing else can unlock a password.

1. **Note it.** The worker sees a new message and records it as in flight before doing anything else.
2. **Copy it.** The message passes through memory into Gmail. Subjects, senders and text are never stored.
3. **Confirm it.** Once Gmail has the message, a keyed fingerprint is kept for about 30 days, to recognise the message if your mail server renumbers its mailbox.
4. **If something breaks in between,** the message is sent again. You may rarely see one twice, which is better than losing it.

Mailboxes are spread over 4,096 shards. Workers claim them with 30-second leases, so another worker can take over when one stops.

### Two ways into Gmail

| | Google's permission | Gmail app password |
|---|---|---|
| What it allows | Adding mail and managing labels | The whole Gmail account |
| Who delivers | The worker | The courier, which has no code to read or delete |
| Places | 100 in total, ever | No limit |
| Choose it | If you can | If no place is left and you accept the risk |

Google limits unverified apps to 100 people. Verification needs a security assessment every year, which is too much for a free service, so Mailbridge stays unverified.

## Where your password goes
- **Your browser locks it** with a public key before sending it. The website refuses any key other than the one it was built with.
- **It only works for you.** Your Google account's ID is locked in with the password. The worker checks it, so even a hacked api can't send your mail to someone else's Gmail.
- **Your old mailbox is opened read-only.** Nothing is deleted, moved or marked as read.

| | Mailbox password | Gmail app password |
|---|---|---|
| `api` | stores it locked, can't read it back | stores it locked, can't read it back |
| `worker` | **can unlock it** | no access |
| `courier` | no access | **can unlock it** |
| `monitor` | no access | no access |
| Backups | locked | left out |

The worker talks to mail servers that strangers choose, which is why it never sees an app password.

### What this can't prevent
The worker must log in for you, so someone with full control of the running server could read active passwords, and with an app password read and delete that person's Gmail. The same goes for anyone able to change the website's code.

Found a weakness? Please follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Run your own
The programs run on one small Linux server with Docker, behind a Cloudflare Tunnel, with no open ports. The website is a separate static build, for example on Netlify. No paid services are needed. Your own copy also gets its own 100 places from Google.

**[Follow the server guide →](deploy/README.md)** It covers setup, updates, alerts, backups and restoring.

## Development
Needs Node 22.17+ and Docker. Node runs the TypeScript directly; only the website has a build step.
```sh
npm ci
npm run typecheck
npm run test:unit
npm run dev:up            # Postgres and Dovecot, loopback only
npm run test:integration
```

To try the whole thing with a stand-in Google, run these in two terminals. Any address works, with the password `dev`.
```sh
npm run site              # api, worker and courier
npm run dev -w @mailbridge/web
```

<details>
<summary>More commands</summary>

```sh
npm run load -- 300       # memory and delivery time for 300 mailboxes
npm run providers-check   # do the mail servers the website suggests still answer?
npm run dev:down          # deletes the test data
```
</details>

### Layout

| Folder | What it does |
|---|---|
| [`apps/worker`](apps/worker) | The sync engine. The only part that can unlock mailbox passwords |
| [`apps/courier`](apps/courier) | Adds mail to Gmail for people who use an app password. The only part that can unlock those |
| [`apps/api`](apps/api) | Accounts, Google sign-in, mailboxes |
| [`apps/web`](apps/web) | The website |
| [`apps/monitor`](apps/monitor) | Tells the operator on Discord when something is wrong |
| [`apps/admin`](apps/admin) | Prepares the database |
| [`packages/core`](packages/core) | Sealed secrets, network checks, input validation, database schema |
| [`deploy`](deploy) | Containers, network guards and backups for one server |
| [`dev`](dev) | Throwaway Postgres and Dovecot for tests, a load test, and scripts to try real Gmail |
| [`docs`](docs) | [How Gmail behaved when tested](docs/gmail-behaviour.md), and the plan behind app passwords |

### Rules that must not be broken
- **Never lose mail.** Record a message as in flight before sending it. Treat it as deleted at the source only when the live server confirms it: after a disconnect, ImapFlow can answer "nothing" instead of failing.
- **Never change the source mailbox.** `source.ts` opens it read-only and has no way to write.
- **Never store or log** passwords, server replies, subjects, senders or bodies. Errors are short fixed codes.
- **The courier never reads.** `box.ts` is the only file that uses an app password, always with `imap.gmail.com`, and it can only add. A test lists the calls it may make.
- **Never connect to an address** that `net-guard.ts` has not checked.
- **Running it costs nothing.** No paid services. The key that unlocks passwords is a file on the server, so it must stay out of the database, its backups and the api.

## Licence
[AGPL-3.0](LICENSE). If you run a changed version for other people, share your changes.
