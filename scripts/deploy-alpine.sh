#!/bin/sh
# ==============================================================================
# Lachlan's World — Alpine Linux Deployment Meta Script
#
# Provisions a fresh Alpine Linux host with:
#   - Preflight host, repository, disk, and network validation
#   - Unprivileged build/webhook user (default: sitebuild)
#   - Atomic Zola static site deployment from Git (/usr/local/bin/lachlan-site-deploy)
#   - HMAC-SHA256 verified webhook listener (Forgejo/Gitea/GitHub) + OpenRC service
#   - Caddy web server with auto-HTTPS, 404.html error handling, and webhook proxy
#   - Cron-scheduled unattended apk upgrades with conditional kernel reboot
#
# Usage:
#   sh scripts/deploy-alpine.sh --domain www.lachlans.world --repo https://git.lachlans.world/spatoa/website.git
# ==============================================================================
set -eu

# ------------------------------------------------------------------------------
# Defaults (override via CLI flags or environment variables)
# ------------------------------------------------------------------------------
DOMAIN="${DOMAIN:-}"
REPO_URL="${REPO_URL:-}"
BRANCH="${BRANCH:-main}"
WEB_ROOT="${WEB_ROOT:-/srv/website}"
SITE_USER="${SITE_USER:-sitebuild}"
WEBHOOK_PORT="${WEBHOOK_PORT:-9000}"
WEBHOOK_PATH="${WEBHOOK_PATH:-/_webhook}"
WEBHOOK_SECRET="${WEBHOOK_SECRET:-}"
UPGRADE_SCHEDULE="${UPGRADE_SCHEDULE:-0 4 * * *}"
AUTO_REBOOT="${AUTO_REBOOT:-true}"
DRY_RUN="${DRY_RUN:-false}"

CONFIG_DIR="/etc/lachlan-site"
LOG_DIR="/var/log/lachlan-site"
DEPLOY_BIN="/usr/local/bin/lachlan-site-deploy"
WEBHOOK_BIN="/usr/local/bin/lachlan-webhook.py"
UPGRADE_BIN="/usr/local/sbin/alpine-unattended-upgrade"
WEBHOOK_SERVICE="/etc/init.d/lachlan-webhook"
CADDYFILE="/etc/caddy/Caddyfile"
LOCK_FILE="/var/lock/lachlan-site-deploy.lock"

# ------------------------------------------------------------------------------
# Logging & Helpers
# ------------------------------------------------------------------------------
log_info() {
  printf '[deploy-alpine] %s\n' "$*"
}

log_warn() {
  printf '[deploy-alpine] WARN: %s\n' "$*" >&2
}

die() {
  printf '[deploy-alpine] ERROR: %s\n' "$*" >&2
  exit 1
}

run_cmd() {
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

usage() {
  cat <<'EOF'
Usage: deploy-alpine.sh --domain <domain> --repo <git-url> [OPTIONS]

Required (via flags or env vars DOMAIN / REPO_URL):
  --domain <host>            Public domain name served by Caddy (e.g. www.lachlans.world)
  --repo <url>               Git repository URL containing the Zola website

Options:
  --branch <name>            Git branch to deploy (default: main)
  --web-root <path>          Base deployment directory (default: /srv/website)
  --user <name>              Unprivileged user for git/zola/webhook (default: sitebuild)
  --webhook-port <port>      Localhost webhook listener port (default: 9000)
  --webhook-path <path>      HTTPS path proxied to webhook listener (default: /_webhook)
  --webhook-secret <secret>  Shared HMAC-SHA256 secret (auto-generated if omitted)
  --upgrade-schedule <cron>  Cron schedule for apk upgrades (default: "0 4 * * *")
  --auto-reboot <true|false> Reboot automatically when kernel updates require it (default: true)
  --dry-run                  Print planned actions without modifying the host
  -h, --help                 Show this help message and exit

Environment overrides:
  DOMAIN, REPO_URL, BRANCH, WEB_ROOT, SITE_USER, WEBHOOK_PORT,
  WEBHOOK_PATH, WEBHOOK_SECRET, UPGRADE_SCHEDULE, AUTO_REBOOT, DRY_RUN
EOF
}

# ------------------------------------------------------------------------------
# Argument Parsing
# ------------------------------------------------------------------------------
while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain)
      [ "$#" -ge 2 ] || die "--domain requires a value"
      DOMAIN="$2"
      shift 2
      ;;
    --repo)
      [ "$#" -ge 2 ] || die "--repo requires a value"
      REPO_URL="$2"
      shift 2
      ;;
    --branch)
      [ "$#" -ge 2 ] || die "--branch requires a value"
      BRANCH="$2"
      shift 2
      ;;
    --web-root)
      [ "$#" -ge 2 ] || die "--web-root requires a value"
      WEB_ROOT="$2"
      shift 2
      ;;
    --user)
      [ "$#" -ge 2 ] || die "--user requires a value"
      SITE_USER="$2"
      shift 2
      ;;
    --webhook-port)
      [ "$#" -ge 2 ] || die "--webhook-port requires a value"
      WEBHOOK_PORT="$2"
      shift 2
      ;;
    --webhook-path)
      [ "$#" -ge 2 ] || die "--webhook-path requires a value"
      WEBHOOK_PATH="$2"
      shift 2
      ;;
    --webhook-secret)
      [ "$#" -ge 2 ] || die "--webhook-secret requires a value"
      WEBHOOK_SECRET="$2"
      shift 2
      ;;
    --upgrade-schedule)
      [ "$#" -ge 2 ] || die "--upgrade-schedule requires a value"
      UPGRADE_SCHEDULE="$2"
      shift 2
      ;;
    --auto-reboot)
      [ "$#" -ge 2 ] || die "--auto-reboot requires true or false"
      AUTO_REBOOT="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1 (run with --help for usage)"
      ;;
  esac
done

# ------------------------------------------------------------------------------
# Input Validation
# ------------------------------------------------------------------------------
validate_inputs() {
  [ -n "$DOMAIN" ] || die "--domain is required (or set DOMAIN)"
  [ -n "$REPO_URL" ] || die "--repo is required (or set REPO_URL)"

  case "$DOMAIN" in
    *[!A-Za-z0-9.-]*|*..*|-*|*-)
      die "Invalid domain name: $DOMAIN"
      ;;
  esac

  case "$REPO_URL" in
    https://*|http://*|ssh://*|git@*|/*) ;;
    *) die "Unsupported repository URL format: $REPO_URL" ;;
  esac

  case "$WEBHOOK_PORT" in
    ''|*[!0-9]*) die "--webhook-port must be numeric (got: $WEBHOOK_PORT)" ;;
  esac
  if [ "$WEBHOOK_PORT" -lt 1024 ] || [ "$WEBHOOK_PORT" -gt 65535 ]; then
    die "--webhook-port must be between 1024 and 65535 (got: $WEBHOOK_PORT)"
  fi

  case "$WEBHOOK_PATH" in
    /*) ;;
    *) die "--webhook-path must start with '/' (got: $WEBHOOK_PATH)" ;;
  esac

  case "$AUTO_REBOOT" in
    true|false) ;;
    *) die "--auto-reboot must be 'true' or 'false' (got: $AUTO_REBOOT)" ;;
  esac
}

# ------------------------------------------------------------------------------
# Preflight Checks
# ------------------------------------------------------------------------------
preflight_checks() {
  log_info "Running preflight checks..."

  if [ "$DRY_RUN" != "true" ]; then
    [ "$(id -u)" -eq 0 ] || die "This script must be run as root on the target Alpine host."
    [ -f /etc/alpine-release ] || die "/etc/alpine-release not found; Alpine Linux is required."
  fi

  ARCH="$(uname -m)"
  log_info "Detected architecture: $ARCH"
  if [ -f /etc/alpine-release ]; then
    log_info "Detected Alpine version: $(cat /etc/alpine-release)"
  fi

  # Check free space on target parent filesystem (require >= 256 MB)
  CHECK_DIR="$WEB_ROOT"
  while [ ! -d "$CHECK_DIR" ] && [ "$CHECK_DIR" != "/" ]; do
    CHECK_DIR="$(dirname "$CHECK_DIR")"
  done
  AVAIL_MB="$(df -Pm "$CHECK_DIR" | awk 'NR==2 {print $4}')"
  if [ -n "$AVAIL_MB" ] && [ "$AVAIL_MB" -lt 256 ]; then
    die "Insufficient disk space in $CHECK_DIR (${AVAIL_MB}MB available, 256MB minimum required)."
  fi
  log_info "Disk space check passed (${AVAIL_MB:-unknown}MB available on $CHECK_DIR)."

  # Basic network / DNS check
  if [ "$DRY_RUN" != "true" ]; then
    if ! ping -c 1 -W 3 dl-cdn.alpinelinux.org >/dev/null 2>&1 && ! getent hosts dl-cdn.alpinelinux.org >/dev/null 2>&1; then
      log_warn "Unable to reach dl-cdn.alpinelinux.org via ping/DNS; apk update may fail if offline."
    fi
  fi

  # Ensure Alpine community repository is enabled (required for zola & caddy)
  if [ -f /etc/apk/repositories ]; then
    if grep -Eq '^[[:space:]]*[^#].*/community([[:space:]]|$)' /etc/apk/repositories; then
      log_info "Alpine community repository is already enabled."
    elif grep -Eq '^[[:space:]]*#.*\/community([[:space:]]|$)' /etc/apk/repositories; then
      log_info "Enabling commented Alpine community repository in /etc/apk/repositories..."
      if [ "$DRY_RUN" = "true" ]; then
        printf '[dry-run] sed -i uncomment community repo in /etc/apk/repositories\n'
      else
        sed -i -E 's|^[[:space:]]*#([[:space:]]*https?://.*/community)|\1|' /etc/apk/repositories
      fi
    else
      MAIN_REPO="$(grep -E '^[[:space:]]*https?://.*/main([[:space:]]|$)' /etc/apk/repositories | head -n 1 || true)"
      if [ -n "$MAIN_REPO" ]; then
        COMMUNITY_REPO="$(printf '%s\n' "$MAIN_REPO" | sed 's|/main$|/community|')"
        log_info "Adding Alpine community repository: $COMMUNITY_REPO"
        if [ "$DRY_RUN" = "true" ]; then
          printf '[dry-run] append %s to /etc/apk/repositories\n' "$COMMUNITY_REPO"
        else
          printf '%s\n' "$COMMUNITY_REPO" >> /etc/apk/repositories
        fi
      else
        log_warn "Could not auto-detect main repo URL in /etc/apk/repositories; ensure community repo is enabled."
      fi
    fi
  fi
}

# ------------------------------------------------------------------------------
# Install Packages & Create User / Directories
# ------------------------------------------------------------------------------
install_dependencies() {
  log_info "Installing required Alpine packages..."
  run_cmd apk update
  run_cmd apk add --no-cache \
    git \
    zola \
    caddy \
    python3 \
    ca-certificates \
    curl \
    openssl \
    util-linux-misc \
    openrc

  if [ "$DRY_RUN" != "true" ]; then
    command -v zola >/dev/null 2>&1 || die "zola binary not found after apk add"
    command -v caddy >/dev/null 2>&1 || die "caddy binary not found after apk add"
    command -v python3 >/dev/null 2>&1 || die "python3 binary not found after apk add"
    command -v flock >/dev/null 2>&1 || die "flock binary not found after apk add"
  fi
}

setup_user_and_dirs() {
  log_info "Configuring least-privilege user '$SITE_USER' and directory layout..."

  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] create group/user %s and directories under %s, %s, %s\n' "$SITE_USER" "$WEB_ROOT" "$CONFIG_DIR" "$LOG_DIR"
    return
  fi

  if ! getent group "$SITE_USER" >/dev/null 2>&1; then
    addgroup -S "$SITE_USER"
  fi
  if ! id "$SITE_USER" >/dev/null 2>&1; then
    adduser -S -D -H -s /sbin/nologin -G "$SITE_USER" -h "$WEB_ROOT" "$SITE_USER"
  fi

  mkdir -p "$WEB_ROOT/repo" "$WEB_ROOT/releases" "$CONFIG_DIR" "$LOG_DIR" "$(dirname "$LOCK_FILE")"
  chown -R "$SITE_USER:$SITE_USER" "$WEB_ROOT" "$LOG_DIR"
  chmod 0755 "$WEB_ROOT" "$WEB_ROOT/repo" "$WEB_ROOT/releases"
  chmod 0750 "$CONFIG_DIR" "$LOG_DIR"
  chown root:"$SITE_USER" "$CONFIG_DIR"

  touch "$LOCK_FILE"
  chown "$SITE_USER:$SITE_USER" "$LOCK_FILE"
  chmod 0640 "$LOCK_FILE"

  # Preserve existing secret on re-runs unless --webhook-secret was explicitly passed
  SECRET_FILE="$CONFIG_DIR/webhook.secret"
  if [ -n "$WEBHOOK_SECRET" ]; then
    printf '%s\n' "$WEBHOOK_SECRET" > "$SECRET_FILE"
  elif [ ! -s "$SECRET_FILE" ]; then
    openssl rand -hex 32 > "$SECRET_FILE"
    WEBHOOK_SECRET="$(cat "$SECRET_FILE")"
  else
    WEBHOOK_SECRET="$(cat "$SECRET_FILE")"
  fi
  chown "$SITE_USER:$SITE_USER" "$SECRET_FILE"
  chmod 0600 "$SECRET_FILE"

  cat > "$CONFIG_DIR/deploy.env" <<EOF
DOMAIN=$DOMAIN
REPO_URL=$REPO_URL
BRANCH=$BRANCH
WEB_ROOT=$WEB_ROOT
SITE_USER=$SITE_USER
WEBHOOK_PORT=$WEBHOOK_PORT
WEBHOOK_PATH=$WEBHOOK_PATH
UPGRADE_SCHEDULE="$UPGRADE_SCHEDULE"
AUTO_REBOOT=$AUTO_REBOOT
EOF
  chown root:"$SITE_USER" "$CONFIG_DIR/deploy.env"
  chmod 0640 "$CONFIG_DIR/deploy.env"
}

# ------------------------------------------------------------------------------
# Install Atomic Deploy Helper (/usr/local/bin/lachlan-site-deploy)
# ------------------------------------------------------------------------------
install_deploy_helper() {
  log_info "Installing atomic deploy helper at $DEPLOY_BIN..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s\n' "$DEPLOY_BIN"
    return
  fi

  cat > "$DEPLOY_BIN" <<EOF
#!/bin/sh
set -eu

CONFIG_ENV="$CONFIG_DIR/deploy.env"
[ -f "\$CONFIG_ENV" ] || { echo "Missing \$CONFIG_ENV" >&2; exit 1; }
# shellcheck disable=SC1090
. "\$CONFIG_ENV"

LOCK_FILE="$LOCK_FILE"
REPO_DIR="\$WEB_ROOT/repo"
RELEASES_DIR="\$WEB_ROOT/releases"
CURRENT_LINK="\$WEB_ROOT/current"
TIMESTAMP="\$(date -u +%Y%m%dT%H%M%SZ)"

exec 9>"\$LOCK_FILE"
flock -x 9

if [ "\$(id -un)" != "\$SITE_USER" ]; then
  exec su -s /bin/sh "\$SITE_USER" -c "exec '$DEPLOY_BIN'"
fi

echo "[deploy] Starting deploy at \$TIMESTAMP (branch: \$BRANCH)..."

if [ ! -d "\$REPO_DIR/.git" ]; then
  rm -rf "\$REPO_DIR"
  git clone --branch "\$BRANCH" --depth 1 "\$REPO_URL" "\$REPO_DIR"
else
  git -C "\$REPO_DIR" fetch --prune origin "\$BRANCH"
  git -C "\$REPO_DIR" checkout -B "\$BRANCH" "origin/\$BRANCH"
  git -C "\$REPO_DIR" reset --hard "origin/\$BRANCH"
fi

SHORT_SHA="\$(git -C "\$REPO_DIR" rev-parse --short HEAD)"
RELEASE_DIR="\$RELEASES_DIR/\${TIMESTAMP}-\${SHORT_SHA}"
mkdir -p "\$RELEASE_DIR"

echo "[deploy] Running zola check..."
zola --root "\$REPO_DIR" check

echo "[deploy] Building site into \$RELEASE_DIR..."
zola --root "\$REPO_DIR" build --output-dir "\$RELEASE_DIR" --force

# Atomic symlink swap
TMP_LINK="\$WEB_ROOT/.current.tmp.\$\$"
ln -sfn "\$RELEASE_DIR" "\$TMP_LINK"
mv -Tf "\$TMP_LINK" "\$CURRENT_LINK"

# Prune old releases, keeping the newest 3
ls -1dt "\$RELEASES_DIR"/* 2>/dev/null | awk 'NR > 3' | xargs -r rm -rf

echo "[deploy] Deployed commit \$SHORT_SHA to \$CURRENT_LINK -> \$RELEASE_DIR"
EOF

  chmod 0755 "$DEPLOY_BIN"
}

# ------------------------------------------------------------------------------
# Install Webhook Listener & OpenRC Service
# ------------------------------------------------------------------------------
install_webhook_service() {
  log_info "Installing HMAC-SHA256 webhook listener at $WEBHOOK_BIN..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s and %s\n' "$WEBHOOK_BIN" "$WEBHOOK_SERVICE"
    return
  fi

  cat > "$WEBHOOK_BIN" <<'EOF'
#!/usr/bin/env python3
"""Lightweight HMAC-SHA256 webhook receiver for Forgejo, Gitea, and GitHub."""

import hashlib
import hmac
import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WEBHOOK_PORT = int(os.environ.get("WEBHOOK_PORT", "9000"))
WEBHOOK_PATH = os.environ.get("WEBHOOK_PATH", "/_webhook")
TARGET_BRANCH = os.environ.get("BRANCH", "main")
SECRET_FILE = os.environ.get("SECRET_FILE", "/etc/lachlan-site/webhook.secret")
DEPLOY_BIN = os.environ.get("DEPLOY_BIN", "/usr/local/bin/lachlan-site-deploy")
LOG_FILE = os.environ.get("DEPLOY_LOG", "/var/log/lachlan-site/deploy.log")
MAX_BODY_BYTES = 2 * 1024 * 1024


def load_secret() -> bytes:
    with open(SECRET_FILE, "r", encoding="utf-8") as f:
        return f.read().strip().encode("utf-8")


def verify_signature(headers, body: bytes, secret: bytes) -> bool:
    sig_256 = headers.get("X-Hub-Signature-256")
    if sig_256:
        if not sig_256.startswith("sha256="):
            return False
        expected = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig_256.strip(), expected)

    for header_name in ("X-Forgejo-Signature", "X-Gitea-Signature"):
        raw_sig = headers.get(header_name)
        if raw_sig:
            expected = hmac.new(secret, body, hashlib.sha256).hexdigest()
            return hmac.compare_digest(raw_sig.strip(), expected)

    return False


class WebhookHandler(BaseHTTPRequestHandler):
    server_version = "LachlanWebhook/1.0"

    def _send(self, code: int, message: str) -> None:
        payload = (message + "\n").encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send(200, "OK")
        else:
            self._send(404, "Not Found")

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] != WEBHOOK_PATH:
            self._send(404, "Not Found")
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send(400, "Invalid Content-Length")
            return

        if length <= 0 or length > MAX_BODY_BYTES:
            self._send(413, "Payload size out of bounds")
            return

        body = self.rfile.read(length)
        try:
            secret = load_secret()
        except OSError as exc:
            self.log_error("Failed to read webhook secret: %s", exc)
            self._send(500, "Server configuration error")
            return

        if not verify_signature(self.headers, body, secret):
            self._send(403, "Invalid signature")
            return

        event = (
            self.headers.get("X-GitHub-Event")
            or self.headers.get("X-Forgejo-Event")
            or self.headers.get("X-Gitea-Event")
            or "push"
        )
        if event == "ping":
            self._send(200, "pong")
            return
        if event != "push":
            self._send(202, f"Ignored event: {event}")
            return

        try:
            data = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send(400, "Malformed JSON payload")
            return

        expected_ref = f"refs/heads/{TARGET_BRANCH}"
        ref = data.get("ref", "")
        if ref and ref != expected_ref:
            self._send(202, f"Ignored ref: {ref}")
            return

        os.makedirs(os.path.dirname(LOG_FILE), exist_ok=True)
        log_handle = open(LOG_FILE, "a", encoding="utf-8")
        subprocess.Popen(
            [DEPLOY_BIN],
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        log_handle.close()
        self._send(202, f"Deploy queued for {expected_ref}")

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write(f"[webhook] {self.address_string()} - {fmt % args}\n")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", WEBHOOK_PORT), WebhookHandler)
    sys.stderr.write(
        f"[webhook] Listening on 127.0.0.1:{WEBHOOK_PORT}{WEBHOOK_PATH} (branch: {TARGET_BRANCH})\n"
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
EOF
  chmod 0755 "$WEBHOOK_BIN"

  cat > "$WEBHOOK_SERVICE" <<EOF
#!/sbin/openrc-run

name="lachlan-webhook"
description="Lachlan's World Git Webhook Receiver"

supervisor=supervise-daemon
command="/usr/bin/python3"
command_args="$WEBHOOK_BIN"
command_user="$SITE_USER:$SITE_USER"
output_log="$LOG_DIR/webhook.log"
error_log="$LOG_DIR/webhook.log"

depend() {
  need net
  after localmount
}

start_pre() {
  export WEBHOOK_PORT="$WEBHOOK_PORT"
  export WEBHOOK_PATH="$WEBHOOK_PATH"
  export BRANCH="$BRANCH"
  export SECRET_FILE="$CONFIG_DIR/webhook.secret"
  export DEPLOY_BIN="$DEPLOY_BIN"
  export DEPLOY_LOG="$LOG_DIR/deploy.log"
}
EOF
  chmod 0755 "$WEBHOOK_SERVICE"

  rc-update add lachlan-webhook default
  rc-service lachlan-webhook restart || rc-service lachlan-webhook start
}

# ------------------------------------------------------------------------------
# Configure Caddy Web Server & OpenRC Service
# ------------------------------------------------------------------------------
configure_caddy() {
  log_info "Configuring Caddy at $CADDYFILE for domain '$DOMAIN'..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s, validate, and enable caddy OpenRC service\n' "$CADDYFILE"
    return
  fi

  mkdir -p /etc/caddy
  if [ -f "$CADDYFILE" ]; then
    cp "$CADDYFILE" "${CADDYFILE}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  fi

  cat > "$CADDYFILE" <<EOF
$DOMAIN {
  encode zstd gzip

  header {
    X-Content-Type-Options nosniff
    X-Frame-Options SAMEORIGIN
    Referrer-Policy strict-origin-when-cross-origin
  }

  handle $WEBHOOK_PATH {
    reverse_proxy 127.0.0.1:$WEBHOOK_PORT
  }

  handle {
    root * $WEB_ROOT/current
    file_server

    handle_errors {
      @404 expression {http.error.status_code} == 404
      rewrite @404 /404.html
      file_server
    }
  }
}
EOF

  caddy validate --config "$CADDYFILE"
  rc-update add caddy default
  if rc-service caddy status >/dev/null 2>&1; then
    rc-service caddy reload
  else
    rc-service caddy start
  fi
}

# ------------------------------------------------------------------------------
# Configure Unattended OS Upgrades & Conditional Reboot
# ------------------------------------------------------------------------------
configure_unattended_upgrades() {
  log_info "Configuring unattended Alpine apk upgrades (schedule: '$UPGRADE_SCHEDULE', auto-reboot: $AUTO_REBOOT)..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s, add cron entry, enable crond\n' "$UPGRADE_BIN"
    return
  fi

  cat > "$UPGRADE_BIN" <<EOF
#!/bin/sh
set -eu

LOG_FILE="/var/log/unattended-upgrades.log"
AUTO_REBOOT="$AUTO_REBOOT"
exec >> "\$LOG_FILE" 2>&1

echo "=== [\$(date -u +%Y-%m-%dT%H:%M:%SZ)] Starting unattended apk upgrade ==="
apk update
apk upgrade --available --no-cache

# Determine if a reboot is needed (new kernel modules installed or explicit flag)
RUNNING_KERNEL="\$(uname -r)"
REBOOT_NEEDED="false"

if [ -f /var/run/reboot-required ]; then
  REBOOT_NEEDED="true"
elif [ -d /lib/modules ] && [ ! -d "/lib/modules/\$RUNNING_KERNEL" ]; then
  REBOOT_NEEDED="true"
fi

if [ "\$REBOOT_NEEDED" = "true" ]; then
  echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] Kernel/system update requires reboot (running: \$RUNNING_KERNEL)."
  if [ "\$AUTO_REBOOT" = "true" ]; then
    echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] Rebooting host now..."
    sync
    reboot
  else
    echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] AUTO_REBOOT=false; skipping automatic reboot."
  fi
else
  echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] Upgrade complete; no reboot required."
fi
EOF
  chmod 0755 "$UPGRADE_BIN"

  mkdir -p /etc/crontabs
  CRON_FILE="/etc/crontabs/root"
  touch "$CRON_FILE"
  # Idempotent replacement of managed cron line
  grep -v "$UPGRADE_BIN" "$CRON_FILE" > "${CRON_FILE}.tmp" || true
  printf '%s %s\n' "$UPGRADE_SCHEDULE" "$UPGRADE_BIN" >> "${CRON_FILE}.tmp"
  mv "${CRON_FILE}.tmp" "$CRON_FILE"
  chmod 0600 "$CRON_FILE"

  rc-update add crond default
  rc-service crond restart || rc-service crond start
}

# ------------------------------------------------------------------------------
# Initial Build & Verification
# ------------------------------------------------------------------------------
run_initial_deploy() {
  log_info "Running initial Zola build and deployment..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] %s\n' "$DEPLOY_BIN"
    return
  fi

  "$DEPLOY_BIN"
  [ -f "$WEB_ROOT/current/index.html" ] || die "Deployment failed: $WEB_ROOT/current/index.html missing"
  [ -f "$WEB_ROOT/current/desktop/index.html" ] || log_warn "$WEB_ROOT/current/desktop/index.html not found"

  curl -fsS "http://127.0.0.1:${WEBHOOK_PORT}/health" >/dev/null || die "Webhook healthcheck failed"
  rc-service caddy status >/dev/null 2>&1 || die "Caddy service is not running"
  rc-service lachlan-webhook status >/dev/null 2>&1 || die "lachlan-webhook service is not running"
  rc-service crond status >/dev/null 2>&1 || die "crond service is not running"
}

print_summary() {
  cat <<EOF

==============================================================================
  Lachlan's World — Alpine Deployment Complete
==============================================================================
  Domain:           https://$DOMAIN
  Git Repository:   $REPO_URL (branch: $BRANCH)
  Web Root:         $WEB_ROOT/current
  Webhook Endpoint: https://$DOMAIN$WEBHOOK_PATH
  Webhook Secret:   $CONFIG_DIR/webhook.secret
  Deploy Script:    $DEPLOY_BIN
  Deploy Logs:      $LOG_DIR/deploy.log
  Webhook Logs:     $LOG_DIR/webhook.log
  Upgrade Logs:     /var/log/unattended-upgrades.log
  Upgrade Schedule: $UPGRADE_SCHEDULE (auto-reboot: $AUTO_REBOOT)

  Rollback to a previous release:
    ls -1dt $WEB_ROOT/releases/*
    ln -sfn $WEB_ROOT/releases/<timestamp-sha> $WEB_ROOT/current
==============================================================================
EOF
}

# ------------------------------------------------------------------------------
# Main Execution
# ------------------------------------------------------------------------------
validate_inputs
preflight_checks
install_dependencies
setup_user_and_dirs
install_deploy_helper
install_webhook_service
configure_caddy
configure_unattended_upgrades
run_initial_deploy
print_summary
