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
# Serve public/ locally (e.g., via zola serve or an ephemeral local server) and capture a headless screenshot
/run/current-system/sw/bin/chromium --headless --disable-gpu --screenshot=/tmp/verify.png --window-size=1280,1024 http://127.0.0.1:1111/
```

---

## 3. Alpine Linux Deployment Meta Script (`scripts/deploy-alpine.sh`)

`scripts/deploy-alpine.sh` is an idempotent POSIX shell script (`#!/bin/sh`, `set -eu`) that provisions a fresh Alpine Linux host from a Git repository using native `apk` packages.

### Quick Start

```sh
# Interactive mode (prompts for settings and asks confirmation)
sh scripts/deploy-alpine.sh

# Non-interactive mode (-y / --yes uses defaults + provided flags)
sh scripts/deploy-alpine.sh -y \
  --domain www.lachlans.world \
  --repo https://git.lachlans.world/spatoa/website.git \
  --branch main
```

### Supported Flags & Environment Variables

| Flag | Env Var | Default | Description |
| :--- | :--- | :--- | :--- |
| `-y`, `--yes` | `ASSUME_YES` | `false` | Skip interactive prompts/confirmation and use flags/defaults. |
| `--domain <host>` | `DOMAIN` | *(prompted)* | Domain served by Caddy with automatic HTTPS. |
| `--repo <url>` | `REPO_URL` | *(prompted)* | Git repository URL (HTTPS or `git@`/`ssh://`). |
| `--branch <name>` | `BRANCH` | `main` | Git branch tracked for deploys and webhook filtering. |
| `--web-root <path>` | `WEB_ROOT` | `/srv/website` | Root directory (`repo/`, `releases/`, `current/` symlink). |
| `--user <name>` | `SITE_USER` | `sitebuild` | Unprivileged system user owning builds and the webhook daemon. |
| `--webhook-port <port>` | `WEBHOOK_PORT` | `9000` | Localhost port for `webhook`. |
| `--webhook-path <path>` | `WEBHOOK_PATH` | `/hooks` | HTTPS path prefix proxied by Caddy (`<WEBHOOK_PATH>/<HOOK_ID>`). |
| `--hook-id <id>` | `HOOK_ID` | `deploy-site` | Hook identifier in `/etc/webhook/hooks.json`. |
| `--webhook-secret <str>` | `WEBHOOK_SECRET` | *(auto-generated)* | Shared HMAC-SHA256 secret stored at `/etc/lachlan-site/webhook.secret` (`0600`). |
| `--ssh-port <port>` | `SSH_PORT` | *(auto-detected or `22`)* | SSH port permitted in `/etc/nftables.nft` (active `$SSH_CONNECTION` port is also preserved). |
| `--extra-tcp-ports <csv>` | `EXTRA_TCP_PORTS` | *(empty)* | Extra TCP ports to allow in `nftables` (e.g. `2222,8443`). |
| `--extra-udp-ports <csv>` | `EXTRA_UDP_PORTS` | *(empty)* | Extra UDP ports to allow in `nftables` (e.g. `51820`). |
| `--acme-email <email>` | `ACME_EMAIL` | *(empty)* | Optional ACME TLS registration/alert email for Caddy (`tls <email>`). |
| `--upgrade-schedule <cron>` | `UPGRADE_SCHEDULE` | `0 4 * * *` | Cron expression for unattended `apk` upgrades. |
| `--auto-reboot <true\|false>` | `AUTO_REBOOT` | `true` | Automatically reboot if a kernel upgrade requires it. |
| `--dry-run` | `DRY_RUN` | `false` | Print actions without modifying the host. |

### Host Artifacts & Services Created

1. **Preflight Checks**: Verifies root UID, `/etc/alpine-release`, architecture, >=256MB free disk space, network reachability, and ensures the Alpine `community` repository is enabled in `/etc/apk/repositories`.
2. **Native Packages**: Installs `git`, `zola`, `caddy`, `webhook`, `nftables`, `logrotate`, `chrony`, `ca-certificates`, `curl`, `openssl`, `util-linux-misc` (`flock`), and `openrc` (plus `openssh-client` when using an SSH repo URL).
3. **Optional SSH Deploy Key**: For `git@` / `ssh://` URLs, generates `$WEB_ROOT/.ssh/id_ed25519`, populates `known_hosts` via `ssh-keyscan`, and (in interactive mode) pauses to let you add the public key to your Git host before cloning.
4. **Atomic Deploy & Rollback Helpers**:
   - `/usr/local/bin/lachlan-site-deploy`: Serialized via `flock` on `/var/lock/lachlan-site-deploy.lock`, fetches Git as `sitebuild`, runs `zola check` + `zola build`, atomically swaps `/srv/website/current`, and retains the latest 3 releases.
   - `/usr/local/bin/lachlan-site-rollback`: Supports `--list` to view releases or `[release-name]` (defaults to previous release) for `flock`-serialized atomic rollback.
5. **Native `webhook` Service (`/etc/webhook/hooks.json` + `/etc/init.d/lachlan-webhook`)**: Uses Alpine's `webhook` (`adnanh/webhook`) package bound to `127.0.0.1:<port>` with `-template` so the secret is read from `/etc/lachlan-site/webhook.secret` via `WEBHOOK_SECRET` at service start (no secrets stored in `hooks.json`). Validates `X-Hub-Signature-256` or `X-Gitea-Signature` HMAC-SHA256 and filters `refs/heads/<branch>`. Managed by OpenRC `supervise-daemon` in `default` runlevel.
6. **Modular Hardened Caddy Drop-in (`/etc/caddy/sites.d/<domain>.caddy`)**:
   - Ensures `/etc/caddy/Caddyfile` contains `import /etc/caddy/sites.d/*.caddy` without overwriting sibling site configs (`ctf`, `git`, etc.).
   - Automatic HTTPS with optional `tls <ACME_EMAIL>` and optional apex redirect (`lachlans.world` -> `www.lachlans.world` when `--domain` starts with `www.`).
   - Security headers: HSTS (`max-age=31536000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, stripped `Server` / `X-Powered-By`, and strict CSP (`script-src 'self' 'wasm-unsafe-eval'` without `'unsafe-inline'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: https:`, `object-src 'none'`, `frame-ancestors 'none'`).
   - Cache policy (`no-cache` for HTML/CSS/JS; `public, max-age=86400` for media/icons/fonts), dotfile blocking (`/.*`, `*/.*` -> `404`), HTTP method allowlisting (`POST` only with 2MB cap on `<WEBHOOK_PATH>/*`; `GET`/`HEAD` only on static files), `/404.html` error rewrite, and rotating JSON access logs (`/var/log/caddy/access.log`). Enabled in `default` runlevel.
7. **Time Sync, Log Rotation & OS Hardening**:
   - Enables `chronyd` in OpenRC `default` runlevel for accurate ACME/TLS clocks.
   - Configures `/etc/logrotate.d/lachlan-site` (`weekly`, `rotate 8`, `compress`) for `/var/log/lachlan-site/*.log` and `/var/log/unattended-upgrades.log`.
   - Applies `/etc/sysctl.d/99-hardening.conf` (SYN cookies, `rp_filter`, redirect/source-route disabling, `kptr_restrict`, `dmesg_restrict`, protected hardlinks/symlinks).
   - Applies lockout-safe key-only SSH hardening (`/etc/ssh/sshd_config.d/99-hardening.conf`) **only** when a non-empty `authorized_keys` file with a valid key is found.
8. **Dual-Stack `nftables` Firewall (`/etc/nftables.nft`)**: `table inet filter` dropping unsolicited input/forward traffic while allowing loopback, established/related connections, ICMP/ICMPv6, TCP `<SSH_PORT>` (plus active `$SSH_CONNECTION` port if different), `80`, `443`, and any `--extra-tcp-ports` / `--extra-udp-ports`. Enabled in `default` runlevel.
9. **Service-Aware Unattended Upgrades (`/usr/local/sbin/alpine-unattended-upgrade` + `/etc/crontabs/root`)**: Runs `apk update && apk upgrade --available --no-cache`, reloads/restarts `caddy` or `lachlan-webhook` if those packages upgraded, logs to `/var/log/unattended-upgrades.log`, and triggers `reboot` when `/lib/modules/$(uname -r)` is missing or `/var/run/reboot-required` exists (if `AUTO_REBOOT=true`).

### Operations & Rollback

```sh
# Trigger manual deploy
/usr/local/bin/lachlan-site-deploy

# List releases and roll back atomically to the previous release
/usr/local/bin/lachlan-site-rollback --list
/usr/local/bin/lachlan-site-rollback

# Inspect logs
tail -f /var/log/lachlan-site/deploy.log /var/log/lachlan-site/webhook.log /var/log/unattended-upgrades.log
```
