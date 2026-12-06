# Templates, Tera 2 Components & Partials

Lachlan's World runs on **Zola 0.23.6**, which uses **Tera 2**. In Tera 2, traditional Tera 1 `{% macro %}` and `{% import %}` tags are replaced by `{% component %}` definitions in `templates/components.html`.

---

## 1. Layout Shells

| Template | Extends / Standalone | Purpose |
| :--- | :--- | :--- |
| `templates/base.html` | Standalone shell | Shared HTML5 shell for Portal, Blog, Page, and Taxonomies. Includes `head_init.html`, `banner.html`, `update_stamp.html`, `nav.html`, `footer.html`, `sticker_book.html`, `site_config.html`, `#search-config-data`, and deferred core JS (`storage-utils.js`, `component-host.js`, `theme-switcher.js`, `search.js`, `stickers.js`, `wordart.js`). |
| `templates/index.html` | `base.html` | Two-column Web Portal (`left-col`: `about`, `recent_posts`, `gimmicks`; `right-col`: `game_window`, `status`, `desktop_launch_window`) plus game/screensaver/counter/gimmick scripts. |
| `templates/desktop.html` | Standalone shell | Sets `{% set is_desktop_os = true %}` and loads Desktop OS chrome (`desktop-top-bar`, `desktop-viewport`, `desktop-icons`, `desktop-sticker-layer`, `desktop-windows-layer`, `taskbar.html`) plus all desktop app partials and scripts. |
| `templates/golf.html` | Standalone shell | Fullscreen landscape-locked PWA (`pwa-runtime.js`, `desert_golfing_scripts.html`, `golf-standalone.js`). |
| `templates/404.html` | Standalone shell | BSOD `STOP: 0x00000404` recovery console (`bsod.css`, `bsod-404.js`). |
| `templates/blog.html` | `base.html` | Paginated blog archive feed with tags and pagination controls. |
| `templates/page.html` | `base.html` | Microformats2 (`h-entry`) single blog post view with prev/next navigation. |
| `templates/taxonomy_list.html` | `base.html` | Tag cloud (`/tags/`). |
| `templates/taxonomy_single.html` | `base.html` | Filtered posts for a specific `#tag`. |

---

## 2. Tera 2 Shell Components (`templates/components.html`)

`templates/components.html` defines three reusable components:

1. **`center()`**:
   - Used in Markdown posts via `{% <center> %}...{% </center> %}` to render centered inline markdown.
2. **`portal_panel(id, header, extra_class="", body_class="", component="")`**:
   - Renders a standard portal `<section class="panel ..." id="{{ id }}">` with `<div class="panel-header">` and `<div class="panel-body">`.
   - When `component` is non-empty, sets `data-component="{{ component }}" data-component-mode="portal"` for `SiteComponents`.
3. **`desktop_window(id, title, icon, header, x=120, y=60, extra_class="", body_class="", component="", closed=false, custom_chrome=false, min_btn_id="", close_btn_id="")`**:
   - Renders `<section class="panel desktop-window ..."` with `data-app-id`, `data-app-title`, `data-app-icon`, `data-default-x`, and `data-default-y`.
   - When `component` is non-empty, sets `data-component="{{ component }}" data-component-mode="desktop"`.
   - When `custom_chrome` is `true`, renders the `.panel-header-title` + `.window-controls` (`_`, `✕`) directly in HTML instead of relying on `DesktopOS._setupWindowChrome()` to inject them.
   - Note Tera 2 syntax: strings use `"..."`, while variables, numbers, and booleans use `{...}` (e.g. `header={header_title} x={520} closed={true}`).

---

## 3. Shell-Agnostic Component Bodies (`templates/partials/components/`)

Shared widgets decouple their inner markup from the host shell so they render cleanly inside either `portal_panel` (Portal/Reader mode) or `desktop_window` (Desktop OS mode):

| Body Partial | Component Name | Wrapper Partial |
| :--- | :--- | :--- |
| `templates/partials/components/gimmicks_body.html` | `gimmicks` | `templates/partials/gimmicks.html` |
| `templates/partials/components/game_player_body.html` | `game-player` | `templates/partials/game_window.html` |
| `templates/partials/components/winamp_body.html` | `music-player` | `templates/partials/winamp_window.html` |

Each wrapper partial checks `{% if is_desktop_os is defined and is_desktop_os %}` and wraps the included body with `{% <desktop_window ...> %}` or `{% <portal_panel ...> %}`.

---

## 4. Complete Partials Reference (`templates/partials/`)

| Partial | Environment | Included By | Purpose |
| :--- | :--- | :--- | :--- |
| `head_init.html` | Global | `base.html`, `desktop.html` | Loads `head-init.js` synchronously and conditionally includes portal vs desktop CSS. |
| `site_config.html` | Global | `base.html`, `desktop.html` | Emits `#site-config-data` JSON (`defaultTheme`, `avatarImg`, `avatarIcon`). |
| `banner.html` | Portal | `base.html` | WordArt site title + scrolling LED ticker from `zola.toml`. |
| `update_stamp.html` | Portal | `base.html` | `LAST UPDATED` and `SYS_STATUS` bar. |
| `nav.html` | Portal | `base.html` | Main nav links, theme selector dropdown, and ElasticLunr search input/dropdown. |
| `footer.html` | Portal | `base.html` | Retro badges, license notice, and copyright. |
| `about.html` | Portal | `index.html` | `portal_panel` wrapper for `about_profile_card.html`. |
| `about_profile_card.html` | Shared Card | `about.html`, `settings_window.html` | Avatar, bio, specs, and repository/CTF links. |
| `recent_posts.html` | Portal | `index.html` | Latest 3 blog posts feed. |
| `status.html` | Portal | `index.html` | `portal_panel` wrapper for `status_diagnostics.html` and 7-digit visit counter. |
| `status_diagnostics.html` | Shared Card | `status.html`, `settings_window.html` | Live host/browser diagnostics rows. |
| `desktop_launch_window.html` | Portal | `index.html` | Callout panel linking to `/desktop/`. |
| `sticker_book.html` | Portal | `base.html` | Floating bottom sticker drawer (`#sticker-canvas-layer`, `#sticker-book-drawer`). |
| `sticker_palette.html` | Shared Card | `sticker_book.html`, `desktop_sticker_window.html` | Grid of all 26 draggable `/stickers/*.svg` items. |
| `gimmicks.html` | Shared | `index.html`, `desktop.html` | Novelty scam-ad parody widget (`component="gimmicks"`). |
| `game_window.html` | Shared | `index.html`, `desktop.html` | Cartridge player (`component="game-player"`). |
| `winamp_window.html` | Shared | `index.html`, `desktop.html` | 12-note chiptune step sequencer (`component="music-player"`). |
| `desert_golfing_scripts.html` | Shared | `index.html`, `desktop.html`, `golf.html` | Ordered deferred `<script>` tags for all 10 `static/js/desert-golfing/*.js` files. |
| `music_player_scripts.html` | Shared | `desktop.html` | Ordered deferred `<script>` tags for `sequencer/blueprint.js`, `sequencer/audio-synth.js`, and `music-player.js`. |
| `desert_golfing_window.html` | Desktop OS | `desktop.html` | Dedicated `Desert_Golfing.exe` window (starts `window-closed`). |
| `desktop_sticker_window.html` | Desktop OS | `desktop.html` | `Sticker_Album.exe` window wrapping `sticker_palette.html`. |
| `blog_reader.html` | Desktop OS | `desktop.html` | `Blog_Reader.exe` embedded full-post reader with dropdown selector. |
| `file_explorer.html` | Desktop OS | `desktop.html` | `Explorer.exe` with folder tree (`C:\`), search dropdown, and sortable file table. |
| `settings_window.html` | Desktop OS | `desktop.html` | `Settings.exe` multi-tab Display Properties, About, Status, and Storage Manager dialog. |
| `taskbar.html` | Desktop OS | `desktop.html` | Bottom taskbar with Start button, Show Desktop button, `#taskbar-tasks`, and clock. |
| `start_menu.html` | Desktop OS | `taskbar.html` | Start Menu app launcher, Blog Posts submenu, and Exit/Golf links. |
