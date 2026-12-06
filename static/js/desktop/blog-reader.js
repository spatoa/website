/**
 * @module DesktopBlogReader
 * @description In-window blog post reader application (Blog_Reader.exe) for Desktop OS.
 *
 * @exports
 * - window.DesktopBlogReader
 * - window.openDesktopArticle
 */

(function () {
  'use strict';

  function initBlogReader(signal, DesktopOS) {
    const select = document.getElementById('reader-post-select');
    const opts = signal ? { signal: signal } : undefined;

    function switchArticle(slug) {
      if (!slug) return;
      const articles = document.querySelectorAll('.reader-article');
      let found = false;
      articles.forEach(function (art) {
        const match = art.getAttribute('data-slug') === slug;
        art.classList.toggle('active', match);
        if (match) found = true;
      });

      if (select && found) {
        select.value = slug;
      }

      const status = document.getElementById('reader-status-info');
      if (status) {
        status.textContent = 'ARTICLE: ' + String(slug).toUpperCase();
      }

      DesktopOS.openApp('blog-reader-window');
    }

    if (select) {
      select.addEventListener('change', function () {
        switchArticle(this.value);
      }, opts);
    }

    document.addEventListener('click', function (e) {
      if (!DesktopOS.isActive) return;
      const targetEl = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (!targetEl) return;

      const archiveLink = targetEl.closest('.view-all-box a, .retro-btn-link');
      if (archiveLink && archiveLink.getAttribute('target') !== '_blank') {
        e.preventDefault();
        DesktopOS.openApp('file-explorer-window');
        return;
      }

      const anyLink = targetEl.closest('a');
      if (anyLink && anyLink.getAttribute('target') !== '_blank') {
        const href = anyLink.getAttribute('href') || '';
        if (href.endsWith('/blog/') || href.endsWith('/blog') || href === 'blog/' || href === 'blog') {
          e.preventDefault();
          DesktopOS.openApp('file-explorer-window');
          return;
        }

        const match = href.match(/\/blog\/([a-zA-Z0-9_-]+)\/?$/);
        if (match && match[1] && match[1] !== 'index' && match[1] !== 'blog') {
          e.preventDefault();
          switchArticle(match[1]);
        }
      }
    }, opts);

    window.openDesktopArticle = switchArticle;
  }

  window.DesktopBlogReader = {
    init: initBlogReader
  };
})();
