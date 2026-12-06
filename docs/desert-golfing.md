# Desert Golfing Engine & Standalone PWA (`/golf/`)

The **Desert Golfing** subsystem (`static/js/desert-golfing/`) is an endless deterministic 2D physics golf simulation that runs in three contexts:
1. As a hot-swappable cartridge (`'desert-golfing'`) inside `Game_Player.exe` (`#wasm-canvas`) on both Portal and Desktop OS.
2. As a dedicated Desktop OS app (`Desert_Golfing.exe`, `#desert-golfing-canvas`).
3. As an offline-capable fullscreen Progressive Web App at `/golf/` (`templates/golf.html`).

For full mathematical equations, Coulomb sand friction rules, 7-state FSM diagram, and checksum persistence details, see [`static/js/desert-golfing/README.md`](../static/js/desert-golfing/README.md).

---

## 1. Subsystem Modules (`static/js/desert-golfing/`)

Loaded in strict dependency order by `templates/partials/desert_golfing_scripts.html`:

1. `config.js` — Frozen `CONFIG` constants (gravity, drag, restitution, angle of repose, palettes, timings).
2. `math.js` — `hash32`, `mulberry32`, Catmull-Rom spline evaluation & analytical first derivatives.
3. `save-manager.js` — `lachlan_desert_golfing_v1` persistence with IEEE 802.3 CRC32 verification and memory fallback.
4. `sound-engine.js` — Procedural Web Audio synthesizer (hit, bounce, cup) with mute toggle.
5. `terrain-world.js` — Deterministic endless Catmull-Rom dune generation, green flattening, hole chaining, and cacti placement.
6. `physics-engine.js` — Fixed 60Hz Velocity Verlet integration, ground collision, Coulomb friction, and anti-creep settling.
7. `input-controller.js` — Pointer capture slingshot aiming and hole reset tap detection.
8. `terrain-renderer.js` — Layered Canvas 2D pipeline (sky, sand polygon, cup cavity, flag, HUD).
9. `game-instance.js` — 7-state FSM (`IDLE`, `DRAGGING`, `BALL_FLIGHT`, `RESPAWN_DELAY`, `CUP_DWELL`, `CUP_RISING`, `CAMERA_PANNING`) and 60Hz accumulator loop.
10. `index.js` — Exposes `window.DesertGolfing` (`createInstance(canvas, opts)`) and registers the `'desert-golfing'` cartridge with `window.GameEngine`.

---

## 2. Standalone PWA Architecture (`/golf/`)

- **Template**: `templates/golf.html` (minimalist chrome, landscape-only `#golf-orientation-blocker` overlay).
- **Manifest**: `static/golf-manifest.json` (`start_url: "/golf/"`, `scope: "/golf/"`, `display: "fullscreen"`, `orientation: "landscape"`).
- **Service Worker**: `static/golf-sw.js` (`CACHE_NAME = 'lachlan-desert-golfing-v6'`), precaching `/golf/`, manifest, `desert_golfing_standalone.css`, `pwa-runtime.js`, `golf-standalone.js`, all 10 `desert-golfing/*.js` modules, and icons.
- **Runtime**: `static/js/pwa-runtime.js` (`window.PWARuntime`) + `static/js/golf-standalone.js` handle service worker registration, dynamic 16:9 viewport resizing, and Screen Orientation API locking.
