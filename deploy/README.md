# Running Mailbridge on one server

Containers on any Linux machine with Docker, reached through a Cloudflare Tunnel. No ports are opened and nothing needs `sudo`. The website is a separate static build (Netlify, see `netlify.toml`).

| Container | Can reach | Holds |
|---|---|---|
| `postgres` | nothing | locked passwords |
| `admin` | database | database owner login |
| `api` | database, port 443 | public key |
| `worker` | database, ports 443 and 993 | private key |
| `cloudflared` | `api`, Cloudflare | tunnel token |

`api` and `worker` share a network with a guard container whose firewall drops every private address, so they cannot reach the home network even if their own checks fail. They have no right to change it.

## First time
1. `./deploy/stage.sh /path/to/mailbridge`, then in that folder `./setup.sh`. It makes the keys in `secrets/` and prints `VITE_KEY_PIN` for `netlify.toml`.
2. Google Cloud: a Web client with redirect `https://<api address>/callback`. Put its secret in `secrets/google_client_secret` (`chmod 600`).
3. `cp .env.example .env && chmod 600 .env`, then fill it in. For other addresses than the defaults, also set `ORIGIN` and `API_ORIGIN`. Both must be under the same domain.
4. Cloudflare: Networks > Tunnels > create one, public hostname `<api address>` to `http://api:8787`.
5. `docker compose --profile tunnel up -d --build --wait`

The containers run as user 1000, which must own `secrets/` and `data/`.

## Updates
A nightly script on the server fetches the repository, runs the `test` stage, rebuilds, and goes back to the previous version if anything is unhealthy. Its entry for this app:
```
name=mailbridge mode=sync repo=https://github.com/stanleyowen/mailbridge.git dir=~/server/mailbridge profiles=tunnel keep=secrets paths=package.json,package-lock.json,.npmrc,tsconfig.json,packages,apps,.dockerignore,deploy/Dockerfile:Dockerfile,deploy/docker-compose.yml:docker-compose.yml,deploy/guard:guard,deploy/setup.sh:setup.sh,deploy/.env.example:.env.example test=npm run typecheck && npm run test:unit
```

## Running it
- **Open or close sign-ups** (`true` or `false`). `EARLY_ACCESS` accounts can always sign up:
  ```
  docker compose exec postgres sh -c 'PGPASSWORD=$(cat /run/secrets/db_owner) psql -h 127.0.0.1 -U postgres mailbridge -c "UPDATE service SET signups_open = false"'
  ```
- **Stop all mail at once:** `docker compose stop worker`.
- **Back up** `secrets/` and the database separately. Together they unlock every password. Without `secrets/sealing_private`, everyone has to enter their password again.
