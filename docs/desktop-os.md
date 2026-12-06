# Desktop OS (`/desktop/`) Architecture

The Desktop OS environment (`templates/desktop.html`, route `/desktop/`) presents a mid-2000s windowed workspace powered by `static/js/window-manager.js` (`window.DesktopOS`) and four dedicated modules in `static/js/desktop/`.

---

## 1. Boot & Viewport Switching

1. `head-init.js` detects `data-desktop-os="true"` on `<html>`, applies `data-theme`, and restores any saved custom wallpaper (`lachlan_custom_wallpaper` / `lachlan_custom_wallpaper_fit`) before first paint.
2. `window-manager.js` checks `DesktopOS.checkCapability()`:
   - Requires viewport width `>= 768px` (`(min-width: 768px)`) and pointer/touch/hover support.
   - Above 768px: calls `DesktopOS.activate()`, adding `body.mode-desktop`, discovering `.desktop-windows-layer .panel` elements, injecting window chrome, positioning windows from `lachlan_desktop_window_positions`, binding pointer/touch/mouse drag handlers, and rendering Desktop Icons and Start Menu entries.
   - Below 768px: calls `DesktopOS.deactivate()`, adding `body.desktop-mobile-isolated` so widgets remain accessible as stacked panels on mobile without broken floating windows.

---

## 2. Application Discovery & Window Chrome

`DesktopOS.autoDiscover()` scans `.desktop-windows-layer .desktop-window, .desktop-windows-layer .panel` and reads:
- `data-app-id` (or `id`)
- `data-app-title` (e.g., `"Winamp_Mini.exe"`)
- `data-app-icon` (Wingdings glyph, e.g., `"♫"`)
- `data-default-x` / `data-default-y`

### Built-In Desktop Applications
| Window ID | App Title | Source Partial | Notes |
| :--- | :--- | :--- | :--- |
| `interactive-element` | `Game_Player.exe` | `partials/game_window.html` | Shared `game-player` component (`SiteComponents`). |
| `music-player` | `Winamp_Mini.exe` | `partials/winamp_window.html` | Shared `music-player` component (`SiteComponents`). |
| `legit-software` | `Totally 100% Legitimate Virus Free Software` | `partials/gimmicks.html` | Shared `gimmicks` component (`SiteComponents`). |
| `desert-golfing-window` | `Desert_Golfing.exe` | `partials/desert_golfing_window.html` | Dedicated Desert Golfing instance (`window-closed` by default). |
| `blog-reader-window` | `Blog_Reader.exe` | `partials/blog_reader.html` | Embedded blog post viewer (`desktop/blog-reader.js`). |
| `file-explorer-window` | `Explorer.exe` | `partials/file_explorer.html` | Virtual `C:\` filesystem & search (`desktop/file-explorer.js`). |
| `sticker-album-window` | `Sticker_Album.exe` | `partials/desktop_sticker_window.html` | Places stickers onto `#desktop-sticker-layer`. |
| `settings-window` | `Settings.exe` | `partials/settings_window.html` | Multi-tab Display, Wallpaper, About, Status & Storage Manager (`desktop/settings-app.js`). |

Desktop shortcuts also include `#desktop-recycle-bin` (clears `lachlan_desktop_stickers`), `Website.url` (`/`), and `Desert_Golfing_PWA.url` (`/golf/`).

---

## 3. Lifecycle Integration with `SiteComponents`

For any window carrying `data-component`:
- `DesktopOS.openApp(appId)` calls `SiteComponents.mount(panel)` and `SiteComponents.resume(panel)`.
- `DesktopOS.minimizeApp(appId)` calls `SiteComponents.pause(panel)`.
- `DesktopOS.closeApp(appId)` calls `SiteComponents.pause(panel)`.
- Restoring a minimized window from its taskbar button calls `SiteComponents.resume(panel)`.
- `DesktopOS.deactivate()` pauses all `[data-component]` panels in `.desktop-windows-layer`.

Deep-linking is supported via `?app=<id>` or `#<id>` on `/desktop/` (e.g. `/desktop/?app=file-explorer-window`).

---

## 4. Roadmap Notes: Evolving Toward a Browser Toy OS

The modular `SiteComponents` (`mount / pause / resume / unmount`) boundary prepares Desktop OS for a full Toy OS evolution:
- Replacing static DOM-per-app `<section>` elements with dynamic process instances (PIDs, multi-instance Terminal/Notepad/Explorer windows).
- Adding a layered `localStorage`-backed VFS (read-write `/home`, `/etc`, read-only mounted Zola blog data, live `/proc` state) with an amalgamated POSIX + DOS command shell.
- Routing inter-window actions (e.g., `Explorer.exe` -> `Blog_Reader.exe`) over a structured event/IPC bus.
