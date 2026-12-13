# Deploying the GLGS MERN app

One Node process serves both the API (`/api/v1`) and the built React app, so there is one domain and no CORS.
MongoDB must be a **replica set** (transactions). The old MySQL app has been removed from the repo (it is in git history before Dec 2026).

## 1. Choose hosting

**Decided (2026-12): database = MongoDB Atlas.** Only the Node host is still open.

| Option                                        | Good for            | Notes                                                                                              |
| --------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------- |
| **MongoDB Atlas + a Node host** (recommended) | least upkeep        | Atlas M0/M10 is a replica set with backups. Node host: any VPS, Render, Railway, Hostinger **VPS** |
| One VPS, MongoDB on the same machine          | lowest monthly cost | run `mongod --replSet rs0` and `rs.initiate()` once; you own its backups                           |
| Hostinger **shared** hosting                  | not possible        | cannot run MongoDB or a long-running Node process                                                  |

Pick the Atlas region nearest to the shop (Mumbai `ap-south-1`). In Atlas → Network Access allow only the server's IP.

## 1b. Hostinger Business / Cloud web hosting (Node.js app from GitHub)

hPanel → Websites → add a website → Node.js app from GitHub, repository `pirento/Glgs-llp`, branch `main`:

| Setting         | Value                                                                                   |
| --------------- | --------------------------------------------------------------------------------------- |
| Node.js version | 22                                                                                      |
| Framework       | Express (or Other)                                                                      |
| Root directory  | `.` (repo root)                                                                         |
| Build script    | `build` (root `package.json`: builds `client/` and installs `server/`)                  |
| Entry file      | `server/src/server.js`                                                                  |
| Env variables   | `NODE_ENV`, `APP_URL`, `MONGODB_URI`, `JWT_SECRET`, `SETUP_KEY` (+ optional ones below) |

`MONGODB_URI` must hold the user and password itself (`mongodb+srv://USER:PASSWORD@cluster…/glgs?retryWrites=true&w=majority`); separate username/password variables are not read. Hostinger loads the entry file with `require()`, so keep top-level `await` out of `server/src/server.js`.

Every push to `main` builds and deploys again. In Atlas → Network Access allow the hosting server's outgoing IP (or `0.0.0.0/0` with a long database password).

## 2. Server setup (Node 22)

```bash
git clone https://github.com/pirento/Glgs-llp.git && cd Glgs-llp
(cd client && npm ci && npm run build)        # makes client/dist
(cd server && npm ci --omit=dev)
cp server/.env.example server/.env            # then fill it in — never commit .env
```

Fill `server/.env` (see `.env.example` for every key):

| Key                 | Value                                                                                                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`          | `production`                                                                                                                                                                                             |
| `MONGODB_URI`       | Atlas connection string (`mongodb+srv://…/glgs`) or `mongodb://127.0.0.1:27017/glgs?replicaSet=rs0`                                                                                                      |
| `JWT_SECRET`        | 32+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`                                                                                                  |
| `SETUP_KEY`         | a one-time secret; the first owner account cannot be made without it in production                                                                                                                       |
| `APP_URL`           | `https://glgsjewellers.com`                                                                                                                                                                              |
| `SMTP_URL`          | optional, turns on "Password bhool gaye?" email. Gmail: `smtps://EMAIL:APP_PASSWORD@smtp.gmail.com:465` (`@` in the email written as `%40`; app password from Google account → Security → App passwords) |
| `MAIL_FROM`         | `GLGS Jewellers <glgs.jewellers.llp@gmail.com>`                                                                                                                                                          |
| `BACKUP_DIR`        | `backups` (or `off` if the host backs up)                                                                                                                                                                |
| `BACKUP_S3_*`       | Cloudflare R2 / Backblaze bucket for an off-site copy of every backup (recommended)                                                                                                                      |
| `ANTHROPIC_API_KEY` | optional, turns on AI munim                                                                                                                                                                              |

The server refuses to start in production without `MONGODB_URI` and a strong `JWT_SECRET`.

Start and keep it running (PM2 example):

```bash
cd server && npx pm2 start src/server.js --name glgs && npx pm2 save && npx pm2 startup
curl -s localhost:3000/api/v1/health      # {"success":true,"data":{"ok":true,"db":"up",…}}
```

## 3. HTTPS and domain

Put Nginx (or Caddy) in front and point `glgsjewellers.com` to the server. The app sets `trust proxy`, secure cookies and a strict CSP.

```nginx
server {
  server_name glgsjewellers.com;
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto $scheme; }
}
```

Then `certbot --nginx -d glgsjewellers.com` (Caddy does HTTPS by itself).

## 4. First login

Open the site → "Pehli baar: owner account banao" → name, email, password (12+), `SETUP_KEY` → set up the authenticator (2FA) → **write down the backup codes**. Then Users → add staff / CA with a temporary password.

## 5. Move the old data (cutover day)

**Not needed now** — the shop starts fresh on the new app (owner decision 2026-12). Keep these steps only in case old MySQL data is ever wanted.

1. Tell staff not to use the old app; take a MySQL dump (`mysqldump glgs > glgs-before-cutover.sql`) and keep it safe.
2. With an **empty** MongoDB (no owner setup yet, or only the owner account):
   ```bash
   cd server && npm i --no-save mysql2
   MYSQL_URL='mysql://user:pass@old-host:3306/glgs' MYSQL_TZ=+05:30 npm run migrate-mysql
   ```
3. Every line of the printed check must say `OK` (counts, bill total, payments, khata balance, girvi, stock, karigar, advances). If any says `XX`, keep the old app, drop the Mongo database and ask for help.
4. Old users are copied without a usable password: `npm run reset-password -- owner@email` for the owner, then reset staff from the Users page.
5. Spot-check five parties' udhaar and the last ten bills against the old app, then switch the domain to the new app.

## 6. Backups and restore

- Daily backup file in `BACKUP_DIR` (and to the bucket if `BACKUP_S3_*` is set); the dashboard warns when the last one is older than `system.backup_alert_hours`.
- Download one from the Backup page every week and keep it on Drive / a pen drive.
- Restore (replaces all data, asks you to type RESTORE): `cd server && npm run backup -- restore backups/FILE`.
- Atlas also keeps its own snapshots on paid tiers.

## 7. Updates

```bash
git pull && (cd client && npm ci && npm run build) && (cd server && npm ci --omit=dev) && npx pm2 restart glgs
```

Turn on Settings → System → Maintenance mode before a big update; only the owner can use the app while it is on.

## Checks before going live

- [ ] `/api/v1/health` says `db: up`
- [ ] HTTPS works, `http://` redirects
- [ ] Owner has 2FA and saved backup codes; `security.require_2fa` is on
- [ ] Backup page shows a fresh backup (and "cloud par bhi" if a bucket is set)
- [ ] Settings → shop, bank, UPI, GST, bill series are right; a test bill prints correctly on A4 and 80 mm
- [ ] Migration check all `OK`, spot-checks done
