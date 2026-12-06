# JavaScript Architecture, Component Lifecycle & Storage Contracts

All JavaScript in Lachlan's World is written in **vanilla ECMAScript (ES6+)** with zero npm runtime dependencies or bundlers. Scripts load with `defer` (except `head-init.js`, which runs synchronously in `<head>` to prevent FOUC).

---

## 1. Component Host Lifecycle (`static/js/component-host.js`)

Shared widgets that render in both Portal/Reader mode and Desktop OS mode implement the `window.SiteComponents` contract:

- **`window.SiteComponents.register(name, factory)`**:
  - Registers a component factory `factory(rootEl, ctx) => { pause?, resume?, unmount? }`.
  - Automatically mounts any unmounted `[data-component="<name>"]` nodes if the DOM is already ready.
- **`window.SiteComponents.mount(rootOrId, options)`**:
  - Mounts the component identified by `rootEl.dataset.component` (or `options.name`), passing `ctx = { name, mode, root, options }` where `mode` is `'desktop'` or `'portal'`.
  - Idempotent per DOM element (`WeakMap` + `data-component-mounted="true"`).
- **`window.SiteComponents.mountAll(container, filterName)`**:
  - Discovers and mounts all `[data-component]` elements inside `container` on `DOMContentLoaded`.
- **`window.SiteComponents.pause(rootOrId)` / `resume(rootOrId)` / `unmount(rootOrId)` / `getInstance(rootOrId)`**:
  - Invokes optional lifecycle hooks on the mounted component instance and removes listeners/timers on `unmount()`.

### Migrated Shared Components

| `data-component` | Module | Portal Behavior | Desktop OS Behavior |
| :--- | :--- | :--- | :--- |
| `gimmicks` | `static/js/gimmicks.js` | Mounts on `DOMContentLoaded`, scopes queries to `rootEl`, cleans timer/listeners on `unmount()`. | Mounted/resumed via `DesktopOS.openApp` and `SiteComponents`. |
| `game-player` | `static/js/game-engine.js` | Auto-mounts a cartridge on `#wasm-canvas` immediately on load. | Initializes host chrome without auto-starting canvas; starts on `resume()`, pauses on `pause()` (minimize/close). |
| `music-player` | `static/js/music-player.js` | Mounts 12-note sequencer UI scoped to `rootEl`. | Pauses/stops playback via `SiteComponents.pause()` when closed or minimized. |

---

## 2. Module Inventory (`static/js/`)

### Core & Shared Modules
| File | Exports / Globals | Responsibility |
| :--- | :--- | :--- |
| `head-init.js` | *(IIFE)* | Pre-render `<head>` bootstrap: applies `data-theme`, `.stickers-motion-disabled`, and Desktop OS custom wallpaper CSS variables before first paint. |
| `storage-utils.js` | `window.SiteStorage` | Safe wrappers for `localStorage`/`sessionStorage`, `readJsonConfig(id)`, and same-site URL helpers. |
| `component-host.js` | `window.SiteComponents` | Lifecycle host (`register`, `mount`, `mountAll`, `pause`, `resume`, `unmount`, `getInstance`). |
| `theme-switcher.js` | `window.switchSiteTheme` | Switches `html[data-theme]`, persists `lachlan_site_theme`, and syncs theme `<select>` controls. |
| `search.js` | `window.searchIndex`, `window.elasticlunr` | Lazily loads `elasticlunr.min.js` and `search_index.en.js` on first search focus; renders accessible dropdown. |
| `stickers.js` | `window.StickerEngine`, `window.clearDesktopStickers`, `window.applyStickerMotionPreference`, `window.toggleStickerMotionPreference` | Drag, rotate, delete, and persist SVG stickers separately for Web Portal and Desktop OS. |
| `wordart.js` | `window.randomizeWordArt` | Cycles 10 Office 97/2000/XP WordArt styles on `.wordart` banner text. |
| `visit-counter.js` | `window.VisitCounter` | 7-digit mechanical odometer counter using `localStorage` + `sessionStorage` session guard. |
| `gimmicks.js` | `window.LegitSoftware` | Scam-ad parody box (`gimmicks` component) with choppy download progress bar. |
| `game-engine.js` | `window.GameEngine` | Cartridge registry (`registerCartridge`, `mountCartridge`, `cycleNextCartridge`, `ensurePortalMounted`) and `game-player` component host. |
| `screensaver.js` | `window.startScreensaver`, `window.stopScreensaver` | 3D Starfield HTML5 Canvas screensaver registered as `'starfield-screensaver'` cartridge. |
| `music-player.js` | `window.stopMusicPlayback` | Multi-track 12-note chiptune step sequencer (`music-player` component). |
| `sequencer/blueprint.js` | `window.SequencerBlueprint` | UMD module for sequencer schema validation, sanitization, and Factorio-style blueprint import/export. |
| `sequencer/audio-synth.js` | `window.SequencerAudio` | Web Audio API multi-timbral synthesizer (`square`, `triangle`, `sawtooth`, `bell`, `noise`) + FFT visualizer. |
| `pwa-runtime.js` | `window.PWARuntime` | Service Worker registration, standalone detection, viewport binding, and landscape orientation lock. |
| `golf-standalone.js` | *(IIFE)* | Bootstraps `/golf/` fullscreen PWA using `PWARuntime` and `window.DesertGolfing`. |
| `bsod-404.js` | *(IIFE)* | Keyboard and click reboot handlers for `/404.html`. |

### Desktop OS Modules (`static/js/window-manager.js` & `static/js/desktop/`)
| File | Exports / Globals | Responsibility |
| :--- | :--- | :--- |
| `window-manager.js` | `window.DesktopOS`, `window.openDesktopWindow`, `window.closeDesktopWindow`, `window.minimizeDesktopWindow`, `window.openDesktopArticle` (via `blog-reader.js`) | Window registry, dragging, z-index stacking, taskbar buttons, responsive desktop/mobile switching, and `SiteComponents` lifecycle delegation. |
| `desktop/shell-ui.js` | `window.DesktopShellUI` | Taskbar clock, Start Menu toggle & submenu, Show Desktop toggle, keyboard activation helper. |
| `desktop/file-explorer.js` | `window.DesktopFileExplorer` | Virtual `C:\` folder navigation, history back/forward/up, live ElasticLunr/local search, sortable columns. |
| `desktop/blog-reader.js` | `window.DesktopBlogReader`, `window.openDesktopArticle` | Switches active `.reader-article` by slug and opens `blog-reader-window`. |
| `desktop/settings-app.js` | `window.DesktopSettingsApp` | Tabbed `Settings.exe` controller (Display Properties, custom wallpaper upload/URL/fit, Storage Manager, window reset). |

---

## 3. Browser Storage Schema (`lachlan_*`)

All keys use the `lachlan_` prefix to prevent collisions:

| Key | Storage | Type | Default | Owner | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `lachlan_site_theme` | `localStorage` | `string` | `'windows'` | `theme-switcher.js` | Active theme ID (`paper`, `windows`, `midnight`, `cyber-y2k`, `candy-2000`, `scene-punk`). |
| `lachlan_desktop_mode` | `localStorage` | `string` | `'false'` | `window-manager.js` | Desktop OS capability/active flag (`'true'` / `'false'`). |
| `lachlan_desktop_window_positions` | `localStorage` | `JSON` | `{}` | `window-manager.js` | Map of `{ x, y }` coordinates per window ID. |
| `lachlan_window_states` | `localStorage` | `JSON` | `{}` | `window-manager.js` | Legacy coordinate mirror for compatibility. |
| `lachlan_custom_wallpaper` | `localStorage` | `string` | `null` | `settings-app.js` / `head-init.js` | Custom wallpaper HTTPS/HTTP URL or base64 data URI. |
| `lachlan_custom_wallpaper_fit` | `localStorage` | `string` | `'cover'` | `settings-app.js` / `head-init.js` | Wallpaper fit (`'cover'`, `'contain'`, `'tile'`, `'center'`). |
| `lachlan_grid_stickers` | `localStorage` | `JSON Array` | `[]` | `stickers.js` | Placed sticker records on Web Portal. |
| `lachlan_desktop_stickers` | `localStorage` | `JSON Array` | `[]` | `stickers.js` | Placed sticker records on Desktop OS wallpaper. |
| `lachlan_stickers` | `localStorage` | `JSON Array` | `[]` | `stickers.js` | Legacy portal sticker mirror. |
| `lachlan_sticker_motion` | `localStorage` | `string` | `'enabled'` | `stickers.js` / `head-init.js` | Sticker floating animation toggle (`'enabled'` / `'disabled'`). |
| `lachlan_grid_sticker_drawer_open` | `localStorage` | `string` | `'false'` | `stickers.js` | Portal sticker drawer open/collapsed state. |
| `lachlan_sequencer_data` | `localStorage` | `JSON` | default track | `music-player.js` | Bars, BPM, loop flag, active track, and multi-track step pattern. |
| `lachlan_desert_golfing_v1` | `localStorage` | `JSON` | `{}` | `desert-golfing/save-manager.js` | Hole, strokes, ball state, master seed, sound state, and CRC32 checksum. |
| `lachlan_active_portal_game` | `localStorage` | `string` | `null` | `game-engine.js` | Last mounted cartridge ID on `#wasm-canvas`. |
| `lachlan_user_visits` | `localStorage` | `string` | `'1'` | `visit-counter.js` | Persistent visitor odometer count. |
| `lachlan_wordart_style` | `sessionStorage` | `string` | `'wordart-rainbow'` | `wordart.js` | Active WordArt CSS class on banner title. |
| `lachlan_session_visited` | `sessionStorage` | `string` | `'true'` | `visit-counter.js` | Session guard preventing reload count spam. |
| `lachlan_last_gimmick_idx` | `sessionStorage` | `string` | `'0'` | `gimmicks.js` | Last displayed gimmick index to reduce repeats. |
