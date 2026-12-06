/**
 * @module DesktopSettingsApp
 * @description Display Properties & System Settings window (Settings.exe) for Desktop OS.
 *
 * @dependencies
 * - window.SiteStorage (static/js/storage-utils.js)
 *
 * @exports
 * - window.DesktopSettingsApp
 */

(function () {
  'use strict';

  const WALLPAPER_KEY = 'lachlan_custom_wallpaper';
  const WALLPAPER_FIT_KEY = 'lachlan_custom_wallpaper_fit';
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  const ALLOWED_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/bmp',
    'image/avif'
  ]);

  function initSettingsApp(signal, DesktopOS, storageApi) {
    const storage = window.SiteStorage;
    const opts = signal ? { signal: signal } : undefined;

    function getItem(k) {
      return storage ? storage.getItem(k) : null;
    }
    function setItem(k, v) {
      return storage ? storage.setItem(k, v) : false;
    }
    function removeItem(k) {
      return storage ? storage.removeItem(k) : false;
    }

    const themeSelect = document.getElementById('settings-theme-select');
    const resSpan = document.getElementById('settings-screen-res');
    const resetPosBtn = document.getElementById('settings-reset-pos-btn');
    const clearStickersBtn = document.getElementById('settings-clear-stickers-btn');

    if (themeSelect) {
      themeSelect.addEventListener('change', function () {
        if (typeof window.switchSiteTheme === 'function') {
          window.switchSiteTheme(themeSelect.value);
        }
      }, opts);
    }

    if (resSpan) {
      resSpan.textContent = `${window.innerWidth}x${window.innerHeight}`;
    }

    function syncTheme() {
      const current = document.documentElement.getAttribute('data-theme') || (window.SITE_CONFIG && window.SITE_CONFIG.defaultTheme) || 'paper';
      if (themeSelect && themeSelect.value !== current) {
        themeSelect.value = current;
      }
    }
    syncTheme();
    window.addEventListener('site:themechange', syncTheme, opts);

    if (resetPosBtn) {
      resetPosBtn.addEventListener('click', function () {
        if (storageApi && typeof storageApi.resetWindowPositions === 'function') {
          storageApi.resetWindowPositions();
        }
        alert('Window positions successfully reset to system defaults!');
      }, opts);
    }

    if (clearStickersBtn) {
      clearStickersBtn.addEventListener('click', function () {
        if (confirm('Clear all stickers from your desktop wallpaper?')) {
          if (typeof window.clearDesktopStickers === 'function') {
            window.clearDesktopStickers();
          }
        }
      }, opts);
    }

    const motionToggle = document.getElementById('settings-sticker-motion-toggle');
    if (motionToggle) {
      const isMotionDisabled = getItem('lachlan_sticker_motion') === 'disabled';
      motionToggle.checked = !isMotionDisabled;
      motionToggle.addEventListener('change', function () {
        const newState = motionToggle.checked ? 'enabled' : 'disabled';
        setItem('lachlan_sticker_motion', newState);
        document.documentElement.classList.toggle('stickers-motion-disabled', !motionToggle.checked);
        if (typeof window.applyStickerMotionPreference === 'function') {
          window.applyStickerMotionPreference();
        }
      }, opts);
    }

    // Tabs switching in Settings.exe
    const tabButtons = Array.from(document.querySelectorAll('.settings-tab-btn'));
    function activateTab(btn) {
      const targetId = btn.getAttribute('data-tab');
      tabButtons.forEach(function (b) {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.settings-tab-pane').forEach(function (p) {
        p.classList.remove('active');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      const targetPane = document.getElementById(targetId);
      if (targetPane) {
        targetPane.classList.add('active');
      }
    }

    tabButtons.forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        activateTab(btn);
      }, opts);
      btn.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = tabButtons[(idx + 1) % tabButtons.length];
          if (next) {
            next.focus();
            activateTab(next);
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = tabButtons[(idx - 1 + tabButtons.length) % tabButtons.length];
          if (prev) {
            prev.focus();
            activateTab(prev);
          }
        }
      }, opts);
    });

    // Custom Wallpaper Management
    const wallFileInput = document.getElementById('settings-wallpaper-file');
    const wallUrlBtn = document.getElementById('settings-wallpaper-url-btn');
    const wallUrlRow = document.getElementById('settings-wallpaper-url-row');
    const wallUrlInput = document.getElementById('settings-wallpaper-url-input');
    const wallUrlApply = document.getElementById('settings-wallpaper-url-apply');
    const wallResetBtn = document.getElementById('settings-wallpaper-reset-btn');
    const wallFitSelect = document.getElementById('settings-wallpaper-fit');
    const previewScreen = document.getElementById('wallpaper-preview-screen');
    const previewLabel = document.getElementById('wallpaper-preview-label');

    function sanitizeWallpaperUrl(rawUrl) {
      return storage ? storage.sanitizeWallpaperUrl(rawUrl) : null;
    }

    function applyCustomWallpaper() {
      const rawWall = getItem(WALLPAPER_KEY);
      const customWall = sanitizeWallpaperUrl(rawWall);
      const fitMode = getItem(WALLPAPER_FIT_KEY) || 'cover';
      const body = document.body;
      if (!body) return;

      if (wallFitSelect && wallFitSelect.value !== fitMode) {
        wallFitSelect.value = fitMode;
      }

      if (customWall) {
        body.classList.add('has-custom-wallpaper');
        document.documentElement.classList.add('has-custom-wallpaper');
        const imgValue = 'url("' + customWall + '")';
        const sizeVal = (fitMode === 'tile' || fitMode === 'center') ? 'auto' : (fitMode === 'contain' ? 'contain' : 'cover');
        const repeatVal = fitMode === 'tile' ? 'repeat' : 'no-repeat';

        document.documentElement.style.setProperty('--custom-wallpaper-image', imgValue);
        document.documentElement.style.setProperty('--custom-wallpaper-size', sizeVal);
        document.documentElement.style.setProperty('--custom-wallpaper-repeat', repeatVal);

        if (previewScreen) {
          previewScreen.style.backgroundImage = imgValue;
          previewScreen.style.backgroundSize = fitMode === 'tile' ? 'auto' : 'cover';
        }
        if (previewLabel) {
          previewLabel.textContent = 'Custom Wallpaper Active (' + fitMode + ') - Saved in client storage';
        }
      } else {
        body.classList.remove('has-custom-wallpaper');
        document.documentElement.classList.remove('has-custom-wallpaper');
        document.documentElement.style.removeProperty('--custom-wallpaper-image');
        document.documentElement.style.removeProperty('--custom-wallpaper-size');
        document.documentElement.style.removeProperty('--custom-wallpaper-repeat');
        if (previewScreen) {
          previewScreen.style.backgroundImage = '';
          previewScreen.style.backgroundSize = '';
        }
        if (previewLabel) {
          previewLabel.textContent = 'Theme Default Pattern (Saved locally in client storage)';
        }
      }
    }

    if (wallUrlBtn && wallUrlRow) {
      wallUrlBtn.addEventListener('click', function () {
        const isHidden = wallUrlRow.hidden || wallUrlRow.style.display === 'none';
        wallUrlRow.hidden = !isHidden;
        wallUrlRow.style.display = isHidden ? 'flex' : 'none';
        if (isHidden && wallUrlInput) {
          wallUrlInput.focus();
        }
      }, opts);
    }

    if (wallUrlApply && wallUrlInput) {
      wallUrlApply.addEventListener('click', function () {
        const rawUrl = wallUrlInput.value.trim();
        const validUrl = sanitizeWallpaperUrl(rawUrl);
        if (!validUrl) {
          alert('Invalid Image URL! Please provide a valid HTTPS image URL (e.g. https://example.com/wallpaper.jpg) or upload a local file.');
          return;
        }
        if (setItem(WALLPAPER_KEY, validUrl)) {
          applyCustomWallpaper();
          if (wallUrlRow) {
            wallUrlRow.hidden = true;
            wallUrlRow.style.display = 'none';
          }
        } else {
          alert('Could not save wallpaper URL due to browser storage restrictions.');
        }
      }, opts);
    }

    if (wallFileInput) {
      wallFileInput.addEventListener('change', function (e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
          alert('Unsupported file type! Please select a PNG, JPEG, WebP, GIF, BMP, or AVIF image.');
          wallFileInput.value = '';
          return;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          alert('Image file is too large (max 10MB). Please select a smaller image.');
          wallFileInput.value = '';
          return;
        }

        const reader = new FileReader();
        reader.onerror = function () {
          alert('Failed to read selected image file.');
        };
        reader.onload = function (evt) {
          const rawData = evt.target.result;
          const img = new Image();
          img.onerror = function () {
            alert('Invalid or corrupted image file.');
          };
          img.onload = function () {
            const MAX_WIDTH = 1920;
            const MAX_HEIGHT = 1080;
            let width = img.width;
            let height = img.height;

            if (width > MAX_WIDTH || height > MAX_HEIGHT) {
              const ratio = Math.min(MAX_WIDTH / width, MAX_HEIGHT / height);
              width = Math.round(width * ratio);
              height = Math.round(height * ratio);
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(img, 0, 0, width, height);

            const compressedData = canvas.toDataURL('image/jpeg', 0.85);
            if (setItem(WALLPAPER_KEY, compressedData)) {
              applyCustomWallpaper();
            } else {
              alert('Image file is too large for browser storage quota! Please try a smaller image.');
            }
          };
          img.src = rawData;
        };
        reader.readAsDataURL(file);
      }, opts);
    }

    if (wallFitSelect) {
      wallFitSelect.addEventListener('change', function () {
        setItem(WALLPAPER_FIT_KEY, wallFitSelect.value);
        applyCustomWallpaper();
      }, opts);
    }

    if (wallResetBtn) {
      wallResetBtn.addEventListener('click', function () {
        removeItem(WALLPAPER_KEY);
        removeItem(WALLPAPER_FIT_KEY);
        applyCustomWallpaper();
      }, opts);
    }

    applyCustomWallpaper();
  }

  window.DesktopSettingsApp = {
    init: initSettingsApp
  };
})();
