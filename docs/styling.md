# Styling, Design Tokens & Visual Guidelines

Lachlan's World uses **pure vanilla CSS** with CSS custom properties—no Tailwind, Bootstrap, or CSS preprocessors. Stylesheets are loaded individually in `templates/partials/head_init.html` (and mirrored via `@import` in `static/css/style.css`).

---

## 1. Stylesheet Organization (`static/css/`)

```text
static/css/
├── style.css              # Master entry point importing tokens, base, layout, desktop_mode, components
├── tokens.css             # All 6 theme token palettes scoped via html[data-theme="..."]
├── base.css               # Reset, retro typography, bevel buttons, Wingdings helper classes
├── layout.css             # Two-column Web Portal grid and responsive breakpoints
├── desktop_mode.css       # Desktop OS top bar, viewport, icon grid, windows, taskbar, Start Menu
└── components/
    ├── banner.css         # WordArt title banner & LED ticker marquee
    ├── blog.css           # Blog archive cards, microformats post view, pagination, tag pills
    ├── bsod.css           # Standalone stylesheet for /404.html BSOD console
    ├── cursor.css         # Custom retro cursor styles
    ├── desert_golfing.css # Shared/window Desert Golfing canvas & controls
    ├── desert_golfing_standalone.css # Standalone fullscreen PWA stylesheet for /golf/
    ├── desktop_launch.css # Portal launcher callout card
    ├── footer.css         # Portal footer badges & links
    ├── gimmicks.css       # Scam-ad parody box & progress bar styles
    ├── nav.css            # Top navigation toolbar & theme dropdown
    ├── panel.css          # Beveled .panel, .panel-header, .panel-body chrome
    ├── screensaver.css    # Interactive Canvas CRT bezel, cartridge bar, status bar
    ├── search.css         # ElasticLunr search input & dropdown results
    ├── stickers.css       # Sticker book drawer, palette grid, placed sticker physics
    └── winamp.css         # Winamp sequencer window, spectrum canvas, piano roll & grid
```

---

## 2. Six-Theme Token System (`static/css/tokens.css`)

Themes are applied on `<html>` via `data-theme="<id>"` (default `"windows"` from `zola.toml`, fallback `:root` is `"paper"`):

1. `paper` (`:root, [data-theme="paper"]`) — High-contrast warm tech-paper light theme.
2. `windows` (`[data-theme="windows"]`) — Classic Win32 2000/XP workstation gray & navy.
3. `midnight` (`[data-theme="midnight"]`) — High-contrast dark theme.
4. `cyber-y2k` (`[data-theme="cyber-y2k"]`) — Dark mode with electric lime and cyber violet neon.
5. `candy-2000` (`[data-theme="candy-2000"]`) — Aqua gloss, sky blue, and tangerine Web 2.0 candy.
6. `scene-punk` (`[data-theme="scene-punk"]`) — Pitch black and hot pink neon.

### Authoring Rule
Never hardcode hex colors inside component CSS files. Always reference tokens such as `var(--panel-bg)`, `var(--panel-border)`, `var(--panel-header-top)`, `var(--panel-header-bot)`, `var(--panel-header-text)`, `var(--text-primary)`, `var(--text-muted)`, `var(--bevel-light)`, `var(--bevel-dark)`, `var(--link-color)`, and `var(--control-bg)`. Any new token must be defined across all 6 theme blocks in `tokens.css`.

---

## 3. Mid-2000s Aesthetic & Wingdings Policy

- **Chrome & Bevels**: `2px outset var(--bevel-light)` for raised controls/panels; `border-style: inset;` on `:active` buttons; linear header gradients.
- **Typography**:
  - Body: `Tahoma, Verdana, Geneva, sans-serif` (11px base).
  - Headers / Titlebars: `"Impact", "Arial Black", Tahoma, sans-serif`.
  - Terminals / Tickers / Metadata: `"Lucida Console", Monaco, monospace`.
- **Wingdings Over Color Emojis**:
  - Icons across navigation, window titlebars, desktop shortcuts, file explorer, and buttons use monochrome Wingdings/Webdings/Unicode dingbats (`🗔`, `🖵`, `🖫`, `🗀`, `🗎`, `♫`, `★`, `⚙`, `⌕`, `⚑`, `⌧`, `☺`) with `.wingdings` / `font-variant-emoji: text;` to suppress color emoji renderers.
  - **Intentional Exception**: `gimmicks_body.html` / `gimmicks.js` intentionally uses colorful emojis (`⚡️`, `⭐️⭐️⭐️⭐️⭐️`, `⬇️`, `✅`) to parody mid-2000s scam download ads (documented inline in `gimmicks_body.html`).
