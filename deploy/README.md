# Running Mailbridge on one server

Containers on any Linux machine with Docker, reached through a Cloudflare Tunnel. No ports are opened and nothing needs `sudo`. The website is a separate static build (Netlify, see `netlify.toml`).

| Container | Can reach | Holds |
|---|---|---|
| `postgres` | nothing | locked passwords |
| `admin` | database | database owner login |
| `api` | database, port 443 | public key |
| `worker` | database, `courier`, ports 443, 993 and 995 | private key for mailbox passwords |
| `courier` | database, port 993 | private key for Gmail app passwords |
| `monitor` | database, port 443 | Discord webhook, a login that sees states but no secrets |
| `backup` | database | database owner login |
| `cloudflared` | `api`, Cloudflare | tunnel token |

`api`, `worker` and `courier` each share a network with a guard container whose firewall drops every private address, so they cannot reach the home network even if their own checks fail. They have no right to change it.

## First time
1. `./deploy/stage.sh /path/to/mailbridge`, then in that folder `./setup.sh`. It makes the keys in `secrets/` and prints `VITE_KEY_PIN` and `VITE_COURIER_KEY_PIN` for `netlify.toml`.
2. Google Cloud: a Web client with redirect `https://<api address>/callback`. Put its secret in `secrets/google_client_secret` (`chmod 600`). Under Data Access, list the permissions the api asks for: `openid`, `email`, `profile`, `gmail.insert` and `gmail.labels`. Under Audience, publish the app ("In production") without asking for verification: in Testing, only people you list can connect, and each permission ends after 7 days.
3. `cp .env.example .env && chmod 600 .env`, then fill it in. For other addresses than the defaults, also set `ORIGIN` and `API_ORIGIN`. Both must be under the same domain.
4. Optional alerts: put a Discord webhook address in `secrets/discord_url` and your own Google address in `ALERT_ACCOUNTS`.
5. Cloudflare: Networks > Tunnels > create one, public hostname `<api address>` to `http://api:8787`.
6. `docker compose --profile tunnel up -d --build --wait`

The containers run as user 1000, which must own `secrets/` and `data/`.

## Updates
A nightly script on the server fetches the repository, runs the `test` stage, rebuilds, and goes back to the previous version if anything is unhealthy. Its entry for this app:
```
name=mailbridge mode=sync repo=https://github.com/stanleyowen/mailbridge.git dir=~/server/mailbridge profiles=tunnel keep=secrets paths=package.json,package-lock.json,.npmrc,tsconfig.json,packages,apps,.dockerignore,deploy/Dockerfile:Dockerfile,deploy/docker-compose.yml:docker-compose.yml,deploy/guard:guard,deploy/backup:backup,deploy/setup.sh:setup.sh,deploy/restore.sh:restore.sh,deploy/.env.example:.env.example test=npm run typecheck && npm run test:unit
```

If an update adds a secret, run `./setup.sh` in the server folder before it is deployed.

## Gmail app passwords
Off by default. To switch them on:
1. `./setup.sh` in the server folder makes the courier's key, token and database login, and prints `VITE_COURIER_KEY_PIN`. Do this before the update that brings the courier.
2. Set `GMAIL_APP_PASSWORDS=early` in `.env` to try it with the `EARLY_ACCESS` accounts, then `on` for everyone. `docker compose up -d` applies it.
3. Put `VITE_COURIER_KEY_PIN` in `netlify.toml`. Until then the website doesn't offer it.

`off` stops new ones; the ones in use keep working. **Stop all delivery with app passwords at once:** `docker compose stop courier`. The mail waits.

## Alerts
`monitor` looks once a minute and writes to Discord once per problem: Gmail needs reconnecting (and a day before that), a mailbox needs its password or is stuck, messages that could not be copied, no worker, no recent backup. Only the accounts in `ALERT_ACCOUNTS` are mentioned, never other people's. While the Google project is in Testing keep `GMAIL_ACCESS_DAYS=7`; once it is in production, verified or not, set it to `0` in `.env`.

The server can't report its own outage. That needs a check from outside. GitHub Actions doesn't work for it here: on 2026-12-28 the live site answered GitHub's servers with 403, most likely Cloudflare's bot protection.

## Backups
`backup` dumps the database once a day into `data/backups`, restores each dump into a scratch database, and keeps it only if that worked. Dumps are deleted after 7 days, as the privacy policy says.
- **Make one now:** `docker compose exec backup /backup.sh now`
- **Restore:** `./restore.sh data/backups/<file>`. People who deleted their account after the backup come back, so delete them again. Gmail app passwords are never in a backup: their owners are asked for a new one.
- **Limit:** the dumps are on the same disk as the database. Copy one elsewhere if losing the disk must not lose the accounts, never next to `secrets/`.
- `setup.sh` marks `secrets/` and `data/` so that general backups like Borg with `--exclude-caches` skip them. Otherwise one backup would hold both the key and the locked passwords, and keep deleted accounts for longer than promised.

## Running it
- **Open or close sign-ups** (`true` or `false`). `EARLY_ACCESS` accounts can always sign up:
  ```
  docker compose exec postgres sh -c 'PGPASSWORD=$(cat /run/secrets/db_owner) psql -h 127.0.0.1 -U postgres mailbridge -c "UPDATE service SET signups_open = false"'
  ```
- **Stop all mail at once:** `docker compose stop worker`.
- **Keep a copy of `secrets/`** (without `courier_private`, which is easy to replace) somewhere safe, away from the database dumps. Together they unlock every password. Without `secrets/sealing_private`, everyone has to enter their password again; without `secrets/courier_private`, only a new Gmail app password.
