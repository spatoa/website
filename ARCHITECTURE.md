# Lachlan's World — Architecture Index

**Lachlan's World** (`spatoa/website`) is a zero-framework, static-first web experience compiled with [Zola](https://www.getzola.org/) (v0.23.6 / Tera 2) and powered by vanilla ECMAScript, HTML5, and CSS custom properties.

This file is the high-level architectural index. Detailed reference documentation lives in [`docs/`](file:///home/spatoa/Documents/website/docs/overview.md).

---

## Documentation Map

- **[Overview & Configuration](file:///home/spatoa/Documents/website/docs/overview.md)** — Repository layout, `zola.toml`, `flake.nix`, content structure, and the 4 runtime environments.
- **[Templates, Tera 2 Components & Partials](file:///home/spatoa/Documents/website/docs/templates.md)** — Base layouts, `templates/components.html` (`portal_panel`, `desktop_window`, `center`), shell-agnostic `partials/components/`, and complete partials index.
- **[JavaScript Modules & Storage Contracts](file:///home/spatoa/Documents/website/docs/javascript.md)** — `window.SiteComponents` (`component-host.js`) lifecycle contract, global `window.*` API registry, and `lachlan_*` storage schemas.
- **[Styling, Tokens & Design System](file:///home/spatoa/Documents/website/docs/styling.md)** — CSS cascade, `tokens.css` 6-theme palettes (`html[data-theme="..."]`), bevels, typography, and Wingdings policy.
- **[Desktop OS (`/desktop/`)](file:///home/spatoa/Documents/website/docs/desktop-os.md)** — Window manager (`window-manager.js`), desktop apps (`desktop/*.js`), `SiteComponents` integration, and Toy OS evolution notes.
- **[Desert Golfing & Standalone PWA](file:///home/spatoa/Documents/website/docs/desert-golfing.md)** — Modular physics engine (`static/js/desert-golfing/`), `/golf/` PWA manifest, and Service Worker.
- **[Testing, Verification & Alpine Deployment](file:///home/spatoa/Documents/website/docs/testing-and-deployment.md)** — Zola checks, headless Chromium verification (`scripts/verify-browser.js`), unit tests (`scripts/test-desert-golfing.js`), and `scripts/deploy-alpine.sh`.

---

## High-Level System Architecture

```mermaid
graph TD
    subgraph Client_Environments["Client Runtime Environments"]
        Portal["Web Portal (/)\ntemplates/index.html"]
        Desktop["Desktop OS (/desktop/)\ntemplates/desktop.html"]
        GolfApp["Desert Golfing PWA (/golf/)\ntemplates/golf.html"]
        BlogContent["Blog Reader & Archive (/blog/*)\ntemplates/blog.html, page.html"]
        Recovery["BSOD 404 Console (/404.html)\ntemplates/404.html"]
    end

    subgraph Shared_Components["Shell-Agnostic Components (Tera 2 + SiteComponents)"]
        Host["ComponentHost\nstatic/js/component-host.js"]
        Gimmicks["gimmicks\npartials/components/gimmicks_body.html"]
        GamePlayer["game-player\npartials/components/game_player_body.html"]
        MusicPlayer["music-player\npartials/components/winamp_body.html"]
    end

    subgraph Core_Engines["Core Engines (Vanilla JS)"]
        WM["DesktopOS Window Manager\nstatic/js/window-manager.js"]
        Golf["Desert Golfing Engine\nstatic/js/desert-golfing/"]
        Screensaver["Starfield Screensaver\nstatic/js/screensaver.js"]
        Stickers["Sticker Engine\nstatic/js/stickers.js"]
        Search["ElasticLunr Search\nstatic/js/search.js"]
    end

    Portal --> Host
    Portal --> Stickers
    Portal --> Search
    Desktop --> WM
    WM --> Host
    Desktop --> Stickers
    Host --> Gimmicks
    Host --> GamePlayer
    Host --> MusicPlayer
    GamePlayer --> Golf
    GamePlayer --> Screensaver
    GolfApp --> Golf
```

---

## Essential Commands

```bash
# Verify links, templates, and static build
nix develop --command zola check
nix develop --command zola build

# Run unit tests (Desert Golfing + Sequencer Blueprint)
nix develop --command node scripts/test-desert-golfing.js

# Headless Chromium screenshot verification (outputs to /tmp/website-verify)
VERIFY_OUT_DIR=/tmp/website-verify nix develop --command node scripts/verify-browser.js
```
