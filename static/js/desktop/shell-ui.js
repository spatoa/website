/**
 * @module DesktopShellUI
 * @description System tray clock, keyboard activation helper, Show Desktop toggle,
 * and Start Menu management for Lachlan's World Desktop OS.
 *
 * @exports
 * - window.DesktopShellUI
 */

(function () {
  'use strict';

  function updateClock() {
    const clock = document.getElementById('taskbar-clock');
    if (!clock) return;
    const now = new Date();
    let hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    clock.textContent = hours + ':' + minutes + ' ' + ampm;
  }

  function bindKeyboardActivation(el, handler, signal) {
    if (!el) return;
    const opts = signal ? { signal: signal } : undefined;
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler(e);
      }
    }, opts);
  }

  function toggleShowDesktop(DesktopOS) {
    if (!DesktopOS || !DesktopOS.isActive) return;
    const openWindows = Array.from(document.querySelectorAll('.desktop-windows-layer .panel'))
      .filter(function (p) {
        return !p.classList.contains('window-closed');
      });

    if (openWindows.length === 0) return;

    const hasVisible = openWindows.some(function (p) {
      return !p.classList.contains('window-minimized');
    });

    if (hasVisible) {
      openWindows.forEach(function (p) {
        p.classList.add('window-minimized');
        p.classList.remove('window-focused');
        const btn = document.getElementById('task-btn-' + p.id);
        if (btn) {
          btn.classList.remove('active');
          btn.setAttribute('aria-selected', 'false');
        }
      });
    } else {
      openWindows.forEach(function (p) {
        p.classList.remove('window-minimized');
        const btn = document.getElementById('task-btn-' + p.id);
        if (btn) {
          btn.classList.add('active');
          btn.setAttribute('aria-selected', 'true');
        }
      });
      openWindows.sort(function (a, b) {
        return (parseInt(b.style.zIndex || 0, 10) - parseInt(a.style.zIndex || 0, 10));
      });
      DesktopOS.focusApp(openWindows[0].id);
    }
  }

  function initShowDesktopBtn(signal, DesktopOS) {
    const showDesktopBtn = document.getElementById('show-desktop-btn');
    if (showDesktopBtn) {
      showDesktopBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleShowDesktop(DesktopOS);
      }, signal ? { signal: signal } : undefined);
    }
  }

  function initStartMenu(signal, DesktopOS) {
    const startBtn = document.getElementById('start-menu-btn');
    const startMenu = document.getElementById('desktop-start-menu');
    const blogFolder = document.getElementById('start-blog-folder');
    const opts = signal ? { signal: signal } : undefined;

    if (!startBtn || !startMenu) return;

    function openStartMenu() {
      startMenu.removeAttribute('hidden');
      startBtn.setAttribute('aria-expanded', 'true');
      startBtn.classList.add('active');
    }

    function closeStartMenu() {
      startMenu.setAttribute('hidden', '');
      startBtn.setAttribute('aria-expanded', 'false');
      startBtn.classList.remove('active');
      const submenu = startMenu.querySelector('.start-menu-has-submenu');
      if (submenu) submenu.classList.remove('open');
      if (blogFolder) blogFolder.setAttribute('aria-expanded', 'false');
    }

    function toggleStartMenu() {
      if (startMenu.hasAttribute('hidden')) {
        openStartMenu();
      } else {
        closeStartMenu();
      }
    }

    startBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleStartMenu();
    }, opts);

    document.addEventListener('click', function (e) {
      if (!startMenu.contains(e.target) && e.target !== startBtn && !startBtn.contains(e.target)) {
        closeStartMenu();
      }
    }, opts);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !startMenu.hasAttribute('hidden')) {
        closeStartMenu();
        startBtn.focus();
      }
    }, opts);

    if (blogFolder) {
      function toggleSubmenu(e) {
        if (e) e.stopPropagation();
        const parent = blogFolder.closest('.start-menu-has-submenu');
        if (parent) {
          const isOpen = parent.classList.toggle('open');
          blogFolder.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        }
      }
      blogFolder.addEventListener('click', toggleSubmenu, opts);
      bindKeyboardActivation(blogFolder, toggleSubmenu, signal);
    }

    startMenu.addEventListener('click', function (e) {
      const item = e.target && typeof e.target.closest === 'function' ? e.target.closest('.start-menu-item') : null;
      if (!item || item === blogFolder) return;

      const action = item.getAttribute('data-action');
      if (action === 'open-window') {
        const targetId = item.getAttribute('data-target');
        if (targetId) {
          DesktopOS.openApp(targetId);
        }
        closeStartMenu();
      } else if (action === 'open-stickers') {
        DesktopOS.openApp('sticker-album-window');
        closeStartMenu();
      } else if (item.tagName === 'A') {
        closeStartMenu();
      }
    }, opts);
  }

  window.DesktopShellUI = {
    updateClock: updateClock,
    bindKeyboardActivation: bindKeyboardActivation,
    toggleShowDesktop: toggleShowDesktop,
    initShowDesktopBtn: initShowDesktopBtn,
    initStartMenu: initStartMenu
  };
})();
