/**
 * @module DesktopFileExplorer
 * @description Virtual Win32 File Explorer (Explorer.exe) with folder navigation,
 * live search dropdown, and sortable columns for Desktop OS.
 *
 * @dependencies
 * - window.DesktopShellUI (static/js/desktop/shell-ui.js)
 *
 * @exports
 * - window.DesktopFileExplorer
 */

(function () {
  'use strict';

  let initialBlogFileNodes = null;

  function createExplorerFileRow(cfg) {
    const row = document.createElement('div');
    row.className = 'explorer-file-row';
    row.setAttribute('tabindex', '0');
    row.setAttribute('role', 'button');
    if (cfg.title) row.title = cfg.title;
    if (cfg.launch) row.setAttribute('data-launch', cfg.launch);
    if (cfg.nav) row.setAttribute('data-nav', cfg.nav);
    if (cfg.slug) row.setAttribute('data-slug', cfg.slug);

    const nameDiv = document.createElement('div');
    nameDiv.className = 'file-name';

    const iconSpan = document.createElement('span');
    iconSpan.className = 'file-icon wingdings';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = cfg.icon || '🗎';

    const textSpan = document.createElement('span');
    textSpan.className = 'file-title-text';
    textSpan.textContent = cfg.name || '';

    nameDiv.appendChild(iconSpan);
    nameDiv.appendChild(textSpan);

    const dateDiv = document.createElement('div');
    dateDiv.className = 'file-date';
    dateDiv.textContent = cfg.date || '';

    const typeDiv = document.createElement('div');
    typeDiv.className = 'file-type';
    typeDiv.textContent = cfg.type || '';

    const sizeDiv = document.createElement('div');
    sizeDiv.className = 'file-size';
    sizeDiv.textContent = cfg.size || '--';

    row.appendChild(nameDiv);
    row.appendChild(dateDiv);
    row.appendChild(typeDiv);
    row.appendChild(sizeDiv);

    return row;
  }

  function initFileExplorer(signal, DesktopOS) {
    const bindKeyboardActivation = window.DesktopShellUI
      ? window.DesktopShellUI.bindKeyboardActivation
      : function () {};

    const searchInput = document.getElementById('explorer-search-input');
    const searchClear = document.getElementById('explorer-search-clear');
    const searchDropdown = document.getElementById('explorer-search-dropdown');
    const searchClose = document.getElementById('explorer-search-close-btn');
    const searchStatusBar = document.getElementById('explorer-search-status-bar');
    const searchResultsList = document.getElementById('explorer-search-results-list');
    const filesList = document.querySelector('.explorer-files-list');
    const addressInput = document.getElementById('explorer-address-input');
    const statusCount = document.getElementById('explorer-status-count');
    const backBtn = document.getElementById('explorer-back-btn');
    const forwardBtn = document.getElementById('explorer-forward-btn');
    const upBtn = document.getElementById('explorer-up-btn');
    const treeItems = document.querySelectorAll('#explorer-tree .tree-item[data-folder]');
    const opts = signal ? { signal: signal } : undefined;

    if (filesList && !initialBlogFileNodes) {
      initialBlogFileNodes = Array.from(filesList.childNodes).map(function (node) {
        return node.cloneNode(true);
      });
    }

    let folderHistory = ['blog-archive'];
    let historyIdx = 0;
    let currentFolder = 'blog-archive';

    function updateNavButtons() {
      if (backBtn) backBtn.disabled = historyIdx <= 0;
      if (forwardBtn) forwardBtn.disabled = historyIdx >= folderHistory.length - 1;
      if (upBtn) upBtn.disabled = (currentFolder === 'disk-c' || currentFolder === 'desktop');
    }

    function bindFileRows() {
      if (!filesList) return;
      filesList.querySelectorAll('.explorer-file-row[data-slug]').forEach(function (row) {
        function openFile() {
          const slug = row.getAttribute('data-slug');
          if (slug && typeof window.openDesktopArticle === 'function') {
            window.openDesktopArticle(slug);
          }
        }
        row.addEventListener('click', openFile, opts);
        bindKeyboardActivation(row, openFile, signal);
      });
    }

    function bindAppRows() {
      if (!filesList) return;
      filesList.querySelectorAll('.explorer-file-row[data-launch]').forEach(function (row) {
        function launch() {
          const id = row.getAttribute('data-launch');
          if (id) DesktopOS.openApp(id);
        }
        row.addEventListener('click', launch, opts);
        bindKeyboardActivation(row, launch, signal);
      });
    }

    function bindNavRows() {
      if (!filesList) return;
      filesList.querySelectorAll('.explorer-file-row[data-nav]').forEach(function (row) {
        function nav() {
          const target = row.getAttribute('data-nav');
          if (target) renderFolderContent(target, true);
        }
        row.addEventListener('click', nav, opts);
        bindKeyboardActivation(row, nav, signal);
      });
      bindAppRows();
    }

    function setSearchDropdownOpen(isOpen) {
      if (searchDropdown) {
        searchDropdown.hidden = !isOpen;
      }
      if (searchInput) {
        searchInput.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      }
    }

    function renderFolderContent(folderKey, addToHistory) {
      if (!filesList) return;
      const shouldPush = addToHistory !== false;
      currentFolder = folderKey;

      if (shouldPush) {
        if (historyIdx < folderHistory.length - 1) {
          folderHistory = folderHistory.slice(0, historyIdx + 1);
        }
        folderHistory.push(folderKey);
        historyIdx = folderHistory.length - 1;
      }

      updateNavButtons();

      treeItems.forEach(function (ti) {
        const match = ti.getAttribute('data-folder') === folderKey;
        ti.classList.toggle('tree-active', match);
        ti.setAttribute('aria-selected', match ? 'true' : 'false');
      });

      setSearchDropdownOpen(false);

      filesList.replaceChildren();

      if (folderKey === 'blog-archive') {
        if (addressInput) addressInput.value = 'C:\\Documents\\Blog_Archive\\';
        if (initialBlogFileNodes) {
          initialBlogFileNodes.forEach(function (node) {
            filesList.appendChild(node.cloneNode(true));
          });
        }
        bindFileRows();
        const total = filesList.querySelectorAll('.explorer-file-row').length;
        if (statusCount) statusCount.textContent = total + ' Object(s)';
      } else if (folderKey === 'desktop') {
        if (addressInput) addressInput.value = 'C:\\Desktop\\';
        DesktopOS.apps.forEach(function (app) {
          const row = createExplorerFileRow({
            launch: app.id,
            title: `Click or press Enter to launch ${app.title}`,
            icon: app.icon,
            name: `${app.title}.lnk`,
            date: '2026-10-13',
            type: 'Application Shortcut',
            size: '1 KB'
          });
          filesList.appendChild(row);
        });
        bindAppRows();
        if (statusCount) statusCount.textContent = DesktopOS.apps.size + ' Object(s)';
      } else if (folderKey === 'documents') {
        if (addressInput) addressInput.value = 'C:\\Documents\\';
        filesList.appendChild(createExplorerFileRow({
          nav: 'blog-archive',
          title: 'Open Blog Archive',
          icon: '🗀',
          name: 'Blog_Archive',
          date: '2026-10-13',
          type: 'File Folder',
          size: '--'
        }));
        filesList.appendChild(createExplorerFileRow({
          launch: 'sticker-album-window',
          title: 'Open Sticker Album',
          icon: '★',
          name: 'Sticker_Album.exe',
          date: '2026-10-13',
          type: 'Application Shortcut',
          size: '2 KB'
        }));
        bindNavRows();
        if (statusCount) statusCount.textContent = '2 Object(s)';
      } else if (folderKey === 'games') {
        if (addressInput) addressInput.value = 'C:\\Games\\';
        filesList.appendChild(createExplorerFileRow({
          launch: 'desert-golfing-window',
          title: 'Launch Desert Golfing',
          icon: '⚑',
          name: 'Desert_Golfing.exe',
          date: '2026-10-18',
          type: 'Application',
          size: '64 KB'
        }));
        filesList.appendChild(createExplorerFileRow({
          launch: 'interactive-element',
          title: 'Launch Game Player / Screensaver',
          icon: '★',
          name: 'Game_Player.exe',
          date: '2026-10-13',
          type: 'Application',
          size: '32 KB'
        }));
        bindAppRows();
        if (statusCount) statusCount.textContent = '2 Object(s)';
      } else if (folderKey === 'disk-c') {
        if (addressInput) addressInput.value = 'C:\\';
        filesList.appendChild(createExplorerFileRow({
          nav: 'games',
          title: 'Open Games folder',
          icon: '🗀',
          name: 'Games',
          date: '2026-10-18',
          type: 'File Folder',
          size: '--'
        }));
        filesList.appendChild(createExplorerFileRow({
          nav: 'desktop',
          title: 'Open Desktop folder',
          icon: '🗀',
          name: 'Desktop',
          date: '2026-10-13',
          type: 'File Folder',
          size: '--'
        }));
        filesList.appendChild(createExplorerFileRow({
          nav: 'documents',
          title: 'Open Documents folder',
          icon: '🗀',
          name: 'Documents',
          date: '2026-10-13',
          type: 'File Folder',
          size: '--'
        }));
        filesList.appendChild(createExplorerFileRow({
          title: 'Windows System Folder',
          icon: '🗀',
          name: 'WINDOWS',
          date: '2005-08-24',
          type: 'System Folder',
          size: '--'
        }));
        filesList.appendChild(createExplorerFileRow({
          title: 'Program Files',
          icon: '🗀',
          name: 'Program Files',
          date: '2026-10-13',
          type: 'File Folder',
          size: '--'
        }));
        bindNavRows();
        if (statusCount) statusCount.textContent = '5 Object(s)';
      } else if (folderKey === 'floppy') {
        if (addressInput) addressInput.value = 'A:\\';
        const msgBox = document.createElement('div');
        msgBox.className = 'explorer-floppy-msg';

        const floppyIcon = document.createElement('div');
        floppyIcon.className = 'wingdings explorer-floppy-icon';
        floppyIcon.setAttribute('aria-hidden', 'true');
        floppyIcon.textContent = '🖫';

        const strongEl = document.createElement('strong');
        strongEl.textContent = 'Drive A: is not ready.';

        const brEl = document.createElement('br');
        const subText = document.createTextNode('Please insert a 3½-inch floppy disk into drive A: to browse files.');

        msgBox.appendChild(floppyIcon);
        msgBox.appendChild(strongEl);
        msgBox.appendChild(brEl);
        msgBox.appendChild(subText);
        filesList.appendChild(msgBox);
        if (statusCount) statusCount.textContent = '0 Object(s)';
      }
    }

    treeItems.forEach(function (item) {
      function selectFolder() {
        const folder = item.getAttribute('data-folder');
        if (folder) renderFolderContent(folder, true);
      }
      item.addEventListener('click', selectFolder, opts);
      bindKeyboardActivation(item, selectFolder, signal);
    });

    if (backBtn) {
      backBtn.addEventListener('click', function () {
        if (historyIdx > 0) {
          historyIdx--;
          renderFolderContent(folderHistory[historyIdx], false);
        }
      }, opts);
    }

    if (forwardBtn) {
      forwardBtn.addEventListener('click', function () {
        if (historyIdx < folderHistory.length - 1) {
          historyIdx++;
          renderFolderContent(folderHistory[historyIdx], false);
        }
      }, opts);
    }

    if (upBtn) {
      upBtn.addEventListener('click', function () {
        if (currentFolder === 'blog-archive') {
          renderFolderContent('documents', true);
        } else if (currentFolder === 'documents' || currentFolder === 'desktop' || currentFolder === 'games') {
          renderFolderContent('disk-c', true);
        }
      }, opts);
    }

    function doSearch() {
      if (!searchInput) return;
      const query = searchInput.value.trim().toLowerCase();

      if (searchClear) {
        searchClear.hidden = !query;
      }

      if (!query) {
        setSearchDropdownOpen(false);
        renderFolderContent(currentFolder, false);
        return;
      }

      const results = [];
      document.querySelectorAll('.reader-article').forEach(function (art) {
        const slug = art.getAttribute('data-slug') || '';
        const titleEl = art.querySelector('.single-post-title');
        const title = titleEl ? titleEl.textContent.trim() : slug;
        const text = art.textContent.toLowerCase();

        if (slug.includes(query) || title.toLowerCase().includes(query) || text.includes(query)) {
          let snippet = '';
          const idx = text.indexOf(query);
          if (idx !== -1) {
            const start = Math.max(0, idx - 30);
            const end = Math.min(text.length, idx + 60);
            snippet = '...' + text.substring(start, end).replace(/\s+/g, ' ').trim() + '...';
          }
          results.push({
            type: 'article',
            id: slug,
            title: title,
            meta: `Blog Bulletin \u2022 ${slug}.doc`,
            snippet: snippet
          });
        }
      });

      DesktopOS.apps.forEach(function (app) {
        if (app.title.toLowerCase().includes(query) || app.id.toLowerCase().includes(query)) {
          results.push({
            type: 'app',
            id: app.id,
            title: app.title,
            meta: `Application \u2022 ${app.icon}`,
            snippet: `Desktop Program Shortcut: ${app.title}.lnk`
          });
        }
      });

      if (searchDropdown && searchResultsList) {
        setSearchDropdownOpen(true);
        searchResultsList.replaceChildren();

        if (results.length === 0) {
          if (searchStatusBar) searchStatusBar.textContent = `No records matching "${query}"`;
          const emptyLi = document.createElement('li');
          emptyLi.className = 'explorer-search-result-item explorer-search-empty';
          emptyLi.textContent = 'No records found. Try searching by keywords like "reticulum", "linux", "game", or "synth".';
          searchResultsList.appendChild(emptyLi);
        } else {
          if (searchStatusBar) searchStatusBar.textContent = `${results.length} match(es) found`;
          results.forEach(function (res) {
            const li = document.createElement('li');
            li.className = 'explorer-search-result-item';
            li.setAttribute('tabindex', '0');
            li.setAttribute('role', 'option');

            const titleDiv = document.createElement('div');
            titleDiv.className = 'explorer-result-title';

            const iconSpan = document.createElement('span');
            iconSpan.className = 'wingdings';
            iconSpan.setAttribute('aria-hidden', 'true');
            iconSpan.textContent = res.type === 'app' ? '⚙' : '🗎';

            const strongTitle = document.createElement('strong');
            strongTitle.textContent = res.title;

            titleDiv.appendChild(iconSpan);
            titleDiv.appendChild(document.createTextNode(' '));
            titleDiv.appendChild(strongTitle);

            const metaDiv = document.createElement('div');
            metaDiv.className = 'explorer-result-meta';
            metaDiv.textContent = res.meta;

            li.appendChild(titleDiv);
            li.appendChild(metaDiv);

            if (res.snippet) {
              const snippetDiv = document.createElement('div');
              snippetDiv.className = 'explorer-result-snippet';
              snippetDiv.textContent = res.snippet;
              li.appendChild(snippetDiv);
            }

            function openResult() {
              if (res.type === 'app') {
                DesktopOS.openApp(res.id);
              } else if (typeof window.openDesktopArticle === 'function') {
                window.openDesktopArticle(res.id);
              }
              setSearchDropdownOpen(false);
            }

            li.addEventListener('click', openResult, opts);
            bindKeyboardActivation(li, openResult, signal);

            searchResultsList.appendChild(li);
          });
        }
      }
    }

    let searchDebounceTimer = null;
    function clearSearchDebounce() {
      if (searchDebounceTimer !== null) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
      }
    }
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', clearSearchDebounce, { once: true });
    }

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        clearSearchDebounce();
        searchDebounceTimer = setTimeout(function () {
          searchDebounceTimer = null;
          doSearch();
        }, 120);
      }, opts);
      searchInput.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          clearSearchDebounce();
          searchInput.value = '';
          doSearch();
          searchInput.blur();
        }
      }, opts);
    }

    if (searchClear) {
      searchClear.addEventListener('click', function () {
        clearSearchDebounce();
        if (searchInput) {
          searchInput.value = '';
          doSearch();
          searchInput.focus();
        }
      }, opts);
    }

    if (searchClose) {
      searchClose.addEventListener('click', function () {
        setSearchDropdownOpen(false);
      }, opts);
    }

    let currentSortCol = 'name';
    let sortAsc = true;

    function sortFiles(col) {
      if (!filesList) return;
      const rows = Array.from(filesList.querySelectorAll('.explorer-file-row'));
      if (rows.length === 0) return;

      if (currentSortCol === col) {
        sortAsc = !sortAsc;
      } else {
        currentSortCol = col;
        sortAsc = true;
      }

      document.querySelectorAll('.explorer-files-header span[id^="explorer-sort-"]').forEach(function (h) {
        const ind = h.querySelector('.sort-indicator');
        if (ind) ind.textContent = '';
        h.removeAttribute('aria-sort');
      });
      const activeHeader = document.getElementById('explorer-sort-' + col);
      if (activeHeader) {
        const ind = activeHeader.querySelector('.sort-indicator');
        if (ind) ind.textContent = sortAsc ? '▲' : '▼';
        activeHeader.setAttribute('aria-sort', sortAsc ? 'ascending' : 'descending');
      }

      rows.sort(function (a, b) {
        let valA = '';
        let valB = '';
        if (col === 'name') {
          valA = (a.querySelector('.file-title-text')?.textContent || '').toLowerCase();
          valB = (b.querySelector('.file-title-text')?.textContent || '').toLowerCase();
        } else if (col === 'date') {
          valA = a.querySelector('.file-date')?.textContent || '';
          valB = b.querySelector('.file-date')?.textContent || '';
        } else if (col === 'type') {
          valA = a.querySelector('.file-type')?.textContent || '';
          valB = b.querySelector('.file-type')?.textContent || '';
        } else if (col === 'size') {
          valA = parseInt(a.querySelector('.file-size')?.textContent || '0', 10) || 0;
          valB = parseInt(b.querySelector('.file-size')?.textContent || '0', 10) || 0;
          return sortAsc ? (valA - valB) : (valB - valA);
        }
        return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      });

      rows.forEach(function (r) { filesList.appendChild(r); });
    }

    ['name', 'date', 'type', 'size'].forEach(function (col) {
      const header = document.getElementById('explorer-sort-' + col);
      if (header) {
        header.addEventListener('click', function () { sortFiles(col); }, opts);
        bindKeyboardActivation(header, function () { sortFiles(col); }, signal);
      }
    });

    document.querySelectorAll('.explorer-menubar .explorer-menu-item').forEach(function (item) {
      function handleMenuAction() {
        const menu = item.getAttribute('data-menu');
        if (menu === 'file') {
          if (confirm('Close Explorer.exe session?')) {
            DesktopOS.closeApp('file-explorer-window');
          }
        } else if (menu === 'view') {
          if (filesList) filesList.classList.toggle('view-compact');
        } else if (menu === 'tools') {
          if (searchInput) {
            searchInput.value = '';
            doSearch();
          }
          renderFolderContent('blog-archive', true);
        } else if (menu === 'help') {
          alert("Explorer.exe (Version 2.0)\nAuthentic Retro File Manager & Blog Archive Navigator for Lachlan's World OS.");
        }
      }
      item.addEventListener('click', handleMenuAction, opts);
      bindKeyboardActivation(item, handleMenuAction, signal);
    });

    renderFolderContent('blog-archive', false);
  }

  window.DesktopFileExplorer = {
    createExplorerFileRow: createExplorerFileRow,
    init: initFileExplorer
  };
})();
