/**
 * @module ComponentHost
 * @description Lightweight vanilla JS component lifecycle host for Lachlan's World.
 * Decouples shared interactive widgets (gimmicks, game-player, music-player, etc.)
 * from their host shell (Web Portal panel vs Desktop OS window).
 *
 * @exports
 * - window.SiteComponents
 */

(function () {
  'use strict';

  const factories = new Map();
  const instancesByElement = new WeakMap();
  const instancesById = new Map();
  let domReady = document.readyState !== 'loading';

  function resolveElement(rootOrId) {
    if (!rootOrId) return null;
    if (typeof rootOrId === 'string') {
      const cleanId = rootOrId.startsWith('#') ? rootOrId.slice(1) : rootOrId;
      return document.getElementById(cleanId) || document.querySelector(rootOrId);
    }
    return rootOrId instanceof Element ? rootOrId : null;
  }

  function detectMode(rootEl, options) {
    if (options && options.mode) return options.mode;
    const attrMode = rootEl.getAttribute('data-component-mode');
    if (attrMode) return attrMode;
    if (document.body && document.body.classList.contains('desktop-os-page')) {
      return 'desktop';
    }
    return 'portal';
  }

  function invokeLifecycle(record, methodName) {
    if (!record || !record.instance) return false;
    const fn = record.instance[methodName];
    if (typeof fn !== 'function') return false;
    try {
      fn.call(record.instance);
      return true;
    } catch (err) {
      console.error(`[SiteComponents] Error in ${record.name}.${methodName}():`, err);
      return false;
    }
  }

  const SiteComponents = {
    /**
     * Registers a component factory function.
     * Factory signature: (rootEl, ctx) => { pause?, resume?, unmount?, ... }
     */
    register: function (name, factory) {
      if (!name || typeof factory !== 'function') {
        console.warn('[SiteComponents] Invalid registration:', name);
        return;
      }
      factories.set(String(name), factory);
      if (domReady) {
        this.mountAll(document, String(name));
      }
    },

    isRegistered: function (name) {
      return factories.has(String(name));
    },

    /**
     * Mounts a registered component onto rootEl (or returns existing instance if already mounted).
     */
    mount: function (rootOrId, options) {
      const rootEl = resolveElement(rootOrId);
      if (!rootEl) return null;

      const existing = instancesByElement.get(rootEl);
      if (existing) {
        return existing.instance;
      }

      const name = (options && options.name) || rootEl.getAttribute('data-component');
      if (!name) return null;

      const factory = factories.get(name);
      if (!factory) return null;

      const ctx = {
        name: name,
        mode: detectMode(rootEl, options),
        root: rootEl,
        options: options || {}
      };

      let instance = null;
      try {
        instance = factory(rootEl, ctx) || {};
      } catch (err) {
        console.error(`[SiteComponents] Failed to mount "${name}":`, err);
        return null;
      }

      const record = { name: name, root: rootEl, ctx: ctx, instance: instance };
      instancesByElement.set(rootEl, record);
      if (rootEl.id) {
        instancesById.set(rootEl.id, record);
      }
      rootEl.setAttribute('data-component-mounted', 'true');
      return instance;
    },

    /**
     * Discovers and mounts all [data-component] elements inside container.
     */
    mountAll: function (container, filterName) {
      const scope = container || document;
      const nodes = scope.querySelectorAll('[data-component]');
      nodes.forEach(function (el) {
        const compName = el.getAttribute('data-component');
        if (filterName && compName !== filterName) return;
        if (!instancesByElement.has(el) && factories.has(compName)) {
          SiteComponents.mount(el);
        }
      });
    },

    getInstance: function (rootOrId) {
      const el = resolveElement(rootOrId);
      if (el && instancesByElement.has(el)) {
        return instancesByElement.get(el).instance;
      }
      if (typeof rootOrId === 'string') {
        const cleanId = rootOrId.startsWith('#') ? rootOrId.slice(1) : rootOrId;
        const rec = instancesById.get(cleanId);
        return rec ? rec.instance : null;
      }
      return null;
    },

    pause: function (rootOrId) {
      const el = resolveElement(rootOrId);
      const record = el ? instancesByElement.get(el) : null;
      return invokeLifecycle(record, 'pause');
    },

    resume: function (rootOrId) {
      const el = resolveElement(rootOrId);
      if (!el) return false;
      if (!instancesByElement.has(el) && el.hasAttribute('data-component')) {
        this.mount(el);
      }
      const record = instancesByElement.get(el);
      return invokeLifecycle(record, 'resume');
    },

    unmount: function (rootOrId) {
      const el = resolveElement(rootOrId);
      if (!el) return false;
      const record = instancesByElement.get(el);
      if (!record) return false;
      invokeLifecycle(record, 'unmount');
      instancesByElement.delete(el);
      if (el.id) {
        instancesById.delete(el.id);
      }
      el.removeAttribute('data-component-mounted');
      return true;
    }
  };

  window.SiteComponents = SiteComponents;

  function onDomReady() {
    domReady = true;
    SiteComponents.mountAll(document);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady);
  } else {
    onDomReady();
  }
})();
