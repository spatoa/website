/**
 * @module VisitCounter
 * @description Retro mechanical odometer personal visit counter.
 * Tracks visits per user using localStorage with a sessionStorage guard to prevent reload spam,
 * rendering a classic 7-digit rolling counter with ordinal suffixes.
 *
 * @dependencies
 * - DOM: .counter-box, .counter-subtext
 * - window.SiteStorage (static/js/storage-utils.js)
 *
 * @exports
 * - window.VisitCounter
 *
 * @storageKeys
 * - lachlan_user_visits (localStorage: total visit count string)
 * - lachlan_session_visited (sessionStorage: boolean flag)
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'lachlan_user_visits';
  const SESSION_KEY = 'lachlan_session_visited';
  const storage = window.SiteStorage;

  function getOrdinalSuffix(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
  }

  function getVisitCount() {
    const raw = storage
      ? storage.getItem(STORAGE_KEY)
      : (function () { try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; } })();
    const stored = parseInt(raw, 10);
    return isNaN(stored) || stored < 1 ? 1 : stored;
  }

  function updateVisitCount() {
    let count = 1;
    let isSessionCounted = false;
    if (storage) {
      isSessionCounted = Boolean(storage.getSession(SESSION_KEY));
    } else {
      try { isSessionCounted = Boolean(sessionStorage.getItem(SESSION_KEY)); } catch (e) {}
    }

    if (!isSessionCounted) {
      const raw = storage ? storage.getItem(STORAGE_KEY) : (function () { try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; } })();
      const stored = parseInt(raw, 10);
      count = isNaN(stored) || stored < 1 ? 1 : stored + 1;
      if (storage) {
        storage.setItem(STORAGE_KEY, String(count));
        storage.setSession(SESSION_KEY, 'true');
      } else {
        try {
          localStorage.setItem(STORAGE_KEY, String(count));
          sessionStorage.setItem(SESSION_KEY, 'true');
        } catch (e) {}
      }
    } else {
      count = getVisitCount();
    }

    return count;
  }

  function render(count) {
    const safeCount = (typeof count === 'number' && !isNaN(count) && count >= 1) ? Math.floor(count) : 1;
    const formatted = String(safeCount).padStart(7, '0');

    document.querySelectorAll('.counter-box').forEach(function (box) {
      box.replaceChildren();
      box.setAttribute('aria-label', 'Visit count: ' + safeCount);
      for (let i = 0; i < formatted.length; i++) {
        const span = document.createElement('span');
        span.className = 'counter-digit';
        span.setAttribute('aria-hidden', 'true');
        span.textContent = formatted[i];
        box.appendChild(span);
      }
    });

    const suffix = getOrdinalSuffix(safeCount);
    const message = safeCount === 1
      ? 'Welcome! This is your 1st visit to this portal.'
      : `Welcome back! This is your ${safeCount}${suffix} visit to this portal.`;

    document.querySelectorAll('.counter-subtext').forEach(function (subtext) {
      subtext.textContent = message;
    });
  }

  function init() {
    const count = updateVisitCount();
    render(count);
  }

  window.VisitCounter = {
    getCount: function () {
      return getVisitCount();
    },
    resetCount: function () {
      if (storage) {
        storage.removeItem(STORAGE_KEY);
        storage.removeSession(SESSION_KEY);
      } else {
        try {
          localStorage.removeItem(STORAGE_KEY);
          sessionStorage.removeItem(SESSION_KEY);
        } catch (e) {}
      }
      init();
    },
    refresh: function () {
      render(getVisitCount());
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
