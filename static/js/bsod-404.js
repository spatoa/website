/**
 * @module Bsod404
 * @description Interactive reboot navigation for the retro Windows BSOD 404 recovery screen.
 * Externalized from templates/404.html for strict CSP compliance.
 */

(function () {
  'use strict';

  var IGNORED_KEYS = new Set([
    'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock',
    'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'PageUp', 'PageDown', 'Home', 'End', 'ContextMenu', 'PrintScreen', 'Pause'
  ]);

  function init() {
    var body = document.body;
    var homeUrl = (body && body.getAttribute('data-home-url')) || '/';
    var redirected = false;

    function rebootToHome() {
      if (redirected) return;
      redirected = true;
      window.location.href = homeUrl;
    }

    // Any non-modifier, non-navigation key press reboots to home
    window.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (IGNORED_KEYS.has(e.key) || /^F([1-9]|1[0-2])$/.test(e.key)) return;
      // Allow Enter/Space on focused recovery links to activate normally
      if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest && e.target.closest('a, button')) {
        return;
      }
      rebootToHome();
    });

    // Clicking anywhere outside recovery action links reboots to home
    document.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('a, button')) {
        return;
      }
      rebootToHome();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
