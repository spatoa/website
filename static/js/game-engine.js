/**
 * @module GameEngine
 * @description Modular Game Cartridge Registry and Container Host Engine for Lachlan's World.
 * Enables retro mini-games to be mounted, unmounted, swapped, and isolated across
 * both the Web Portal interactive widget (/) and Desktop OS windows (/desktop/).
 *
 * @dependencies
 * - window.SiteStorage (static/js/storage-utils.js)
 * - window.SiteComponents (static/js/component-host.js)
 *
 * @exports
 * - window.GameEngine
 *
 * @storageKeys
 * - lachlan_active_portal_game (string ID of current or last active portal cartridge)
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'lachlan_active_portal_game';
  const storage = window.SiteStorage;
  const cartridges = new Map();
  const mountedInstances = new Map();
  let portalHostInitialized = false;

  function safeSetStorage(key, value) {
    if (storage) return storage.setItem(key, value);
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  function resolveCanvas(target) {
    if (!target) return null;
    if (typeof target !== 'string') return target;
    const cleanId = target.startsWith('#') ? target.slice(1) : target;
    return document.getElementById(cleanId) || document.querySelector(target);
  }

  const GameEngine = {
    registerCartridge: function (id, def) {
      if (!id || !def || typeof def.createInstance !== 'function') {
        console.warn('[GameEngine] Invalid cartridge registration:', id);
        return;
      }
      cartridges.set(id, {
        id: id,
        title: def.title || id,
        icon: def.icon || '⚄',
        description: def.description || '',
        createInstance: def.createInstance
      });
      window.dispatchEvent(new CustomEvent('cartridgeRegistered', { detail: { id: id } }));
    },

    getCartridge: function (id) {
      return cartridges.get(id) || null;
    },

    listCartridges: function () {
      return Array.from(cartridges.values());
    },

    pickRandomCartridge: function (excludeId) {
      const available = Array.from(cartridges.keys()).filter(function (id) {
        return id !== excludeId;
      });
      if (available.length === 0) {
        return excludeId || null;
      }
      const idx = Math.floor(Math.random() * available.length);
      return available[idx];
    },

    mountCartridge: function (target, cartridgeId, options) {
      const canvas = resolveCanvas(target);
      if (!canvas || !(canvas instanceof HTMLCanvasElement)) {
        console.warn('[GameEngine] Mount target is not an HTMLCanvasElement:', target);
        return null;
      }

      const existing = mountedInstances.get(canvas);
      if (existing && existing.cartridgeId === cartridgeId) {
        if (existing.instance && typeof existing.instance.start === 'function') {
          existing.instance.start();
        }
        return existing.instance;
      }

      this.unmountCartridge(canvas);

      const cartridge = cartridges.get(cartridgeId);
      if (!cartridge) {
        console.warn('[GameEngine] Cartridge not found:', cartridgeId);
        return null;
      }

      const instance = cartridge.createInstance(canvas, options || {});
      if (!instance) {
        console.error('[GameEngine] Failed to create cartridge instance for:', cartridgeId);
        return null;
      }

      let resizeTimer = null;
      function handleResize() {
        if (resizeTimer) cancelAnimationFrame(resizeTimer);
        resizeTimer = requestAnimationFrame(function () {
          if (instance && typeof instance.resize === 'function') {
            const rect = canvas.getBoundingClientRect();
            instance.resize(rect.width, rect.height);
          }
        });
      }

      window.addEventListener('resize', handleResize, { passive: true });

      mountedInstances.set(canvas, {
        cartridgeId: cartridgeId,
        instance: instance,
        unmountHandler: function () {
          window.removeEventListener('resize', handleResize);
          if (resizeTimer) cancelAnimationFrame(resizeTimer);
          if (instance && typeof instance.destroy === 'function') {
            try { instance.destroy(); } catch (err) {}
          }
        }
      });

      if (typeof instance.start === 'function') {
        instance.start();
      }

      window.dispatchEvent(new CustomEvent('cartridgeMounted', {
        detail: { canvas: canvas, cartridgeId: cartridgeId, cartridge: cartridge, instance: instance }
      }));

      return instance;
    },

    unmountCartridge: function (target) {
      const canvas = resolveCanvas(target);
      if (!canvas) return;

      const record = mountedInstances.get(canvas);
      if (record) {
        if (typeof record.unmountHandler === 'function') {
          record.unmountHandler();
        }
        mountedInstances.delete(canvas);
        window.dispatchEvent(new CustomEvent('cartridgeUnmounted', {
          detail: { canvas: canvas, cartridgeId: record.cartridgeId }
        }));
      }
    },

    getActiveInstance: function (target) {
      const canvas = resolveCanvas(target);
      if (!canvas) return null;
      const record = mountedInstances.get(canvas);
      return record ? record.instance : null;
    },

    getActiveCartridgeId: function (target) {
      const canvas = resolveCanvas(target);
      if (!canvas) return null;
      const record = mountedInstances.get(canvas);
      return record ? record.cartridgeId : null;
    },

    cycleNextCartridge: function (target, options) {
      const canvas = resolveCanvas(target);
      if (!canvas) return null;

      const list = this.listCartridges();
      if (list.length === 0) return null;

      const currentId = this.getActiveCartridgeId(canvas);
      let nextIdx = 0;
      if (currentId) {
        const currIdx = list.findIndex(function (c) { return c.id === currentId; });
        if (currIdx !== -1) {
          nextIdx = (currIdx + 1) % list.length;
        }
      }

      const nextCartridge = list[nextIdx];
      this.mountCartridge(canvas, nextCartridge.id, options);
      return nextCartridge.id;
    },

    /**
     * Mounts a cartridge onto #wasm-canvas if none is mounted yet.
     */
    ensurePortalMounted: function (preferredCartridgeId) {
      const canvas = document.getElementById('wasm-canvas');
      if (!canvas) return null;
      if (GameEngine.getActiveCartridgeId(canvas)) {
        return GameEngine.getActiveInstance(canvas);
      }

      let initialCartridge = null;
      try {
        const params = new URLSearchParams(window.location.search);
        const qGame = params.get('game');
        if (qGame && GameEngine.getCartridge(qGame)) {
          initialCartridge = qGame;
        }
      } catch (e) {}

      if (!initialCartridge && preferredCartridgeId && GameEngine.getCartridge(preferredCartridgeId)) {
        initialCartridge = preferredCartridgeId;
      }

      if (!initialCartridge) {
        const list = GameEngine.listCartridges();
        if (list.length > 0) {
          const randomIndex = Math.floor(Math.random() * list.length);
          initialCartridge = list[randomIndex].id;
        }
      }

      if (initialCartridge) {
        return GameEngine.mountCartridge(canvas, initialCartridge);
      }
      return null;
    },

    /**
     * Initializes a scoped game-player host inside rootEl (or document).
     */
    mountHost: function (rootEl, ctx) {
      const scope = rootEl || document;
      const canvas = scope.querySelector('#wasm-canvas') || document.getElementById('wasm-canvas');
      if (!canvas) return null;

      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const listenerOpts = controller ? { signal: controller.signal } : undefined;
      const mode = (ctx && ctx.mode) || (document.body && document.body.classList.contains('desktop-os-page') ? 'desktop' : 'portal');

      const titleEl = scope.querySelector('#cartridge-active-title');
      const iconEl = scope.querySelector('#cartridge-active-icon');
      const swapBtn = scope.querySelector('#btn-swap-cartridge');
      const modeEl = scope.querySelector('#canvas-mode');
      const starfieldControls = scope.querySelector('#arcade-controls-starfield');
      const instructionsEl = scope.querySelector('#canvas-instructions');

      function updateHostChrome(cartridgeId) {
        const cartridge = GameEngine.getCartridge(cartridgeId);
        if (!cartridge) return;

        if (titleEl) titleEl.textContent = cartridge.title;
        if (iconEl) iconEl.textContent = cartridge.icon;
        if (modeEl) modeEl.textContent = 'MODE: ' + cartridge.title.toUpperCase();

        if (starfieldControls) {
          starfieldControls.style.display = cartridgeId === 'starfield-screensaver' ? 'flex' : 'none';
        }

        if (instructionsEl) {
          if (cartridgeId === 'desert-golfing') {
            instructionsEl.textContent = 'Pull back to set angle and power \u2022 Release to shoot \u2022 Endless sand dunes';
          } else {
            instructionsEl.textContent = 'Move cursor / touch to steer warp \u2022 Click to burst stars';
          }
        }

        safeSetStorage(STORAGE_KEY, cartridgeId);
      }

      window.addEventListener('cartridgeMounted', function (e) {
        if (e.detail && e.detail.canvas === canvas) {
          updateHostChrome(e.detail.cartridgeId);
        }
      }, listenerOpts);

      if (swapBtn) {
        swapBtn.addEventListener('click', function () {
          const newId = GameEngine.cycleNextCartridge(canvas);
          if (newId) {
            updateHostChrome(newId);
          }
        }, listenerOpts);
      }

      function pauseHost() {
        const inst = GameEngine.getActiveInstance(canvas);
        if (inst && typeof inst.pause === 'function') {
          inst.pause();
        }
        if (typeof window.stopScreensaver === 'function') {
          window.stopScreensaver();
        }
      }

      function resumeHost() {
        const activeId = GameEngine.getActiveCartridgeId(canvas);
        if (activeId) {
          const inst = GameEngine.getActiveInstance(canvas);
          if (inst && typeof inst.start === 'function') {
            inst.start();
            return;
          }
        }
        const preferred = mode === 'desktop' ? 'starfield-screensaver' : undefined;
        if (GameEngine.ensurePortalMounted(preferred)) {
          return;
        }
        if (typeof window.startScreensaver === 'function') {
          window.startScreensaver();
        }
      }

      if (mode !== 'desktop') {
        const tryAutoMount = function () {
          GameEngine.ensurePortalMounted();
        };
        tryAutoMount();
        window.addEventListener('cartridgeRegistered', tryAutoMount, listenerOpts);
      }

      return {
        canvas: canvas,
        pause: pauseHost,
        resume: resumeHost,
        unmount: function () {
          pauseHost();
          GameEngine.unmountCartridge(canvas);
          if (controller) {
            controller.abort();
          }
          portalHostInitialized = false;
        }
      };
    },

    initPortalHost: function () {
      if (portalHostInitialized) return;
      const rootEl = document.getElementById('interactive-element');
      if (window.SiteComponents && rootEl && rootEl.hasAttribute('data-component')) {
        portalHostInitialized = true;
        window.SiteComponents.mount(rootEl);
        return;
      }
      const canvas = document.getElementById('wasm-canvas');
      if (!canvas) return;
      portalHostInitialized = true;
      this.mountHost(rootEl || document);
    }
  };

  window.GameEngine = GameEngine;

  if (window.SiteComponents) {
    window.SiteComponents.register('game-player', function (rootEl, ctx) {
      portalHostInitialized = true;
      return GameEngine.mountHost(rootEl, ctx);
    });
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      GameEngine.initPortalHost();
    });
  } else {
    GameEngine.initPortalHost();
  }
})();
