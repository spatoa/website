/**
 * @module GolfStandalone
 * @description Standalone fullscreen PWA bootstrap for Desert Golfing (/golf/).
 * Externalized from templates/golf.html for strict CSP compliance.
 */

(function () {
  'use strict';

  var MAX_INIT_RETRIES = 100;
  var initAttempts = 0;

  function initStandaloneGolf() {
    var canvas = document.getElementById('desert-golfing-canvas');
    if (!canvas || !window.DesertGolfing) {
      if (++initAttempts <= MAX_INIT_RETRIES) {
        setTimeout(initStandaloneGolf, 30);
      } else {
        console.error('[GolfStandalone] Timed out waiting for DesertGolfing engine.');
      }
      return;
    }

    // 1. Register Dedicated Scoped Service Worker
    if (window.PWARuntime) {
      window.PWARuntime.registerServiceWorker('/golf-sw.js', '/golf/');
      window.PWARuntime.attachGestureOrientationLock();
    }

    // 2. Initialize Game Engine Instance in Standalone Mode
    var game = window.DesertGolfing.createInstance(canvas, {
      isStandalone: true,
      resolutionIndependent: true
    });

    if (!game) return;

    // 3. Bind Dynamic Viewport Resize (Letterboxed 16:9 Canvas)
    function handleCanvasResize() {
      var rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        game.resize(rect.width, rect.height);
      }
    }

    if (window.PWARuntime) {
      window.PWARuntime.bindViewport(canvas, function (w, h) {
        game.resize(w, h);
      });
    } else {
      window.addEventListener('resize', handleCanvasResize);
      handleCanvasResize();
    }

    // 4. Orientation State Monitor & Blocker Tap Lock
    var blocker = document.getElementById('golf-orientation-blocker');
    if (blocker && window.PWARuntime) {
      blocker.addEventListener('click', function () {
        window.PWARuntime.lockLandscape();
      });
      blocker.addEventListener('touchstart', function () {
        window.PWARuntime.lockLandscape();
      }, { passive: true });
    }

    function checkOrientationState() {
      var isPortraitMobile = window.matchMedia(
        '(orientation: portrait) and (pointer: coarse), (orientation: portrait) and (max-width: 768px)'
      ).matches;
      if (isPortraitMobile) {
        game.pause();
      } else {
        game.start();
        handleCanvasResize();
      }
    }

    window.addEventListener('resize', checkOrientationState);
    window.addEventListener('orientationchange', function () {
      setTimeout(checkOrientationState, 100);
      setTimeout(handleCanvasResize, 250);
    });

    // Sole authority for initial start vs portrait pause
    checkOrientationState();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStandaloneGolf);
  } else {
    initStandaloneGolf();
  }
})();
