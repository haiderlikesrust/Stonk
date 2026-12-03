# Deploy Sigil on Dokploy

Sigil is one Docker image (the [`Dockerfile`](../Dockerfile) at the repo root): a Next.js server that serves the site and the API. It keeps everything in your own Postgres. Dokploy runs the two side by side:

| Dokploy service | What it is | Holds |
|---|---|---|
| **Application** `sigil` | This repository, built from the `Dockerfile` and run as a Docker Swarm service. Traefik sends your domain to it on port 3000. | Nothing. No keys, no state. |
| **Database** `sigil-db` | PostgreSQL 17 | The transparency log, identities, seals and the registry of coins launched on Sigil. With `SIGIL_FILE_STORE=database`, also every coin image, metadata file and seal proof |
| **Database** `sigil-redis` (optional) | Redis 7 | The read cache and rate-limit counters |

The server holds no secret keys. Creators' post-quantum keys never leave their browsers, and launches are signed in their wallets. The only credentials in the environment are the database URL, the Pinata token and your RPC URL.

## Set up

1. **Database.**
   - In your Dokploy project, choose **Create Service → Database → PostgreSQL**. Name it `sigil-db`, use image `postgres:17`, set a long alphanumeric password, and deploy.
   - Copy its **Internal Connection URL**. That is `DATABASE_URL`.
   - In its **Backups** tab, add an S3 destination and a daily schedule. The transparency log is the one thing that cannot be rebuilt: run one restore test before launch.
   - The tables are created on first start. There is no migration step to run.
2. **Application.**
   - Choose **Create Service → Application** and name it `sigil`.
   - In **General**, set the provider to GitHub (this repository and the branch you deploy from). A Git URL with a deploy key also works.
   - Set **Build Type** to **Dockerfile**, **Dockerfile Path** to `Dockerfile` and **Docker Context Path** to `.`.
3. **Environment.**
   - Paste [`deploy/dokploy.env.example`](../deploy/dokploy.env.example) and fill in `APP_ORIGIN`, `DATABASE_URL`, `PINATA_JWT` and `SOLANA_RPC_URL`.
   - These are runtime variables, read when the server starts. Nothing goes in **Build-time Arguments**.
   - Without `PINATA_JWT` the site runs, but launching is off: a coin's image and metadata would have nowhere to live. To keep those files in your own Postgres instead of on IPFS, see [Files in the database](#files-in-the-database).
4. **Domain.**
   - In **Domains**, add your domain with path `/`, container port **3000**, and HTTPS with Let's Encrypt. Point the domain's DNS at the VPS.
5. **Zero-downtime updates.** In **Advanced → Cluster Settings**:
   - **Swarm Settings → Update Config:**
     ```json
     { "Parallelism": 1, "Delay": 0, "FailureAction": "rollback", "Monitor": 60000000000, "MaxFailureRatio": 0, "Order": "start-first" }
     ```
   - **Swarm Settings → Rollback Config:**
     ```json
     { "Parallelism": 1, "Delay": 0, "FailureAction": "pause", "Monitor": 60000000000, "MaxFailureRatio": 0, "Order": "start-first" }
     ```
   - **Health Check:** the same check that is built into the image. Paste it anyway, so an update never starts without one:
     ```json
     { "Test": ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"], "Interval": 5000000000, "Timeout": 5000000000, "StartPeriod": 60000000000, "Retries": 3 }
     ```
   - Durations in these fields are in nanoseconds (5000000000 = 5 s).
   - With `start-first`, Swarm starts the new container, waits until it is healthy, and only then stops the old one. If the new one never becomes healthy, the old one keeps serving.
6. **Shared static files.**
   - In **Advanced → Volumes**, add a **Volume Mount** with volume name `sigil-static` and mount path `/app/.next/static`.
   - Each new container adds its build's scripts and styles there, next to earlier builds'. Files no build has used for 30 days are removed.
   - Without this volume updates still do not go down. The difference: someone who opened a page just before an update, and then clicks something that loads more code, may need to refresh.
7. **Deploy.** Click **Deploy** and follow the build log. Then open `https://your-domain/api/health`. It should show `"ok": true` and `"database": "postgres"`. `https://your-domain/api/status` shows `"ipfs": "pinata"` once the Pinata token is in place, or `"ipfs": "database"` with `SIGIL_FILE_STORE=database`.
8. **Optional:** turn on **Autodeploy** so every push to the branch deploys the same way.

## Files in the database

Set `SIGIL_FILE_STORE=database` (and leave `PINATA_JWT` empty) to keep coin images, metadata files and seal proofs in the `sigil_files` table instead of pinning them to IPFS. The site serves them from `APP_ORIGIN/api/ipfs/<address>`.

- **`APP_ORIGIN` must be the public `https://` address.** A coin's metadata link is built from it and written into the mint at launch; it cannot be changed afterwards. With any other value launching stays off.
- **Every launched coin then depends on this site.** If the domain, the server or the database goes away, those coins lose their image and metadata in wallets and explorers. Back up `sigil-db` before the first launch: the backup now holds the files as well as the log.
- **Each file is stored under the IPFS address of its bytes**, and the server checks the bytes against that address before serving them. Nobody can swap a stored file unnoticed, and the same files can be pinned to IPFS later under the same addresses.
- **Switching to Pinata later is safe.** Once `PINATA_JWT` is set, new files go to IPFS; files already in the database keep being served, so coins launched earlier keep working. Never empty the `sigil_files` table.
- Expect up to 2 MB per coin image. The database and its backups grow with every launch.

## Redis (optional)

One container works without Redis: the cache and the rate-limit counters live in its memory. Add Redis when you run more than one replica, or when you want the cache to survive updates.

- **Create Service → Database → Redis**, name it `sigil-redis`, deploy, and copy its **Internal Connection URL** into `REDIS_URL`. Redeploy the application.
- `/api/health` then shows `"cache": "redis"`. If Redis goes down, the server falls back to memory by itself and keeps serving.

## More than one replica

The server keeps no state of its own, so replicas are safe. Every write to the log goes through one Postgres function that serialises appends, so two replicas cannot fork the hash chain. Give them Redis so they share rate limits and cached StonkFun reads; otherwise each replica spends its own share of StonkFun's rate limit.

## Rules that keep updates seamless

- **Database changes must be additive.** Add tables and columns; do not rename or drop them in the same release as the code that stops using them. During an update, and after a rollback, the previous version runs against the new schema.
- **Changing settings needs a redeploy.** Settings are read when the server starts.
- **The static volume outlives versions.** Never point two different apps at `sigil-static`.
- **Never edit or delete rows in `sigil_files`.** A launched coin's metadata link points at them for good.
- **Never edit the log tables by hand.** Each entry carries the hash of the one before it. A changed row breaks every later hash, and anyone who kept an entry hash can show it.

## Check an update yourself

Leave this running while you click **Deploy**. It should print only `200`:

```bash
while true; do curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://your-domain/api/health; sleep 0.5; done
```

## Local check of the image

With Docker running, build the image and start it against a local Postgres:

```sh
docker build -t sigil .
docker network create sigil-test
docker run -d --name sigil-db --network sigil-test -e POSTGRES_PASSWORD=localTestOnly postgres:17-alpine
docker run --rm -p 3000:3000 --network sigil-test \
  -e DATABASE_URL=postgres://postgres:localTestOnly@sigil-db:5432/postgres \
  -e APP_ORIGIN=http://localhost:3000 -e SIGIL_DEV_IPFS=1 sigil
```

`SIGIL_DEV_IPFS=1` keeps pinned files in the cache for a day instead of on IPFS. It is for this local check only; never set it on the real site.

Reference: [Dokploy zero downtime](https://docs.dokploy.com/docs/core/applications/zero-downtime), [Dokploy advanced settings](https://docs.dokploy.com/docs/core/applications/advanced), [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting).
