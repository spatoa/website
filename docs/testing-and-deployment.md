# Local Verification, Testing & Alpine Deployment

---

## 1. Local Build & Unit Testing

All builds and checks run inside the Nix dev shell (`flake.nix`):

```bash
# Link & template check + static build (should complete in <50ms)
nix develop --command zola check
nix develop --command zola build

# Unit tests for Desert Golfing physics/saves and Sequencer Blueprint serialization
nix develop --command node scripts/test-desert-golfing.js

# Syntax check standalone JS files
nix develop --command node --check static/js/component-host.js static/js/gimmicks.js static/js/music-player.js static/js/game-engine.js static/js/window-manager.js
```

---

## 2. Headless Browser Verification (`AGENTS.md` Chromium Policy)

Per `AGENTS.md`, automated browser checks must **only** invoke `/run/current-system/sw/bin/chromium` (never `google-chrome` or `chrome`).

```bash
# Build first, then capture screenshots of /, /desktop/, and /golf/ into /tmp
nix develop --command zola build
VERIFY_OUT_DIR=/tmp/website-verify nix develop --command node scripts/verify-browser.js
```

`scripts/verify-browser.js` serves `public/` on an ephemeral `127.0.0.1` port and writes `verify_portal.png`, `verify_desktop.png`, and `verify_golf_pwa.png` to `VERIFY_OUT_DIR` (default `.verify-screenshots/`, keep out of git commits).

---

## 3. Alpine Linux Deployment Meta Script (`scripts/deploy-alpine.sh`)

`scripts/deploy-alpine.sh` is an idempotent POSIX shell script (`#!/bin/sh`, `set -eu`) that provisions a fresh Alpine Linux host from a Git repository.

### Quick Start

```sh
sh scripts/deploy-alpine.sh \
  --domain www.lachlans.world \
  --repo https://git.lachlans.world/spatoa/website.git \
  --branch main
```

### Supported Flags & Environment Variables

| Flag | Env Var | Default | Description |
| :--- | :--- | :--- | :--- |
| `--domain <host>` | `DOMAIN` | *(required)* | Domain served by Caddy with automatic HTTPS. |
| `--repo <url>` | `REPO_URL` | *(required)* | Git repository URL containing the Zola site. |
| `--branch <name>` | `BRANCH` | `main` | Git branch tracked for deploys and webhook filtering. |
| `--web-root <path>` | `WEB_ROOT` | `/srv/website` | Root directory (`repo/`, `releases/`, `current/` symlink). |
| `--user <name>` | `SITE_USER` | `sitebuild` | Unprivileged system user owning builds and the webhook daemon. |
| `--webhook-port <port>` | `WEBHOOK_PORT` | `9000` | Localhost port for the webhook listener. |
| `--webhook-path <path>` | `WEBHOOK_PATH` | `/_webhook` | HTTPS path proxied by Caddy to the webhook listener. |
| `--webhook-secret <str>` | `WEBHOOK_SECRET` | *(auto-generated)* | Shared HMAC-SHA256 secret stored at `/etc/lachlan-site/webhook.secret` (`0600`). |
| `--upgrade-schedule <cron>` | `UPGRADE_SCHEDULE` | `0 4 * * *` | Cron expression for unattended `apk` upgrades. |
| `--auto-reboot <true\|false>` | `AUTO_REBOOT` | `true` | Automatically reboot if a kernel upgrade requires it. |
| `--dry-run` | `DRY_RUN` | `false` | Print actions without modifying the host. |

### Host Artifacts & Services Created

1. **Preflight Checks**: Verifies root UID, `/etc/alpine-release`, architecture, >=256MB free disk space, network reachability, and ensures the Alpine `community` repository is enabled in `/etc/apk/repositories`.
2. **Packages**: Installs `git`, `zola`, `caddy`, `python3`, `ca-certificates`, `curl`, `openssl`, `util-linux-misc` (`flock`), and `openrc`.
3. **Atomic Deploy Helper (`/usr/local/bin/lachlan-site-deploy`)**: Serialized via `flock` on `/var/lock/lachlan-site-deploy.lock`, fetches Git as `sitebuild`, runs `zola check` + `zola build`, atomically swaps `/srv/website/current`, and retains the latest 3 releases.
4. **Webhook Listener (`/usr/local/bin/lachlan-webhook.py` + `/etc/init.d/lachlan-webhook`)**: Pure Python 3 `ThreadingHTTPServer` bound to `127.0.0.1:<port>`. Validates `X-Hub-Signature-256`, `X-Forgejo-Signature`, or `X-Gitea-Signature` using `hmac.compare_digest`, filters `push` events for `refs/heads/<branch>`, and spawns `lachlan-site-deploy`. Managed by OpenRC `supervise-daemon` in the `default` runlevel.
5. **Caddy (`/etc/caddy/Caddyfile`)**: Automatic TLS, `zstd`/`gzip` compression, security headers, static `file_server` rooted at `/srv/website/current`, `/404.html` error rewrite, and `reverse_proxy` on `<WEBHOOK_PATH>`. Enabled in `default` runlevel.
6. **Unattended Upgrades (`/usr/local/sbin/alpine-unattended-upgrade` + `/etc/crontabs/root`)**: Runs `apk update && apk upgrade --available --no-cache` logging to `/var/log/unattended-upgrades.log`, checks whether `/lib/modules/$(uname -r)` is missing or `/var/run/reboot-required` exists, and triggers `reboot` if `AUTO_REBOOT=true` (`crond`, `caddy`, and `lachlan-webhook` automatically restart via OpenRC `default` runlevel).

### Operations & Rollback

```sh
# Trigger manual deploy
/usr/local/bin/lachlan-site-deploy

# Inspect logs
tail -f /var/log/lachlan-site/deploy.log /var/log/lachlan-site/webhook.log /var/log/unattended-upgrades.log

# Roll back to a previous release
ls -1dt /srv/website/releases/*
ln -sfn /srv/website/releases/<timestamp-sha> /srv/website/current
```
