/**
 * @module HeadInit
 * @description Synchronous pre-render bootstrap loaded in <head> to prevent FOUC
 * for theme selection, sticker motion preference, and Desktop OS custom wallpaper.
 * Externalized to enable strict Content-Security-Policy (script-src 'self').
 */

(function () {
  'use strict';

  var VALID_THEMES = ['paper', 'windows', 'midnight', 'cyber-y2k', 'candy-2000', 'scene-punk'];
  var root = document.documentElement;
  if (!root) return;

  var rawDefault = root.getAttribute('data-default-theme') || 'windows';
  var defaultTheme = VALID_THEMES.indexOf(rawDefault) !== -1 ? rawDefault : 'windows';
  var savedTheme = defaultTheme;
  var motionDisabled = false;

  try {
    var storedTheme = localStorage.getItem('lachlan_site_theme');
    if (storedTheme && VALID_THEMES.indexOf(storedTheme) !== -1) {
      savedTheme = storedTheme;
    }
    motionDisabled = localStorage.getItem('lachlan_sticker_motion') === 'disabled';
  } catch (e) {}

  root.setAttribute('data-theme', savedTheme);
  if (motionDisabled) {
    root.classList.add('stickers-motion-disabled');
  }

  // Desktop OS early wallpaper bootstrap (prevents blank background flash)
  if (root.hasAttribute('data-desktop-os')) {
    try {
      var rawWall = localStorage.getItem('lachlan_custom_wallpaper');
      if (rawWall && typeof rawWall === 'string') {
        var trimmed = rawWall.trim();
        var validWall = null;
        if (trimmed.length <= 5 * 1024 * 1024 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
          validWall = trimmed;
        } else if (!/["'\\()\r\n\t\s]/.test(trimmed)) {
          var parsed = new URL(trimmed);
          var allowHttp = window.location && window.location.protocol === 'http:';
          if ((parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:')) && !/["'\\()\r\n]/.test(parsed.href)) {
            validWall = parsed.href;
          }
        }

        if (validWall) {
          var fitMode = localStorage.getItem('lachlan_custom_wallpaper_fit') || 'cover';
          root.classList.add('has-custom-wallpaper');
          root.style.setProperty('--custom-wallpaper-image', 'url("' + validWall + '")');
          if (fitMode === 'tile') {
            root.style.setProperty('--custom-wallpaper-size', 'auto');
            root.style.setProperty('--custom-wallpaper-repeat', 'repeat');
          } else if (fitMode === 'contain') {
            root.style.setProperty('--custom-wallpaper-size', 'contain');
            root.style.setProperty('--custom-wallpaper-repeat', 'no-repeat');
          } else if (fitMode === 'center') {
            root.style.setProperty('--custom-wallpaper-size', 'auto');
            root.style.setProperty('--custom-wallpaper-repeat', 'no-repeat');
          } else {
            root.style.setProperty('--custom-wallpaper-size', 'cover');
            root.style.setProperty('--custom-wallpaper-repeat', 'no-repeat');
          }
        }
      }
    } catch (e) {}
  }
})();
