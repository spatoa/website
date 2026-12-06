/**
 * @module Search
 * @description Client-side search powered by Zola's native ElasticLunr index.
 * Lazily loads elasticlunr.min.js and search index JSON on first focus, rendering an accessible
 * retro search results dropdown.
 *
 * @dependencies
 * - DOM: #site-search-input, #search-results-dropdown, #search-status-bar, #search-results-list, #search-config-data
 * - window.SiteStorage (static/js/storage-utils.js)
 *
 * @exports
 * - window.searchIndex
 * - window.elasticlunr
 *
 * @storageKeys
 * - None
 */

(function () {
  'use strict';

  const searchInput = document.getElementById('site-search-input');
  const searchClearBtn = document.getElementById('site-search-clear');
  const searchDropdown = document.getElementById('search-results-dropdown');
  const searchCloseBtn = document.getElementById('search-close-btn');
  const searchStatusBar = document.getElementById('search-status-bar');
  const searchResultsList = document.getElementById('search-results-list');

  if (!searchInput || !searchDropdown || !searchResultsList) return;

  const storage = window.SiteStorage;

  // Immediately ensure dropdown starts completely hidden
  searchDropdown.hidden = true;
  if (searchClearBtn) {
    searchClearBtn.hidden = true;
  }

  const config = (storage && storage.readJsonConfig('search-config-data')) || window.SEARCH_CONFIG || {};
  const elasticlunrUrl = config.elasticlunrUrl || '/elasticlunr.min.js';
  const searchIndexUrl = config.searchIndexUrl || '/search_index.en.js';
  const loadingText = config.loadingText || 'Searching index...';
  const noResultsText = config.noResultsText || 'No matching records found.';
  const matchesSuffix = config.matchesSuffix || 'match(es) found';

  let searchIndexInstance = null;
  let loadIndexPromise = null;
  let debounceTimer = null;
  let activeIndex = -1;
  let isExplicitlyClosed = false;

  function toRelativeAssetUrl(url) {
    if (storage) {
      return storage.toRelativeSitePath(url) || url;
    }
    if (!url || typeof url !== 'string') return url;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '#';
      if (parsed.origin === window.location.origin || parsed.hostname === 'www.lachlans.world' || parsed.hostname === 'lachlans.world') {
        return parsed.pathname + parsed.search + parsed.hash;
      }
      return parsed.href;
    } catch (e) {
      return url;
    }
  }

  /**
   * Enforces an explicit http:/https: protocol allowlist using the native URL parser.
   */
  function sanitizeResultUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '#';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '#';
    if (storage) {
      return storage.toRelativeSitePath(trimmed) || '#';
    }
    try {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return '#';
      }
      if (parsed.origin === window.location.origin || parsed.hostname === 'www.lachlans.world' || parsed.hostname === 'lachlans.world') {
        return parsed.pathname + parsed.search + parsed.hash;
      }
      return parsed.href;
    } catch (e) {
      return '#';
    }
  }

  function loadScript(url) {
    const resolvedUrl = toRelativeAssetUrl(url);
    if (!resolvedUrl || resolvedUrl === '#') {
      return Promise.reject(new Error('Invalid script URL'));
    }
    return new Promise(function (resolve, reject) {
      const scripts = document.querySelectorAll('script[src]');
      let existing = null;
      for (let i = 0; i < scripts.length; i++) {
        const srcAttr = scripts[i].getAttribute('src');
        if (srcAttr === resolvedUrl || srcAttr === url) {
          existing = scripts[i];
          break;
        }
      }

      if (existing) {
        if (existing.getAttribute('data-loaded') === 'true') {
          return resolve();
        }
        existing.addEventListener('load', function () { resolve(); }, { once: true });
        existing.addEventListener('error', function () { reject(new Error('Failed to load script: ' + resolvedUrl)); }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = resolvedUrl;
      script.async = true;
      script.onload = function () {
        script.setAttribute('data-loaded', 'true');
        resolve();
      };
      script.onerror = function () {
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
        reject(new Error('Failed to load script: ' + resolvedUrl));
      };
      document.head.appendChild(script);
    });
  }

  function ensureSearchIndex() {
    if (searchIndexInstance) return Promise.resolve(searchIndexInstance);
    if (loadIndexPromise) return loadIndexPromise;

    loadIndexPromise = loadScript(elasticlunrUrl)
      .then(function () {
        return loadScript(searchIndexUrl);
      })
      .then(function () {
        if (!window.searchIndex || typeof window.elasticlunr === 'undefined') {
          throw new Error('Search index or elasticlunr library missing on window.');
        }
        searchIndexInstance = window.elasticlunr.Index.load(window.searchIndex);
        return searchIndexInstance;
      })
      .catch(function (err) {
        loadIndexPromise = null;
        console.error('Failed to initialize search engine:', err);
        throw err;
      });

    return loadIndexPromise;
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Safe DOM-based highlight renderer (prevents XSS and nested <mark> tag corruption)
   */
  function appendHighlightedText(container, text, terms) {
    const safeText = String(text || '');
    if (!safeText) return;

    const validTerms = (terms || [])
      .filter(function (t) { return typeof t === 'string' && t.length >= 2; })
      .sort(function (a, b) { return b.length - a.length; })
      .slice(0, 12);

    if (validTerms.length === 0) {
      container.appendChild(document.createTextNode(safeText));
      return;
    }

    const pattern = '(' + validTerms.map(escapeRegExp).join('|') + ')';
    let regex;
    try {
      regex = new RegExp(pattern, 'gi');
    } catch (e) {
      container.appendChild(document.createTextNode(safeText));
      return;
    }

    const parts = safeText.split(regex);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (i % 2 === 1) {
        const mark = document.createElement('mark');
        mark.className = 'search-match';
        mark.textContent = part;
        container.appendChild(mark);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function extractRawSnippet(doc, terms) {
    const content = doc.body || doc.description || '';
    if (!content) return null;

    const lowerContent = content.toLowerCase();
    let firstMatchIdx = -1;

    for (let i = 0; i < terms.length; i++) {
      const t = terms[i].toLowerCase();
      if (t.length >= 2) {
        const idx = lowerContent.indexOf(t);
        if (idx !== -1 && (firstMatchIdx === -1 || idx < firstMatchIdx)) {
          firstMatchIdx = idx;
        }
      }
    }

    const snippetLength = 120;
    let start = 0;
    let prefix = '';
    let suffix = '';

    if (firstMatchIdx !== -1) {
      start = Math.max(0, firstMatchIdx - 35);
      if (start > 0) prefix = '...';
      if (start + snippetLength < content.length) suffix = '...';
    } else if (content.length > snippetLength) {
      suffix = '...';
    }

    const rawSnippet = content.substring(start, start + snippetLength).replace(/\s+/g, ' ').trim();
    return {
      prefix: prefix,
      text: rawSnippet,
      suffix: suffix
    };
  }

  function openDropdown() {
    searchDropdown.hidden = false;
    searchInput.setAttribute('aria-expanded', 'true');
    isExplicitlyClosed = false;
  }

  function closeDropdown() {
    searchDropdown.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.removeAttribute('aria-activedescendant');
    activeIndex = -1;
    isExplicitlyClosed = true;
  }

  function updateActiveItem(items) {
    items.forEach(function (item, idx) {
      if (idx === activeIndex) {
        item.classList.add('selected');
        item.setAttribute('aria-selected', 'true');
        if (item.id) {
          searchInput.setAttribute('aria-activedescendant', item.id);
        }
        item.scrollIntoView({ block: 'nearest' });
      } else {
        item.classList.remove('selected');
        item.setAttribute('aria-selected', 'false');
      }
    });
  }

  function executeSearch() {
    const rawQuery = searchInput.value || '';
    const query = rawQuery.trim();

    if (!query) {
      closeDropdown();
      searchResultsList.replaceChildren();
      if (searchStatusBar) searchStatusBar.textContent = '';
      if (searchClearBtn) searchClearBtn.hidden = true;
      return;
    }

    if (searchClearBtn) searchClearBtn.hidden = false;
    openDropdown();

    if (!searchIndexInstance) {
      if (searchStatusBar) searchStatusBar.textContent = loadingText;
      searchResultsList.replaceChildren();
      ensureSearchIndex()
        .then(function () {
          executeSearch();
        })
        .catch(function () {
          if (searchStatusBar) searchStatusBar.textContent = 'Error loading search index.';
        });
      return;
    }

    const terms = query.split(/\s+/).filter(function (t) { return t.length > 1; });
    let results = [];
    try {
      results = searchIndexInstance.search(query, {
        fields: {
          title: { boost: 3 },
          description: { boost: 2 },
          body: { boost: 1 }
        },
        bool: 'OR',
        expand: true
      });
    } catch (err) {
      results = [];
    }

    if (!results || results.length === 0) {
      if (searchStatusBar) searchStatusBar.textContent = noResultsText;
      searchResultsList.replaceChildren();
      return;
    }

    if (searchStatusBar) searchStatusBar.textContent = results.length + ' ' + matchesSuffix;
    searchResultsList.replaceChildren();
    activeIndex = -1;

    // Show up to top 8 matches
    const maxResults = Math.min(results.length, 8);
    for (let i = 0; i < maxResults; i++) {
      const itemRef = results[i].ref;
      const doc = searchIndexInstance.documentStore.getDoc(itemRef);
      if (!doc) continue;

      const li = document.createElement('li');
      li.className = 'search-result-item';
      li.id = 'search-result-opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');

      const link = document.createElement('a');
      link.className = 'search-result-link';
      link.href = sanitizeResultUrl(doc.path || doc.id || itemRef);

      const titleDiv = document.createElement('div');
      titleDiv.className = 'search-result-row';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'search-result-title';
      appendHighlightedText(titleSpan, doc.title || 'Untitled', terms);
      titleDiv.appendChild(titleSpan);

      const isBlog = (doc.path && doc.path.indexOf('/blog/') !== -1) || (doc.id && doc.id.indexOf('/blog/') !== -1);
      const badge = document.createElement('span');
      badge.className = 'search-result-badge';
      badge.textContent = isBlog ? '[BLOG]' : '[PAGE]';
      titleDiv.appendChild(badge);

      link.appendChild(titleDiv);

      const snippetObj = extractRawSnippet(doc, terms);
      if (snippetObj && snippetObj.text) {
        const snippetDiv = document.createElement('div');
        snippetDiv.className = 'search-result-snippet';
        if (snippetObj.prefix) {
          snippetDiv.appendChild(document.createTextNode(snippetObj.prefix));
        }
        appendHighlightedText(snippetDiv, snippetObj.text, terms);
        if (snippetObj.suffix) {
          snippetDiv.appendChild(document.createTextNode(snippetObj.suffix));
        }
        link.appendChild(snippetDiv);
      }

      li.appendChild(link);
      searchResultsList.appendChild(li);
    }
  }

  // Pre-fetch search index when input receives focus
  searchInput.addEventListener('focus', function () {
    ensureSearchIndex().catch(function () {});
    if (!isExplicitlyClosed && searchInput.value.trim().length > 0) {
      openDropdown();
    }
  });

  // Re-open if user clicks into input
  searchInput.addEventListener('click', function () {
    if (searchInput.value.trim().length > 0 && searchDropdown.hidden) {
      openDropdown();
      executeSearch();
    }
  });

  searchInput.addEventListener('input', function () {
    isExplicitlyClosed = false;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(executeSearch, 150);
  });

  // Clear query button
  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      searchInput.value = '';
      searchClearBtn.hidden = true;
      searchResultsList.replaceChildren();
      if (searchStatusBar) searchStatusBar.textContent = '';
      closeDropdown();
      searchInput.focus();
    });
  }

  // Close popup button [x]
  if (searchCloseBtn) {
    searchCloseBtn.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
    });
    searchCloseBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      closeDropdown();
      searchInput.blur();
    });
  }

  // Keyboard navigation & accessibility
  searchInput.addEventListener('keydown', function (e) {
    const items = searchResultsList.querySelectorAll('.search-result-item');
    if (e.key === 'ArrowDown') {
      if (items.length > 0) {
        e.preventDefault();
        openDropdown();
        activeIndex = (activeIndex + 1) % items.length;
        updateActiveItem(items);
      }
    } else if (e.key === 'ArrowUp') {
      if (items.length > 0) {
        e.preventDefault();
        openDropdown();
        activeIndex = (activeIndex - 1 + items.length) % items.length;
        updateActiveItem(items);
      }
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && activeIndex < items.length) {
        e.preventDefault();
        const link = items[activeIndex].querySelector('a');
        if (link) link.click();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown();
      searchInput.blur();
    }
  });

  // Close dropdown on outside click
  document.addEventListener('click', function (e) {
    const searchBox = searchInput.closest('.search-box');
    if (searchBox && !searchBox.contains(e.target)) {
      closeDropdown();
    }
  });
})();
