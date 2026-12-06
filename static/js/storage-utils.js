/**
 * @module SiteStorage
 * @description Shared safe storage, JSON config reader, and same-site URL utilities for Lachlan's World.
 *
 * @exports
 * - window.SiteStorage
 */

(function () {
  'use strict';

  const SITE_HOSTS = new Set(['www.lachlans.world', 'lachlans.world']);

  function getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function setItem(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function removeItem(key) {
    try {
      localStorage.removeItem(key);
      return true;
    } catch (e) {
      return false;
    }
  }

  function getSession(key) {
    try {
      return sessionStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function setSession(key, value) {
    try {
      sessionStorage.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function removeSession(key) {
    try {
      sessionStorage.removeItem(key);
      return true;
    } catch (e) {
      return false;
    }
  }

  function isSameSiteHost(hostname) {
    if (!hostname || typeof hostname !== 'string') return false;
    const lower = hostname.toLowerCase();
    return lower === window.location.hostname.toLowerCase() || SITE_HOSTS.has(lower);
  }

  /**
   * Converts same-origin or canonical lachlans.world URLs into relative paths.
   * Enforces an explicit http:/https: protocol allowlist.
   * @param {string} rawUrl
   * @returns {string|null}
   */
  function toRelativeSitePath(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      if (parsed.origin === window.location.origin || isSameSiteHost(parsed.hostname)) {
        return parsed.pathname + parsed.search + parsed.hash;
      }
      return parsed.href;
    } catch (e) {
      return null;
    }
  }

  /**
   * Safely parses a <script type="application/json"> configuration block.
   * @param {string} elementId
   * @returns {Object|null}
   */
  function readJsonConfig(elementId) {
    try {
      const el = document.getElementById(elementId);
      if (!el || !el.textContent) return null;
      const parsed = JSON.parse(el.textContent);
      return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Validates a custom desktop wallpaper URL or base64 raster data URI.
   * Rejects mixed-content http:// on https:// pages and CSS-breaking characters.
   * @param {string} rawUrl
   * @returns {string|null}
   */
  function sanitizeWallpaperUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 5 * 1024 * 1024) return null;

    if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }

    if (/["'\\()\r\n\t\s]/.test(trimmed)) {
      return null;
    }

    try {
      const parsed = new URL(trimmed);
      const allowHttp = typeof window !== 'undefined' && window.location && window.location.protocol === 'http:';
      if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
        return null;
      }
      if (/["'\\()\r\n]/.test(parsed.href)) {
        return null;
      }
      return parsed.href;
    } catch (e) {
      return null;
    }
  }

  window.SiteStorage = {
    getItem: getItem,
    setItem: setItem,
    removeItem: removeItem,
    getSession: getSession,
    setSession: setSession,
    removeSession: removeSession,
    isSameSiteHost: isSameSiteHost,
    toRelativeSitePath: toRelativeSitePath,
    readJsonConfig: readJsonConfig,
    sanitizeWallpaperUrl: sanitizeWallpaperUrl
  };
})();
