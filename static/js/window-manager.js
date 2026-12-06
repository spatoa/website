/**
 * @module DesktopOS
 * @description Extensible Mid-2000s Web OS Shell and Window Manager.
 * Dedicated to Lachlan's World Desktop OS (/desktop/).
 *
 * Delegates shell UI, Blog Reader, File Explorer, and Settings app logic to modules in static/js/desktop/.
 *
 * @dependencies
 * - window.SiteStorage (static/js/storage-utils.js)
 * - window.SiteComponents (static/js/component-host.js)
 * - window.DesktopShellUI (static/js/desktop/shell-ui.js)
 * - window.DesktopBlogReader (static/js/desktop/blog-reader.js)
 * - window.DesktopFileExplorer (static/js/desktop/file-explorer.js)
 * - window.DesktopSettingsApp (static/js/desktop/settings-app.js)
 *
 * @exports
 * - window.DesktopOS
 * - window.openDesktopWindow
 * - window.closeDesktopWindow
 * - window.minimizeDesktopWindow
 * - window.openDesktopArticle
 *
 * @storageKeys
 * - lachlan_desktop_window_positions
 * - lachlan_window_states (legacy mirror)
 * - lachlan_desktop_mode ("true" | "false")
 */

(function () {
  'use strict';

  if (!document.body || !document.body.classList.contains('desktop-os-page')) {
    return;
  }

  const POS_KEY = 'lachlan_desktop_window_positions';
  const LEGACY_STATE_KEY = 'lachlan_window_states';
  const DESKTOP_MODE_KEY = 'lachlan_desktop_mode';
  const DESKTOP_BREAKPOINT_QUERY = '(min-width: 768px)';

  const storage = window.SiteStorage;
  const ShellUI = window.DesktopShellUI;
  const BlogReader = window.DesktopBlogReader;
  const FileExplorer = window.DesktopFileExplorer;
  const SettingsApp = window.DesktopSettingsApp;

  const BASE_WINDOW_Z = 500;
  const MAX_WINDOW_Z = 850;
  let highestZ = BASE_WINDOW_Z;
  let windowPositions = {};
  let clockIntervalId = null;
  let sessionController = null;

  function nextWindowZ() {
    if (highestZ >= MAX_WINDOW_Z) {
      const panels = Array.from(document.querySelectorAll('.desktop-windows-layer .panel'));
      panels.sort(function (a, b) {
        return (parseInt(a.style.zIndex || BASE_WINDOW_Z, 10) - parseInt(b.style.zIndex || BASE_WINDOW_Z, 10));
      });
      panels.forEach(function (p, index) {
        p.style.zIndex = BASE_WINDOW_Z + 1 + index;
      });
      highestZ = BASE_WINDOW_Z + panels.length;
    }
    return ++highestZ;
  }

  function safeGetItem(key) {
    if (storage) return storage.getItem(key);
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function safeSetItem(key, value) {
    if (storage) return storage.setItem(key, value);
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function safeRemoveItem(key) {
    if (storage) return storage.removeItem(key);
    try { localStorage.removeItem(key); } catch (e) {}
  }

  function loadWindowPositions() {
    try {
      const raw = safeGetItem(POS_KEY) || safeGetItem(LEGACY_STATE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const clean = {};
      Object.keys(parsed).forEach(function (id) {
        const entry = parsed[id];
        if (entry && typeof entry === 'object' && typeof entry.x === 'number' && typeof entry.y === 'number' && isFinite(entry.x) && isFinite(entry.y)) {
          clean[id] = {
            x: Math.round(entry.x),
            y: Math.round(entry.y)
          };
        }
      });
      return clean;
    } catch (e) {
      return {};
    }
  }

  function saveWindowPositions() {
    const serialized = JSON.stringify(windowPositions);
    safeSetItem(POS_KEY, serialized);
    safeSetItem(LEGACY_STATE_KEY, serialized);
  }

  function checkDesktopCapability() {
    if (typeof window.matchMedia !== 'function') {
      return window.innerWidth >= 768;
    }
    const viewportMatches = window.matchMedia(DESKTOP_BREAKPOINT_QUERY).matches;
    if (!viewportMatches) {
      return false;
    }
    const finePointer = window.matchMedia('(any-pointer: fine), (pointer: fine)').matches;
    const coarsePointer = window.matchMedia('(any-pointer: coarse), (pointer: coarse)').matches;
    const hoverCapable = window.matchMedia('(any-hover: hover), (hover: hover)').matches;
    const hasInputSupport = finePointer || coarsePointer || hoverCapable ||
      ('PointerEvent' in window) || ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    return Boolean(viewportMatches && hasInputSupport);
  }

  function pauseGamePlayer() {
    if (window.SiteComponents) {
      const panel = document.getElementById('interactive-element');
      if (panel && window.SiteComponents.pause(panel)) {
        return;
      }
    }
    if (window.GameEngine) {
      const inst = window.GameEngine.getActiveInstance('#wasm-canvas');
      if (inst && typeof inst.pause === 'function') {
        inst.pause();
      }
    }
    if (typeof window.stopScreensaver === 'function') {
      window.stopScreensaver();
    }
  }

  function startGamePlayer() {
    if (DesktopOS._golfInstance && typeof DesktopOS._golfInstance.pause === 'function') {
      DesktopOS._golfInstance.pause();
    }
    if (window.SiteComponents) {
      const panel = document.getElementById('interactive-element');
      if (panel && panel.hasAttribute('data-component')) {
        window.SiteComponents.mount(panel);
        if (window.SiteComponents.resume(panel)) {
          return;
        }
      }
    }
    if (window.GameEngine) {
      const activeId = window.GameEngine.getActiveCartridgeId('#wasm-canvas');
      if (activeId) {
        const inst = window.GameEngine.getActiveInstance('#wasm-canvas');
        if (inst && typeof inst.start === 'function') {
          inst.start();
          return;
        }
      }
      if (typeof window.GameEngine.ensurePortalMounted === 'function') {
        window.GameEngine.ensurePortalMounted('starfield-screensaver');
        return;
      }
    }
    if (typeof window.startScreensaver === 'function') {
      window.startScreensaver();
    }
  }

  const DesktopOS = {
    apps: new Map(),
    isActive: false,

    checkCapability: checkDesktopCapability,

    registerApp: function (appConfig) {
      if (!appConfig || !appConfig.id) return null;
      const id = String(appConfig.id);
      const panel = appConfig.panel || document.getElementById(id);
      if (!panel) return null;

      const app = {
        id: id,
        title: appConfig.title || this._extractTitle(panel, id),
        icon: appConfig.icon || this._extractIcon(panel, id),
        defaultX: typeof appConfig.defaultX === 'number' && !isNaN(appConfig.defaultX) ? appConfig.defaultX : (120 + this.apps.size * 30),
        defaultY: typeof appConfig.defaultY === 'number' && !isNaN(appConfig.defaultY) ? appConfig.defaultY : (60 + this.apps.size * 25),
        panel: panel,
        shortcut: appConfig.shortcut !== false,
        startMenu: appConfig.startMenu !== false,
        onClose: appConfig.onClose || null,
        onOpen: appConfig.onOpen || null
      };

      this.apps.set(id, app);

      if (!this.isActive) {
        return app;
      }

      this._setupWindowChrome(app);
      this._positionWindow(app);
      this._setupWindowDrag(app);

      panel.classList.add('desktop-window', 'window-closed');
      panel.classList.remove('window-focused', 'window-minimized');

      const signal = sessionController ? sessionController.signal : undefined;
      panel.addEventListener('pointerdown', function () {
        if (DesktopOS.isActive) {
          DesktopOS.focusApp(id);
        }
      }, signal ? { signal: signal } : undefined);

      this.renderDesktopIcons();
      this.renderStartMenu();

      return app;
    },

    unregisterApp: function (appId) {
      const app = this.apps.get(appId);
      if (!app) return;

      this.closeApp(appId);

      const icon = document.querySelector(`.desktop-icon[data-target="${appId}"]`);
      if (icon) icon.remove();

      const startItem = document.querySelector(`.start-menu-item[data-target="${appId}"]`);
      if (startItem) startItem.remove();

      this.apps.delete(appId);
    },

    getApp: function (appId) {
      return this.apps.get(appId);
    },

    openApp: function (appId) {
      if (!this.isActive) return;
      const app = this.apps.get(appId);
      const panel = app ? app.panel : document.getElementById(appId);
      if (!panel) return;

      panel.classList.remove('window-closed', 'window-minimized');
      this.focusApp(appId);

      if (app && typeof app.onOpen === 'function') {
        app.onOpen();
      } else if (appId === 'desert-golfing-window') {
        // Ensure Game_Player.exe doesn't also run Desert Golfing in the background
        if (window.GameEngine && window.GameEngine.getActiveCartridgeId('#wasm-canvas') === 'desert-golfing') {
          pauseGamePlayer();
        }
        if (!DesktopOS._golfInstance && window.DesertGolfing) {
          const golfCanvas = document.getElementById('desert-golfing-canvas');
          if (golfCanvas) {
            DesktopOS._golfInstance = window.DesertGolfing.createInstance(golfCanvas);
          }
        }
        if (DesktopOS._golfInstance) {
          DesktopOS._golfInstance.start();
        }
      } else if (window.SiteComponents && panel.hasAttribute('data-component')) {
        if (appId === 'interactive-element' && DesktopOS._golfInstance && typeof DesktopOS._golfInstance.pause === 'function') {
          DesktopOS._golfInstance.pause();
        }
        window.SiteComponents.mount(panel);
        window.SiteComponents.resume(panel);
      } else if (appId === 'interactive-element') {
        startGamePlayer();
      }
    },

    focusApp: function (appId) {
      if (!this.isActive) return;
      const app = this.apps.get(appId);
      const panel = app ? app.panel : document.getElementById(appId);
      if (!panel) return;

      document.querySelectorAll('.desktop-windows-layer .panel').forEach(function (p) {
        p.classList.remove('window-focused');
      });

      panel.classList.remove('window-closed', 'window-minimized');
      panel.classList.add('window-focused');
      panel.style.zIndex = nextWindowZ();

      const taskBtn = this._createTaskbarButton(appId);
      if (taskBtn) {
        document.querySelectorAll('.taskbar-item').forEach(function (b) {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        taskBtn.classList.add('active');
        taskBtn.setAttribute('aria-selected', 'true');
      }
    },

    minimizeApp: function (appId) {
      if (!this.isActive) return;
      const app = this.apps.get(appId);
      const panel = app ? app.panel : document.getElementById(appId);
      if (!panel) return;

      panel.classList.add('window-minimized');
      panel.classList.remove('window-focused');

      const taskBtn = document.getElementById('task-btn-' + appId);
      if (taskBtn) {
        taskBtn.classList.remove('active');
        taskBtn.setAttribute('aria-selected', 'false');
      }

      if (window.SiteComponents && panel.hasAttribute('data-component')) {
        window.SiteComponents.pause(panel);
      } else if (appId === 'interactive-element') {
        pauseGamePlayer();
      }
      if (appId === 'desert-golfing-window' && DesktopOS._golfInstance) {
        DesktopOS._golfInstance.pause();
      }

      this._focusTopmost();
    },

    closeApp: function (appId) {
      const app = this.apps.get(appId);
      const panel = app ? app.panel : document.getElementById(appId);
      if (!panel) return;

      if (this.isActive) {
        panel.classList.add('window-closed');
      }
      panel.classList.remove('window-focused', 'window-minimized');

      this._removeTaskbarButton(appId);

      if (app && typeof app.onClose === 'function') {
        app.onClose();
      } else if (appId === 'desert-golfing-window' && DesktopOS._golfInstance) {
        if (typeof DesktopOS._golfInstance.destroy === 'function') {
          DesktopOS._golfInstance.destroy();
        } else {
          DesktopOS._golfInstance.pause();
        }
        DesktopOS._golfInstance = null;
      } else if (window.SiteComponents && panel.hasAttribute('data-component')) {
        window.SiteComponents.pause(panel);
      } else {
        if (appId === 'interactive-element') {
          pauseGamePlayer();
        }
        if (appId === 'music-player' && typeof window.stopMusicPlayback === 'function') {
          window.stopMusicPlayback();
        }
      }

      if (this.isActive) {
        this._focusTopmost();
      }
    },

    _focusTopmost: function () {
      const openPanels = Array.from(document.querySelectorAll('.desktop-windows-layer .panel'))
        .filter(function (p) {
          return !p.classList.contains('window-closed') && !p.classList.contains('window-minimized');
        });
      if (openPanels.length > 0) {
        openPanels.sort(function (a, b) {
          return (parseInt(b.style.zIndex || 0, 10) - parseInt(a.style.zIndex || 0, 10));
        });
        DesktopOS.focusApp(openPanels[0].id);
      }
    },

    _extractTitle: function (panel, panelId) {
      const titleAttr = panel.getAttribute('data-app-title');
      if (titleAttr) return titleAttr;

      const header = panel.querySelector('.panel-header');
      if (header) {
        const text = header.textContent.replace(/[★\[\]_✕0-9•&;]/g, '').trim();
        if (text) return text.substring(0, 20);
      }
      return panelId;
    },

    _extractIcon: function (panel, panelId) {
      const iconAttr = panel.getAttribute('data-app-icon');
      if (iconAttr) return iconAttr;

      const iconMap = {
        'about': '☺',
        'interactive-element': '★',
        'music-player': '♫',
        'blog-reader-window': '🗏',
        'file-explorer-window': '🗀',
        'recent-posts': '🗎',
        'sticker-album-window': '★',
        'system-status': '🖵',
        'legit-software': '🖫',
        'settings-window': '⚙',
        'desert-golfing-window': '⚑'
      };
      return iconMap[panelId] || '🗔';
    },

    _setupWindowChrome: function (app) {
      const panel = app.panel;
      const header = panel.querySelector('.panel-header');
      if (!header) return;

      const signal = sessionController ? sessionController.signal : undefined;
      const listenerOpts = signal ? { signal: signal } : undefined;

      let titleContainer = header.querySelector('.panel-header-title');
      if (!titleContainer) {
        const rawText = header.textContent.trim();
        header.textContent = '';
        titleContainer = document.createElement('div');
        titleContainer.className = 'panel-header-title';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'win-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.textContent = app.icon;

        titleContainer.appendChild(iconSpan);
        titleContainer.appendChild(document.createTextNode(' ' + (rawText || app.title)));
        header.appendChild(titleContainer);
      }

      let controls = header.querySelector('.window-controls');
      if (!controls) {
        controls = document.createElement('div');
        controls.className = 'window-controls';

        const minBtn = document.createElement('button');
        minBtn.type = 'button';
        minBtn.className = 'window-btn';
        minBtn.textContent = '_';
        minBtn.title = 'Minimize';
        minBtn.setAttribute('aria-label', `Minimize ${app.title}`);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'window-btn';
        closeBtn.textContent = '✕';
        closeBtn.title = 'Close';
        closeBtn.setAttribute('aria-label', `Close ${app.title}`);

        controls.appendChild(minBtn);
        controls.appendChild(closeBtn);
        header.appendChild(controls);
      }

      const minBtn = controls.querySelector('button[title="Minimize"], #reader-min-btn, #sticker-win-min-btn, #explorer-min-btn, #golf-min-btn');
      if (minBtn) {
        minBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          DesktopOS.minimizeApp(app.id);
        }, listenerOpts);
      }

      const closeBtn = controls.querySelector('button[title="Close"], #reader-close-btn, #sticker-win-close-btn, #explorer-close-btn, #golf-close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          DesktopOS.closeApp(app.id);
        }, listenerOpts);
      }
    },

    _positionWindow: function (app) {
      const panel = app.panel;
      const saved = windowPositions[app.id];
      let posX, posY;

      const maxX = Math.max(10, window.innerWidth - 380);
      const maxY = Math.max(40, window.innerHeight - 120);

      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number' && isFinite(saved.x) && isFinite(saved.y)) {
        posX = Math.max(10, Math.min(Math.max(10, window.innerWidth - 100), saved.x));
        posY = Math.max(36, Math.min(maxY, saved.y));
      } else {
        posX = Math.max(10, Math.min(maxX, app.defaultX));
        posY = Math.max(36, Math.min(maxY, app.defaultY));
      }

      panel.style.left = posX + 'px';
      panel.style.top = posY + 'px';
      panel.style.zIndex = nextWindowZ();
    },

    _setupWindowDrag: function (app) {
      const panel = app.panel;
      const header = panel.querySelector('.panel-header');
      if (!header) return;

      const signal = sessionController ? sessionController.signal : undefined;
      const opts = signal ? { signal: signal } : undefined;

      let isDragging = false;
      let startX = 0;
      let startY = 0;
      let initialX = 0;
      let initialY = 0;

      function startDrag(clientX, clientY, pointerId) {
        if (!DesktopOS.isActive) return;
        isDragging = true;
        startX = clientX;
        startY = clientY;
        initialX = panel.offsetLeft;
        initialY = panel.offsetTop;
        if (pointerId !== undefined && typeof header.setPointerCapture === 'function') {
          try { header.setPointerCapture(pointerId); } catch (err) {}
        }
        DesktopOS.focusApp(app.id);
      }

      function moveDrag(clientX, clientY) {
        if (!isDragging || !DesktopOS.isActive) return;
        const dx = clientX - startX;
        const dy = clientY - startY;

        let newX = initialX + dx;
        let newY = initialY + dy;

        newX = Math.max(0, Math.min(Math.max(0, window.innerWidth - 80), newX));
        newY = Math.max(34, Math.min(Math.max(34, window.innerHeight - 70), newY));

        panel.style.left = newX + 'px';
        panel.style.top = newY + 'px';

        windowPositions[app.id] = { x: Math.round(newX), y: Math.round(newY) };
      }

      function stopDrag(pointerId) {
        if (!isDragging) return;
        isDragging = false;
        if (pointerId !== undefined && typeof header.releasePointerCapture === 'function') {
          try { header.releasePointerCapture(pointerId); } catch (err) {}
        }
        saveWindowPositions();
      }

      if ('PointerEvent' in window) {
        header.addEventListener('pointerdown', function (e) {
          if (e.target.closest('.window-controls') || e.target.closest('button')) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          startDrag(e.clientX, e.clientY, e.pointerId);
          e.preventDefault();
        }, opts);

        header.addEventListener('pointermove', function (e) {
          moveDrag(e.clientX, e.clientY);
        }, opts);

        header.addEventListener('pointerup', function (e) {
          stopDrag(e.pointerId);
        }, opts);

        header.addEventListener('pointercancel', function (e) {
          stopDrag(e.pointerId);
        }, opts);
      } else {
        let lastTouchTs = 0;
        header.addEventListener('touchstart', function (e) {
          if (e.target.closest('.window-controls') || e.target.closest('button')) return;
          if (e.touches.length > 0) {
            lastTouchTs = Date.now();
            startDrag(e.touches[0].clientX, e.touches[0].clientY);
            e.preventDefault();
          }
        }, signal ? { signal: signal, passive: false } : { passive: false });

        header.addEventListener('touchmove', function (e) {
          if (!isDragging || e.touches.length === 0) return;
          moveDrag(e.touches[0].clientX, e.touches[0].clientY);
          e.preventDefault();
        }, signal ? { signal: signal, passive: false } : { passive: false });

        header.addEventListener('touchend', function () {
          stopDrag();
        }, opts);

        header.addEventListener('mousedown', function (e) {
          if (Date.now() - lastTouchTs < 500) return;
          if (e.button !== 0 || e.target.closest('.window-controls') || e.target.closest('button')) return;
          startDrag(e.clientX, e.clientY);
          e.preventDefault();
        }, opts);

        window.addEventListener('mousemove', function (e) {
          moveDrag(e.clientX, e.clientY);
        }, opts);

        window.addEventListener('mouseup', function () {
          stopDrag();
        }, opts);
      }
    },

    _createTaskbarButton: function (appId) {
      const taskbarTasks = document.getElementById('taskbar-tasks');
      if (!taskbarTasks) return null;

      let taskBtn = document.getElementById('task-btn-' + appId);
      if (taskBtn) return taskBtn;

      const app = this.apps.get(appId);
      const titleText = app ? app.title : appId;
      const icon = app ? (app.icon + ' ') : '🗔 ';

      taskBtn = document.createElement('button');
      taskBtn.type = 'button';
      taskBtn.className = 'taskbar-item active';
      taskBtn.id = 'task-btn-' + appId;
      taskBtn.setAttribute('role', 'tab');
      taskBtn.setAttribute('aria-selected', 'true');
      taskBtn.setAttribute('aria-controls', appId);
      taskBtn.textContent = icon + titleText;
      taskBtn.title = titleText;

      const signal = sessionController ? sessionController.signal : undefined;
      taskBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        const panel = app ? app.panel : document.getElementById(appId);
        if (!panel) return;

        if (panel.classList.contains('window-minimized')) {
          panel.classList.remove('window-minimized');
          DesktopOS.focusApp(appId);
          if (window.SiteComponents && panel.hasAttribute('data-component')) {
            if (appId === 'interactive-element' && DesktopOS._golfInstance && typeof DesktopOS._golfInstance.pause === 'function') {
              DesktopOS._golfInstance.pause();
            }
            window.SiteComponents.resume(panel);
          } else if (appId === 'interactive-element') {
            startGamePlayer();
          } else if (appId === 'desert-golfing-window' && DesktopOS._golfInstance) {
            DesktopOS._golfInstance.start();
          }
        } else if (panel.classList.contains('window-focused')) {
          DesktopOS.minimizeApp(appId);
        } else {
          DesktopOS.focusApp(appId);
        }
      }, signal ? { signal: signal } : undefined);

      taskbarTasks.appendChild(taskBtn);
      return taskBtn;
    },

    _removeTaskbarButton: function (appId) {
      const taskBtn = document.getElementById('task-btn-' + appId);
      if (taskBtn) {
        taskBtn.remove();
      }
    },

    renderDesktopIcons: function () {
      const container = document.getElementById('desktop-icons');
      if (!container) return;

      const bindKeyboardActivation = ShellUI ? ShellUI.bindKeyboardActivation : function () {};
      const recycleBin = document.getElementById('desktop-recycle-bin');
      const signal = sessionController ? sessionController.signal : undefined;
      const opts = signal ? { signal: signal } : undefined;

      container.querySelectorAll('.desktop-icon[data-target]').forEach(function (el) {
        el.remove();
      });

      this.apps.forEach(function (app) {
        if (!app.shortcut) return;

        const iconEl = document.createElement('div');
        iconEl.className = 'desktop-icon';
        iconEl.setAttribute('data-target', app.id);
        iconEl.setAttribute('tabindex', '0');
        iconEl.setAttribute('role', 'button');
        iconEl.setAttribute('aria-label', `Open ${app.title}`);

        const iconImg = document.createElement('div');
        iconImg.className = 'desktop-icon-img';
        iconImg.setAttribute('aria-hidden', 'true');
        iconImg.textContent = app.icon;

        const iconLabel = document.createElement('div');
        iconLabel.className = 'desktop-icon-label';
        iconLabel.textContent = app.title;

        iconEl.appendChild(iconImg);
        iconEl.appendChild(iconLabel);

        function openIt() {
          DesktopOS.openApp(app.id);
        }

        iconEl.addEventListener('click', openIt, opts);
        bindKeyboardActivation(iconEl, openIt, signal);

        if (recycleBin) {
          container.insertBefore(iconEl, recycleBin);
        } else {
          container.appendChild(iconEl);
        }
      });
    },

    renderStartMenu: function () {
      const group = document.getElementById('start-menu-apps');
      if (!group) return;

      group.replaceChildren();

      this.apps.forEach(function (app) {
        if (!app.startMenu) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'start-menu-item';
        btn.setAttribute('role', 'menuitem');
        btn.setAttribute('data-action', 'open-window');
        btn.setAttribute('data-target', app.id);

        const iconSpan = document.createElement('span');
        iconSpan.className = 'start-item-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.textContent = app.icon;

        const labelSpan = document.createElement('span');
        labelSpan.className = 'start-item-label';
        labelSpan.textContent = app.title;

        btn.appendChild(iconSpan);
        btn.appendChild(labelSpan);

        group.appendChild(btn);
      });
    },

    autoDiscover: function () {
      const windows = document.querySelectorAll('.desktop-windows-layer .desktop-window, .desktop-windows-layer .panel');
      const defaultPositions = {
        'about': { x: 120, y: 50 },
        'music-player': { x: 530, y: 50 },
        'interactive-element': { x: 530, y: 350 },
        'blog-reader-window': { x: 120, y: 350 },
        'file-explorer-window': { x: 260, y: 110 },
        'recent-posts': { x: 530, y: 220 },
        'sticker-album-window': { x: 300, y: 150 },
        'settings-window': { x: 360, y: 120 },
        'system-status': { x: 920, y: 50 },
        'legit-software': { x: 520, y: 240 },
        'desert-golfing-window': { x: 360, y: 160 }
      };

      windows.forEach(function (panel) {
        const id = panel.getAttribute('data-app-id') || panel.id;
        if (!id) return;

        const title = panel.getAttribute('data-app-title') || DesktopOS._extractTitle(panel, id);
        const icon = panel.getAttribute('data-app-icon') || DesktopOS._extractIcon(panel, id);

        const defCoords = defaultPositions[id] || { x: 120, y: 50 };
        const defaultX = panel.hasAttribute('data-default-x') ? parseInt(panel.getAttribute('data-default-x'), 10) : defCoords.x;
        const defaultY = panel.hasAttribute('data-default-y') ? parseInt(panel.getAttribute('data-default-y'), 10) : defCoords.y;

        DesktopOS.registerApp({
          id: id,
          title: title,
          icon: icon,
          defaultX: defaultX,
          defaultY: defaultY,
          panel: panel
        });
      });
    },

    activate: function () {
      if (this.isActive) return;
      this.isActive = true;

      if (sessionController) {
        sessionController.abort();
      }
      sessionController = new AbortController();
      const signal = sessionController.signal;

      document.body.classList.add('mode-desktop');
      document.body.classList.remove('desktop-mobile-isolated');
      safeSetItem(DESKTOP_MODE_KEY, 'true');

      windowPositions = loadWindowPositions();

      if (clockIntervalId) {
        clearInterval(clockIntervalId);
      }
      if (ShellUI) {
        ShellUI.updateClock();
        clockIntervalId = setInterval(ShellUI.updateClock, 1000);
      }

      pauseGamePlayer();

      this.apps.clear();
      this.autoDiscover();

      const bindKeyboardActivation = ShellUI ? ShellUI.bindKeyboardActivation : function () {};
      const recycleBin = document.getElementById('desktop-recycle-bin');
      if (recycleBin) {
        const emptyTrash = function () {
          if (confirm('Empty Recycle Bin? This will clear all stickers placed on your desktop wallpaper.')) {
            if (typeof window.clearDesktopStickers === 'function') {
              window.clearDesktopStickers();
            }
          }
        };
        recycleBin.addEventListener('click', emptyTrash, { signal: signal });
        bindKeyboardActivation(recycleBin, emptyTrash, signal);
      }

      // Bind Desert_Golfing.exe sound toggle cleanly per session
      const golfSoundBtn = document.getElementById('btn-golf-sound');
      if (golfSoundBtn) {
        golfSoundBtn.addEventListener('click', function () {
          if (DesktopOS._golfInstance) {
            const active = DesktopOS._golfInstance.toggleSound();
            golfSoundBtn.textContent = active ? '♫ Sound: Active' : '♫ Sound: Muted';
          }
        }, { signal: signal });
      }

      if (BlogReader) BlogReader.init(signal, DesktopOS);
      if (FileExplorer) FileExplorer.init(signal, DesktopOS);
      if (ShellUI) {
        ShellUI.initShowDesktopBtn(signal, DesktopOS);
        ShellUI.initStartMenu(signal, DesktopOS);
      }
      if (SettingsApp) {
        SettingsApp.init(signal, DesktopOS, {
          resetWindowPositions: function () {
            safeRemoveItem(POS_KEY);
            safeRemoveItem(LEGACY_STATE_KEY);
            windowPositions = {};
            DesktopOS.apps.forEach(function (app) {
              DesktopOS._positionWindow(app);
            });
          }
        });
      }

      document.addEventListener('click', function (e) {
        const closeBtn = e.target && typeof e.target.closest === 'function' && e.target.closest('[data-window-close]');
        if (closeBtn) {
          const appId = closeBtn.getAttribute('data-window-close');
          if (appId) DesktopOS.closeApp(appId);
        }
      }, { signal: signal });

      // Auto-open allowlisted app if specified in URL query (?app=id) or hash (#id)
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const targetApp = urlParams.get('app') || (window.location.hash ? window.location.hash.replace(/^#/, '') : null);
        if (targetApp && this.apps.has(targetApp)) {
          this.openApp(targetApp);
        }
      } catch (e) {}
    },

    deactivate: function () {
      if (sessionController) {
        sessionController.abort();
        sessionController = null;
      }
      if (clockIntervalId) {
        clearInterval(clockIntervalId);
        clockIntervalId = null;
      }

      if (window.SiteComponents) {
        document.querySelectorAll('.desktop-windows-layer .panel[data-component]').forEach(function (panel) {
          window.SiteComponents.pause(panel);
        });
      }
      pauseGamePlayer();
      if (DesktopOS._golfInstance) {
        if (typeof DesktopOS._golfInstance.destroy === 'function') {
          DesktopOS._golfInstance.destroy();
        } else if (typeof DesktopOS._golfInstance.pause === 'function') {
          DesktopOS._golfInstance.pause();
        }
        DesktopOS._golfInstance = null;
      }
      if (typeof window.stopMusicPlayback === 'function') {
        window.stopMusicPlayback();
      }

      this.isActive = false;
      document.body.classList.remove('mode-desktop');
      document.body.classList.add('desktop-mobile-isolated');
      safeSetItem(DESKTOP_MODE_KEY, 'false');

      const taskbarTasks = document.getElementById('taskbar-tasks');
      if (taskbarTasks) {
        taskbarTasks.replaceChildren();
      }
      const iconsContainer = document.getElementById('desktop-icons');
      if (iconsContainer) {
        iconsContainer.querySelectorAll('.desktop-icon[data-target]').forEach(function (el) {
          el.remove();
        });
      }
      const startMenu = document.getElementById('desktop-start-menu');
      if (startMenu) {
        startMenu.setAttribute('hidden', '');
      }
      const startBtn = document.getElementById('start-menu-btn');
      if (startBtn) {
        startBtn.setAttribute('aria-expanded', 'false');
        startBtn.classList.remove('active');
      }

      document.querySelectorAll('.desktop-windows-layer .panel').forEach(function (panel) {
        panel.classList.remove('window-closed', 'window-minimized', 'window-focused');
        panel.style.left = '';
        panel.style.top = '';
        panel.style.zIndex = '';
      });
    }
  };

  window.DesktopOS = DesktopOS;
  window.openDesktopWindow = function (appId) { DesktopOS.openApp(appId); };
  window.closeDesktopWindow = function (appId) { DesktopOS.closeApp(appId); };
  window.minimizeDesktopWindow = function (appId) { DesktopOS.minimizeApp(appId); };

  function syncViewportMode() {
    const resSpan = document.getElementById('settings-screen-res');
    if (resSpan) {
      resSpan.textContent = `${window.innerWidth}x${window.innerHeight}`;
    }

    if (checkDesktopCapability()) {
      if (!DesktopOS.isActive) {
        DesktopOS.activate();
      } else {
        DesktopOS.apps.forEach(function (app) {
          if (app.panel && !app.panel.classList.contains('window-closed')) {
            const curLeft = parseInt(app.panel.style.left, 10);
            const curTop = parseInt(app.panel.style.top, 10);
            if (!isNaN(curLeft) && !isNaN(curTop)) {
              const clampedX = Math.max(0, Math.min(Math.max(0, window.innerWidth - 100), curLeft));
              const clampedY = Math.max(34, Math.min(Math.max(34, window.innerHeight - 70), curTop));
              app.panel.style.left = clampedX + 'px';
              app.panel.style.top = clampedY + 'px';
            }
          }
        });
      }
    } else {
      if (DesktopOS.isActive || document.body.classList.contains('mode-desktop')) {
        DesktopOS.deactivate();
      }
    }
  }

  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;

    syncViewportMode();

    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(DESKTOP_BREAKPOINT_QUERY);
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', syncViewportMode);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(syncViewportMode);
      }
    }

    window.addEventListener('resize', syncViewportMode);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
