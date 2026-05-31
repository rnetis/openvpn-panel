# OpenVPN Panel

A browser-based UI for managing OpenVPN users. Wraps the excellent [angristan/openvpn-install](https://github.com/angristan/openvpn-install) script so you don't have to SSH in every time someone needs a certificate.

Built because I got tired of typing `bash openvpn-install.sh` a dozen times a day. Runs on Node.js + Express with a dark-themed SPA frontend.

---

## What it does

- **List all clients** — see who has valid certs, who's revoked, who's expired
- **Add clients** — pick an expiry (30d to 10 years, or a specific date), get a downloadable .ovpn instantly
- **Revoke clients** — one click, adds to CRL, boots them off immediately
- **Renew certs** — extend expiry without recreating from scratch
- **Live connections** — see who's connected, their real IP, VPN IP, and transfer stats
- **Server info** — port, protocol, cipher, service status at a glance

---

## Requirements

- **Node.js 18+** — tested on 20.x, probably works on 18+
- The **angristan/openvpn-install** script installed on your server
- Must run as **root** (the install script needs sudo anyway)

---

## Setup

### 1. Get the files on your server

```bash
scp -r openvpn-panel/ root@your-server:/opt/openvpn-panel
```

### 2. Install deps

```bash
cd /opt/openvpn-panel/backend
npm install
```

### 3. Configure

Set these environment variables (or drop them in a `.env`):

| Variable | Default | What it does |
|---|---|---|
| `OVPN_SCRIPT` | `/root/openvpn-install.sh` | Path to the install script |
| `OVPN_DIR` | `/root` | Where .ovpn files get saved |
| `PORT` | `7474` | What port the panel listens on |

### 4. Run it

```bash
# quick start
node server.js

# or set it up as a service so it survives reboots:
cat > /etc/systemd/system/ovpn-panel.service <<'EOF'
[Unit]
Description=OpenVPN Web Panel
After=network.target

[Service]
ExecStart=/usr/bin/node /opt/openvpn-panel/backend/server.js
Restart=always
User=root
Environment=PORT=7474
Environment=OVPN_SCRIPT=/root/openvpn-install.sh

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now ovpn-panel
```

### 5. Open it

Point your browser to `http://your-server-ip:7474`.

---

## ⚠️ Security notes

This panel doesn't have authentication built in. Don't expose it directly to the internet. Put it behind nginx with:

- **HTTP Basic Auth** (or OAuth2 if you're fancy)
- **HTTPS** — Let's Encrypt is free
- **Firewall** — restrict port 7474 to trusted IPs

Example nginx config:

```nginx
server {
    listen 443 ssl;
    server_name panel.your-domain.com;
    ssl_certificate /etc/letsencrypt/live/panel.your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/panel.your-domain.com/privkey.pem;

    auth_basic "OpenVPN Panel";
    auth_basic_user_file /etc/nginx/.htpasswd;

    location / {
        proxy_pass http://127.0.0.1:7474;
    }
}
```

---

## Project structure

```
openvpn-panel/
├── backend/
│   ├── server.js        # express server, all the API endpoints
│   └── package.json
└── frontend/
    └── public/
        ├── index.html   # the whole UI in one file (CSS + JS inline)
        ├── sw.js        # service worker for offline caching
        ├── manifest.json
        └── icon.svg
```

## API reference

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/clients` | List all clients |
| POST | `/api/clients` | Add a client `{ name: "bob" }` |
| DELETE | `/api/clients/:name` | Revoke a client |
| GET | `/api/clients/:name/download` | Download .ovpn config |
| POST | `/api/clients/:name/renew` | Renew cert `{ certDays: 365 }` |
| GET | `/api/status` | Connected clients |
| GET | `/api/server/info` | Server configuration |

---

## Why not just use the script directly?

You can! The script is great. But if you manage more than a handful of users, clicking buttons in a browser beats copy-pasting names into a terminal. Also the visual expiry bars make it obvious who's about to expire before they start complaining.
