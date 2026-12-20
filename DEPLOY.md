# Putting Wirdi online

One package holds everything: the built website, the server (accounts, backup, content, dashboard)
and this guide. It runs on any Linux server with Docker, behind the web server that already
handles HTTPS there (Nginx or Caddy).

- Website and app API: `https://wirdi.brandhubos.cloud`
- Admin dashboard: `https://admin.wirdi.brandhubos.cloud`

The package is `wirdi-site.tar.gz`. The repository's build makes a new one on every change
(branch `build-output`, folder `site/`).

## 1. Point the two names at the server

In the DNS of `brandhubos.cloud`, add two `A` records with the server's IP address:

```
wirdi.brandhubos.cloud        A   <server IP>
admin.wirdi.brandhubos.cloud  A   <server IP>
```

## 2. Put the package on the server and start it

Copy `wirdi-site.tar.gz` to the server (for example with `scp`), then on the server:

```
sudo mkdir -p /opt/wirdi && sudo chown "$USER" /opt/wirdi
tar -xzf wirdi-site.tar.gz -C /opt/wirdi
cd /opt/wirdi
docker compose -f server/docker-compose.yml up -d --build
curl -H "Host: wirdi.brandhubos.cloud" http://127.0.0.1:8787/api/v1/health
```

The last line must answer `{"ok":true,...}`. The server listens on `127.0.0.1:8787` only; the
database is kept in the Docker volume `wirdi-data`, so it survives updates.

No Docker on the server? Install Node 24, then run `node server/src/main.js` from `/opt/wirdi`
with `APP_DIR=/opt/wirdi/dist/web` and `WIRDI_DATA=/var/lib/wirdi` (as a service, so it restarts).

## 3. Create your admin sign-in

```
docker compose -f server/docker-compose.yml exec wirdi node server/src/cli.js admin:create you@example.com
```

It asks for a password on the terminal (12 characters or more). Nothing shows while you type.

## 4. Let the web server pass both names through, with HTTPS

**Nginx** (file `/etc/nginx/sites-available/wirdi`, then link it into `sites-enabled`):

```
server {
    listen 80;
    server_name wirdi.brandhubos.cloud admin.wirdi.brandhubos.cloud;
    client_max_body_size 5m;                 # the Quran text upload is about 1.5 MB
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d wirdi.brandhubos.cloud -d admin.wirdi.brandhubos.cloud
```

**Caddy** instead (it gets the certificates by itself), in the `Caddyfile`:

```
wirdi.brandhubos.cloud, admin.wirdi.brandhubos.cloud {
    reverse_proxy 127.0.0.1:8787
}
```

## 5. Add the content in the dashboard

Open `https://admin.wirdi.brandhubos.cloud`, sign in, open **Content**:

1. **Quran text.** On the Tanzil Project's site, page "Download Quran Text", choose **Uthmani** and
   **Text (with aya numbers)**, accept its terms and download. Upload that file unchanged. The page
   confirms 6,236 ayahs. Phones take the text the next time the app opens.
2. **Daily facts.** Write each fact with its source and publish it. The app shows one a day.

## 6. Check

Open `https://wirdi.brandhubos.cloud` on a phone. The browser offers "Install app" or "Add to Home
screen". Create a test account on the Account page, then find it under **Accounts** in the dashboard.

## The Android file and the privacy address

- The website offers "Download for Android" once the build has your signing key: see `RELEASE.md`.
- The privacy text has its own address for the app stores: `https://wirdi.brandhubos.cloud/privacy`.
- People can erase their account without the app at `https://wirdi.brandhubos.cloud/delete-account`.

## Settings you may change later

They are in `server/docker-compose.yml`; after a change run the `up -d` line of step 2 again.

| Setting | Default | Meaning |
|---|---|---|
| `ALLOW_SIGNUP` | `1` | `0` closes new accounts |
| `ALLOW_SHARING` | `0` | `1` lets people share their progress with you. Switch it on only after the legal steps for sensitive data (law 09-08: CNDP authorisation; a privacy policy that says it) |

## Updating

Copy the new `wirdi-site.tar.gz` to the server and repeat step 2. Accounts, backups and content stay.

## Backups of the server itself

Everything is one SQLite file in the volume. To copy it out while the server runs:

```
docker compose -f server/docker-compose.yml exec wirdi node -e "require('node:sqlite');new (require('node:sqlite').DatabaseSync)('/data/wirdi.db').exec(\"VACUUM INTO '/data/copy.db'\")"
docker compose -f server/docker-compose.yml cp wirdi:/data/copy.db ./wirdi-backup.db
```
