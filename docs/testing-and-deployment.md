# Local Verification, Testing & AlmaLinux Deployment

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

## 3. AlmaLinux Deployment (Podman Quadlets + Existing Caddy Container)

The production host runs **AlmaLinux** with an already-running **Caddy** container serving static files from `/opt/website/live`. The deployment uses a self-updating two-stage **Podman Quadlet** pipeline:

`website-sync.timer` (1-minute low-priority poll) → `website-sync.service` (`alpine/git` `pull --ff-only`) → if `HEAD` changes, `website-build.path` triggers → `website-build.service` (`zola build` into `/opt/website/staging` + `rsync` to `/opt/website/live/`).

### Host Directory Layout

```text
/opt/website/
├── repo/       # Git repository working tree (synced from Forgejo and watched for commits)
├── staging/    # Transient Zola build output (--output-dir /staging)
└── live/       # Live static directory bind-mounted read-only (:ro,z) into Caddy
```

Create the directories and ensure `podman` and `rsync` are installed:

```bash
sudo dnf install -y podman rsync
sudo mkdir -p /opt/website/{repo,staging,live}
```

### 1. Tracked Unit Files (`quadlets/`)

The Quadlet and systemd unit definitions are tracked directly in the repository:

- `quadlets/website-sync.container` — Oneshot Podman Quadlet (`docker.io/alpine/git:latest`, `Nice=10`, `IOSchedulingClass=idle`) that runs `git -c safe.directory=/repo pull --ff-only --quiet` inside `/opt/website/repo`.
- `quadlets/website-sync.timer` — Companion `systemd` `.timer` unit polling every minute (`OnUnitInactiveSec=1min`) with a short startup delay (`OnBootSec=30s`) and jitter (`RandomizedDelaySec=10s`).
- `quadlets/website-build.container` — Oneshot Podman Quadlet using `ghcr.io/getzola/zola:v0.23.6` (`Network=none`) to build `/opt/website/repo` into `/opt/website/staging` and sync `/opt/website/live/` via `rsync -a --delete --delay-updates`.
- `quadlets/website-build.path` — Companion `systemd` `.path` unit using `PathChanged=` on `/opt/website/repo/.git/logs/HEAD` and `/opt/website/repo/.git/refs/heads/main` to trigger `website-build.service` only when new commits are written.

Symlink them into place on the AlmaLinux host (rootful):

```bash
sudo ln -s /opt/website/repo/quadlets/website-sync.container /etc/containers/systemd/website-sync.container
sudo ln -s /opt/website/repo/quadlets/website-build.container /etc/containers/systemd/website-build.container
sudo ln -s /opt/website/repo/quadlets/website-sync.timer /etc/systemd/system/website-sync.timer
sudo ln -s /opt/website/repo/quadlets/website-build.path /etc/systemd/system/website-build.path
```

*(For rootless Podman instead of rootful, link into `~/.config/containers/systemd/` and `~/.config/systemd/user/`, use `WantedBy=default.target` in the `.path` unit, run `systemctl --user`, and enable lingering with `loginctl enable-linger <user>`.)*

### 2. Activation, Verification & Operations

```bash
# Validate Quadlet unit generation (use --user for rootless)
/usr/libexec/podman/quadlet --dryrun

# Reload systemd so Podman's Quadlet generator builds website-sync.service and website-build.service
sudo systemctl daemon-reload

# Enable and start the path watcher and 1-minute sync timer
sudo systemctl enable --now website-build.path website-sync.timer

# Trigger an immediate sync or build manually
sudo systemctl start website-sync.service
sudo systemctl start website-build.service

# Inspect unit status and logs
sudo systemctl status website-sync.timer website-sync.service website-build.path website-build.service
journalctl -u website-sync.service -u website-build.service -f
```

### 3. Operational Notes & Caveats

- **Forgejo Webhook Option**: Forgejo supports push webhooks (`Settings -> Webhooks -> Forgejo`) with HMAC-SHA256 signing (`X-Forgejo-Signature` / `X-Hub-Signature-256`). You can place a lightweight webhook receiver (such as `adnanh/webhook`) behind your existing Caddy container to trigger `website-sync.service` immediately on push while keeping `website-sync.timer` enabled as a fallback. If Forgejo runs on the same host or private LAN, note that Forgejo's `app.ini` `[webhook] ALLOWED_HOST_LIST` blocks private/loopback targets by default and must allowlist your webhook host or CIDR.
- **Build-Only-When-Changed & Low Overhead**: `git pull --ff-only --quiet` performs a lightweight smart-HTTP ref check and does not modify `.git/logs/HEAD` or `.git/refs/heads/main` when up to date. `website-build.path` uses `PathChanged=` (ignoring `IN_ATTRIB` metadata/SELinux attribute events) so Zola only builds when new commits land. `Nice=10` and `IOSchedulingClass=idle` keep polling low-priority, and `OnUnitInactiveSec=1min` prevents overlapping runs.
- **Private Repo Credentials**: Public HTTPS clones require no credentials. For a private Forgejo repository, mount a read-only SSH deploy key into `website-sync.container` or configure an HTTPS token in the repository remote / `.netrc`.
- **Symlink Caveats on AlmaLinux (SELinux & Boot Timing)**:
  - **SELinux relabeling (`:z`)**: Because `Volume=/opt/website/repo:/repo:...z` recursively relabels `/opt/website/repo` as `container_file_t` when the container runs, SELinux may block `systemd` from reading symlinked unit files inside `/opt/website/repo/quadlets/`, and older Podman 4.x builds may skip individual symlinked `.container` files. Verify immediately with `/usr/libexec/podman/quadlet --dryrun` and `sudo systemctl status website-build.path website-sync.timer` (or check `ausearch -m avc -ts recent`). If SELinux or Quadlet rejects the symlinks, copy the unit files directly into `/etc/containers/systemd/` and `/etc/systemd/system/` instead.
  - **Optional SELinux relabel optimization**: Applying `sudo semanage fcontext -a -t container_file_t "/opt/website/repo(/.*)?"` and `sudo restorecon -Rv /opt/website/repo` once lets you drop `:z` from the repo volume mounts to avoid per-run SELinux relabel walks.
  - **Separate `/opt` mount**: If `/opt` lives on a separate partition mounted later in boot, `systemd` generators may execute before `/opt` is mounted, causing the symlinks to appear dangling until `systemctl daemon-reload` runs.
- **Zola Version Pin**: Pinning `ghcr.io/getzola/zola:v0.23.6` matches `flake.nix` and ensures Tera 2 `{% component %}` compatibility. Official Zola images do not publish a `latest` tag.
- **SELinux (`:z` vs `:Z`)**: AlmaLinux runs SELinux in `enforcing` mode. Use the shared `:z` volume label on `/opt/website/staging` and `/opt/website/repo`, and ensure the existing Caddy container mounts `/opt/website/live` with `:ro,z` (not private `:Z`, which would block host `rsync` or other containers from accessing the directory).
- **Staging + `rsync` Preserves Caddy's Bind-Mount Inode**: Building into `/opt/website/staging` prevents broken partial output in `/opt/website/live` if `zola build` fails (`ExecStartPost` will not run). Syncing files *inside* `/opt/website/live/` with `rsync -a --delete --delay-updates` preserves the `/opt/website/live` directory inode, so the already-running Caddy container serves changes immediately without a restart (replacing `/opt/website/live` via `mv` or symlink swap would leave Caddy holding a stale inode).
- **`RemainAfterExit=no`**: Required on `Type=oneshot` Quadlets paired with `.path` or `.timer` units so `website-sync.service` and `website-build.service` transition back to `inactive` after exit and can be re-triggered on subsequent polls or commits.
- **`.path` & `.timer` Unit Location**: Quadlet only parses `.container`, `.volume`, `.network`, `.kube`, `.image`, `.build`, and `.pod` files in `/etc/containers/systemd/`. Standard `.path` and `.timer` units must be placed in `/etc/systemd/system/` (or `~/.config/systemd/user/`).
- **Bare Git Repository Alternative**: If `/opt/website/repo` is a bare Git repository receiving `git push`, add a `hooks/post-receive` script to check out `main` into a working tree (e.g., `/opt/website/worktree`, mounted as `/repo` in `website-build.container`) and touch a watched trigger file (or run `systemctl start website-build.service` directly).
