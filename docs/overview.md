# Repository Overview & Configuration

**Lachlan's World** (`spatoa/website`) is a zero-framework, static-first personal website built with **Zola** (v0.23.6, Rust SSG using Tera 2), vanilla ECMAScript (ES6+), semantic HTML5, and modular CSS custom properties.

---

## 1. Repository Layout

```text
.
├── AGENTS.md                 # Agent policy: Chromium binary, template/JS/CSS rules, Wingdings policy
├── ARCHITECTURE.md           # Top-level architecture index linking into docs/
├── flake.nix                 # Nix devShell (zola, nodejs, CHROME_BIN) & reproducible package derivation
├── zola.toml                 # Zola config: URLs, ElasticLunr search, taxonomies, ticker, i18n strings
├── content/                  # Markdown pages & blog sections
│   ├── _index.md             # Root portal section (/)
│   ├── desktop.md            # Desktop OS route (/desktop/) -> template: desktop.html
│   ├── golf.md               # Standalone Desert Golfing PWA (/golf/) -> template: golf.html
│   └── blog/                 # Blog section (/blog/, paginated by 10, sorted by date)
│       ├── _index.md
│       ├── launch-of-web-2-0.md
│       └── agents-and-game-dev-reflections.md
├── docs/                     # Modular codebase documentation for agents and contributors
├── scripts/                  # Verification, test suites, and Alpine deployment automation
│   ├── deploy-alpine.sh      # Idempotent Alpine host provisioning, Caddy, webhook, unattended upgrades
│   ├── test-desert-golfing.js# Node unit tests for Desert Golfing & Sequencer Blueprint
│   └── verify-browser.js     # Headless Chromium screenshot verification across /, /desktop/, /golf/
├── static/
│   ├── css/                  # Modular stylesheets (tokens.css, base.css, layout.css, desktop_mode.css, components/)
│   ├── images/               # Static images (frutiger_user.svg, homepage_20261019.jpg, mr_network.jpg)
│   ├── js/                   # Vanilla JS modules, desktop/ apps, desert-golfing/ engine, sequencer/
│   ├── stickers/             # 26 SVG stickers used by StickerEngine (/stickers/<name>.svg)
│   ├── favicon.ico
│   ├── golf-manifest.json    # PWA manifest for /golf/
│   ├── golf-sw.js            # Scoped Service Worker for /golf/ offline caching
│   └── robots.txt
└── templates/                # Tera 2 HTML templates, components, and partials
    ├── components.html       # Tera 2 {% component %} definitions (center, portal_panel, desktop_window)
    ├── base.html             # Web Portal & Reader Mode layout shell
    ├── index.html            # Home portal assembler (/)
    ├── desktop.html          # Desktop OS shell (/desktop/)
    ├── golf.html             # Standalone fullscreen PWA (/golf/)
    ├── 404.html              # BSOD System Recovery Console (/404.html)
    ├── blog.html             # Paginated blog archive
    ├── page.html             # Single blog post view (microformats2 h-entry)
    ├── taxonomy_list.html    # Tag cloud index (/tags/)
    ├── taxonomy_single.html  # Single tag listing (/tags/<name>/)
    └── partials/             # Reusable widgets and component bodies (partials/components/)
```

---

## 2. Four Runtime Environments

1. **Web Portal (`/`)** — `templates/index.html` extending `templates/base.html`. Two-column retro Web 2.0 portal featuring operator profile, recent blog posts, novelty software gimmicks, modular game cartridge player (`#wasm-canvas`), system telemetry + visit counter, Desktop OS launcher, ElasticLunr search, and a floating sticker drawer.
2. **Desktop OS (`/desktop/`)** — `templates/desktop.html` (via `content/desktop.md`). Mid-2000s draggable Web OS shell with desktop icon grid, taskbar dock, Start Menu, `Explorer.exe`, `Blog_Reader.exe`, `Settings.exe`, `Sticker_Album.exe`, `Winamp_Mini.exe`, `Game_Player.exe`, `Desert_Golfing.exe`, and `Totally 100% Legitimate Virus Free Software`.
3. **Desert Golfing Standalone PWA (`/golf/`)** — `templates/golf.html` (via `content/golf.md`). Fullscreen, landscape-enforced 2D physics arcade appliance backed by `static/golf-manifest.json` and `static/golf-sw.js`.
4. **System Recovery Console (`/404.html`)** — `templates/404.html`. Fullscreen Windows BSOD (`STOP: 0x00000404`) with keyboard/click reboot navigation (`static/js/bsod-404.js`).

---

## 3. Configuration (`zola.toml`)

- **Site metadata**: `base_url = "https://www.lachlans.world"`, `title = "Lachlan's World"`, `default_language = "en"`.
- **Search**: `build_search_index = true` with `include_title`, `include_description`, `include_content`, and `include_path` enabled (generates `elasticlunr.min.js` and `search_index.en.js`).
- **Markdown**: `compile_sass = false`; syntax highlighting theme `catppuccin-mocha`.
- **Taxonomies**: `[{ name = "tags", feed = false }]`.
- **`[extra]`**:
  - `author`, `author_name`, `git_url`, `ctf_url`, `default_theme = "windows"`, `avatar_icon`, `avatar_img`, and `ticker_items` (scrolling LED marquee lines).
- **`[extra.strings]`**: Centralized localizable UI labels, navigation text, search messages, theme display names, section headers, about/status metadata, blog/post labels, 404 strings, and footer text. Templates always supply `| default(value=...)` fallbacks.

---

## 4. Build Environment (`flake.nix`)

- Provides `devShells.default` with `zola` (0.23.6) and `nodejs`, plus `CHROME_BIN`, `CHROME_PATH`, and `BROWSER` exported to `/run/current-system/sw/bin/chromium`.
- Provides `packages.default`, which runs `zola check` in `checkPhase`, `zola build` in `buildPhase`, and copies `public/` to `$out`.
