#!/bin/sh
# ==============================================================================
# Lachlan's World — Alpine Linux Deployment Meta Script
#
# Provisions a fresh Alpine Linux host using native apk packages:
#   - Interactive configuration prompts by default (bypass with -y / --yes)
#   - Preflight host, community-repo, disk, and network validation
#   - Unprivileged build/webhook user (default: sitebuild)
#   - Optional SSH ed25519 deploy-key setup for git@/ssh:// repositories
#   - Atomic Zola static site deployment from Git (/usr/local/bin/lachlan-site-deploy)
#   - Native Alpine `webhook` package + /etc/webhook/hooks.json + OpenRC service
#   - Modular hardened Caddy site drop-in (/etc/caddy/sites.d/<domain>.caddy)
#   - Dual-stack IPv4/IPv6 nftables firewall (/etc/nftables.nft) + OpenRC service
#   - Cron-scheduled unattended apk upgrades with service restarts & kernel reboot
#
# Usage:
#   sh scripts/deploy-alpine.sh
#   sh scripts/deploy-alpine.sh -y --domain www.lachlans.world --repo https://git.lachlans.world/spatoa/website.git
# ==============================================================================
set -eu

# ------------------------------------------------------------------------------
# Defaults (override via CLI flags, interactive prompts, or environment vars)
# ------------------------------------------------------------------------------
DOMAIN="${DOMAIN:-}"
REPO_URL="${REPO_URL:-}"
BRANCH="${BRANCH:-main}"
WEB_ROOT="${WEB_ROOT:-/srv/website}"
SITE_USER="${SITE_USER:-sitebuild}"
WEBHOOK_PORT="${WEBHOOK_PORT:-9000}"
WEBHOOK_PATH="${WEBHOOK_PATH:-/hooks}"
HOOK_ID="${HOOK_ID:-deploy-site}"
WEBHOOK_SECRET="${WEBHOOK_SECRET:-}"
SSH_PORT="${SSH_PORT:-}"
EXTRA_TCP_PORTS="${EXTRA_TCP_PORTS:-}"
EXTRA_UDP_PORTS="${EXTRA_UDP_PORTS:-}"
ACME_EMAIL="${ACME_EMAIL:-}"
UPGRADE_SCHEDULE="${UPGRADE_SCHEDULE:-0 4 * * *}"
AUTO_REBOOT="${AUTO_REBOOT:-true}"
ASSUME_YES="${ASSUME_YES:-false}"
DRY_RUN="${DRY_RUN:-false}"

CONFIG_DIR="/etc/lachlan-site"
LOG_DIR="/var/log/lachlan-site"
DEPLOY_BIN="/usr/local/bin/lachlan-site-deploy"
ROLLBACK_BIN="/usr/local/bin/lachlan-site-rollback"
UPGRADE_BIN="/usr/local/sbin/alpine-unattended-upgrade"
WEBHOOK_DIR="/etc/webhook"
WEBHOOK_HOOKS_FILE="/etc/webhook/hooks.json"
WEBHOOK_SERVICE="/etc/init.d/lachlan-webhook"
CADDYFILE="/etc/caddy/Caddyfile"
CADDY_SITES_DIR="/etc/caddy/sites.d"
NFTABLES_CONF="/etc/nftables.nft"
SYSCTL_CONF="/etc/sysctl.d/99-hardening.conf"
SSHD_HARDENING_CONF="/etc/ssh/sshd_config.d/99-hardening.conf"
LOGROTATE_CONF="/etc/logrotate.d/lachlan-site"
LOCK_FILE="/var/lock/lachlan-site-deploy.lock"
ACTIVE_SSH_PORT=""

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

detect_ssh_port() {
  if [ -n "${SSH_CONNECTION:-}" ]; then
    _conn_port="$(printf '%s\n' "$SSH_CONNECTION" | awk '{print $4}')"
    case "$_conn_port" in
      ''|*[!0-9]*) ;;
      *)
        if [ "$_conn_port" -ge 1 ] && [ "$_conn_port" -le 65535 ]; then
          ACTIVE_SSH_PORT="$_conn_port"
        fi
        ;;
    esac
  fi

  if [ -n "$SSH_PORT" ]; then
    return
  fi
  if [ -r /etc/ssh/sshd_config ]; then
    DETECTED_PORT="$(awk '/^[[:space:]]*Port[[:space:]]+[0-9]+/{print $2; exit}' /etc/ssh/sshd_config 2>/dev/null || true)"
    if [ -n "$DETECTED_PORT" ]; then
      SSH_PORT="$DETECTED_PORT"
      return
    fi
  fi
  if [ -n "$ACTIVE_SSH_PORT" ]; then
    SSH_PORT="$ACTIVE_SSH_PORT"
    return
  fi
  SSH_PORT="22"
}

validate_port_csv() {
  _csv="$1"
  _flag_name="$2"
  [ -z "$_csv" ] && return 0

  _cleaned="$(printf '%s' "$_csv" | tr -d '[:space:]')"
  _old_ifs="$IFS"
  IFS=','
  set -- $_cleaned
  IFS="$_old_ifs"

  for _p in "$@"; do
    case "$_p" in
      ''|*[!0-9]*) die "$_flag_name contains non-numeric port: '$_p'" ;;
    esac
    if [ "$_p" -lt 1 ] || [ "$_p" -gt 65535 ]; then
      die "$_flag_name port out of range (1-65535): $_p"
    fi
  done
}

dedupe_ports() {
  printf '%s' "$*" | tr ' ,' '\n' | awk 'NF && !seen[$0]++ { out = (out ? out ", " $0 : $0) } END { print out }'
}

is_ssh_repo() {
  case "$REPO_URL" in
    git@*|ssh://*) return 0 ;;
    *) return 1 ;;
  esac
}

prompt_value() {
  _var_name="$1"
  _prompt_label="$2"
  _default_val="$3"
  _required="${4:-false}"

  while :; do
    if [ -n "$_default_val" ]; then
      printf '%s [%s]: ' "$_prompt_label" "$_default_val"
    else
      printf '%s: ' "$_prompt_label"
    fi
    IFS= read -r _reply || die "Aborted while reading input."
    if [ -z "$_reply" ]; then
      _reply="$_default_val"
    fi
    if [ "$_required" = "true" ] && [ -z "$_reply" ]; then
      printf '  Value is required.\n'
      continue
    fi
    eval "$_var_name=\$_reply"
    break
  done
}

usage() {
  cat <<'EOF'
Usage: deploy-alpine.sh [OPTIONS]

Interactive by default. Prompts for settings and asks for confirmation
unless -y / --yes is passed.

Options:
  -y, --yes                  Non-interactive mode; accept defaults/flags and proceed
  --domain <host>            Public domain name served by Caddy (e.g. www.lachlans.world)
  --repo <url>               Git repository URL containing the Zola website
  --branch <name>            Git branch to deploy (default: main)
  --web-root <path>          Base deployment directory (default: /srv/website)
  --user <name>              Unprivileged user for git/zola/webhook (default: sitebuild)
  --webhook-port <port>      Localhost webhook listener port (default: 9000)
  --webhook-path <path>      URL path prefix proxied to webhook (default: /hooks)
  --hook-id <id>             Webhook hook ID (default: deploy-site -> /hooks/deploy-site)
  --webhook-secret <secret>  Shared HMAC-SHA256 secret (auto-generated if omitted)
  --ssh-port <port>          SSH port allowed by nftables (default: auto-detected or 22)
  --extra-tcp-ports <csv>    Additional TCP ports to open in nftables (e.g. 2222,8443)
  --extra-udp-ports <csv>    Additional UDP ports to open in nftables (e.g. 51820)
  --acme-email <email>       Optional ACME TLS registration/alert email for Caddy
  --upgrade-schedule <cron>  Cron schedule for apk upgrades (default: "0 4 * * *")
  --auto-reboot <true|false> Reboot automatically on kernel upgrades (default: true)
  --dry-run                  Print planned actions without modifying the host
  -h, --help                 Show this help message and exit

Environment overrides:
  DOMAIN, REPO_URL, BRANCH, WEB_ROOT, SITE_USER, WEBHOOK_PORT, WEBHOOK_PATH,
  HOOK_ID, WEBHOOK_SECRET, SSH_PORT, EXTRA_TCP_PORTS, EXTRA_UDP_PORTS,
  ACME_EMAIL, UPGRADE_SCHEDULE, AUTO_REBOOT, ASSUME_YES, DRY_RUN
EOF
}

# ------------------------------------------------------------------------------
# Argument Parsing
# ------------------------------------------------------------------------------
while [ "$#" -gt 0 ]; do
  case "$1" in
    -y|--yes)
      ASSUME_YES="true"
      shift
      ;;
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
    --hook-id)
      [ "$#" -ge 2 ] || die "--hook-id requires a value"
      HOOK_ID="$2"
      shift 2
      ;;
    --webhook-secret)
      [ "$#" -ge 2 ] || die "--webhook-secret requires a value"
      WEBHOOK_SECRET="$2"
      shift 2
      ;;
    --ssh-port)
      [ "$#" -ge 2 ] || die "--ssh-port requires a value"
      SSH_PORT="$2"
      shift 2
      ;;
    --extra-tcp-ports)
      [ "$#" -ge 2 ] || die "--extra-tcp-ports requires a value"
      EXTRA_TCP_PORTS="$2"
      shift 2
      ;;
    --extra-udp-ports)
      [ "$#" -ge 2 ] || die "--extra-udp-ports requires a value"
      EXTRA_UDP_PORTS="$2"
      shift 2
      ;;
    --acme-email)
      [ "$#" -ge 2 ] || die "--acme-email requires a value"
      ACME_EMAIL="$2"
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

detect_ssh_port

# ------------------------------------------------------------------------------
# Interactive Configuration & Confirmation
# ------------------------------------------------------------------------------
interactive_configure() {
  if [ "$ASSUME_YES" = "true" ]; then
    return
  fi

  [ -t 0 ] || die "Interactive mode requires a TTY. Pass -y/--yes with --domain and --repo for non-interactive runs."

  printf '\n=== Lachlan'\''s World — Alpine Host Deployment Setup ===\n'
  printf 'Press Enter to accept any value shown in [brackets].\n\n'

  prompt_value DOMAIN "Public domain (e.g. www.lachlans.world)" "$DOMAIN" "true"
  prompt_value REPO_URL "Git repository URL (HTTPS or SSH)" "$REPO_URL" "true"
  prompt_value BRANCH "Git branch to deploy" "$BRANCH" "true"
  prompt_value WEB_ROOT "Deployment root directory" "$WEB_ROOT" "true"
  prompt_value SITE_USER "Unprivileged system user" "$SITE_USER" "true"
  prompt_value WEBHOOK_PORT "Localhost webhook port" "$WEBHOOK_PORT" "true"
  prompt_value WEBHOOK_PATH "Webhook URL prefix path" "$WEBHOOK_PATH" "true"
  prompt_value HOOK_ID "Webhook hook ID" "$HOOK_ID" "true"
  prompt_value SSH_PORT "SSH port allowed in nftables" "$SSH_PORT" "true"
  prompt_value EXTRA_TCP_PORTS "Extra TCP ports for nftables (comma-separated, optional)" "$EXTRA_TCP_PORTS" "false"
  prompt_value EXTRA_UDP_PORTS "Extra UDP ports for nftables (comma-separated, optional)" "$EXTRA_UDP_PORTS" "false"
  prompt_value ACME_EMAIL "ACME TLS contact email for Caddy (optional)" "$ACME_EMAIL" "false"
  prompt_value UPGRADE_SCHEDULE "Unattended apk upgrade cron schedule" "$UPGRADE_SCHEDULE" "true"
  prompt_value AUTO_REBOOT "Reboot automatically on kernel updates (true/false)" "$AUTO_REBOOT" "true"

  printf '\n--- Deployment Plan Summary ---\n'
  printf '  Domain:           %s\n' "$DOMAIN"
  printf '  Git Repository:   %s (branch: %s)\n' "$REPO_URL" "$BRANCH"
  printf '  Web Root:         %s\n' "$WEB_ROOT"
  printf '  Build User:       %s\n' "$SITE_USER"
  printf '  Webhook Endpoint: https://%s%s/%s (local 127.0.0.1:%s)\n' "$DOMAIN" "${WEBHOOK_PATH%/}" "$HOOK_ID" "$WEBHOOK_PORT"
  printf '  Caddy Drop-in:    %s/%s.caddy (ACME email: %s)\n' "$CADDY_SITES_DIR" "$DOMAIN" "${ACME_EMAIL:-none}"
  printf '  Firewall (nft):   TCP %s, 80, 443%s%s + ICMP/ICMPv6 (IPv4/IPv6)\n' \
    "$SSH_PORT" \
    "${EXTRA_TCP_PORTS:+, $EXTRA_TCP_PORTS}" \
    "${EXTRA_UDP_PORTS:+; UDP $EXTRA_UDP_PORTS}"
  printf '  Hardening/Ops:    chrony + logrotate + sysctl + key-only SSH (if keys exist)\n'
  printf '  Upgrades (cron):  %s (auto-reboot: %s)\n' "$UPGRADE_SCHEDULE" "$AUTO_REBOOT"
  printf '  Dry Run:          %s\n\n' "$DRY_RUN"

  printf 'Proceed with deployment? [y/N]: '
  IFS= read -r _confirm || exit 1
  case "$_confirm" in
    y|Y|yes|YES) ;;
    *)
      log_info "Deployment canceled by user."
      exit 0
      ;;
  esac
}

# ------------------------------------------------------------------------------
# Input Validation
# ------------------------------------------------------------------------------
validate_inputs() {
  [ -n "$DOMAIN" ] || die "--domain is required (or run interactively without -y)"
  [ -n "$REPO_URL" ] || die "--repo is required (or run interactively without -y)"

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

  case "$SSH_PORT" in
    ''|*[!0-9]*) die "--ssh-port must be numeric (got: $SSH_PORT)" ;;
  esac
  if [ "$SSH_PORT" -lt 1 ] || [ "$SSH_PORT" -gt 65535 ]; then
    die "--ssh-port must be between 1 and 65535 (got: $SSH_PORT)"
  fi

  # Normalize WEBHOOK_PATH to /<prefix> (no trailing slash)
  WEBHOOK_PATH="/$(printf '%s' "$WEBHOOK_PATH" | sed 's|^/*||; s|/*$||')"
  [ "$WEBHOOK_PATH" != "/" ] || die "--webhook-path must be a non-root path like /hooks"
  WEBHOOK_URLPREFIX="${WEBHOOK_PATH#/}"

  case "$HOOK_ID" in
    ''|*[!A-Za-z0-9_-]*) die "--hook-id must contain only A-Za-z0-9_- (got: $HOOK_ID)" ;;
  esac

  case "$AUTO_REBOOT" in
    true|false) ;;
    *) die "--auto-reboot must be 'true' or 'false' (got: $AUTO_REBOOT)" ;;
  esac

  validate_port_csv "$EXTRA_TCP_PORTS" "--extra-tcp-ports"
  validate_port_csv "$EXTRA_UDP_PORTS" "--extra-udp-ports"

  if [ -n "$ACME_EMAIL" ]; then
    case "$ACME_EMAIL" in
      *@*.*) ;;
      *) die "Invalid --acme-email format: $ACME_EMAIL" ;;
    esac
  fi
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

  # Ensure Alpine community repository is enabled (required for zola, caddy, webhook)
  if [ -f /etc/apk/repositories ]; then
    if grep -Eq '^[[:space:]]*[^#].*/community([[:space:]]|$)' /etc/apk/repositories; then
      log_info "Alpine community repository is already enabled."
    elif grep -Eq '^[[:space:]]*#.*\/community([[:space:]]|$)' /etc/apk/repositories; then
      log_info "Enabling commented Alpine community repository in /etc/apk/repositories..."
      if [ "$DRY_RUN" = "true" ]; then
        printf '[dry-run] uncomment community repo in /etc/apk/repositories\n'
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
# Install Native Alpine Packages
# ------------------------------------------------------------------------------
install_dependencies() {
  log_info "Installing native Alpine apk packages..."
  PKGS="git zola caddy webhook nftables logrotate chrony ca-certificates curl openssl util-linux-misc openrc"
  if is_ssh_repo; then
    PKGS="$PKGS openssh-client"
  fi

  run_cmd apk update
  # shellcheck disable=SC2086
  run_cmd apk add --no-cache $PKGS

  if [ "$DRY_RUN" != "true" ]; then
    command -v zola >/dev/null 2>&1 || die "zola binary not found after apk add"
    command -v caddy >/dev/null 2>&1 || die "caddy binary not found after apk add"
    command -v webhook >/dev/null 2>&1 || die "webhook binary not found after apk add"
    command -v nft >/dev/null 2>&1 || die "nft binary not found after apk add"
    command -v logrotate >/dev/null 2>&1 || die "logrotate binary not found after apk add"
    command -v chronyd >/dev/null 2>&1 || die "chronyd binary not found after apk add"
    command -v flock >/dev/null 2>&1 || die "flock binary not found after apk add"
  fi
}

# ------------------------------------------------------------------------------
# Create User, Directories & Optional SSH Deploy Key
# ------------------------------------------------------------------------------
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
HOOK_ID=$HOOK_ID
SSH_PORT=$SSH_PORT
UPGRADE_SCHEDULE="$UPGRADE_SCHEDULE"
AUTO_REBOOT=$AUTO_REBOOT
EOF
  chown root:"$SITE_USER" "$CONFIG_DIR/deploy.env"
  chmod 0640 "$CONFIG_DIR/deploy.env"
}

setup_ssh_deploy_key() {
  if ! is_ssh_repo; then
    return
  fi

  log_info "SSH repository URL detected; preparing ed25519 deploy key for '$SITE_USER'..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] configure %s/.ssh/id_ed25519 and known_hosts\n' "$WEB_ROOT"
    return
  fi

  SSH_DIR="$WEB_ROOT/.ssh"
  KEY_FILE="$SSH_DIR/id_ed25519"
  KNOWN_HOSTS="$SSH_DIR/known_hosts"

  mkdir -p "$SSH_DIR"
  chmod 0700 "$SSH_DIR"
  chown "$SITE_USER:$SITE_USER" "$SSH_DIR"

  if [ ! -f "$KEY_FILE" ]; then
    ssh-keygen -t ed25519 -N "" -C "deploy@${DOMAIN}" -f "$KEY_FILE" >/dev/null
    chown "$SITE_USER:$SITE_USER" "$KEY_FILE" "${KEY_FILE}.pub"
    chmod 0600 "$KEY_FILE"
    chmod 0644 "${KEY_FILE}.pub"
  fi

  # Extract host and optional port from git@host:path or ssh://user@host[:port]/path
  SSH_HOST=""
  SSH_REPO_PORT="22"
  case "$REPO_URL" in
    ssh://*)
      _hostport="${REPO_URL#ssh://}"
      _hostport="${_hostport#*@}"
      _hostport="${_hostport%%/*}"
      case "$_hostport" in
        *:*)
          SSH_HOST="${_hostport%:*}"
          SSH_REPO_PORT="${_hostport##*:}"
          ;;
        *)
          SSH_HOST="$_hostport"
          ;;
      esac
      ;;
    git@*)
      _rest="${REPO_URL#git@}"
      SSH_HOST="${_rest%%:*}"
      ;;
  esac

  if [ -n "$SSH_HOST" ]; then
    ssh-keyscan -p "$SSH_REPO_PORT" -H "$SSH_HOST" >> "$KNOWN_HOSTS" 2>/dev/null || true
    if [ -f "$KNOWN_HOSTS" ]; then
      sort -u "$KNOWN_HOSTS" -o "$KNOWN_HOSTS"
      chown "$SITE_USER:$SITE_USER" "$KNOWN_HOSTS"
      chmod 0644 "$KNOWN_HOSTS"
    fi
  fi

  printf '\n--- SSH Deploy Public Key (%s.pub) ---\n' "$KEY_FILE"
  cat "${KEY_FILE}.pub"
  printf '---------------------------------------------\n'
  if [ "$ASSUME_YES" != "true" ] && [ -t 0 ]; then
    printf 'Add this read-only deploy key to your Git host, then press Enter to continue...'
    IFS= read -r _pause || true
  fi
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

if [ -f "\$WEB_ROOT/.ssh/id_ed25519" ]; then
  export GIT_SSH_COMMAND="ssh -i \$WEB_ROOT/.ssh/id_ed25519 -o IdentitiesOnly=yes -o UserKnownHostsFile=\$WEB_ROOT/.ssh/known_hosts -o StrictHostKeyChecking=yes"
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
# Install Native Alpine `webhook` Config & OpenRC Service
# ------------------------------------------------------------------------------
install_webhook_service() {
  log_info "Configuring native Alpine webhook service ($WEBHOOK_HOOKS_FILE & $WEBHOOK_SERVICE)..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s and %s\n' "$WEBHOOK_HOOKS_FILE" "$WEBHOOK_SERVICE"
    return
  fi

  mkdir -p "$WEBHOOK_DIR"
  chown root:"$SITE_USER" "$WEBHOOK_DIR"
  chmod 0750 "$WEBHOOK_DIR"

  # Secret is injected at runtime via `-template` and WEBHOOK_SECRET env var (zero secrets on disk in hooks.json)
  cat > "$WEBHOOK_HOOKS_FILE" <<EOF
[
  {
    "id": "$HOOK_ID",
    "execute-command": "$DEPLOY_BIN",
    "command-working-directory": "$WEB_ROOT",
    "response-message": "Deploy queued for branch $BRANCH",
    "trigger-rule": {
      "and": [
        {
          "match": {
            "type": "value",
            "value": "refs/heads/$BRANCH",
            "parameter": {
              "source": "payload",
              "name": "ref"
            }
          }
        },
        {
          "or": [
            {
              "match": {
                "type": "payload-hmac-sha256",
                "secret": "{{ getenv \"WEBHOOK_SECRET\" }}",
                "parameter": {
                  "source": "header",
                  "name": "X-Hub-Signature-256"
                }
              }
            },
            {
              "match": {
                "type": "payload-hmac-sha256",
                "secret": "{{ getenv \"WEBHOOK_SECRET\" }}",
                "parameter": {
                  "source": "header",
                  "name": "X-Gitea-Signature"
                }
              }
            }
          ]
        }
      ]
    }
  }
]
EOF
  chown root:"$SITE_USER" "$WEBHOOK_HOOKS_FILE"
  chmod 0640 "$WEBHOOK_HOOKS_FILE"

  cat > "$WEBHOOK_SERVICE" <<EOF
#!/sbin/openrc-run

name="lachlan-webhook"
description="Lachlan's World Native Webhook Receiver (adnanh/webhook)"

supervisor=supervise-daemon
command="/usr/bin/webhook"
command_args="-hooks $WEBHOOK_HOOKS_FILE -template -ip 127.0.0.1 -port $WEBHOOK_PORT -urlprefix $WEBHOOK_URLPREFIX -verbose"
command_user="$SITE_USER:$SITE_USER"
output_log="$LOG_DIR/webhook.log"
error_log="$LOG_DIR/webhook.log"

depend() {
  need net
  after localmount
}

start_pre() {
  if [ -r "$CONFIG_DIR/webhook.secret" ]; then
    WEBHOOK_SECRET="\$(cat "$CONFIG_DIR/webhook.secret")"
    export WEBHOOK_SECRET
  fi
}
EOF
  chmod 0755 "$WEBHOOK_SERVICE"

  rc-update add lachlan-webhook default
  rc-service lachlan-webhook restart || rc-service lachlan-webhook start
}

# ------------------------------------------------------------------------------
# Configure Modular Hardened Caddy Drop-In (/etc/caddy/sites.d/<domain>.caddy)
# ------------------------------------------------------------------------------
configure_caddy() {
  SITE_CADDY="$CADDY_SITES_DIR/${DOMAIN}.caddy"
  log_info "Configuring modular hardened Caddy drop-in at $SITE_CADDY..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s, ensure import in %s, validate, and enable caddy OpenRC service\n' "$SITE_CADDY" "$CADDYFILE"
    return
  fi

  mkdir -p /etc/caddy "$CADDY_SITES_DIR" /var/log/caddy
  if getent passwd caddy >/dev/null 2>&1; then
    chown caddy:caddy /var/log/caddy
  fi
  chmod 0750 /var/log/caddy

  APEX_BLOCK=""
  case "$DOMAIN" in
    www.*)
      APEX_DOMAIN="${DOMAIN#www.}"
      APEX_BLOCK="$APEX_DOMAIN {
  redir https://$DOMAIN{uri} permanent
}

"
      ;;
  esac

  TLS_LINE=""
  if [ -n "$ACME_EMAIL" ]; then
    TLS_LINE="  tls $ACME_EMAIL
"
  fi

  cat > "$SITE_CADDY" <<EOF
# Hardened Caddy site drop-in for $DOMAIN (generated by deploy-alpine.sh)
${APEX_BLOCK}$DOMAIN {
${TLS_LINE}  root * $WEB_ROOT/current
  encode zstd gzip

  log {
    output file /var/log/caddy/access.log {
      roll_size 10mb
      roll_keep 5
      roll_keep_for 720h
    }
    format json
  }

  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
    X-Content-Type-Options "nosniff"
    X-Frame-Options "DENY"
    Referrer-Policy "strict-origin-when-cross-origin"
    Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
    Cross-Origin-Opener-Policy "same-origin"
    Cross-Origin-Resource-Policy "same-origin"
    # Strict script-src without 'unsafe-inline' (all scripts are externalized); allows SVG/base64 wallpapers & future WASM games
    Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
    -Server
    -X-Powered-By
    ?Cache-Control "no-cache"
  }

  # Revalidate unhashed CSS/JS cleanly while caching images/icons/fonts for 24h
  @css_js {
    path *.css *.js
  }
  header @css_js Cache-Control "no-cache"

  @media {
    path *.ico *.gif *.webp *.avif *.jpg *.jpeg *.png *.svg *.woff *.woff2
  }
  header @media Cache-Control "public, max-age=86400"

  # Block hidden dotfiles (e.g. .git, .env)
  @dotfiles {
    path /.* */.*
  }
  respond @dotfiles 404

  # Route webhook requests to the local webhook daemon (POST only, 2MB max body)
  handle ${WEBHOOK_PATH}/* {
    @webhook_bad_method {
      not method POST
    }
    respond @webhook_bad_method 405

    request_body {
      max_size 2MB
    }
    reverse_proxy 127.0.0.1:$WEBHOOK_PORT
  }

  # Serve static files for GET/HEAD requests
  handle {
    @static_bad_method {
      not method GET HEAD
    }
    respond @static_bad_method 405

    file_server
  }

  # Serve Zola's generated 404.html on missing pages
  handle_errors {
    @404 expression \`{err.status_code} == 404\`
    handle @404 {
      rewrite * /404.html
      file_server
    }
  }
}
EOF

  # Ensure /etc/caddy/Caddyfile imports sites.d/*.caddy without clobbering sibling sites
  if [ ! -f "$CADDYFILE" ]; then
    cat > "$CADDYFILE" <<EOF
# Root Caddyfile (imports modular site definitions)
import $CADDY_SITES_DIR/*.caddy
EOF
  elif ! grep -Eq "^[[:space:]]*import[[:space:]]+$CADDY_SITES_DIR/\*\.caddy" "$CADDYFILE"; then
    cp "$CADDYFILE" "${CADDYFILE}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
    printf '\nimport %s/*.caddy\n' "$CADDY_SITES_DIR" >> "$CADDYFILE"
  fi

  caddy validate --config "$CADDYFILE"
  rc-update add caddy default
  if rc-service caddy status >/dev/null 2>&1; then
    rc-service caddy reload
  else
    rc-service caddy start
  fi
}

# ------------------------------------------------------------------------------
# Install Rollback Helper (/usr/local/bin/lachlan-site-rollback)
# ------------------------------------------------------------------------------
install_rollback_helper() {
  log_info "Installing atomic rollback helper at $ROLLBACK_BIN..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s\n' "$ROLLBACK_BIN"
    return
  fi

  cat > "$ROLLBACK_BIN" <<EOF
#!/bin/sh
set -eu

CONFIG_ENV="$CONFIG_DIR/deploy.env"
[ -f "\$CONFIG_ENV" ] || { echo "Missing \$CONFIG_ENV" >&2; exit 1; }
# shellcheck disable=SC1090
. "\$CONFIG_ENV"

LOCK_FILE="$LOCK_FILE"
RELEASES_DIR="\$WEB_ROOT/releases"
CURRENT_LINK="\$WEB_ROOT/current"

if [ "\${1:-}" = "--list" ] || [ "\${1:-}" = "-l" ]; then
  ACTIVE="\$(readlink "\$CURRENT_LINK" 2>/dev/null || true)"
  echo "Available releases in \$RELEASES_DIR:"
  for dir in \$(ls -1dt "\$RELEASES_DIR"/* 2>/dev/null || true); do
    if [ "\$dir" = "\$ACTIVE" ]; then
      printf '  * %s (active)\n' "\$(basename "\$dir")"
    else
      printf '    %s\n' "\$(basename "\$dir")"
    fi
  done
  exit 0
fi

exec 9>"\$LOCK_FILE"
flock -x 9

if [ "\$(id -un)" != "\$SITE_USER" ] && [ "\$(id -u)" -eq 0 ]; then
  exec su -s /bin/sh "\$SITE_USER" -c "exec '$ROLLBACK_BIN' \${1:-}"
fi

ACTIVE="\$(readlink "\$CURRENT_LINK" 2>/dev/null || true)"
TARGET=""
if [ -n "\${1:-}" ]; then
  if [ -d "\$RELEASES_DIR/\$1" ]; then
    TARGET="\$RELEASES_DIR/\$1"
  elif [ -d "\$1" ]; then
    TARGET="\$1"
  else
    echo "Release not found: \$1" >&2
    exit 1
  fi
else
  for dir in \$(ls -1dt "\$RELEASES_DIR"/* 2>/dev/null || true); do
    if [ "\$dir" != "\$ACTIVE" ]; then
      TARGET="\$dir"
      break
    fi
  done
fi

[ -n "\$TARGET" ] && [ -f "\$TARGET/index.html" ] || {
  echo "No valid rollback release found in \$RELEASES_DIR" >&2
  exit 1
}

TMP_LINK="\$WEB_ROOT/.current.tmp.\$\$"
ln -sfn "\$TARGET" "\$TMP_LINK"
mv -Tf "\$TMP_LINK" "\$CURRENT_LINK"
echo "[rollback] Switched \$CURRENT_LINK -> \$TARGET"
EOF
  chmod 0755 "$ROLLBACK_BIN"
}

# ------------------------------------------------------------------------------
# Configure Time Sync (chrony) & Log Rotation (logrotate)
# ------------------------------------------------------------------------------
configure_time_and_logs() {
  log_info "Configuring chrony NTP sync and logrotate ($LOGROTATE_CONF)..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] enable chronyd and write %s\n' "$LOGROTATE_CONF"
    return
  fi

  rc-update add chronyd default
  rc-service chronyd start || rc-service chronyd restart || true

  mkdir -p /etc/logrotate.d
  cat > "$LOGROTATE_CONF" <<EOF
$LOG_DIR/*.log /var/log/unattended-upgrades.log {
  weekly
  rotate 8
  compress
  delaycompress
  missingok
  notifempty
  copytruncate
}
EOF
  chmod 0644 "$LOGROTATE_CONF"
}

# ------------------------------------------------------------------------------
# Configure Baseline OS Hardening (sysctl & lockout-safe key-only SSH)
# ------------------------------------------------------------------------------
configure_os_hardening() {
  log_info "Applying kernel/network sysctl hardening ($SYSCTL_CONF)..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s and apply key-only SSH in %s if authorized_keys exist\n' "$SYSCTL_CONF" "$SSHD_HARDENING_CONF"
    return
  fi

  mkdir -p /etc/sysctl.d
  cat > "$SYSCTL_CONF" <<'EOF'
# Baseline network & kernel hardening (deployed by deploy-alpine.sh)
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0
kernel.kptr_restrict = 1
kernel.dmesg_restrict = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
EOF
  chmod 0644 "$SYSCTL_CONF"
  sysctl -p "$SYSCTL_CONF" >/dev/null

  # Lockout-safe SSH hardening: only disable password auth if a valid SSH public key exists
  HAS_SSH_KEYS="false"
  for _auth_file in /root/.ssh/authorized_keys ${SUDO_USER:+/home/$SUDO_USER/.ssh/authorized_keys}; do
    if [ -s "$_auth_file" ] && grep -Eq '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-|sk-)' "$_auth_file"; then
      HAS_SSH_KEYS="true"
      break
    fi
  done

  if [ "$HAS_SSH_KEYS" = "true" ] && [ -f /etc/ssh/sshd_config ]; then
    log_info "Authorized SSH keys detected; enforcing key-only SSH authentication ($SSHD_HARDENING_CONF)..."
    mkdir -p /etc/ssh/sshd_config.d
    cat > "$SSHD_HARDENING_CONF" <<'EOF'
# Lockout-safe key-only SSH hardening (deployed by deploy-alpine.sh)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 4
X11Forwarding no
EOF
    chmod 0644 "$SSHD_HARDENING_CONF"

    if ! grep -Eq '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config; then
      cp /etc/ssh/sshd_config "/etc/ssh/sshd_config.bak.$(date -u +%Y%m%dT%H%M%SZ)"
      printf '\nInclude /etc/ssh/sshd_config.d/*.conf\n' >> /etc/ssh/sshd_config
    fi

    if command -v sshd >/dev/null 2>&1; then
      sshd -t
      rc-service sshd reload || rc-service sshd restart || true
    fi
  else
    log_warn "No non-empty SSH authorized_keys detected; skipping key-only SSH hardening to prevent lockout."
  fi
}

# ------------------------------------------------------------------------------
# Configure Dual-Stack nftables Firewall (/etc/nftables.nft)
# ------------------------------------------------------------------------------
configure_nftables() {
  TCP_PORTS="$(dedupe_ports "$SSH_PORT" "$ACTIVE_SSH_PORT" 80 443 "$EXTRA_TCP_PORTS")"
  UDP_PORTS="$(dedupe_ports "$EXTRA_UDP_PORTS")"
  log_info "Configuring nftables firewall at $NFTABLES_CONF (TCP: $TCP_PORTS${UDP_PORTS:+; UDP: $UDP_PORTS} + ICMP/ICMPv6)..."
  if [ "$DRY_RUN" = "true" ]; then
    printf '[dry-run] write %s, validate with nft -c, enable nftables OpenRC service\n' "$NFTABLES_CONF"
    return
  fi

  if [ -f "$NFTABLES_CONF" ]; then
    cp "$NFTABLES_CONF" "${NFTABLES_CONF}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  fi

  UDP_RULE=""
  if [ -n "$UDP_PORTS" ]; then
    UDP_RULE="
    udp dport { $UDP_PORTS } ct state new accept"
  fi

  cat > "$NFTABLES_CONF" <<EOF
#!/usr/sbin/nft -f
# Dual-stack IPv4/IPv6 host firewall for $DOMAIN (generated by deploy-alpine.sh)

flush ruleset

table inet filter {
  chain input {
    type filter hook input priority filter; policy drop;

    iif "lo" accept
    ct state established,related accept
    ct state invalid drop

    ip protocol icmp accept
    meta l4proto ipv6-icmp accept

    tcp dport { $TCP_PORTS } ct state new accept${UDP_RULE}
  }

  chain forward {
    type filter hook forward priority filter; policy drop;
  }

  chain output {
    type filter hook output priority filter; policy accept;
  }
}
EOF
  chmod 0644 "$NFTABLES_CONF"

  nft -c -f "$NFTABLES_CONF"
  rc-update add nftables default
  rc-service nftables restart || rc-service nftables start
}

# ------------------------------------------------------------------------------
# Configure Service-Aware Unattended OS Upgrades & Conditional Reboot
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

PRE_CADDY="\$(apk list -I caddy 2>/dev/null | head -n 1 || true)"
PRE_WEBHOOK="\$(apk list -I webhook 2>/dev/null | head -n 1 || true)"

apk update
apk upgrade --available --no-cache

POST_CADDY="\$(apk list -I caddy 2>/dev/null | head -n 1 || true)"
POST_WEBHOOK="\$(apk list -I webhook 2>/dev/null | head -n 1 || true)"

if [ "\$PRE_CADDY" != "\$POST_CADDY" ]; then
  echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] caddy upgraded (\$PRE_CADDY -> \$POST_CADDY); reloading/restarting..."
  rc-service caddy reload || rc-service caddy restart || true
fi

if [ "\$PRE_WEBHOOK" != "\$POST_WEBHOOK" ]; then
  echo "[\$(date -u +%Y-%m-%dT%H:%M:%SZ)] webhook upgraded (\$PRE_WEBHOOK -> \$POST_WEBHOOK); restarting lachlan-webhook..."
  rc-service lachlan-webhook restart || true
fi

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

  rc-service lachlan-webhook status >/dev/null 2>&1 || die "lachlan-webhook service is not running"
  nc -z 127.0.0.1 "$WEBHOOK_PORT" >/dev/null 2>&1 || die "webhook listener is not accepting connections on 127.0.0.1:$WEBHOOK_PORT"
  rc-service caddy status >/dev/null 2>&1 || die "caddy service is not running"
  rc-service nftables status >/dev/null 2>&1 || die "nftables service is not running"
  rc-service chronyd status >/dev/null 2>&1 || die "chronyd service is not running"
  rc-service crond status >/dev/null 2>&1 || die "crond service is not running"
}

print_summary() {
  SUMMARY_TCP="$(dedupe_ports "$SSH_PORT" "$ACTIVE_SSH_PORT" 80 443 "$EXTRA_TCP_PORTS")"
  SUMMARY_UDP="$(dedupe_ports "$EXTRA_UDP_PORTS")"
  cat <<EOF

==============================================================================
  Lachlan's World — Alpine Deployment Complete
==============================================================================
  Domain:           https://$DOMAIN
  Git Repository:   $REPO_URL (branch: $BRANCH)
  Web Root:         $WEB_ROOT/current
  Caddy Config:     $CADDY_SITES_DIR/${DOMAIN}.caddy (imported by $CADDYFILE)
  Webhook Endpoint: https://$DOMAIN$WEBHOOK_PATH/$HOOK_ID
  Webhook Config:   $WEBHOOK_HOOKS_FILE (HMAC headers: X-Hub-Signature-256, X-Gitea-Signature)
  Webhook Secret:   $CONFIG_DIR/webhook.secret
  Firewall:         $NFTABLES_CONF (TCP: $SUMMARY_TCP${SUMMARY_UDP:+; UDP: $SUMMARY_UDP} + ICMP/ICMPv6)
  OS Hardening:     $SYSCTL_CONF, chronyd, $LOGROTATE_CONF
  Deploy Script:    $DEPLOY_BIN
  Rollback Script:  $ROLLBACK_BIN (--list | [release-name])
  Deploy Logs:      $LOG_DIR/deploy.log
  Webhook Logs:     $LOG_DIR/webhook.log
  Upgrade Logs:     /var/log/unattended-upgrades.log
  Upgrade Schedule: $UPGRADE_SCHEDULE (auto-reboot: $AUTO_REBOOT)
==============================================================================
EOF
}

# ------------------------------------------------------------------------------
# Main Execution
# ------------------------------------------------------------------------------
interactive_configure
validate_inputs
preflight_checks
install_dependencies
setup_user_and_dirs
setup_ssh_deploy_key
install_deploy_helper
install_rollback_helper
install_webhook_service
configure_caddy
configure_time_and_logs
configure_os_hardening
configure_nftables
configure_unattended_upgrades
run_initial_deploy
print_summary
